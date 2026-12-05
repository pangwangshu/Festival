import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { sql } from "bun";
import {
	ClassRegistrationService,
	PostgresClassRegistrationRepository,
} from "../../../src/domains/class-registration/index.js";
import { PostgresOrganizationRepository } from "../../../src/repo/postgres-organization-repository.js";
import {
	currentPostgresFixture,
	resetPostgresFixture,
} from "../../postgres-test-fixture.js";

const currentSchema = currentPostgresFixture("class_reg_lifecycle");
const integrationTest = process.env.POSTGRES_INTEGRATION_URL ? test : test.skip;

interface FixtureContext {
	schema: string;
	orgRepo: PostgresOrganizationRepository;
	regRepo: PostgresClassRegistrationRepository;
	service: ClassRegistrationService;
	orgId: string;
	festivalAId: string;
	festivalBId: string;
	divisionId: string;
	soloSubtypeId: string;
	duetSubtypeId: string;
	soloClassId: string;
	duetClassA1Id: string;
	duetClassA2Id: string;
	duetClassBId: string;
	parentAId: string;
	parentBId: string;
	childA1Id: string;
	childA2Id: string;
	childB1Id: string;
	teacherMembershipId: string;
	accompanistMembershipId: string;
}

async function seedFixture(): Promise<FixtureContext> {
	const schema = await currentSchema();
	const orgRepo = new PostgresOrganizationRepository(schema);
	const regRepo = new PostgresClassRegistrationRepository(schema);
	const service = new ClassRegistrationService(regRepo);

	const org = await orgRepo.createOrganization({
		name: `Registration Lifecycle Org ${randomUUID().slice(0, 8)}`,
		slug: `reg-lifecycle-${randomUUID().slice(0, 8)}`,
	});
	const festivalA = await orgRepo.createFestival({
		id: `fest-a-${randomUUID().slice(0, 8)}`,
		organizationId: org.id,
		code: "FA",
		shortName: "fa",
		name: "Festival A",
		startDate: "2027-03-01",
		endDate: "2027-03-05",
	});
	const festivalB = await orgRepo.createFestival({
		id: `fest-b-${randomUUID().slice(0, 8)}`,
		organizationId: org.id,
		code: "FB",
		shortName: "fb",
		name: "Festival B (Closed)",
		startDate: "2025-03-01",
		endDate: "2025-03-05",
	});
	const division = await orgRepo.createDivision({
		organizationId: org.id,
		displayName: "Piano",
		normalizedName: "piano",
	});
	const soloSubtype = await orgRepo.createRegistrationCatalogValue({
		organizationId: org.id,
		kind: "class_subtype",
		displayName: "Solo",
		normalizedName: "solo",
	});
	const duetSubtype = await orgRepo.createRegistrationCatalogValue({
		organizationId: org.id,
		kind: "class_subtype",
		displayName: "Duet",
		normalizedName: "duet",
		collaborative: true,
	});
	const makeClass = (
		festivalId: string,
		displayName: string,
		classSubtypeId: string,
		capacity = 2,
	) =>
		orgRepo.createFestivalClassConfigurationWithCapacityAudit(
			{
				organizationId: org.id,
				festivalId,
				displayName,
				divisionId: division.id,
				classSubtypeId,
				minimumAge: 6,
				maximumAge: 18,
				price: "35.00",
				maximumPerformancePieces: 2 as const,
				performanceMinutes: 8,
				capacity,
				shopifyProductGid: `gid://shopify/Product/${randomUUID().slice(0, 8)}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID().slice(0, 8)}`,
			},
			"admin-seed",
		);

	const soloClass = await makeClass(
		festivalA.id,
		"Piano Solo",
		soloSubtype.id,
		1,
	);
	const duetClassA1 = await makeClass(
		festivalA.id,
		"Piano Duet I",
		duetSubtype.id,
		2,
	);
	const duetClassA2 = await makeClass(
		festivalA.id,
		"Piano Duet II",
		duetSubtype.id,
		2,
	);
	const duetClassB = await makeClass(
		festivalB.id,
		"Closed Festival Duet",
		duetSubtype.id,
		2,
	);

	const parentAId = `cust-a-${randomUUID().slice(0, 8)}`;
	const parentBId = `cust-b-${randomUUID().slice(0, 8)}`;
	const childA1Id = `child-a1-${randomUUID().slice(0, 8)}`;
	const childA2Id = `child-a2-${randomUUID().slice(0, 8)}`;
	const childB1Id = `child-b1-${randomUUID().slice(0, 8)}`;

	await sql.unsafe(
		`INSERT INTO ${schema}.festival_customers (id, organization_id, shopify_customer_gid, name, email, created_at, updated_at)
		 VALUES ($1, $3, $4, 'Parent A', 'a@example.com', NOW(), NOW()),
		        ($2, $3, $5, 'Parent B', 'b@example.com', NOW(), NOW())`,
		[
			parentAId,
			parentBId,
			org.id,
			`gid://shopify/Customer/${parentAId}`,
			`gid://shopify/Customer/${parentBId}`,
		],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_children (id, organization_id, parent_customer_id, display_name, created_at)
		 VALUES ($1, $4, $5, 'Alice', NOW()),
		        ($2, $4, $5, 'Alex', NOW()),
		        ($3, $4, $6, 'Ben', NOW())`,
		[childA1Id, childA2Id, childB1Id, org.id, parentAId, parentBId],
	);

	const teacherMembershipId = `mem-teacher-${randomUUID().slice(0, 8)}`;
	const accompanistMembershipId = `mem-acc-${randomUUID().slice(0, 8)}`;
	await sql.unsafe(
		`INSERT INTO ${schema}.membership_entitlements
		   (id, organization_id, customer_id, entitlement_class, source, starts_on, ends_on)
		 VALUES ($1, $3, $4, 'teacher_membership', 'teacher_checkout', DATE '2026-01-01', DATE '2028-01-01'),
		        ($2, $3, $4, 'accompanist_membership', 'accompanist_form', DATE '2026-01-01', DATE '2028-01-01')`,
		[teacherMembershipId, accompanistMembershipId, org.id, parentAId],
	);

	return {
		schema,
		orgRepo,
		regRepo,
		service,
		orgId: org.id,
		festivalAId: festivalA.id,
		festivalBId: festivalB.id,
		divisionId: division.id,
		soloSubtypeId: soloSubtype.id,
		duetSubtypeId: duetSubtype.id,
		soloClassId: soloClass.id,
		duetClassA1Id: duetClassA1.id,
		duetClassA2Id: duetClassA2.id,
		duetClassBId: duetClassB.id,
		parentAId,
		parentBId,
		childA1Id,
		childA2Id,
		childB1Id,
		teacherMembershipId,
		accompanistMembershipId,
	};
}

async function seedCheckoutIntentForRegistration(
	ctx: FixtureContext,
	registrationId: string,
	status: "checkout_started" | "needs_review" | "expired",
	expiresOffsetSql: string,
): Promise<{ intentId: string; lineId: string }> {
	const intentId = `ci-${randomUUID().slice(0, 8)}`;
	const lineId = `cil-${randomUUID().slice(0, 8)}`;
	await sql.unsafe(
		`INSERT INTO ${ctx.schema}.checkout_intents
		   (id, correlation_id, organization_id, customer_id, session_id, idempotency_key, intent_type,
		    shopify_product_gid, shopify_variant_gid, amount, currency_code, status, expires_at)
		 VALUES ($1, $2, $3, $4, 'sess-1', $5, 'class_entry',
		    'gid://shopify/Product/p1', 'gid://shopify/ProductVariant/v1', '35.00', 'USD', $6, NOW() + ($7)::interval)`,
		[
			intentId,
			`corr-${intentId}`,
			ctx.orgId,
			ctx.parentAId,
			`idem-${intentId}`,
			status,
			expiresOffsetSql,
		],
	);
	await sql.unsafe(
		`INSERT INTO ${ctx.schema}.checkout_intent_lines
		   (id, checkout_intent_id, line_index, line_type, festival_class_id, child_id,
		    shopify_product_gid, shopify_variant_gid, amount, currency_code, class_registration_id)
		 VALUES ($1, $2, 0, 'class_entry', $3, $4,
		    'gid://shopify/Product/p1', 'gid://shopify/ProductVariant/v1', '35.00', 'USD', $5)`,
		[lineId, intentId, ctx.duetClassA1Id, ctx.childA1Id, registrationId],
	);
	await ctx.regRepo.linkCheckoutIntent({
		organizationId: ctx.orgId,
		registrationId,
		checkoutIntentId: intentId,
		checkoutIntentLineId: lineId,
	});
	return { intentId, lineId };
}

describe("class-registration lifecycle integration (Postgres 17)", () => {
	integrationTest(
		"scheduling handoff surfaces missing registered timestamps without dropping confirmed rows",
		async () => {
			const ctx = await seedFixture();
			try {
				await sql.unsafe(
					`INSERT INTO ${ctx.schema}.class_registrations
				   (id, organization_id, festival_id, festival_class_id, parent_customer_id, child_id, state, registered_at)
				 VALUES
				   ('valid', $1, $2, $3, $5, $6, 'registered', '2026-01-02T00:00:00Z'),
				   ('missing-time', $1, $2, $4, $5, $6, 'registered', NULL),
				   ('waitlist', $1, $2, $3, $5, $7, 'waitlist', NULL),
				   ('withdrawn', $1, $2, $3, $8, $9, 'withdrawn', '2026-01-01T00:00:00Z')`,
					[
						ctx.orgId,
						ctx.festivalAId,
						ctx.duetClassA1Id,
						ctx.duetClassA2Id,
						ctx.parentAId,
						ctx.childA1Id,
						ctx.childA2Id,
						ctx.parentBId,
						ctx.childB1Id,
					],
				);
				expect(
					await ctx.regRepo.listSchedulingEligibleRegistrations(
						ctx.orgId,
						ctx.festivalAId,
						ctx.duetClassA1Id,
					),
				).toMatchObject([
					{ registrationId: "valid", registeredAt: "2026-01-02T00:00:00.000Z" },
				]);
				await expect(
					ctx.regRepo.listSchedulingEligibleRegistrations(
						ctx.orgId,
						ctx.festivalAId,
					),
				).rejects.toThrow(
					"Registered class registration missing-time is missing registeredAt.",
				);
				await sql.unsafe(
					`UPDATE ${ctx.schema}.class_registrations SET registered_at = '2026-01-03T00:00:00Z' WHERE id = 'missing-time'`,
				);
				expect(
					(
						await ctx.regRepo.listSchedulingEligibleRegistrations(
							ctx.orgId,
							ctx.festivalAId,
						)
					).map((row) => row.registrationId),
				).toEqual(["valid", "missing-time"]);
				expect(
					await ctx.regRepo.listSchedulingEligibleRegistrations(
						ctx.orgId,
						ctx.festivalBId,
					),
				).toEqual([]);
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);

	integrationTest(
		"collaborative defaults false, guards Draft creation/class-change, and blocks disabling collaborative across festivals until admin cleanup",
		async () => {
			const ctx = await seedFixture();
			try {
				const subtypes = await ctx.orgRepo.listRegistrationCatalogValues(
					ctx.orgId,
					"class_subtype",
				);
				const solo = subtypes.find((s) => s.id === ctx.soloSubtypeId);
				const duet = subtypes.find((s) => s.id === ctx.duetSubtypeId);
				expect(solo?.collaborative).toBe(false);
				expect(duet?.collaborative).toBe(true);

				// Reject Draft creation on non-collaborative class
				await expect(
					ctx.service.createDraft({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						festivalClassId: ctx.soloClassId,
						parentCustomerId: ctx.parentAId,
						childId: ctx.childA1Id,
						actor: { actorType: "parent", actorId: ctx.parentAId },
					}),
				).rejects.toThrow(/collaborative/i);

				// Allow Draft creation on collaborative class (in festival B — closed festival)
				const closedDraft = await ctx.service.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalBId,
					festivalClassId: ctx.duetClassBId,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(closedDraft.registration.state).toBe("draft");

				// Also create Draft in festival A and test class change rejection to non-collaborative class
				const draftA = await ctx.service.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.duetClassA1Id,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				await expect(
					ctx.service.changeDraftClass({
						organizationId: ctx.orgId,
						registrationId: draftA.registration.id,
						newFestivalClassId: ctx.soloClassId,
						actor: { actorType: "parent", actorId: ctx.parentAId },
					}),
				).rejects.toThrow(/collaborative/i);

				// Valid class change to another collaborative class preserves registration ID
				const moved = await ctx.service.changeDraftClass({
					organizationId: ctx.orgId,
					registrationId: draftA.registration.id,
					newFestivalClassId: ctx.duetClassA2Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(moved.registration.id).toBe(draftA.registration.id);
				expect(moved.registration.festivalClassId).toBe(ctx.duetClassA2Id);

				// Discard draftA as parent; closedDraft in festivalB STILL blocks disabling collaborative
				await ctx.service.discardDraft({
					organizationId: ctx.orgId,
					registrationId: draftA.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				await expect(
					ctx.orgRepo.updateRegistrationCatalogValue({
						organizationId: ctx.orgId,
						kind: "class_subtype",
						id: ctx.duetSubtypeId,
						collaborative: false,
					}),
				).rejects.toThrow(/Draft/i);

				// Draft was NOT auto-discarded
				const stillDraft = await ctx.regRepo.findById(
					ctx.orgId,
					closedDraft.registration.id,
				);
				expect(stillDraft?.state).toBe("draft");

				// Admin cleanup requires a reason
				await expect(
					ctx.service.discardDraft({
						organizationId: ctx.orgId,
						registrationId: closedDraft.registration.id,
						actor: { actorType: "admin", actorId: "admin-1" },
						reason: "   ",
					}),
				).rejects.toThrow(/reason/i);

				// Admin cleanup blocked while valid checkout exists
				const activeCheckout = await seedCheckoutIntentForRegistration(
					ctx,
					closedDraft.registration.id,
					"checkout_started",
					"30 minutes",
				);
				await expect(
					ctx.service.discardDraft({
						organizationId: ctx.orgId,
						registrationId: closedDraft.registration.id,
						actor: { actorType: "admin", actorId: "admin-1" },
						reason: "Clearing abandoned draft",
					}),
				).rejects.toThrow(/checkout|payment/i);

				// Admin cleanup also blocked while payment is needs_review (even if expired)
				await sql.unsafe(
					`UPDATE ${ctx.schema}.checkout_intents SET status = 'needs_review', expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
					[activeCheckout.intentId],
				);
				await expect(
					ctx.service.discardDraft({
						organizationId: ctx.orgId,
						registrationId: closedDraft.registration.id,
						actor: { actorType: "admin", actorId: "admin-1" },
						reason: "Clearing abandoned draft",
					}),
				).rejects.toThrow(/checkout|payment/i);

				// Once checkout is expired, admin cleanup succeeds with actor_type='admin', actor_id, reason
				await sql.unsafe(
					`UPDATE ${ctx.schema}.checkout_intents SET status = 'expired' WHERE id = $1`,
					[activeCheckout.intentId],
				);
				const adminDiscarded = await ctx.service.discardDraft({
					organizationId: ctx.orgId,
					registrationId: closedDraft.registration.id,
					actor: { actorType: "admin", actorId: "admin-1" },
					reason: "Cleanup blocking draft in closed festival",
				});
				expect(adminDiscarded.registration.state).toBe("discarded");
				expect(adminDiscarded.registration.checkoutIntentId).toBe(
					activeCheckout.intentId,
				);
				expect(adminDiscarded.transition?.actorType).toBe("admin");
				expect(adminDiscarded.transition?.actorId).toBe("admin-1");
				expect(adminDiscarded.transition?.reason).toBe(
					"Cleanup blocking draft in closed festival",
				);

				// Now disabling collaborative succeeds
				const updatedSubtype = await ctx.orgRepo.updateRegistrationCatalogValue(
					{
						organizationId: ctx.orgId,
						kind: "class_subtype",
						id: ctx.duetSubtypeId,
						collaborative: false,
					},
				);
				expect(updatedSubtype?.collaborative).toBe(false);
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);

	integrationTest(
		"Draft preserves ID through waitlist and registered, discard persists terminal state and frees active uniqueness",
		async () => {
			const ctx = await seedFixture();
			try {
				// Draft -> waitlist preserves exact ID and saves registration_metadata with checkout_intent_id = NULL
				const draft1 = await ctx.service.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.duetClassA1Id,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				const waitlisted = await ctx.service.submitDraftToWaitlist({
					organizationId: ctx.orgId,
					registrationId: draft1.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
					details: {
						teacherMembershipId: ctx.teacherMembershipId,
						accompanistMembershipId: ctx.accompanistMembershipId,
						repertoireJson: [
							{
								title: "Sonata in C",
								composer: "Mozart",
								durationSeconds: 240,
							},
						],
					},
				});
				expect(waitlisted.registration.id).toBe(draft1.registration.id);
				expect(waitlisted.registration.state).toBe("waitlist");
				expect(waitlisted.registration.queuedAt).not.toBeNull();

				const meta = await ctx.regRepo.findDetailsByRegistrationId(
					ctx.orgId,
					draft1.registration.id,
				);
				expect(meta).not.toBeNull();
				expect(meta?.classRegistrationId).toBe(draft1.registration.id);
				expect(meta?.checkoutIntentId).toBeNull();
				expect(meta?.teacherMembershipId).toBe(ctx.teacherMembershipId);
				expect(meta?.accompanistMembershipId).toBe(ctx.accompanistMembershipId);
				expect(meta?.repertoireJson).toHaveLength(1);

				// Draft -> registered preserves exact ID
				const draft2 = await ctx.service.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.duetClassA1Id,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA2Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				const confirmed = await ctx.service.confirmVerifiedPayment({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.duetClassA1Id,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA2Id,
					registrationId: draft2.registration.id,
					shopifyOrderGid: "gid://shopify/Order/draft2",
					shopifyOrderLineGid: "gid://shopify/LineItem/draft2",
					paidAmountCents: 3500,
					paidCurrencyCode: "USD",
					actor: { actorType: "system", actorId: "webhook" },
				});
				expect(confirmed.registration.id).toBe(draft2.registration.id);
				expect(confirmed.registration.state).toBe("registered");

				// Draft discard persists discarded row, preserves checkout link + transition history, frees uniqueness
				const draft3 = await ctx.service.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.duetClassA2Id,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				const expiredCheckout = await seedCheckoutIntentForRegistration(
					ctx,
					draft3.registration.id,
					"expired",
					"-10 minutes",
				);
				const discarded = await ctx.service.discardDraft({
					organizationId: ctx.orgId,
					registrationId: draft3.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(discarded.registration.state).toBe("discarded");
				expect(discarded.registration.discardedAt).not.toBeNull();
				expect(discarded.registration.checkoutIntentId).toBe(
					expiredCheckout.intentId,
				);

				// Discarded draft is excluded from normal family listByParent, but preserved for findById and audit history
				const parentListing = await ctx.regRepo.listByParent(
					ctx.orgId,
					ctx.parentAId,
					ctx.festivalAId,
				);
				expect(parentListing.map((r) => r.id)).not.toContain(
					draft3.registration.id,
				);
				expect(parentListing.map((r) => r.id)).toContain(
					draft1.registration.id,
				);
				expect(parentListing.map((r) => r.id)).toContain(
					draft2.registration.id,
				);
				const preservedDraft3 = await ctx.regRepo.findById(
					ctx.orgId,
					draft3.registration.id,
				);
				expect(preservedDraft3?.state).toBe("discarded");
				expect(preservedDraft3?.checkoutIntentId).toBe(
					expiredCheckout.intentId,
				);

				const history = await ctx.regRepo.listTransitions(
					ctx.orgId,
					draft3.registration.id,
				);
				expect(
					history.map((t) => `${t.fromState ?? "*"}->${t.toState}`),
				).toEqual(["*->draft", "draft->discarded"]);

				// Starting over creates a NEW registration ID
				const fresh = await ctx.service.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.duetClassA2Id,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(fresh.registration.id).not.toBe(draft3.registration.id);

				// Late payment cannot confirm discarded draft
				await expect(
					ctx.service.confirmVerifiedPayment({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						festivalClassId: ctx.duetClassA2Id,
						parentCustomerId: ctx.parentAId,
						childId: ctx.childA1Id,
						registrationId: draft3.registration.id,
						shopifyOrderGid: "gid://shopify/Order/late-discarded",
						shopifyOrderLineGid: "gid://shopify/LineItem/late-discarded",
						paidAmountCents: 3500,
						paidCurrencyCode: "USD",
						actor: { actorType: "system", actorId: "webhook" },
					}),
				).rejects.toThrow(/terminal|discarded|review/i);
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);

	integrationTest(
		"waitlist without checkout, promotion when full, offer reversal preserving queued_at, withdrawal, capacity accounting, and scheduling handoff",
		async () => {
			const ctx = await seedFixture();
			try {
				// Fill soloClass (capacity = 1) with childB1
				const paid = await ctx.service.confirmVerifiedPayment({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.soloClassId,
					parentCustomerId: ctx.parentBId,
					childId: ctx.childB1Id,
					shopifyOrderGid: "gid://shopify/Order/solo-full",
					shopifyOrderLineGid: "gid://shopify/LineItem/solo-full",
					paidAmountCents: 3500,
					paidCurrencyCode: "USD",
					actor: { actorType: "system", actorId: "webhook" },
				});
				expect(paid.registration.state).toBe("registered");

				// Complete waitlist submission without checkout for childA1
				const wait1 = await ctx.service.createWaitlistRegistration({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.soloClassId,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
					details: {
						teacherMembershipId: ctx.teacherMembershipId,
						accompanistMembershipId: null,
						repertoireJson: [
							{
								title: "Etude Op. 10",
								composer: "Chopin",
								durationSeconds: 180,
							},
						],
					},
				});
				expect(wait1.registration.state).toBe("waitlist");
				const originalQueuedAt = wait1.registration.queuedAt;
				expect(originalQueuedAt).not.toBeNull();

				// Check capacity accounting: only registered occupies capacity
				let cap = await ctx.regRepo.getCapacitySummary(
					ctx.orgId,
					ctx.soloClassId,
				);
				expect(cap?.registeredCount).toBe(1);
				expect(cap?.waitlistCount).toBe(1);
				expect(cap?.availableForRegistrationCount).toBe(0);
				expect(cap?.remainingCapacity).toBe(0);
				expect(cap?.isFull).toBe(true);

				// Promotion (waitlist -> available_for_registration) allowed EVEN WHEN FULL
				const offered = await ctx.service.offerWaitlistRegistration({
					organizationId: ctx.orgId,
					registrationId: wait1.registration.id,
					actor: { actorType: "admin", actorId: "admin-1" },
				});
				expect(offered.registration.state).toBe("available_for_registration");
				expect(offered.registration.queuedAt).toBe(originalQueuedAt);
				expect(offered.registration.offeredAt).not.toBeNull();

				// Offer reversal blocked while valid checkout exists
				const offerCheckout = await seedCheckoutIntentForRegistration(
					ctx,
					wait1.registration.id,
					"checkout_started",
					"20 minutes",
				);
				await expect(
					ctx.service.reverseOffer({
						organizationId: ctx.orgId,
						registrationId: wait1.registration.id,
						actor: { actorType: "admin", actorId: "admin-1" },
					}),
				).rejects.toThrow(/checkout|payment/i);

				// Unpaid withdrawal also blocked while valid checkout exists
				await expect(
					ctx.service.withdraw({
						organizationId: ctx.orgId,
						registrationId: wait1.registration.id,
						actor: { actorType: "parent", actorId: ctx.parentAId },
					}),
				).rejects.toThrow(/checkout|payment/i);

				// Expire checkout -> offer reversal succeeds and preserves original queued_at
				await sql.unsafe(
					`UPDATE ${ctx.schema}.checkout_intents SET status = 'expired' WHERE id = $1`,
					[offerCheckout.intentId],
				);
				const reversed = await ctx.service.reverseOffer({
					organizationId: ctx.orgId,
					registrationId: wait1.registration.id,
					actor: { actorType: "admin", actorId: "admin-1" },
				});
				expect(reversed.registration.state).toBe("waitlist");
				expect(reversed.registration.queuedAt).toBe(originalQueuedAt);

				// Unauthorized parent cannot withdraw (403)
				await expect(
					ctx.service.withdraw({
						organizationId: ctx.orgId,
						registrationId: wait1.registration.id,
						actor: { actorType: "parent", actorId: ctx.parentBId },
					}),
				).rejects.toMatchObject({ status: 403 });

				// Authorized withdrawal from waitlist reduces only waitlistCount
				const withdrawnWait = await ctx.service.withdraw({
					organizationId: ctx.orgId,
					registrationId: wait1.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(withdrawnWait.registration.state).toBe("withdrawn");
				cap = await ctx.regRepo.getCapacitySummary(ctx.orgId, ctx.soloClassId);
				expect(cap?.registeredCount).toBe(1);
				expect(cap?.waitlistCount).toBe(0);

				// Idempotent withdraw retry does not add a second transition
				const beforeTransitions = await ctx.regRepo.listTransitions(
					ctx.orgId,
					wait1.registration.id,
				);
				const retryWithdraw = await ctx.service.withdraw({
					organizationId: ctx.orgId,
					registrationId: wait1.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(retryWithdraw.idempotent).toBe(true);
				expect(retryWithdraw.transition).toBeNull();
				const afterTransitions = await ctx.regRepo.listTransitions(
					ctx.orgId,
					wait1.registration.id,
				);
				expect(afterTransitions).toHaveLength(beforeTransitions.length);

				// Fresh registration after withdrawal gets a NEW registration ID
				const freshWait = await ctx.service.createWaitlistRegistration({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.soloClassId,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(freshWait.registration.id).not.toBe(wait1.registration.id);

				// Offer freshWait then withdraw from available_for_registration
				await ctx.service.offerWaitlistRegistration({
					organizationId: ctx.orgId,
					registrationId: freshWait.registration.id,
					actor: { actorType: "admin", actorId: "admin-1" },
				});
				cap = await ctx.regRepo.getCapacitySummary(ctx.orgId, ctx.soloClassId);
				expect(cap?.availableForRegistrationCount).toBe(1);
				await ctx.service.withdraw({
					organizationId: ctx.orgId,
					registrationId: freshWait.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				cap = await ctx.regRepo.getCapacitySummary(ctx.orgId, ctx.soloClassId);
				expect(cap?.availableForRegistrationCount).toBe(0);
				expect(cap?.registeredCount).toBe(1);

				// Scheduling handoff returns ONLY registered entries
				const handoffBefore =
					await ctx.service.listSchedulingEligibleRegistrations(
						ctx.orgId,
						ctx.festivalAId,
					);
				expect(handoffBefore).toHaveLength(1);
				expect(handoffBefore[0]?.registrationId).toBe(paid.registration.id);
				expect(handoffBefore[0]?.state).toBe("registered");

				// Withdrawing registered releases capacity and removes from scheduling handoff
				await ctx.service.withdraw({
					organizationId: ctx.orgId,
					registrationId: paid.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentBId },
				});
				cap = await ctx.regRepo.getCapacitySummary(ctx.orgId, ctx.soloClassId);
				expect(cap?.registeredCount).toBe(0);
				expect(cap?.remainingCapacity).toBe(1);
				expect(cap?.isFull).toBe(false);

				const handoffAfter =
					await ctx.service.listSchedulingEligibleRegistrations(
						ctx.orgId,
						ctx.festivalAId,
					);
				expect(handoffAfter).toHaveLength(0);

				// Late payment cannot reopen withdrawn registration
				await expect(
					ctx.service.confirmVerifiedPayment({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						festivalClassId: ctx.soloClassId,
						parentCustomerId: ctx.parentBId,
						childId: ctx.childB1Id,
						registrationId: paid.registration.id,
						shopifyOrderGid: "gid://shopify/Order/late-withdrawn",
						shopifyOrderLineGid: "gid://shopify/LineItem/late-withdrawn",
						paidAmountCents: 3500,
						paidCurrencyCode: "USD",
						actor: { actorType: "system", actorId: "webhook" },
					}),
				).rejects.toThrow(/terminal|withdrawn|review/i);
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);

	integrationTest(
		"concurrency & races: duplicate active registration, withdraw+offer, draft+disableCollaborative, and idempotent payment confirmation",
		async () => {
			const ctx = await seedFixture();
			try {
				// 1. Concurrent duplicate active registration creation -> 1 succeeds, 1 conflicts
				const dupResults = await Promise.allSettled([
					ctx.service.createWaitlistRegistration({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						festivalClassId: ctx.soloClassId,
						parentCustomerId: ctx.parentAId,
						childId: ctx.childA1Id,
						actor: { actorType: "parent", actorId: ctx.parentAId },
					}),
					ctx.service.createWaitlistRegistration({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						festivalClassId: ctx.soloClassId,
						parentCustomerId: ctx.parentAId,
						childId: ctx.childA1Id,
						actor: { actorType: "parent", actorId: ctx.parentAId },
					}),
				]);
				const dupFulfilled = dupResults.filter((r) => r.status === "fulfilled");
				const dupRejected = dupResults.filter((r) => r.status === "rejected");
				expect(dupFulfilled).toHaveLength(1);
				expect(dupRejected).toHaveLength(1);

				// 2. Concurrent withdraw + offer on same waitlist registration -> consistent final state & transitions
				const waitReg = (
					dupFulfilled[0] as PromiseFulfilledResult<
						Awaited<
							ReturnType<ClassRegistrationService["createWaitlistRegistration"]>
						>
					>
				).value.registration;
				await Promise.allSettled([
					ctx.service.withdraw({
						organizationId: ctx.orgId,
						registrationId: waitReg.id,
						actor: { actorType: "parent", actorId: ctx.parentAId },
					}),
					ctx.service.offerWaitlistRegistration({
						organizationId: ctx.orgId,
						registrationId: waitReg.id,
						actor: { actorType: "admin", actorId: "admin-1" },
					}),
				]);
				const finalWait = await ctx.regRepo.findById(ctx.orgId, waitReg.id);
				const waitHistory = await ctx.regRepo.listTransitions(
					ctx.orgId,
					waitReg.id,
				);
				expect(finalWait?.state).toBe("withdrawn");
				expect(waitHistory[waitHistory.length - 1]?.toState).toBe("withdrawn");
				for (let i = 1; i < waitHistory.length; i += 1) {
					expect(waitHistory[i]?.fromState).toBe(waitHistory[i - 1]?.toState);
				}

				// 3. Concurrent draft creation + disabling collaborative -> NEVER leaves a Draft under collaborative=false
				await Promise.allSettled([
					ctx.service.createDraft({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						festivalClassId: ctx.duetClassA1Id,
						parentCustomerId: ctx.parentAId,
						childId: ctx.childA2Id,
						actor: { actorType: "parent", actorId: ctx.parentAId },
					}),
					ctx.orgRepo.updateRegistrationCatalogValue({
						organizationId: ctx.orgId,
						kind: "class_subtype",
						id: ctx.duetSubtypeId,
						collaborative: false,
					}),
				]);
				const subtypesAfter = await ctx.orgRepo.listRegistrationCatalogValues(
					ctx.orgId,
					"class_subtype",
				);
				const duetAfter = subtypesAfter.find((s) => s.id === ctx.duetSubtypeId);
				const draftsAfter = await ctx.regRepo.listByClass(
					ctx.orgId,
					ctx.duetClassA1Id,
				);
				const activeDraftCount = draftsAfter.filter(
					(r) => r.state === "draft",
				).length;
				// Invariant: NEVER (collaborative === false && activeDraftCount > 0)
				expect(
					!(duetAfter?.collaborative === false && activeDraftCount > 0),
				).toBe(true);

				// 4. Idempotent retry of confirmVerifiedPayment with same shopify_order_line_gid
				const orderLineGid = `gid://shopify/LineItem/idem-${randomUUID().slice(0, 8)}`;
				const firstPay = await ctx.service.confirmVerifiedPayment({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.soloClassId,
					parentCustomerId: ctx.parentBId,
					childId: ctx.childB1Id,
					shopifyOrderGid: "gid://shopify/Order/idem-1",
					shopifyOrderLineGid: orderLineGid,
					paidAmountCents: 3500,
					paidCurrencyCode: "USD",
					actor: { actorType: "system", actorId: "webhook" },
				});
				const secondPay = await ctx.service.confirmVerifiedPayment({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.soloClassId,
					parentCustomerId: ctx.parentBId,
					childId: ctx.childB1Id,
					shopifyOrderGid: "gid://shopify/Order/idem-1",
					shopifyOrderLineGid: orderLineGid,
					paidAmountCents: 3500,
					paidCurrencyCode: "USD",
					actor: { actorType: "system", actorId: "webhook" },
				});
				expect(secondPay.registration.id).toBe(firstPay.registration.id);
				expect(secondPay.idempotent).toBe(true);
				expect(secondPay.transition).toBeNull();
				const payTransitions = await ctx.regRepo.listTransitions(
					ctx.orgId,
					firstPay.registration.id,
				);
				expect(payTransitions).toHaveLength(1);
				expect(payTransitions[0]?.toState).toBe("registered");
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);
});
