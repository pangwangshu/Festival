import {
	type ClassDemand,
	evaluateClass,
	judgeDayKey,
} from "./scheduling-capacity-class.js";
import { buildCapacityResources } from "./scheduling-capacity-resources.js";
import {
	effectiveSchedulingGaps,
	effectiveSchedulingWednesday,
	schedulingAdjudicatorWindowIssues,
	schedulingCapacityDateIssues,
} from "./scheduling-capacity-settings.js";
import {
	checkContiguousCapacity,
	checkWholeRoomDayCapacity,
	hasEnoughSharedCapacity,
} from "./scheduling-capacity-shared.js";
import type {
	SchedulingCapacityDivisionReview,
	SchedulingCapacityInput,
	SchedulingCapacityReview,
} from "./scheduling-capacity-types.js";
import { ADJUDICATOR_DAY_BUDGET_MINUTES } from "./scheduling-defaults.js";

export {
	resolveGenerationClassDateWindow,
	resolveSchedulingClassDateWindow,
} from "./scheduling-capacity-date-window.js";
export {
	effectiveRoomDay,
	roomSatisfiesPianoRequirement,
	schedulingCapacityHoursIssue,
	schedulingEquipmentFingerprint,
} from "./scheduling-capacity-resources.js";
export * from "./scheduling-capacity-settings.js";
export * from "./scheduling-capacity-types.js";

function sharedCapacity(demands: ClassDemand[]) {
	const resources = new Map<string, number>();
	const claims = demands.map(
		({ minimumSharedDemandSeconds, sharedResources, wholeRoomDay }) => {
			const roomSeconds = new Map<string, number>();
			for (const { resource, minutes } of sharedResources) {
				roomSeconds.set(resource.key, minutes * 60);
				const prior = resources.get(resource.key) ?? 0;
				// Different classes can use disjoint windows within the same
				// room/judge day. Sum their bounds up to the shared room budget.
				resources.set(
					resource.key,
					resource.hasExplicitWindows
						? Math.min(resource.review.usableMinutes * 60, prior + minutes * 60)
						: Math.max(prior, minutes * 60),
				);
			}
			return {
				seconds: minimumSharedDemandSeconds,
				roomSeconds,
				wholeRoomDay: wholeRoomDay ?? false,
			};
		},
	);
	const judgeResources = new Map<string, number>();
	const resourceJudges = new Map<string, string>();
	for (const { sharedResources } of demands)
		for (const { resource } of sharedResources)
			resourceJudges.set(resource.key, judgeDayKey(resource));
	for (const [key, seconds] of resources) {
		const judge = resourceJudges.get(key);
		if (judge)
			judgeResources.set(
				judge,
				Math.min(
					ADJUDICATOR_DAY_BUDGET_MINUTES * 60,
					(judgeResources.get(judge) ?? 0) + seconds,
				),
			);
	}
	const judgeClaims = claims.map(({ seconds, roomSeconds }) => {
		const judgeSeconds = new Map<string, number>();
		for (const [key, capacity] of roomSeconds) {
			const judge = resourceJudges.get(key);
			if (judge)
				judgeSeconds.set(judge, (judgeSeconds.get(judge) ?? 0) + capacity);
		}
		return { seconds, roomSeconds: judgeSeconds };
	});
	const status =
		hasEnoughSharedCapacity(claims, resources) &&
		hasEnoughSharedCapacity(judgeClaims, judgeResources)
			? checkWholeRoomDayCapacity(claims, resources)
			: "time-shortage";
	return { resources: judgeResources, claims, status };
}

export function evaluateSchedulingCapacity(
	input: SchedulingCapacityInput,
): SchedulingCapacityReview {
	const { schedule, classes, confirmedCounts, config } = input;
	const { resources, roomDays } = buildCapacityResources(input);
	const formSeconds =
		effectiveSchedulingGaps(config).transitionFormGapMinutes * 60;
	const wednesdayDeadlineDate = effectiveSchedulingWednesday(
		schedule.dates,
		config,
	);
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
			formSeconds,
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
	const issues = [
		...schedulingCapacityDateIssues(schedule.dates, config),
		...schedulingAdjudicatorWindowIssues(input),
	];
	if (
		config.roomDays.some(
			({ adjudicatorWindows }) => adjudicatorWindows !== undefined,
		)
	)
		issues.push({
			code: "adjudicator-window-estimate",
			message:
				"Capacity accounts for configured adjudicator windows and their shared daily budget. Generation will validate the final section and placement-group assignments.",
		});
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
		const { resources: windows, claims, status } = sharedCapacity(demands);
		const divisionName = divisionNames.get(divisionId) ?? divisionId;
		const divisionIssues: SchedulingCapacityReview["issues"] = [];
		if (demands.some(({ review }) => review.estimatedSeconds === null)) {
			divisionIssues.push({
				code: "incomplete-division-demand",
				message: `Confirmed demand in ${divisionName} has class codes or timings to resolve.`,
			});
		}
		if (status === "time-shortage" || status === "shortage") {
			divisionIssues.push({
				code: "shared-capacity-exceeded",
				message:
					status === "shortage"
						? `Confirmed demand in ${divisionName} cannot fit in its shared eligible rooms while keeping each unsplit Concerto group in one room on one day.`
						: `Confirmed demand in ${divisionName} exceeds the time in its shared eligible rooms.`,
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
			if (status === "inconclusive" && result !== "shortage") {
				divisionIssues.push({
					code: "shared-concerto-group-check-incomplete",
					message: `The shared capacity check could not confirm whether each unsplit Concerto group in ${divisionName} fits in one eligible room on one day.`,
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
	if (all.status === "time-shortage" || all.status === "shortage") {
		issues.push({
			code: "shared-capacity-exceeded",
			message:
				all.status === "shortage"
					? "Confirmed demand across the festival cannot fit in shared eligible rooms while keeping each unsplit Concerto group in one room on one day."
					: "Confirmed demand exceeds shared eligible room time across the festival.",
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
		if (all.status === "inconclusive" && result !== "shortage") {
			issues.push({
				code: "shared-concerto-group-check-incomplete",
				message:
					"The festival-wide shared capacity check could not confirm whether each unsplit Concerto group fits in one eligible room on one day.",
			});
		}
	}
	const wednesdayDemand = allDemands.filter(
		(demand) => demand.isWednesdayConcerto,
	);
	const wednesday = sharedCapacity(wednesdayDemand);
	if (wednesday.status === "time-shortage" || wednesday.status === "shortage") {
		const classCodes = wednesdayDemand
			.map(({ review }) => review.code)
			.join(", ");
		const deadline = `Wednesday${wednesdayDeadlineDate ? ` ${wednesdayDeadlineDate}` : ""}`;
		issues.push({
			code: "wednesday-concerto-capacity-exceeded",
			message:
				wednesday.status === "shortage"
					? `Eligible rooms cannot fit ${classCodes} through ${deadline} while keeping each unsplit group in one room on one day.`
					: `Eligible rooms do not have enough shared time for ${classCodes} through ${deadline}.`,
		});
	} else if (wednesday.status === "inconclusive") {
		issues.push({
			code: "wednesday-concerto-capacity-check-incomplete",
			message:
				"The Wednesday deadline check could not confirm whether each unsplit Concerto group fits in one eligible room on one day.",
		});
	}
	return {
		wednesdayDeadlineDate,
		roomDays,
		classes: allDemands.map(({ review }) => review),
		divisions: divisionReviews,
		issues,
	};
}
