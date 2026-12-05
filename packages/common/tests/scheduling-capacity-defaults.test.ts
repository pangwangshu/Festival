import { expect, it } from "bun:test";
import {
	effectiveRoomDay,
	type SchedulingCapacityConfig,
} from "../src/scheduling-capacity.js";

it("inherits current defaults without losing room-specific settings or legacy overrides", () => {
	const hours = {
		startTime: "08:00",
		endTime: "12:00",
		dayType: "half" as const,
		lunch: null,
		breaks: [{ startTime: "10:00", endTime: "10:10" }],
	};
	const saved = {
		date: "2027-04-01",
		roomId: "room",
		...hours,
		startTime: "09:00",
		blockedIntervals: [{ startTime: "11:00", endTime: "11:30" }],
		verifications: [{ classId: "class", fingerprint: "verified" }],
	};
	const legacy: SchedulingCapacityConfig = {
		classRules: [],
		roomDays: [saved],
	};
	expect(effectiveRoomDay(legacy, "2027-04-02", "room")).toBeUndefined();
	const config = { ...legacy, defaultHours: hours };
	expect(effectiveRoomDay(config, saved.date, saved.roomId)).toEqual(saved);
	const inherited = {
		...config,
		roomDays: [{ ...saved, useDefaultHours: true }],
	};
	expect(effectiveRoomDay(inherited, saved.date, saved.roomId)).toEqual({
		...saved,
		...hours,
	});
	expect(effectiveRoomDay(inherited, "2027-04-02", "room")).toEqual({
		date: "2027-04-02",
		roomId: "room",
		...hours,
		blockedIntervals: [],
		verifications: [],
	});
	expect(
		effectiveRoomDay(
			{ ...inherited, defaultHours: { ...hours, startTime: "07:00" } },
			saved.date,
			saved.roomId,
		)?.startTime,
	).toBe("07:00");
});
