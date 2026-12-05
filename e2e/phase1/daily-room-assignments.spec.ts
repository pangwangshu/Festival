import { randomUUID } from "node:crypto";
import { expect, isExternalTarget, signInAdmin, test } from "./helpers/fixtures.ts";

const orgPath = "/org/pafe-northwest";
const festival = "spring-2026";
const solo = "Junior Piano Solo (Ages 8-11)";
const concerto = "Senior Piano Concerto (Ages 12-18)";

test.skip(isExternalTarget(), "Requires the local admin session and catalog fixtures");

test("staff save and clear room-day assignments without double-booking an adjudicator", async ({
	page,
}) => {
	await signInAdmin(page);
	await page.goto(`${orgPath}/admin/rooms`);
	await page.getByRole("combobox", { name: "Festival" }).selectOption(festival);
	const suffix = randomUUID().slice(0, 8);
	const rooms = [`Main Hall ${suffix}`, `Recital Hall ${suffix}`];
	for (const room of rooms) {
		await page.getByRole("textbox", { name: "Room name" }).fill(room);
		await page.getByRole("spinbutton", { name: "Grand pianos (optional)" }).fill("1");
		await page.getByRole("button", { name: "Create room" }).click();
		await expect(page.getByText(room, { exact: true })).toBeVisible();
	}

	const [mainHall, recitalHall] = rooms;
	await page.goto(`${orgPath}/festival/${festival}/admin`);
	await page.getByRole("button", { name: "Room assignments" }).click();
	const adjudicator = `Piano adjudicator ${suffix}`;
	await page.getByRole("button", { name: "Add adjudicator" }).click();
	const rosterEditor = page.getByRole("dialog", { name: "Add adjudicator" });
	await rosterEditor.getByRole("textbox", { name: "Name", exact: true }).fill(adjudicator);
	await rosterEditor.getByRole("checkbox", { name: solo }).check();
	await rosterEditor.getByRole("button", { name: "Save adjudicator" }).click();
	await expect(rosterEditor).toBeHidden();

	const firstDay = "2026-11-10";
	const nextDay = "2026-11-11";
	const assignmentEditor = page.getByRole("dialog", { name: /Room assignments for/ });
	const judge = assignmentEditor.getByRole("combobox", { name: "Adjudicator" });
	const assign = (room: string, date: string) =>
		page.getByRole("button", { name: `Assign ${room} on ${date}`, exact: true });
	const edit = (room: string, date: string) =>
		page.getByRole("button", { name: `Edit ${room} on ${date}: ${adjudicator}`, exact: true });
	await assign(mainHall, firstDay).click();
	await judge.selectOption({ label: adjudicator });
	await expect(assignmentEditor.getByRole("checkbox", { name: concerto })).toHaveCount(0);
	await assignmentEditor.getByRole("checkbox", { name: solo }).check();
	await assignmentEditor.getByRole("button", { name: "Save assignment" }).click();
	await expect(edit(mainHall, firstDay)).toBeVisible();
	await expect(edit(mainHall, firstDay)).toBeFocused();

	await assign(recitalHall, firstDay).click();
	await expect(judge.getByRole("option", { name: new RegExp(adjudicator) })).toBeDisabled();
	await page.keyboard.press("Escape");
	await assign(recitalHall, nextDay).click();
	await judge.selectOption({ label: adjudicator });
	await assignmentEditor.getByRole("checkbox", { name: solo }).check();
	await assignmentEditor.getByRole("button", { name: "Save assignment" }).click();
	await expect(edit(recitalHall, nextDay)).toBeVisible();

	const capacityTable = page.getByRole("table", { name: "Daily room capacity" });
	const roomCapacityRow = capacityTable
		.getByRole("row")
		.filter({ hasText: mainHall })
		.filter({ hasText: firstDay });
	await expect(roomCapacityRow.getByText("Enter room hours", { exact: false })).toBeVisible();
	const classPicker = page.getByRole("combobox", { name: "Class", exact: true });
	const soloId = await classPicker.getByRole("option").filter({ hasText: solo }).getAttribute("value");
	if (!soloId) throw new Error("The solo class is missing from scheduling capacity.");
	await classPicker.selectOption(soloId);
	await page.getByRole("button", { name: "Edit class requirements" }).click();
	const classEditor = page.getByRole("dialog", { name: solo, exact: true });
	await classEditor.getByLabel("Scheduling class code").fill("PS.8-9");
	await expect(classEditor.getByLabel("Playing minutes per entry")).toHaveValue("6");
	await classEditor.getByLabel("Required piano type").selectOption("grand");
	await classEditor.getByLabel("Other instrument and room requirements").fill("Music stand");
	await classEditor.getByRole("button", { name: "Save class requirements" }).click();
	await expect(classEditor).toBeHidden();

	const editCapacity = roomCapacityRow.getByRole("button", { name: /Edit hours and equipment/ });
	const capacityEditor = page.getByRole("dialog", { name: `${mainHall} · ${firstDay}` });
	await editCapacity.click();
	await capacityEditor.getByLabel("Day type").selectOption("half");
	const fillInterval = async (groupName: string, start: string, end: string) => {
		const group = capacityEditor.getByRole("group", { name: groupName, exact: true });
		await group.getByLabel("Start time").fill(start);
		await group.getByLabel("End time").fill(end);
	};
	await fillInterval("Open hours", "09:00", "13:00");
	await fillInterval("Break (10 minutes)", "10:00", "10:10");
	await capacityEditor.getByRole("button", { name: "Add unavailable interval" }).click();
	await fillInterval("Unavailable interval 1", "11:00", "11:15");
	const verification = capacityEditor.getByRole("checkbox", { name: `Verify equipment for ${solo}` });
	await expect(capacityEditor.getByText("Recorded pianos: 1 grand.")).toBeVisible();
	await expect(capacityEditor.getByText("Music stand", { exact: false })).toBeVisible();
	await expect(verification).not.toBeChecked();
	const saveCapacity = capacityEditor.getByRole("button", { name: "Save hours and equipment" });
	await saveCapacity.click();
	await expect(capacityEditor).toBeHidden();
	await expect(editCapacity).toBeFocused();
	await expect(roomCapacityRow.getByRole("cell", { name: "215", exact: true })).toBeVisible();
	await expect(roomCapacityRow.getByText("09:00–13:00", { exact: false })).toBeVisible();

	const inheritedRow = capacityTable.getByRole("row")
		.filter({ hasText: recitalHall }).filter({ hasText: nextDay });
	const defaultEditor = page.getByRole("dialog", { name: "Festival default daily hours" });
	await page.getByRole("button", { name: "Edit festival default hours" }).click();
	await defaultEditor.getByLabel("Day type").selectOption("half");
	const defaultHours = defaultEditor.getByRole("group", { name: "Open hours" });
	await defaultHours.getByLabel("Start time").fill("08:00");
	await defaultHours.getByLabel("End time").fill("12:00");
	const defaultBreak = defaultEditor.getByRole("group", { name: "Break (10 minutes)" });
	await defaultBreak.getByLabel("Start time").fill("10:00");
	await defaultBreak.getByLabel("End time").fill("10:10");
	await defaultEditor.getByRole("button", { name: "Save default hours" }).click();
	await expect(inheritedRow.getByText("Festival default", { exact: false })).toBeVisible();
	await expect(inheritedRow.getByText("08:00–12:00", { exact: false })).toBeVisible();
	await expect(roomCapacityRow.getByText("Room-day override", { exact: false })).toBeVisible();
	await expect(roomCapacityRow.getByText("09:00–13:00", { exact: false })).toBeVisible();
	await expect(edit(recitalHall, nextDay)).toContainText("08:00–12:00 · Festival default");
	await expect(edit(mainHall, firstDay)).toContainText("09:00–13:00 · Room-day override");
	const inheritedEditor = page.getByRole("dialog", { name: `${recitalHall} · ${nextDay}` });
	await edit(recitalHall, nextDay).click();
	const editDailyHours = assignmentEditor.getByRole("button", { name: "Edit daily hours" });
	await editDailyHours.click();
	await expect(inheritedEditor.getByRole("checkbox", { name: "Use festival default hours" })).toBeChecked();
	await inheritedEditor.getByRole("checkbox", { name: "Use festival default hours" }).uncheck();
	await inheritedEditor.getByRole("group", { name: "Open hours" }).getByLabel("Start time").fill("09:00");
	await inheritedEditor.getByRole("button", { name: "Save hours and equipment" }).click();
	await expect(inheritedEditor).toBeHidden();
	await expect(assignmentEditor.getByText("09:00–12:00 · Room-day override")).toBeVisible();
	await expect(editDailyHours).toBeFocused();
	await editDailyHours.click();
	await inheritedEditor.getByRole("group", { name: "Open hours" }).getByLabel("Start time").fill("");
	await inheritedEditor.getByRole("checkbox", { name: "Use festival default hours" }).check();
	await inheritedEditor.getByRole("button", { name: "Save hours and equipment" }).click();
	await expect(inheritedEditor).toBeHidden();
	await assignmentEditor.getByRole("button", { name: "Cancel" }).click();
	await expect(inheritedRow.getByText("Festival default", { exact: false })).toBeVisible();

	await editCapacity.click();
	await expect(verification).not.toBeChecked();
	await verification.check();
	await saveCapacity.click();
	await expect(capacityEditor).toBeHidden();

	await page.reload();
	await expect(roomCapacityRow.getByRole("cell", { name: "215", exact: true })).toBeVisible();
	await editCapacity.click();
	await expect(verification).toBeChecked();
	await capacityEditor.getByRole("button", { name: "Cancel" }).click();
	await expect(editCapacity).toBeFocused();
	await edit(mainHall, firstDay).click();
	await expect(assignmentEditor.getByRole("checkbox", { name: solo })).toBeChecked();
	await assignmentEditor.getByRole("button", { name: "Clear assignment" }).click();
	await expect(assign(mainHall, firstDay)).toBeVisible();
	await expect(assign(mainHall, firstDay)).toBeFocused();
	await expect(edit(recitalHall, nextDay)).toBeVisible();
});
