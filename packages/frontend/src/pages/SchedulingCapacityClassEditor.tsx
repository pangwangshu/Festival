import {
	inferClassTypeFromCode,
	SCHEDULING_CLASS_DEFAULTS,
	type SchedulingCapacityConfig,
} from "@festival/common";
import { For, Show } from "solid-js";

type ClassRule = SchedulingCapacityConfig["classRules"][number];

export function SchedulingCapacityClassEditor(props: {
	rule: ClassRule;
	onChange: (rule: ClassRule) => void;
}) {
	const preset = () =>
		SCHEDULING_CLASS_DEFAULTS.find(
			(item) => item.code === props.rule.code.trim().toUpperCase(),
		);

	function changeCode(code: string) {
		const defaults = SCHEDULING_CLASS_DEFAULTS.find(
			(item) => item.code === code.trim().toUpperCase(),
		);
		props.onChange({
			...props.rule,
			code,
			playingMinutes: defaults?.playingMinutes ?? props.rule.playingMinutes,
			oralMinutes: defaults?.oralMinutes ?? props.rule.oralMinutes,
			allowTueWedSplit:
				inferClassTypeFromCode(code) === "concerto" &&
				props.rule.allowTueWedSplit,
		});
	}

	return (
		<>
			<label class="field">
				<span>Scheduling class code</span>
				<input
					required
					maxLength={100}
					list="scheduling-capacity-code-defaults"
					value={props.rule.code}
					onInput={(event) => changeCode(event.currentTarget.value)}
				/>
			</label>
			<datalist id="scheduling-capacity-code-defaults">
				<For each={SCHEDULING_CLASS_DEFAULTS}>
					{(item) => <option value={item.code} label={item.name} />}
				</For>
			</datalist>
			<div class="scheduling-capacity-fields">
				<label class="field">
					<span>Playing minutes per entry</span>
					<input
						type="number"
						step="any"
						min={preset()?.additionalParticipant ? 0 : 1 / 60}
						max="440"
						required
						readOnly={preset()?.additionalParticipant}
						value={props.rule.playingMinutes}
						onInput={(event) =>
							props.onChange({
								...props.rule,
								playingMinutes: event.currentTarget.valueAsNumber,
							})
						}
					/>
				</label>
				<label class="field">
					<span>Oral adjudication minutes per entry</span>
					<input
						type="number"
						step="any"
						min="0"
						max="440"
						required
						readOnly={preset()?.additionalParticipant}
						value={props.rule.oralMinutes}
						onInput={(event) =>
							props.onChange({
								...props.rule,
								oralMinutes: event.currentTarget.valueAsNumber,
							})
						}
					/>
				</label>
			</div>
			<div class="scheduling-capacity-fields">
				<label class="field">
					<span>Required piano type</span>
					<select
						value={props.rule.requiredPianoType ?? ""}
						onChange={(event) => {
							const value = event.currentTarget.value;
							props.onChange({
								...props.rule,
								requiredPianoType:
									value === "grand" || value === "upright" ? value : null,
								minimumPianoCount: value
									? Math.max(1, props.rule.minimumPianoCount)
									: props.rule.minimumPianoCount,
							});
						}}
					>
						<option value="">Any type</option>
						<option value="grand">Grand</option>
						<option value="upright">Upright</option>
					</select>
				</label>
				<label class="field">
					<span>Minimum number of pianos</span>
					<input
						type="number"
						required
						min={props.rule.requiredPianoType ? 1 : 0}
						max="3"
						value={props.rule.minimumPianoCount}
						onInput={(event) =>
							props.onChange({
								...props.rule,
								minimumPianoCount: event.currentTarget.valueAsNumber,
							})
						}
					/>
				</label>
			</div>
			<label class="field">
				<span>Other instrument and room requirements</span>
				<textarea
					maxLength={300}
					value={props.rule.otherEquipment}
					onInput={(event) =>
						props.onChange({
							...props.rule,
							otherEquipment: event.currentTarget.value,
						})
					}
				/>
			</label>
			<Show when={inferClassTypeFromCode(props.rule.code) === "concerto"}>
				<label class="class-checkbox-field">
					<input
						type="checkbox"
						checked={props.rule.allowTueWedSplit}
						onChange={(event) =>
							props.onChange({
								...props.rule,
								allowTueWedSplit: event.currentTarget.checked,
							})
						}
					/>
					<span>Allow this Concerto class to span Tuesday and Wednesday</span>
				</label>
			</Show>
		</>
	);
}
