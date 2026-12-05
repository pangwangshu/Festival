import {
	buildCapacityResources,
	type CapacityResource,
	roomSatisfiesPianoRequirement,
	schedulingEquipmentFingerprint,
} from "./scheduling-capacity-resources.js";
import {
	type ContiguousCapacityClaim,
	checkContiguousCapacity,
	hasEnoughSharedCapacity,
} from "./scheduling-capacity-shared.js";
import type {
	SchedulingCapacityCatalogClass,
	SchedulingCapacityClassReview,
	SchedulingCapacityClassRule,
	SchedulingCapacityDivisionReview,
	SchedulingCapacityInput,
	SchedulingCapacityReview,
} from "./scheduling-capacity-types.js";
import {
	DEFAULT_BETWEEN_CLASS_GAP_MINUTES,
	formatDurationSeconds,
	isConcertoClassCode,
	isWednesdayDate,
	isWednesdayDeadlineCode,
	SCHEDULING_CLASS_DEFAULTS,
	schedulingSectionLimits,
	schedulingSectionPartition,
	schedulingSectionSeconds,
} from "./scheduling-defaults.js";

export {
	effectiveRoomDay,
	roomSatisfiesPianoRequirement,
	schedulingCapacityHoursIssue,
	schedulingEquipmentFingerprint,
} from "./scheduling-capacity-resources.js";
export * from "./scheduling-capacity-types.js";

const FORM_SECONDS = DEFAULT_BETWEEN_CLASS_GAP_MINUTES * 60;
const appendixCodes = new Set(
	SCHEDULING_CLASS_DEFAULTS.map(({ code }) => code),
);

interface EligibleResource {
	resource: CapacityResource;
	minutes: number;
	maxEntries: number;
}

interface ClassDemand {
	review: SchedulingCapacityClassReview;
	isWednesdayConcerto: boolean;
	sharedResources: EligibleResource[];
	minimumSharedDemandSeconds: number;
	contiguousClaim: ContiguousCapacityClaim | null;
}

function capacityMinutes(eligible: EligibleResource[]): number {
	return eligible.reduce((sum, { minutes }) => sum + minutes, 0);
}

