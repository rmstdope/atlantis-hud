import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readAlhExport, readAtlaClientMap, readReport } from "@atlantis/fixtures";
import {
  clearGames,
  createGame,
  importReport,
  STANDARD_TURN,
  turnInHeader
} from "./gameSetup";

/**
 * Exporting part of the map as a file an ally can read.
 *
 * The walk that matters end to end: the file only exists once the core, both adapters, the dialog
 * and the download have all agreed, and nothing below the shell can tell whether the browser ever
 * received one. The Shift+drag is here for the same reason - a pointer gesture is the one part of
 * the feature no unit test in this repository can reach.
 */

const TURN_71 = readReport("g7f95t71");
/** An ally's report for the same turn, which raises the *other* question a dropped file can raise. */
const ALLY_REPORT = readReport("g8f73t71");
/** A map written by AtlaClient, another Atlantis client: 83 hexes stamped over eleven turns. */
const ATLACLIENT_MAP = readAtlaClientMap("t16");
/** A map written by Atlantis Little Helper: two hexes under no header and no turn (gh-2064). */
const ALH_MAP = readAlhExport();
/** A report from another game, whose map holds neither of the ALH map's hexes. */
const G5_TURN = readReport("g5f21t25");


/**
 * Drags an export rectangle across the open map.
 *
 * It starts near the top of the canvas because the panels float over the lower half, and a press
 * that landed under one would be delivered to the panel rather than to the map. Where it ends does
 * not matter in the same way: the drag is followed on the window, so it can finish behind a panel.
 *
 * The span reaches most of the way across, which is what puts known hexes inside it - the view
 * opens framed on everything the faction has seen, so a small rectangle in one corner of it can
 * easily hold nothing but unexplored ground.
 */
async function dragRectangle(page: Page) {
  const canvas = await page.getByTestId("map-canvas").boundingBox();
  expect(canvas).not.toBeNull();
  const from = { x: canvas!.x + 30, y: canvas!.y + 20 };
  const to = { x: canvas!.x + canvas!.width - 30, y: canvas!.y + canvas!.height - 30 };

  await page.keyboard.down("Shift");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(page.getByTestId("map-marquee")).toBeVisible();
  await page.mouse.up();
  await page.keyboard.up("Shift");
}

/** Opens the map export from the header, which is one press inside the Export menu. */
async function openMapExport(page: Page) {
  await page.getByTestId("export-menu").click();
  await page.getByTestId("export-map").click();
}

/** Saves whatever the export downloads and hands back its text. */
async function exportAndRead(page: Page, testInfo: { outputPath: (name: string) => string }) {
  const downloading = page.waitForEvent("download");
  await page.getByTestId("map-export-confirm").click();
  const download = await downloading;
  const path = testInfo.outputPath("map-export.txt");
  await download.saveAs(path);
  return { text: readFileSync(path, "utf8"), name: download.suggestedFilename() };
}

