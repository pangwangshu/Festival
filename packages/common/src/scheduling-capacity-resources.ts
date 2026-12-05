import type { DailyRoomAssignmentsResponse } from "./daily-room-assignments.js";
import type {
	SchedulingCapacityCatalogClass,
	SchedulingCapacityClassRule,
	SchedulingCapacityConfig,
	SchedulingCapacityHours,
	SchedulingCapacityInput,
	SchedulingCapacityInterval,
	SchedulingCapacityIssue,
	SchedulingCapacityRoomDay,
	SchedulingCapacityRoomReview,
} from "./scheduling-capacity-types.js";
import {
	ADJUDICATOR_DAY_BUDGET_MINUTES,
	FULL_DAY_LUNCH_MINUTES,
	LONG_BREAK_MINUTES,
	parseTimeOfDayMinutes,
} from "./scheduling-defaults.js";

type Room = DailyRoomAssignmentsResponse["rooms"][number];
type MinuteInterval = [start: number, end: number];

export interface CapacityResource {
	key: string;
	room: Room;
	adjudicatorId: string | null;
	qualifiedClassIds: Set<string>;
	verificationByClassId: Map<string, string>;
	availableIntervalMinutes: number[];
	review: SchedulingCapacityRoomReview;
}

export function schedulingEquipmentFingerprint(
	room: Room,
	catalogClass: SchedulingCapacityCatalogClass,
	rule: SchedulingCapacityClassRule,
): string {
	return JSON.stringify([
		room.id,
		room.name,
		room.pianoConfigurations
			.map(({ pianoType, count }) => [pianoType, count])
			.sort(),
		catalogClass.id,
		catalogClass.displayName,
		catalogClass.divisionId,
		catalogClass.classSubtypeName,
		rule.code,
		rule.requiredPianoType,
		rule.minimumPianoCount,
		rule.otherEquipment,
	]);
}

// The piano inventory check from #469. Other equipment requires staff verification.
export function roomSatisfiesPianoRequirement(
	room: Room,
	{ requiredPianoType, minimumPianoCount }: SchedulingCapacityClassRule,
): boolean {
	if (minimumPianoCount <= 0 && !requiredPianoType) return true;
	const matchingCount = requiredPianoType
		? room.pianoConfigurations
				.filter((cfg) => cfg.pianoType === requiredPianoType)
				.reduce((sum, cfg) => sum + cfg.count, 0)
		: room.pianoConfigurations.reduce((sum, cfg) => sum + cfg.count, 0);
	const effectiveMin = requiredPianoType
		? Math.max(1, minimumPianoCount)
		: minimumPianoCount;
	return matchingCount >= effectiveMin;
}

function toMinutes(interval: SchedulingCapacityInterval): MinuteInterval {
	return [
		parseTimeOfDayMinutes(interval.startTime),
		parseTimeOfDayMinutes(interval.endTime),
	];
}

// The interval union from #469, preserving boundaries to check contiguous time.
function mergeIntervals(intervals: MinuteInterval[]): MinuteInterval[] {
	const merged: MinuteInterval[] = [];
	for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
		const previous = merged.at(-1);
		if (previous && start <= previous[1])
			previous[1] = Math.max(previous[1], end);
		else merged.push([start, end]);
	}
	return merged;
}

function minutesIn(intervals: MinuteInterval[]): number {
	return intervals.reduce((sum, [start, end]) => sum + end - start, 0);
}

function fitsInside(
	[start, end]: MinuteInterval,
	[open, close]: MinuteInterval,
): boolean {
	return open <= start && start < end && end <= close;
}

function validBreakPattern(
	dayType: SchedulingCapacityHours["dayType"],
	breaks: MinuteInterval[],
	lunch: MinuteInterval | null,
): boolean {
	if (breaks.some(([start, end]) => end - start !== LONG_BREAK_MINUTES))
		return false;
	if (dayType === "half") return breaks.length === 1 && lunch === null;
	return (
		breaks.length === 2 &&
		lunch !== null &&
		lunch[1] - lunch[0] === FULL_DAY_LUNCH_MINUTES &&
		breaks[0][1] <= lunch[0] &&
		lunch[1] <= breaks[1][0]
	);
}

function roomHoursIntervals(settings: SchedulingCapacityHours) {
	const hours = toMinutes(settings);
	const lunch = settings.lunch && toMinutes(settings.lunch);
	const breaks = settings.breaks.map(toMinutes).sort((a, b) => a[0] - b[0]);
	return {
		hours,
		lunch,
		breaks,
		reserved: lunch ? [...breaks, lunch] : breaks,
	};
}

function checkRoomHours(
	dayType: SchedulingCapacityHours["dayType"],
	{ hours, lunch, breaks, reserved }: ReturnType<typeof roomHoursIntervals>,
): SchedulingCapacityIssue | null {
	const [open, close] = hours;
	if (!(open < close) || !reserved.every((item) => fitsInside(item, hours))) {
		return {
			code: "invalid-room-intervals",
			message:
				"Use increasing hours and keep lunch and breaks within the room hours.",
		};
	}
	if (!validBreakPattern(dayType, breaks, lunch)) {
		return {
			code: "invalid-room-intervals",
			message:
				"A full day needs a 30-minute lunch between two 10-minute breaks. A half day needs one 10-minute break.",
		};
	}
	if (close - open <= minutesIn(reserved)) {
		return {
			code: "zero-usable-room-minutes",
			message: "Hours must allow time for adjudication after lunch and breaks.",
		};
	}
	return null;
}

