import { describe, expect, it } from "bun:test";
import { safeParse } from "valibot";
import type { DailyRoomAssignmentsResponse } from "../src/daily-room-assignments.js";
import {
	effectiveSchedulingDates,
	effectiveSchedulingSectionLimits,
	evaluateSchedulingCapacity,
	type SchedulingCapacityCatalogClass,
	type SchedulingCapacityClassRule,
	type SchedulingCapacityInput,
	type SchedulingCapacityRoomDay,
	schedulingEquipmentFingerprint,
	UpdateSchedulingCapacityConfigSchema,
} from "../src/scheduling-capacity.js";
import {
	checkContiguousCapacity,
	checkWholeRoomDayCapacity,
	hasEnoughSharedCapacity,
} from "../src/scheduling-capacity-shared.js";

const tuesday = "2027-04-13";
const wednesday = "2027-04-14";
const thursday = "2027-04-15";

type Room = DailyRoomAssignmentsResponse["rooms"][number];

const hall: Room = {
	id: "hall",
	name: "Music Hall",
	pianoConfigurations: [{ pianoType: "grand", count: 1 }],
};

const studio: Room = {
	id: "studio",
	name: "Music Studio",
	pianoConfigurations: [{ pianoType: "upright", count: 2 }],
};

const concerto: SchedulingCapacityCatalogClass = {
	id: "piano-concerto",
	displayName: "Piano Concerto 16–17",
	divisionId: "piano",
	divisionName: "Piano",
	classSubtypeName: "Concerto",
	isActive: true,
};

const concertoRule: SchedulingCapacityClassRule = {
	classId: concerto.id,
	code: "PC.16-17",
	playingMinutes: 15,
	oralMinutes: 10,
	requiredPianoType: "grand",
	minimumPianoCount: 1,
	otherEquipment: "",
	allowTueWedSplit: false,
};

const solo: SchedulingCapacityCatalogClass = {
	id: "piano-solo",
	displayName: "Piano Solo 16–17",
	divisionId: "piano",
	divisionName: "Piano",
	classSubtypeName: "Solo",
	isActive: true,
};

const soloRule: SchedulingCapacityClassRule = {
	...concertoRule,
	classId: solo.id,
	code: "PS.16-17",
};

function roomDay(date: string, room = hall): SchedulingCapacityRoomDay {
	return {
		date,
		roomId: room.id,
		startTime: "08:30",
		endTime: "17:00",
		dayType: "full",
		lunch: { startTime: "12:00", endTime: "12:30" },
		breaks: [
			{ startTime: "10:00", endTime: "10:10" },
			{ startTime: "15:00", endTime: "15:10" },
		],
		blockedIntervals: [],
		verifications: [],
	};
}

function shortTuesday(room: Room = hall): SchedulingCapacityRoomDay {
	return {
		...roomDay(tuesday, room),
		endTime: "12:15",
		dayType: "half",
		lunch: null,
		breaks: [{ startTime: "10:00", endTime: "10:10" }],
	};
}

function withVerification(
	day: SchedulingCapacityRoomDay,
	room: Room,
	catalogClass: SchedulingCapacityCatalogClass,
	rule: SchedulingCapacityClassRule,
): SchedulingCapacityRoomDay {
	return {
		...day,
		verifications: [
			...day.verifications,
			{
				classId: catalogClass.id,
				fingerprint: schedulingEquipmentFingerprint(room, catalogClass, rule),
			},
		],
	};
}

function inputFor(dates = [wednesday]): SchedulingCapacityInput {
	return {
		schedule: {
			dates,
			rooms: [hall],
			classes: [{ ...concerto, classSubtypeId: "concerto" }],
			adjudicators: [
				{ id: "judge", name: "Avery Lee", qualifiedClassIds: [concerto.id] },
			],
			assignments: dates.map((date) => ({
				date,
				roomId: hall.id,
				adjudicatorId: "judge",
				classIds: [concerto.id],
			})),
		},
		classes: [concerto],
		confirmedCounts: { [concerto.id]: 1 },
		config: {
			classRules: [concertoRule],
			roomDays: dates.map((date) =>
				withVerification(roomDay(date), hall, concerto, concertoRule),
			),
		},
	};
}

function addStudioClass(
	input: SchedulingCapacityInput,
	confirmedCount: number,
) {
	const catalogClass = {
		...solo,
		id: "woodwind-solo",
		displayName: "Woodwind Solo 16–17",
		divisionId: "woodwind",
		divisionName: "Woodwind",
	};
	const rule: SchedulingCapacityClassRule = {
		...soloRule,
		classId: catalogClass.id,
		code: "WS.16-17",
		requiredPianoType: "upright",
	};
	input.classes.push(catalogClass);
	input.schedule.classes.push({ ...catalogClass, classSubtypeId: "solo" });
	input.confirmedCounts[catalogClass.id] = confirmedCount;
	input.config.classRules.push(rule);
	input.schedule.rooms.push(studio);
	input.schedule.adjudicators.push({
		id: "second",
		name: "Robin Quinn",
		qualifiedClassIds: [catalogClass.id],
	});
	input.schedule.assignments.push({
		date: wednesday,
		roomId: studio.id,
		adjudicatorId: "second",
		classIds: [catalogClass.id],
	});
	input.config.roomDays.push(
		withVerification(roomDay(wednesday, studio), studio, catalogClass, rule),
	);
}

const issueCodes = (issues: readonly { code: string }[] | undefined) =>
	issues?.map(({ code }) => code) ?? [];

