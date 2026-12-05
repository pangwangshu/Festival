import type {
	ClassRegistrationActorType,
	ClassRegistrationCapacitySummary,
	ClassRegistrationRecord,
	ClassRegistrationSnapshot,
	ClassRegistrationState,
	ClassRegistrationTransitionRecord,
	RepertoirePiece,
	SchedulingEligibleRegistrationHandoff,
} from "@festival/common";
import type { sql } from "bun";
import type { ClassRegistrationDetailsRecord } from "./types.js";

export type SqlRunner = Pick<typeof sql, "unsafe">;

export interface ClassRegistrationRow {
	id: string;
	organization_id: string;
	festival_id: string;
	festival_class_id: string;
	parent_customer_id: string;
	child_id: string;
	state: string;
	queued_at: string | Date | null;
	offered_at: string | Date | null;
	registered_at: string | Date | null;
	withdrawn_at: string | Date | null;
	discarded_at: string | Date | null;
	checkout_intent_id: string | null;
	checkout_intent_line_id: string | null;
	shopify_order_gid: string | null;
	shopify_order_line_gid: string | null;
	paid_amount_cents: number | string | null;
	paid_currency_code: string | null;
	admitted_cart_reference: string | null;
	capacity_at_allocation: number | string | null;
	placed_count_before_allocation: number | string | null;
	created_at: string | Date;
	updated_at: string | Date;
}

export interface ClassRegistrationTransitionRow {
	id: string | number;
	organization_id: string;
	registration_id: string;
	festival_id: string;
	festival_class_id: string;
	from_state: string | null;
	to_state: string;
	actor_type: string;
	actor_id: string | null;
	reason: string | null;
	metadata: unknown;
	occurred_at: string | Date;
}

interface RegistrationDetailsRow {
	id: string;
	organization_id: string;
	festival_id: string;
	class_registration_id: string;
	checkout_intent_id: string | null;
	checkout_intent_line_id: string | null;
	teacher_membership_id: string;
	accompanist_membership_id: string | null;
	repertoire_json: unknown;
	registration_snapshot: unknown;
	created_at: string | Date;
}

interface CapacitySummaryRow {
	festival_class_id: string;
	capacity: number | string;
	registered_count: number | string;
	waitlist_count: number | string;
	available_count: number | string;
	draft_count: number | string;
}

export const REGISTRATION_SELECT_COLUMNS = `id, organization_id, festival_id, festival_class_id, parent_customer_id, child_id,
	state, queued_at, offered_at, registered_at, withdrawn_at, discarded_at,
	checkout_intent_id, checkout_intent_line_id, shopify_order_gid, shopify_order_line_gid,
	paid_amount_cents, paid_currency_code, admitted_cart_reference,
	capacity_at_allocation, placed_count_before_allocation, created_at, updated_at`;

export function toIsoOrNull(value: string | Date | null): string | null {
	if (value === null || value === undefined) return null;
	return value instanceof Date ? value.toISOString() : String(value);
}

export function toIso(value: string | Date): string {
	return value instanceof Date ? value.toISOString() : String(value);
}

function parseJson<T>(raw: unknown, fallback: T): T {
	if (raw === null || raw === undefined) return fallback;
	if (typeof raw === "string") return JSON.parse(raw) as T;
	return raw as T;
}

export function mapClassRegistrationRow(
	row: ClassRegistrationRow,
): ClassRegistrationRecord {
	return {
		id: row.id,
		organizationId: row.organization_id,
		festivalId: row.festival_id,
		festivalClassId: row.festival_class_id,
		parentCustomerId: row.parent_customer_id,
		childId: row.child_id,
		state: row.state as ClassRegistrationState,
		queuedAt: toIsoOrNull(row.queued_at),
		offeredAt: toIsoOrNull(row.offered_at),
		registeredAt: toIsoOrNull(row.registered_at),
		withdrawnAt: toIsoOrNull(row.withdrawn_at),
		discardedAt: toIsoOrNull(row.discarded_at),
		checkoutIntentId: row.checkout_intent_id,
		checkoutIntentLineId: row.checkout_intent_line_id,
		shopifyOrderGid: row.shopify_order_gid,
		shopifyOrderLineGid: row.shopify_order_line_gid,
		paidAmountCents:
			row.paid_amount_cents === null ? null : Number(row.paid_amount_cents),
		paidCurrencyCode: row.paid_currency_code,
		admittedCartReference: row.admitted_cart_reference,
		capacityAtAllocation:
			row.capacity_at_allocation === null
				? null
				: Number(row.capacity_at_allocation),
		placedCountBeforeAllocation:
			row.placed_count_before_allocation === null
				? null
				: Number(row.placed_count_before_allocation),
		createdAt: toIso(row.created_at),
		updatedAt: toIso(row.updated_at),
	};
}

