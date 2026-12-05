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
			await request("/capacity", "PUT", {
				expectedRevision: 0,
				config: {
					...config,
					roomDays: [{ ...config.roomDays[0], date: "2027-03-29" }],
				},
			})
		).status,
	).toBe(400);
	const save = await request("/capacity", "PUT", {
		expectedRevision: 0,
		config,
	});
	expect(save.status).toBe(200);
	const saved: SchedulingCapacityResponse = await save.json();
	expect(saved.revision).toBe(1);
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
		const { requests } = await setup(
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
		const config: SchedulingCapacityConfig = { classRules: [], roomDays: [] };
		const requestBody = { expectedRevision: 0, config };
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
