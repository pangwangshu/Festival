import { expect, it } from "bun:test";
import type {
	DailyRoomAssignmentsResponse,
	SchedulingAdjudicatorDto,
	SchedulingCapacityConfig,
	SchedulingCapacityResponse,
} from "@festival/common";
import { createApp } from "../src/app.js";
import type { AuthVerifier } from "../src/auth/types.js";
import {
	ClassRegistrationService,
	InMemoryClassRegistrationRepository,
} from "../src/domains/class-registration/index.js";
import { InMemoryOrganizationRepository } from "../src/repo/in-memory-organization-repository.js";
import type { OrganizationRepository } from "../src/repo/organization-repository.js";
import { PostgresOrganizationRepository } from "../src/repo/postgres-organization-repository.js";
import { PostgresRoomRepository } from "../src/rooms/postgres-room-repository.js";
import {
	InMemoryRoomRepository,
	type RoomRepository,
} from "../src/rooms/room-repository.js";
import { buildAdminDailyRoomAssignmentRoutes } from "../src/routes/admin-org/admin-daily-room-assignment.routes.js";
import type { DailyRoomAssignmentRepository } from "../src/scheduling/daily-room-assignment-repository.js";
import { PostgresDailyRoomAssignmentRepository } from "../src/scheduling/postgres-daily-room-assignment-repository.js";
import {
	InMemorySchedulingCapacityConfigRepository,
	PostgresSchedulingCapacityConfigRepository,
} from "../src/scheduling/scheduling-capacity-config-repository.js";
import { OrganizationService } from "../src/services/organization-service.js";
import { currentPostgresFixture } from "./postgres-test-fixture.js";

const postgresSchema = currentPostgresFixture("room_assignments");
const capacityPostgresSchema = currentPostgresFixture("capacity_revisions");
const integrationIt = process.env.POSTGRES_INTEGRATION_URL ? it : it.skip;
const authVerifier: AuthVerifier = {
	async verify(token) {
		return { uid: token, email: `${token}@example.com`, displayName: token };
	},
};

async function setup(
	repository: OrganizationRepository,
	rooms: RoomRepository,
) {
	const organization = await repository.createOrganization({
		name: "Festival",
		slug: "festival",
	});
	const admin = await repository.upsertUser({
		uid: "admin",
		email: "admin@example.com",
		displayName: "Admin",
	});
	await repository.createMembership({
		organizationId: organization.id,
		userId: admin.id,
		role: "Admin",
		origin: "creator",
	});
	const festival = await repository.createFestival({
		id: "festival-2027",
		organizationId: organization.id,
		code: "2027",
		shortName: "2027",
		name: "Festival 2027",
		startDate: "2027-03-31",
		endDate: "2027-04-02",
	});
	const scope = { organizationId: organization.id, festivalId: festival.id };
	const division = await repository.createDivision({
		organizationId: organization.id,
		displayName: "Piano",
		normalizedName: "piano",
	});
	const subtype = await repository.createRegistrationCatalogValue({
		organizationId: organization.id,
		kind: "class_subtype",
		displayName: "Solo",
		normalizedName: "solo",
	});
	const [firstRoom, secondRoom] = await Promise.all([
		rooms.createRoom({ ...scope, name: "Hall A", pianoConfigurations: [] }),
		rooms.createRoom({ ...scope, name: "Hall B", pianoConfigurations: [] }),
	]);
	const classes = await Promise.all(
		[1, 2].map((number) =>
			repository.createFestivalClassConfiguration({
				...scope,
				displayName: `Piano Solo ${number}`,
				classSubtypeId: subtype.id,
				divisionId: division.id,
				minimumAge: 8,
				maximumAge: 18,
				price: "50.00",
				maximumPerformancePieces: 2,
				performanceMinutes: 10,
				capacity: 20,
				isActive: true,
				shopifyProductGid: `gid://shopify/Product/${number}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${number}`,
			}),
		),
	);
	const base =
		"/organizations/festival/admin/festivals/2027/daily-room-assignments";
	function requests(
		assignments?: DailyRoomAssignmentRepository,
		capacity?: ConstructorParameters<typeof OrganizationService>[6],
	) {
		const app = buildAdminDailyRoomAssignmentRoutes({
			authVerifier,
			organizationService: new OrganizationService(
				repository,
				undefined,
				undefined,
				rooms,
				undefined,
				assignments,
				capacity,
			),
		});
		return (path = "", method = "GET", body?: unknown, token = "admin") =>
			app.request(base + path, {
				method,
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			});
	}
	return { requests, firstRoom, secondRoom, classes, scope, base };
}

