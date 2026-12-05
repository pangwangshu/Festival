import {
	AppError,
	type ClassRegistrationCapacitySummary,
	type ClassRegistrationRecord,
	type ClassRegistrationTransitionRecord,
	type SchedulingEligibleRegistrationHandoff,
} from "@festival/common";
import {
	appendInMemoryTransition,
	assertInMemoryNotCheckoutBlocked,
	assertInMemoryOwner,
	buildInMemoryRegistrationRecord,
	createInMemoryRegistrationStore,
	type InMemoryBlockingCheckoutChecker,
	type InMemoryClassConfig,
	type InMemoryClassRegistrationRepositoryOptions,
	type InMemoryLockRunner,
	type InMemoryRegistrationStoreSnapshot,
	requireInMemoryRecord,
	restoreInMemoryRegistrationStore,
	saveInMemoryDetails,
	snapshotInMemoryRegistrationStore,
} from "./in-memory-class-registration-helpers.js";
import {
	assertInMemoryNoDuplicate,
	changeInMemoryDraftClass,
	confirmInMemoryVerifiedPayment,
	createInMemoryDraft,
	discardInMemoryDraft,
	submitInMemoryDraftToWaitlist,
} from "./in-memory-class-registration-mutations.js";
import {
	assertValidClassRegistrationTransition,
	isActiveClassRegistrationState,
} from "./state-machine.js";
import type {
	ChangeDraftClassInput,
	ClassRegistrationDetailsRecord,
	ClassRegistrationMutationResult,
	ClassRegistrationRepository,
	ConfirmVerifiedPaymentInput,
	CreateDraftRegistrationInput,
	CreateWaitlistRegistrationInput,
	DiscardDraftInput,
	LinkCheckoutIntentInput,
	OfferWaitlistRegistrationInput,
	ReverseOfferInput,
	SubmitDraftToWaitlistInput,
	WithdrawRegistrationInput,
} from "./types.js";

export type {
	InMemoryBlockingCheckoutChecker,
	InMemoryClassConfig,
	InMemoryClassRegistrationRepositoryOptions,
	InMemoryLockRunner,
};

