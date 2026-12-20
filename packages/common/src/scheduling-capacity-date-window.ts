import type { SchedulingCapacityClassRule } from "./scheduling-capacity-types.js";
import { isWednesdayDeadlineCode } from "./scheduling-defaults.js";

export function resolveSchedulingClassDateWindow(
	rule: Pick<
		SchedulingCapacityClassRule,
		"code" | "earliestFinishDate" | "latestFinishDate"
	>,
	festivalWednesday: string | null,
) {
	const usesWednesdayDefault =
		rule.latestFinishDate === undefined && isWednesdayDeadlineCode(rule.code);
	const earliestFinishDate = rule.earliestFinishDate ?? null;
	const latestFinishDate = usesWednesdayDefault
		? festivalWednesday
		: (rule.latestFinishDate ?? null);
	return {
		earliestFinishDate,
		latestFinishDate,
		usesWednesdayDefault,
		missingWednesday: usesWednesdayDefault && festivalWednesday === null,
		inverted: Boolean(
			earliestFinishDate &&
				latestFinishDate &&
				earliestFinishDate > latestFinishDate,
		),
	};
}

/** Generation must enforce the named Concerto deadline even when a legacy
 * capacity configuration has an explicit later or unrestricted finish date.
 */
export function resolveGenerationClassDateWindow(
	rule: Pick<
		SchedulingCapacityClassRule,
		"code" | "earliestFinishDate" | "latestFinishDate"
	>,
	festivalWednesday: string | null,
) {
	const resolved = resolveSchedulingClassDateWindow(rule, festivalWednesday);
	if (!isWednesdayDeadlineCode(rule.code)) return resolved;
	const latestFinishDate =
		festivalWednesday &&
		(!resolved.latestFinishDate ||
			resolved.latestFinishDate > festivalWednesday)
			? festivalWednesday
			: resolved.latestFinishDate;
	return {
		...resolved,
		latestFinishDate,
		missingWednesday: festivalWednesday === null,
		inverted: Boolean(
			resolved.earliestFinishDate &&
				latestFinishDate &&
				resolved.earliestFinishDate > latestFinishDate,
		),
	};
}
