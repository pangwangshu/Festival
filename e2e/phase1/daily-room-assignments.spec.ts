import { randomUUID } from "node:crypto";
import type { Locator } from "@playwright/test";
import { expect, isExternalTarget, signInAdmin, test } from "./helpers/fixtures.ts";

const orgPath = "/org/pafe-northwest";
const festival = "spring-2026";
const solo = "Junior Piano Solo (Ages 8-11)";
const concerto = "Senior Piano Concerto (Ages 12-18)";

test.skip(isExternalTarget(), "Requires the local admin session and catalog fixtures");

async function previewAndSave(editor: Locator, saveLabel: string) {
	await editor.getByRole("button", { name: "Preview capacity" }).click();
	await expect(editor.getByRole("heading", { name: "Capacity preview" })).toBeVisible();
	await editor.getByRole("button", { name: saveLabel }).click();
	await expect(editor).toBeHidden();
}

test("staff save and clear room-day assignments without double-booking an adjudicator", async ({
	page,
}) => {
	test.setTimeout(90_000);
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
	const editClass = page.getByRole("button", { name: "Edit class requirements" });
	const effectiveClassTable = page.getByRole("table", { name: "Effective class rules" });
	const effectiveSoloRow = effectiveClassTable.getByRole("row").filter({ hasText: solo });
	const publishedMinutes = await effectiveSoloRow.getByRole("cell").first().textContent();
	await editClass.click();
	const classEditor = page.getByRole("dialog", { name: solo, exact: true });
	const classCode = classEditor.getByLabel("Scheduling class code");
	const playingMinutes = classEditor.getByLabel("Playing minutes per entry");
	const oralMinutes = classEditor.getByLabel("Oral adjudication minutes per entry");
	const saveClass = classEditor.getByRole("button", { name: "Save class requirements" });
	await classCode.fill("PS.8-9");
	await expect(playingMinutes).toHaveValue("6");
	await playingMinutes.fill("9");
	await oralMinutes.fill("7");
	await classEditor.getByLabel("Required piano type").selectOption("grand");
	await classEditor.getByLabel("Other instrument and room requirements").fill("Music stand");
	await expect(saveClass).toHaveCount(0);
	await classEditor.getByRole("button", { name: "Preview capacity" }).click();
	const previewSoloRow = classEditor.getByRole("table", { name: "Effective class rules" }).getByRole("row").filter({ hasText: solo });
	await expect(previewSoloRow).toContainText("2–4");
	await expect(previewSoloRow).toContainText("Default");
	await expect(previewSoloRow).toContainText("Up to 2 sections");
	await classEditor.getByRole("button", { name: "Back to edit" }).click();
	await playingMinutes.fill("11");
	const minSectionSize = classEditor.getByLabel("Minimum entries per section");
	const maxSectionSize = classEditor.getByLabel("Maximum entries per section");
	await expect(minSectionSize).toHaveValue("2");
	await expect(maxSectionSize).toHaveValue("3");
	await classEditor.getByRole("checkbox", { name: "Override default section limits" }).check();
	await minSectionSize.fill("3");
	await maxSectionSize.fill("5");
	await playingMinutes.fill("9");
	await classEditor.getByLabel("Placement group size").selectOption("limit");
	await classEditor.getByLabel("Maximum sections per placement group").fill("3");
	await expect(minSectionSize).toHaveValue("3");
	await expect(maxSectionSize).toHaveValue("5");
	await expect(saveClass).toHaveCount(0);
	await classEditor.getByRole("button", { name: "Preview capacity" }).click();
	await expect(previewSoloRow).toContainText("3–5");
	await expect(previewSoloRow).toContainText("Override");
	await expect(previewSoloRow).toContainText("Up to 3 sections");
	await expect(previewSoloRow.getByRole("cell").first()).toHaveText(publishedMinutes ?? "");
	await saveClass.click();
	await expect(classEditor).toBeHidden();
	await expect(effectiveSoloRow).toContainText("3–5");
	await expect(effectiveSoloRow.getByRole("cell").first()).toHaveText(publishedMinutes ?? "");

	await editClass.click();
	await classCode.press("End");
	await classCode.press("Space");
	await expect(playingMinutes).toHaveValue("9");
	await expect(oralMinutes).toHaveValue("7");
	await classCode.clear();
	await classCode.pressSequentially("ps.8-9 ");
	await expect(playingMinutes).toHaveValue("9");
	await expect(oralMinutes).toHaveValue("7");
	await expect(minSectionSize).toHaveValue("3");
	await expect(maxSectionSize).toHaveValue("5");
	await previewAndSave(classEditor, "Save class requirements");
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
	const reservation = capacityEditor.getByRole("group", { name: "Break (10 minutes)" });
	await reservation.getByLabel("Earliest start").fill("10:00");
	await reservation.getByLabel("Latest start").fill("10:10");
	await capacityEditor.getByRole("checkbox", { name: "Override daily assignment with timed adjudicator windows" }).check();
	const window = capacityEditor.getByRole("group", { name: "Adjudicator window 1" });
	await expect(window.getByLabel("Adjudicator")).toHaveValue(await window.getByLabel("Adjudicator").getByRole("option", { name: adjudicator }).getAttribute("value") ?? "");
	await expect(window.getByRole("checkbox", { name: solo })).toBeChecked();
	await expect(window.getByRole("checkbox", { name: concerto })).toHaveCount(0);
	await capacityEditor.getByRole("button", { name: "Add adjudicator window" }).click();
	await window.getByRole("group", { name: "Availability" }).getByLabel("End time").fill("12:00");
	const secondWindow = capacityEditor.getByRole("group", { name: "Adjudicator window 2" });
	await secondWindow.getByLabel("Adjudicator").selectOption({ label: adjudicator });
	await secondWindow.getByRole("group", { name: "Availability" }).getByLabel("Start time").fill("12:00");
	await secondWindow.getByRole("group", { name: "Availability" }).getByLabel("End time").fill("13:00");
	await secondWindow.getByRole("checkbox", { name: solo }).check();
	await capacityEditor.getByRole("button", { name: "Add unavailable interval" }).click();
	await fillInterval("Unavailable interval 1", "11:00", "11:15");
	const verification = capacityEditor.getByRole("checkbox", { name: `Verify equipment for ${solo}` });
	await expect(capacityEditor.getByText("Recorded pianos: 1 grand.")).toBeVisible();
	await expect(capacityEditor.getByText("Music stand", { exact: false })).toBeVisible();
	await expect(verification).not.toBeChecked();
	const saveCapacity = capacityEditor.getByRole("button", { name: "Save hours and equipment" });
	await capacityEditor.getByRole("button", { name: "Preview capacity" }).click();
	const previewRoomRow = capacityEditor.getByRole("table", { name: "Daily room capacity" }).getByRole("row").filter({ hasText: mainHall }).filter({ hasText: firstDay });
	await expect(previewRoomRow.getByRole("cell", { name: "215", exact: true })).toBeVisible();
	await expect(previewRoomRow).toContainText("12:00–13:00");
	await expect(previewRoomRow).toContainText(solo);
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
	await defaultBreak.getByLabel("Earliest start").fill("10:00");
	await defaultBreak.getByLabel("Latest start").fill("10:10");
	await previewAndSave(defaultEditor, "Save default hours");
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
	await previewAndSave(inheritedEditor, "Save hours and equipment");
	await expect(inheritedEditor).toBeHidden();
	await expect(assignmentEditor.getByText("09:00–12:00 · Room-day override")).toBeVisible();
	await expect(editDailyHours).toBeFocused();
	await editDailyHours.click();
	await inheritedEditor.getByRole("group", { name: "Open hours" }).getByLabel("Start time").fill("");
	await inheritedEditor.getByRole("checkbox", { name: "Use festival default hours" }).check();
	await previewAndSave(inheritedEditor, "Save hours and equipment");
	await expect(inheritedEditor).toBeHidden();
	await assignmentEditor.getByRole("button", { name: "Cancel" }).click();
	await expect(inheritedRow.getByText("Festival default", { exact: false })).toBeVisible();

	const revision = page.getByText(/^Configuration revision \d+$/);
	const previousRevision = await revision.textContent();
	const editDates = page.getByRole("button", { name: "Edit scheduling dates and gaps" });
	const datesEditor = page.getByRole("dialog", { name: "Festival scheduling dates" });
	await editDates.click();
	const savedStart = await datesEditor.getByLabel("Scheduling start date").inputValue();
	const savedEnd = await datesEditor.getByLabel("Scheduling end date").inputValue();
	const savedDeadline = await datesEditor.getByLabel("Wednesday deadline").inputValue();
	const narrowDates = async () => {
		await datesEditor.getByLabel("Scheduling start date").fill(nextDay);
		await datesEditor.getByLabel("Scheduling end date").fill(nextDay);
		await datesEditor.getByLabel("Wednesday deadline").selectOption(nextDay);
	};
	await narrowDates();
	await datesEditor.getByRole("button", { name: "Preview capacity" }).click();
	await expect(datesEditor.getByRole("table", { name: "Daily room capacity" }).getByRole("row").filter({ hasText: firstDay })).toHaveCount(0);
	await datesEditor.getByRole("button", { name: "Cancel" }).click();
	await expect(revision).toHaveText(previousRevision ?? "");
	await expect(roomCapacityRow).toBeVisible();
	await editDates.click();
	await expect(datesEditor.getByLabel("Scheduling start date")).toHaveValue(savedStart);
	await expect(datesEditor.getByLabel("Scheduling end date")).toHaveValue(savedEnd);
	await narrowDates();
	await datesEditor.getByLabel("Accompanist gap (minutes)").fill("8");
	await datesEditor.getByLabel("Transition and staff form gap (minutes)").fill("9");
	await previewAndSave(datesEditor, "Save scheduling dates");
	await expect(datesEditor).toBeHidden();
	await expect(roomCapacityRow).toHaveCount(0);
	await expect(edit(mainHall, firstDay)).toHaveCount(0);
	await editDates.click();
	await expect(datesEditor.getByLabel("Accompanist gap (minutes)")).toHaveValue("8");
	await expect(datesEditor.getByLabel("Transition and staff form gap (minutes)")).toHaveValue("9");
	await datesEditor.getByRole("button", { name: "Use all festival dates" }).click();
	await datesEditor.getByLabel("Wednesday deadline").selectOption(savedDeadline);
	await previewAndSave(datesEditor, "Save scheduling dates");
	await expect(roomCapacityRow.getByText("09:00–13:00", { exact: false })).toBeVisible();
	await expect(edit(mainHall, firstDay)).toBeVisible();

	await editCapacity.click();
	await expect(verification).not.toBeChecked();
	await verification.check();
	await previewAndSave(capacityEditor, "Save hours and equipment");
	await expect(capacityEditor).toBeHidden();

	await page.reload();
	await expect(roomCapacityRow.getByRole("cell", { name: "215", exact: true })).toBeVisible();
	await classPicker.selectOption(soloId);
	await editClass.click();
	await expect(classCode).toHaveValue("PS.8-9");
	await expect(playingMinutes).toHaveValue("9");
	await expect(oralMinutes).toHaveValue("7");
	await expect(minSectionSize).toHaveValue("3");
	await expect(maxSectionSize).toHaveValue("5");
	await expect(classEditor.getByLabel("Maximum sections per placement group")).toHaveValue("3");
	await classCode.fill("PS.10-11");
	await expect(playingMinutes).toHaveValue("8");
	await expect(oralMinutes).toHaveValue("6");
	await classEditor.getByRole("button", { name: "Cancel" }).click();
	await editCapacity.click();
	await expect(verification).toBeChecked();
	await expect(capacityEditor.getByRole("group", { name: "Adjudicator window 2" })).toBeVisible();
	await capacityEditor.getByRole("checkbox", { name: "Override daily assignment with timed adjudicator windows" }).uncheck();
	await previewAndSave(capacityEditor, "Save hours and equipment");
	await expect(editCapacity).toBeFocused();
	await edit(mainHall, firstDay).click();
	await expect(assignmentEditor.getByRole("checkbox", { name: solo })).toBeChecked();
	await assignmentEditor.getByRole("button", { name: "Clear assignment" }).click();
	await expect(assign(mainHall, firstDay)).toBeVisible();
	await expect(assign(mainHall, firstDay)).toBeFocused();
	await expect(edit(recitalHall, nextDay)).toBeVisible();

	const concertoId = await classPicker
		.getByRole("option")
		.filter({ hasText: concerto })
		.getAttribute("value");
	if (!concertoId) throw new Error("The concerto class is missing from scheduling capacity.");
	const concertoEditor = page.getByRole("dialog", { name: concerto, exact: true });
	const earliestFinish = concertoEditor.getByLabel("Earliest finish date");
	const latestFinish = concertoEditor.getByLabel("Latest finish date");
	const openConcerto = async () => {
		await classPicker.selectOption(concertoId);
		await editClass.click();
	};
	await openConcerto();
	await concertoEditor.getByLabel("Scheduling class code").fill("PC.16-17");
	await expect(latestFinish).toHaveValue(nextDay);
	await earliestFinish.fill(nextDay);
	const thursday = "2026-11-12";
	await latestFinish.fill(thursday);
	await expect(concertoEditor.getByText(/confirmed entries require at least/)).toBeVisible();
	const split = concertoEditor.getByRole("checkbox", { name: "Allow this Concerto class to span Tuesday and Wednesday" });
	await split.check();
	await previewAndSave(concertoEditor, "Save class requirements");
	await expect(concertoEditor).toBeHidden();
	await expect(effectiveClassTable.getByRole("row").filter({ hasText: concerto })).toContainText("PC.16-17");

	await page.reload();
	await openConcerto();
	await expect(earliestFinish).toHaveValue(nextDay);
	await expect(latestFinish).toHaveValue(thursday);
	await expect(split).toBeChecked();
	await latestFinish.fill("");
	await previewAndSave(concertoEditor, "Save class requirements");
	await expect(concertoEditor).toBeHidden();

	await page.reload();
	await openConcerto();
	await expect(earliestFinish).toHaveValue(nextDay);
	await expect(latestFinish).toHaveValue("");
	await concertoEditor.getByRole("button", { name: "Cancel" }).click();

	// A second staff session previews the same revision, then receives a conflict
	// when trying to save after the first session has committed another edit.
	const stalePage = await page.context().newPage();
	try {
		await signInAdmin(stalePage);
		await stalePage.goto(page.url());
		const staleClassPicker = stalePage.getByRole("combobox", { name: "Class", exact: true });
		const staleEdit = stalePage.getByRole("button", { name: "Edit class requirements" });
		const staleEditor = stalePage.getByRole("dialog", { name: concerto, exact: true });
		await staleClassPicker.selectOption(concertoId);
		await staleEdit.click();
		await staleEditor.getByLabel("Oral adjudication minutes per entry").fill("12");
		await staleEditor.getByRole("button", { name: "Preview capacity" }).click();
		await expect(staleEditor.getByRole("heading", { name: "Capacity preview" })).toBeVisible();
		await openConcerto();
		await concertoEditor.getByLabel("Oral adjudication minutes per entry").fill("11");
		await previewAndSave(concertoEditor, "Save class requirements");
		await expect(concertoEditor).toBeHidden();
		await staleEditor.getByRole("button", { name: "Save class requirements" }).click();
		await expect(staleEditor.getByRole("alert")).toContainText("Capacity settings changed");
		await staleEditor.getByRole("button", { name: "Close" }).click();
		await staleEdit.click();
		await expect(staleEditor.getByLabel("Oral adjudication minutes per entry")).toHaveValue("11");
		await staleEditor.getByRole("button", { name: "Preview capacity" }).click();
		await expect(staleEditor.getByRole("heading", { name: "Capacity preview" })).toBeVisible();
		await staleEditor.getByRole("button", { name: "Cancel" }).click();
	} finally {
		await stalePage.close();
	}
});