it("manages festival room-days using authoritative dates, rooms and class qualifications", async () => {
	const { requests, firstRoom, secondRoom, classes } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const request = requests();
	expect((await request("", "GET", undefined, "outsider")).status).toBe(403);
	const initial: DailyRoomAssignmentsResponse = await (await request()).json();
	expect(initial.dates).toEqual(["2027-03-31", "2027-04-01", "2027-04-02"]);
	expect(initial.rooms.map(({ id }) => id)).toEqual(
		expect.arrayContaining([firstRoom.id, secondRoom.id]),
	);
	const create = await request("/adjudicators", "POST", {
		name: "Judge A",
		qualifiedClassIds: [classes[0].id],
	});
	expect(create.status).toBe(201);
	const adjudicator: SchedulingAdjudicatorDto = await create.json();
	const assignment = {
		adjudicatorId: adjudicator.id,
		classIds: [classes[0].id],
	};
	const cell = `/2027-03-31/${firstRoom.id}`;
	expect(
		(await request(`/2027-03-30/${firstRoom.id}`, "PUT", assignment)).status,
	).toBe(400);
	expect(
		(await request("/2027-03-31/unknown-room", "PUT", assignment)).status,
	).toBe(404);
	expect(
		(await request(cell, "PUT", { ...assignment, classIds: [classes[1].id] }))
			.status,
	).toBe(400);
	expect((await request(cell, "PUT", assignment)).status).toBe(200);
	expect((await request(cell, "PUT", assignment)).status).toBe(200);
	expect(
		(await request(`/2027-03-31/${secondRoom.id}`, "PUT", assignment)).status,
	).toBe(409);
	expect(
		(await request(`/2027-04-01/${secondRoom.id}`, "PUT", assignment)).status,
	).toBe(200);
	expect(
		(
			await request(`/adjudicators/${adjudicator.id}`, "PUT", {
				name: "Judge A",
				qualifiedClassIds: [classes[1].id],
			})
		).status,
	).toBe(409);
	expect(await (await request(cell, "DELETE")).json()).toEqual({
		deleted: true,
	});
	expect(await (await request(cell, "DELETE")).json()).toEqual({
		deleted: false,
	});
	const after: DailyRoomAssignmentsResponse = await (await request()).json();
	expect(after.assignments).toEqual([
		{ ...assignment, roomId: secondRoom.id, date: "2027-04-01" },
	]);
});

integrationIt(
	"persists room-days and rejects concurrent double-booking in PostgreSQL",
	async () => {
		const schema = await postgresSchema();
		const { requests, firstRoom, secondRoom, classes } = await setup(
			new PostgresOrganizationRepository(schema),
			new PostgresRoomRepository(schema),
		);
		const request = requests(new PostgresDailyRoomAssignmentRepository(schema));
		const create = await request("/adjudicators", "POST", {
			name: "Judge A",
			qualifiedClassIds: [classes[0].id],
		});
		expect(create.status).toBe(201);
		const adjudicator: SchedulingAdjudicatorDto = await create.json();
		const assignment = {
			adjudicatorId: adjudicator.id,
			classIds: [classes[0].id],
		};
		const saves = await Promise.all(
			[firstRoom.id, secondRoom.id].map((id) =>
				request(`/2027-03-31/${id}`, "PUT", assignment),
			),
		);
		expect(saves.map(({ status }) => status).sort()).toEqual([200, 409]);
		const freshRequest = requests(
			new PostgresDailyRoomAssignmentRepository(schema),
		);
		const after: DailyRoomAssignmentsResponse = await (
			await freshRequest()
		).json();
		expect(after.adjudicators).toEqual([adjudicator]);
		expect(after.assignments).toHaveLength(1);
		expect(after.assignments[0]).toMatchObject({
			...assignment,
			date: "2027-03-31",
		});
	},
);