export function mapTransitionRow(
	row: ClassRegistrationTransitionRow,
): ClassRegistrationTransitionRecord {
	return {
		id: String(row.id),
		organizationId: row.organization_id,
		registrationId: row.registration_id,
		festivalId: row.festival_id,
		festivalClassId: row.festival_class_id,
		fromState: (row.from_state as ClassRegistrationState | null) ?? null,
		toState: row.to_state as ClassRegistrationState,
		actorType: row.actor_type as ClassRegistrationActorType,
		actorId: row.actor_id,
		reason: row.reason,
		metadata: parseJson<Record<string, unknown> | null>(row.metadata, null),
		occurredAt: toIso(row.occurred_at),
	};
}

function mapDetailsRow(
	row: RegistrationDetailsRow,
): ClassRegistrationDetailsRecord {
	return {
		id: row.id,
		organizationId: row.organization_id,
		festivalId: row.festival_id,
		classRegistrationId: row.class_registration_id,
		checkoutIntentId: row.checkout_intent_id,
		checkoutIntentLineId: row.checkout_intent_line_id,
		teacherMembershipId: row.teacher_membership_id,
		accompanistMembershipId: row.accompanist_membership_id,
		repertoireJson: parseJson<RepertoirePiece[]>(row.repertoire_json, []),
		registrationSnapshot: parseJson<ClassRegistrationSnapshot | null>(
			row.registration_snapshot,
			null,
		),
		createdAt: toIso(row.created_at),
	};
}

export async function queryClassRegistrationById(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	registrationId: string,
): Promise<ClassRegistrationRecord | null> {
	const rows = (await runner.unsafe(
		`SELECT ${REGISTRATION_SELECT_COLUMNS}
		 FROM ${schema}.class_registrations
		 WHERE organization_id = $1 AND id = $2
		 LIMIT 1`,
		[organizationId, registrationId],
	)) as ClassRegistrationRow[];
	return rows[0] ? mapClassRegistrationRow(rows[0]) : null;
}

export async function queryActiveClassRegistrationByChild(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalId: string,
	festivalClassId: string,
	childId: string,
): Promise<ClassRegistrationRecord | null> {
	const rows = (await runner.unsafe(
		`SELECT ${REGISTRATION_SELECT_COLUMNS}
		 FROM ${schema}.class_registrations
		 WHERE organization_id = $1
		   AND festival_id = $2
		   AND festival_class_id = $3
		   AND child_id = $4
		   AND state IN ('draft', 'waitlist', 'available_for_registration', 'registered')
		 LIMIT 1`,
		[organizationId, festivalId, festivalClassId, childId],
	)) as ClassRegistrationRow[];
	return rows[0] ? mapClassRegistrationRow(rows[0]) : null;
}

export async function queryClassRegistrationsByClass(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalClassId: string,
): Promise<ClassRegistrationRecord[]> {
	const rows = (await runner.unsafe(
		`SELECT ${REGISTRATION_SELECT_COLUMNS}
		 FROM ${schema}.class_registrations
		 WHERE organization_id = $1 AND festival_class_id = $2
		 ORDER BY created_at ASC, id ASC`,
		[organizationId, festivalClassId],
	)) as ClassRegistrationRow[];
	return rows.map(mapClassRegistrationRow);
}

export async function queryClassRegistrationsByParent(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	parentCustomerId: string,
	festivalId?: string,
): Promise<ClassRegistrationRecord[]> {
	const rows = (await runner.unsafe(
		`SELECT ${REGISTRATION_SELECT_COLUMNS}
		 FROM ${schema}.class_registrations
		 WHERE organization_id = $1
		   AND parent_customer_id = $2
		   AND state <> 'discarded'
		   AND ($3::text IS NULL OR festival_id = $3)
		 ORDER BY created_at ASC, id ASC`,
		[organizationId, parentCustomerId, festivalId ?? null],
	)) as ClassRegistrationRow[];
	return rows.map(mapClassRegistrationRow);
}

