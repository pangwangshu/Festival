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

type Room = DailyRoomAssignmentsResponse["rooms"][number];
type RoomDay = SchedulingCapacityConfig["roomDays"][number];
type ClassRule = SchedulingCapacityConfig["classRules"][number];

export function SchedulingCapacityRoomDayEditor(props: {
	room: Room;
	roomDay: RoomDay;
	classes: readonly SchedulingCapacityCatalogClass[];
	assignedClassIds: readonly string[];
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

	function changeInterval(
		key: "breaks" | "blockedIntervals",
		index: number,
		next: SchedulingCapacityInterval,
	) {
		props.onChange({
			...props.roomDay,
			[key]: props.roomDay[key].map((item, current) =>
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
							props.onChange({
								...props.roomDay,
								useDefaultHours: event.currentTarget.checked,
							})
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
								onChange={(next) =>
									changeInterval("blockedIntervals", index, next)
								}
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
			<div class="scheduling-capacity-editor-group">
				<h4>Equipment verification</h4>
				<p>Recorded pianos: {pianoDescription()}.</p>
				<p>
					Check the room and instruments against each assigned class's
					requirements.
				</p>
				<For each={props.assignedClassIds}>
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

export function SchedulingCapacityHoursEditor(props: {
	hours: SchedulingCapacityHours;
	onChange: (hours: SchedulingCapacityHours) => void;
}) {
	const emptyInterval = (): SchedulingCapacityInterval => ({
		startTime: "",
		endTime: "",
	});
	function changeDayType(dayType: SchedulingCapacityHours["dayType"]) {
		props.onChange({
			...props.hours,
			dayType,
			lunch: dayType === "full" ? (props.hours.lunch ?? emptyInterval()) : null,
			breaks:
				dayType === "full"
					? [
							props.hours.breaks[0] ?? emptyInterval(),
							props.hours.breaks[1] ?? emptyInterval(),
						]
					: [props.hours.breaks[0] ?? emptyInterval()],
		});
	}
	return (
		<>
			<label class="field">
				<span>Day type</span>
				<select
					value={props.hours.dayType}
					onChange={(event) =>
						changeDayType(
							event.currentTarget.value === "half" ? "half" : "full",
						)
					}
				>
					<option value="full">Full day</option>
					<option value="half">Half day</option>
				</select>
			</label>
			<TimeIntervalFields
				label="Open hours"
				interval={props.hours}
				onChange={(interval) => props.onChange({ ...props.hours, ...interval })}
			/>
			<Show when={props.hours.dayType === "full"}>
				<TimeIntervalFields
					label="Lunch (30 minutes)"
					interval={props.hours.lunch ?? emptyInterval()}
					onChange={(lunch) => props.onChange({ ...props.hours, lunch })}
				/>
			</Show>
			<Index each={props.hours.breaks}>
				{(interval, index) => (
					<TimeIntervalFields
						label={
							props.hours.dayType === "half"
								? "Break (10 minutes)"
								: index === 0
									? "Break before lunch (10 minutes)"
									: "Break after lunch (10 minutes)"
						}
						interval={interval()}
						onChange={(next) =>
							props.onChange({
								...props.hours,
								breaks: props.hours.breaks.map((item, current) =>
									current === index ? next : item,
								),
							})
						}
					/>
				)}
			</Index>
		</>
	);
}

function TimeIntervalFields(props: {
	label: string;
	interval: SchedulingCapacityInterval;
	onChange: (interval: SchedulingCapacityInterval) => void;
}) {
	return (
		<fieldset class="scheduling-capacity-interval">
			<legend>{props.label}</legend>
			<div class="scheduling-capacity-fields">
				<label class="field">
					<span>Start time</span>
					<input
						type="time"
						required
						value={props.interval.startTime}
						onInput={(event) =>
							props.onChange({
								startTime: event.currentTarget.value,
								endTime: props.interval.endTime,
							})
						}
					/>
				</label>
				<label class="field">
					<span>End time</span>
					<input
						type="time"
						required
						value={props.interval.endTime}
						onInput={(event) =>
							props.onChange({
								startTime: props.interval.startTime,
								endTime: event.currentTarget.value,
							})
						}
					/>
				</label>
			</div>
		</fieldset>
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