export class InMemoryClassRegistrationRepository
	implements ClassRegistrationRepository
{
	private readonly store = createInMemoryRegistrationStore();
	private lockRunner?: InMemoryLockRunner;

	constructor(options?: InMemoryClassRegistrationRepositoryOptions) {
		this.store.hasBlockingCheckout = options?.hasBlockingCheckout;
		this.lockRunner = options?.withLock;
	}

	setBlockingCheckoutChecker(
		checker: InMemoryBlockingCheckoutChecker | undefined,
	): void {
		this.store.hasBlockingCheckout = checker;
	}

	setLockRunner(runner: InMemoryLockRunner | undefined): void {
		this.lockRunner = runner;
	}

	private runWithLock<T>(work: () => Promise<T>): Promise<T> {
		return this.lockRunner ? this.lockRunner(work) : work();
	}

	registerClass(
		organizationId: string,
		festivalClassId: string,
		config: InMemoryClassConfig,
	): void {
		this.store.classes.set(`${organizationId}:${festivalClassId}`, config);
	}

	setBlockingCheckout(registrationId: string, blocked: boolean): void {
		if (blocked) this.store.blockingCheckouts.add(registrationId);
		else this.store.blockingCheckouts.delete(registrationId);
	}

	snapshotState(): InMemoryRegistrationStoreSnapshot {
		return snapshotInMemoryRegistrationStore(this.store);
	}

	restoreState(snapshot: InMemoryRegistrationStoreSnapshot): void {
		restoreInMemoryRegistrationStore(this.store, snapshot);
	}

	async ensureReady(): Promise<void> {}

	async findById(
		organizationId: string,
		registrationId: string,
	): Promise<ClassRegistrationRecord | null> {
		const row = this.store.records.get(registrationId);
		return row && row.organizationId === organizationId ? { ...row } : null;
	}

	async findActiveByChildAndClass(
		organizationId: string,
		festivalId: string,
		festivalClassId: string,
		childId: string,
	): Promise<ClassRegistrationRecord | null> {
		for (const row of this.store.records.values()) {
			if (
				row.organizationId === organizationId &&
				row.festivalId === festivalId &&
				row.festivalClassId === festivalClassId &&
				row.childId === childId &&
				isActiveClassRegistrationState(row.state)
			) {
				return { ...row };
			}
		}
		return null;
	}

	async listByClass(
		organizationId: string,
		festivalClassId: string,
	): Promise<ClassRegistrationRecord[]> {
		return [...this.store.records.values()]
			.filter(
				(r) =>
					r.organizationId === organizationId &&
					r.festivalClassId === festivalClassId,
			)
			.map((r) => ({ ...r }));
	}

	async listByParent(
		organizationId: string,
		parentCustomerId: string,
		festivalId?: string,
	): Promise<ClassRegistrationRecord[]> {
		return [...this.store.records.values()]
			.filter(
				(r) =>
					r.organizationId === organizationId &&
					r.parentCustomerId === parentCustomerId &&
					r.state !== "discarded" &&
					(festivalId === undefined || r.festivalId === festivalId),
			)
			.map((r) => ({ ...r }));
	}

	async listByOrganization(
		organizationId: string,
		festivalId?: string,
	): Promise<ClassRegistrationRecord[]> {
		return [...this.store.records.values()]
			.filter(
				(r) =>
					r.organizationId === organizationId &&
					r.state !== "discarded" &&
					(festivalId === undefined || r.festivalId === festivalId),
			)
			.map((r) => ({ ...r }));
	}

	async listTransitions(
		organizationId: string,
		registrationId: string,
	): Promise<ClassRegistrationTransitionRecord[]> {
		return (this.store.transitions.get(registrationId) ?? [])
			.filter((t) => t.organizationId === organizationId)
			.map((t) => ({ ...t }));
	}

	async findDetailsByRegistrationId(
		organizationId: string,
		registrationId: string,
	): Promise<ClassRegistrationDetailsRecord | null> {
		const row = this.store.details.get(registrationId);
		return row && row.organizationId === organizationId ? { ...row } : null;
	}

	async getCapacitySummary(
		organizationId: string,
		festivalClassId: string,
	): Promise<ClassRegistrationCapacitySummary | null> {
		const cfg = this.store.classes.get(`${organizationId}:${festivalClassId}`);
		if (!cfg) return null;
		const rows = await this.listByClass(organizationId, festivalClassId);
		const registeredCount = rows.filter((r) => r.state === "registered").length;
		const remainingCapacity = Math.max(0, cfg.capacity - registeredCount);
		return {
			festivalClassId,
			capacity: cfg.capacity,
			registeredCount,
			waitlistCount: rows.filter((r) => r.state === "waitlist").length,
			availableForRegistrationCount: rows.filter(
				(r) => r.state === "available_for_registration",
			).length,
			draftCount: rows.filter((r) => r.state === "draft").length,
			remainingCapacity,
			isFull: remainingCapacity === 0,
		};
	}

	async listSchedulingEligibleRegistrations(
		organizationId: string,
		festivalId: string,
		festivalClassId?: string,
	): Promise<SchedulingEligibleRegistrationHandoff[]> {
		return [...this.store.records.values()]
			.filter(
				(r) =>
					r.organizationId === organizationId &&
					r.festivalId === festivalId &&
					(festivalClassId === undefined ||
						r.festivalClassId === festivalClassId) &&
					r.state === "registered",
			)
			.map((r) => {
				if (r.registeredAt === null) {
					throw new Error(
						`Registered class registration ${r.id} is missing registeredAt.`,
					);
				}
				return {
					registrationId: r.id,
					organizationId: r.organizationId,
					festivalId: r.festivalId,
					festivalClassId: r.festivalClassId,
					parentCustomerId: r.parentCustomerId,
					childId: r.childId,
					state: "registered" as const,
					registeredAt: r.registeredAt,
				};
			});
	}

	createDraft(
		input: CreateDraftRegistrationInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(async () => createInMemoryDraft(this.store, input));
	}

	changeDraftClass(
		input: ChangeDraftClassInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(() => changeInMemoryDraftClass(this.store, input));
	}

	submitDraftToWaitlist(
		input: SubmitDraftToWaitlistInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(() =>
			submitInMemoryDraftToWaitlist(this.store, input),
		);
	}

	discardDraft(
		input: DiscardDraftInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(() => discardInMemoryDraft(this.store, input));
	}

	createWaitlistRegistration(
		input: CreateWaitlistRegistrationInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(async () => {
			assertValidClassRegistrationTransition(null, "waitlist");
			assertInMemoryOwner(input.actor, input.parentCustomerId);
			assertInMemoryNoDuplicate(
				this.store,
				input.organizationId,
				input.festivalId,
				input.festivalClassId,
				input.childId,
			);
			const now = new Date().toISOString();
			const record = buildInMemoryRegistrationRecord({
				organizationId: input.organizationId,
				festivalId: input.festivalId,
				festivalClassId: input.festivalClassId,
				parentCustomerId: input.parentCustomerId,
				childId: input.childId,
				state: "waitlist",
				now,
			});
			record.queuedAt = now;
			this.store.records.set(record.id, record);
			if (input.details) {
				saveInMemoryDetails(this.store, record, input.details, now);
			}
			const transition = appendInMemoryTransition(
				this.store,
				record,
				null,
				"waitlist",
				input.actor,
			);
			return { registration: { ...record }, transition };
		});
	}

	offerWaitlistRegistration(
		input: OfferWaitlistRegistrationInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(async () => {
			if (input.actor.actorType === "parent") {
				throw new AppError(
					"Only festival administrators can offer waitlist registrations.",
					403,
				);
			}
			const record = requireInMemoryRecord(
				this.store,
				input.organizationId,
				input.registrationId,
			);
			assertValidClassRegistrationTransition(
				record.state,
				"available_for_registration",
			);
			const now = new Date().toISOString();
			record.state = "available_for_registration";
			record.offeredAt = now;
			record.updatedAt = now;
			const transition = appendInMemoryTransition(
				this.store,
				record,
				"waitlist",
				"available_for_registration",
				input.actor,
				input.reason?.trim() || null,
			);
			return { registration: { ...record }, transition };
		});
	}

	reverseOffer(
		input: ReverseOfferInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(async () => {
			if (input.actor.actorType === "parent") {
				throw new AppError(
					"Only festival administrators can reverse registration offers.",
					403,
				);
			}
			const record = requireInMemoryRecord(
				this.store,
				input.organizationId,
				input.registrationId,
			);
			assertValidClassRegistrationTransition(record.state, "waitlist");
			await assertInMemoryNotCheckoutBlocked(this.store, record);
			record.state = "waitlist";
			record.updatedAt = new Date().toISOString();
			const transition = appendInMemoryTransition(
				this.store,
				record,
				"available_for_registration",
				"waitlist",
				input.actor,
				input.reason?.trim() || null,
			);
			return { registration: { ...record }, transition };
		});
	}

	withdraw(
		input: WithdrawRegistrationInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(async () => {
			const record = requireInMemoryRecord(
				this.store,
				input.organizationId,
				input.registrationId,
			);
			assertInMemoryOwner(input.actor, record.parentCustomerId);
			if (record.state === "withdrawn") {
				return {
					registration: { ...record },
					transition: null,
					idempotent: true,
				};
			}
			const prior = record.state;
			assertValidClassRegistrationTransition(prior, "withdrawn");
			if (prior !== "registered") {
				await assertInMemoryNotCheckoutBlocked(this.store, record);
			}
			const now = new Date().toISOString();
			record.state = "withdrawn";
			record.withdrawnAt = now;
			record.updatedAt = now;
			const transition = appendInMemoryTransition(
				this.store,
				record,
				prior,
				"withdrawn",
				input.actor,
				input.reason?.trim() || null,
			);
			return { registration: { ...record }, transition };
		});
	}

	confirmVerifiedPayment(
		input: ConfirmVerifiedPaymentInput,
	): Promise<ClassRegistrationMutationResult> {
		return this.runWithLock(async () =>
			confirmInMemoryVerifiedPayment(this.store, input),
		);
	}

	linkCheckoutIntent(
		input: LinkCheckoutIntentInput,
	): Promise<ClassRegistrationRecord> {
		return this.runWithLock(async () => {
			const record = requireInMemoryRecord(
				this.store,
				input.organizationId,
				input.registrationId,
			);
			record.checkoutIntentId = input.checkoutIntentId;
			record.checkoutIntentLineId =
				input.checkoutIntentLineId ?? record.checkoutIntentLineId;
			record.updatedAt = new Date().toISOString();
			return { ...record };
		});
	}
}
