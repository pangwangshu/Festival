import {
	effectiveRoomDay,
	effectiveSchedulingReservationWindows,
	type SchedulingCapacityResponse,
} from "@festival/common";
import { For, Show } from "solid-js";

export function SchedulingAdjudicatorWindowsReport(props: {
	data: SchedulingCapacityResponse;
	date: string;
	roomId: string;
	fallbackName: string | null;
}) {
	const windows = () =>
		effectiveRoomDay(props.data.config, props.date, props.roomId)
			?.adjudicatorWindows;
	return (
		<Show
			when={windows() !== undefined}
			fallback={props.fallbackName ?? "Unassigned"}
		>
			<Show when={windows()?.length} fallback="No adjudicator windows">
				<ul class="scheduling-capacity-list">
					<For each={windows()}>
						{(window) => (
							<li>
								{props.data.schedule.adjudicators.find(
									(item) => item.id === window.adjudicatorId,
								)?.name ?? window.adjudicatorId}{" "}
								· {window.startTime}–{window.endTime}
								<small>
									{window.classIds
										.map(
											(id) =>
												props.data.classes.find((item) => item.id === id)
													?.displayName ?? id,
										)
										.join(", ") || "No eligible classes"}
								</small>
							</li>
						)}
					</For>
				</ul>
			</Show>
		</Show>
	);
}

export function ReservationWindowsReport(props: {
	data: SchedulingCapacityResponse;
	date: string;
	roomId: string;
}) {
	const windows = () => {
		const hours = effectiveRoomDay(props.data.config, props.date, props.roomId);
		return hours && effectiveSchedulingReservationWindows(hours);
	};
	return (
		<Show when={windows()}>
			{(reservations) => (
				<>
					<Show when={reservations().lunch}>
						{(lunch) => (
							<small>
								Lunch start {lunch().startTime}–{lunch().endTime}
							</small>
						)}
					</Show>
					<For each={reservations().breaks}>
						{(item, index) => (
							<small>
								Break {index() + 1} start {item.startTime}–{item.endTime}
							</small>
						)}
					</For>
				</>
			)}
		</Show>
	);
}
