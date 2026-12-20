import type {
	DailyRoomAssignmentsResponse,
	SchedulingCapacityCatalogClass,
	SchedulingCapacityConfig,
	SchedulingCapacityHours,
	SchedulingCapacityResponse,
} from "@festival/common";

type ClassRule = SchedulingCapacityConfig["classRules"][number];
type RoomDay = SchedulingCapacityConfig["roomDays"][number];
export type Editor =
	| {
			mode: "dates";
			base: SchedulingCapacityResponse;
			settings: Pick<
				SchedulingCapacityConfig,
				| "festivalDates"
				| "wednesdayDeadline"
				| "accompanistGapMinutes"
				| "transitionFormGapMinutes"
			>;
	  }
	| {
			mode: "defaults";
			base: SchedulingCapacityResponse;
			hours: SchedulingCapacityHours;
	  }
	| {
			mode: "class";
			base: SchedulingCapacityResponse;
			catalogClass: SchedulingCapacityCatalogClass;
			rule: ClassRule;
	  }
	| {
			mode: "room";
			base: SchedulingCapacityResponse;
			assignedClassIds: string[];
			assignedAdjudicatorId?: string;
			room: DailyRoomAssignmentsResponse["rooms"][number];
			roomDay: RoomDay;
	  };

export const saveLabels: Record<Editor["mode"], string> = {
	dates: "Save scheduling dates",
	defaults: "Save default hours",
	class: "Save class requirements",
	room: "Save hours and equipment",
};

export const saveNotices: Record<Editor["mode"], string> = {
	dates: "Festival scheduling dates saved.",
	defaults: "Festival default hours saved.",
	class: "Class requirements saved.",
	room: "Room hours and equipment review saved.",
};

export function emptyHours(): SchedulingCapacityHours {
	return {
		startTime: "",
		endTime: "",
		dayType: "full",
		lunch: null,
		breaks: [],
		reservationWindows: {
			lunch: { startTime: "11:45", endTime: "12:30" },
			breaks: [
				{ startTime: "", endTime: "" },
				{ startTime: "", endTime: "" },
			],
		},
	};
}

export function defaultsDraft(editor: Editor | undefined) {
	return editor?.mode === "defaults" ? editor : undefined;
}

export function datesDraft(editor: Editor | undefined) {
	return editor?.mode === "dates" ? editor : undefined;
}

export function classDraft(editor: Editor | undefined) {
	return editor?.mode === "class" ? editor : undefined;
}

export function roomDraft(editor: Editor | undefined) {
	return editor?.mode === "room" ? editor : undefined;
}

export function roomDayClassIds(
	roomDay: RoomDay | undefined,
	assignedClassIds: readonly string[],
): readonly string[] {
	return roomDay?.adjudicatorWindows === undefined
		? assignedClassIds
		: [
				...new Set(
					roomDay.adjudicatorWindows.flatMap((window) => window.classIds),
				),
			];
}

export function useEffectiveDefaultHours(
	roomDay: RoomDay,
	defaultHours: SchedulingCapacityHours | undefined,
): RoomDay {
	return roomDay.useDefaultHours && defaultHours
		? {
				...roomDay,
				...defaultHours,
				reservationWindows: defaultHours.reservationWindows,
			}
		: roomDay;
}

export function updatedConfig(draft: Editor): SchedulingCapacityConfig {
	const config = draft.base.config;
	if (draft.mode === "dates") {
		return { ...config, ...draft.settings };
	}
	if (draft.mode === "defaults") {
		return { ...config, defaultHours: draft.hours };
	}
	if (draft.mode === "class") {
		return {
			...config,
			classRules: [
				...config.classRules.filter(
					(item) => item.classId !== draft.rule.classId,
				),
				{ ...draft.rule, code: draft.rule.code.trim().toUpperCase() },
			],
		};
	}
	const { date, roomId } = draft.roomDay;
	return {
		...config,
		roomDays: [
			...config.roomDays.filter(
				(item) => item.date !== date || item.roomId !== roomId,
			),
			useEffectiveDefaultHours(draft.roomDay, config.defaultHours),
		],
	};
}