describe("generation configuration capacity estimates", () => {
	it("uses the configured transition/form gap independently of the accompanist gap", () => {
		const input = inputFor();
		input.confirmedCounts[concerto.id] = 4;
		input.config.transitionFormGapMinutes = 11;
		input.config.accompanistGapMinutes = 25;
		expect(evaluateSchedulingCapacity(input).classes[0].estimatedSeconds).toBe(
			128 * 60,
		);
	});

	it("uses the configured transition gap inside a Tuesday/Wednesday split", () => {
		const input = inputFor([tuesday, wednesday]);
		input.confirmedCounts[concerto.id] = 6;
		input.config.classRules = [{ ...concertoRule, allowTueWedSplit: true }];
		input.config.roomDays = input.config.roomDays.map((day) => ({
			...day,
			endTime: day.date === tuesday ? "10:33" : "09:45",
			dayType: "half",
			lunch: null,
			breaks: [
				day.date === tuesday
					? { startTime: "10:23", endTime: "10:33" }
					: { startTime: "09:35", endTime: "09:45" },
			],
		}));
		expect(
			issueCodes(evaluateSchedulingCapacity(input).classes[0].issues),
		).not.toContain("insufficient-class-capacity");
		input.config.transitionFormGapMinutes = 8;
		expect(
			issueCodes(evaluateSchedulingCapacity(input).classes[0].issues),
		).toContain("insufficient-class-capacity");
	});

	it("reviews multiple configured Concerto placement groups across eligible days", () => {
		const input = inputFor([tuesday, wednesday]);
		input.confirmedCounts[concerto.id] = 26;
		expect(
			issueCodes(evaluateSchedulingCapacity(input).classes[0].issues),
		).toContain("insufficient-class-capacity");
		input.config.classRules = [
			{ ...concertoRule, maxSectionsPerPlacementGroup: 2 },
		];
		const report = evaluateSchedulingCapacity(input);
		expect(issueCodes(report.classes[0].issues)).toContain(
			"placement-group-estimate",
		);
		expect(issueCodes(report.classes[0].issues)).not.toContain(
			"insufficient-class-capacity",
		);
	});

	it("does not discount form time for a finite grouping without matching Tuesday and Wednesday adjudicators", () => {
		const input = inputFor([wednesday]);
		input.confirmedCounts[concerto.id] = 4;
		input.config.classRules = [
			{
				...concertoRule,
				maxSectionsPerPlacementGroup: 2,
				allowTueWedSplit: true,
			},
		];
		expect(evaluateSchedulingCapacity(input).classes[0].estimatedSeconds).toBe(
			120 * 60,
		);
	});

	it("reserves a feasible flexible lunch and breaks around unavailable intervals", () => {
		const input = inputFor();
		input.config.roomDays[0].reservationWindows = {
			lunch: { startTime: "11:45", endTime: "12:30" },
			breaks: [
				{ startTime: "10:00", endTime: "10:45" },
				{ startTime: "14:30", endTime: "15:30" },
			],
		};
		input.config.roomDays[0].blockedIntervals = [
			{ startTime: "10:00", endTime: "10:30" },
		];
		const report = evaluateSchedulingCapacity(input);
		expect(report.roomDays[0]).toMatchObject({
			usableMinutes: 430,
			blockedMinutes: 30,
			breakAndLunchMinutes: 50,
		});
		expect(issueCodes(report.roomDays[0].issues)).toContain(
			"flexible-reservation-estimate",
		);
	});

	it("combines non-overlapping windows with different eligible classes under one judge's daily budget", () => {
		const input = inputFor();
		input.classes.push(solo);
		input.schedule.classes.push({ ...solo, classSubtypeId: "solo" });
		input.schedule.adjudicators[0].qualifiedClassIds.push(solo.id);
		input.config.classRules.push(soloRule);
		input.confirmedCounts = { [concerto.id]: 4, [solo.id]: 4 };
		const day = withVerification(
			input.config.roomDays[0],
			hall,
			solo,
			soloRule,
		);
		day.adjudicatorWindows = [
			{
				adjudicatorId: "judge",
				startTime: "08:30",
				endTime: "11:30",
				classIds: [concerto.id],
			},
			{
				adjudicatorId: "judge",
				startTime: "12:30",
				endTime: "16:30",
				classIds: [solo.id],
			},
		];
		input.config.roomDays[0] = day;
		const report = evaluateSchedulingCapacity(input);
		expect(
			report.classes.map(
				({ eligibleCapacityMinutes }) => eligibleCapacityMinutes,
			),
		).toEqual([170, 230]);
		expect(report.roomDays[0].usableMinutes).toBe(400);
		expect(report.roomDays[0].adjudicatorMinutes).toEqual([
			{ adjudicatorId: "judge", usableMinutes: 400 },
		]);
		expect(report.divisions[0].eligibleCapacityMinutes).toBe(400);
		expect(issueCodes(report.issues)).not.toContain("shared-capacity-exceeded");
	});

	it("aggregates separate same-judge windows for an unsplit group but does not join window boundaries for a section", () => {
		const input = inputFor();
		input.confirmedCounts[concerto.id] = 4;
		const day = input.config.roomDays[0];
		day.adjudicatorWindows = [
			{
				adjudicatorId: "judge",
				startTime: "08:30",
				endTime: "09:40",
				classIds: [concerto.id],
			},
			{
				adjudicatorId: "judge",
				startTime: "10:10",
				endTime: "11:20",
				classIds: [concerto.id],
			},
		];
		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0].eligibleRoomDays).toHaveLength(1);
		expect(issueCodes(report.classes[0].issues)).not.toContain(
			"insufficient-class-capacity",
		);
		day.adjudicatorWindows = [
			{ ...day.adjudicatorWindows[0], endTime: "09:00" },
			{ ...day.adjudicatorWindows[1], startTime: "09:00", endTime: "09:30" },
		];
		expect(
			issueCodes(evaluateSchedulingCapacity(input).classes[0].issues),
		).toContain("no-contiguous-class-time");
	});

	it("estimates an unsplit Concerto group across disjoint same-judge room windows", () => {
		const input = inputFor();
		const rule = { ...concertoRule, requiredPianoType: null };
		input.schedule.rooms.push(studio);
		input.config.classRules = [rule];
		input.confirmedCounts[concerto.id] = 4;
		input.config.roomDays = [
			{
				...withVerification(roomDay(wednesday), hall, concerto, rule),
				adjudicatorWindows: [
					{
						adjudicatorId: "judge",
						startTime: "08:30",
						endTime: "09:40",
						classIds: [concerto.id],
					},
				],
			},
			{
				...withVerification(roomDay(wednesday, studio), studio, concerto, rule),
				adjudicatorWindows: [
					{
						adjudicatorId: "judge",
						startTime: "12:30",
						endTime: "13:40",
						classIds: [concerto.id],
					},
				],
			},
		];
		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0].wednesdayCapacityMinutes).toBe(140);
		expect(issueCodes(report.classes[0].issues)).toContain(
			"placement-group-estimate",
		);
		expect(issueCodes(report.classes[0].issues)).not.toContain(
			"insufficient-class-capacity",
		);
		expect(issueCodes(report.issues)).not.toContain("shared-capacity-exceeded");
		input.schedule.adjudicators.push({
			id: "other",
			name: "Other",
			qualifiedClassIds: [concerto.id],
		});
		const studioWindow = input.config.roomDays[1].adjudicatorWindows?.[0];
		if (studioWindow) studioWindow.adjudicatorId = "other";
		const differentJudges = evaluateSchedulingCapacity(input);
		expect(differentJudges.classes[0].wednesdayCapacityMinutes).toBe(70);
		expect(issueCodes(differentJudges.classes[0].issues)).toContain(
			"insufficient-class-capacity",
		);
	});

	it("caps combined same-judge windows across rooms at 440 minutes per day", () => {
		const input = inputFor();
		input.schedule.rooms.push(studio);
		const rule = { ...soloRule, requiredPianoType: null };
		input.classes = [solo];
		input.schedule.classes = [{ ...solo, classSubtypeId: "solo" }];
		input.schedule.adjudicators[0].qualifiedClassIds = [solo.id];
		input.config.classRules = [rule];
		input.confirmedCounts = { [solo.id]: 18 };
		input.config.roomDays = [
			{
				...withVerification(roomDay(wednesday), hall, solo, rule),
				startTime: "08:00",
				endTime: "12:30",
				dayType: "half",
				lunch: null,
				breaks: [{ startTime: "10:00", endTime: "10:10" }],
				adjudicatorWindows: [
					{
						adjudicatorId: "judge",
						startTime: "08:00",
						endTime: "12:30",
						classIds: [solo.id],
					},
				],
			},
			{
				...withVerification(roomDay(wednesday, studio), studio, solo, rule),
				startTime: "13:00",
				endTime: "18:00",
				dayType: "half",
				lunch: null,
				breaks: [{ startTime: "15:00", endTime: "15:10" }],
				adjudicatorWindows: [
					{
						adjudicatorId: "judge",
						startTime: "13:00",
						endTime: "18:00",
						classIds: [solo.id],
					},
				],
			},
		];
		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0].eligibleCapacityMinutes).toBe(440);
		expect(report.divisions[0].eligibleCapacityMinutes).toBe(440);
		expect(
			report.roomDays.map(({ adjudicatorMinutes }) => adjudicatorMinutes),
		).toEqual([
			[{ adjudicatorId: "judge", usableMinutes: 260 }],
			[{ adjudicatorId: "judge", usableMinutes: 290 }],
		]);
		expect(issueCodes(report.issues)).toContain("shared-capacity-exceeded");
	});
});

