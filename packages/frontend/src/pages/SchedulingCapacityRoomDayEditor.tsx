import {
	type DailyRoomAssignmentsResponse,
	roomSatisfiesPianoRequirement,
	type SchedulingCapacityCatalogClass,
	type SchedulingCapacityConfig,
	type SchedulingCapacityHours,
	type SchedulingCapacityInterval,
	schedulingEquipmentFingerprint,
} from "@festival/common";
import { createMemo, For, Index, Show } from "solid-js";
import { Button } from "../components/Button.js";
import { SchedulingCapacityAdjudicatorWindowsEditor } from "./SchedulingCapacityAdjudicatorWindowsEditor.js";
import {
	SchedulingCapacityHoursEditor,
	TimeIntervalFields,
} from "./SchedulingCapacityHoursEditor.js";
import {
	roomDayClassIds,
	useEffectiveDefaultHours,
} from "./scheduling-capacity-editor-state.js";

type Room = DailyRoomAssignmentsResponse["rooms"][number];
type RoomDay = SchedulingCapacityConfig["roomDays"][number];
type ClassRule = SchedulingCapacityConfig["classRules"][number];

export function SchedulingCapacityRoomDayEditor(props: {
	room: Room;
	roomDay: RoomDay;
	classes: readonly SchedulingCapacityCatalogClass[];
	assignedClassIds: readonly string[];
	assignedAdjudicatorId?: string;
	adjudicators: readonly DailyRoomAssignmentsResponse["adjudicators"][number][];
	classRules: readonly ClassRule[];
	defaultHours?: SchedulingCapacityHours;
	onChange: (roomDay: RoomDay) => void;
}) {
	const classes = createMemo(
		() => new Map(props.classes.map((item) => [item.id, item])),
	);
	const rules = createMemo(
		() => new Map(props.classRules.map((item) => [item.classId, item])),
	);
	const verifications = createMemo(
		() =>
			new Map(
				props.roomDay.verifications.map((item) => [
					item.classId,
					item.fingerprint,
				]),
			),
	);
	const pianoDescription = () =>
		props.room.pianoConfigurations
			.map((item) => `${item.count} ${item.pianoType}`)
			.join(", ") || "No pianos recorded";
	const emptyInterval = (): SchedulingCapacityInterval => ({
		startTime: "",
		endTime: "",
	});

	function changeInterval(index: number, next: SchedulingCapacityInterval) {
		props.onChange({
			...props.roomDay,
			blockedIntervals: props.roomDay.blockedIntervals.map((item, current) =>
				current === index ? next : item,
			),
		});
	}

	function verify(classId: string, fingerprint: string | null) {
		const remaining = props.roomDay.verifications.filter(
			(item) => item.classId !== classId,
		);
		props.onChange({
			...props.roomDay,
			verifications: fingerprint
				? [...remaining, { classId, fingerprint }]
				: remaining,
		});
	}

	return (
		<>
			<Show when={props.defaultHours}>
				<label class="class-checkbox-field">
					<input
						type="checkbox"
						checked={props.roomDay.useDefaultHours === true}
						onChange={(event) =>
							props.onChange(
								useEffectiveDefaultHours(
									{
										...props.roomDay,
										useDefaultHours: event.currentTarget.checked,
									},
									props.defaultHours,
								),
							)
						}
					/>
					<span>Use festival default hours</span>
				</label>
			</Show>
			<Show
				when={props.roomDay.useDefaultHours && props.defaultHours}
				fallback={
					<SchedulingCapacityHoursEditor
						hours={props.roomDay}
						onChange={(hours) => props.onChange({ ...props.roomDay, ...hours })}
					/>
				}
			>
				{(hours) => (
					<p>
						Using festival default: {hours().startTime}–{hours().endTime}.
						Room-specific unavailable times and equipment checks still apply.
					</p>
				)}
			</Show>
			<div class="scheduling-capacity-editor-group">
				<h4>Unavailable intervals</h4>
				<Index each={props.roomDay.blockedIntervals}>
					{(interval, index) => (
						<>
							<TimeIntervalFields
								label={`Unavailable interval ${index + 1}`}
								interval={interval()}
								onChange={(next) => changeInterval(index, next)}
							/>
							<Button
								type="button"
								variant="secondary"
								aria-label={`Remove unavailable interval ${index + 1}`}
								onClick={() =>
									props.onChange({
										...props.roomDay,
										blockedIntervals: props.roomDay.blockedIntervals.filter(
											(_, current) => current !== index,
										),
									})
								}
							>
								Remove interval
							</Button>
						</>
					)}
				</Index>
				<Button
					type="button"
					variant="secondary"
					onClick={() =>
						props.onChange({
							...props.roomDay,
							blockedIntervals: [
								...props.roomDay.blockedIntervals,
								emptyInterval(),
							],
						})
					}
				>
					Add unavailable interval
				</Button>
			</div>
			<SchedulingCapacityAdjudicatorWindowsEditor
				roomDay={props.roomDay}
				adjudicators={props.adjudicators}
				classes={props.classes}
				assignedAdjudicatorId={props.assignedAdjudicatorId}
				assignedClassIds={props.assignedClassIds}
				onChange={(adjudicatorWindows) =>
					props.onChange({ ...props.roomDay, adjudicatorWindows })
				}
			/>
			<div class="scheduling-capacity-editor-group">
				<h4>Equipment verification</h4>
				<p>Recorded pianos: {pianoDescription()}.</p>
				<p>
					Check the room and instruments against each eligible class's
					requirements.
				</p>
				<For each={roomDayClassIds(props.roomDay, props.assignedClassIds)}>
					{(classId) => {
						const item = () => classes().get(classId);
						const requirements = () => {
							const catalogClass = item();
							const rule = rules().get(classId);
							return catalogClass && rule ? { catalogClass, rule } : undefined;
						};
						return (
							<div class="scheduling-capacity-equipment">
								<strong>{item()?.displayName ?? classId}</strong>
								<Show
									when={requirements()}
									fallback={
										<p>Set the class code and equipment requirements first.</p>
									}
								>
									{(configured) => {
										const fingerprint = () =>
											schedulingEquipmentFingerprint(
												props.room,
												configured().catalogClass,
												configured().rule,
											);
										const pianoCountMatches = () =>
											roomSatisfiesPianoRequirement(
												props.room,
												configured().rule,
											);
										return (
											<>
												<p>{describeRequirements(configured().rule)}</p>
												<Show when={!pianoCountMatches()}>
													<p>
														Recorded piano inventory does not meet the class
														requirements.
													</p>
												</Show>
												<label class="class-checkbox-field">
													<input
														type="checkbox"
														disabled={!pianoCountMatches()}
														checked={
															pianoCountMatches() &&
															verifications().get(classId) === fingerprint()
														}
														onChange={(event) =>
															verify(
																classId,
																event.currentTarget.checked
																	? fingerprint()
																	: null,
															)
														}
													/>
													<span>
														Verify equipment for{" "}
														{configured().catalogClass.displayName}
													</span>
												</label>
											</>
										);
									}}
								</Show>
							</div>
						);
					}}
				</For>
			</div>
		</>
	);
}

function describeRequirements(rule: ClassRule) {
	const minimum = Math.max(
		rule.minimumPianoCount,
		rule.requiredPianoType ? 1 : 0,
	);
	const pianos = minimum
		? `At least ${minimum} ${rule.requiredPianoType ? `${rule.requiredPianoType} ` : ""}piano${minimum === 1 ? "" : "s"}.`
		: "No minimum piano requirement.";
	return [rule.code, pianos, rule.otherEquipment].filter(Boolean).join(" · ");
}
