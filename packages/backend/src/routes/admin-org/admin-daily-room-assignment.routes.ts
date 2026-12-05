import {
	SaveDailyRoomAssignmentInputSchema,
	SaveSchedulingAdjudicatorInputSchema,
	UpdateSchedulingCapacityConfigSchema,
} from "@festival/common";
import { Hono } from "hono";
import {
	type ApiVariables,
	getRequiredTenant,
	requireAuth,
	requireTenant,
	requireTenantRole,
} from "../../auth/tenant-context.js";
import { AppError } from "../../errors/app-error.js";
import {
	type CoLocatedRouteSecurity,
	defineRouteSecurity,
} from "../shared/route-security-metadata.js";
import { jsonValidator } from "../shared/schema-validator.js";
import {
	type AdminOrgRoutesOptions,
	withAdminOrgJson,
} from "./admin-festival-catalog.routes.js";

const BASE =
	"/organizations/:slug/admin/festivals/:festivalShortName/daily-room-assignments";
const ADJUDICATORS = `${BASE}/adjudicators` as const;
const ADJUDICATOR = `${ADJUDICATORS}/:adjudicatorId` as const;
const ROOM_DAY = `${BASE}/:date/:roomId` as const;
const CAPACITY = `${BASE}/capacity` as const;

function adminRoute(method: CoLocatedRouteSecurity["method"], path: string) {
	return defineRouteSecurity({
		method,
		path,
		authenticationClass: "admin",
		csrfRequired: false,
		browserAllowed: true,
	});
}

export const ADMIN_DAILY_ROOM_ASSIGNMENT_ROUTE_SECURITY = [
	adminRoute("GET", BASE),
	adminRoute("GET", CAPACITY),
	adminRoute("PUT", CAPACITY),
	adminRoute("POST", ADJUDICATORS),
	adminRoute("PUT", ADJUDICATOR),
	adminRoute("PUT", ROOM_DAY),
	adminRoute("DELETE", ROOM_DAY),
] as const;

export function buildAdminDailyRoomAssignmentRoutes({
	organizationService,
	authVerifier,
}: AdminOrgRoutesOptions) {
	const auth = requireAuth(authVerifier);
	const tenant = requireTenant(organizationService.repository);
	const admin = requireTenantRole(["Admin"]);
	const service = organizationService.dailyRoomAssignments;
	function requireCapacityService() {
		if (!organizationService.schedulingCapacity) {
			throw new AppError("Scheduling capacity is unavailable.", 503);
		}
		return organizationService.schedulingCapacity;
	}

	return new Hono<{ Variables: Partial<ApiVariables> }>()
		.get(BASE, auth, tenant, admin, (c) =>
			withAdminOrgJson(c, () =>
				service.getSchedule(
					getRequiredTenant(c).organization.id,
					c.req.param("festivalShortName"),
				),
			),
		)
		.get(CAPACITY, auth, tenant, admin, (c) =>
			withAdminOrgJson(c, () =>
				requireCapacityService().getCapacity(
					getRequiredTenant(c).organization.id,
					c.req.param("festivalShortName"),
				),
			),
		)
		.put(
			CAPACITY,
			auth,
			tenant,
			admin,
			jsonValidator(UpdateSchedulingCapacityConfigSchema),
			(c) =>
				withAdminOrgJson(c, () => {
					const { organization, identity } = getRequiredTenant(c);
					return requireCapacityService().saveCapacity(
						organization.id,
						c.req.param("festivalShortName"),
						{
							...c.req.valid("json"),
							actorUid: identity.uid,
						},
					);
				}),
		)
		.post(
			ADJUDICATORS,
			auth,
			tenant,
			admin,
			jsonValidator(SaveSchedulingAdjudicatorInputSchema),
			(c) =>
				withAdminOrgJson(
					c,
					() =>
						service.createAdjudicator(
							getRequiredTenant(c).organization.id,
							c.req.param("festivalShortName"),
							c.req.valid("json"),
						),
					201,
				),
		)
		.put(
			ADJUDICATOR,
			auth,
			tenant,
			admin,
			jsonValidator(SaveSchedulingAdjudicatorInputSchema),
			(c) =>
				withAdminOrgJson(c, () =>
					service.updateAdjudicator(
						getRequiredTenant(c).organization.id,
						c.req.param("festivalShortName"),
						c.req.param("adjudicatorId"),
						c.req.valid("json"),
					),
				),
		)
		.put(
			ROOM_DAY,
			auth,
			tenant,
			admin,
			jsonValidator(SaveDailyRoomAssignmentInputSchema),
			(c) =>
				withAdminOrgJson(c, () =>
					service.saveAssignment(
						getRequiredTenant(c).organization.id,
						c.req.param("festivalShortName"),
						c.req.param("date"),
						c.req.param("roomId"),
						c.req.valid("json"),
					),
				),
		)
		.delete(ROOM_DAY, auth, tenant, admin, (c) =>
			withAdminOrgJson(c, () =>
				service.deleteAssignment(
					getRequiredTenant(c).organization.id,
					c.req.param("festivalShortName"),
					c.req.param("date"),
					c.req.param("roomId"),
				),
			),
		);
}