export async function queryClassRegistrationTransitions(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	registrationId: string,
): Promise<ClassRegistrationTransitionRecord[]> {
	const rows = (await runner.unsafe(
		`SELECT id, organization_id, registration_id, festival_id, festival_class_id,
		        from_state, to_state, actor_type, actor_id, reason, metadata, occurred_at
		 FROM ${schema}.class_registration_transitions
		 WHERE organization_id = $1 AND registration_id = $2
		 ORDER BY id ASC`,
		[organizationId, registrationId],
	)) as ClassRegistrationTransitionRow[];
	return rows.map(mapTransitionRow);
}

export async function queryClassRegistrationDetails(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	registrationId: string,
): Promise<ClassRegistrationDetailsRecord | null> {
	const rows = (await runner.unsafe(
		`SELECT id, organization_id, festival_id, class_registration_id,
		        checkout_intent_id, checkout_intent_line_id, teacher_membership_id,
		        accompanist_membership_id, repertoire_json, registration_snapshot, created_at
		 FROM ${schema}.registration_metadata
		 WHERE organization_id = $1 AND class_registration_id = $2
		 LIMIT 1`,
		[organizationId, registrationId],
	)) as RegistrationDetailsRow[];
	return rows[0] ? mapDetailsRow(rows[0]) : null;
}

export async function queryClassRegistrationCapacitySummary(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalClassId: string,
): Promise<ClassRegistrationCapacitySummary | null> {
	const rows = (await runner.unsafe(
		`SELECT c.id AS festival_class_id,
		        c.capacity,
		        COUNT(*) FILTER (WHERE r.state = 'registered')::integer AS registered_count,
		        COUNT(*) FILTER (WHERE r.state = 'waitlist')::integer AS waitlist_count,
		        COUNT(*) FILTER (WHERE r.state = 'available_for_registration')::integer AS available_count,
		        COUNT(*) FILTER (WHERE r.state = 'draft')::integer AS draft_count
		 FROM ${schema}.festival_class_configurations c
		 LEFT JOIN ${schema}.class_registrations r
		   ON r.organization_id = c.organization_id
		  AND r.festival_class_id = c.id
		 WHERE c.organization_id = $1 AND c.id = $2
		 GROUP BY c.id, c.capacity`,
		[organizationId, festivalClassId],
	)) as CapacitySummaryRow[];
	const row = rows[0];
	if (!row) return null;
	const capacity = Number(row.capacity);
	const registeredCount = Number(row.registered_count);
	const remainingCapacity = Math.max(0, capacity - registeredCount);
	return {
		festivalClassId: row.festival_class_id,
		capacity,
		registeredCount,
		waitlistCount: Number(row.waitlist_count),
		availableForRegistrationCount: Number(row.available_count),
		draftCount: Number(row.draft_count),
		remainingCapacity,
		isFull: remainingCapacity === 0,
	};
}

export async function querySchedulingEligibleRegistrations(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalId: string,
	festivalClassId?: string,
): Promise<SchedulingEligibleRegistrationHandoff[]> {
	const rows = (await runner.unsafe(
		`SELECT id, organization_id, festival_id, festival_class_id,
		        parent_customer_id, child_id, registered_at
		 FROM ${schema}.class_registrations
		 WHERE organization_id = $1
		   AND festival_id = $2
		   AND ($3::text IS NULL OR festival_class_id = $3)
		   AND state = 'registered'
		 ORDER BY registered_at ASC, id ASC`,
		[organizationId, festivalId, festivalClassId ?? null],
	)) as Array<{
		id: string;
		organization_id: string;
		festival_id: string;
		festival_class_id: string;
		parent_customer_id: string;
		child_id: string;
		registered_at: string | Date | null;
	}>;
	return rows.map((row) => {
		if (row.registered_at === null) {
			throw new Error(
				`Registered class registration ${row.id} is missing registeredAt.`,
			);
		}
		return {
			registrationId: row.id,
			organizationId: row.organization_id,
			festivalId: row.festival_id,
			festivalClassId: row.festival_class_id,
			parentCustomerId: row.parent_customer_id,
			childId: row.child_id,
			state: "registered",
			registeredAt: toIso(row.registered_at),
		};
	});
}
