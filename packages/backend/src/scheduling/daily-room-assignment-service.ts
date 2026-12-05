import { randomUUID } from "node:crypto";
import type {
	DailyRoomAssignmentDto,
	DailyRoomAssignmentsResponse,
	FestivalRecord,
	SaveDailyRoomAssignmentInput,
	SaveSchedulingAdjudicatorInput,
	SchedulingCapacityCatalogClass,
} from "@festival/common";
import { AppError } from "../errors/app-error.js";
import type { OrganizationRepository } from "../repo/organization-repository.js";
import type { RoomRepository } from "../rooms/room-repository.js";
import {
	type AssignmentScope,
	type DailyRoomAssignmentRepository,
	requireQualifiedClasses,
} from "./daily-room-assignment-repository.js";

type SchedulingCatalog = Pick<
	OrganizationRepository,
	| "findFestivalByShortName"
	| "findFestivalClassConfigurationsByIds"
	| "listFestivalClassConfigurations"
	| "listDivisions"
	| "listRegistrationCatalogValues"
>;

function festivalDates({ startDate, endDate }: FestivalRecord): string[] {
	const dates: string[] = [];
	const day = new Date(`${startDate}T00:00:00Z`);
	const last = Date.parse(`${endDate}T00:00:00Z`);
	while (day.valueOf() <= last) {
		dates.push(day.toISOString().slice(0, 10));
		day.setUTCDate(day.getUTCDate() + 1);
	}
	return dates;
}

export class DailyRoomAssignmentService {
	constructor(
		private readonly catalog: SchedulingCatalog,
		private readonly rooms: RoomRepository | undefined,
		private readonly repository: DailyRoomAssignmentRepository,
	) {}

	async getSchedule(
		organizationId: string,
		shortName: string,
	): Promise<DailyRoomAssignmentsResponse> {
		const festival = await this.requireFestival(organizationId, shortName);
		return (await this.getScheduleWithCatalog(festival)).schedule;
	}

	async getScheduleWithCatalog(
		festival: FestivalRecord,
		includeInactive = false,
	): Promise<{
		schedule: DailyRoomAssignmentsResponse;
		classes: SchedulingCapacityCatalogClass[];
	}> {
		const { organizationId } = festival;
		const scope = { organizationId, festivalId: festival.id };
		const [rooms, classes, divisions, subtypes, adjudicators, assignments] =
			await Promise.all([
				this.listRooms(scope),
				this.catalog.listFestivalClassConfigurations(
					organizationId,
					festival.id,
					!includeInactive,
				),
				this.catalog.listDivisions(organizationId),
				this.catalog.listRegistrationCatalogValues(
					organizationId,
					"class_subtype",
				),
				this.repository.listAdjudicators(scope),
				this.repository.listAssignments(scope),
			]);
		const divisionNames = new Map(
			divisions.map(({ id, displayName }) => [id, displayName]),
		);
		const subtypeNames = new Map(
			subtypes.map(({ id, displayName }) => [id, displayName]),
		);
		const schedule: DailyRoomAssignmentsResponse = {
			dates: festivalDates(festival),
			rooms: rooms.map(({ id, name, pianoConfigurations }) => ({
				id,
				name,
				pianoConfigurations,
			})),
			classes: classes
				.filter(({ isActive }) => isActive)
				.map(({ id, displayName, divisionId, classSubtypeId }) => ({
					id,
					displayName,
					divisionId,
					classSubtypeId,
					divisionName: divisionNames.get(divisionId),
					classSubtypeName: subtypeNames.get(classSubtypeId),
				})),
			adjudicators,
			assignments,
		};
		return {
			schedule,
			classes: classes.map(
				({ id, displayName, divisionId, classSubtypeId, isActive }) => ({
					id,
					displayName,
					divisionId,
					divisionName: divisionNames.get(divisionId),
					classSubtypeName: subtypeNames.get(classSubtypeId),
					isActive,
				}),
			),
		};
	}

	async createAdjudicator(
		organizationId: string,
		shortName: string,
		input: SaveSchedulingAdjudicatorInput,
	) {
		const festival = await this.requireFestival(organizationId, shortName);
		const scope = { organizationId, festivalId: festival.id };
		await this.requireFestivalClasses(scope, input.qualifiedClassIds);
		const adjudicator = { id: randomUUID(), ...input };
		await this.repository.createAdjudicator(scope, adjudicator);
		return adjudicator;
	}

	async updateAdjudicator(
		organizationId: string,
		shortName: string,
		adjudicatorId: string,
		input: SaveSchedulingAdjudicatorInput,
	) {
		const festival = await this.requireFestival(organizationId, shortName);
		const scope = { organizationId, festivalId: festival.id };
		await this.requireFestivalClasses(scope, input.qualifiedClassIds);
		return this.repository.updateAdjudicator(scope, adjudicatorId, input);
	}

	async saveAssignment(
		organizationId: string,
		shortName: string,
		date: string,
		roomId: string,
		input: SaveDailyRoomAssignmentInput,
	) {
		const festival = await this.requireFestival(organizationId, shortName);
		const scope = { organizationId, festivalId: festival.id };
		if (!festivalDates(festival).includes(date)) {
			throw new AppError("Select a date within this festival.", 400);
		}
		const [rooms] = await Promise.all([
			this.listRooms(scope),
			this.requireFestivalClasses(scope, input.classIds),
		]);
		if (!rooms.some((room) => room.id === roomId)) {
			throw new AppError("Room not found in this festival.", 404);
		}
		const assignment: DailyRoomAssignmentDto = { date, roomId, ...input };
		await this.repository.saveAssignment(scope, assignment);
		return assignment;
	}

	async deleteAssignment(
		organizationId: string,
		shortName: string,
		date: string,
		roomId: string,
	) {
		const festival = await this.requireFestival(organizationId, shortName);
		const scope = { organizationId, festivalId: festival.id };
		if (!festivalDates(festival).includes(date)) {
			throw new AppError("Select a date within this festival.", 400);
		}
		return {
			deleted: await this.repository.deleteAssignment(scope, date, roomId),
		};
	}

	async requireFestival(organizationId: string, shortName: string) {
		const festival = await this.catalog.findFestivalByShortName(
			organizationId,
			shortName,
		);
		if (!festival) throw new AppError("Festival not found.", 404);
		return festival;
	}

	private listRooms(scope: AssignmentScope) {
		if (!this.rooms) throw new AppError("Rooms are unavailable.", 503);
		return this.rooms.listRooms(scope.organizationId, scope.festivalId);
	}

	private async requireFestivalClasses(
		scope: AssignmentScope,
		classIds: string[],
	) {
		const available = await this.catalog.findFestivalClassConfigurationsByIds(
			scope.organizationId,
			scope.festivalId,
			classIds,
		);
		requireQualifiedClasses(
			available.filter(({ isActive }) => isActive).map(({ id }) => id),
			classIds,
			"Select active classes from this festival.",
			400,
		);
	}
}
