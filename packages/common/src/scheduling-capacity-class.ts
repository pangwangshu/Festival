import {
	checkConcertoCapacity,
	type EligibleResource,
	hasTuesdayWednesdayPair,
} from "./scheduling-capacity-concerto.js";
import { resolveSchedulingClassDateWindow } from "./scheduling-capacity-date-window.js";
import {
	type CapacityResource,
	roomSatisfiesPianoRequirement,
	schedulingEquipmentFingerprint,
} from "./scheduling-capacity-resources.js";
import {
	effectiveSchedulingPlacementGroup,
	effectiveSchedulingSectionLimits,
} from "./scheduling-capacity-settings.js";
import type { ContiguousCapacityClaim } from "./scheduling-capacity-shared.js";
import type {
	SchedulingCapacityCatalogClass,
	SchedulingCapacityClassReview,
	SchedulingCapacityClassRule,
} from "./scheduling-capacity-types.js";
import {
	ADJUDICATOR_DAY_BUDGET_MINUTES,
	formatDurationSeconds,
	isConcertoClassCode,
	SCHEDULING_CLASS_DEFAULTS,
	schedulingSectionPartition,
	schedulingSectionSeconds,
} from "./scheduling-defaults.js";
export interface ClassDemand {
	review: SchedulingCapacityClassReview;
	isWednesdayConcerto: boolean;
	sharedResources: EligibleResource[];
	minimumSharedDemandSeconds: number;
	wholeRoomDay?: boolean;
	contiguousClaim: ContiguousCapacityClaim | null;
}

function capacityMinutes(eligible: EligibleResource[]): number {
	const minutesByJudgeDay = new Map<string, number>();
	for (const { resource, minutes } of eligible) {
		const key = judgeDayKey(resource);
		minutesByJudgeDay.set(
			key,
			Math.min(
				ADJUDICATOR_DAY_BUDGET_MINUTES,
				(minutesByJudgeDay.get(key) ?? 0) + minutes,
			),
		);
	}
	return [...minutesByJudgeDay.values()].reduce(
		(sum, minutes) => sum + minutes,
		0,
	);
}

export function judgeDayKey(resource: CapacityResource): string {
	return JSON.stringify([resource.review.date, resource.adjudicatorId]);
}

