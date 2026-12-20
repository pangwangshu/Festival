import type {
	SchedulingCapacityAdjudicatorWindow,
	SchedulingCapacityClassRule,
	SchedulingCapacityConfig,
	SchedulingCapacityInput,
	SchedulingCapacityIssue,
} from "./scheduling-capacity-types.js";
import {
	DEFAULT_ACCOMPANIST_GAP_MINUTES,
	DEFAULT_BETWEEN_CLASS_GAP_MINUTES,
	isConcertoClassCode,
	isWednesdayDate,
	schedulingSectionLimits,
} from "./scheduling-defaults.js";

export * from "./scheduling-reservation-windows.js";

export function effectiveSchedulingGaps(
	config: Pick<
		SchedulingCapacityConfig,
		"accompanistGapMinutes" | "transitionFormGapMinutes"
	>,
) {
	return {
		accompanistGapMinutes:
			config.accompanistGapMinutes ?? DEFAULT_ACCOMPANIST_GAP_MINUTES,
		transitionFormGapMinutes:
			config.transitionFormGapMinutes ?? DEFAULT_BETWEEN_CLASS_GAP_MINUTES,
	};
}

export function effectiveSchedulingPlacementGroup(
	rule: Pick<
		SchedulingCapacityClassRule,
		"code" | "maxSectionsPerPlacementGroup" | "allowTueWedSplit"
	>,
) {
	return {
		maxSectionsPerPlacementGroup:
			rule.maxSectionsPerPlacementGroup !== undefined
				? rule.maxSectionsPerPlacementGroup
				: isConcertoClassCode(rule.code)
					? null
					: 2,
		allowTueWedSplit: rule.allowTueWedSplit,
	};
}

export function effectiveSchedulingSectionLimits(
	rule: Pick<SchedulingCapacityClassRule, "playingMinutes" | "sectionLimits">,
): { min: number; max: number; source: "default" | "override" } {
	return rule.sectionLimits
		? { ...rule.sectionLimits, source: "override" }
		: { ...schedulingSectionLimits(rule.playingMinutes), source: "default" };
}

export function effectiveSchedulingDates(
	scheduleDates: string[],
	config: SchedulingCapacityConfig,
): string[] {
	const range = config.festivalDates;
	return range
		? scheduleDates.filter(
				(date) => range.startDate <= date && date <= range.endDate,
			)
		: scheduleDates;
}

export function schedulingCapacityDateIssues(
	scheduleDates: string[],
	config: SchedulingCapacityConfig,
): SchedulingCapacityIssue[] {
	const issues: SchedulingCapacityIssue[] = [];
	const range = config.festivalDates;
	if (
		range &&
		(range.startDate > range.endDate ||
			!scheduleDates.includes(range.startDate) ||
			!scheduleDates.includes(range.endDate))
	) {
		issues.push({
			code: "invalid-festival-dates",
			message: "Select a scheduling date range within the festival dates.",
		});
	}
	const deadline = config.wednesdayDeadline;
	if (
		deadline &&
		(!isWednesdayDate(deadline) ||
			!effectiveSchedulingDates(scheduleDates, config).includes(deadline))
	) {
		issues.push({
			code: "invalid-wednesday-deadline",
			message: "Select a Wednesday deadline within the scheduling dates.",
		});
	}
	return issues;
}

export function effectiveSchedulingWednesday(
	scheduleDates: string[],
	config: SchedulingCapacityConfig,
): string | null {
	const dateRange = effectiveSchedulingDates(scheduleDates, config);
	const wednesdayDeadline = config.wednesdayDeadline;
	if (wednesdayDeadline) {
		return dateRange.includes(wednesdayDeadline) &&
			isWednesdayDate(wednesdayDeadline)
			? wednesdayDeadline
			: null;
	}
	return [...dateRange].sort().find(isWednesdayDate) ?? null;
}

interface EffectiveAdjudicatorWindow
	extends SchedulingCapacityAdjudicatorWindow {
	date: string;
	roomId: string;
}

