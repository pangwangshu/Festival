import type {
	DailyRoomAssignmentDto,
	DailyRoomAssignmentsResponse,
	SchedulingAdjudicatorDto,
	SchedulingCapacityConfig,
	SchedulingCapacityResponse,
} from "@festival/common";
import { hc } from "hono/client";
import type { CatalogRoutesType } from "../../../../backend/dist/routes/api-router.js";
import { apiPrefix, createRpcFetch, rpcCall } from "./client.js";

export function dailyRoomAssignmentsApi(
	token: string,
	slug: string,
	festivalSlug: string,
) {
	const scope = {
		slug: encodeURIComponent(slug),
		festivalShortName: encodeURIComponent(festivalSlug),
	};
	const endpoint = hc<CatalogRoutesType>(apiPrefix(), {
		fetch: createRpcFetch({ idToken: token }),
	}).organizations[":slug"].admin.festivals[":festivalShortName"][
		"daily-room-assignments"
	];
	const roomDay = endpoint[":date"][":roomId"];
	const roomDayParam = (date: string, roomId: string) => ({
		...scope,
		date: encodeURIComponent(date),
		roomId: encodeURIComponent(roomId),
	});

	return {
		list: () =>
			rpcCall<DailyRoomAssignmentsResponse>(
				endpoint.$get({ param: scope }),
				"room assignments",
			),
		getCapacity: () =>
			rpcCall<SchedulingCapacityResponse>(
				endpoint.capacity.$get({ param: scope }),
				"scheduling capacity",
			),
		saveCapacity: (
			config: SchedulingCapacityConfig,
			expectedRevision: number,
		) =>
			rpcCall<SchedulingCapacityResponse>(
				endpoint.capacity.$put({
					param: scope,
					json: { config, expectedRevision },
				}),
				"save scheduling capacity",
			),
		saveAssignment: (
			date: string,
			roomId: string,
			adjudicatorId: string,
			classIds: string[],
		) => {
			return rpcCall<DailyRoomAssignmentDto>(
				roomDay.$put({
					param: roomDayParam(date, roomId),
					json: { adjudicatorId, classIds },
				}),
				"save room assignment",
			);
		},
		clearAssignment: (date: string, roomId: string) => {
			return rpcCall<{ deleted: boolean }>(
				roomDay.$delete({ param: roomDayParam(date, roomId) }),
				"clear room assignment",
			);
		},
		saveAdjudicator: (
			id: string | undefined,
			name: string,
			qualifiedClassIds: string[],
		) => {
			const json = { name, qualifiedClassIds };
			return rpcCall<SchedulingAdjudicatorDto>(
				id
					? endpoint.adjudicators[":adjudicatorId"].$put({
							param: { ...scope, adjudicatorId: encodeURIComponent(id) },
							json,
						})
					: endpoint.adjudicators.$post({ param: scope, json }),
				"save adjudicator",
			);
		},
	};
}