it("persists festival defaults while preserving room-day overrides and validating effective intervals", async () => {
	const { requests, firstRoom, classes } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const request = requests(undefined, {
		registrations: { listSchedulingEligibleRegistrations: async () => [] },
	});
	const judge = (await (
		await request("/adjudicators", "POST", {
			name: "Judge",
			qualifiedClassIds: [classes[0].id],
		})
	).json()) as SchedulingAdjudicatorDto;
	for (const date of ["2027-03-31", "2027-04-01", "2027-04-02"]) {
		expect(
			(
				await request(`/${date}/${firstRoom.id}`, "PUT", {
					adjudicatorId: judge.id,
					classIds: [classes[0].id],
				})
			).status,
		).toBe(200);
	}
	const hours = {
		startTime: "09:00",
		endTime: "12:00",
		dayType: "half" as const,
		lunch: null,
		breaks: [{ startTime: "10:00", endTime: "10:10" }],
	};
	const legacy = {
		...hours,
		date: "2027-03-31",
		roomId: firstRoom.id,
		blockedIntervals: [],
		verifications: [],
	};
	let config: SchedulingCapacityConfig = { classRules: [], roomDays: [legacy] };
	expect(
		(
			await request("/capacity", "PUT", {
				expectedRevision: 0,
				config: { ...config, roomDays: [{ ...legacy, useDefaultHours: true }] },
			})
		).status,
	).toBe(400);
	expect(
		(await request("/capacity", "PUT", { expectedRevision: 0, config })).status,
	).toBe(200);
	config = {
		...config,
		defaultHours: { ...hours, endTime: "13:00" },
		roomDays: [
			legacy,
			{
				...legacy,
				date: "2027-04-01",
				useDefaultHours: true,
				blockedIntervals: [{ startTime: "11:00", endTime: "11:30" }],
			},
		],
	};
	const saved = await request("/capacity", "PUT", {
		expectedRevision: 1,
		config,
	});
	expect(saved.status).toBe(200);
	const response = (await (
		await request("/capacity")
	).json()) as SchedulingCapacityResponse;
	expect(response.config).toEqual(config);
	const row = (date: string) =>
		response.review.roomDays.find(
			(item) => item.date === date && item.roomId === firstRoom.id,
		);
	expect(row("2027-03-31")?.usableMinutes).toBe(170);
	expect(row("2027-04-01")?.usableMinutes).toBe(200);
	expect(row("2027-04-02")?.usableMinutes).toBe(230);
	const invalidDefault = await request("/capacity", "PUT", {
		expectedRevision: 2,
		config: { ...config, defaultHours: { ...hours, endTime: "10:00" } },
	});
	expect(invalidDefault.status).toBe(400);
	const invalidOverride = await request("/capacity", "PUT", {
		expectedRevision: 2,
		config: {
			...config,
			roomDays: config.roomDays.map((roomDay) =>
				roomDay.date === legacy.date
					? { ...roomDay, endTime: "10:00" }
					: roomDay,
			),
		},
	});
	expect(invalidOverride.status).toBe(400);
	const retained = (await (
		await request("/capacity")
	).json()) as SchedulingCapacityResponse;
	expect(retained.revision).toBe(2);
	expect(retained.config).toEqual(config);
	config = { ...config, defaultHours: { ...hours, endTime: "10:45" } };
	const changed = await request("/capacity", "PUT", {
		expectedRevision: 2,
		config,
	});
	expect(changed.status).toBe(200);
	const next = (await (
		await request("/capacity")
	).json()) as SchedulingCapacityResponse;
	expect(next.config.roomDays).toEqual(config.roomDays);
	expect(
		next.review.roomDays.find(
			(item) => item.date === legacy.date && item.roomId === firstRoom.id,
		)?.usableMinutes,
	).toBe(170);
	const inheritedWithConflict = next.review.roomDays.find(
		(item) => item.date === "2027-04-01" && item.roomId === firstRoom.id,
	);
	expect(inheritedWithConflict?.usableMinutes).toBe(0);
	expect(inheritedWithConflict?.issues).toContainEqual(
		expect.objectContaining({ code: "invalid-room-intervals" }),
	);
	expect(
		next.review.roomDays.find(
			(item) => item.date === "2027-04-02" && item.roomId === firstRoom.id,
		)?.usableMinutes,
	).toBe(95);
	expect(
		(
			await request("/capacity", "PUT", {
				expectedRevision: 3,
				config: { ...config, defaultHours: { ...hours, startTime: "25:00" } },
			})
		).status,
	).toBe(400);
});

it("keeps historical invalid hours editable without blocking other room-days", async () => {
	const { requests, firstRoom, scope } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const configRepository = new InMemorySchedulingCapacityConfigRepository();
	const request = requests(undefined, {
		configRepository,
		registrations: { listSchedulingEligibleRegistrations: async () => [] },
	});
	const hours = {
		startTime: "09:00",
		endTime: "10:00",
		dayType: "half" as const,
		lunch: null,
		breaks: [{ startTime: "10:00", endTime: "10:10" }],
	};
	const oldRoomDay = {
		...hours,
		date: "2027-03-31",
		roomId: firstRoom.id,
		blockedIntervals: [],
		verifications: [],
	};
	const original = {
		defaultHours: hours,
		classRules: [],
		roomDays: [oldRoomDay],
	};
	await configRepository.saveConfig(scope, {
		expectedRevision: 0,
		actorUid: "admin",
		config: original,
	});
	const unrelatedUpdate = await request("/capacity", "PUT", {
		expectedRevision: 1,
		config: {
			...original,
			roomDays: [
				oldRoomDay,
				{ ...oldRoomDay, date: "2027-04-01", endTime: "11:00" },
			],
		},
	});
	expect(unrelatedUpdate.status).toBe(200);
	const response = (await unrelatedUpdate.json()) as SchedulingCapacityResponse;
	expect(response.revision).toBe(2);
	expect(response.config.defaultHours).toEqual(hours);
	expect(response.config.roomDays[0]).toEqual(oldRoomDay);
});

