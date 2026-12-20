import {
	effectiveSchedulingReservationWindows,
	type SchedulingCapacityHours,
	type SchedulingCapacityInterval,
} from "@festival/common";
import { Index, Show } from "solid-js";

const emptyInterval = (): SchedulingCapacityInterval => ({
	startTime: "",
	endTime: "",
});

export function SchedulingCapacityHoursEditor(props: {
	hours: SchedulingCapacityHours;
	onChange: (hours: SchedulingCapacityHours) => void;
}) {
	const windows = () => {
		const current = effectiveSchedulingReservationWindows(props.hours);
		return {
			lunch: props.hours.dayType === "full" ? current.lunch : null,
			breaks:
				props.hours.dayType === "full"
					? [
							current.breaks[0] ?? emptyInterval(),
							current.breaks[1] ?? emptyInterval(),
						]
					: [current.breaks[0] ?? emptyInterval()],
		};
	};
	function changeDayType(dayType: SchedulingCapacityHours["dayType"]) {
		const current = windows();
		props.onChange({
			...props.hours,
			dayType,
			reservationWindows: {
				lunch:
					dayType === "full"
						? (current.lunch ?? { startTime: "11:45", endTime: "12:30" })
						: null,
				breaks:
					dayType === "full"
						? [
								current.breaks[0] ?? emptyInterval(),
								current.breaks[1] ?? emptyInterval(),
							]
						: [current.breaks[0] ?? emptyInterval()],
			},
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
			<p>
				Set the earliest and latest allowed start for each reservation. Equal
				times fix its start.
			</p>
			<Show when={props.hours.dayType === "full"}>
				<TimeIntervalFields
					label="Lunch (30 minutes)"
					startWindow
					interval={windows().lunch ?? emptyInterval()}
					onChange={(lunch) =>
						props.onChange({
							...props.hours,
							reservationWindows: { ...windows(), lunch },
						})
					}
				/>
			</Show>
			<Index each={windows().breaks}>
				{(interval, index) => (
					<TimeIntervalFields
						label={
							props.hours.dayType === "half"
								? "Break (10 minutes)"
								: index === 0
									? "Break before lunch (10 minutes)"
									: "Break after lunch (10 minutes)"
						}
						startWindow
						interval={interval()}
						onChange={(next) =>
							props.onChange({
								...props.hours,
								reservationWindows: {
									...windows(),
									breaks: windows().breaks.map((item, current) =>
										current === index ? next : item,
									),
								},
							})
						}
					/>
				)}
			</Index>
		</>
	);
}

export function TimeIntervalFields(props: {
	label: string;
	interval: SchedulingCapacityInterval;
	startWindow?: boolean;
	onChange: (interval: SchedulingCapacityInterval) => void;
}) {
	return (
		<fieldset class="scheduling-capacity-interval">
			<legend>{props.label}</legend>
			<div class="scheduling-capacity-fields">
				<label class="field">
					<span>{props.startWindow ? "Earliest start" : "Start time"}</span>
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
					<span>{props.startWindow ? "Latest start" : "End time"}</span>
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