export function schedulingCapacityHoursIssue(
	settings: SchedulingCapacityHours,
): SchedulingCapacityIssue | null {
	return checkRoomHours(settings.dayType, roomHoursIntervals(settings));
}

function evaluateRoomHours(
	settings: SchedulingCapacityRoomDay,
	review: SchedulingCapacityRoomReview,
): number[] {
	const hourIntervals = roomHoursIntervals(settings);
	const { hours, reserved } = hourIntervals;
	const [open, close] = hours;
	const blocked = settings.blockedIntervals.map(toMinutes);
	const intervals = [...reserved, ...blocked];
	review.rawMinutes = open < close ? close - open : 0;
	if (
		!review.rawMinutes ||
		!intervals.every((item) => fitsInside(item, hours))
	) {
		review.issues.push({
			code: "invalid-room-intervals",
			message:
				"Use increasing hours and keep lunch, breaks, and unavailable times within the room hours.",
		});
		return [];
	}
	const mergedBlocked = mergeIntervals(blocked);
	const allUnavailable = mergeIntervals(intervals);
	review.blockedMinutes = minutesIn(mergedBlocked);
	review.breakAndLunchMinutes = minutesIn(reserved);
	const hoursIssue = checkRoomHours(settings.dayType, hourIntervals);
	if (hoursIssue) {
		review.issues.push(hoursIssue);
		return [];
	}
	if (
		minutesIn(allUnavailable) !==
		review.blockedMinutes + review.breakAndLunchMinutes
	) {
		review.issues.push({
			code: "invalid-room-intervals",
			message: "Keep lunch and breaks separate from unavailable times.",
		});
		return [];
	}
	const available: number[] = [];
	let start = open;
	for (const [blockStart, blockEnd] of allUnavailable) {
		if (blockStart > start) available.push(blockStart - start);
		start = blockEnd;
	}
	if (close > start) available.push(close - start);
	if (available.length === 0) {
		review.issues.push({
			code: "zero-usable-room-minutes",
			message: "All room hours are reserved or unavailable.",
		});
	}
	return available;
}

function roomDayKey(date: string, roomId: string): string {
	return JSON.stringify([date, roomId]);
}

export function effectiveRoomDay(
	config: SchedulingCapacityConfig,
	date: string,
	roomId: string,
): SchedulingCapacityRoomDay | undefined {
	const roomDay = config.roomDays.find(
		(row) => row.date === date && row.roomId === roomId,
	);
	return resolveRoomDay(config, date, roomId, roomDay);
}

function resolveRoomDay(
	config: SchedulingCapacityConfig,
	date: string,
	roomId: string,
	roomDay: SchedulingCapacityRoomDay | undefined,
): SchedulingCapacityRoomDay | undefined {
	if (roomDay && !roomDay.useDefaultHours) return roomDay;
	if (!config.defaultHours) return undefined;
	return {
		date,
		roomId,
		...config.defaultHours,
		blockedIntervals: roomDay?.blockedIntervals ?? [],
		verifications: roomDay?.verifications ?? [],
	};
}

export function buildCapacityResources({
	schedule,
	config,
}: SchedulingCapacityInput): CapacityResource[] {
	const getKey = ({ date, roomId }: { date: string; roomId: string }) =>
		roomDayKey(date, roomId);
	const assignments = new Map(
		schedule.assignments.map((row) => [getKey(row), row]),
	);
	const settingsByDay = new Map(
		config.roomDays.map((row) => [getKey(row), row]),
	);
	const judges = new Map(
		schedule.adjudicators.map((judge) => [judge.id, judge]),
	);
	const activeClassIds = new Set(schedule.classes.map(({ id }) => id));
	return schedule.dates.flatMap((date) =>
		schedule.rooms.map((room) => {
			const key = roomDayKey(date, room.id);
			const assignment = assignments.get(key);
			const judge = assignment && judges.get(assignment.adjudicatorId);
			const settings = resolveRoomDay(
				config,
				date,
				room.id,
				settingsByDay.get(key),
			);
			const review: SchedulingCapacityRoomReview = {
				date,
				roomId: room.id,
				roomName: room.name,
				adjudicatorName: judge?.name ?? null,
				rawMinutes: 0,
				blockedMinutes: 0,
				breakAndLunchMinutes: 0,
				usableMinutes: 0,
				issues: [],
			};
			const availableIntervalMinutes = settings
				? evaluateRoomHours(settings, review)
				: [];
			if (!judge)
				review.issues.push({
					code: "unassigned-room",
					message: "No adjudicator is assigned.",
				});
			if (judge && !settings)
				review.issues.push({
					code: "missing-room-hours",
					message: "Enter room hours, lunch, breaks, and any unavailable time.",
				});
			const qualifiedClassIds = new Set(
				assignment?.classIds.filter(
					(id) =>
						activeClassIds.has(id) && judge?.qualifiedClassIds.includes(id),
				),
			);
			if (judge && qualifiedClassIds.size === 0)
				review.issues.push({
					code: "no-qualified-room-classes",
					message:
						"No active assigned class matches the adjudicator’s qualifications.",
				});
			if (qualifiedClassIds.size > 0) {
				review.usableMinutes = Math.min(
					ADJUDICATOR_DAY_BUDGET_MINUTES,
					availableIntervalMinutes.reduce((sum, length) => sum + length, 0),
				);
			}
			return {
				key,
				room,
				review,
				adjudicatorId: judge?.id ?? null,
				qualifiedClassIds,
				availableIntervalMinutes,
				verificationByClassId: new Map(
					settings?.verifications.map(({ classId, fingerprint }) => [
						classId,
						fingerprint,
					]),
				),
			};
		}),
	);
}