it("previews proposed scheduling dates and section limits without changing the saved revision", async () => {
	const { requests, firstRoom, classes } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const request = requests(undefined, {
		registrations: { listSchedulingEligibleRegistrations: async () => [] },
	});
	const dates = ["2027-03-31", "2027-04-01", "2027-04-02"];
	const judge = (await (
		await request("/adjudicators", "POST", {
			name: "Judge",
			qualifiedClassIds: [classes[0].id],
		})
	).json()) as SchedulingAdjudicatorDto;
	for (const date of dates) {
		expect(
			(
				await request(`/${date}/${firstRoom.id}`, "PUT", {
					adjudicatorId: judge.id,
					classIds: [classes[0].id],
				})
			).status,
		).toBe(200);
	}
	const config: SchedulingCapacityConfig = {
		classRules: [
			{
				classId: classes[0].id,
				code: "PS.8-9",
				playingMinutes: 6,
				oralMinutes: 6,
				requiredPianoType: null,
				minimumPianoCount: 0,
				otherEquipment: "",
				allowTueWedSplit: false,
			},
		],
		roomDays: dates.map((date) => ({
			date,
			roomId: firstRoom.id,
			startTime: "09:00",
			endTime: "12:00",
			dayType: "half",
			lunch: null,
			breaks: [{ startTime: "10:00", endTime: "10:10" }],
			blockedIntervals: [],
			verifications: [],
		})),
	};
	const originalResponse = await request("/capacity", "PUT", {
		expectedRevision: 0,
		config,
	});
	expect(originalResponse.status).toBe(200);
	const original: SchedulingCapacityResponse = await originalResponse.json();
	expect(
		original.review.roomDays
			.filter(({ roomId }) => roomId === firstRoom.id)
			.map(({ date }) => date),
	).toEqual(dates);
	expect(original.classes).toContainEqual(
		expect.objectContaining({ id: classes[0].id, performanceMinutes: 10 }),
	);
	const proposed: SchedulingCapacityConfig = {
		...config,
		festivalDates: { startDate: dates[0], endDate: dates[1] },
		wednesdayDeadline: dates[0],
		classRules: [
			{ ...config.classRules[0], sectionLimits: { min: 1, max: 2 } },
		],
	};
	const update = { expectedRevision: 1, config: proposed };
	const previewResponse = await request("/capacity/preview", "POST", update);
	expect(previewResponse.status).toBe(200);
	const preview: SchedulingCapacityResponse = await previewResponse.json();
	expect(preview.revision).toBe(1);
	expect(preview.config).toEqual(proposed);
	expect(preview.schedule.dates).toEqual(dates);
	expect(
		preview.review.roomDays
			.filter(({ roomId }) => roomId === firstRoom.id)
			.map(({ date }) => date),
	).toEqual(dates.slice(0, 2));
	expect(preview.review.wednesdayDeadlineDate).toBe(dates[0]);
	expect(await (await request("/capacity")).json()).toEqual(original);
	const saveResponse = await request("/capacity", "PUT", update);
	expect(saveResponse.status).toBe(200);
	const saved: SchedulingCapacityResponse = await saveResponse.json();
	expect(saved).toEqual({ ...preview, revision: 2 });
	expect(await (await request("/capacity")).json()).toEqual(saved);
	expect(saved.config.roomDays).toHaveLength(3);
	expect((await request("/capacity/preview", "POST", update)).status).toBe(409);
	expect((await request("/capacity", "PUT", update)).status).toBe(409);
});

it("validates scheduling date scope, Wednesday and section limits for previews and saves", async () => {
	const { requests, classes } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const request = requests(undefined, {
		registrations: { listSchedulingEligibleRegistrations: async () => [] },
	});
	const config: SchedulingCapacityConfig = { classRules: [], roomDays: [] };
	const rule = {
		classId: classes[0].id,
		code: "PS.8-9",
		playingMinutes: 6,
		oralMinutes: 6,
		requiredPianoType: null,
		minimumPianoCount: 0,
		otherEquipment: "",
		allowTueWedSplit: false,
	};
	const invalidConfigs = [
		{
			...config,
			festivalDates: { startDate: "2027-03-30", endDate: "2027-04-01" },
		},
		{
			...config,
			festivalDates: { startDate: "2027-04-02", endDate: "2027-04-01" },
		},
		{ ...config, wednesdayDeadline: "2027-04-01" },
		{ ...config, wednesdayDeadline: "2027-03-24" },
		{ ...config, accompanistGapMinutes: 0 },
		{ ...config, transitionFormGapMinutes: 2.5 },
		{
			...config,
			classRules: [{ ...rule, maxSectionsPerPlacementGroup: -1 }],
		},
		{
			...config,
			festivalDates: { startDate: "2027-04-01", endDate: "2027-04-02" },
			wednesdayDeadline: "2027-03-31",
		},
		...[
			{ min: 0, max: 2 },
			{ min: 3, max: 2 },
			{ min: 1, max: 2.5 },
		].map((sectionLimits) => ({
			...config,
			classRules: [{ ...rule, sectionLimits }],
		})),
	];
	for (const invalid of invalidConfigs) {
		const update = { expectedRevision: 0, config: invalid };
		expect((await request("/capacity/preview", "POST", update)).status).toBe(
			400,
		);
		expect((await request("/capacity", "PUT", update)).status).toBe(400);
	}
	const unchanged: SchedulingCapacityResponse = await (
		await request("/capacity")
	).json();
	expect(unchanged.revision).toBe(0);
	expect(unchanged.config).toEqual(config);
});