describe("proposed setup settings", () => {
	it.each([
		[7.5, 3, 5],
		[8, 2, 4],
		[10, 2, 4],
		[10.5, 2, 3],
	])("resolves section defaults and preserves overrides for %s Playing minutes", (playingMinutes, min, max) => {
		expect(effectiveSchedulingSectionLimits({ playingMinutes })).toEqual({
			min,
			max,
			source: "default",
		});
		expect(
			effectiveSchedulingSectionLimits({
				playingMinutes,
				sectionLimits: { min: 1, max: 7 },
			}),
		).toEqual({
			min: 1,
			max: 7,
			source: "override",
		});
	});

	it("uses the override in section feasibility and demand estimates", () => {
		const input = inputFor();
		expect(
			issueCodes(evaluateSchedulingCapacity(input).classes[0].issues),
		).toContain("section-partition-infeasible");
		input.config.classRules = [
			{ ...concertoRule, sectionLimits: { min: 1, max: 4 } },
		];
		expect(
			issueCodes(evaluateSchedulingCapacity(input).classes[0].issues),
		).not.toContain("section-partition-infeasible");
		input.confirmedCounts[concerto.id] = 4;
		const override = evaluateSchedulingCapacity(input).classes[0];
		input.config.classRules = [concertoRule];
		const defaults = evaluateSchedulingCapacity(input).classes[0];
		expect(defaults.estimatedSeconds).toBe(120 * 60);
		expect(override.estimatedSeconds).toBe(113 * 60);
	});

	it("uses overridden sizes when checking a split Concerto's continuous intervals", () => {
		const input = inputFor([tuesday, wednesday]);
		input.confirmedCounts[concerto.id] = 2;
		input.config.classRules = [{ ...concertoRule, allowTueWedSplit: true }];
		input.config.roomDays = input.config.roomDays.map((day) => ({
			...day,
			endTime: "09:14",
			dayType: "half",
			lunch: null,
			breaks: [{ startTime: "09:04", endTime: "09:14" }],
		}));
		const defaults = evaluateSchedulingCapacity(input).classes[0];
		expect(defaults.eligibleRoomDays).toHaveLength(0);
		expect(issueCodes(defaults.issues)).toContain("no-contiguous-class-time");
		input.config.classRules = [
			{ ...input.config.classRules[0], sectionLimits: { min: 1, max: 1 } },
		];
		const overridden = evaluateSchedulingCapacity(input).classes[0];
		expect(overridden.eligibleRoomDays).toHaveLength(2);
		expect(overridden.estimatedSeconds).toBe(60 * 60);
		expect(overridden.issues).toEqual([]);
	});

	it.each([
		{ min: 0, max: 3 },
		{ min: 2, max: 1 },
		{ min: 1, max: 2.5 },
	])("rejects invalid section limits %o", (sectionLimits) => {
		const input = inputFor();
		input.config.classRules = [{ ...concertoRule, sectionLimits }];
		expect(
			safeParse(UpdateSchedulingCapacityConfigSchema, {
				expectedRevision: 0,
				config: input.config,
			}).success,
		).toBe(false);
	});

	it("uses only the selected festival dates and preserves the source schedule and room settings", () => {
		const input = inputFor([tuesday, wednesday, thursday]);
		input.confirmedCounts[concerto.id] = 2;
		input.config.festivalDates = { startDate: wednesday, endDate: thursday };
		const before = structuredClone(input);
		const review = evaluateSchedulingCapacity(input);
		expect(input).toEqual(before);
		expect(
			effectiveSchedulingDates(input.schedule.dates, input.config),
		).toEqual([wednesday, thursday]);
		expect(review.roomDays.map(({ date }) => date)).toEqual([
			wednesday,
			thursday,
		]);
		expect(review.classes[0].eligibleRoomDays.map(({ date }) => date)).toEqual([
			wednesday,
		]);
		expect(review.wednesdayDeadlineDate).toBe(wednesday);
	});

	it("uses an explicitly selected Wednesday instead of the first Wednesday", () => {
		const nextWednesday = "2027-04-21";
		const input = inputFor([tuesday, wednesday, thursday, nextWednesday]);
		input.confirmedCounts[concerto.id] = 2;
		input.config.wednesdayDeadline = nextWednesday;
		const review = evaluateSchedulingCapacity(input);
		expect(review.wednesdayDeadlineDate).toBe(nextWednesday);
		expect(review.classes[0].eligibleRoomDays.map(({ date }) => date)).toEqual(
			input.schedule.dates,
		);
		input.config.classRules = [
			{ ...concertoRule, latestFinishDate: wednesday },
		];
		expect(
			evaluateSchedulingCapacity(input).classes[0].eligibleRoomDays.map(
				({ date }) => date,
			),
		).toEqual([tuesday, wednesday]);
	});

	it("reports an explicit deadline or range outside festival dates", () => {
		const input = inputFor([tuesday, wednesday, thursday]);
		input.config.festivalDates = { startDate: tuesday, endDate: "2027-04-21" };
		input.config.wednesdayDeadline = "2027-04-21";
		const review = evaluateSchedulingCapacity(input);
		expect(review.wednesdayDeadlineDate).toBeNull();
		expect(issueCodes(review.issues)).toContain("invalid-festival-dates");
		expect(issueCodes(review.issues)).toContain("invalid-wednesday-deadline");
	});

	it.each([
		{ festivalDates: { startDate: thursday, endDate: tuesday } },
		{ wednesdayDeadline: thursday },
		{
			festivalDates: { startDate: tuesday, endDate: wednesday },
			wednesdayDeadline: "2027-04-21",
		},
	])("rejects invalid festival date settings %o", (settings) => {
		const input = inputFor();
		expect(
			safeParse(UpdateSchedulingCapacityConfigSchema, {
				expectedRevision: 0,
				config: { ...input.config, ...settings },
			}).success,
		).toBe(false);
	});
});

