import type {
	DailyRoomAssignmentsResponse,
	SchedulingCapacityCatalogClass,
	SchedulingCapacityConfig,
} from "@festival/common";
import { For, Index, Show } from "solid-js";
import { Button } from "../components/Button.js";
import { TimeIntervalFields } from "./SchedulingCapacityHoursEditor.js";

type RoomDay = SchedulingCapacityConfig["roomDays"][number];
type Windows = NonNullable<RoomDay["adjudicatorWindows"]>;
type Adjudicator = DailyRoomAssignmentsResponse["adjudicators"][number];

export function SchedulingCapacityAdjudicatorWindowsEditor(props: {
	roomDay: RoomDay;
	adjudicators: readonly Adjudicator[];
	classes: readonly SchedulingCapacityCatalogClass[];
	assignedAdjudicatorId?: string;
	assignedClassIds: readonly string[];
	onChange: (windows: Windows | undefined) => void;
}) {
	const windows = () => props.roomDay.adjudicatorWindows;
	const eligibleClassIds = (adjudicatorId: string) => {
		const qualified = props.adjudicators.find(
			(item) => item.id === adjudicatorId,
		)?.qualifiedClassIds;
		return props.classes
			.filter((item) => item.isActive && qualified?.includes(item.id))
			.map((item) => item.id);
	};

	function useExplicitWindows() {
		const adjudicatorId = props.assignedAdjudicatorId;
		props.onChange(
			adjudicatorId
				? [
						{
							adjudicatorId,
							startTime: props.roomDay.startTime,
							endTime: props.roomDay.endTime,
							classIds: props.assignedClassIds.filter((id) =>
								eligibleClassIds(adjudicatorId).includes(id),
							),
						},
					]
				: [],
		);
	}
	function updateWindow(index: number, next: Windows[number]) {
		props.onChange(
			windows()?.map((item, current) => (current === index ? next : item)),
		);
	}

	return (
		<div class="scheduling-capacity-editor-group">
			<h4>Adjudicator windows and eligible classes</h4>
			<label class="class-checkbox-field">
				<input
					type="checkbox"
					checked={windows() !== undefined}
					onChange={(event) =>
						event.currentTarget.checked
							? useExplicitWindows()
							: props.onChange(undefined)
					}
				/>
				<span>Override daily assignment with timed adjudicator windows</span>
			</label>
			<Show
				when={windows() !== undefined}
				fallback={
					<p>
						Use the daily room assignment and open hours for adjudicator
						availability and qualified classes.
					</p>
				}
			>
				<p>
					Only the selected classes may use each window. An empty list of
					windows makes the room unavailable for generation that day.
				</p>
				<Index each={windows() ?? []}>
					{(window, index) => {
						const eligible = () => eligibleClassIds(window().adjudicatorId);
						const displayed = () => [
							...new Set([...eligible(), ...window().classIds]),
						];
						return (
							<fieldset class="scheduling-capacity-interval">
								<legend>Adjudicator window {index + 1}</legend>
								<label class="field">
									<span>Adjudicator</span>
									<select
										required
										value={window().adjudicatorId}
										onChange={(event) => {
											const adjudicatorId = event.currentTarget.value;
											updateWindow(index, {
												...window(),
												adjudicatorId,
												classIds: window().classIds.filter((id) =>
													eligibleClassIds(adjudicatorId).includes(id),
												),
											});
										}}
									>
										<option value="">Select an adjudicator</option>
										<Show
											when={
												window().adjudicatorId &&
												!props.adjudicators.some(
													(item) => item.id === window().adjudicatorId,
												)
											}
										>
											<option value={window().adjudicatorId}>
												Unavailable adjudicator ({window().adjudicatorId})
											</option>
										</Show>
										<For each={props.adjudicators}>
											{(item) => <option value={item.id}>{item.name}</option>}
										</For>
									</select>
								</label>
								<TimeIntervalFields
									label="Availability"
									interval={window()}
									onChange={(interval) =>
										updateWindow(index, { ...window(), ...interval })
									}
								/>
								<fieldset>
									<legend>Eligible classes</legend>
									<Show
										when={displayed().length}
										fallback={
											<p>
												Select an adjudicator with active qualified classes.
											</p>
										}
									>
										<For each={displayed()}>
											{(classId) => (
												<label class="class-checkbox-field">
													<input
														type="checkbox"
														checked={window().classIds.includes(classId)}
														onChange={(event) =>
															updateWindow(index, {
																...window(),
																classIds: event.currentTarget.checked
																	? [...window().classIds, classId]
																	: window().classIds.filter(
																			(id) => id !== classId,
																		),
															})
														}
													/>
													<span>
														{props.classes.find((item) => item.id === classId)
															?.displayName ?? classId}
														{!eligible().includes(classId) &&
															" (no longer qualified or active)"}
													</span>
												</label>
											)}
										</For>
									</Show>
								</fieldset>
								<Button
									type="button"
									variant="secondary"
									aria-label={`Remove adjudicator window ${index + 1}`}
									onClick={() =>
										props.onChange(
											windows()?.filter((_, current) => current !== index),
										)
									}
								>
									Remove window
								</Button>
							</fieldset>
						);
					}}
				</Index>
				<Button
					type="button"
					variant="secondary"
					onClick={() =>
						props.onChange([
							...(windows() ?? []),
							{ adjudicatorId: "", startTime: "", endTime: "", classIds: [] },
						])
					}
				>
					Add adjudicator window
				</Button>
			</Show>
		</div>
	);
}
