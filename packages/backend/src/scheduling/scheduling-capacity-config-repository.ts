import type { SchedulingCapacityConfig } from "@festival/common";
import { sql } from "bun";
import { AppError } from "../errors/app-error.js";
import { postgresSchemaName } from "../repo/postgres-schema.js";
import type { AssignmentScope } from "./daily-room-assignment-repository.js";

export interface SchedulingCapacityConfigRevision {
	revision: number;
	config: SchedulingCapacityConfig;
}

export interface SaveSchedulingCapacityConfig {
	expectedRevision: number;
	config: SchedulingCapacityConfig;
	actorUid: string;
}

export interface SchedulingCapacityConfigRepository {
	currentConfig(
		scope: AssignmentScope,
	): Promise<SchedulingCapacityConfigRevision>;
	saveConfig(
		scope: AssignmentScope,
		input: SaveSchedulingCapacityConfig,
	): Promise<SchedulingCapacityConfigRevision>;
}

function emptyRevision(): SchedulingCapacityConfigRevision {
	return { revision: 0, config: { classRules: [], roomDays: [] } };
}

export function staleSchedulingCapacityRevision() {
	return new AppError(
		"Scheduling capacity configuration has changed. Reload the current revision before saving.",
		409,
	);
}

export class PostgresSchedulingCapacityConfigRepository
	implements SchedulingCapacityConfigRepository
{
	private readonly table: string;

	constructor(schema: string) {
		this.table = `${postgresSchemaName(schema)}.scheduling_capacity_revisions`;
	}

	async currentConfig(scope: AssignmentScope) {
		const rows = await sql.unsafe<SchedulingCapacityConfigRevision[]>(
			`SELECT revision, config FROM ${this.table}
			 WHERE organization_id = $1 AND festival_id = $2 ORDER BY revision DESC LIMIT 1`,
			[scope.organizationId, scope.festivalId],
		);
		return rows[0] ?? emptyRevision();
	}

	async saveConfig(
		scope: AssignmentScope,
		input: SaveSchedulingCapacityConfig,
	) {
		// The unique revision key arbitrates simultaneous inserts from the same snapshot.
		const rows = await sql.unsafe<SchedulingCapacityConfigRevision[]>(
			`INSERT INTO ${this.table} (organization_id, festival_id, revision, config, actor_uid)
			 SELECT $1, $2, $3::bigint + 1, $4::text::jsonb, $5
			 WHERE $3::bigint = (SELECT COALESCE(MAX(revision), 0) FROM ${this.table}
			                      WHERE organization_id = $1 AND festival_id = $2)
			 ON CONFLICT (organization_id, festival_id, revision) DO NOTHING
			 RETURNING revision, config`,
			[
				scope.organizationId,
				scope.festivalId,
				input.expectedRevision,
				JSON.stringify(input.config),
				input.actorUid,
			],
		);
		if (!rows[0]) throw staleSchedulingCapacityRevision();
		return rows[0];
	}
}

export class InMemorySchedulingCapacityConfigRepository
	implements SchedulingCapacityConfigRepository
{
	private readonly latestByFestival = new Map<
		string,
		SchedulingCapacityConfigRevision
	>();

	async currentConfig({ organizationId, festivalId }: AssignmentScope) {
		const latest = this.latestByFestival.get(
			JSON.stringify([organizationId, festivalId]),
		);
		return latest ? structuredClone(latest) : emptyRevision();
	}

	async saveConfig(
		{ organizationId, festivalId }: AssignmentScope,
		input: SaveSchedulingCapacityConfig,
	) {
		const key = JSON.stringify([organizationId, festivalId]);
		const revision = this.latestByFestival.get(key)?.revision ?? 0;
		if (revision !== input.expectedRevision)
			throw staleSchedulingCapacityRevision();
		const latest = {
			revision: revision + 1,
			config: structuredClone(input.config),
		};
		this.latestByFestival.set(key, latest);
		return structuredClone(latest);
	}
}