describe("shared whole-room-day capacity", () => {
	it.each([
		[80, "shortage"],
		[60, "fit"],
	] as const)("checks %i minutes of flexible demand after placing whole groups", (flexibleMinutes, result) => {
		const resources = new Map([
			["tuesday", 180 * 60],
			["wednesday", 180 * 60],
		]);
		const wholeGroup = {
			seconds: 120 * 60,
			roomSeconds: resources,
			wholeRoomDay: true,
		};
		const claims = [
			wholeGroup,
			wholeGroup,
			{
				seconds: flexibleMinutes * 60,
				roomSeconds: new Map([["tuesday", 180 * 60]]),
				wholeRoomDay: false,
			},
		];
		expect(hasEnoughSharedCapacity(claims, resources)).toBe(true);
		expect(checkWholeRoomDayCapacity(claims, resources)).toBe(result);
	});

	it("reports an inconclusive result when too many whole groups need placement choices", () => {
		const resources = new Map([
			["tuesday", 180 * 60],
			["wednesday", 180 * 60],
		]);
		const claims = Array.from({ length: 129 }, () => ({
			seconds: 60,
			roomSeconds: resources,
			wholeRoomDay: true,
		}));
		expect(hasEnoughSharedCapacity(claims, resources)).toBe(true);
		expect(checkWholeRoomDayCapacity(claims, resources)).toBe("inconclusive");
	});
});

describe("shared contiguous capacity bound", () => {
	it("respects eligibility and checks longer-section thresholds independently", () => {
		const rooms = new Map([
			["fragmented", [60, 60]],
			["other", [120]],
		]);
		const longClaims = [0, 1, 2].map(() => ({
			minimumSections: 1,
			minimumSectionSeconds: 33 * 60,
			roomKeys: new Set(["fragmented"]),
		}));
		const shortClaim = {
			minimumSections: 1,
			minimumSectionSeconds: 10 * 60,
			roomKeys: new Set(["other"]),
		};
		expect(checkContiguousCapacity([...longClaims, shortClaim], rooms)).toBe(
			"shortage",
		);
		longClaims[0].roomKeys.add("other");
		expect(checkContiguousCapacity([...longClaims, shortClaim], rooms)).toBe(
			"no-shortage-detected",
		);
	});

	it("treats a skipped expensive check as inconclusive", () => {
		const claims = Array.from({ length: 1_000 }, () => ({
			minimumSections: 1,
			minimumSectionSeconds: 33 * 60,
			roomKeys: new Set(["room"]),
		}));
		expect(checkContiguousCapacity(claims, new Map([["room", [60, 60]]]))).toBe(
			"inconclusive",
		);
	});

	it("reports omitted thresholds as inconclusive unless a shortage is proven", () => {
		const claims = Array.from({ length: 65 }, (_, index) => ({
			minimumSections: 1,
			minimumSectionSeconds: 61 + index,
			roomKeys: new Set(["room"]),
		}));
		expect(checkContiguousCapacity(claims, new Map([["room", [200]]]))).toBe(
			"inconclusive",
		);
		expect(checkContiguousCapacity(claims, new Map([["room", [1]]]))).toBe(
			"shortage",
		);
	});
});

