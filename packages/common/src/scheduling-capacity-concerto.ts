import type { CapacityResource } from "./scheduling-capacity-resources.js";
import {
	ADJUDICATOR_DAY_BUDGET_MINUTES,
	type schedulingSectionLimits,
	schedulingSectionPartition,
} from "./scheduling-defaults.js";

export interface EligibleResource {
	resource: CapacityResource;
	minutes: number;
	maxEntries: number;
	classIntervals: number[];
}

interface SectionTiming {
	entrySeconds: number;
	limits: ReturnType<typeof schedulingSectionLimits>;
	formSeconds: number;
}

interface DayCandidate {
	date: string;
	adjudicatorId: string | null;
	resources: EligibleResource[];
	minutes: number;
	maxEntries: number;
	classIntervals: number[];
}

function dayCandidates(eligible: EligibleResource[]): DayCandidate[] {
	const individual = eligible.map((item) => ({
		date: item.resource.review.date,
		adjudicatorId: item.resource.adjudicatorId,
		resources: [item],
		minutes: item.minutes,
		maxEntries: item.maxEntries,
		classIntervals: item.classIntervals,
	}));
	const byJudgeDay = new Map<string, DayCandidate[]>();
	for (const candidate of individual) {
		const key = JSON.stringify([candidate.date, candidate.adjudicatorId]);
		const group = byJudgeDay.get(key) ?? [];
		group.push(candidate);
		byJudgeDay.set(key, group);
	}
	const combined: DayCandidate[] = [];
	for (const candidates of byJudgeDay.values()) {
		if (
			candidates.length < 2 ||
			!candidates.some(
				({ resources }) => resources[0].resource.hasExplicitWindows,
			)
		)
			continue;
		combined.push({
			date: candidates[0].date,
			adjudicatorId: candidates[0].adjudicatorId,
			resources: candidates.flatMap(({ resources }) => resources),
			minutes: Math.min(
				ADJUDICATOR_DAY_BUDGET_MINUTES,
				candidates.reduce((sum, { minutes }) => sum + minutes, 0),
			),
			maxEntries: candidates.reduce(
				(sum, { maxEntries }) => sum + maxEntries,
				0,
			),
			classIntervals: candidates.flatMap(
				({ classIntervals }) => classIntervals,
			),
		});
	}
	return [...individual, ...combined];
}