export function effectiveSchedulingAdjudicatorWindows({
	schedule,
	config,
}: SchedulingCapacityInput): EffectiveAdjudicatorWindow[] {
	const activeClasses = new Set(schedule.classes.map(({ id }) => id));
	const judges = new Map(
		schedule.adjudicators.map((judge) => [judge.id, judge]),
	);
	const dates = effectiveSchedulingDates(schedule.dates, config);
	return dates.flatMap((date) =>
		schedule.rooms.flatMap(({ id: roomId }) => {
			const saved = config.roomDays.find(
				(row) => row.date === date && row.roomId === roomId,
			);
			if (saved?.adjudicatorWindows !== undefined) {
				return saved.adjudicatorWindows.map((window) => ({
					date,
					roomId,
					...window,
				}));
			}
			const hours =
				saved && !saved.useDefaultHours ? saved : config.defaultHours;
			const assignment = schedule.assignments.find(
				(row) => row.date === date && row.roomId === roomId,
			);
			const judge = assignment && judges.get(assignment.adjudicatorId);
			if (!hours || !assignment || !judge) return [];
			return [
				{
					date,
					roomId,
					adjudicatorId: judge.id,
					startTime: hours.startTime,
					endTime: hours.endTime,
					classIds: assignment.classIds.filter(
						(id) =>
							activeClasses.has(id) && judge.qualifiedClassIds.includes(id),
					),
				},
			];
		}),
	);
}

function windowIssue(
	window: EffectiveAdjudicatorWindow,
	message: string,
	code = "invalid-adjudicator-window",
): SchedulingCapacityIssue {
	return {
		code,
		message: `Room ${window.roomId} on ${window.date}, ${window.startTime}–${window.endTime} (${window.adjudicatorId}): ${message}`,
	};
}

function explicitWindowIssues({ schedule, config }: SchedulingCapacityInput) {
	const rooms = new Set(schedule.rooms.map(({ id }) => id));
	const classes = new Set(schedule.classes.map(({ id }) => id));
	const judges = new Map(
		schedule.adjudicators.map((judge) => [judge.id, judge]),
	);
	const issues: SchedulingCapacityIssue[] = [];
	for (const roomDay of config.roomDays) {
		const { date, roomId } = roomDay;
		const hours = roomDay.useDefaultHours ? config.defaultHours : roomDay;
		for (const window of roomDay.adjudicatorWindows ?? []) {
			const effective = { date, roomId, ...window };
			const judge = judges.get(window.adjudicatorId);
			if (!schedule.dates.includes(date) || !rooms.has(roomId) || !judge) {
				issues.push(
					windowIssue(
						effective,
						"Select a room, date and adjudicator from this festival.",
						"stale-adjudicator-window-reference",
					),
				);
			}
			for (const classId of window.classIds) {
				if (!classes.has(classId)) {
					issues.push(
						windowIssue(
							effective,
							`Class ${classId} is not in the active festival catalog.`,
							"stale-adjudicator-window-reference",
						),
					);
				} else if (judge && !judge.qualifiedClassIds.includes(classId)) {
					issues.push(
						windowIssue(
							effective,
							`The adjudicator is not qualified for class ${classId}.`,
						),
					);
				}
			}
			if (
				!hours ||
				window.startTime < hours.startTime ||
				window.endTime > hours.endTime ||
				window.startTime >= window.endTime
			) {
				issues.push(
					windowIssue(
						effective,
						"Keep the adjudicator window within increasing room hours.",
					),
				);
			}
		}
	}
	return issues;
}

export function schedulingAdjudicatorWindowIssues(
	input: SchedulingCapacityInput,
) {
	const issues = explicitWindowIssues(input);
	const explicit = new Set(
		input.config.roomDays
			.filter((row) => row.adjudicatorWindows !== undefined)
			.map(({ date, roomId }) => JSON.stringify([date, roomId])),
	);
	const windows = effectiveSchedulingAdjudicatorWindows(input);
	for (const [index, window] of windows.entries()) {
		for (const other of windows.slice(index + 1)) {
			if (
				window.date !== other.date ||
				window.endTime <= other.startTime ||
				other.endTime <= window.startTime
			)
				continue;
			if (
				!explicit.has(JSON.stringify([window.date, window.roomId])) &&
				!explicit.has(JSON.stringify([other.date, other.roomId]))
			)
				continue;
			if (
				window.roomId === other.roomId ||
				window.adjudicatorId === other.adjudicatorId
			) {
				issues.push(
					windowIssue(
						window,
						`Overlaps room ${other.roomId}, ${other.startTime}–${other.endTime} (${other.adjudicatorId}).`,
						"overlapping-adjudicator-windows",
					),
				);
			}
		}
	}
	return issues;
}
