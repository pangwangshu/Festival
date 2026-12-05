import type {
	DailyRoomAssignmentDto,
	DailyRoomAssignmentsResponse,
	SchedulingAdjudicatorDto,
} from "@festival/common";
import { createMemo, createResource, createSignal, For, Show } from "solid-js";
import type { FestivalAppController } from "../app/useFestivalAppController.js";
import { AccessDeniedPanel } from "../components/AccessDeniedPanel.js";
import { Button } from "../components/Button.js";
import { ApiError } from "../lib/api/client.js";
import { dailyRoomAssignmentsApi } from "../lib/api/daily-room-assignments.js";
import { buildFestivalAdminPath } from "../lib/routes.js";
import { FestivalRoomAssignmentGrid } from "./FestivalRoomAssignmentGrid.js";
import { FestivalSchedulingCapacityPanel } from "./FestivalSchedulingCapacityPanel.js";
import { RoomAssignmentHoursFieldset } from "./RoomAssignmentHoursFieldset.js";
import { RoomAssignmentSummaryCards } from "./RoomAssignmentSummaryCards.js";

type Room = DailyRoomAssignmentsResponse["rooms"][number];
type Editor =
	| {
			mode: "assignment";
			date: string;
			room: Room;
			assignment?: DailyRoomAssignmentDto;
	  }
	| { mode: "adjudicator"; adjudicator?: SchedulingAdjudicatorDto };

