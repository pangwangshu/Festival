import type {
	DailyRoomAssignmentDto,
	DailyRoomAssignmentsResponse,
	SchedulingCapacityResponse,
} from "@festival/common";
import { createMemo, For, Show } from "solid-js";
import { Button } from "../components/Button.js";
import { describeAssignmentHours } from "./room-assignment-summary.js";

type Room = DailyRoomAssignmentsResponse["rooms"][number];

interface FestivalRoomAssignmentGridProps {
	data: DailyRoomAssignmentsResponse;
	capacity?: SchedulingCapacityResponse;
	onEdit: (
		room: Room,
		date: string,
		assignment: DailyRoomAssignmentDto | undefined,
		button: HTMLButtonElement,
	) => void;
}

export function FestivalRoomAssignmentGrid(
	props: FestivalRoomAssignmentGridProps,
) {
	const assignments = createMemo(
		() =>
			new Map(
				props.data.assignments.map((item) => [
					cellKey(item.date, item.roomId),
					item,
				]),
			),
	);
	const adjudicators = createMemo(
		() => new Map(props.data.adjudicators.map((item) => [item.id, item.name])),
	);
	const classes = createMemo(
		() =>
			new Map(props.data.classes.map((item) => [item.id, item.displayName])),
	);
	const codes = createMemo(
		() =>
			new Map(
				props.capacity?.config.classRules.map((rule) => [
					rule.classId,
					rule.code,
				]),
			),
	);

	function unassignedNames(date: string) {
		const assigned = new Set(
			props.data.assignments
				.filter((item) => item.date === date)
				.map((item) => item.adjudicatorId),
		);
		return props.data.adjudicators
			.filter((item) => !assigned.has(item.id))
			.map((item) => item.name)
			.join(", ");
	}

	return (
		<div class="classes-table-scroll room-assignments-scroll">
			<table class="room-assignments-grid" aria-label="Daily room assignments">
				<thead>
					<tr>
						<th scope="col">Room</th>
						<For each={props.data.dates}>
							{(date) => <th scope="col">{date}</th>}
						</For>
					</tr>
				</thead>
				<tbody>
					<For each={props.data.rooms}>
						{(room) => (
							<tr>
								<th scope="row">
									{room.name}
									<small>{describeRoom(room)}</small>
								</th>
								<For each={props.data.dates}>
									{(date) => {
										const assignment = () =>
											assignments().get(cellKey(date, room.id));
										const hours = () =>
											describeAssignmentHours(
												props.capacity?.config,
												date,
												room.id,
											);
										const judge = () => {
											const item = assignment();
											return item
												? (adjudicators().get(item.adjudicatorId) ??
														"Unavailable adjudicator")
												: "";
										};
										return (
											<td>
												<Button
													id={`daily-room-assignment-${date}-${room.id}`}
													type="button"
													variant="secondary"
													aria-label={
														assignment()
															? `Edit ${room.name} on ${date}: ${judge()}`
															: `Assign ${room.name} on ${date}`
													}
													onClick={(event) =>
														props.onEdit(
															room,
															date,
															assignment(),
															event.currentTarget,
														)
													}
												>
													{judge() || "Assign"}
													<Show when={assignment()}>
														{(item) => (
															<small>
																{item()
																	.classIds.map(
																		(id) =>
																			codes().get(id) ??
																			classes().get(id) ??
																			"Inactive class",
																	)
																	.join(", ")}
															</small>
														)}
													</Show>
													<Show when={hours()}>
														{(value) => (
															<small>
																{value().time} · {value().source}
																<Show
																	when={
																		value().adjudicatorWindowCount !== undefined
																	}
																>
																	<br />
																	Generation uses{" "}
																	{value().adjudicatorWindowCount} timed
																	adjudicator windows.
																</Show>
															</small>
														)}
													</Show>
												</Button>
											</td>
										);
									}}
								</For>
							</tr>
						)}
					</For>
				</tbody>
				<tfoot>
					<tr>
						<th scope="row">Unassigned in daily assignments</th>
						<For each={props.data.dates}>
							{(date) => <td>{unassignedNames(date) || "None"}</td>}
						</For>
					</tr>
				</tfoot>
			</table>
		</div>
	);
}

function cellKey(date: string, roomId: string) {
	return `${date}:${roomId}`;
}

function describeRoom(room: Room) {
	return (
		room.pianoConfigurations
			.map((item) => `${item.count} ${item.pianoType}`)
			.join(", ") || "No pianos"
	);
}