it("previews and revisions generation settings without rewriting historical room hours", async () => {
	const { requests, firstRoom, secondRoom, classes } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const request = requests(undefined, {
		registrations: { listSchedulingEligibleRegistrations: async () => [] },
	});
	const judge = (await (
		await request("/adjudicators", "POST", {
			name: "Judge",
			qualifiedClassIds: [classes[0].id],
		})
	).json()) as SchedulingAdjudicatorDto;
	const date = "2027-03-31";
	const legacy: SchedulingCapacityConfig["roomDays"][number] = {
		date,
		roomId: firstRoom.id,
		startTime: "09:00",
		endTime: "13:00",
		dayType: "half",
		lunch: null,
		breaks: [{ startTime: "10:00", endTime: "10:10" }],
		blockedIntervals: [],
		verifications: [],
	};
	const config: SchedulingCapacityConfig = {
		classRules: [],
		roomDays: [legacy],
	};
	expect(
		(await request("/capacity", "PUT", { expectedRevision: 0, config })).status,
	).toBe(200);
	const old = (await (
		await request("/capacity")
	).json()) as SchedulingCapacityResponse;
	const window = {
		adjudicatorId: judge.id,
		startTime: "09:00",
		endTime: "11:00",
		classIds: [classes[0].id],
	};
	const roomDay = {
		...legacy,
		reservationWindows: {
			lunch: null,
			breaks: [{ startTime: "10:00", endTime: "10:20" }],
		},
		adjudicatorWindows: [
			window,
			{ ...window, startTime: "11:30", endTime: "13:00" },
		],
	};
	const proposed = {
		...config,
		accompanistGapMinutes: 9,
		transitionFormGapMinutes: 5,
		roomDays: [roomDay],
	};
	const body = { expectedRevision: 1, config: proposed };
	const previewResponse = await request("/capacity/preview", "POST", body);
	expect(previewResponse.status).toBe(200);
	const preview = (await previewResponse.json()) as SchedulingCapacityResponse;
	expect(preview.config).toEqual(proposed);
	expect(preview.revision).toBe(1);
	expect(await (await request("/capacity")).json()).toEqual(old);

	const invalidRoomDays = [
		[
			{
				...roomDay,
				adjudicatorWindows: [{ ...window, adjudicatorId: "unknown" }],
			},
		],
		[
			{
				...roomDay,
				adjudicatorWindows: [{ ...window, classIds: [classes[1].id] }],
			},
		],
		[
			{
				...roomDay,
				adjudicatorWindows: [window, { ...window, startTime: "10:00" }],
			},
		],
		[roomDay, { ...roomDay, roomId: secondRoom.id }],
		[{ ...roomDay, adjudicatorWindows: [{ ...window, startTime: "08:00" }] }],
		[
			{
				...roomDay,
				reservationWindows: {
					lunch: null,
					breaks: [{ startTime: "12:59", endTime: "12:59" }],
				},
			},
		],
	];
	for (const roomDays of invalidRoomDays) {
		const invalid = { ...body, config: { ...proposed, roomDays } };
		expect((await request("/capacity/preview", "POST", invalid)).status).toBe(
			400,
		);
		expect((await request("/capacity", "PUT", invalid)).status).toBe(400);
	}
	const savedResponse = await request("/capacity", "PUT", body);
	expect(savedResponse.status).toBe(200);
	const saved = (await savedResponse.json()) as SchedulingCapacityResponse;
	expect(saved).toEqual({ ...preview, revision: 2 });
	expect(await (await request("/capacity")).json()).toEqual(saved);
	expect((await request("/capacity/preview", "POST", body)).status).toBe(409);
	expect((await request("/capacity", "PUT", body)).status).toBe(409);
});

