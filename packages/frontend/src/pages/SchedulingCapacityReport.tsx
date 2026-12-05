import type {
	SchedulingCapacityIssue,
	SchedulingCapacityResponse,
} from "@festival/common";
import { createMemo, For, Index, Show } from "solid-js";
import { Button } from "../components/Button.js";
import { describeAssignmentHours } from "./room-assignment-summary.js";

export function SchedulingCapacityReport(props: {
	data: SchedulingCapacityResponse;
	editDisabled: boolean;
	onEditRoomDay: (
		date: string,
		roomId: string,
		button: HTMLButtonElement,
	) => void;
}) {
	const review = () => props.data.review;
	const classNames = createMemo(
		() => new Map(props.data.classes.map((item) => [item.id, item])),
	);
	const confirmedClasses = createMemo(() =>
		review().classes.filter((item) => item.confirmedCount > 0),
	);
	const reportIssues = createMemo(() => {
		const rowIssues = new Set(
			[...review().roomDays, ...confirmedClasses(), ...review().divisions]
				.flatMap((item) => item.issues)
				.map((issue) => issue.message),
		);
		return review().issues.filter((issue) => !rowIssues.has(issue.message));
	});
	const roomHours = (date: string, roomId: string) =>
		describeAssignmentHours(props.data.config, date, roomId);

	return (
		<>
			<p>
				Class capacity includes only rooms with staff-verified equipment.
				Estimates use confirmed registrations, and classes can share the same
				minutes. Review timing and resources before scheduling.
			</p>
			<Show when={review().wednesdayDeadlineDate}>
				{(date) => (
					<p>Concerto deadline for applicable codes: {date()}, inclusive.</p>
				)}
			</Show>
			<CapacityIssues issues={reportIssues()} />

			<h3>Daily room capacity</h3>
			<Show
				when={review().roomDays.length > 0}
				fallback={<p>Add festival dates and rooms to review daily capacity.</p>}
			>
				<div class="classes-table-scroll">
					<table
						class="scheduling-capacity-table"
						aria-label="Daily room capacity"
					>
						<thead>
							<tr>
								<th scope="col">Date</th>
								<th scope="col">Room</th>
								<th scope="col">Adjudicator</th>
								<th scope="col">Open hours</th>
								<th scope="col">Unavailable (min)</th>
								<th scope="col">Lunch and breaks (min)</th>
								<th scope="col">Net judging time (min)</th>
								<th scope="col">Review</th>
							</tr>
						</thead>
						<tbody>
							<Index each={review().roomDays}>
								{(item) => (
									<tr>
										<td>{item().date}</td>
										<th scope="row">{item().roomName}</th>
										<td>{item().adjudicatorName ?? "Unassigned"}</td>
										<td>
											<Show
												when={roomHours(item().date, item().roomId)}
												fallback="—"
											>
												{(hours) => (
													<>
														{hours().time}
														<small>
															{hours().source} · {item().rawMinutes} min
														</small>
													</>
												)}
											</Show>
										</td>
										<td>{item().blockedMinutes}</td>
										<td>{item().breakAndLunchMinutes}</td>
										<td>{item().usableMinutes}</td>
										<td>
											<CapacityIssues issues={item().issues} />
											<Button
												id={`capacity-room-day-${item().date}-${encodeURIComponent(item().roomId)}`}
												type="button"
												variant="secondary"
												disabled={props.editDisabled}
												aria-label={`Edit hours and equipment for ${item().roomName} on ${item().date}`}
												onClick={(event) =>
													props.onEditRoomDay(
														item().date,
														item().roomId,
														event.currentTarget,
													)
												}
											>
												Edit hours and equipment
											</Button>
										</td>
									</tr>
								)}
							</Index>
						</tbody>
					</table>
				</div>
			</Show>

			<h3>Confirmed demand by division</h3>
			<Show
				when={review().divisions.length > 0}
				fallback={<p>No confirmed division demand.</p>}
			>
				<div class="classes-table-scroll">
					<table
						class="scheduling-capacity-table"
						aria-label="Confirmed demand by division"
					>
						<thead>
							<tr>
								<th scope="col">Division</th>
								<th scope="col">Estimated demand</th>
								<th scope="col">Eligible minutes</th>
								<th scope="col">Issues</th>
							</tr>
						</thead>
						<tbody>
							<For each={review().divisions}>
								{(item) => (
									<tr>
										<th scope="row">{item.divisionName}</th>
										<td>{formatDuration(item.estimatedSeconds)}</td>
										<td>{item.eligibleCapacityMinutes}</td>
										<td>
											<CapacityIssues issues={item.issues} />
										</td>
									</tr>
								)}
							</For>
						</tbody>
					</table>
				</div>
			</Show>

			<h3>Confirmed demand by class code</h3>
			<Show
				when={confirmedClasses().length > 0}
				fallback={<p>No confirmed registrations for this festival.</p>}
			>
				<div class="classes-table-scroll">
					<table
						class="scheduling-capacity-table"
						aria-label="Confirmed demand by class code"
					>
						<thead>
							<tr>
								<th scope="col">Class code</th>
								<th scope="col">Division</th>
								<th scope="col">Confirmed</th>
								<th scope="col">Estimated demand</th>
								<th scope="col">Eligible minutes</th>
								<th scope="col">By Wednesday (min)</th>
								<th scope="col">Eligible rooms and dates</th>
								<th scope="col">Issues</th>
							</tr>
						</thead>
						<tbody>
							<For each={confirmedClasses()}>
								{(item) => (
									<tr>
										<th scope="row">
											{item.code ?? "Code missing"}
											<small>
												{classNames().get(item.classId)?.displayName ??
													item.classId}
											</small>
										</th>
										<td>
											{classNames().get(item.classId)?.divisionName ??
												item.divisionId}
										</td>
										<td>{item.confirmedCount}</td>
										<td>
											{item.estimatedSeconds === null
												? "—"
												: formatDuration(item.estimatedSeconds)}
										</td>
										<td>{item.eligibleCapacityMinutes}</td>
										<td>{item.wednesdayCapacityMinutes ?? "—"}</td>
										<td>
											<Show
												when={item.eligibleRoomDays.length > 0}
												fallback="None"
											>
												<ul class="scheduling-capacity-list">
													<For each={item.eligibleRoomDays}>
														{(window) => (
															<li>
																{window.roomName}, {window.date} (
																{window.usableMinutes} min)
															</li>
														)}
													</For>
												</ul>
											</Show>
										</td>
										<td>
											<CapacityIssues issues={item.issues} />
										</td>
									</tr>
								)}
							</For>
						</tbody>
					</table>
				</div>
			</Show>
		</>
	);
}

function CapacityIssues(props: { issues: readonly SchedulingCapacityIssue[] }) {
	return (
		<Show when={props.issues.length > 0}>
			<ul class="scheduling-capacity-list">
				<For each={props.issues}>{(issue) => <li>{issue.message}</li>}</For>
			</ul>
		</Show>
	);
}

function formatDuration(seconds: number) {
	const minutes = Math.floor(seconds / 60);
	const remaining = seconds % 60;
	return remaining ? `${minutes} min ${remaining} sec` : `${minutes} min`;
}