describe("scheduling resource and capacity validation", () => {
	it("reports an incomplete shared interval check without claiming a shortage", () => {
		const input = inputFor([tuesday, wednesday, thursday]);
		const classes = Array.from({ length: 65 }, (_, index) => ({
			...solo,
			id: `solo-${index}`,
		}));
		const rules = classes.map(({ id }, index) => ({
			...soloRule,
			classId: id,
			code: `CUSTOM.${index}`,
			playingMinutes: 1,
			oralMinutes: index / 60,
		}));
		input.classes = classes;
		input.schedule.classes = classes.map((row) => ({
			...row,
			classSubtypeId: "solo",
		}));
		const classIds = classes.map(({ id }) => id);
		input.schedule.adjudicators[0].qualifiedClassIds = classIds;
		input.schedule.assignments.forEach((assignment) => {
			assignment.classIds = classIds;
		});
		input.confirmedCounts = Object.fromEntries(classIds.map((id) => [id, 3]));
		input.config.classRules = rules;
		input.config.roomDays = input.schedule.dates.map((date) =>
			classes.reduce(
				(day, catalogClass, index) =>
					withVerification(day, hall, catalogClass, rules[index]),
				roomDay(date),
			),
		);

		const report = evaluateSchedulingCapacity(input);
		for (const issues of [report.issues, report.divisions[0].issues]) {
			expect(issueCodes(issues)).toEqual([
				"shared-contiguous-capacity-check-incomplete",
			]);
			expect(issues[0].message).toContain("no shortage was established");
		}
	});

	it("subtracts lunch and breaks, merges overlapping blocks and applies the 440-minute cap", () => {
		const input = inputFor([tuesday, wednesday]);
		input.config.roomDays[1].blockedIntervals = [
			{ startTime: "13:00", endTime: "13:40" },
			{ startTime: "13:20", endTime: "14:00" },
		];
		const savedInputs = structuredClone(input);

		const report = evaluateSchedulingCapacity(input);
		expect(report.roomDays).toEqual([
			expect.objectContaining({
				date: tuesday,
				roomName: hall.name,
				adjudicatorName: "Avery Lee",
				rawMinutes: 510,
				blockedMinutes: 0,
				breakAndLunchMinutes: 50,
				usableMinutes: 440,
				adjudicatorMinutes: [{ adjudicatorId: "judge", usableMinutes: 440 }],
			}),
			expect.objectContaining({
				date: wednesday,
				rawMinutes: 510,
				blockedMinutes: 60,
				breakAndLunchMinutes: 50,
				usableMinutes: 400,
			}),
		]);
		expect(input).toEqual(savedInputs);
	});

	it("gives no eligible capacity to unassigned rooms and flags missing or invalid hours", () => {
		const input = inputFor([tuesday, wednesday]);
		input.schedule.rooms.push(studio);
		const invalid = roomDay(wednesday);
		invalid.blockedIntervals.push({ startTime: "11:55", endTime: "12:25" });
		input.config.roomDays = [invalid, roomDay(tuesday, studio)];

		const report = evaluateSchedulingCapacity(input);
		const missing = report.roomDays.find(
			(day) => day.roomId === hall.id && day.date === tuesday,
		);
		const overlapping = report.roomDays.find(
			(day) => day.roomId === hall.id && day.date === wednesday,
		);
		expect(issueCodes(missing?.issues)).toContain("missing-room-hours");
		expect(issueCodes(overlapping?.issues)).toContain("invalid-room-intervals");
		expect(report.roomDays.find((day) => day.roomId === studio.id)).toEqual(
			expect.objectContaining({ usableMinutes: 0 }),
		);
		expect(report.classes[0].eligibleRoomDays).toEqual([]);
		expect(issueCodes(report.classes[0].issues)).toContain("no-eligible-room");
	});

	it("requires current staff verification and rejects an incompatible authoritative piano inventory", () => {
		const input = inputFor();
		input.config.roomDays = [roomDay(wednesday)];
		const unverified = evaluateSchedulingCapacity(input).classes[0];
		expect(issueCodes(unverified.issues)).toContain("equipment-unverified");
		expect(unverified.eligibleCapacityMinutes).toBe(0);

		input.config.roomDays = [
			withVerification(roomDay(wednesday), hall, concerto, concertoRule),
		];
		const verified = evaluateSchedulingCapacity(input).classes[0];
		expect(verified.eligibleRoomDays).toEqual([
			expect.objectContaining({ date: wednesday, roomId: hall.id }),
		]);

		input.schedule.rooms = [
			{ ...hall, pianoConfigurations: [{ pianoType: "grand", count: 2 }] },
		];
		const stale = evaluateSchedulingCapacity(input).classes[0];
		expect(issueCodes(stale.issues)).toContain("equipment-unverified");
		expect(stale.eligibleRoomDays).toEqual([]);

		const changedRoom = {
			...hall,
			pianoConfigurations: studio.pianoConfigurations,
		};
		input.schedule.rooms = [changedRoom];
		input.config.roomDays = [
			withVerification(roomDay(wednesday), changedRoom, concerto, concertoRule),
		];
		const incompatible = evaluateSchedulingCapacity(input).classes[0];
		expect(issueCodes(incompatible.issues)).toContain("equipment-incompatible");
		expect(incompatible.eligibleCapacityMinutes).toBe(0);
	});

	it("uses the exact class assignment and current adjudicator qualification within a division", () => {
		const input = inputFor();
		input.classes.push(solo);
		input.schedule.classes.push({ ...solo, classSubtypeId: "solo" });
		input.confirmedCounts[solo.id] = 1;
		input.config.classRules.push(soloRule);
		input.config.roomDays[0] = withVerification(
			input.config.roomDays[0],
			hall,
			solo,
			soloRule,
		);
		input.schedule.adjudicators[0].qualifiedClassIds.push(solo.id);

		const unassigned = evaluateSchedulingCapacity(input).classes.find(
			(row) => row.classId === solo.id,
		);
		expect(unassigned?.eligibleRoomDays).toEqual([]);
		expect(issueCodes(unassigned?.issues)).toContain("no-eligible-room");

		input.schedule.assignments[0].classIds.push(solo.id);
		input.schedule.adjudicators[0].qualifiedClassIds = [concerto.id];
		const unqualified = evaluateSchedulingCapacity(input).classes.find(
			(row) => row.classId === solo.id,
		);
		expect(unqualified?.eligibleRoomDays).toEqual([]);
		expect(issueCodes(unqualified?.issues)).toContain("no-eligible-room");
	});

	it("reports confirmed demand without a configured class code", () => {
		const input = inputFor();
		input.config.classRules = [];
		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0]).toEqual(
			expect.objectContaining({
				classId: concerto.id,
				divisionId: concerto.divisionId,
				confirmedCount: 1,
			}),
		);
		expect(issueCodes(report.classes[0].issues)).toContain(
			"missing-class-code",
		);
	});

	it("includes Wednesday and excludes subsequent room-days for required concerto demand", () => {
		const input = inputFor([tuesday, wednesday, thursday]);
		const splitRule = { ...concertoRule, allowTueWedSplit: true };
		input.config.classRules = [splitRule];
		input.config.roomDays = input.schedule.dates.map((date) =>
			withVerification(roomDay(date), hall, concerto, splitRule),
		);
		input.confirmedCounts[concerto.id] = 26;
		const report = evaluateSchedulingCapacity(input);
		expect(report.wednesdayDeadlineDate).toBe(wednesday);
		expect(report.classes[0].eligibleRoomDays.map(({ date }) => date)).toEqual([
			tuesday,
			wednesday,
		]);
		expect(report.classes[0].wednesdayCapacityMinutes).toBe(880);
		expect(report.classes[0].estimatedSeconds).toBeGreaterThanOrEqual(689 * 60);
		expect(issueCodes(report.issues)).not.toContain(
			"wednesday-concerto-capacity-exceeded",
		);

		input.confirmedCounts[concerto.id] = 35;
		const shortage = evaluateSchedulingCapacity(input);
		expect(issueCodes(shortage.issues)).toContain(
			"wednesday-concerto-capacity-exceeded",
		);
	});

	it("counts both bounds of a custom class date range and excludes other room-days", () => {
		const input = inputFor([tuesday, wednesday, thursday, "2027-04-16"]);
		input.confirmedCounts[concerto.id] = 2;
		input.config.classRules = [
			{
				...concertoRule,
				earliestFinishDate: wednesday,
				latestFinishDate: thursday,
			},
		];

		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0].eligibleRoomDays.map(({ date }) => date)).toEqual([
			wednesday,
			thursday,
		]);
		expect(report.classes[0].eligibleCapacityMinutes).toBe(880);
		expect(report.divisions[0].eligibleCapacityMinutes).toBe(880);
	});

	it.each([
		thursday,
		null,
	])("lets a Concerto use Thursday with an explicit latest date of %s", (latestFinishDate) => {
		const input = inputFor([wednesday, thursday]);
		input.schedule.assignments = input.schedule.assignments.filter(
			({ date }) => date === thursday,
		);
		input.confirmedCounts[concerto.id] = 2;
		input.config.classRules = [{ ...concertoRule, latestFinishDate }];

		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0].eligibleRoomDays.map(({ date }) => date)).toEqual([
			thursday,
		]);
		expect(report.classes[0].wednesdayCapacityMinutes).toBeNull();
		expect(report.classes[0].issues).toEqual([]);
		expect(report.issues).toEqual([]);
	});

	it.each([
		{ earliestFinishDate: thursday, latestFinishDate: wednesday },
		{ earliestFinishDate: "2027-02-29", latestFinishDate: thursday },
	])("rejects invalid class date bounds %o in a configuration revision", (dates) => {
		const input = inputFor();
		input.config.classRules = [{ ...concertoRule, ...dates }];
		expect(
			safeParse(UpdateSchedulingCapacityConfigSchema, {
				expectedRevision: 1,
				config: input.config,
			}).success,
		).toBe(false);
	});

	it("keeps a younger concerto without a Wednesday deadline eligible on Thursday", () => {
		const input = inputFor([wednesday, thursday]);
		const youngerRule = { ...concertoRule, code: "PC.6-7" };
		input.config.classRules = [youngerRule];
		input.schedule.assignments = input.schedule.assignments.filter(
			({ date }) => date === thursday,
		);
		input.config.roomDays = [
			withVerification(roomDay(thursday), hall, concerto, youngerRule),
		];
		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0].wednesdayCapacityMinutes).toBeNull();
		expect(report.classes[0].eligibleRoomDays).toEqual([
			expect.objectContaining({ date: thursday, roomId: hall.id }),
		]);
	});

	it("identifies a shared Wednesday shortage when Tuesday can hold neither unsplit concerto", () => {
		const input = inputFor([tuesday, wednesday]);
		const otherConcerto = {
			...concerto,
			id: "piano-concerto-younger",
			displayName: "Piano Concerto 14–15",
		};
		const otherRule = {
			...concertoRule,
			classId: otherConcerto.id,
			code: "PC.14-15",
		};
		const secondRoom = {
			...studio,
			pianoConfigurations: hall.pianoConfigurations,
		};
		input.classes.push(otherConcerto);
		input.schedule.classes.push({
			...otherConcerto,
			classSubtypeId: "concerto",
		});
		input.schedule.rooms.push(secondRoom);
		input.schedule.adjudicators[0].qualifiedClassIds.push(otherConcerto.id);
		input.schedule.adjudicators.push({
			id: "second",
			name: "Robin Quinn",
			qualifiedClassIds: [otherConcerto.id],
		});
		input.schedule.assignments[1].classIds.push(otherConcerto.id);
		input.schedule.assignments.push({
			date: tuesday,
			roomId: secondRoom.id,
			adjudicatorId: "second",
			classIds: [otherConcerto.id],
		});
		input.confirmedCounts = { [concerto.id]: 14, [otherConcerto.id]: 14 };
		input.config.classRules.push(otherRule);
		input.config.roomDays = [
			withVerification(shortTuesday(), hall, concerto, concertoRule),
			withVerification(
				shortTuesday(secondRoom),
				secondRoom,
				otherConcerto,
				otherRule,
			),
			withVerification(
				input.config.roomDays[1],
				hall,
				otherConcerto,
				otherRule,
			),
		];

		const report = evaluateSchedulingCapacity(input);
		expect(report.classes).toHaveLength(2);
		for (const entry of report.classes) {
			expect(entry.estimatedSeconds).toBe(406 * 60);
			expect(entry.wednesdayCapacityMinutes).toBe(440);
			expect(issueCodes(entry.issues)).not.toContain(
				"insufficient-class-capacity",
			);
		}
		expect(issueCodes(report.issues)).toContain(
			"wednesday-concerto-capacity-exceeded",
		);
	});

	it.each([
		[180, 180, "11:30", "11:30", true],
		[120, 240, "10:30", "12:30", false],
	] as const)("checks three whole concerto groups against %i Tuesday and %i Wednesday minutes", (tuesdayMinutes, wednesdayMinutes, tuesdayBreakStart, wednesdayBreakStart, shortage) => {
		const input = inputFor([tuesday, wednesday]);
		const classes = ["PC.12-13", "PC.14-15", "PC.16-17"].map((code) => ({
			...concerto,
			id: code,
			displayName: `Piano Concerto ${code}`,
		}));
		const classIds = classes.map(({ id }) => id);
		const rules = classIds.map((code) => ({
			...concertoRule,
			classId: code,
			code,
			playingMinutes: 10,
			oralMinutes: 16.75,
		}));
		input.classes = classes;
		input.schedule.classes = classes.map((row) => ({
			...row,
			classSubtypeId: "concerto",
		}));
		input.schedule.adjudicators[0].qualifiedClassIds = classIds;
		for (const assignment of input.schedule.assignments) {
			assignment.classIds = classIds;
		}
		input.confirmedCounts = Object.fromEntries(classIds.map((id) => [id, 4]));
		input.config.classRules = rules;
		input.config.roomDays = input.schedule.dates.map((date) => {
			const breakStart =
				date === tuesday ? tuesdayBreakStart : wednesdayBreakStart;
			const endTime = breakStart.replace(":30", ":40");
			return rules.reduce<SchedulingCapacityRoomDay>(
				(day, rule, index) => withVerification(day, hall, classes[index], rule),
				{
					...roomDay(date),
					endTime,
					dayType: "half",
					lunch: null,
					breaks: [{ startTime: breakStart, endTime }],
				},
			);
		});

		const report = evaluateSchedulingCapacity(input);
		expect(report.roomDays.map(({ usableMinutes }) => usableMinutes)).toEqual([
			tuesdayMinutes,
			wednesdayMinutes,
		]);
		expect(
			report.classes.map(({ estimatedSeconds }) => estimatedSeconds),
		).toEqual([120 * 60, 120 * 60, 120 * 60]);
		for (const entry of report.classes) {
			expect(entry.issues).toEqual([]);
		}
		const festivalCodes = issueCodes(report.issues);
		const divisionCodes = issueCodes(report.divisions[0].issues);
		expect(festivalCodes.includes("shared-capacity-exceeded")).toBe(shortage);
		expect(divisionCodes.includes("shared-capacity-exceeded")).toBe(shortage);
		expect(festivalCodes.includes("wednesday-concerto-capacity-exceeded")).toBe(
			shortage,
		);
	});

	it("counts Tuesday and Wednesday together only with the same adjudicator", () => {
		const input = inputFor([tuesday, wednesday]);
		const splitRule = { ...concertoRule, allowTueWedSplit: true };
		input.schedule.adjudicators.push({
			id: "second",
			name: "Robin Quinn",
			qualifiedClassIds: [concerto.id],
		});
		input.schedule.assignments[1].adjudicatorId = "second";
		input.confirmedCounts[concerto.id] = 26;
		input.config.classRules = [splitRule];
		input.config.roomDays = input.schedule.dates.map((date) =>
			withVerification(roomDay(date), hall, concerto, splitRule),
		);

		const result = evaluateSchedulingCapacity(input).classes[0];
		expect(result.wednesdayCapacityMinutes).toBe(440);
		expect(issueCodes(result.issues)).toContain(
			"wednesday-concerto-capacity-exceeded",
		);
	});

	it.each([
		[{}, [tuesday, wednesday], true],
		[{ earliestFinishDate: wednesday }, [wednesday], false],
		[{ latestFinishDate: tuesday }, [tuesday], false],
	] as const)("checks a whole-section split with date bounds %o", (dateWindow, eligibleDates, fits) => {
		const input = inputFor([tuesday, wednesday]);
		const splitRule = {
			...concertoRule,
			oralMinutes: 3.5,
			allowTueWedSplit: true,
			...dateWindow,
		};
		input.confirmedCounts[concerto.id] = 4;
		input.config.classRules = [splitRule];
		input.config.roomDays = input.schedule.dates.map((date) =>
			withVerification(
				{
					...roomDay(date),
					endTime: "09:40",
					dayType: "half",
					lunch: null,
					breaks: [{ startTime: "09:30", endTime: "09:40" }],
				},
				hall,
				concerto,
				splitRule,
			),
		);

		// Two 40-minute sections fit on separate days, with one final form.
		const report = evaluateSchedulingCapacity(input);
		expect(report.classes[0].eligibleRoomDays.map(({ date }) => date)).toEqual(
			eligibleDates,
		);
		expect(
			issueCodes(report.classes[0].issues).includes(
				"insufficient-class-capacity",
			),
		).toBe(!fits);
		if (fits) {
			expect(report.classes[0].estimatedSeconds).toBe(87 * 60);
			expect(report.classes[0].issues).toEqual([]);
			expect(report.divisions[0].issues).toEqual([]);
			expect(report.issues).toEqual([]);
		}
	});

	it.each([
		["10:16", "10:26", 106, false],
		["10:22", "10:32", 112, false],
		["10:23", "10:33", 113, true],
	] as const)("checks the Tuesday section gap with %s as the end of usable time", (tuesdayBreakStart, tuesdayEnd, tuesdayMinutes, fits) => {
		const input = inputFor([tuesday, wednesday]);
		input.confirmedCounts[concerto.id] = 6;
		input.config.classRules = [{ ...concertoRule, allowTueWedSplit: true }];
		input.config.roomDays = input.config.roomDays.map((day) => ({
			...day,
			endTime: day.date === tuesday ? tuesdayEnd : "09:40",
			dayType: "half",
			lunch: null,
			breaks: [
				day.date === tuesday
					? { startTime: tuesdayBreakStart, endTime: tuesdayEnd }
					: { startTime: "09:30", endTime: "09:40" },
			],
		}));

		// Wednesday fits two entries and the final form. Tuesday needs two
		// 53-minute sections and the seven-minute gap between them.
		const report = evaluateSchedulingCapacity(input);
		expect(report.roomDays.map(({ usableMinutes }) => usableMinutes)).toEqual([
			tuesdayMinutes,
			60,
		]);
		const codes = issueCodes(report.classes[0].issues);
		expect(codes.includes("insufficient-class-capacity")).toBe(!fits);
		expect(codes.includes("wednesday-concerto-capacity-exceeded")).toBe(!fits);
		expect(
			issueCodes(report.issues).includes(
				"wednesday-concerto-capacity-exceeded",
			),
		).toBe(!fits);
	});

	it.each([
		[5, "10:26", 106, false],
		[6, "10:33", 113, true],
	] as const)("checks whether %i entries fit with a break on Tuesday", (count, tuesdayEnd, tuesdayMinutes, fits) => {
		const input = inputFor([tuesday, wednesday]);
		input.confirmedCounts[concerto.id] = count;
		input.config.classRules = [{ ...concertoRule, allowTueWedSplit: true }];
		input.config.roomDays = input.config.roomDays.map((day) => ({
			...day,
			endTime: day.date === tuesday ? tuesdayEnd : "09:40",
			dayType: "half",
			lunch: null,
			breaks: [
				day.date === tuesday
					? { startTime: "09:23", endTime: "09:33" }
					: { startTime: "09:30", endTime: "09:40" },
			],
		}));

		// Wednesday takes two entries. Three remaining entries need one
		// 79.5-minute section, which cannot fit in either 53-minute window.
		// Four can fit in two 53-minute sections when the second window
		// has another seven minutes for the Tuesday gap.
		const report = evaluateSchedulingCapacity(input);
		expect(report.roomDays.map(({ usableMinutes }) => usableMinutes)).toEqual([
			tuesdayMinutes,
			60,
		]);
		expect(
			issueCodes(report.classes[0].issues).includes(
				"insufficient-class-capacity",
			),
		).toBe(!fits);
	});

	it("reports a split concerto shortage when neither day's intervals fit a third entry", () => {
		const input = inputFor([tuesday, wednesday]);
		const splitRule = { ...concertoRule, allowTueWedSplit: true };
		input.confirmedCounts[concerto.id] = 5;
		input.config.classRules = [splitRule];
		input.config.roomDays = input.schedule.dates.map((date) =>
			withVerification(
				{
					...roomDay(date),
					endTime: "09:50",
					dayType: "half",
					lunch: null,
					breaks: [{ startTime: "09:40", endTime: "09:50" }],
				},
				hall,
				concerto,
				splitRule,
			),
		);

		// Five entries and one form need 139.5 minutes, but each 70-minute interval fits only two entries.
		const report = evaluateSchedulingCapacity(input);
		expect(report.roomDays.map(({ usableMinutes }) => usableMinutes)).toEqual([
			70, 70,
		]);
		expect(issueCodes(report.classes[0].issues)).toContain(
			"wednesday-concerto-capacity-exceeded",
		);
	});

	it("reports known per-class shortages even when total festival minutes are sufficient", () => {
		const input = inputFor();
		input.confirmedCounts[concerto.id] = 26;
		addStudioClass(input, 0);
		const report = evaluateSchedulingCapacity(input);
		const concertoDemand = report.classes.find(
			(row) => row.classId === concerto.id,
		);
		expect(
			report.roomDays.reduce((total, room) => total + room.usableMinutes, 0),
		).toBe(880);
		expect(concertoDemand?.eligibleCapacityMinutes).toBe(440);
		expect(issueCodes(concertoDemand?.issues)).toContain(
			"insufficient-class-capacity",
		);
	});

	it.each([
		false,
		true,
	])("detects shared interval fragmentation (multiple divisions: %s)", (multipleDivisions) => {
		const input = inputFor();
		const classes = [
			{ ...solo, id: "solo-one" },
			{ ...solo, id: "solo-two" },
			{
				...solo,
				id: "solo-three",
				divisionId: multipleDivisions ? "strings" : "piano",
			},
		];
		const rules = classes.map((catalogClass, index) => ({
			...soloRule,
			classId: catalogClass.id,
			code: ["PS.6-7", "PS.8-9", "PS.10-11"][index],
			playingMinutes: 10,
			oralMinutes: 5,
		}));
		input.classes = classes;
		input.schedule.classes = classes.map((row) => ({
			...row,
			classSubtypeId: "solo",
		}));
		input.schedule.adjudicators[0].qualifiedClassIds = classes.map(
			({ id }) => id,
		);
		input.schedule.assignments[0].classIds = classes.map(({ id }) => id);
		input.confirmedCounts = Object.fromEntries(
			classes.map(({ id }) => [id, 2]),
		);
		input.config.classRules = rules;
		input.config.roomDays = [
			classes.reduce<SchedulingCapacityRoomDay>(
				(day, catalogClass, index) =>
					withVerification(day, hall, catalogClass, rules[index]),
				{
					...roomDay(wednesday),
					endTime: "10:40",
					dayType: "half" as const,
					lunch: null,
					breaks: [{ startTime: "09:30", endTime: "09:40" }],
				},
			),
		];

		// Each section needs 33 minutes of entries plus 7 minutes of form time.
		const fragmented = evaluateSchedulingCapacity(input);
		expect(
			fragmented.classes.map(({ estimatedSeconds }) => estimatedSeconds),
		).toEqual([40 * 60, 40 * 60, 40 * 60]);
		expect(fragmented.roomDays[0].usableMinutes).toBe(120);
		expect(fragmented.classes.every(({ issues }) => issues.length === 0)).toBe(
			true,
		);
		expect(issueCodes(fragmented.issues)).toContain(
			"shared-contiguous-capacity-exceeded",
		);
		expect(
			issueCodes(fragmented.divisions[0].issues).includes(
				"shared-contiguous-capacity-exceeded",
			),
		).toBe(!multipleDivisions);

		// One interval can hold two full 40-minute sections.
		input.config.roomDays[0].endTime = "11:00";
		const feasible = evaluateSchedulingCapacity(input);
		expect(feasible.issues).toEqual([]);
		expect(feasible.divisions.every(({ issues }) => issues.length === 0)).toBe(
			true,
		);
		expect(feasible.classes.every(({ issues }) => issues.length === 0)).toBe(
			true,
		);
	});

	it.each([
		"piano",
		"strings",
	])("does not count a shared room twice for piano and %s classes", (divisionId) => {
		const other = { ...solo, divisionId };
		const input = inputFor();
		input.classes.push(other);
		input.schedule.classes.push({ ...other, classSubtypeId: "solo" });
		input.confirmedCounts[concerto.id] = 10;
		input.confirmedCounts[solo.id] = 10;
		input.config.classRules.push(soloRule);
		input.schedule.assignments[0].classIds.push(solo.id);
		input.schedule.adjudicators[0].qualifiedClassIds.push(solo.id);
		input.config.roomDays[0] = withVerification(
			input.config.roomDays[0],
			hall,
			other,
			soloRule,
		);
		addStudioClass(input, 2);

		const report = evaluateSchedulingCapacity(input);
		expect(report.classes).toHaveLength(3);
		for (const entry of report.classes) {
			expect(entry.eligibleCapacityMinutes).toBe(440);
			expect(issueCodes(entry.issues)).not.toContain(
				"insufficient-class-capacity",
			);
			expect(entry.eligibleRoomDays).toHaveLength(1);
		}
		expect(
			report.divisions.reduce(
				(seconds, row) => seconds + row.estimatedSeconds,
				0,
			),
		).toBeLessThan(880 * 60);
		expect(issueCodes(report.issues)).toContain("shared-capacity-exceeded");
		expect(
			report.divisions.find((row) => row.divisionId === "piano")
				?.eligibleCapacityMinutes,
		).toBe(440);
	});
});