it("rejects direct room-day edits that make flexible reservations impossible", async () => {
	const { requests, firstRoom, secondRoom } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const request = requests(undefined, {
		registrations: { listSchedulingEligibleRegistrations: async () => [] },
	});
	const hours = {
		startTime: "09:00",
		endTime: "13:00",
		dayType: "half" as const,
		lunch: null,
		breaks: [],
		reservationWindows: {
			lunch: null,
			breaks: [{ startTime: "10:00", endTime: "10:20" }],
		},
	};
	const date = "2027-03-31";
	const override = {
		...hours,
		date,
		roomId: firstRoom.id,
		blockedIntervals: [{ startTime: "11:00", endTime: "11:30" }],
		verifications: [],
	};
	const inherited = {
		...override,
		roomId: secondRoom.id,
		useDefaultHours: true,
	};
	const config: SchedulingCapacityConfig = {
		defaultHours: hours,
		classRules: [],
		roomDays: [override, inherited],
	};
	expect(
		(await request("/capacity", "PUT", { expectedRevision: 0, config })).status,
	).toBe(200);
	for (const editedRoomId of [firstRoom.id, secondRoom.id]) {
		const proposed = {
			...config,
			roomDays: config.roomDays.map((row) =>
				row.roomId === editedRoomId
					? {
							...row,
							blockedIntervals: [{ startTime: "10:00", endTime: "10:30" }],
						}
					: row,
			),
		};
		const body = { expectedRevision: 1, config: proposed };
		expect((await request("/capacity/preview", "POST", body)).status).toBe(400);
		expect((await request("/capacity", "PUT", body)).status).toBe(400);
	}

	// Default-only changes historically surface conflicts in inheriting rooms
	// so staff can preview and repair them. The explicit room remains unchanged.
	const changedDefault = {
		...config,
		defaultHours: {
			...hours,
			reservationWindows: {
				lunch: null,
				breaks: [{ startTime: "11:00", endTime: "11:10" }],
			},
		},
	};
	const defaultBody = { expectedRevision: 1, config: changedDefault };
	const response = await request("/capacity/preview", "POST", defaultBody);
	expect(response.status).toBe(200);
	const preview: SchedulingCapacityResponse = await response.json();
	const inheritedReview = preview.review.roomDays.find(
		(row) => row.date === date && row.roomId === secondRoom.id,
	);
	expect(inheritedReview?.issues.map(({ code }) => code)).toContain(
		"invalid-room-intervals",
	);
	expect((await request("/capacity", "PUT", defaultBody)).status).toBe(200);

	const switchToDefault = {
		expectedRevision: 2,
		config: {
			...changedDefault,
			roomDays: [{ ...override, useDefaultHours: true }, inherited],
		},
	};
	expect(
		(await request("/capacity/preview", "POST", switchToDefault)).status,
	).toBe(400);
	expect((await request("/capacity", "PUT", switchToDefault)).status).toBe(400);
	const current: SchedulingCapacityResponse = await (
		await request("/capacity")
	).json();
	expect(current.revision).toBe(2);
	expect(current.config).toEqual(changedDefault);
});

it("allows unrelated revisions with stale eligible classes but rejects newly invalid window references", async () => {
	const repository = new InMemoryOrganizationRepository();
	const { requests, firstRoom, classes, scope } = await setup(
		repository,
		new InMemoryRoomRepository(),
	);
	const request = requests(undefined, {
		registrations: { listSchedulingEligibleRegistrations: async () => [] },
	});
	const judge = (await (
		await request("/adjudicators", "POST", {
			name: "Judge",
			qualifiedClassIds: [classes[0].id],
		})
	).json()) as SchedulingAdjudicatorDto;
	const window = {
		adjudicatorId: judge.id,
		startTime: "09:00",
		endTime: "12:00",
		classIds: [classes[0].id],
	};
	const roomDay = {
		date: "2027-03-31",
		roomId: firstRoom.id,
		startTime: "09:00",
		endTime: "12:00",
		dayType: "half" as const,
		lunch: null,
		breaks: [{ startTime: "10:00", endTime: "10:10" }],
		blockedIntervals: [],
		verifications: [],
		adjudicatorWindows: [window],
	};
	const config: SchedulingCapacityConfig = {
		classRules: [],
		roomDays: [roomDay],
	};
	expect(
		(await request("/capacity", "PUT", { expectedRevision: 0, config })).status,
	).toBe(200);
	await repository.updateFestivalClassConfiguration({
		...scope,
		id: classes[0].id,
		isActive: false,
	});
	const unrelated = { ...config, accompanistGapMinutes: 8 };
	const unrelatedBody = { expectedRevision: 1, config: unrelated };
	expect(
		(await request("/capacity/preview", "POST", unrelatedBody)).status,
	).toBe(200);
	expect((await request("/capacity", "PUT", unrelatedBody)).status).toBe(200);
	for (const classIds of [["unknown-class"], [classes[0].id, classes[1].id]]) {
		const proposed = {
			...unrelated,
			roomDays: [{ ...roomDay, adjudicatorWindows: [{ ...window, classIds }] }],
		};
		const body = { expectedRevision: 2, config: proposed };
		expect((await request("/capacity/preview", "POST", body)).status).toBe(400);
		expect((await request("/capacity", "PUT", body)).status).toBe(400);
	}
	const current: SchedulingCapacityResponse = await (
		await request("/capacity")
	).json();
	expect(current.revision).toBe(2);
	expect(current.config).toEqual(unrelated);
});

