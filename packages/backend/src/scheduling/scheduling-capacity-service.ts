import {
	evaluateSchedulingCapacity,
	type FestivalRecord,
	resolveSchedulingReservations,
	type SchedulingCapacityConfig,
	type SchedulingCapacityHours,
	type SchedulingCapacityInput,
	type SchedulingCapacityResponse,
	schedulingAdjudicatorWindowIssues,
	schedulingCapacityDateIssues,
	schedulingCapacityHoursIssue,
} from "@festival/common";
import type { ClassRegistrationService } from "../domains/class-registration/index.js";
import { AppError } from "../errors/app-error.js";
import type { DailyRoomAssignmentService } from "./daily-room-assignment-service.js";
import {
	type SaveSchedulingCapacityConfig,
	type SchedulingCapacityConfigRepository,
	staleSchedulingCapacityRevision,
} from "./scheduling-capacity-config-repository.js";

type CapacityResources = Omit<SchedulingCapacityInput, "config">;
type CapacityProposal = Omit<SaveSchedulingCapacityConfig, "actorUid">;
export type SchedulingCapacityRegistrationReader = Pick<
	ClassRegistrationService,
	"listSchedulingEligibleRegistrations"
>;

function getConfigScope({ schedule, classes }: CapacityResources) {
	return {
		classIds: new Set(classes.map(({ id }) => id)),
		dates: new Set(schedule.dates),
		roomIds: new Set(schedule.rooms.map(({ id }) => id)),
	};
}

function removeOutdatedConfig(
	config: SchedulingCapacityConfig,
	resources: CapacityResources,
): SchedulingCapacityConfig {
	const { classIds, dates, roomIds } = getConfigScope(resources);
	return {
		...config,
		classRules: config.classRules.filter(({ classId }) =>
			classIds.has(classId),
		),
		roomDays: config.roomDays
			.filter(({ date, roomId }) => dates.has(date) && roomIds.has(roomId))
			.map((roomDay) => ({
				...roomDay,
				verifications: roomDay.verifications.filter(({ classId }) =>
					classIds.has(classId),
				),
			})),
	};
}

function validateConfig(
	config: SchedulingCapacityConfig,
	resources: CapacityResources,
) {
	const { classIds, dates, roomIds } = getConfigScope(resources);
	const [dateIssue] = schedulingCapacityDateIssues(
		resources.schedule.dates,
		config,
	);
	if (dateIssue) throw new AppError(dateIssue.message, 400);
	if (config.classRules.some(({ classId }) => !classIds.has(classId))) {
		throw new AppError("Select classes from this festival.", 400);
	}
	for (const { date, roomId, verifications } of config.roomDays) {
		if (!dates.has(date) || !roomIds.has(roomId)) {
			throw new AppError("Select rooms and dates from this festival.", 400);
		}
		if (verifications.some(({ classId }) => !classIds.has(classId))) {
			throw new AppError(
				"Verify equipment for classes from this festival.",
				400,
			);
		}
	}
}

function hoursKey(hours: SchedulingCapacityHours): string {
	return JSON.stringify([
		hours.startTime,
		hours.endTime,
		hours.dayType,
		hours.lunch ? [hours.lunch.startTime, hours.lunch.endTime] : null,
		hours.breaks.map(({ startTime, endTime }) => [startTime, endTime]).sort(),
		hours.reservationWindows,
	]);
}

function validateChangedHours(
	config: SchedulingCapacityConfig,
	previous: SchedulingCapacityConfig,
	resources: CapacityResources,
) {
	// The full configuration contains unchanged room-days from earlier revisions.
	// Validate the hours being changed so legacy rows do not block unrelated edits.
	if (
		config.defaultHours &&
		(!previous.defaultHours ||
			hoursKey(config.defaultHours) !== hoursKey(previous.defaultHours))
	) {
		const issue = schedulingCapacityHoursIssue(config.defaultHours);
		if (issue)
			throw new AppError(`Festival default hours. ${issue.message}`, 400);
	}
	const oldRows = new Map(
		previous.roomDays.map((row) => [
			JSON.stringify([row.date, row.roomId]),
			row,
		]),
	);
	for (const row of config.roomDays) {
		const old = oldRows.get(JSON.stringify([row.date, row.roomId]));
		const changedOverride =
			!row.useDefaultHours &&
			(!old || old.useDefaultHours || hoursKey(old) !== hoursKey(row));
		const changedRoomDay =
			changedOverride ||
			!old ||
			Boolean(old.useDefaultHours) !== Boolean(row.useDefaultHours) ||
			JSON.stringify(old.blockedIntervals) !==
				JSON.stringify(row.blockedIntervals);
		if (!changedRoomDay) continue;
		const issue = changedOverride ? schedulingCapacityHoursIssue(row) : null;
		const effectiveHours = row.useDefaultHours ? config.defaultHours : row;
		// Default-only edits still surface inherited conflicts in the preview.
		// Direct room-day edits must leave its flexible reservations feasible.
		const reservationConflict =
			effectiveHours?.reservationWindows &&
			!resolveSchedulingReservations(effectiveHours, row.blockedIntervals);
		if (issue || reservationConflict) {
			const room = resources.schedule.rooms.find(({ id }) => id === row.roomId);
			throw new AppError(
				`${room?.name ?? row.roomId} on ${row.date}. ${issue?.message ?? "Lunch and breaks must fit around unavailable times."}`,
				400,
			);
		}
	}
}

