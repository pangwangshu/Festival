import type {
	DailyRoomAssignmentsResponse,
	SchedulingCapacityCatalogClass,
	SchedulingCapacityConfig,
	SchedulingCapacityHours,
	SchedulingCapacityResponse,
} from "@festival/common";
import {
	createEffect,
	createMemo,
	createResource,
	createSignal,
	For,
	Match,
	Show,
	Switch,
} from "solid-js";
import { Button } from "../components/Button.js";
import { ApiError } from "../lib/api/client.js";
import type { dailyRoomAssignmentsApi } from "../lib/api/daily-room-assignments.js";
import { SchedulingCapacityClassEditor } from "./SchedulingCapacityClassEditor.js";
import { SchedulingCapacityReport } from "./SchedulingCapacityReport.js";
import {
	SchedulingCapacityHoursEditor,
	SchedulingCapacityRoomDayEditor,
} from "./SchedulingCapacityRoomDayEditor.js";

type ClassRule = SchedulingCapacityConfig["classRules"][number];
type RoomDay = SchedulingCapacityConfig["roomDays"][number];
type Editor =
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
			room: DailyRoomAssignmentsResponse["rooms"][number];
			roomDay: RoomDay;
	  };

export function FestivalSchedulingCapacityPanel(props: {
	api: () => Promise<ReturnType<typeof dailyRoomAssignmentsApi>>;
	refresh: number;
	roomDayRequest?: { date: string; roomId: string; button: HTMLButtonElement };
	onSave?: (saved: SchedulingCapacityResponse) => void;
}) {
	const [capacity, { mutate, refetch }] = createResource(
		() => props.refresh,
		async () => (await props.api()).getCapacity(),
	);
	const data = () => (capacity.error ? undefined : capacity.latest);
	const [chosenClass, setChosenClass] = createSignal("");
	const [editor, setEditor] = createSignal<Editor>();
	const [saving, setSaving] = createSignal(false);
	const [conflict, setConflict] = createSignal(false);
	const [error, setError] = createSignal("");
	const [notice, setNotice] = createSignal("");
	let dialog!: HTMLDialogElement;
	let opener: HTMLButtonElement | undefined;

	const classChoices = createMemo(() => {
		const snapshot = data();
		if (!snapshot) return [];
		const codes = new Map(
			snapshot.config.classRules.map((rule) => [rule.classId, rule.code]),
		);
		return snapshot.classes
			.filter(
				(item) =>
					item.isActive ||
					snapshot.confirmedCounts[item.id] ||
					codes.has(item.id),
			)
			.map((item) => ({ ...item, code: codes.get(item.id) }))
			.sort(
				(a, b) =>
					(a.divisionName ?? "").localeCompare(b.divisionName ?? "") ||
					a.displayName.localeCompare(b.displayName),
			);
	});
	const title = () => {
		const draft = editor();
		if (draft?.mode === "defaults") return "Festival default daily hours";
		if (draft?.mode === "class") return draft.catalogClass.displayName;
		if (draft?.mode === "room")
			return `${draft.room.name} · ${draft.roomDay.date}`;
		return "Edit scheduling capacity";
	};

	function beginEdit(next: Editor, button: HTMLButtonElement) {
		opener = button;
		setConflict(false);
		setError("");
		setNotice("");
		setEditor(next);
		dialog.showModal();
	}

	function openDefaults(button: HTMLButtonElement) {
		const snapshot = data();
		if (!snapshot || capacity.loading) return;
		beginEdit(
			{
				mode: "defaults",
				base: snapshot,
				hours: snapshot.config.defaultHours ?? emptyHours(),
			},
			button,
		);
	}

	function openClass(button: HTMLButtonElement) {
		const snapshot = data();
		const catalogClass = snapshot?.classes.find(
			(item) => item.id === chosenClass(),
		);
		if (!snapshot || !catalogClass || capacity.loading) return;
		const rule = snapshot.config.classRules.find(
			(item) => item.classId === catalogClass.id,
		);
		beginEdit(
			{
				mode: "class",
				base: snapshot,
				catalogClass,
				rule: rule ?? {
					classId: catalogClass.id,
					code: "",
					playingMinutes: 0,
					oralMinutes: 0,
					requiredPianoType: null,
					minimumPianoCount: 0,
					otherEquipment: "",
					allowTueWedSplit: false,
				},
			},
			button,
		);
	}

	function openRoomDay(
		date: string,
		roomId: string,
		button: HTMLButtonElement,
	) {
		const snapshot = data();
		const room = snapshot?.schedule.rooms.find((item) => item.id === roomId);
		const assignment = snapshot?.schedule.assignments.find(
			(item) => item.date === date && item.roomId === roomId,
		);
		if (!snapshot || !room || capacity.loading) return;
		const roomDay = snapshot.config.roomDays.find(
			(item) => item.date === date && item.roomId === roomId,
		);
		beginEdit(
			{
				mode: "room",
				base: snapshot,
				assignedClassIds: assignment?.classIds ?? [],
				room,
				roomDay: useEffectiveDefaultHours(
					roomDay ?? {
						date,
						roomId,
						...emptyHours(),
						useDefaultHours: Boolean(snapshot.config.defaultHours),
						blockedIntervals: [],
						verifications: [],
					},
					snapshot.config.defaultHours,
				),
			},
			button,
		);
	}

	let openedRoomDayRequest: typeof props.roomDayRequest;
	createEffect(() => {
		const request = props.roomDayRequest;
		if (
			!request ||
			request === openedRoomDayRequest ||
			!data() ||
			capacity.loading
		)
			return;
		openedRoomDayRequest = request;
		if (request.button.isConnected && !dialog.open) {
			openRoomDay(request.date, request.roomId, request.button);
		}
	});

	function closeEditor() {
		if (dialog.open) return;
		const target = opener;
		opener = undefined;
		setEditor(undefined);
		if (target) {
			requestAnimationFrame(() => {
				if (dialog.open) return;
				const button = target.isConnected
					? target
					: document.getElementById(target.id);
				button?.focus();
			});
		}
	}

	function dismissEditor() {
		dialog.close();
		closeEditor();
	}

	async function saveEditor() {
		const draft = editor();
		if (!draft || saving() || conflict()) return;
		const snapshot = data();
		if (snapshot && snapshot.revision !== draft.base.revision) {
			setConflict(true);
			setError(
				"Capacity settings changed. Reopen this editor to use the latest settings.",
			);
			return;
		}
		setSaving(true);
		setError("");
		try {
			const client = await props.api();
			const saved = await client.saveCapacity(
				updatedConfig(draft),
				draft.base.revision,
			);
			mutate(saved);
			props.onSave?.(saved);
			setNotice(
				draft.mode === "class"
					? "Class requirements saved."
					: draft.mode === "defaults"
						? "Festival default hours saved."
						: "Room hours and equipment review saved.",
			);
			dismissEditor();
		} catch (err) {
			if (err instanceof ApiError && err.status === 409) {
				setConflict(true);
				setError(
					"Capacity settings changed. Reopen this editor to use the latest settings.",
				);
				void refetch();
			} else {
				setError(
					err instanceof Error
						? err.message
						: "Could not save capacity settings.",
				);
			}
		} finally {
			setSaving(false);
		}
	}

	return (
		<section
			class="panel flow-panel scheduling-capacity"
			aria-busy={capacity.loading}
		>
			<h2>Scheduling capacity</h2>
			<Show when={capacity.loading}>
				<p role="status">
					{data()
						? "Refreshing scheduling capacity."
						: "Loading scheduling capacity."}
				</p>
			</Show>
			<Show when={capacity.error}>
				<p role="alert">Could not load scheduling capacity.</p>
				<Button
					type="button"
					variant="secondary"
					onClick={() => void refetch()}
				>
					Retry
				</Button>
			</Show>
			<Show when={data()}>
				{(snapshot) => (
					<>
						<p role="status">{notice()}</p>
						<p>
							Festival default daily hours:{" "}
							{snapshot().config.defaultHours
								? `${snapshot().config.defaultHours?.startTime}–${snapshot().config.defaultHours?.endTime}`
								: "Not configured"}
							. Room-day overrides remain unchanged when defaults change.
						</p>
						<Button
							type="button"
							variant="secondary"
							disabled={capacity.loading}
							onClick={(event) => openDefaults(event.currentTarget)}
						>
							Edit festival default hours
						</Button>
						<Show when={classChoices().length > 0}>
							<div class="classes-filter-bar">
								<label class="field">
									<span>Class</span>
									<select
										value={chosenClass()}
										onChange={(event) =>
											setChosenClass(event.currentTarget.value)
										}
									>
										<option value="">Select a class</option>
										<For each={classChoices()}>
											{(item) => (
												<option value={item.id}>
													{[item.divisionName, item.displayName, item.code]
														.filter(Boolean)
														.join(" · ")}
												</option>
											)}
										</For>
									</select>
								</label>
								<Button
									type="button"
									variant="secondary"
									disabled={!chosenClass() || capacity.loading}
									onClick={(event) => openClass(event.currentTarget)}
								>
									Edit class requirements
								</Button>
							</div>
						</Show>
						<SchedulingCapacityReport
							data={snapshot()}
							editDisabled={capacity.loading}
							onEditRoomDay={openRoomDay}
						/>
					</>
				)}
			</Show>
			<dialog
				ref={dialog}
				class="panel room-assignment-dialog scheduling-capacity-editor"
				aria-labelledby="scheduling-capacity-editor-title"
				onClose={closeEditor}
				onCancel={(event) => {
					if (saving()) event.preventDefault();
				}}
			>
				<h3 id="scheduling-capacity-editor-title">{title()}</h3>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						void saveEditor();
					}}
				>
					<fieldset disabled={saving()}>
						<Switch>
							<Match when={defaultsDraft(editor())}>
								{(draft) => (
									<SchedulingCapacityHoursEditor
										hours={draft().hours}
										onChange={(hours) => setEditor({ ...draft(), hours })}
									/>
								)}
							</Match>
							<Match when={classDraft(editor())}>
								{(draft) => (
									<SchedulingCapacityClassEditor
										rule={draft().rule}
										onChange={(rule) => setEditor({ ...draft(), rule })}
									/>
								)}
							</Match>
							<Match when={roomDraft(editor())}>
								{(draft) => (
									<SchedulingCapacityRoomDayEditor
										room={draft().room}
										roomDay={draft().roomDay}
										classes={draft().base.classes}
										classRules={draft().base.config.classRules}
										defaultHours={draft().base.config.defaultHours}
										assignedClassIds={draft().assignedClassIds}
										onChange={(roomDay) => setEditor({ ...draft(), roomDay })}
									/>
								)}
							</Match>
						</Switch>
						<Show when={error()}>
							<p role="alert">{error()}</p>
						</Show>
						<div class="actions">
							<Button type="button" variant="secondary" onClick={dismissEditor}>
								{conflict() ? "Close" : "Cancel"}
							</Button>
							<Button type="submit" disabled={conflict()}>
								{editor()?.mode === "defaults"
									? "Save default hours"
									: editor()?.mode === "class"
										? "Save class requirements"
										: "Save hours and equipment"}
							</Button>
						</div>
					</fieldset>
				</form>
			</dialog>
		</section>
	);
}

function emptyHours(): SchedulingCapacityHours {
	return {
		startTime: "",
		endTime: "",
		dayType: "full",
		lunch: { startTime: "", endTime: "" },
		breaks: [
			{ startTime: "", endTime: "" },
			{ startTime: "", endTime: "" },
		],
	};
}

function defaultsDraft(editor: Editor | undefined) {
	return editor?.mode === "defaults" ? editor : undefined;
}

function classDraft(editor: Editor | undefined) {
	return editor?.mode === "class" ? editor : undefined;
}

function roomDraft(editor: Editor | undefined) {
	return editor?.mode === "room" ? editor : undefined;
}

function useEffectiveDefaultHours(
	roomDay: RoomDay,
	defaultHours: SchedulingCapacityHours | undefined,
): RoomDay {
	return roomDay.useDefaultHours && defaultHours
		? { ...roomDay, ...defaultHours }
		: roomDay;
}

function updatedConfig(draft: Editor): SchedulingCapacityConfig {
	const config = draft.base.config;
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