function previousDate(isoDate: string): string {
	const date = new Date(`${isoDate}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() - 1);
	return date.toISOString().slice(0, 10);
}

function checkConcertoCapacity(
	eligible: EligibleResource[],
	splitWednesday: string | null,
	demandSeconds: number,
	formSavings: number,
	confirmedCount: number,
) {
	const singleDay = eligible.reduce(
		(max, { minutes }) => Math.max(max, minutes),
		0,
	);
	// Count partial days toward shared capacity only when they could be used in a split.
	const sharedResources = new Set(
		eligible.filter(
			({ minutes, maxEntries }) =>
				minutes * 60 >= demandSeconds && maxEntries >= confirmedCount,
		),
	);
	let splitDays = 0;
	let canFitSplit = false;
	if (splitWednesday) {
		const tuesday = previousDate(splitWednesday);
		const tuesdayByJudge = new Map(
			eligible
				.filter(({ resource }) => resource.review.date === tuesday)
				.map((item) => [item.resource.adjudicatorId, item]),
		);
		for (const wednesday of eligible) {
			if (wednesday.resource.review.date !== splitWednesday) continue;
			const before = tuesdayByJudge.get(wednesday.resource.adjudicatorId);
			if (!before) continue;
			const combinedMinutes = before.minutes + wednesday.minutes;
			splitDays = Math.max(splitDays, combinedMinutes);
			if (
				combinedMinutes * 60 >= demandSeconds - formSavings &&
				before.maxEntries + wednesday.maxEntries >= confirmedCount
			) {
				sharedResources.add(before);
				sharedResources.add(wednesday);
				canFitSplit = true;
			}
		}
	}
	return {
		singleDay,
		splitDays,
		sharedResources: [...sharedResources],
		canFitSplit,
		canFitDemand: sharedResources.size > 0,
	};
}

function evaluateClass(
	catalogClass: SchedulingCapacityCatalogClass,
	rule: SchedulingCapacityClassRule | undefined,
	confirmedCount: number,
	resources: CapacityResource[],
	deadline: string | null,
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
	const isWednesdayConcerto = isWednesdayDeadlineCode(rule.code);
	const isConcerto = isConcertoClassCode(rule.code);
	if (!catalogClass.isActive) {
		review.issues.push({
			code: "inactive-class",
			message: `${displayName} is inactive and still has confirmed registrations.`,
		});
	}
	if (!appendixCodes.has(rule.code)) {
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
	const limits = schedulingSectionLimits(rule.playingMinutes);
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
		minSections * FORM_SECONDS;
	if (!feasible) {
		review.issues.push({
			code: "section-partition-infeasible",
			message: `${rule.code} has ${confirmedCount} confirmed entries; the default section size is ${limits.min}–${limits.max}.`,
		});
	}

	const eligible: EligibleResource[] = [];
	for (const resource of resources) {
		if (!resource.qualifiedClassIds.has(classId)) continue;
		const { date, roomName, usableMinutes } = resource.review;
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
		const classIntervals = resource.availableIntervalMinutes.filter(
			(length) => length * 60 >= smallestSectionSeconds,
		);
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
		eligible.push({ resource, minutes, maxEntries });
	}

	const eligibleResources = isWednesdayConcerto
		? eligible.filter(
				({ resource }) => deadline !== null && resource.review.date <= deadline,
			)
		: eligible;
	review.eligibleRoomDays = eligibleResources.map(({ resource, minutes }) => ({
		date: resource.review.date,
		roomId: resource.review.roomId,
		roomName: resource.review.roomName,
		usableMinutes: minutes,
	}));
	review.eligibleCapacityMinutes = capacityMinutes(eligibleResources);
	// A Tuesday/Wednesday split has no overnight form interval.
	const formSavings = minSections > 1 ? FORM_SECONDS : 0;
	const concertoCapacity = isConcerto
		? checkConcertoCapacity(
				eligibleResources,
				rule.allowTueWedSplit && maxSections > 1 ? deadline : null,
				singleDayDemandSeconds,
				formSavings,
				confirmedCount,
			)
		: null;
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
	review.estimatedSeconds =
		singleDayDemandSeconds - (splitOffersMoreTime ? formSavings : 0);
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
		if (!deadline || exceedsCapacity) {
			review.issues.push({
				code: "wednesday-concerto-capacity-exceeded",
				message: deadline
					? `Concerto deadline Wednesday ${deadline}. ${capacityDetail}`
					: `${rule.code} requires a Wednesday deadline within the festival dates.`,
			});
		}
	}
	const minimumSharedDemandSeconds =
		singleDayDemandSeconds - (concertoCapacity?.canFitSplit ? formSavings : 0);
	return {
		review,
		isWednesdayConcerto,
		sharedResources: concertoCapacity?.sharedResources ?? eligibleResources,
		minimumSharedDemandSeconds,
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

function sharedCapacity(demands: ClassDemand[]) {
	const resources = new Map<string, number>();
	const claims = demands.map(
		({ minimumSharedDemandSeconds, sharedResources }) => {
			const roomSeconds = new Map<string, number>();
			for (const { resource, minutes } of sharedResources) {
				roomSeconds.set(resource.key, minutes * 60);
				resources.set(
					resource.key,
					Math.max(resources.get(resource.key) ?? 0, minutes * 60),
				);
			}
			return { seconds: minimumSharedDemandSeconds, roomSeconds };
		},
	);
	return { resources, claims };
}

export function evaluateSchedulingCapacity(
	input: SchedulingCapacityInput,
): SchedulingCapacityReview {
	const { schedule, classes, confirmedCounts, config } = input;
	const resources = buildCapacityResources(input);
	const wednesdayDeadlineDate =
		[...schedule.dates].sort().find(isWednesdayDate) ?? null;
	const rules = new Map(config.classRules.map((rule) => [rule.classId, rule]));
	const demandByDivision = new Map<string, ClassDemand[]>();
	const divisionNames = new Map<string, string>();
	for (const catalogClass of classes) {
		const confirmedCount = Object.hasOwn(confirmedCounts, catalogClass.id)
			? confirmedCounts[catalogClass.id]
			: 0;
		if (confirmedCount <= 0) continue;
		const demand = evaluateClass(
			catalogClass,
			rules.get(catalogClass.id),
			confirmedCount,
			resources,
			wednesdayDeadlineDate,
		);
		const division = demandByDivision.get(catalogClass.divisionId) ?? [];
		division.push(demand);
		demandByDivision.set(catalogClass.divisionId, division);
		divisionNames.set(
			catalogClass.divisionId,
			catalogClass.divisionName ?? catalogClass.divisionId,
		);
	}

	const divisionReviews: SchedulingCapacityDivisionReview[] = [];
	const allDemands = [...demandByDivision.values()].flat();
	const issues: SchedulingCapacityReview["issues"] = [];
	const intervals = new Map(
		resources.map(({ key, availableIntervalMinutes }) => [
			key,
			availableIntervalMinutes,
		]),
	);
	const contiguousCapacity = (demands: ClassDemand[]) =>
		checkContiguousCapacity(
			demands.flatMap(({ contiguousClaim }) =>
				contiguousClaim ? [contiguousClaim] : [],
			),
			intervals,
		);
	for (const [divisionId, demands] of demandByDivision) {
		const { resources: windows, claims } = sharedCapacity(demands);
		const divisionName = divisionNames.get(divisionId) ?? divisionId;
		const divisionIssues: SchedulingCapacityReview["issues"] = [];
		if (demands.some(({ review }) => review.estimatedSeconds === null)) {
			divisionIssues.push({
				code: "incomplete-division-demand",
				message: `Confirmed demand in ${divisionName} has class codes or timings to resolve.`,
			});
		}
		if (!hasEnoughSharedCapacity(claims, windows)) {
			divisionIssues.push({
				code: "shared-capacity-exceeded",
				message: `Confirmed demand in ${divisionName} exceeds the time in its shared eligible rooms.`,
			});
		} else {
			const result = contiguousCapacity(demands);
			if (result === "shortage") {
				divisionIssues.push({
					code: "shared-contiguous-capacity-exceeded",
					message: `Continuous eligible room intervals cannot hold the minimum sections for ${divisionName}. Review room availability, class assignments, or section timings.`,
				});
			} else if (result === "inconclusive") {
				divisionIssues.push({
					code: "shared-contiguous-capacity-check-incomplete",
					message: `The continuous interval capacity check for ${divisionName} was limited by its size and is incomplete; no shortage was established by this check. Review section placement and room availability manually.`,
				});
			}
		}
		divisionReviews.push({
			divisionId,
			divisionName,
			estimatedSeconds: claims.reduce((sum, claim) => sum + claim.seconds, 0),
			eligibleCapacityMinutes: [...windows.values()].reduce(
				(sum, seconds) => sum + seconds / 60,
				0,
			),
			issues: divisionIssues,
		});
	}
	const all = sharedCapacity(allDemands);
	if (!hasEnoughSharedCapacity(all.claims, all.resources)) {
		issues.push({
			code: "shared-capacity-exceeded",
			message:
				"Confirmed demand exceeds shared eligible room time across the festival.",
		});
	} else {
		const result = contiguousCapacity(allDemands);
		if (result === "shortage") {
			issues.push({
				code: "shared-contiguous-capacity-exceeded",
				message:
					"Continuous eligible room intervals cannot hold the minimum sections across the festival. Review room availability, class assignments, or section timings.",
			});
		} else if (result === "inconclusive") {
			issues.push({
				code: "shared-contiguous-capacity-check-incomplete",
				message:
					"The festival-wide continuous interval capacity check was limited by its size and is incomplete; no shortage was established by this check. Review section placement and room availability manually.",
			});
		}
	}
	const wednesdayDemand = allDemands.filter(
		(demand) => demand.isWednesdayConcerto,
	);
	const wednesday = sharedCapacity(wednesdayDemand);
	if (!hasEnoughSharedCapacity(wednesday.claims, wednesday.resources)) {
		issues.push({
			code: "wednesday-concerto-capacity-exceeded",
			message: `Eligible rooms do not have enough shared time for ${wednesdayDemand.map(({ review }) => review.code).join(", ")} through Wednesday${wednesdayDeadlineDate ? ` ${wednesdayDeadlineDate}` : ""}.`,
		});
	}
	return {
		wednesdayDeadlineDate,
		roomDays: resources.map(({ review }) => review),
		classes: allDemands.map(({ review }) => review),
		divisions: divisionReviews,
		issues,
	};
}
