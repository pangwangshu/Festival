import type { DailyRoomAssignmentsResponse } from "./daily-room-assignments.js";
import {
	effectiveSchedulingAdjudicatorWindows,
	effectiveSchedulingDates,
	resolveSchedulingReservations,
} from "./scheduling-capacity-settings.js";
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
	availableByClass: Map<string, number[]>;
	hasExplicitWindows: boolean;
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
function mergeIntervals(
	intervals: MinuteInterval[],
	mergeAdjacent = true,
): MinuteInterval[] {
	const merged: MinuteInterval[] = [];
	for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
		const previous = merged.at(-1);
		if (
			previous &&
			(mergeAdjacent ? start <= previous[1] : start < previous[1])
		)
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

function roomHoursIntervals(
	settings: SchedulingCapacityHours,
	blockedIntervals: SchedulingCapacityInterval[] = [],
) {
	const hours = toMinutes(settings);
	const reservations = resolveSchedulingReservations(
		settings,
		blockedIntervals,
	);
	const lunch = reservations?.lunch && toMinutes(reservations.lunch);
	const breaks = (reservations?.breaks ?? [])
		.map(toMinutes)
		.sort((a, b) => a[0] - b[0]);
	return {
		hours,
		lunch: lunch ?? null,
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
): MinuteInterval[] {
	const hourIntervals = roomHoursIntervals(settings, settings.blockedIntervals);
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
	const available: MinuteInterval[] = [];
	let start = open;
	for (const [blockStart, blockEnd] of allUnavailable) {
		if (blockStart > start) available.push([start, blockStart]);
		start = blockEnd;
	}
	if (close > start) available.push([start, close]);
	if (available.length === 0) {
		review.issues.push({
			code: "zero-usable-room-minutes",
			message: "All room hours are reserved or unavailable.",
		});
	}
	if (settings.reservationWindows)
		review.issues.push({
			code: "flexible-reservation-estimate",
			message:
				"Capacity uses one feasible lunch and break placement. Generation will validate the final placement.",
		});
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
		...(roomDay?.adjudicatorWindows !== undefined
			? { adjudicatorWindows: roomDay.adjudicatorWindows }
			: {}),
		blockedIntervals: roomDay?.blockedIntervals ?? [],
		verifications: roomDay?.verifications ?? [],
	};
}

function withinWindow(
	intervals: MinuteInterval[],
	[open, close]: MinuteInterval,
): MinuteInterval[] {
	return intervals
		.map(
			([start, end]): MinuteInterval => [
				Math.max(open, start),
				Math.min(close, end),
			],
		)
		.filter(([start, end]) => start < end);
}

type AdjudicatorWindow = ReturnType<
	typeof effectiveSchedulingAdjudicatorWindows
>[number];

function windowResources(
	windows: AdjudicatorWindow[],
	room: Room,
	review: SchedulingCapacityRoomReview,
	available: MinuteInterval[],
	settings: SchedulingCapacityRoomDay | undefined,
	judges: Map<string, DailyRoomAssignmentsResponse["adjudicators"][number]>,
	activeClasses: Set<string>,
): CapacityResource[] {
	const byJudge = new Map<string, AdjudicatorWindow[]>();
	for (const window of windows) {
		if (!judges.has(window.adjudicatorId)) continue;
		const rows = byJudge.get(window.adjudicatorId) ?? [];
		rows.push(window);
		byJudge.set(window.adjudicatorId, rows);
	}
	const verificationByClassId = new Map(
		settings?.verifications.map(({ classId, fingerprint }) => [
			classId,
			fingerprint,
		]),
	);
	return [...byJudge].map(([adjudicatorId, rows]) => {
		const qualified = judges.get(adjudicatorId)?.qualifiedClassIds ?? [];
		const byClass = new Map<string, MinuteInterval[]>();
		const all: MinuteInterval[] = [];
		for (const window of rows) {
			const classIds = window.classIds.filter(
				(id) => activeClasses.has(id) && qualified.includes(id),
			);
			if (classIds.length === 0) continue;
			const intervals = withinWindow(available, toMinutes(window));
			all.push(...intervals);
			for (const id of classIds) {
				const prior = byClass.get(id) ?? [];
				prior.push(...intervals);
				byClass.set(id, prior);
			}
		}
		const availableIntervalMinutes = mergeIntervals(all).map(
			([start, end]) => end - start,
		);
		const availableByClass = new Map(
			[...byClass].map(([id, intervals]) => [
				id,
				mergeIntervals(intervals, false).map(([start, end]) => end - start),
			]),
		);
		const usableMinutes = Math.min(
			ADJUDICATOR_DAY_BUDGET_MINUTES,
			minutesIn(mergeIntervals(all)),
		);
		return {
			key: JSON.stringify([review.date, room.id, adjudicatorId]),
			room,
			review: { ...review, usableMinutes },
			adjudicatorId,
			qualifiedClassIds: new Set(byClass.keys()),
			availableByClass,
			hasExplicitWindows: settings?.adjudicatorWindows !== undefined,
			availableIntervalMinutes,
			verificationByClassId,
		};
	});
}

export function buildCapacityResources(input: SchedulingCapacityInput) {
	const { schedule, config } = input;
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
	const windowsByDay = new Map<string, AdjudicatorWindow[]>();
	for (const window of effectiveSchedulingAdjudicatorWindows(input)) {
		const key = getKey(window);
		const windows = windowsByDay.get(key) ?? [];
		windows.push(window);
		windowsByDay.set(key, windows);
	}
	const roomDays: SchedulingCapacityRoomReview[] = [];
	const resources = effectiveSchedulingDates(schedule.dates, config)
		.flatMap((date) =>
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
				const windows = windowsByDay.get(key) ?? [];
				const judgeNames = [
					...new Set(
						windows
							.map(({ adjudicatorId }) => judges.get(adjudicatorId)?.name)
							.filter(Boolean),
					),
				];
				const hasJudge =
					judgeNames.length > 0 ||
					(settings?.adjudicatorWindows === undefined && Boolean(judge));
				const review: SchedulingCapacityRoomReview = {
					date,
					roomId: room.id,
					roomName: room.name,
					adjudicatorName:
						judgeNames.join(", ") || (hasJudge ? (judge?.name ?? null) : null),
					rawMinutes: 0,
					blockedMinutes: 0,
					breakAndLunchMinutes: 0,
					usableMinutes: 0,
					issues: [],
				};
				const available = settings ? evaluateRoomHours(settings, review) : [];
				if (!hasJudge)
					review.issues.push({
						code: "unassigned-room",
						message: "No adjudicator is assigned.",
					});
				if (hasJudge && !settings)
					review.issues.push({
						code: "missing-room-hours",
						message:
							"Enter room hours, lunch, breaks, and any unavailable time.",
					});
				const roomResources = windowResources(
					windows,
					room,
					review,
					available,
					settings,
					judges,
					activeClassIds,
				);
				review.adjudicatorMinutes = roomResources.flatMap((resource) =>
					resource.adjudicatorId === null
						? []
						: [
								{
									adjudicatorId: resource.adjudicatorId,
									usableMinutes: resource.review.usableMinutes,
								},
							],
				);
				if (
					hasJudge &&
					settings &&
					roomResources.every(
						({ qualifiedClassIds }) => qualifiedClassIds.size === 0,
					)
				)
					review.issues.push({
						code: "no-qualified-room-classes",
						message:
							"No active assigned class matches the adjudicator’s qualifications.",
					});
				review.usableMinutes = Math.min(
					minutesIn(available),
					roomResources.reduce(
						(sum, resource) => sum + resource.review.usableMinutes,
						0,
					),
				);
				roomDays.push(review);
				return roomResources;
			}),
		)
		.flat();
	return { resources, roomDays };
}