function previousDate(isoDate: string): string {
	const date = new Date(`${isoDate}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() - 1);
	return date.toISOString().slice(0, 10);
}

export function hasTuesdayWednesdayPair(
	eligible: EligibleResource[],
	wednesday: string | null,
): boolean {
	if (!wednesday) return false;
	const tuesday = previousDate(wednesday);
	const tuesdayJudges = new Set(
		eligible
			.filter(({ resource }) => resource.review.date === tuesday)
			.map(({ resource }) => resource.adjudicatorId),
	);
	return eligible.some(
		({ resource }) =>
			resource.review.date === wednesday &&
			tuesdayJudges.has(resource.adjudicatorId),
	);
}

function splitDayEntryCounts(
	{
		classIntervals,
		minutes,
		maxEntries,
	}: Pick<EligibleResource, "classIntervals" | "minutes" | "maxEntries">,
	{ entrySeconds, limits, formSeconds }: SectionTiming,
	confirmedCount: number,
	needsFinalForm: boolean,
): Set<number> {
	const entryLimit = Math.min(maxEntries, confirmedCount - limits.min);
	const budgetSeconds = minutes * 60;
	const partitions: { entries: number; seconds: number }[] = [
		{ entries: 0, seconds: 0 },
	];
	for (let entries = limits.min; entries <= entryLimit; entries++) {
		const { minSections, feasible } = schedulingSectionPartition(
			entries,
			limits,
		);
		const seconds = entries * entrySeconds + (minSections - 1) * formSeconds;
		if (seconds > budgetSeconds) break;
		if (feasible) partitions.push({ entries, seconds });
	}

	// For each entry count, keep the least time used with and without the
	// trailing interval reserved. A reserved break cannot serve as that interval.
	let withTrailing = new Map([[0, 0]]);
	let withoutTrailing = new Map<number, number>();
	for (const minutes of classIntervals) {
		const intervalSeconds = minutes * 60;
		const nextWith = new Map(withTrailing);
		const nextWithout = new Map(withoutTrailing);
		for (const [index, priorCounts] of [
			withTrailing,
			withoutTrailing,
		].entries()) {
			const leadingSeconds = index === 0 ? 0 : formSeconds;
			for (const [priorEntries, priorSeconds] of priorCounts) {
				for (const { entries, seconds } of partitions) {
					const totalEntries = priorEntries + entries;
					const intervalUsed = leadingSeconds + seconds;
					const totalSeconds = priorSeconds + intervalUsed;
					if (
						totalEntries > entryLimit ||
						intervalUsed > intervalSeconds ||
						totalSeconds > budgetSeconds
					)
						break;

					if (entries === 0) {
						if (totalSeconds < (nextWith.get(totalEntries) ?? Infinity))
							nextWith.set(totalEntries, totalSeconds);
						continue;
					}
					if (totalSeconds < (nextWithout.get(totalEntries) ?? Infinity))
						nextWithout.set(totalEntries, totalSeconds);
					const withForm = totalSeconds + formSeconds;
					if (
						intervalUsed + formSeconds <= intervalSeconds &&
						withForm <= budgetSeconds &&
						withForm < (nextWith.get(totalEntries) ?? Infinity)
					) {
						nextWith.set(totalEntries, withForm);
					}
				}
			}
		}
		withTrailing = nextWith;
		withoutTrailing = nextWithout;
	}
	return new Set(
		needsFinalForm
			? withTrailing.keys()
			: [...withTrailing.keys(), ...withoutTrailing.keys()],
	);
}

export function checkConcertoCapacity(
	eligible: EligibleResource[],
	splitWednesday: string | null,
	demandSeconds: number,
	confirmedCount: number,
	timing: SectionTiming,
) {
	const candidates = dayCandidates(eligible);
	const singleDay = candidates.reduce(
		(max, { minutes }) => Math.max(max, minutes),
		0,
	);
	// Count partial days toward shared capacity only when they could be used in a split.
	const singleDayCandidates = candidates.filter(
		({ minutes, maxEntries }) =>
			minutes * 60 >= demandSeconds && maxEntries >= confirmedCount,
	);
	const sharedResources = new Set(
		singleDayCandidates.flatMap(({ resources }) => resources),
	);
	let canFitAcrossRooms = singleDayCandidates.some(
		({ resources }) => resources.length > 1,
	);
	let splitDays = 0;
	let canFitSplit = false;
	if (splitWednesday) {
		const tuesday = previousDate(splitWednesday);
		const tuesdayResources = candidates.filter(({ date }) => date === tuesday);
		for (const wednesday of candidates) {
			if (wednesday.date !== splitWednesday) continue;
			for (const before of tuesdayResources) {
				if (before.adjudicatorId !== wednesday.adjudicatorId) continue;
				const combinedMinutes = before.minutes + wednesday.minutes;
				splitDays = Math.max(splitDays, combinedMinutes);
				const minEntries = timing.limits.min;
				if (before.maxEntries + wednesday.maxEntries < confirmedCount) continue;
				// Multi-room windows have distinct placement boundaries. Keep the
				// combined lower bound as an estimate until generation orders them.
				if (before.resources.length > 1 || wednesday.resources.length > 1) {
					if (combinedMinutes * 60 < demandSeconds - timing.formSeconds)
						continue;
					for (const item of [...before.resources, ...wednesday.resources])
						sharedResources.add(item);
					canFitSplit = true;
					canFitAcrossRooms = true;
					continue;
				}
				const tuesdayCounts = splitDayEntryCounts(
					before,
					timing,
					confirmedCount,
					false,
				);
				const wednesdayCounts = splitDayEntryCounts(
					wednesday,
					timing,
					confirmedCount,
					true,
				);
				if (
					[...tuesdayCounts].some(
						(entries) =>
							entries >= minEntries &&
							wednesdayCounts.has(confirmedCount - entries),
					)
				) {
					sharedResources.add(before.resources[0]);
					sharedResources.add(wednesday.resources[0]);
					canFitSplit = true;
				}
			}
		}
	}
	return {
		singleDay,
		splitDays,
		sharedResources: [...sharedResources],
		canFitSplit,
		canFitAcrossRooms,
		canFitDemand: sharedResources.size > 0,
	};
}
