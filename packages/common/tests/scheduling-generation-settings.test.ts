import { expect, it } from "bun:test";
import { safeParse } from "valibot";
import {
	effectiveSchedulingAdjudicatorWindows,
	effectiveSchedulingGaps,
	effectiveSchedulingPlacementGroup,
	effectiveSchedulingReservationWindows,
	resolveSchedulingReservations,
	type SchedulingCapacityConfig,
	SchedulingCapacityConfigSchema,
	type SchedulingCapacityHours,
	type SchedulingCapacityInput,
	type SchedulingCapacityRoomDay,
	schedulingAdjudicatorWindowIssues,
} from "../src/scheduling-capacity.js";
import {
	resolveGenerationClassDateWindow,
	resolveSchedulingClassDateWindow,
} from "../src/scheduling-capacity-date-window.js";

const date = "2027-04-14";

it("enforces the named Wednesday deadline for generation while retaining capacity date overrides", () => {
	const rule = {
		code: "PC.16-17",
		earliestFinishDate: "2027-04-15",
		latestFinishDate: null,
	};
	expect(
		resolveSchedulingClassDateWindow(rule, date).latestFinishDate,
	).toBeNull();
	expect(resolveGenerationClassDateWindow(rule, date)).toMatchObject({
		latestFinishDate: date,
		inverted: true,
	});
	expect(
		resolveGenerationClassDateWindow(
			{ ...rule, earliestFinishDate: null, latestFinishDate: "2027-04-13" },
			date,
		).latestFinishDate,
	).toBe("2027-04-13");
	expect(resolveGenerationClassDateWindow(rule, null).missingWednesday).toBe(
		true,
	);
	expect(
		resolveGenerationClassDateWindow({ ...rule, code: "PS.16-17" }, date)
			.latestFinishDate,
	).toBeNull();
});
const legacyHours: SchedulingCapacityHours = {
	startTime: "08:00",
	endTime: "17:00",
	dayType: "full",
	lunch: { startTime: "12:00", endTime: "12:30" },
	breaks: [
		{ startTime: "10:00", endTime: "10:10" },
		{ startTime: "15:00", endTime: "15:10" },
	],
};

const legacyConfig: SchedulingCapacityConfig = {
	classRules: [],
	roomDays: [],
	defaultHours: legacyHours,
};

it("preserves legacy configuration and defaults two independent gaps", () => {
	const parsed = safeParse(SchedulingCapacityConfigSchema, legacyConfig);
	expect(parsed.success).toBe(true);
	if (parsed.success) expect(parsed.output).toEqual(legacyConfig);
	expect(effectiveSchedulingGaps(legacyConfig)).toEqual({
		accompanistGapMinutes: 7,
		transitionFormGapMinutes: 7,
	});
	const custom = {
		...legacyConfig,
		accompanistGapMinutes: 3,
		transitionFormGapMinutes: 11,
	};
	expect(safeParse(SchedulingCapacityConfigSchema, custom).success).toBe(true);
	expect(effectiveSchedulingGaps(custom)).toEqual({
		accompanistGapMinutes: 3,
		transitionFormGapMinutes: 11,
	});
	for (const invalid of [0, -1, 2.5, Number.MAX_SAFE_INTEGER + 1]) {
		for (const key of ["accompanistGapMinutes", "transitionFormGapMinutes"]) {
			expect(
				safeParse(SchedulingCapacityConfigSchema, { ...custom, [key]: invalid })
					.success,
			).toBe(false);
		}
	}
});

it("uses class type defaults and explicit placement-group overrides", () => {
	const concerto = { code: "PC.16-17", allowTueWedSplit: true };
	expect(effectiveSchedulingPlacementGroup(concerto)).toEqual({
		maxSectionsPerPlacementGroup: null,
		allowTueWedSplit: true,
	});
	const solo = { code: "PS.16-17", allowTueWedSplit: false };
	expect(
		effectiveSchedulingPlacementGroup(solo).maxSectionsPerPlacementGroup,
	).toBe(2);
	expect(
		effectiveSchedulingPlacementGroup({
			...solo,
			maxSectionsPerPlacementGroup: null,
		}).maxSectionsPerPlacementGroup,
	).toBeNull();
	expect(
		effectiveSchedulingPlacementGroup({
			...concerto,
			maxSectionsPerPlacementGroup: 3,
		}).maxSectionsPerPlacementGroup,
	).toBe(3);
});

