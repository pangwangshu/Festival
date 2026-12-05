import { describe, expect, it } from "bun:test";
import type { DailyRoomAssignmentsResponse } from "../src/daily-room-assignments.js";
import {
	evaluateSchedulingCapacity,
	type SchedulingCapacityCatalogClass,
	type SchedulingCapacityClassRule,
	type SchedulingCapacityInput,
	type SchedulingCapacityRoomDay,
	schedulingEquipmentFingerprint,
} from "../src/scheduling-capacity.js";
import { checkContiguousCapacity } from "../src/scheduling-capacity-shared.js";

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

	it("accepts a concerto group split into whole sections across Tuesday and Wednesday", () => {
		const input = inputFor([tuesday, wednesday]);
		const splitRule = {
			...concertoRule,
			oralMinutes: 3.5,
			allowTueWedSplit: true,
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
		expect(report.classes[0].estimatedSeconds).toBe(87 * 60);
		expect(report.classes[0].issues).toEqual([]);
		expect(report.divisions[0].issues).toEqual([]);
		expect(report.issues).toEqual([]);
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