export function evaluateClass(
	catalogClass: SchedulingCapacityCatalogClass,
	rule: SchedulingCapacityClassRule | undefined,
	confirmedCount: number,
	resources: CapacityResource[],
	deadline: string | null,
	formSeconds: number,
): ClassDemand {
	const { id: classId, divisionId, displayName } = catalogClass;
	const review: SchedulingCapacityClassReview = {
		classId,
		divisionId,
		confirmedCount,
		code: rule?.code ?? null,
		estimatedSeconds: null,
		eligibleCapacityMinutes: 0,
		eligibleRoomDays: [],
		wednesdayCapacityMinutes: null,
		issues: [],
	};
	if (!rule) {
		review.issues.push({
			code: "missing-class-code",
			message: `Map ${displayName} to a scheduling class code and enter its timing.`,
		});
		return {
			review,
			isWednesdayConcerto: false,
			sharedResources: [],
			minimumSharedDemandSeconds: 0,
			contiguousClaim: null,
		};
	}
	const isConcerto = isConcertoClassCode(rule.code);
	const { earliestFinishDate, latestFinishDate, missingWednesday, inverted } =
		resolveSchedulingClassDateWindow(rule, deadline);
	const isWednesdayConcerto =
		isConcerto &&
		(missingWednesday ||
			Boolean(latestFinishDate && deadline && latestFinishDate <= deadline));
	if (inverted) {
		review.issues.push({
			code: "invalid-class-date-range",
			message: `${rule.code} has an earliest finish date (${earliestFinishDate}) after its latest finish date (${latestFinishDate}).`,
		});
	}
	if (!catalogClass.isActive) {
		review.issues.push({
			code: "inactive-class",
			message: `${displayName} is inactive and still has confirmed registrations.`,
		});
	}
	if (!SCHEDULING_CLASS_DEFAULTS.some(({ code }) => code === rule.code)) {
		review.issues.push({
			code: "custom-class-code",
			message: `${rule.code} is a custom code. Check its classification and whether the Wednesday Concerto deadline applies.`,
		});
	}
	const catalogType = catalogClass.classSubtypeName?.trim().toLowerCase();
	if (
		(catalogType === "concerto" && !isConcerto) ||
		(isConcerto && (catalogType === "solo" || catalogType === "ensemble"))
	) {
		review.issues.push({
			code: "class-code-type-mismatch",
			message: `${rule.code} conflicts with the catalog classification for ${displayName}. Check the code mapping.`,
		});
		return {
			review,
			isWednesdayConcerto,
			sharedResources: [],
			minimumSharedDemandSeconds: 0,
			contiguousClaim: null,
		};
	}
	const additionalParticipant =
		rule.playingMinutes === 0 && rule.oralMinutes === 0;
	const limits = effectiveSchedulingSectionLimits(rule);
	const placementGroup = effectiveSchedulingPlacementGroup(rule);
	const singleConcertoGroup =
		isConcerto && placementGroup.maxSectionsPerPlacementGroup === null;
	const perEntrySeconds = schedulingSectionSeconds(
		rule.playingMinutes,
		rule.oralMinutes,
		1,
	);
	const smallestSectionSeconds = perEntrySeconds * limits.min;
	// The minimum demand estimate from #469. Arithmetic uses counts and does not form sections.
	const { minSections, maxSections, feasible } = schedulingSectionPartition(
		additionalParticipant ? 0 : confirmedCount,
		limits,
	);
	const singleDayDemandSeconds =
		schedulingSectionSeconds(
			rule.playingMinutes,
			rule.oralMinutes,
			confirmedCount,
		) +
		minSections * formSeconds;
	if (!feasible) {
		review.issues.push({
			code: "section-partition-infeasible",
			message: `${rule.code} has ${confirmedCount} confirmed entries; the ${limits.source === "override" ? "configured" : "default"} section size is ${limits.min}–${limits.max}.`,
		});
	}

	const eligibleResources: EligibleResource[] = [];
	for (const resource of resources) {
		if (!resource.qualifiedClassIds.has(classId)) continue;
		const { date, roomName, usableMinutes } = resource.review;
		if (
			missingWednesday ||
			(earliestFinishDate !== null && date < earliestFinishDate) ||
			(latestFinishDate !== null && date > latestFinishDate)
		)
			continue;
		if (!roomSatisfiesPianoRequirement(resource.room, rule)) {
			review.issues.push({
				code: "equipment-incompatible",
				message: `${roomName} on ${date} does not have the piano type or count required by ${rule.code}.`,
			});
			continue;
		}
		if (
			resource.verificationByClassId.get(classId) !==
			schedulingEquipmentFingerprint(resource.room, catalogClass, rule)
		) {
			review.issues.push({
				code: "equipment-unverified",
				message: `Verify the instrument and equipment requirements for ${rule.code} in ${roomName} on ${date}.`,
			});
			continue;
		}
		if (usableMinutes === 0) continue;
		const classIntervals = (
			resource.availableByClass.get(classId) ?? []
		).filter((length) => length * 60 >= smallestSectionSeconds);
		const minutes = Math.min(
			usableMinutes,
			classIntervals.reduce((sum, length) => sum + length, 0),
		);
		if (minutes === 0) {
			review.issues.push({
				code: "no-contiguous-class-time",
				message: `${roomName} on ${date} has no continuous interval long enough for the minimum ${rule.code} section.`,
			});
			continue;
		}
		// Even with no form time, a performer must fit into one continuous interval.
		const maxEntries =
			perEntrySeconds === 0
				? confirmedCount
				: Math.min(
						Math.floor((minutes * 60) / perEntrySeconds),
						classIntervals.reduce(
							(sum, length) =>
								sum + Math.floor((length * 60) / perEntrySeconds),
							0,
						),
					);
		eligibleResources.push({ resource, minutes, maxEntries, classIntervals });
	}

	const roomDays = new Map<
		string,
		SchedulingCapacityClassReview["eligibleRoomDays"][number]
	>();
	for (const { resource, minutes } of eligibleResources) {
		const { date, roomId, roomName } = resource.review;
		const key = JSON.stringify([date, roomId]);
		const usableMinutes = (roomDays.get(key)?.usableMinutes ?? 0) + minutes;
		roomDays.set(key, { date, roomId, roomName, usableMinutes });
	}
	review.eligibleRoomDays = [...roomDays.values()];
	review.eligibleCapacityMinutes = capacityMinutes(eligibleResources);
	// A Tuesday/Wednesday split has no overnight form interval.
	const formSavings = minSections > 1 ? formSeconds : 0;
	const concertoCapacity = singleConcertoGroup
		? checkConcertoCapacity(
				eligibleResources,
				placementGroup.allowTueWedSplit && maxSections > 1 ? deadline : null,
				singleDayDemandSeconds,
				confirmedCount,
				{ entrySeconds: perEntrySeconds, limits, formSeconds },
			)
		: null;
	if (concertoCapacity?.canFitAcrossRooms) {
		review.issues.push({
			code: "placement-group-estimate",
			message: `${rule.code} can potentially use separate rooms with the same adjudicator on one day. Generation will validate the exact group placement and transition intervals.`,
		});
	}
	const splitOffersMoreTime = Boolean(
		concertoCapacity &&
			concertoCapacity.splitDays > 0 &&
			concertoCapacity.splitDays * 60 + formSavings >
				concertoCapacity.singleDay * 60,
	);
	const applicableCapacity = concertoCapacity
		? splitOffersMoreTime
			? concertoCapacity.splitDays
			: concertoCapacity.singleDay
		: review.eligibleCapacityMinutes;
	const groupedConcertoSplit =
		isConcerto &&
		!singleConcertoGroup &&
		placementGroup.allowTueWedSplit &&
		placementGroup.maxSectionsPerPlacementGroup !== 1 &&
		maxSections > 1 &&
		hasTuesdayWednesdayPair(eligibleResources, deadline);
	if (
		(isConcerto && !singleConcertoGroup) ||
		rule.maxSectionsPerPlacementGroup !== undefined
	) {
		const grouping =
			placementGroup.maxSectionsPerPlacementGroup === null
				? "one placement group"
				: `groups of at most ${placementGroup.maxSectionsPerPlacementGroup} sections`;
		review.issues.push({
			code: "placement-group-estimate",
			message: `${rule.code} uses ${grouping}. Capacity is an estimate; generation will validate grouping and placement.`,
		});
	}
	review.estimatedSeconds =
		singleDayDemandSeconds -
		(splitOffersMoreTime || groupedConcertoSplit ? formSavings : 0);
	const exceedsMinutes = review.estimatedSeconds > applicableCapacity * 60;
	const exceedsCapacity = concertoCapacity
		? !concertoCapacity.canFitDemand
		: exceedsMinutes ||
			eligibleResources.reduce((sum, item) => sum + item.maxEntries, 0) <
				confirmedCount;
	const capacityDetail = exceedsMinutes
		? `${rule.code} needs at least ${formatDurationSeconds(review.estimatedSeconds)}; ${applicableCapacity} eligible minutes are available.`
		: `The eligible time periods cannot hold all ${confirmedCount} confirmed entries for ${rule.code}.`;
	if (eligibleResources.length === 0) {
		review.issues.push({
			code: "no-eligible-room",
			message: `No eligible room with verified equipment and usable time for ${rule.code}.`,
		});
	}
	if (exceedsCapacity) {
		review.issues.push({
			code: "insufficient-class-capacity",
			message: capacityDetail,
		});
	}
	if (isWednesdayConcerto) {
		review.wednesdayCapacityMinutes = applicableCapacity;
		if (missingWednesday || exceedsCapacity) {
			const deadlineName =
				latestFinishDate === deadline
					? `Wednesday ${deadline}`
					: latestFinishDate;
			review.issues.push({
				code: "wednesday-concerto-capacity-exceeded",
				message: latestFinishDate
					? `Concerto deadline ${deadlineName}. ${capacityDetail}`
					: `${rule.code} requires a Wednesday deadline within the festival dates.`,
			});
		}
	}
	const minimumSharedDemandSeconds =
		singleDayDemandSeconds -
		(concertoCapacity?.canFitSplit || groupedConcertoSplit ? formSavings : 0);
	return {
		review,
		isWednesdayConcerto,
		sharedResources: concertoCapacity?.sharedResources ?? eligibleResources,
		minimumSharedDemandSeconds,
		wholeRoomDay: Boolean(
			concertoCapacity &&
				!concertoCapacity.canFitSplit &&
				!concertoCapacity.canFitAcrossRooms,
		),
		// A Tue/Wed split divides the group, not a section. Using all eligible
		// room-days here deliberately relaxes the group's placement constraints.
		contiguousClaim:
			feasible && minSections > 0 && smallestSectionSeconds > 0
				? {
						minimumSections: minSections,
						minimumSectionSeconds: smallestSectionSeconds,
						roomKeys: new Set(
							eligibleResources.map(({ resource }) => resource.key),
						),
					}
				: null,
	};
}
