import type {
	SchedulingCapacityHours,
	SchedulingCapacityInterval,
	SchedulingCapacityReservationWindows,
} from "./scheduling-capacity-types.js";
import {
	FULL_DAY_LUNCH_MINUTES,
	LONG_BREAK_MINUTES,
	parseTimeOfDayMinutes,
} from "./scheduling-defaults.js";

function fixedStart({ startTime }: SchedulingCapacityInterval) {
	return { startTime, endTime: startTime };
}

export function effectiveSchedulingReservationWindows(
	hours: SchedulingCapacityHours,
): SchedulingCapacityReservationWindows {
	return (
		hours.reservationWindows ?? {
			lunch: hours.lunch && fixedStart(hours.lunch),
			breaks: [...hours.breaks]
				.sort((a, b) => a.startTime.localeCompare(b.startTime))
				.map(fixedStart),
		}
	);
}

function toMinutes({ startTime, endTime }: SchedulingCapacityInterval) {
	return {
		start: parseTimeOfDayMinutes(startTime),
		end: parseTimeOfDayMinutes(endTime),
	};
}

function timeOfDay(minutes: number): string {
	return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

type MinuteInterval = ReturnType<typeof toMinutes>;

interface ReservationSearch {
	open: number;
	close: number;
	blocked: MinuteInterval[];
}

function earliestReservation(
	window: SchedulingCapacityInterval,
	duration: number,
	{ open, close, blocked }: ReservationSearch,
) {
	const earliest = toMinutes(window);
	let start = Math.max(earliest.start, open);
	for (const interval of blocked) {
		if (start < interval.end && start + duration > interval.start) {
			start = interval.end;
		}
	}
	if (!(start <= earliest.end && start + duration <= close)) return null;
	return { startTime: timeOfDay(start), endTime: timeOfDay(start + duration) };
}

/** Resolve flexible starts in their required order, selecting the earliest
 * feasible reservation after the previous one. Existing exact times stay exact.
 */
export function resolveSchedulingReservations(
	hours: SchedulingCapacityHours,
	blockedIntervals: SchedulingCapacityInterval[] = [],
): Pick<SchedulingCapacityHours, "lunch" | "breaks"> | null {
	if (!hours.reservationWindows) {
		return { lunch: hours.lunch, breaks: hours.breaks };
	}
	const { lunch, breaks } = hours.reservationWindows;
	const { start: open, end: close } = toMinutes(hours);
	const blocked = blockedIntervals
		.map(toMinutes)
		.sort((a, b) => a.start - b.start);
	const search = { open, close, blocked };
	if (hours.dayType === "half") {
		if (lunch || breaks.length !== 1) return null;
		const halfBreak = earliestReservation(
			breaks[0],
			LONG_BREAK_MINUTES,
			search,
		);
		return halfBreak ? { lunch: null, breaks: [halfBreak] } : null;
	}
	if (!lunch || breaks.length !== 2) return null;
	const before = earliestReservation(breaks[0], LONG_BREAK_MINUTES, search);
	if (!before) return null;
	const meal = earliestReservation(lunch, FULL_DAY_LUNCH_MINUTES, {
		...search,
		open: parseTimeOfDayMinutes(before.endTime),
	});
	if (!meal) return null;
	const after = earliestReservation(breaks[1], LONG_BREAK_MINUTES, {
		...search,
		open: parseTimeOfDayMinutes(meal.endTime),
	});
	return after ? { lunch: meal, breaks: [before, after] } : null;
}
