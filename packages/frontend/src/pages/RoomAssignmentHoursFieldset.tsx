import type { SchedulingCapacityConfig } from "@festival/common";
import { Show } from "solid-js";
import { Button } from "../components/Button.js";
import { describeAssignmentHours } from "./room-assignment-summary.js";

interface RoomDayRequest {
	date: string;
	roomId: string;
	button: HTMLButtonElement;
}

export function RoomAssignmentHoursFieldset(props: {
	config: SchedulingCapacityConfig | undefined;
	date: string;
	roomId: string;
	loading: boolean;
	onEdit: (request: RoomDayRequest) => void;
}) {
	const hours = () =>
		describeAssignmentHours(props.config, props.date, props.roomId);

	return (
		<fieldset>
			<legend>Daily hours</legend>
			<Show when={hours()} fallback={<p>Hours pending setup.</p>}>
				{(value) => (
					<p>
						{value().time} · {value().source}
					</p>
				)}
			</Show>
			<Button
				type="button"
				variant="secondary"
				disabled={!props.config || props.loading}
				onClick={(event) =>
					props.onEdit({
						date: props.date,
						roomId: props.roomId,
						button: event.currentTarget,
					})
				}
			>
				Edit daily hours
			</Button>
		</fieldset>
	);
}