it("keeps legacy reservations exact and resolves flexible start windows in order", () => {
	expect(resolveSchedulingReservations(legacyHours)).toEqual({
		lunch: legacyHours.lunch,
		breaks: legacyHours.breaks,
	});
	expect(effectiveSchedulingReservationWindows(legacyHours).lunch).toEqual({
		startTime: "12:00",
		endTime: "12:00",
	});
	const flexible: SchedulingCapacityHours = {
		...legacyHours,
		lunch: null,
		breaks: [],
		reservationWindows: {
			lunch: { startTime: "11:45", endTime: "12:30" },
			breaks: [
				{ startTime: "10:00", endTime: "10:30" },
				{ startTime: "12:20", endTime: "14:00" },
			],
		},
	};
	expect(
		resolveSchedulingReservations(flexible, [
			{ startTime: "09:50", endTime: "10:15" },
			{ startTime: "11:45", endTime: "12:00" },
		]),
	).toEqual({
		lunch: { startTime: "12:00", endTime: "12:30" },
		breaks: [
			{ startTime: "10:15", endTime: "10:25" },
			{ startTime: "12:30", endTime: "12:40" },
		],
	});
	expect(
		resolveSchedulingReservations(flexible, [
			{ startTime: "11:00", endTime: "13:00" },
		]),
	).toBeNull();
	expect(
		resolveSchedulingReservations({ ...flexible, dayType: "half" }),
	).toBeNull();
});

function roomDay(roomId: string): SchedulingCapacityRoomDay {
	return {
		...legacyHours,
		date,
		roomId,
		useDefaultHours: true,
		blockedIntervals: [],
		verifications: [],
	};
}

const input: SchedulingCapacityInput = {
	config: legacyConfig,
	classes: [],
	confirmedCounts: {},
	schedule: {
		dates: [date],
		rooms: [
			{ id: "hall", name: "Hall", pianoConfigurations: [] },
			{ id: "studio", name: "Studio", pianoConfigurations: [] },
		],
		classes: [
			{
				id: "class",
				displayName: "Class",
				divisionId: "division",
				classSubtypeId: "subtype",
			},
		],
		adjudicators: [
			{ id: "judge", name: "Judge", qualifiedClassIds: ["class"] },
			{ id: "other", name: "Other", qualifiedClassIds: [] },
		],
		assignments: [
			{ date, roomId: "hall", adjudicatorId: "judge", classIds: ["class"] },
		],
	},
};

it("inherits assigned room hours and respects explicit empty or separate windows", () => {
	expect(effectiveSchedulingAdjudicatorWindows(input)).toEqual([
		{
			date,
			roomId: "hall",
			adjudicatorId: "judge",
			classIds: ["class"],
			startTime: "08:00",
			endTime: "17:00",
		},
	]);
	const first = {
		adjudicatorId: "judge",
		classIds: ["class"],
		startTime: "08:00",
		endTime: "12:00",
	};
	const second = { ...first, startTime: "13:00", endTime: "17:00" };
	const config = {
		...legacyConfig,
		roomDays: [
			{ ...roomDay("hall"), adjudicatorWindows: [first, second] },
			{ ...roomDay("studio"), adjudicatorWindows: [] },
		],
	};
	expect(effectiveSchedulingAdjudicatorWindows({ ...input, config })).toEqual([
		{ date, roomId: "hall", ...first },
		{ date, roomId: "hall", ...second },
	]);
	expect(schedulingAdjudicatorWindowIssues({ ...input, config })).toEqual([]);
	expect(
		effectiveSchedulingAdjudicatorWindows({
			...input,
			config: {
				...legacyConfig,
				roomDays: [{ ...roomDay("hall"), adjudicatorWindows: [] }],
			},
		}),
	).toEqual([]);
});

it("detects explicit windows conflicting with legacy assignments, hours or qualifications", () => {
	const window = {
		adjudicatorId: "judge",
		classIds: ["class"],
		startTime: "09:00",
		endTime: "15:00",
	};
	const config = {
		...legacyConfig,
		roomDays: [{ ...roomDay("studio"), adjudicatorWindows: [window] }],
	};
	expect(
		schedulingAdjudicatorWindowIssues({ ...input, config }).map(
			({ code }) => code,
		),
	).toEqual(["overlapping-adjudicator-windows"]);
	const invalid = { ...window, adjudicatorId: "other", startTime: "07:00" };
	const issues = schedulingAdjudicatorWindowIssues({
		...input,
		config: {
			...config,
			roomDays: [{ ...roomDay("studio"), adjudicatorWindows: [invalid] }],
		},
	});
	expect(issues.map(({ code }) => code)).toEqual([
		"invalid-adjudicator-window",
		"invalid-adjudicator-window",
	]);
});