test("exports the whole known map when nothing was selected", async ({ page }, testInfo) => {
  await clearGames(page);
  await createGame(page, "Export game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await openMapExport(page);
  await expect(page.getByTestId("map-export-panel")).toBeVisible();
  // Said in words rather than as four coordinates the player would have to read back.
  await expect(page.getByTestId("map-export-area")).toHaveText(
    "The entire known map on this level."
  );
  await expect(page.getByTestId("map-export-summary")).toContainText("regions will be exported");

  const { text, name } = await exportAndRead(page, testInfo);

  expect(name).toBe(`map-turn-${STANDARD_TURN}-level-1.txt`);
  expect(text).toContain("Atlantis Report For:");
  expect(text).toContain("Borg TNG (95)");
  expect(text).toContain("mountain (7,53) in Inhead");
  expect(text).toContain("North : mountain (7,51) in Inhead.");

  // The dialog closes behind the export rather than being replaced by another one.
  await expect(page.getByTestId("map-export-panel")).toHaveCount(0);
});

test("exports only the area a shift-drag selected", async ({ page }, testInfo) => {
  await clearGames(page);
  await createGame(page, "Export game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await dragRectangle(page);
  await expect(page.getByTestId("map-export-panel")).toBeVisible();

  const area = await page.getByTestId("map-export-area").textContent();
  const corners = [...(area ?? "").matchAll(/\((-?\d+),(-?\d+)\)/g)].map((match) => [
    Number(match[1]),
    Number(match[2])
  ]);
  expect(corners).toHaveLength(2);
  // An area, not a hex: the drag crossed several columns and rows, and it is stated the way the
  // game writes a coordinate rather than as four editable numbers.
  expect(corners[1][0]).toBeGreaterThan(corners[0][0]);
  expect(corners[1][1]).toBeGreaterThan(corners[0][1]);

  const { text } = await exportAndRead(page, testInfo);
  expect(text).toContain(
    `; level 1, hexes (${corners[0][0]},${corners[0][1]}) to (${corners[1][0]},${corners[1][1]})`
  );
});

test("leaves out the content the player unticks", async ({ page }, testInfo) => {
  await clearGames(page);
  await createGame(page, "Export game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await openMapExport(page);
  await page.getByTestId("map-export-units").uncheck();
  await page.getByTestId("map-export-structures").uncheck();

  const { text } = await exportAndRead(page, testInfo);

  expect(text).toContain("; structures: no, units: no, advanced resources: yes");
  expect(text).toContain("mountain (7,53) in Inhead");
  // The hex holds both in the fixture, so their absence is the toggles working rather than an
  // empty region.
  expect(text).not.toContain("Cartographers HQ");
  expect(text).not.toContain("(18642)");
  expect(text).toContain("Products:");
});

/**
 * The round trip, through the application's own front door.
 *
 * The one test that catches a marker the shell does not recognise: a map export that is not
 * recognised parses perfectly well as a report, so it takes the report path and replaces the turn
 * on screen with a file that has no orders template, no faction status and no events. Nothing else
 * in this repository compares the Rust `MAP_EXPORT_MARKER` with the TypeScript one - they are two
 * string literals in two languages - so this walk is the check between them.
 */
test("re-imports its own export as a map, and leaves the turn alone", async ({ page }, testInfo) => {
  await clearGames(page);
  await createGame(page, "Export game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await openMapExport(page);
  const { text, name } = await exportAndRead(page, testInfo);

  await importReport(page, name, text);

  // A prompt, never a load: the file is a map and the player is asked before anything is written.
  const prompt = page.getByTestId("map-export-prompt");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("is a map export from your own faction");
  await expect(page.getByTestId("map-export-add")).toBeFocused();

  await page.getByTestId("map-export-add").click();

  // Every hex of it came out of the map it is being added back to, so nothing is new.
  await expect(page.getByTestId("import-status")).toContainText(
    "nothing added — your map already had all of it"
  );
  await expect(page.getByTestId("map-export-prompt")).toHaveCount(0);

  // The turn on screen survived, faction and all - which is the whole point of the bead.
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
});

/**
 * The same file among several, which is the path that used to lose a turn.
 *
 * A batch asks nothing by design, and a map export from the viewer's own faction was classified by
 * faction alone - so it took the batch's `import` step and `commitTurn` replaced the stored report
 * for that turn with a file that has no orders template, no faction status and no events. The last
 * two assertions are the bead: the turn on screen, and a unit of it still there.
 */
test("adds a map export handed over in a batch, and keeps the turn it came with", async ({
  page
}, testInfo) => {
  await clearGames(page);
  await createGame(page, "Export game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await openMapExport(page);
  const { text, name } = await exportAndRead(page, testInfo);

  // Both files at once: the turn report and the map export written from it.
  await page.setInputFiles('input[type="file"]', [
    { name: "turn-71.rep", mimeType: "text/plain", buffer: Buffer.from(TURN_71, "utf8") },
    { name, mimeType: "text/plain", buffer: Buffer.from(text, "utf8") }
  ]);

  // A batch asks nothing, the map export included.
  await expect(page.getByTestId("map-export-prompt")).toHaveCount(0);

  const dialog = page.getByTestId("import-summary");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Imported 1 turn for Borg TNG (95).");
  // Every hex of it came out of the map it is being added back to, so nothing is new - and the
  // headline says so instead of reading "Nothing was imported."
  await expect(dialog).toContainText(
    "Nothing added to your map — the map export held nothing new."
  );
  await expect(dialog).toContainText(`Turn ${STANDARD_TURN} is on screen.`);
  await expect(dialog).toContainText(`${name} — map export, nothing new to your map`);

  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // The turn survived the batch, faction and all.
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");

  // And the stored report is still the real one. The faction's allowances come from the report's
  // faction status, which a map export does not carry at all - so this is empty exactly when the
  // map export was committed as the turn, which is the loss this walk exists to catch.
  await page.getByTestId("faction-chip").click();
  await expect(page.getByTestId("faction-panel-body")).toContainText("Allowances");
  await expect(page.getByTestId("faction-panel-body")).toContainText("Mages");
});

test("cancels a map export without writing anything", async ({ page }, testInfo) => {
  await clearGames(page);
  await createGame(page, "Export game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await openMapExport(page);
  const { text, name } = await exportAndRead(page, testInfo);

  await importReport(page, name, text);
  await expect(page.getByTestId("map-export-prompt")).toBeVisible();

  await page.getByTestId("map-export-cancel").click();

  await expect(page.getByTestId("map-export-prompt")).toHaveCount(0);
  await expect(page.getByTestId("import-status")).not.toContainText("added to your map");
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
});

/**
 * Only one question is ever on screen, whichever two of the three are involved.
 *
 * The three prompts render on independent state and each registers its own document-level Escape
 * handler, so a pair left stacked would answer one Escape twice. `busy` is released as soon as a
 * prompt opens - deliberately, so the Import control the player would have to use is not dead - so
 * a second file really can arrive on top of a first question.
 */
test("a map export replaces a question already on screen, and is replaced by one", async ({
  page
}, testInfo) => {
  await clearGames(page);
  await createGame(page, "Export game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await openMapExport(page);
  const { text, name } = await exportAndRead(page, testInfo);

  // An ally's report first, then the map export on top of it.
  await importReport(page, "turn-71-f73.rep", ALLY_REPORT);
  await expect(page.getByTestId("foreign-report-prompt")).toBeVisible();

  await importReport(page, name, text);

  await expect(page.getByTestId("map-export-prompt")).toBeVisible();
  await expect(page.getByTestId("foreign-report-prompt")).toHaveCount(0);

  // And the other way about.
  await importReport(page, "turn-71-f73.rep", ALLY_REPORT);

  await expect(page.getByTestId("foreign-report-prompt")).toBeVisible();
  await expect(page.getByTestId("map-export-prompt")).toHaveCount(0);
});

/**
 * A map from another client entirely, through the same front door.
 *
 * The one walk that proves the whole chain for a foreign file: the shell recognises it by the turn
 * stamps alone, the core plans it as a map rather than a turn, its hexes land at the turn each was
 * actually seen, and the turn on screen survives. Nothing else compares the TypeScript stamp
 * pattern with the Rust one - they are two literals in two languages - so this walk is the check
 * between them, exactly as the round trip above is for our own marker.
 */
test("imports a map exported by AtlaClient", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "AtlaClient game");
  await importReport(page, "turn-71.rep", TURN_71);
  await expect(page.getByTestId("import-status")).toContainText("region");

  // Through the file input, which is what the Import button opens: the picker's `accept` filter is
  // gone, and AtlaClient names its exports after the turn number and nothing else.
  await page.setInputFiles('input[type="file"]', [
    {
      name: "atlaclient-map.16",
      mimeType: "text/plain",
      buffer: Buffer.from(ATLACLIENT_MAP, "utf8")
    }
  ]);

  const prompt = page.getByTestId("map-export-prompt");
  await expect(prompt).toBeVisible();
  // turn-literal: the stamps AtlaClient wrote into its export, not a reading of a report's date
  await expect(prompt).toContainText("is a map exported from AtlaClient on turn 16");
  // turn-literal: as above
  await expect(prompt).toContainText("29 are older, back to turn 5");

  await page.getByTestId("map-export-add").click();

  await expect(page.getByTestId("import-status")).toContainText(/\d+ hexes added to your map/);
  await expect(page.getByTestId("map-export-prompt")).toHaveCount(0);

  // The turn on screen survived, faction and all.
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");

  // Where the hexes came from, answerable after a reload. The browser adapter files an AtlaClient
  // map under a reserved id rather than a faction number - this is the only place that identity is
  // asserted on the web path - and the row names the source alone, with no `(atlaclient)` suffix.
  await page.getByTestId("merged-factions-chip").click();
  const mergedPanel = page.getByTestId("merged-factions");
  // turn-literal: the export's own stamp
  await expect(mergedPanel).toContainText("AtlaClient, turn 16");
  await expect(mergedPanel).not.toContainText("(atlaclient)");
  await page.keyboard.press("Escape");

  // A second import of the same file adds nothing: every hex is already known, at least as new.
  await page.setInputFiles('input[type="file"]', [
    {
      name: "atlaclient-map.16",
      mimeType: "text/plain",
      buffer: Buffer.from(ATLACLIENT_MAP, "utf8")
    }
  ]);
  await expect(page.getByTestId("map-export-prompt")).toBeVisible();
  await page.getByTestId("map-export-add").click();
  await expect(page.getByTestId("import-status")).toContainText(
    "nothing added — your map already had all of it"
  );
});

/**
 * gh-2064: a map exported by Atlantis Little Helper names no faction and no turn, and was refused
 * with "the report does not name its faction". It is added instead, every hex as turn 0, and the
 * merged-reports panel names the client. The recogniser is a TypeScript test and a Rust one over
 * the same parse; this walk is what proves the two agree.
 */
test("imports a map exported by Atlantis Little Helper", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "ALH game");
  await importReport(page, "turn.rep", G5_TURN);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await page.setInputFiles('input[type="file"]', [
    { name: "map.0612", mimeType: "text/plain", buffer: Buffer.from(ALH_MAP, "utf8") }
  ]);

  const prompt = page.getByTestId("map-export-prompt");
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("map.0612 is a map exported from Atlantis Little Helper.");
  await expect(prompt).toContainText("It holds 2 hexes, 2 of them new to your map.");
  // turn-literal: the turn an undated hex is added as, not a reading of a report's date
  await expect(prompt).toContainText("It does not say when its hexes were seen, so they are added as turn 0.");

  await page.getByTestId("map-export-add").click();

  await expect(page.getByTestId("import-status")).toContainText("2 hexes added to your map");
  await expect(page.getByTestId("app-header")).toContainText("(21)");

  await page.getByTestId("merged-factions-chip").click();
  const mergedPanel = page.getByTestId("merged-factions");
  await expect(mergedPanel).toContainText("Atlantis Little Helper");
  await expect(mergedPanel).not.toContainText("(alh)");
});
