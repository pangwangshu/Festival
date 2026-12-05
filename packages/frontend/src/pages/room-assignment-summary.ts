import {
	type DailyRoomAssignmentsResponse,
	effectiveRoomDay,
	roomSatisfiesPianoRequirement,
	type SchedulingCapacityConfig,
	type SchedulingCapacityResponse,
	schedulingEquipmentFingerprint,
} from "@festival/common";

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
	const assignments = new Map(
		schedule.assignments.map((item) => [
			JSON.stringify([item.date, item.roomId]),
			item,
		]),
	);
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
		summary.netMinutes += day.usableMinutes;
		const assignment = assignments.get(JSON.stringify([day.date, day.roomId]));
		const room = rooms.get(day.roomId);
		const qualified = judges.get(
			assignment?.adjudicatorId ?? "",
		)?.qualifiedClassIds;
		const verified = effectiveRoomDay(
			config,
			day.date,
			day.roomId,
		)?.verifications;
		const unverified = (assignment?.classIds ?? []).some((classId) => {
			const catalogClass = catalog.get(classId);
			const rule = rules.get(classId);
			if (!catalogClass?.isActive || !qualified?.includes(classId)) {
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
	return summary;
}

export function formatMinutes(minutes: number): string {
	return `${minutes.toLocaleString()} min`;
}