export function FestivalRoomAssignmentsPage(props: {
	app: FestivalAppController;
	slug: string;
	festivalSlug: string;
}) {
	const user = () =>
		props.app.isAdminMember() ? props.app.firebaseUser() : undefined;
	const api = async (admin: NonNullable<ReturnType<typeof user>>) =>
		dailyRoomAssignmentsApi(
			await admin.getIdToken(),
			props.slug,
			props.festivalSlug,
		);
	const [capacityRefresh, setCapacityRefresh] = createSignal(0);
	const [roomSetup, { mutate, refetch }] = createResource(user, async (admin) =>
		(await api(admin)).list(),
	);
	const [
		capacitySummary,
		{ mutate: mutateCapacitySummary, refetch: refetchCapacitySummary },
	] = createResource(
		() => {
			const admin = user();
			return admin ? { admin, version: capacityRefresh() } : undefined;
		},
		async ({ admin }) => (await api(admin)).getCapacity(),
	);
	const setup = () => (roomSetup.error ? undefined : roomSetup.latest);
	const adjudicators = createMemo(
		() => new Map(setup()?.adjudicators.map((judge) => [judge.id, judge])),
	);
	const classes = createMemo(
		() => new Map(setup()?.classes.map((item) => [item.id, item.displayName])),
	);
	const dashboardPath = () =>
		buildFestivalAdminPath(props.slug, props.festivalSlug);

	const [editor, setEditor] = createSignal<Editor>();
	const [roomDayRequest, setRoomDayRequest] = createSignal<{
		date: string;
		roomId: string;
		button: HTMLButtonElement;
	}>();
	const [adjudicatorId, setAdjudicatorId] = createSignal("");
	const [name, setName] = createSignal("");
	const [classIds, setClassIds] = createSignal<string[]>([]);
	const [saving, setSaving] = createSignal(false);
	const [error, setError] = createSignal("");
	const [notice, setNotice] = createSignal("");
	let dialog!: HTMLDialogElement;
	let opener: HTMLButtonElement | undefined;

	const title = () => {
		const draft = editor();
		if (draft?.mode === "assignment") {
			return `Room assignments for ${draft.room.name} on ${draft.date}`;
		}
		return draft?.adjudicator ? "Edit adjudicator" : "Add adjudicator";
	};
	const assignmentDraft = () => {
		const draft = editor();
		return draft?.mode === "assignment" ? draft : undefined;
	};
	const capacityData = () =>
		capacitySummary.error ? undefined : capacitySummary.latest;

	function openEditor(draft: Editor, button: HTMLButtonElement) {
		opener = button;
		setError("");
		setNotice("");
		setEditor(draft);
		setAdjudicatorId(
			draft.mode === "assignment"
				? (draft.assignment?.adjudicatorId ?? "")
				: "",
		);
		setName(
			draft.mode === "adjudicator" ? (draft.adjudicator?.name ?? "") : "",
		);
		const selected =
			draft.mode === "assignment"
				? draft.assignment?.classIds
				: draft.adjudicator?.qualifiedClassIds;
		setClassIds(selected?.filter((classId) => classes().has(classId)) ?? []);
		dialog.showModal();
	}

	function closeEditor() {
		if (dialog.open) return;
		const target = opener;
		opener = undefined;
		setEditor(undefined);
		if (target) {
			const button = target.isConnected
				? target
				: document.getElementById(target.id);
			button?.focus();
		}
	}

	function dismissEditor() {
		dialog.close();
		closeEditor();
	}

	function assignedElsewhere(draft: Editor | undefined, id: string) {
		if (draft?.mode !== "assignment") return undefined;
		const occupied = setup()?.assignments.find(
			(item) =>
				item.date === draft.date &&
				item.roomId !== draft.room.id &&
				item.adjudicatorId === id,
		);
		return occupied
			? (setup()?.rooms.find((room) => room.id === occupied.roomId)?.name ??
					"another room")
			: undefined;
	}

	function changeAdjudicator(id: string) {
		const qualified = adjudicators().get(id)?.qualifiedClassIds ?? [];
		setAdjudicatorId(id);
		setClassIds((selected) =>
			selected.filter((classId) => qualified.includes(classId)),
		);
	}

	const eligibleClasses = () => {
		const available = setup()?.classes ?? [];
		if (editor()?.mode === "adjudicator") return available;
		const qualified = adjudicators().get(adjudicatorId())?.qualifiedClassIds;
		return available.filter((item) => qualified?.includes(item.id));
	};

	async function submitEditor(clear = false) {
		const admin = user();
		const draft = editor();
		if (!admin || !draft || saving()) return;
		if (
			!clear &&
			(classIds().length === 0 ||
				!(draft.mode === "assignment" ? adjudicatorId() : name().trim()))
		) {
			setError(
				draft.mode === "assignment"
					? "Select an adjudicator and at least one eligible class."
					: "Enter a name and select at least one qualified class.",
			);
			return;
		}
		setSaving(true);
		setError("");
		try {
			const client = await api(admin);
			if (draft.mode === "assignment") {
				const saved = clear
					? undefined
					: await client.saveAssignment(
							draft.date,
							draft.room.id,
							adjudicatorId(),
							classIds(),
						);
				if (clear) await client.clearAssignment(draft.date, draft.room.id);
				mutate((current) => {
					if (!current) return current;
					const otherAssignments = current.assignments.filter(
						(item) => item.date !== draft.date || item.roomId !== draft.room.id,
					);
					return {
						...current,
						assignments: saved
							? [...otherAssignments, saved]
							: otherAssignments,
					};
				});
				setNotice(clear ? "Assignment cleared." : "Assignment saved.");
			} else {
				const saved = await client.saveAdjudicator(
					draft.adjudicator?.id,
					name().trim(),
					classIds(),
				);
				mutate((current) =>
					current
						? {
								...current,
								adjudicators: draft.adjudicator
									? current.adjudicators.map((item) =>
											item.id === saved.id ? saved : item,
										)
									: [...current.adjudicators, saved],
							}
						: current,
				);
				setNotice("Adjudicator saved.");
			}
			setCapacityRefresh((version) => version + 1);
			dismissEditor();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save changes.");
			if (err instanceof ApiError && err.status === 409) {
				void refetch();
				setCapacityRefresh((version) => version + 1);
			}
		} finally {
			setSaving(false);
		}
	}

	return (
		<Show
			when={props.app.isAdminMember()}
			fallback={
				<AccessDeniedPanel message="Only Admin members can manage room assignments." />
			}
		>
			<section class="panel flow-panel room-assignments">
				<h2>Room assignments</h2>
				<Show when={roomSetup.loading && !setup()}>
					<p role="status">Loading room assignments.</p>
				</Show>
				<Show when={roomSetup.error}>
					<p role="alert">Could not load room assignments.</p>
					<Button
						type="button"
						variant="secondary"
						onClick={() => void refetch()}
					>
						Retry
					</Button>
				</Show>
				<Show when={setup()}>
					{(data) => (
						<>
							<p role="status">{notice()}</p>
							<RoomAssignmentSummaryCards
								schedule={data()}
								capacity={capacityData()}
								loading={capacitySummary.loading}
								failed={Boolean(capacitySummary.error)}
								onRetry={() => void refetchCapacitySummary()}
							/>
							<Show when={data().dates.length === 0}>
								<p>Add festival performance dates before making assignments.</p>
							</Show>
							<Show when={data().rooms.length === 0}>
								<p>Add rooms for this festival before making assignments.</p>
							</Show>
							<Show when={data().classes.length === 0}>
								<p>
									Add active festival classes to define adjudicator
									qualifications.
								</p>
							</Show>
							<Show when={data().rooms.length > 0 && data().dates.length > 0}>
								<FestivalRoomAssignmentGrid
									data={data()}
									capacity={capacityData()}
									onEdit={(room, date, assignment, button) =>
										openEditor(
											{ mode: "assignment", room, date, assignment },
											button,
										)
									}
								/>
							</Show>
							<h3>Adjudicators</h3>
							<Show
								when={data().adjudicators.length > 0}
								fallback={<p>No adjudicators yet.</p>}
							>
								<ul>
									<For each={data().adjudicators}>
										{(adjudicator) => (
											<li>
												<Button
													type="button"
													variant="secondary"
													aria-label={`Edit adjudicator ${adjudicator.name}`}
													onClick={(event) =>
														openEditor(
															{ mode: "adjudicator", adjudicator },
															event.currentTarget,
														)
													}
												>
													{adjudicator.name}
												</Button>{" "}
												{adjudicator.qualifiedClassIds
													.map((id) => classes().get(id) ?? "Inactive class")
													.join(", ")}
											</li>
										)}
									</For>
								</ul>
							</Show>
							<Button
								type="button"
								variant="secondary"
								disabled={data().classes.length === 0}
								onClick={(event) =>
									openEditor({ mode: "adjudicator" }, event.currentTarget)
								}
							>
								Add adjudicator
							</Button>
						</>
					)}
				</Show>
				<Button
					type="button"
					variant="secondary"
					data-preload-path={dashboardPath()}
					onClick={() => props.app.navigate(dashboardPath())}
				>
					Back to Festival dashboard
				</Button>
			</section>
			<Show when={user()}>
				{(admin) => (
					<FestivalSchedulingCapacityPanel
						api={() => api(admin())}
						refresh={capacityRefresh()}
						roomDayRequest={roomDayRequest()}
						onSave={(saved) => mutateCapacitySummary(saved)}
					/>
				)}
			</Show>
			<dialog
				ref={dialog}
				class="room-assignment-dialog panel"
				aria-labelledby="room-assignment-title"
				onClose={closeEditor}
				onCancel={(event) => {
					if (saving()) event.preventDefault();
				}}
			>
				<h3 id="room-assignment-title">{title()}</h3>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						void submitEditor();
					}}
				>
					<fieldset disabled={saving()}>
						<Show
							when={editor()?.mode === "assignment"}
							fallback={
								<label class="field">
									<span>Name</span>
									<input
										value={name()}
										required
										maxLength={100}
										onInput={(event) => setName(event.currentTarget.value)}
									/>
								</label>
							}
						>
							<label class="field">
								<span>Adjudicator</span>
								<select
									value={adjudicatorId()}
									required
									onChange={(event) =>
										changeAdjudicator(event.currentTarget.value)
									}
								>
									<option value="">Select an adjudicator</option>
									<For each={setup()?.adjudicators ?? []}>
										{(judge) => {
											const occupied = () =>
												assignedElsewhere(editor(), judge.id);
											return (
												<option value={judge.id} disabled={Boolean(occupied())}>
													{judge.name}
													{occupied() ? ` — assigned to ${occupied()}` : ""}
												</option>
											);
										}}
									</For>
								</select>
							</label>
						</Show>
						<fieldset class="assignment-class-checks">
							<legend>
								{editor()?.mode === "adjudicator"
									? "Qualified classes"
									: "Eligible classes"}
							</legend>
							<Show
								when={eligibleClasses().length > 0}
								fallback={<p>No eligible classes to select.</p>}
							>
								<For each={eligibleClasses()}>
									{(item) => (
										<label>
											<input
												type="checkbox"
												checked={classIds().includes(item.id)}
												onChange={(event) =>
													setClassIds((selected) =>
														event.currentTarget.checked
															? [...selected, item.id]
															: selected.filter((id) => id !== item.id),
													)
												}
											/>
											<span>
												{item.displayName}
												<Show when={item.divisionName || item.classSubtypeName}>
													{" · "}
													{[item.divisionName, item.classSubtypeName]
														.filter(Boolean)
														.join(" · ")}
												</Show>
											</span>
										</label>
									)}
								</For>
							</Show>
						</fieldset>
						<Show when={assignmentDraft()}>
							{(draft) => (
								<RoomAssignmentHoursFieldset
									config={capacityData()?.config}
									date={draft().date}
									roomId={draft().room.id}
									loading={capacitySummary.loading}
									onEdit={setRoomDayRequest}
								/>
							)}
						</Show>
						<Show when={error()}>
							<p role="alert">{error()}</p>
						</Show>
						<div class="actions">
							<Button type="button" variant="secondary" onClick={dismissEditor}>
								Cancel
							</Button>
							<Show when={isExistingAssignment(editor())}>
								<Button
									type="button"
									variant="secondary"
									onClick={() => void submitEditor(true)}
								>
									Clear assignment
								</Button>
							</Show>
							<Button type="submit">
								{editor()?.mode === "assignment"
									? "Save assignment"
									: "Save adjudicator"}
							</Button>
						</div>
					</fieldset>
				</form>
			</dialog>
		</Show>
	);
}

function isExistingAssignment(editor: Editor | undefined) {
	return editor?.mode === "assignment" && !!editor.assignment;
}