function validateChangedAdjudicatorWindows(
	proposed: SchedulingCapacityInput,
	previous: SchedulingCapacityConfig,
) {
	// A qualification or daily assignment may have changed since the last save.
	// Surface existing conflicts in the report while allowing unrelated repairs.
	const existing = new Set(
		schedulingAdjudicatorWindowIssues({ ...proposed, config: previous }).map(
			({ code, message }) => JSON.stringify([code, message]),
		),
	);
	const issue = schedulingAdjudicatorWindowIssues(proposed).find(
		({ code, message }) => !existing.has(JSON.stringify([code, message])),
	);
	if (issue) throw new AppError(issue.message, 400);
}

export class SchedulingCapacityService {
	constructor(
		private readonly dailyRooms: DailyRoomAssignmentService,
		private readonly registrations: SchedulingCapacityRegistrationReader,
		private readonly configRepository: SchedulingCapacityConfigRepository,
	) {}

	async getCapacity(
		organizationId: string,
		shortName: string,
	): Promise<SchedulingCapacityResponse> {
		const festival = await this.dailyRooms.requireFestival(
			organizationId,
			shortName,
		);
		const [resources, { revision, config }] = await Promise.all([
			this.loadResources(festival),
			this.configRepository.currentConfig({
				organizationId,
				festivalId: festival.id,
			}),
		]);
		const input = {
			...resources,
			config: removeOutdatedConfig(config, resources),
		};
		return { ...input, revision, review: evaluateSchedulingCapacity(input) };
	}

	async saveCapacity(
		organizationId: string,
		shortName: string,
		input: SaveSchedulingCapacityConfig,
	): Promise<SchedulingCapacityResponse> {
		const { scope, response } = await this.prepareCapacity(
			organizationId,
			shortName,
			input,
		);
		const saved = await this.configRepository.saveConfig(scope, input);
		return { ...response, ...saved };
	}

	async previewCapacity(
		organizationId: string,
		shortName: string,
		input: CapacityProposal,
	): Promise<SchedulingCapacityResponse> {
		const { response } = await this.prepareCapacity(
			organizationId,
			shortName,
			input,
		);
		return response;
	}

	private async prepareCapacity(
		organizationId: string,
		shortName: string,
		input: CapacityProposal,
	) {
		const festival = await this.dailyRooms.requireFestival(
			organizationId,
			shortName,
		);
		const scope = { organizationId, festivalId: festival.id };
		const [resources, current] = await Promise.all([
			this.loadResources(festival),
			this.configRepository.currentConfig(scope),
		]);
		if (current.revision !== input.expectedRevision)
			throw staleSchedulingCapacityRevision();
		validateConfig(input.config, resources);
		validateChangedHours(input.config, current.config, resources);
		const proposed = {
			...resources,
			config: input.config,
		};
		validateChangedAdjudicatorWindows(proposed, current.config);
		return {
			scope,
			response: {
				...proposed,
				revision: current.revision,
				review: evaluateSchedulingCapacity(proposed),
			},
		};
	}

	private async loadResources(
		festival: FestivalRecord,
	): Promise<CapacityResources> {
		const [{ schedule, classes }, registrations] = await Promise.all([
			this.dailyRooms.getScheduleWithCatalog(festival, true),
			this.registrations.listSchedulingEligibleRegistrations(
				festival.organizationId,
				festival.id,
			),
		]);
		const counts = new Map<string, number>();
		for (const { festivalClassId } of registrations) {
			counts.set(festivalClassId, (counts.get(festivalClassId) ?? 0) + 1);
		}
		return { schedule, classes, confirmedCounts: Object.fromEntries(counts) };
	}
}
