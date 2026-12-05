import { describe, expect, test } from "bun:test";
import { buildInMemoryRegistrationRecord } from "../../../src/domains/class-registration/in-memory-class-registration-helpers.js";
import { InMemoryClassRegistrationRepository } from "../../../src/domains/class-registration/in-memory-class-registration-repository.js";
import {
	querySchedulingEligibleRegistrations,
	type SqlRunner,
} from "../../../src/domains/class-registration/postgres-class-registration-read-queries.js";

describe("scheduling eligible registration handoff", () => {
	test("in-memory scopes registered rows and rejects a missing registration timestamp", async () => {
		const repo = new InMemoryClassRegistrationRepository();
		const snapshot = repo.snapshotState();
		const record = buildInMemoryRegistrationRecord({
			organizationId: "org",
			festivalId: "festival",
			festivalClassId: "class",
			parentCustomerId: "parent",
			childId: "child",
			state: "registered",
			now: "2026-01-01T00:00:00.000Z",
		});
		snapshot.records.set(record.id, record);
		snapshot.records.set("waitlist", {
			...record,
			id: "waitlist",
			state: "waitlist",
		});
		repo.restoreState(snapshot);

		expect(
			await repo.listSchedulingEligibleRegistrations(
				"org",
				"festival",
				"other",
			),
		).toEqual([]);
		await expect(
			repo.listSchedulingEligibleRegistrations("org", "festival", "class"),
		).rejects.toThrow(
			`Registered class registration ${record.id} is missing registeredAt.`,
		);

		record.registeredAt = "2026-01-02T00:00:00.000Z";
		repo.restoreState(snapshot);
		expect(
			await repo.listSchedulingEligibleRegistrations(
				"org",
				"festival",
				"class",
			),
		).toMatchObject([
			{ registrationId: record.id, registeredAt: record.registeredAt },
		]);
	});

	test("postgres rejects null rather than converting it to the string null", async () => {
		const row = {
			id: "reg",
			organization_id: "org",
			festival_id: "festival",
			festival_class_id: "class",
			parent_customer_id: "parent",
			child_id: "child",
			registered_at: null as Date | null,
		};
		const runner = {
			unsafe: async () => [row],
		} as unknown as SqlRunner;

		await expect(
			querySchedulingEligibleRegistrations(runner, "orgs", "org", "festival"),
		).rejects.toThrow(
			"Registered class registration reg is missing registeredAt.",
		);
		row.registered_at = new Date("2026-01-02T00:00:00.000Z");
		expect(
			await querySchedulingEligibleRegistrations(
				runner,
				"orgs",
				"org",
				"festival",
			),
		).toMatchObject([
			{ registrationId: "reg", registeredAt: "2026-01-02T00:00:00.000Z" },
		]);
	});
});
