import { describe, expect, it } from "bun:test";
import type {
	SchedulingCapacityConfig,
	SchedulingCapacityHours,
} from "@festival/common";
import { createComponent, createSignal } from "solid-js";
import { emptyHours } from "../src/pages/scheduling-capacity-editor-state.js";
import {
	allEls,
	type DNode,
	dom,
	mountInBoundary,
	textOf,
} from "./helpers/solidUniversalHarness.js";

const DatesEditor = await dom(
	"pages/SchedulingCapacityDatesEditor.tsx",
	"SchedulingCapacityDatesEditor",
);
const ClassEditor = await dom(
	"pages/SchedulingCapacityClassEditor.tsx",
	"SchedulingCapacityClassEditor",
);
const HoursEditor = await dom(
	"pages/SchedulingCapacityHoursEditor.tsx",
	"SchedulingCapacityHoursEditor",
);
const WindowsEditor = await dom(
	"pages/SchedulingCapacityAdjudicatorWindowsEditor.tsx",
	"SchedulingCapacityAdjudicatorWindowsEditor",
);

function control(root: DNode, label: string): DNode {
	const field = allEls(root).find(
		(item) => item.tag === "label" && textOf(item).startsWith(label),
	);
	const input =
		field &&
		allEls(field).find((item) => item.tag === "input" || item.tag === "select");
	if (!input) throw new Error(`Missing control ${label}`);
	return input;
}

function change(
	node: DNode,
	values: Record<string, unknown>,
	event = "onChange",
) {
	(node.props[event] as (event: { currentTarget: typeof values }) => void)({
		currentTarget: values,
	});
}

type DateSettings = Pick<
	SchedulingCapacityConfig,
	| "festivalDates"
	| "wednesdayDeadline"
	| "accompanistGapMinutes"
	| "transitionFormGapMinutes"
>;
type Rule = SchedulingCapacityConfig["classRules"][number];
type RoomDay = SchedulingCapacityConfig["roomDays"][number];

describe("generation configuration controls", () => {
	it("edits the gaps independently and preserves values when dates change", () => {
		const [settings, setSettings] = createSignal<DateSettings>({});
		const view = mountInBoundary(() =>
			createComponent(DatesEditor, {
				get settings() {
					return settings();
				},
				scheduleDates: ["2027-04-13", "2027-04-14"],
				onChange: setSettings,
			}),
		);
		try {
			expect(control(view.root, "Accompanist gap").props.value).toBe(7);
			change(
				control(view.root, "Accompanist gap"),
				{ valueAsNumber: 8 },
				"onInput",
			);
			change(
				control(view.root, "Transition and staff form gap"),
				{ valueAsNumber: 9 },
				"onInput",
			);
			change(
				control(view.root, "Scheduling start date"),
				{ value: "2027-04-14" },
				"onInput",
			);
			expect(settings()).toMatchObject({
				accompanistGapMinutes: 8,
				transitionFormGapMinutes: 9,
				festivalDates: { startDate: "2027-04-14", endDate: "2027-04-14" },
			});
			expect(view.boundaryErrors).toEqual([]);
		} finally {
			view.dispose();
		}
	});

	it("shows Concerto estimated duration and allows a per-code split and group override", () => {
		const [rule, setRule] = createSignal<Rule>({
			classId: "concerto",
			code: "PC.16-17",
			playingMinutes: 15,
			oralMinutes: 10,
			requiredPianoType: null,
			minimumPianoCount: 0,
			otherEquipment: "",
			allowTueWedSplit: false,
		});
		const view = mountInBoundary(() =>
			createComponent(ClassEditor, {
				get rule() {
					return rule();
				},
				confirmedCount: 26,
				wednesdayDeadlineDate: "2027-04-14",
				onChange: setRule,
			}),
		);
		try {
			expect(textOf(view.root)).toContain("689 min");
			expect(textOf(view.root)).toContain("all sections together");
			change(control(view.root, "Allow this Concerto class"), {
				checked: true,
			});
			change(control(view.root, "Placement group size"), { value: "limit" });
			change(
				control(view.root, "Maximum sections per placement group"),
				{ valueAsNumber: 3 },
				"onInput",
			);
			expect(rule()).toMatchObject({
				allowTueWedSplit: true,
				maxSectionsPerPlacementGroup: 3,
			});
			expect(view.boundaryErrors).toEqual([]);
		} finally {
			view.dispose();
		}
	});

	it("sets the default flexible lunch and supports a half-day break window", () => {
		const [hours, setHours] = createSignal<SchedulingCapacityHours>(
			emptyHours(),
		);
		const view = mountInBoundary(() =>
			createComponent(HoursEditor, {
				get hours() {
					return hours();
				},
				onChange: setHours,
			}),
		);
		try {
			expect(hours().reservationWindows?.lunch).toEqual({
				startTime: "11:45",
				endTime: "12:30",
			});
			change(control(view.root, "Day type"), { value: "half" });
			change(
				control(view.root, "Earliest start"),
				{ value: "10:00" },
				"onInput",
			);
			change(control(view.root, "Latest start"), { value: "10:20" }, "onInput");
			expect(hours().reservationWindows).toEqual({
				lunch: null,
				breaks: [{ startTime: "10:00", endTime: "10:20" }],
			});
			expect(view.boundaryErrors).toEqual([]);
		} finally {
			view.dispose();
		}
	});

	it("supports explicit timed windows with only qualified active class choices", () => {
		const [roomDay, setRoomDay] = createSignal<RoomDay>({
			...emptyHours(),
			startTime: "09:00",
			endTime: "13:00",
			date: "2027-04-13",
			roomId: "hall",
			verifications: [],
			blockedIntervals: [],
		});
		const view = mountInBoundary(() =>
			createComponent(WindowsEditor, {
				get roomDay() {
					return roomDay();
				},
				adjudicators: [
					{
						id: "judge",
						name: "Judge",
						qualifiedClassIds: ["solo", "retired"],
					},
				],
				classes: [
					{
						id: "solo",
						displayName: "Solo",
						divisionId: "piano",
						isActive: true,
					},
					{
						id: "concerto",
						displayName: "Concerto",
						divisionId: "piano",
						isActive: true,
					},
					{
						id: "retired",
						displayName: "Retired",
						divisionId: "piano",
						isActive: false,
					},
				],
				assignedAdjudicatorId: "judge",
				assignedClassIds: ["solo"],
				onChange: (adjudicatorWindows: RoomDay["adjudicatorWindows"]) =>
					setRoomDay((current) => ({ ...current, adjudicatorWindows })),
			}),
		);
		try {
			const toggle = () => control(view.root, "Override daily assignment");
			change(toggle(), { checked: true });
			expect(roomDay().adjudicatorWindows).toEqual([
				{
					adjudicatorId: "judge",
					startTime: "09:00",
					endTime: "13:00",
					classIds: ["solo"],
				},
			]);
			expect(control(view.root, "Solo").props.checked).toBe(true);
			expect(textOf(view.root)).not.toContain("Concerto");
			expect(textOf(view.root)).not.toContain("Retired");
			change(control(view.root, "Solo"), { checked: false });
			expect(roomDay().adjudicatorWindows?.[0].classIds).toEqual([]);
			change(toggle(), { checked: false });
			expect(roomDay().adjudicatorWindows).toBeUndefined();
			expect(view.boundaryErrors).toEqual([]);
		} finally {
			view.dispose();
		}
	});
});
