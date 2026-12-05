import * as v from "valibot";
import type { DailyRoomAssignmentsResponse } from "./daily-room-assignments.js";
import {
	ADJUDICATOR_DAY_BUDGET_MINUTES,
	isConcertoClassCode,
	SCHEDULING_CLASS_DEFAULTS,
	SCHEDULING_DAY_TYPES,
} from "./scheduling-defaults.js";
import { calendarDateSchema, nonEmptyText } from "./schema-utils.js";
import { PIANO_TYPES } from "./tenant.js";

const timeOfDay = v.pipe(
	v.string(),
	v.regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour time)."),
);
const interval = v.strictObject({ startTime: timeOfDay, endTime: timeOfDay });
const minutes = v.pipe(
	v.number(),
	v.minValue(0),
	v.maxValue(ADJUDICATOR_DAY_BUDGET_MINUTES),
	v.check(
		(value) => Math.round(value * 60) / 60 === value,
		"Use whole seconds.",
	),
);
const additionalCodes = new Set(
	SCHEDULING_CLASS_DEFAULTS.filter((row) => row.additionalParticipant).map(
		(row) => row.code,
	),
);

const classRule = v.pipe(
	v.strictObject({
		classId: nonEmptyText("Catalog class ID", 200),
		code: v.pipe(nonEmptyText("Scheduling class code", 100), v.toUpperCase()),
		playingMinutes: minutes,
		oralMinutes: minutes,
		requiredPianoType: v.nullable(v.picklist(PIANO_TYPES)),
		minimumPianoCount: v.pipe(
			v.number(),
			v.safeInteger(),
			v.minValue(0),
			v.maxValue(3),
		),
		otherEquipment: v.pipe(v.string(), v.trim(), v.maxLength(300)),
		allowTueWedSplit: v.boolean(),
	}),
	v.check(
		({ code, playingMinutes, oralMinutes }) =>
			additionalCodes.has(code)
				? playingMinutes === 0 && oralMinutes === 0
				: playingMinutes > 0,
		"Performers require positive playing time. Additional participants have zero timing.",
	),
	v.check(
		({ code, allowTueWedSplit }) =>
			!allowTueWedSplit || isConcertoClassCode(code),
		"Only Concerto classes may use a Tuesday/Wednesday split.",
	),
);

const hoursFields = {
	startTime: timeOfDay,
	endTime: timeOfDay,
	dayType: v.picklist(SCHEDULING_DAY_TYPES),
	lunch: v.nullable(interval),
	breaks: v.pipe(v.array(interval), v.maxLength(2)),
};
const defaultHours = v.strictObject(hoursFields);
const roomDay = v.strictObject({
	date: calendarDateSchema,
	roomId: nonEmptyText("Room ID", 200),
	...hoursFields,
	useDefaultHours: v.optional(v.boolean()),
	blockedIntervals: v.array(interval),
	verifications: v.pipe(
		v.array(
			v.strictObject({
				classId: nonEmptyText("Catalog class ID", 200),
				fingerprint: nonEmptyText("Equipment verification", 4000),
			}),
		),
		v.check(
			(items) =>
				new Set(items.map((item) => item.classId)).size === items.length,
			"Verify each class once per room and date.",
		),
	),
});

export const SchedulingCapacityConfigSchema = v.pipe(
	v.strictObject({
		defaultHours: v.optional(defaultHours),
		classRules: v.pipe(
			v.array(classRule),
			v.check(
				(rules) =>
					new Set(rules.map((rule) => rule.classId)).size === rules.length,
				"Configure each catalog class once.",
			),
			v.check(
				(rules) =>
					new Set(rules.map((rule) => rule.code)).size === rules.length,
				"Use each scheduling class code once.",
			),
		),
		roomDays: v.pipe(
			v.array(roomDay),
			v.check(
				(rows) =>
					new Set(
						rows.map(({ roomId, date }) => JSON.stringify([roomId, date])),
					).size === rows.length,
				"Configure each room and date once.",
			),
		),
	}),
	v.check(
		(config) =>
			Boolean(config.defaultHours) ||
			config.roomDays.every((row) => !row.useDefaultHours),
		"Configure festival default hours before using them for a room-day.",
	),
);

export const UpdateSchedulingCapacityConfigSchema = v.strictObject({
	expectedRevision: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
	config: SchedulingCapacityConfigSchema,
});

export type SchedulingCapacityClassRule = v.InferOutput<typeof classRule>;
export type SchedulingCapacityRoomDay = v.InferOutput<typeof roomDay>;
export type SchedulingCapacityHours = v.InferOutput<typeof defaultHours>;
export type SchedulingCapacityInterval = v.InferOutput<typeof interval>;
export type SchedulingCapacityConfig = v.InferOutput<
	typeof SchedulingCapacityConfigSchema
>;

export interface SchedulingCapacityCatalogClass {
	id: string;
	displayName: string;
	divisionId: string;
	divisionName?: string;
	classSubtypeName?: string;
	isActive: boolean;
}

export interface SchedulingCapacityInput {
	schedule: DailyRoomAssignmentsResponse;
	classes: SchedulingCapacityCatalogClass[];
	confirmedCounts: Record<string, number>;
	config: SchedulingCapacityConfig;
}

export interface SchedulingCapacityIssue {
	code: string;
	message: string;
}

export interface SchedulingCapacityEligibleRoomDay {
	date: string;
	roomId: string;
	roomName: string;
	usableMinutes: number;
}

export interface SchedulingCapacityRoomReview
	extends SchedulingCapacityEligibleRoomDay {
	adjudicatorName: string | null;
	rawMinutes: number;
	blockedMinutes: number;
	breakAndLunchMinutes: number;
	issues: SchedulingCapacityIssue[];
}

export interface SchedulingCapacityClassReview {
	classId: string;
	code: string | null;
	divisionId: string;
	confirmedCount: number;
	estimatedSeconds: number | null;
	eligibleCapacityMinutes: number;
	eligibleRoomDays: SchedulingCapacityEligibleRoomDay[];
	wednesdayCapacityMinutes: number | null;
	issues: SchedulingCapacityIssue[];
}

export interface SchedulingCapacityDivisionReview {
	divisionId: string;
	divisionName: string;
	estimatedSeconds: number;
	eligibleCapacityMinutes: number;
	issues: SchedulingCapacityIssue[];
}

export interface SchedulingCapacityReview {
	wednesdayDeadlineDate: string | null;
	roomDays: SchedulingCapacityRoomReview[];
	classes: SchedulingCapacityClassReview[];
	divisions: SchedulingCapacityDivisionReview[];
	issues: SchedulingCapacityIssue[];
}

export interface SchedulingCapacityResponse extends SchedulingCapacityInput {
	revision: number;
	review: SchedulingCapacityReview;
}