it("reviews confirmed demand and saved resources through the admin capacity API", async () => {
	const repository = new InMemoryOrganizationRepository();
	const roomRepository = new InMemoryRoomRepository();
	const { scope, classes, base } = await setup(repository, roomRepository);
	const [activeClass, inactiveClass] = classes;
	await repository.updateFestivalClassConfiguration({
		...scope,
		id: inactiveClass.id,
		isActive: false,
	});
	const room = await roomRepository.createRoom({
		...scope,
		name: "Piano Hall",
		pianoConfigurations: [{ pianoType: "grand", count: 1 }],
	});
	const registrationRepository = new InMemoryClassRegistrationRepository();
	for (const { id } of classes) {
		registrationRepository.registerClass(scope.organizationId, id, {
			festivalId: scope.festivalId,
			capacity: 20,
			collaborative: true,
		});
	}
	const registration = { ...scope, parentCustomerId: "parent-1" };
	const parent = { actorType: "parent", actorId: "parent-1" } as const;
	await registrationRepository.createDraft({
		...registration,
		festivalClassId: activeClass.id,
		childId: "draft-child",
		actor: parent,
	});
	await registrationRepository.createWaitlistRegistration({
		...registration,
		festivalClassId: inactiveClass.id,
		childId: "waitlisted-child",
		actor: parent,
	});
	for (const [index, { id }] of classes.entries()) {
		await registrationRepository.confirmVerifiedPayment({
			...registration,
			festivalClassId: id,
			childId: `paid-child-${index}`,
			shopifyOrderGid: `gid://shopify/Order/${index}`,
			shopifyOrderLineGid: `gid://shopify/LineItem/${index}`,
			paidAmountCents: 5000,
			paidCurrencyCode: "USD",
			actor: { actorType: "system", actorId: "webhook" },
		});
	}
	const { app } = await createApp({
		env: { port: 3000 },
		repository,
		roomRepository,
		authVerifier,
		classRegistrationRepository: registrationRepository,
	});
	function request(
		path: string,
		method = "GET",
		body?: unknown,
		token = "admin",
	) {
		return app.request(`/api${base}${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	}
	const judgeResponse = await request("/adjudicators", "POST", {
		name: "Piano Adjudicator",
		qualifiedClassIds: [activeClass.id],
	});
	expect(judgeResponse.status).toBe(201);
	const { id: adjudicatorId } =
		(await judgeResponse.json()) as SchedulingAdjudicatorDto;
	const date = "2027-03-31";
	expect(
		(
			await request(`/${date}/${room.id}`, "PUT", {
				adjudicatorId,
				classIds: [activeClass.id],
			})
		).status,
	).toBe(200);
	expect(
		(await request("/capacity", "GET", undefined, "outsider")).status,
	).toBe(403);
	const initialResponse = await request("/capacity");
	expect(initialResponse.status).toBe(200);
	const initial: SchedulingCapacityResponse = await initialResponse.json();
	expect(initial.revision).toBe(0);
	expect(initial.confirmedCounts).toEqual({
		[activeClass.id]: 1,
		[inactiveClass.id]: 1,
	});
	expect(initial.classes).toContainEqual(
		expect.objectContaining({ id: inactiveClass.id, isActive: false }),
	);
	expect(initial.schedule.classes.map(({ id }) => id)).toEqual([
		activeClass.id,
	]);
	expect(initial.schedule.assignments).toEqual([
		{ date, roomId: room.id, adjudicatorId, classIds: [activeClass.id] },
	]);

	const config: SchedulingCapacityConfig = {
		classRules: [
			{
				classId: activeClass.id,
				code: "PS.8-9",
				playingMinutes: 6,
				oralMinutes: 6,
				requiredPianoType: "grand",
				minimumPianoCount: 1,
				otherEquipment: "",
				allowTueWedSplit: false,
			},
		],
		roomDays: [
			{
				roomId: room.id,
				date,
				startTime: "09:00",
				endTime: "12:00",
				dayType: "half",
				lunch: null,
				breaks: [{ startTime: "10:00", endTime: "10:10" }],
				blockedIntervals: [],
				verifications: [],
			},
		],
	};
	expect(
		(
			await request(
				"/capacity/preview",
				"POST",
				{ expectedRevision: 0, config },
				"outsider",
			)
		).status,
	).toBe(403);
	const previewResponse = await request("/capacity/preview", "POST", {
		expectedRevision: 0,
		config,
	});
	expect(previewResponse.status).toBe(200);
	const preview: SchedulingCapacityResponse = await previewResponse.json();
	expect(preview.revision).toBe(0);
	expect(preview.config).toEqual(config);
	expect(await (await request("/capacity")).json()).toEqual(initial);
	const invalidRoomDate = {
		expectedRevision: 0,
		config: {
			...config,
			roomDays: [{ ...config.roomDays[0], date: "2027-03-29" }],
		},
	};
	expect((await request("/capacity", "PUT", invalidRoomDate)).status).toBe(400);
	expect(
		(await request("/capacity/preview", "POST", invalidRoomDate)).status,
	).toBe(400);
	const save = await request("/capacity", "PUT", {
		expectedRevision: 0,
		config,
	});
	expect(save.status).toBe(200);
	const saved: SchedulingCapacityResponse = await save.json();
	expect(saved.revision).toBe(1);
	expect(saved.review).toEqual(preview.review);
	expect(saved.config).toEqual(config);
	expect(saved.review.roomDays).toContainEqual(
		expect.objectContaining({ date, roomId: room.id, usableMinutes: 170 }),
	);
	expect(saved.review.classes).toContainEqual(
		expect.objectContaining({
			classId: activeClass.id,
			code: "PS.8-9",
			confirmedCount: 1,
			eligibleRoomDays: [],
			issues: expect.arrayContaining([
				expect.objectContaining({ code: "equipment-unverified" }),
			]),
		}),
	);
	expect(
		(await request("/capacity", "PUT", { expectedRevision: 0, config })).status,
	).toBe(409);
	expect(await (await request("/capacity")).json()).toEqual(saved);
});

integrationIt(
	"persists capacity revisions and rejects concurrent stale saves in PostgreSQL",
	async () => {
		const schema = await capacityPostgresSchema();
		const { requests, firstRoom, classes } = await setup(
			new PostgresOrganizationRepository(schema),
			new PostgresRoomRepository(schema),
		);
		const registrations = new ClassRegistrationService(
			new InMemoryClassRegistrationRepository(),
		);
		function createRequests() {
			return requests(new PostgresDailyRoomAssignmentRepository(schema), {
				registrations,
				configRepository: new PostgresSchedulingCapacityConfigRepository(
					schema,
				),
			});
		}
		const request = createRequests();
		const judgeResponse = await request("/adjudicators", "POST", {
			name: "Generation Adjudicator",
			qualifiedClassIds: [classes[0].id],
		});
		expect(judgeResponse.status).toBe(201);
		const judge: SchedulingAdjudicatorDto = await judgeResponse.json();
		const config: SchedulingCapacityConfig = {
			accompanistGapMinutes: 5,
			transitionFormGapMinutes: 9,
			festivalDates: { startDate: "2027-03-31", endDate: "2027-04-01" },
			wednesdayDeadline: "2027-03-31",
			classRules: [
				{
					classId: classes[0].id,
					code: "PS.8-9",
					playingMinutes: 6,
					oralMinutes: 6,
					maxSectionsPerPlacementGroup: 3,
					requiredPianoType: null,
					minimumPianoCount: 0,
					otherEquipment: "",
					allowTueWedSplit: false,
				},
			],
			roomDays: [
				{
					roomId: firstRoom.id,
					date: "2027-03-31",
					startTime: "09:00",
					endTime: "12:00",
					dayType: "half",
					lunch: null,
					breaks: [],
					reservationWindows: {
						lunch: null,
						breaks: [{ startTime: "10:00", endTime: "10:15" }],
					},
					adjudicatorWindows: [
						{
							adjudicatorId: judge.id,
							startTime: "09:00",
							endTime: "12:00",
							classIds: [classes[0].id],
						},
					],
					blockedIntervals: [],
					verifications: [],
				},
			],
		};
		const requestBody = { expectedRevision: 0, config };
		const previewResponse = await request(
			"/capacity/preview",
			"POST",
			requestBody,
		);
		expect(previewResponse.status).toBe(200);
		const preview: SchedulingCapacityResponse = await previewResponse.json();
		expect(preview.revision).toBe(0);
		expect(preview.config).toEqual(config);
		const before: SchedulingCapacityResponse = await (
			await createRequests()("/capacity")
		).json();
		expect(before.revision).toBe(0);
		expect(before.config).toEqual({ classRules: [], roomDays: [] });
		const saves = await Promise.all([
			request("/capacity", "PUT", requestBody),
			request("/capacity", "PUT", requestBody),
		]);
		expect(saves.map(({ status }) => status).sort()).toEqual([200, 409]);
		const freshRequest = createRequests();
		const saved: SchedulingCapacityResponse = await (
			await freshRequest("/capacity")
		).json();
		expect(saved.revision).toBe(1);
		expect(saved.config).toEqual(config);
	},
);
