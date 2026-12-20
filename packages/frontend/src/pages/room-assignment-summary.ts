import {
	ADJUDICATOR_DAY_BUDGET_MINUTES,
	type DailyRoomAssignmentsResponse,
	effectiveRoomDay,
	effectiveSchedulingAdjudicatorWindows,
	effectiveSchedulingDates,
	roomSatisfiesPianoRequirement,
	type SchedulingCapacityConfig,
	type SchedulingCapacityResponse,
	schedulingEquipmentFingerprint,
} from "@festival/common";

export function withEffectiveSchedulingDates(
	schedule: DailyRoomAssignmentsResponse,
	config: SchedulingCapacityConfig | undefined,
): DailyRoomAssignmentsResponse {
	return config
		? {
				...schedule,
				dates: effectiveSchedulingDates(schedule.dates, config),
			}
		: schedule;
}

const HOURS_ISSUE_CODES = new Set([
	"missing-room-hours",
	"invalid-room-intervals",
	"zero-usable-room-minutes",
	"no-qualified-room-classes",
]);

export function describeAssignmentHours(
	config: SchedulingCapacityConfig | undefined,
	date: string,
	roomId: string,
) {
	if (!config) return undefined;
	const settings = effectiveRoomDay(config, date, roomId);
	if (!settings) return undefined;
	const override = config.roomDays.some(
		(row) => row.date === date && row.roomId === roomId && !row.useDefaultHours,
	);
	return {
		time: `${settings.startTime}–${settings.endTime}`,
		source: override ? "Room-day override" : "Festival default",
		adjudicatorWindowCount: settings.adjudicatorWindows?.length,
	};
}

export interface RoomAssignmentCoverage {
	totalRoomDays: number;
	assignedRoomDays: number;
}

export interface AdjudicationMinutesSummary {
	staffedRoomDays: number;
	countedRoomDays: number;
	netMinutes: number;
	incompleteRoomDays: number;
	equipmentUnverifiedRoomDays: number;
}

export function summarizeAssignmentCoverage(
	schedule: DailyRoomAssignmentsResponse,
): RoomAssignmentCoverage {
	const dates = new Set(schedule.dates);
	const roomIds = new Set(schedule.rooms.map((room) => room.id));
	const adjudicatorIds = new Set(schedule.adjudicators.map(({ id }) => id));
	const assigned = new Set(
		schedule.assignments
			.filter(
				(item) =>
					dates.has(item.date) &&
					roomIds.has(item.roomId) &&
					adjudicatorIds.has(item.adjudicatorId),
			)
			.map((item) => JSON.stringify([item.date, item.roomId])),
	);
	return {
		totalRoomDays: dates.size * roomIds.size,
		assignedRoomDays: assigned.size,
	};
}

// Review rows are already one per date and room, using effective default or room-specific hours.
export function summarizeAdjudicationMinutes(
	capacity: SchedulingCapacityResponse,
): AdjudicationMinutesSummary {
	const { schedule, config, classes } = capacity;
	const rooms = new Map(schedule.rooms.map((room) => [room.id, room]));
	const catalog = new Map(classes.map((item) => [item.id, item]));
	const rules = new Map(config.classRules.map((rule) => [rule.classId, rule]));
	const judges = new Map(schedule.adjudicators.map((item) => [item.id, item]));
	const windows = effectiveSchedulingAdjudicatorWindows(capacity);
	const minutesByJudgeDay = new Map<string, number>();
	const summary: AdjudicationMinutesSummary = {
		staffedRoomDays: 0,
		countedRoomDays: 0,
		netMinutes: 0,
		incompleteRoomDays: 0,
		equipmentUnverifiedRoomDays: 0,
	};
	for (const day of capacity.review.roomDays) {
		if (day.adjudicatorName === null) continue;
		summary.staffedRoomDays += 1;
		if (day.issues.some(({ code }) => HOURS_ISSUE_CODES.has(code))) {
			summary.incompleteRoomDays += 1;
			continue;
		}
		summary.countedRoomDays += 1;
		if (day.adjudicatorMinutes) {
			for (const item of day.adjudicatorMinutes) {
				const key = JSON.stringify([day.date, item.adjudicatorId]);
				const previous = minutesByJudgeDay.get(key) ?? 0;
				minutesByJudgeDay.set(
					key,
					Math.min(
						ADJUDICATOR_DAY_BUDGET_MINUTES,
						previous + item.usableMinutes,
					),
				);
			}
		} else {
			summary.netMinutes += day.usableMinutes;
		}
		const room = rooms.get(day.roomId);
		const qualifiedClasses = new Set(
			windows
				.filter(
					(window) => window.date === day.date && window.roomId === day.roomId,
				)
				.flatMap((window) =>
					window.classIds.filter((id) =>
						judges.get(window.adjudicatorId)?.qualifiedClassIds.includes(id),
					),
				),
		);
		const verified = effectiveRoomDay(
			config,
			day.date,
			day.roomId,
		)?.verifications;
		const unverified = [...qualifiedClasses].some((classId) => {
			const catalogClass = catalog.get(classId);
			const rule = rules.get(classId);
			if (!catalogClass?.isActive) {
				return false;
			}
			return (
				!room ||
				!rule ||
				!roomSatisfiesPianoRequirement(room, rule) ||
				verified?.find((item) => item.classId === classId)?.fingerprint !==
					schedulingEquipmentFingerprint(room, catalogClass, rule)
			);
		});
		if (unverified) summary.equipmentUnverifiedRoomDays += 1;
	}
	summary.netMinutes += [...minutesByJudgeDay.values()].reduce(
		(sum, minutes) => sum + minutes,
		0,
	);
	return summary;
}

export function formatMinutes(minutes: number): string {
	return `${minutes.toLocaleString()} min`;
}
