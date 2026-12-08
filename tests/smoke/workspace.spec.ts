import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readReport, reportTurn } from "@atlantis/fixtures";
import {
  boxOf,
  clearGames,
  createGame,
  expectOrders,
  expectOrdersNot,
  fillOrders,
  freezeClock,
  importReport,
  loadReport,
  mapTransform,
  onlyChecks,
  openOrders,
  ordersInput,
  ordersText,
  saveNow,
  selectHex,
  selectUnit,
  visibleStrip,
  waitForSettledHeader,
  waitForStableBox,
  waitForStableHeight,
  closeRulesetCheck,
  waitForValidation,
  STANDARD_TURN,
  turnInHeader
} from "./gameSetup";
import { BOTH_SHELLS_TAG } from "./shells";
// The real constant, not a copy of it: this test exists to catch the rendered height and the
// windowing arithmetic drifting apart, which a hard-coded 22 here would hide.
import { ROW_HEIGHT } from "../../packages/shared/src/unitTable";
// Likewise the hover delay: the test waits a fraction of it, so a copy here could outlive a change.
import { HOVER_DELAY_MS } from "../../packages/shared/src/unitTooltip";
// The renderer's own column pitch, so the world width these wrap tests pan by cannot drift from
// the geometry the map is actually drawn with.
import { COLUMN_PITCH } from "../../packages/shared/src/workspace/mapViewport";
// The seam itself, not a copy: the header budget below is only worth anything if it fails for the
// same arithmetic the orders drag actually uses (ah-csni).
import { railHasRoomToDrag, railRemFor } from "../../packages/shared/src/workspace/panelLayout";

/**
 * Walks the workspace on a real turn report.
 *
 * The two shells render the same components, so most of this is walked once, on `web` (ah-r7kot).
 * The exceptions carry `BOTH_SHELLS_TAG`: the desktop header has Send and Fetch where the web one has
 * neither, so a walk about where things sit below that header has to hold for both.
 */
const REPORT = readReport("g7f95t71");
/**
 * Another faction, and an older turn - gh-208: age outranks ownership, so this is now stored for
 * history rather than offered as a switch or a merge.
 */
const OTHER_FACTION_OLDER = readReport("g8f73t2");
/**
 * Another faction, same turn: the one case a merge is offered for, and (since it is not older) also
 * the fixture used to prove switching and cancelling still work on the foreign-report prompt.
 */
const ALLY_REPORT = readReport("g8f73t71");
/** The player's own faction, one turn back - gh-208's plain case: stored for history, not shown. */
const OWN_OLDER_REPORT = readReport("g7f95t70");
/** The turns HUD shows for the reports above, from the fixtures rather than written out (ah-iuofk). */
const OTHER_FACTION_OLDER_TURN = reportTurn("g8f73t2");
const OWN_OLDER_TURN = reportTurn("g7f95t70");

/**
 * Three real, consecutive turns of one faction (game 3, faction 42), used to prove a route can
 * cross ground only an earlier turn described. Faction 95's fixtures cannot show this: its land
 * holdings are ocean-separated islands, so every route over them stays one step regardless of what
 * is remembered - see `crates/core/tests/movement/plan/memory.rs` for the reading that ruled it out.
 */
const F42_T40 = readReport("g3f42t40");
const F42_T41 = readReport("g3f42t41");
const F42_T42 = readReport("g3f42t42");
const F42_T40_TURN = reportTurn("g3f42t40");
const F42_T42_TURN = reportTurn("g3f42t42");
/**
 * The same faction forty turns on, used together with `F42_T42` for the Trade chip walk (ah-1j5.2):
 * the turn-71 fixture every other walk in this file uses has no trade routes at all, which is
 * exactly why the chip must still be visible at zero.
 */
const F42_T82 = readReport("g3f42t82");
const F42_T82_TURN = reportTurn("g3f42t82");
/** Faction 21's turn 24: Raft [235] in the plain at (36,44), with a passenger aboard (ah-048). */
const F21_T24 = readReport("g5f21t24");

/** Inholm: a city with 24 structures and 92 units, one of them the player's. */
/**
 * What a units-table cell actually shows, without the sentence it carries for a screen reader.
 *
 * Since `ah-rgkk.1` every cell with a popup also holds that popup's words in an `sr-only` span,
 * marked `data-explains`. It is real text and `innerText` reads it, so an assertion about what the
 * cell *displays* has to take it out first.
 */
const withoutExplanations = (nodes: Element[]) =>
  nodes.map((node) => {
    const copy = node.cloneNode(true) as HTMLElement;
    for (const span of copy.querySelectorAll("[data-explains]")) {
      span.remove();
    }
    return (copy.textContent ?? "").trim();
  });

/** A Silver cell's figure alone: its explanation, its ⚠ and its screen-reader words dropped. */
const silverFigures = (nodes: Element[]) =>
  nodes.map((node) => {
    const copy = node.cloneNode(true) as HTMLElement;
    for (const span of copy.querySelectorAll("[data-explains], [aria-hidden], .sr-only")) {
      span.remove();
    }
    return (copy.textContent ?? "").trim();
  });

const visibleText = async (cell: Locator) =>
  (await cell.evaluateAll(withoutExplanations))[0] ?? "";

const OWN_UNIT = "18642";
/** Another of the player's units, standing in the ocean at (26,52) - somewhere else entirely. */
const OTHER_OWN_UNIT = "13401";
const FOREIGN_UNIT = "12538";

test("loads a report and shows the turn it describes", async ({ page }) => {
  await loadReport(page);

  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
  await expect(page.getByTestId("app-header")).toContainText(String(STANDARD_TURN));
  await expect(page.getByTestId("import-status")).toContainText("units");
});

/** Drops a file onto the workspace the way the hidden file input receives one. */
async function choose(page: Page, name: string, contents: string) {
  await page.setInputFiles('input[type="file"]', {
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(contents, "utf8")
  });
}

/**
 * gh-208: an older report of the player's *own* faction is stored for history and never shown -
 * issue #47's confirm-and-switch dialog is gone.
 *
 * Kept on its own fixture rather than reusing faction 73's turn 2, which is also another faction
 * and proves the same rule applies there too, in the test below.
 */
test("an older own report is stored for history, not shown", async ({ page }) => {
  await loadReport(page);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));

  // No native dialog and no foreign-report prompt - either would mean the old behaviour survived.
  let dialogSeen = false;
  page.on("dialog", (dialog) => {
    dialogSeen = true;
    void dialog.dismiss();
  });

  await choose(page, "turn-70.rep", OWN_OLDER_REPORT);

  const status = page.getByTestId("import-status");
  await expect(status).toContainText("stored for history");
  // The status line earns its room back for a message worth reading - see "the header keeps quiet
  // about routine state" - and this one is worth reading precisely because nothing moved on screen.
  await expect.poll(async () => (await status.boundingBox())?.width ?? 0).toBeGreaterThan(1);
  expect(dialogSeen).toBe(false);
  await expect(page.getByTestId("foreign-report-prompt")).toHaveCount(0);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");

  // The one observable proof the commit really landed: turn 71 now shows up in the turn picker,
  // even though it never touched the screen.
  await page.getByTestId("turn-chip").click();
  await expect(page.getByTestId("turn-picker")).toBeVisible();
  await expect(page.getByTestId(`turn-row-${STANDARD_TURN}`)).toContainText("playing");
  await expect(page.getByTestId(`turn-row-${OWN_OLDER_TURN}`)).toBeVisible();
});

/**
 * gh-208: age outranks ownership - an older report from *another* faction is stored the same way,
 * and never reaches the foreign-report prompt at all.
 */
test("an older foreign report is stored for history too, not shown", async ({ page }) => {
  await loadReport(page);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));

  await choose(page, "turn-2.rep", OTHER_FACTION_OLDER);

  await expect(page.getByTestId("import-status")).toContainText("stored for history");
  await expect(page.getByTestId("foreign-report-prompt")).toHaveCount(0);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
});

test("a report from another faction can be turned away", async ({ page }) => {
  await loadReport(page);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));

  await choose(page, "turn-71-f73.rep", ALLY_REPORT);

  const prompt = page.getByTestId("foreign-report-prompt");
  await expect(prompt).toBeVisible();
  await expect(page.getByTestId("foreign-report-merge")).toBeVisible();

  await page.getByTestId("foreign-report-cancel").click();

  await expect(prompt).toHaveCount(0);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
});

test("a report from another faction can take over the workspace", async ({ page }) => {
  await loadReport(page);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));

  await choose(page, "turn-71-f73.rep", ALLY_REPORT);
  await page.getByTestId("foreign-report-switch").click();

  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg (73)");
});

/**
 * The whole of issue #53: an ally's report for the same turn, folded into the map, without the
 * player ceasing to be who they were.
 *
 * Faction 95 stands in the swamp at (10,50) and knows the jungle at (9,51) only as a name on that
 * swamp's south-west exit. Faction 73 stands in both, and in a plain at (9,53) that faction 95 has
 * never heard of - so the hex the map gains is proof the merge reached storage and came back.
 */
test("an ally's report for the same turn can be merged into the map", async ({ page }) => {
  await loadReport(page);

  await choose(page, "turn-71-f73.rep", ALLY_REPORT);
  const prompt = page.getByTestId("foreign-report-prompt");
  await expect(prompt).toContainText("Borg (73)");
  await page.getByTestId("foreign-report-merge").click();

  await expect(page.getByTestId("import-status")).toContainText("merged 3 regions from Borg (73)");
  await expect(page.getByTestId("import-status")).toContainText("2 new to your map");
  // a merge is worth a glance: the line takes room, as stored-for-history does at :150
  await expect
    .poll(async () => (await page.getByTestId("import-status").boundingBox())?.width ?? 0)
    .toBeGreaterThan(1);

  // Still faction 95's turn 72. That is the difference between merging and switching.
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");

  // And the header now says whose eyes are in the map.
  await expect(page.getByTestId("merged-factions-chip")).toContainText("+1 merged");
  await page.getByTestId("merged-factions-chip").click();
  await expect(page.getByTestId("merged-factions")).toContainText("Borg (73)");

  // A hex only faction 73 ever stood in is now on the map and can be selected.
  await selectHex(page, "1:9,53");
  await expect(page.getByTestId("panel-region")).toContainText("(9,53)");
});

/**
 * gh-204 / ah-470: an orders file, recognised by its `#atlantis` header, imports through the same
 * Import target a report does - confirmed first, applied as a full overwrite, with a summary
 * dialog when the file leaves diagnostics behind.
 *
 * Faction 95's own template presets real orders on several units (`13401`'s `@prepare staf` among
 * them), so an import naming only `18642` always has something of substance to overwrite - the
 * confirm prompt's overwrite sentence is asserted for its presence, not for an exact count that
 * would make this test fragile to the fixture's own contents.
 */
const ORDERS_IMPORT_WITH_ERROR = [
  '#atlantis 95 "smoke"',
  "",
  "unit 18642",
  "@study obse",
  "WROK",
  "",
  "#end"
].join("\n");

const ORDERS_IMPORT_CLEAN = [
  '#atlantis 95 "smoke"',
  "",
  "unit 18642",
  "@study obse",
  "",
  "#end"
].join("\n");

/** Well-formed, but for a faction that is not the one loaded. */
const ORDERS_IMPORT_WRONG_FACTION = [
  '#atlantis 73 "smoke"',
  "",
  "unit 99999",
  "@work",
  "",
  "#end"
].join("\n");

/**
 * ah-ty3s.2: a draft saved before ah-ty3s.1 can carry a literal `unit new-1` block, which the
 * server refuses and no editor can reach. The load-time repair folds it back into its `FORM`.
 */
const ORDERS_IMPORT_STALE_FORMED = [
  '#atlantis 95 "smoke"',
  "",
  ";*** plain (7,53) in Inhead ***",
  "unit 18642",
  "@study obse",
  "form 1",
  "buy 1 hdwa",
  "end",
  "",
  "unit new-1",
  "STUDY COMB",
  "",
  "#end"
].join("\n");

test("an imported orders file's stale unit new-n block is folded into its FORM", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await choose(page, "orders-turn-71-stale.txt", ORDERS_IMPORT_STALE_FORMED);
  await page.getByTestId("orders-import-replace").click();
  await expect(page.getByTestId("orders-import-prompt")).toHaveCount(0);

  await expect(page.getByTestId("import-status")).toContainText(
    "Moved 1 order into FORM 1 for new 1"
  );

  // The import validates the file as it arrived, before the repair runs, so the stale block's own
  // lines raise the summary dialog. It sits over the whole workspace until it is closed.
  const summary = page.getByTestId("orders-import-summary");
  await expect(summary).toBeVisible();
  await page.getByTestId("orders-import-summary-close").click();
  await expect(summary).toHaveCount(0);

  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expectOrders(page, /form 1[\s\S]*buy 1 hdwa[\s\S]*STUDY COMB[\s\S]*end/);
  await expectOrdersNot(page, /unit new-1/);
});

/**
 * ah-ue5gs: an orders file written before unit 18642 moved names the hex it stood in then. Its block
 * is exported under the heading of the hex the report shows it in now, its orders unchanged.
 */
const ORDERS_IMPORT_BEFORE_THE_MOVE = [
  '#atlantis 95 "smoke"',
  "",
  ";*** swamp (10,50) in Cebo ***",
  "",
  "unit 18642",
  "@study obse",
  "",
  "#end"
].join("\n");

test("an imported orders file exports each unit under the hex it is in now", async ({ page }, testInfo) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await choose(page, "orders-turn-71-moved.txt", ORDERS_IMPORT_BEFORE_THE_MOVE);
  await page.getByTestId("orders-import-replace").click();
  await expect(page.getByTestId("orders-import-prompt")).toHaveCount(0);
  // The import's validation raises the summary dialog for this file; it sits over the whole
  // workspace until it is closed.
  const summary = page.getByTestId("orders-import-summary");
  await expect(summary).toBeVisible();
  await page.getByTestId("orders-import-summary-close").click();
  await expect(summary).toHaveCount(0);

  await page.getByTestId("export-menu").click();
  const downloading = page.waitForEvent("download");
  await page.getByTestId("export-orders").click();
  const exported = await downloading;
  const exportedPath = testInfo.outputPath("orders-moved.txt");
  await exported.saveAs(exportedPath);
  const text = readFileSync(exportedPath, "utf8");

  // Only the heading and the block, never the whole file: it carries the faction password.
  expect(text).toMatch(/;\*\*\* mountain \(7,53\) in Inhead[^\n]*\n\s*unit 18642\n@study obse/u);
  expect(text).not.toContain("swamp (10,50)");
});

test("an orders file imports through the confirm prompt", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await choose(page, "orders-turn-71.txt", ORDERS_IMPORT_WITH_ERROR);

  const prompt = page.getByTestId("orders-import-prompt");
  await expect(prompt).toBeVisible();
  // turn-literal: the name of the file the walk handed over, echoed back
  await expect(prompt).toContainText("orders-turn-71.txt");
  await expect(prompt).toContainText(`Orders for 1 unit of Borg TNG (95), turn ${STANDARD_TURN}.`);
  await expect(prompt).toContainText("This replaces all current orders for this turn");

  await page.getByTestId("orders-import-replace").click();
  await expect(prompt).toHaveCount(0);

  // The deliberately broken line raises the summary dialog rather than the status line - closed
  // before touching anything else, since it sits over the whole workspace while it is up.
  const summary = page.getByTestId("orders-import-summary");
  await expect(summary).toBeVisible();
  await expect(summary).toContainText("1 unit replaced");
  await expect(summary).toContainText("1 error");
  await expect(summary).toContainText("unit 18642: unknown order command: WROK");
  await page.getByTestId("orders-import-summary-close").click();
  await expect(summary).toHaveCount(0);

  // The editor shows what the file specified for the unit, through the same document the typing
  // path writes.
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expectOrders(page, /@study obse/);
  await expectOrders(page, /WROK/);
});

test("cancel and a wrong faction change nothing, and a plain report still imports", async ({
  page
}) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@study obse");

  // A file naming another faction is refused, both factions named, and nothing about the editor
  // moves.
  await choose(page, "orders-turn-71-wrong-faction.txt", ORDERS_IMPORT_WRONG_FACTION);
  await expect(page.getByTestId("orders-import-prompt")).toHaveCount(0);
  await expect(page.getByTestId("import-status")).toContainText("faction 73");
  await expect(page.getByTestId("import-status")).toContainText("Borg TNG (95)");
  await expectOrders(page, /@study obse/);

  // A well-formed file for the right faction asks first, and Cancel leaves the editor untouched.
  await choose(page, "orders-turn-71.txt", ORDERS_IMPORT_CLEAN);
  const prompt = page.getByTestId("orders-import-prompt");
  await expect(prompt).toBeVisible();
  await page.getByTestId("orders-import-cancel").click();
  await expect(prompt).toHaveCount(0);
  await expectOrders(page, /@study obse/);

  // The sniff must not eat a report: a foreign report still reaches the foreign-report prompt.
  // Same turn as what is loaded (gh-208 / ah-kc7 store an *older* one for history instead of
  // asking at all, which OTHER_FACTION_OLDER now would) - ALLY_REPORT is the fixture other tests
  // in this file already use for the plain foreign-report ask.
  await choose(page, "turn-71-f73.rep", ALLY_REPORT);
  await expect(page.getByTestId("foreign-report-prompt")).toBeVisible();
  await expect(page.getByTestId("orders-import-prompt")).toHaveCount(0);
});

/**
 * ah-vp3.2: everything the report says about the faction as a whole, read from the header.
 */
test("the faction chip opens the faction view", async ({ page }) => {
  await loadReport(page);

  const chip = page.getByTestId("faction-chip");
  await expect(chip).toContainText("Borg TNG (95)");
  await chip.click();

  const panel = page.getByTestId("faction-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Magic 5");
  await expect(panel).toContainText("6038");
  await expect(panel).toContainText(/Regions.*0.*\/.*0/u);
  await expect(panel).toContainText(/Mages.*6.*\/.*6/u);
  await expect(panel).toContainText(/Apprentices.*15.*\/.*15/u);
  await expect(panel).toContainText("default Unfriendly");
  await expect(panel).toContainText("Fon (8)");
});

test("the faction view closes on an outside press", async ({ page }) => {
  await loadReport(page);

  await page.getByTestId("faction-chip").click();
  await expect(page.getByTestId("faction-panel")).toBeVisible();

  await page.mouse.click(10, 10);

  await expect(page.getByTestId("faction-panel")).toHaveCount(0);
});

/**
 * ah-nneu: the Production window, from the faction view. Turn 71 prints `Regions: 0 (0)` and its
 * orders template has no TAX, PRODUCE or PILLAGE and no taxing flag, so the window says the faction
 * may not tax or produce and lists nothing.
 */
test("the faction view opens Production, which says a faction with no Martial points may not tax or produce", async ({
  page
}) => {
  await loadReport(page);

  await page.getByTestId("faction-chip").click();
  await page.getByTestId("faction-production").click();

  await expect(page.getByTestId("faction-panel")).toHaveCount(0);
  const dialog = page.getByTestId("production-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Production · 0 of 0 regions");
  await expect(dialog).toContainText("this faction may not tax or produce anywhere");
  await expect(dialog).toContainText("This turn's orders tax, pillage and produce nowhere.");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("production-dialog")).toHaveCount(0);
});

/**
 * ah-nneu: a Production row takes the map to its hex. Turn 42 is an older report (`Tax Regions`,
 * `Trade Regions`), and `mountain (36,4)` offers 34 livestock, all of which unit 3493 produces
 * (`crates/core/tests/production_matches_the_hexs_yield.rs`).
 */
test("a Production row takes the map to its hex", async ({ page }) => {
  await loadReport(page, "Production smoke", F42_T42, "regions");
  await selectHex(page, "1:36,4");
  await selectUnit(page, "3493");
  await fillOrders(page, "PRODUCE livestock");

  const openFromPalette = async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByTestId("palette-input").fill("Production");
    await page.keyboard.press("Enter");
  };

  await openFromPalette();
  const dialog = page.getByTestId("production-dialog");
  await expect(dialog).toContainText("Tax regions");
  await expect(dialog).toContainText("Trade regions");
  const row = page.getByTestId("production-row-1:36,4");
  await expect(row).toContainText("PRODUCE");
  await expect(row).toContainText("livestock 34/34");

  await row.click();
  await expect(page.getByTestId("production-dialog")).toHaveCount(0);
  await expect(page.getByTestId("panel-region")).toContainText("(36,4)");

  await openFromPalette();
  await page.getByTestId("production-row-1:36,4").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("production-dialog")).toHaveCount(0);
});

test("a merged ally is marked in the attitude list", async ({ page }) => {
  await loadReport(page);
  await choose(page, "turn-71-f73.rep", ALLY_REPORT);
  await page.getByTestId("foreign-report-merge").click();
  await expect(page.getByTestId("merged-factions-chip")).toContainText("+1 merged");

  await page.getByTestId("faction-chip").click();
  const panel = page.getByTestId("faction-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("attitude-faction-73")).toContainText("⌂");
});

test("the faction view survives a reload", async ({ page }) => {
  await loadReport(page);

  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);

  await page.getByTestId("faction-chip").click();
  const panel = page.getByTestId("faction-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("6038");
});

/**
 * The header says things once. The platform tag repeated what the About tab says, the routine
 * import status repeated what the Turn chip says, and the load button carried an ellipsis. The
 * status line stays in the page - tests and screen readers key on its text - but it only takes up
 * room when it has something to say: an import that failed, or one that worked with a warning.
 */
test("the header keeps quiet about routine state", async ({ page }) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  // The platform tag is the About tab's business, on the gate screen as in the workspace.
  await expect(page.locator("header")).not.toContainText(/web|desktop/u);

  await loadReport(page);
  await expect(page.getByTestId("app-header")).not.toContainText(/web|desktop/u);
  await expect(page.getByRole("button", { name: "Import", exact: true })).toBeVisible();

  // Loaded and well: the status is out of sight, its text still present for whoever asks.
  const status = page.getByTestId("import-status");
  await expect(status).toContainText("11 regions");
  const quiet = await status.boundingBox();
  expect(quiet === null || quiet.width <= 1).toBe(true);

  // Something going wrong is the moment the line earns its room back. Junk names no faction, so
  // it is refused outright (ah-brd) - a red status, and the loaded turn stays exactly as it was.
  await page.setInputFiles('input[type="file"]', {
    name: "junk.rep",
    mimeType: "text/plain",
    buffer: Buffer.from("this is not a report", "utf8")
  });
  await expect(status).toContainText("could not read junk.rep: the report does not name its faction");
  await expect.poll(async () => (await status.boundingBox())?.width ?? 0).toBeGreaterThan(1);

  // The turn that was on screen before the junk drop is still there - nothing was replaced.
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
  await expect(page.getByTestId("app-header")).toContainText(String(STANDARD_TURN));
});

/**
 * A whole run of turns, and an ally's account of them, in one action.
 *
 * The point of the batch: the files are handed over in the order a file dialog happens to list
 * them, and the application sorts them out from the turn in each header. Chosen deliberately
 * out of order here, and with the ally's turn 2 among them, so a shell that simply imported the
 * last file - which is what it used to do - could not pass.
 */
test("imports a run of turns and an ally's report in one action", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "Batch game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  await page.setInputFiles('input[type="file"]', [
    { name: "f73-t71.rep", mimeType: "text/plain", buffer: Buffer.from(ALLY_REPORT, "utf8") },
    { name: "f95-t71.rep", mimeType: "text/plain", buffer: Buffer.from(REPORT, "utf8") },
    { name: "f95-t70.rep", mimeType: "text/plain", buffer: Buffer.from(OWN_OLDER_REPORT, "utf8") }
  ]);

  // Neither question a report can raise: a batch of an obvious shape decides everything itself.
  await expect(page.getByTestId("foreign-report-prompt")).toHaveCount(0);
  await expect(page.getByTestId("viewer-faction-prompt")).toHaveCount(0);

  const dialog = page.getByTestId("import-summary");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Imported 2 turns for Borg TNG (95)");
  await expect(dialog).toContainText("merged 1 allied report");
  // Sorted by the turn in each header, not by the order they were handed over.
  await expect(dialog).toContainText(`f95-t70.rep — imported as turn ${OWN_OLDER_TURN}`);
  await expect(dialog).toContainText(`f95-t71.rep — imported as turn ${STANDARD_TURN}`);
  await expect(dialog).toContainText(`f73-t71.rep — merged into turn ${STANDARD_TURN}`);

  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // The newest own turn is what is left on screen, and the ally of that turn is on the chip.
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
  await expect(page.getByTestId("app-header")).toContainText(String(STANDARD_TURN));
  await expect(page.getByTestId("merged-factions-chip")).toContainText("1 merged");

  /*
    The ally's units are still in a hex both factions stood in.

    (10,50) is the one region of turn 71 that appears in both reports, which makes it the only
    place a batch can lose a merge without losing the chip that claims it: putting the final turn
    on screen must not re-commit it, because committing rewrites that turn's sightings from the
    own report alone and an ally's contribution to a shared hex would go with them. A hex only the
    ally saw would survive that and prove nothing.
  */
  await selectHex(page, "1:10,50");
  // Through the filter rather than by reading the whole pane: the table is windowed, so a unit
  // only renders while it is scrolled into view, and whether the nineteenth row of this hex
  // happens to fit is a fact about the pane's height and row height, not about the merge. It did
  // fit until ah-v09e took the rows from 22px to 24px. Filtering asks the question the test means.
  const unitsFilter = page.getByTestId("panel-units").getByLabel("Filter units");
  for (const unit of ["Swamp Watch", "Tower Guard"]) {
    await unitsFilter.fill(unit);
    await expect(page.getByTestId("panel-units")).toContainText(unit);
  }
  await unitsFilter.fill("");
});

/** Two of your own turns stored, 72 left on screen as the working turn - ah-jg6.3's setup. */
async function loadTwoTurns(page: Page) {
  await clearGames(page);
  await createGame(page, "Compare game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  await page.setInputFiles('input[type="file"]', [
    { name: "f95-t71.rep", mimeType: "text/plain", buffer: Buffer.from(REPORT, "utf8") },
    { name: "f95-t70.rep", mimeType: "text/plain", buffer: Buffer.from(OWN_OLDER_REPORT, "utf8") }
  ]);

  const dialog = page.getByTestId("import-summary");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  // ah-30hg: the month and year live in the turn picker (TurnPicker.tsx:53), not in the chip.
  await expect(page.getByTestId("app-header")).not.toContainText("December");
}

/**
 * Clicking a turn in the picker is asking what changed since it: the Changes dialog opens on that
 * click, and dismissing the dialog is done comparing - no ✕ to find afterwards.
 */
test("a second turn can be compared and dismissed", async ({ page }) => {
  await loadTwoTurns(page);

  await page.getByTestId("turn-chip").click();
  await expect(page.getByTestId("turn-picker")).toBeVisible();
  await expect(page.getByTestId(`turn-row-${STANDARD_TURN}`)).toContainText("playing");
  await expect(page.getByTestId(`turn-row-${OWN_OLDER_TURN}`)).toBeVisible();

  await page.getByTestId(`turn-row-${OWN_OLDER_TURN}`).click();

  await expect(page.getByTestId("changes-dialog")).toBeVisible();
  await expect(page.getByTestId("app-header")).toContainText(`⇄ ${OWN_OLDER_TURN}`);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("changes-dialog")).toHaveCount(0);
  await expect(page.getByTestId("app-header")).not.toContainText("⇄");
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));

  // The working turn is still 72, undisturbed: the faction and selection surfaces answer for it.
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");
});

/**
 * ah-jg6.4's surface: what changed between the working turn and a compared one, opened by the
 * picker click itself. The Changes chip appears alongside, for reopening.
 */
test("the changes dialog reads a real pair", async ({ page }) => {
  await loadTwoTurns(page);

  await expect(page.getByTestId("changes-chip")).toHaveCount(0);

  await page.getByTestId("turn-chip").click();
  await page.getByTestId(`turn-row-${OWN_OLDER_TURN}`).click();

  const dialog = page.getByTestId("changes-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(String(OWN_OLDER_TURN));
  await expect(dialog).toContainText(String(STANDARD_TURN));
  await expect(page.getByTestId("changes-chip")).toBeVisible();

  // The two fixtures genuinely differ, so the Units tab carries a non-zero count.
  const unitsTab = page.getByTestId("changes-tab-units");
  await expect(unitsTab).not.toContainText("· 0");
});

test("the changes dialog closes on Escape and ends the comparison", async ({ page }) => {
  await loadTwoTurns(page);

  await page.getByTestId("turn-chip").click();
  await page.getByTestId(`turn-row-${OWN_OLDER_TURN}`).click();
  await expect(page.getByTestId("changes-dialog")).toBeVisible();

  await page.keyboard.press("Escape");

  await expect(page.getByTestId("changes-dialog")).toHaveCount(0);
  await expect(page.getByTestId("changes-chip")).toHaveCount(0);
  await expect(page.getByTestId("app-header")).not.toContainText("⇄");
});

/**
 * Jumping to one change is not done comparing: the comparison stays so the next change is one
 * click away on the Changes chip. Only an explicit dismissal ends it.
 */
test("clicking a changed unit selects it, closes the dialog and keeps the comparison", async ({ page }) => {
  await loadTwoTurns(page);

  await page.getByTestId("turn-chip").click();
  await page.getByTestId(`turn-row-${OWN_OLDER_TURN}`).click();
  await expect(page.getByTestId("changes-dialog")).toBeVisible();

  const firstUnitRow = page.locator('[data-testid^="changes-unit-"]').first();
  await expect(firstUnitRow).toBeVisible();
  await firstUnitRow.click();

  await expect(page.getByTestId("changes-dialog")).toHaveCount(0);
  await expect(page.getByTestId("panel-region")).toBeVisible();
  await expect(page.getByTestId("app-header")).toContainText(`⇄ ${OWN_OLDER_TURN}`);

  await page.getByTestId("changes-chip").click();
  await expect(page.getByTestId("changes-dialog")).toBeVisible();
});

/**
 * A changed hex can be on a level the map is not showing. Following it there is what a click on
 * the row is for; selecting it without switching level left the map where it was with nothing
 * marked (the navigator, 2026-09-15).
 */
test("clicking a changed hex on another level follows it there", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "Two levels");
  await expect(page.getByTestId("app-header")).toBeVisible();

  // Turn 1 (the file named t0) is the nexus alone; turn 24 (t23) is the surface. Compared, the
  // nexus is a hex not seen this turn - and one that exists on the nexus level and nowhere else.
  await page.setInputFiles('input[type="file"]', {
    name: "turn-0.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(readReport("g5f21t0"), "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("region");
  await page.setInputFiles('input[type="file"]', {
    name: "turn-23.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(readReport("g5f21t23"), "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("region");

  // The selector exists only once the game knows two levels, so its appearance is what says the
  // second import has landed.
  const selector = page.getByTestId("app-header").getByLabel("Map level");
  await expect(selector).toBeVisible();
  const values = await selector.locator("option").evaluateAll((options) =>
    options.map((option) => (option as HTMLOptionElement).value)
  );
  const surface = values.find((value) => value !== "0");
  expect(surface).toBeDefined();
  await selector.selectOption(surface!);
  const nexusHex = page.getByRole("button", { name: "hex 0:0,0", exact: true });
  await expect(nexusHex).toHaveCount(0);

  await page.getByTestId("turn-chip").click();
  await page.getByTestId(`turn-row-${reportTurn("g5f21t0")}`).click();
  await expect(page.getByTestId("changes-dialog")).toBeVisible();
  await page.getByTestId("changes-tab-regions").click();
  await page.getByTestId("changes-region-0:0,0").click();

  await expect(page.getByTestId("changes-dialog")).toHaveCount(0);
  await expect(selector).toHaveValue("0");
  await expect(nexusHex).toHaveCount(1);
  await expect(page.getByTestId("panel-region")).toContainText("nexus (0,0)");
});

test("comparing does not disturb the working turn's orders", async ({ page }) => {
  await loadTwoTurns(page);

  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@work");
  await expectOrders(page, /^@work\n?$/u);
  await saveNow(page);

  await page.getByTestId("turn-chip").click();
  await page.getByTestId(`turn-row-${OWN_OLDER_TURN}`).click();
  await expect(page.getByTestId("app-header")).toContainText(`⇄ ${OWN_OLDER_TURN}`);
  await expect(page.getByTestId("changes-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("app-header")).not.toContainText("⇄");

  await page.reload();
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(STANDARD_TURN));
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expectOrders(page, /^@work\n?$/u);
});

/**
 * Two of your turns and two of an ally's, with nothing on screen: the headers tie on every measure
 * there is, and guessing wrong would import the ally's turns as yours.
 */
test("asks which faction is yours when the batch cannot say", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "Ambiguous game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  await page.setInputFiles('input[type="file"]', [
    { name: "f73-t71.rep", mimeType: "text/plain", buffer: Buffer.from(ALLY_REPORT, "utf8") },
    { name: "f95-t71.rep", mimeType: "text/plain", buffer: Buffer.from(REPORT, "utf8") },
    { name: "f73-t2.rep", mimeType: "text/plain", buffer: Buffer.from(OTHER_FACTION_OLDER, "utf8") },
    { name: "f95-t70.rep", mimeType: "text/plain", buffer: Buffer.from(OWN_OLDER_REPORT, "utf8") }
  ]);

  const question = page.getByTestId("viewer-faction-prompt");
  await expect(question).toBeVisible();
  await expect(question).toContainText("equally well");
  // Nothing is written until it is answered: no summary, and no turn on the header.
  await expect(page.getByTestId("import-summary")).toHaveCount(0);

  await question.getByRole("button", { name: "Borg TNG (95)", exact: true }).click();

  const dialog = page.getByTestId("import-summary");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Imported 2 turns for Borg TNG (95)");
  await expect(dialog).toContainText("merged 2 allied reports");
  // An ally's account of a turn you never played still fills in ground you have not stood on.
  await expect(dialog).toContainText(`f73-t2.rep — merged into turn ${OTHER_FACTION_OLDER_TURN}`);

  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByTestId("app-header")).toContainText("Borg TNG (95)");
  await expect(page.getByTestId("app-header")).toContainText(String(STANDARD_TURN));
});

/** One file is still one file: the question that guards a change of faction has not moved. */
test("a single ally report still asks before it changes anything", async ({ page }) => {
  await loadReport(page);

  await choose(page, "ally.rep", ALLY_REPORT);

  await expect(page.getByTestId("foreign-report-prompt")).toBeVisible();
  await expect(page.getByTestId("import-summary")).toHaveCount(0);
});

/**
 * Three exports behind one button.
 *
 * They were two header buttons of their own, which spent a permanent quarter of the toolbar on a
 * pair of things a player does once a turn. One button that expands is the same three exports one
 * press further away, and the header keeps the room for what is read every minute.
 */
test("the export button expands into the orders and map exports", async ({ page }) => {
  await loadReport(page);

  // Nothing is on the header until it is asked for: the point of the menu.
  await expect(page.getByTestId("export-orders")).toHaveCount(0);
  await expect(page.getByTestId("export-orders-long")).toHaveCount(0);
  await expect(page.getByTestId("export-map")).toHaveCount(0);

  const trigger = page.getByTestId("export-menu");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();

  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("export-orders")).toBeVisible();
  await expect(page.getByTestId("export-orders-long")).toBeVisible();
  await expect(page.getByTestId("export-map")).toBeVisible();

  // Closes the way every other panel hanging off this header closes.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("export-map")).toHaveCount(0);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");

  await trigger.click();
  await page.getByTestId("map-canvas").click({ position: { x: 5, y: 5 } });
  await expect(page.getByTestId("export-map")).toHaveCount(0);
});

test("choosing an export from the menu closes it behind the choice", async ({ page }) => {
  await loadReport(page);

  await page.getByTestId("export-menu").click();
  await page.getByTestId("export-map").click();

  await expect(page.getByTestId("map-export-panel")).toBeVisible();
  // A menu left standing over the dialog it opened is a menu covering the thing it asked for.
  await expect(page.getByTestId("export-map")).toHaveCount(0);
});

test("the export menu offers nothing to press before a report is loaded", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "Empty game");

  await page.getByTestId("export-menu").click();

  // All three exports need a turn: orders are written against one and a map describes one.
  await expect(page.getByTestId("export-orders")).toBeDisabled();
  await expect(page.getByTestId("export-orders-long")).toBeDisabled();
  await expect(page.getByTestId("export-map")).toBeDisabled();
});

/**
 * The unit descriptions the server wrote into the template, put back into the exported file.
 *
 * The plain export stays exactly what it always was - that is issue #37's whole point - so the
 * one thing worth proving end to end is that the second button adds them and the first still
 * does not.
 */
test("exports the orders with the unit descriptions", async ({ page }, testInfo) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@study obse");
  await expectOrders(page, /^@study obse\n?$/u);

  await page.getByTestId("export-menu").click();
  const downloadingLong = page.waitForEvent("download");
  await page.getByTestId("export-orders-long").click();
  const long = await downloadingLong;
  const longPath = testInfo.outputPath("orders-long.txt");
  await long.saveAs(longPath);
  const longText = readFileSync(longPath, "utf8");

  // The one description line that matters, not the whole file - the export also carries the
  // faction password and this must never print or assert against it.
  expect(longText).toContain("Seven of Eight (18642)");

  await page.getByTestId("export-menu").click();
  const downloadingPlain = page.waitForEvent("download");
  await page.getByTestId("export-orders").click();
  const plain = await downloadingPlain;
  const plainPath = testInfo.outputPath("orders-plain.txt");
  await plain.saveAs(plainPath);
  const plainText = readFileSync(plainPath, "utf8");

  expect(plainText).not.toContain("Seven of Eight (18642)");
});

/** What merging must leave alone: the turn on screen has not changed, so nothing else may move. */
test("merging leaves the orders and the selection where they were", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");

  await fillOrders(page, "@study obse\n@work");
  // The trailing newline is optional on purpose: the editor appends one the moment an autosave
  // lands, and whether that has happened yet is a race this test has no business betting on.
  await expectOrders(page, /^@study obse\n@work\n?$/u);

  await choose(page, "turn-71-f73.rep", ALLY_REPORT);
  await page.getByTestId("foreign-report-merge").click();
  await expect(page.getByTestId("import-status")).toContainText("merged");

  // With the trailing newline the editor appends once a draft is saved - merging flushes the
  // draft on its way in, so the save has landed by the time the merge reports done. The words
  // themselves are what merging must not move.
  await expectOrders(page, /^@study obse\n@work\n$/u);
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");
});

/** Merging is remembered, so a reopened game still says whose eyes are in its map. */
test("a merge survives a reload", async ({ page }) => {
  await loadReport(page);
  await choose(page, "turn-71-f73.rep", ALLY_REPORT);
  await page.getByTestId("foreign-report-merge").click();
  await expect(page.getByTestId("merged-factions-chip")).toContainText("+1 merged");

  await page.reload();

  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await expect(page.getByTestId("merged-factions-chip")).toContainText("+1 merged");
  await selectHex(page, "1:9,53");
  await expect(page.getByTestId("panel-region")).toContainText("(9,53)");
});

test("selecting a hex fills the region panel and the unit table together", async ({ page }) => {
  await loadReport(page);

  await selectHex(page, "1:7,53");

  await expect(page.getByTestId("panel-region")).toContainText("Inholm");
  await expect(page.getByTestId("panel-region")).toContainText("12,051");
  await expect(page.getByTestId("panel-units")).toContainText("92 units");
  await expect(page.getByTestId(`unit-row-${OWN_UNIT}`)).toBeVisible();
});

test("selecting a hex selects a unit in it, preferring your own", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Ninety-two units stand here and one of them is the player's; landing on that one saves them
  // hunting for it, and leaves no panel blank for no reason.
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");
  await expect(page.getByTestId(`unit-row-${OWN_UNIT}`)).toHaveAttribute("data-selected", "true");
});

test("selecting your own unit fills the detail panel and opens its orders", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await selectUnit(page, OWN_UNIT);

  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");
  await expect(page.getByTestId("panel-unit")).toContainText("your faction");
  await expect(page.getByTestId("panel-unit")).toContainText("STEA");

  await expect(page.getByTestId("orders-input")).toBeVisible();
  await expectOrders(page, /@study obse/);

  // The server's own description of the unit is not an order and does not belong in the editor.
  // The unit panel above already says all of it.
  await expectOrdersNot(page, /Seven of Eight/);
  await expectOrdersNot(page, /;/);
});

/**
 * The editor writes every keystroke into the faction document and reads it straight back, and the
 * document cannot hold a blank line at the end of a block. Taking that answer unconditionally used
 * to swallow the newline, leaving the player able to overtype the lines already there and nothing
 * else.
 */
test("a new line can be opened at the end of a unit's orders", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  const before = (await ordersText(page)).trimEnd();

  const orders = ordersInput(page);
  await orders.click();
  // The caret goes to the very end deterministically: select-all then ArrowRight collapses the
  // selection to the end of the document, the same way on every platform this suite runs on.
  await orders.press("ControlOrMeta+a");
  await orders.press("ArrowRight");
  await orders.press("Enter");
  await orders.pressSequentially("@work");

  await expect.poll(() => ordersText(page)).toBe(`${before}\n@work`);
});

test("a bad order names itself, and belongs to the unit that carries it", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "@study obse\nWROK");

  const problems = page.getByTestId("orders-diagnostics");
  await expect(problems).toContainText("unknown order command: WROK");
  // ah-uia: severity reads as a glyph now, not as the colour of the message alone.
  await expect(problems).toContainText("✕");
  // Numbered from the top of this unit's block, which is what the editor shows.
  await expect(problems).toContainText("line 2");
  await expect(page.getByTestId("orders-status")).toContainText("1 error");

  // Another unit is not answerable for it, though the document still is.
  await selectHex(page, "1:26,52");
  await selectUnit(page, "13401");
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(0);
  await expect(page.getByTestId("orders-status")).toContainText("0 errors");
  // Counted apart from this unit's own, so the two figures are never added up by mistake.
  await expect(page.getByTestId("orders-status")).toContainText("1 elsewhere");
});

/**
 * The checks that read the report, end to end (#82).
 *
 * Worth a smoke test rather than leaving it to the Rust suite: this is the one place where the
 * shell, the wasm binding, the cached parse and the panels all have to agree about a finding that
 * has no line to sit on. A unit-level check would pass with the report never reaching the core.
 */
test("a unit told to spend silver it has not got is warned about, without blocking export", async ({
  page
}) => {
  await onlyChecks(page, ["not-enough-silver"]);
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // Nine figures is beyond any holding or income in the game, so this is short whatever the
  // optimistic estimates allow. Unit 0 discards the gift rather than naming a real target (ah-djq's
  // "give-target-not-here" fires on a target the report cannot place, which this test is not about
  // and would otherwise add a second problem here).
  await fillOrders(page, "GIVE 0 999999999 SILV");

  // Every unit in this faction shares its purse, so the shortfall is the hex's rather than one
  // unit's - and the region panel is where a finding with no unit and no line belongs.
  const problems = page.getByTestId("region-problems");
  await expect(problems).toContainText("short");
  await expect(problems).toContainText("the units in this hex");

  // A warning, never an error: the server would accept this file, the turn would just go badly.
  await expect(page.getByTestId("orders-status")).toContainText("0 errors");
  await page.getByTestId("export-menu").click();
  await expect(page.getByTestId("export-orders")).toBeEnabled();
  await page.keyboard.press("Escape");

  // The same problem is reachable from the header. Only the silver check runs in this walk, so the
  // chip counts the one shortfall this test introduces and nothing the fixture raises elsewhere
  // (ah-8qh8); that the chip counts other hexes too is "a unit named in the problems panel is a
  // way to go there", below.
  const chip = page.getByTestId("turn-report-chip");
  await waitForValidation(page);
  await expect(chip).toHaveAttribute("data-problems", "1");
  await chip.click();
  await page.getByTestId("turn-report-tab-problems").click();
  await expect(page.getByTestId("problems-panel")).toContainText("mountain (7,53)");
  await expect(page.getByTestId("problem-entry").first()).toContainText("⚠");

  // Since ah-fjty the sentence says "their orders spend" rather than "their orders and upkeep
  // spend": this hex's one fee - unit 18642's $50 - is paid by the faction's unclaimed silver at
  // step 7 of the payment order, and this report's header states $6,038 of it. The wording is the
  // whole point, since a message naming an upkeep the fund has paid does not add up.
  await expect(problems).toContainText("their orders spend");
  await expect(problems).not.toContainText("upkeep");

  // `fillOrders` replaces the draft, so "@work" takes the GIVE away and the shortfall goes with it.
  // Asserted after the "@work" rather than before, so the recount has landed (ah-yw4p).
  await fillOrders(page, "@work");
  await waitForValidation(page);
  await expect(page.getByTestId("turn-report-chip")).toHaveAttribute("data-problems", "0");
  await expect(page.getByTestId("region-problems")).toHaveCount(0);
});

/**
 * The toggle from issue ah-f8u: a hex carrying several diagnostics pushes the region facts down
 * out of view, so a chip in the panel header hides the Problems section without losing track of
 * how many are put away.
 *
 * Two distinct hex-level findings on the same hex, so "several diagnostics" is genuine rather
 * than one message repeated: the shared-purse overspend from the test above, plus "nobody is
 * guarding this hex" - off by default, and true of every hex the faction stands in on the
 * committed turn-71 report. Those two checks and no others, so the count is theirs (ah-8qh8).
 */
const SHORTFALL_AND_UNGUARDED = ["not-enough-silver", "hex-unguarded"] as const;

/**
 * Turns `unit-does-nothing` (ah-dwk6) off.
 *
 * It is on by default and is right about the fixtures below - a unit given a line that does not
 * parse has no order that spends its month - but it is an extra finding in tests that are reading
 * one editor's diagnostics. The check has its own coverage in the Rust suite and its own toggle
 * test above.
 */
async function silenceIdleUnits(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-unit-does-nothing").uncheck();
  await page.keyboard.press("Escape");
}

test("hiding the problems brings the region facts to the top", async ({ page }) => {
  await onlyChecks(page, SHORTFALL_AND_UNGUARDED);
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "GIVE 0 999999999 SILV");

  const chip = page.getByTestId("region-problems-toggle");
  // The label the checkbox sits in, not the whole panel - other numbers live in the region facts.
  const chipLabel = page.locator("label", { has: chip });
  await expect(chip).toBeChecked();
  await expect(chipLabel).toContainText("2");
  await expect(page.getByTestId("region-problems")).toBeVisible();

  await chip.uncheck();

  await expect(page.getByTestId("region-problems")).toHaveCount(0);
  // Still there, and still saying how many are put away.
  await expect(chip).not.toBeChecked();
  await expect(chipLabel).toContainText("2");

  // The region facts moved up to the top of the body: "in Inhead" (the province Inholm sits in)
  // is the first line the Problems section used to sit above. Scoped to the body div rather than
  // the whole panel, whose header carries the chip and title above it.
  const bodyText = await page
    .getByTestId("panel-region")
    .locator("> div")
    .innerText();
  expect(bodyText.trimStart().startsWith("in Inhead")).toBe(true);
});

test("the hidden problems stay hidden across a reload", async ({ page }) => {
  await onlyChecks(page, SHORTFALL_AND_UNGUARDED);
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "GIVE 0 999999999 SILV");

  await page.getByTestId("region-problems-toggle").uncheck();
  await expect(page.getByTestId("region-problems")).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await selectHex(page, "1:7,53");

  await expect(page.getByTestId("region-problems-toggle")).not.toBeChecked();
  await expect(page.getByTestId("region-problems")).toHaveCount(0);
});

/**
 * The Warnings settings tab (ah-m9q.2): off means the core does not produce the finding at all, so
 * the chip and every panel agree the moment the toggle is flipped - not merely hidden client-side.
 * Reuses the shared-purse silver shortfall from above, which is exactly the kind of hex-level
 * finding a client-side filter could not be trusted to catch consistently.
 */
test("a silenced advisory check disappears everywhere at once", async ({ page }) => {
  // The silver check alone, so the chip counts the shortfall this test introduces and nothing the
  // fixture raises elsewhere (ah-8qh8).
  await onlyChecks(page, ["not-enough-silver"]);
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "GIVE 0 999999999 SILV");

  await expect(page.getByTestId("region-problems")).toContainText("short");
  await waitForValidation(page);
  await expect(page.getByTestId("turn-report-chip")).toHaveAttribute("data-problems", "1");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-not-enough-silver").uncheck();
  await page.keyboard.press("Escape");

  await expect(page.getByTestId("region-problems")).toHaveCount(0);
  await waitForValidation(page);
  await expect(page.getByTestId("turn-report-chip")).toHaveAttribute("data-problems", "0");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-not-enough-silver").check();
  await page.keyboard.press("Escape");

  await expect(page.getByTestId("region-problems")).toContainText("short");
  await waitForValidation(page);
  await expect(page.getByTestId("turn-report-chip")).toHaveAttribute("data-problems", "1");
});

/**
 * The Trade chip (ah-1j5.2) at zero: the turn-71 fixture every other walk in this file uses has no
 * trade routes at all (seven goods for sale, thirteen wanted, no overlap), which is precisely why
 * the chip is shown even then - unlike Problems and Battles, which vanish at zero.
 */
test("the trade chip is shown even with nothing to trade", async ({ page }) => {
  await loadReport(page);

  const chip = page.getByTestId("trade-chip");
  await expect(chip).toContainText("Trade 0");
  await chip.click();
  await expect(page.getByTestId("trade-panel")).toContainText("Nothing to trade yet");
});

/**
 * The Trade chip (ah-1j5.2) with something to trade: two real turns of the same faction give a
 * known map with routes on it - see `crates/core/src/trade.rs::the_whole_known_map_answers` for
 * the same six routes, and the same best one, pinned against the core directly.
 */
test("the trade chip lists routes and flies the map to one", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "Trade game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  await page.setInputFiles('input[type="file"]', {
    name: "f42-t42.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(F42_T42, "utf8")
  });
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(F42_T42_TURN));

  await choose(page, "f42-t82.rep", F42_T82);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(F42_T82_TURN));

  const chip = page.getByTestId("trade-chip");
  await expect(chip).toContainText("Trade 6");
  await chip.click();
  const panel = page.getByTestId("trade-panel");
  await expect(panel).toBeVisible();
  // The best route first: the reciprocal chocolate/perfume circuit between (36,4) and (0,48),
  // worth $15,598 - the same figure the core's own test pins.
  await expect(panel.getByTestId("trade-route-0")).toContainText("36,4");
  await expect(panel.getByTestId("trade-route-0")).toContainText("0,48");
  await expect(panel.getByTestId("trade-route-0")).toContainText("$15,598");

  await panel.getByTestId("trade-route-0").click();
  await expect(panel).toHaveCount(0);
  // The route starts from (36,4), so that hex - not (0,48) - is what selecting the row lands on.
  await expect(page.getByTestId("panel-region")).toContainText("(36,4)");
  // ah-r5fg: the report prints this hex's gate, and the Region pane says so in its own words.
  await expect(page.getByTestId("panel-region")).toContainText("There is a Gate here (Gate 987).");
});

/**
 * Hovering a route draws it and frames it (ah-60m).
 *
 * The best route in this fixture runs (36,4) to (0,48), most of the way across the map, so one end
 * is always off screen: hovering the row must move the map to hold both, and looking away must put
 * it back exactly. `AppShell` has no unit test - this package's tests have no DOM - so this walk is
 * the only thing that proves the travel and the return.
 */
test("hovering a trade route draws it, frames it, and puts the map back", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "Trade arrow game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  await page.setInputFiles('input[type="file"]', {
    name: "f42-t42.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(F42_T42, "utf8")
  });
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(F42_T42_TURN));
  await choose(page, "f42-t82.rep", F42_T82);
  await expect(page.getByTestId("app-header")).toContainText(turnInHeader(F42_T82_TURN));

  await page.getByTestId("trade-chip").click();
  const panel = page.getByTestId("trade-panel");
  await expect(panel).toBeVisible();

  const world = page.getByTestId("map-world");
  const before = await world.getAttribute("transform");

  await panel.getByTestId("trade-route-0").hover();
  const arrow = page.getByTestId("trade-arrow");
  await expect(arrow).toHaveCount(1);
  // A circuit: chocolate out, perfume back, so coins travel a second lane for the way back.
  await expect(arrow.locator("line.trade-track")).toHaveCount(2);
  await expect(world).not.toHaveAttribute("transform", before ?? "");

  // Looking away undoes the whole gesture - the arrow and the view together.
  await page.getByTestId("trade-chip").hover();
  await expect(arrow).toHaveCount(0);
  await expect(world).toHaveAttribute("transform", before ?? "");

  // Dismissed from under the pointer - Escape with the cursor still on the row - the popover
  // unmounts without that row ever firing pointerleave. Reopening it must draw nothing until a row
  // is hovered again, so the route has to be forgotten rather than merely hidden (Copilot, #398).
  await panel.getByTestId("trade-route-0").hover();
  await expect(arrow).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(world).toHaveAttribute("transform", before ?? "");

  await page.getByTestId("trade-chip").click();
  await expect(panel).toBeVisible();
  await expect(arrow).toHaveCount(0);
  await expect(world).toHaveAttribute("transform", before ?? "");
});

test("an order with the wrong argument is caught, and the offending word quoted", async ({
  page
}) => {
  await loadReport(page);
  await silenceIdleUnits(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // GIVE takes a quantity before the item, and "swords" is not one. Only a parser that reads the
  // arguments finds this; checking the command name alone accepts it.
  await fillOrders(page, "GIVE 0 swords");

  const problems = page.getByTestId("orders-diagnostics");
  await expect(problems).toContainText("found \"swords\"");
  // The word itself, quoted out of the line by column, so the player is not left counting across.
  await expect(page.getByTestId("orders-diagnostic-token")).toHaveText("swords");
  await expect(page.getByTestId("orders-status")).toContainText("1 error");

  // Corrected, the syntax error goes.
  await fillOrders(page, "GIVE 0 10 swords");
  await expect(page.getByTestId("orders-status")).toContainText("0 errors");

  // What is left is a different objection, and a true one (#82): Seven of Eight carries a leader
  // and nothing else, so there are no ten swords to give. Reading the arguments cannot find that -
  // it takes the report. Seven of Eight shares (ah-j2w), so the shortfall is judged against the
  // hex rather than counted against this unit's own orders - it shows in the region panel, not
  // here, and does not add to this unit's warning count.
  await expect(page.getByTestId("region-problems")).toContainText("sword");
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(0);
  await expect(page.getByTestId("orders-status")).toContainText("0 warnings");

  // An order the unit can actually carry out leaves this unit with nothing to say, and since
  // ah-fjty the hex has nothing to say about maintenance either: unit 18642 is a leader owing $50
  // with neither silver nor food, and the faction's unclaimed silver (this report's header states
  // $6,038) pays it at step 7 of the payment order. What is left is the sword this test is about.
  await fillOrders(page, "@work");
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(0);
  await expect(page.getByTestId("orders-status")).toContainText("0 warnings");
  await expect(page.getByTestId("region-problems")).not.toContainText("upkeep");
});

test("a TURN block left open is reported against the unit that wrote it", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // The block is closed by ENDTURN, and is not. The core always found this, but filed it against
  // the line that discovered it - the *next* unit's line - which is outside this unit's block, so
  // the panel showed the unit that wrote it nothing at all.
  await fillOrders(page, "turn\nstudy illu");

  const problems = page.getByTestId("orders-diagnostics");
  await expect(problems).toContainText("never closed by ENDTURN");
  await expect(problems).toContainText("line 1");
  await expect(page.getByTestId("orders-status")).toContainText("1 error");

  // Closed, it is accepted.
  await fillOrders(page, "turn\nstudy illu\nendturn");
  await expect(page.getByTestId("orders-status")).toContainText("0 errors");
});

test("an item the catalogue does not know is a warning rather than an error", async ({ page }) => {
  await loadReport(page);
  await silenceIdleUnits(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // The shape is right, so this is not a refusal - the catalogue is scraped and may simply be
  // missing an entry. It is said out loud all the same, because it is usually a typo.
  await fillOrders(page, "GIVE 0 10 swordz");

  await expect(page.getByTestId("orders-diagnostics")).toContainText("swordz");
  const status = page.getByTestId("orders-status");
  await expect(status).toContainText("1 warning");
  await expect(status).toContainText("0 errors");
  await expect(page.getByTestId("orders-diagnostic")).toHaveAttribute("data-severity", "warning");
});

test("a foreign unit can be inspected but not ordered", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await selectUnit(page, FOREIGN_UNIT);

  // Inspecting a neighbour is legitimate; ordering one is not.
  await expect(page.getByTestId("panel-unit")).toContainText("Elder Tree Forests");
  await expect(page.getByTestId("panel-unit")).toContainText("not your faction");

  const locked = page.getByTestId("orders-locked");
  await expect(locked).toHaveAttribute("data-lock", "foreign");
  await expect(locked).toContainText("Elder Tree Forests");
  await expect(page.getByTestId("orders-input")).toHaveCount(0);
});

/**
 * The table truncates Skills and Items to fit, so resting on a row spells out what was cut.
 *
 * It waits: a pointer crossing the table on its way to the map must not leave a trail of
 * tooltips behind it, so the summary is only worth showing once the user has stopped.
 */
test("resting on a unit row summarises it", async ({ page }) => {
  // The wait is measured in page time the walk advances itself, not raced against the wall clock:
  // a real 100 ms sleep let a loaded runner reach the "not yet" check after the tooltip was due
  // (ah-vvkzr). Installed before the first navigation, and resumed so the report loads normally.
  await page.clock.install();
  await page.clock.resume();
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await expect(row).toBeVisible();
  const tip = page.getByTestId("unit-tooltip");

  // Held still before the pointer arrives, so no hover timer exists yet for the freeze to fire.
  await freezeClock(page);
  // The Name cell, not the row's centre: since `ah-rgkk.1` every cell has its own popup, and a
  // row's centre is whichever column happens to sit there.
  await row.locator('td[data-column="name"]').hover();
  // A moment short of the delay, taken from the constant itself rather than written out: changing
  // the delay must not quietly turn this into a check made after the tooltip was already due.
  await page.clock.runFor(HOVER_DELAY_MS - 1);
  await expect(tip).toHaveCount(0);

  await page.clock.runFor(1);
  await expect(tip).toBeVisible();
  await page.clock.resume();
  await expect(tip).toContainText("Seven of Eight (18642)");
  // Every skill and every item, not the truncated summary the row has room for.
  await expect(tip).toContainText("manipulation MANI");
  await expect(tip).toContainText("stealth STEA");
  await expect(tip).toContainText("observation OBSE");
  await expect(tip).toContainText("leader LEAD");

  // It is on screen, which a tooltip placed off the edge of the window would not be.
  const box = (await tip.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);

  // Leaving the row takes it away at once.
  await page.getByTestId("panel-region").hover();
  await expect(tip).toHaveCount(0);
});

test("a hex with no units leaves the detail panel empty and orders refused", async ({ page }) => {
  await loadReport(page);

  // A hex known only from a neighbour's exits carries no units at all.
  await selectHex(page, "1:7,51");

  await expect(page.getByTestId("panel-unit")).toContainText("No unit selected");
  await expect(page.getByTestId("orders-locked")).toHaveAttribute("data-lock", "no-unit");
});

test("changing hex moves the selection to a unit in the new one", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");

  await selectHex(page, "1:26,52");

  // The old hex's unit is gone from the panel rather than lingering over a list it is not in.
  await expect(page.getByTestId("panel-unit")).not.toContainText("Seven of Eight");
  await expect(page.getByTestId("panel-unit")).not.toContainText("No unit selected");
});

test("editing orders changes only the selected unit's block", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "@work");
  await expect(page.getByTestId("orders-status")).toContainText("0 errors");

  // The other unit's block is untouched by that edit.
  await selectHex(page, "1:26,52");
  await selectUnit(page, "13401");
  await expectOrders(page, /@prepare staf/);
});

test("panels fold away and come back", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const region = page.getByTestId("panel-region");
  await expect(region).toHaveAttribute("data-collapsed", "false");

  await region.getByRole("button", { name: /Region/ }).click();
  await expect(region).toHaveAttribute("data-collapsed", "true");
  await expect(region).toContainText("Region");

  await region.getByRole("button", { name: /Region/ }).click();
  await expect(region).toHaveAttribute("data-collapsed", "false");
});

/**
 * The tallest a title bar can be.
 *
 * The bar is `h-7`, so 28px, and the frame adds a border above and below it. Bounded rather than
 * measured exactly: the rounding differs between the browsers this suite runs in, and what these
 * tests are about is a strip rather than a slab.
 */
const STRIP_HEIGHT = 40;

/** Turns the movement planner's feature flag on through the settings dialog, as a player would. */
async function enableMovementPlanner(page: Page) {
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-movement-planner").check();
  await page.keyboard.press("Escape");
}

/** Folds a panel by its own toggle, which is the only expanded control in its header. */
async function foldPanel(page: Page, panel: string) {
  const section = page.getByTestId(`panel-${panel}`);
  await section.getByRole("button", { expanded: true }).click();
  await expect(section).toHaveAttribute("data-collapsed", "true");
}

/** Unfolds a folded panel again, by the same toggle. */
async function unfoldPanel(page: Page, panel: string) {
  const section = page.getByTestId(`panel-${panel}`);
  await section.getByRole("button", { expanded: false }).click();
  await expect(section).toHaveAttribute("data-collapsed", "false");
}

test("a folded panel shrinks to its title bar", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await waitForStableBox(page, "region");
  const open = await boxOf(page, "region");
  expect(open.height).toBeGreaterThan(100);

  await foldPanel(page, "region");

  // Issue #60: the body used to go and the frame used to stay, leaving a full-height empty slab
  // over the map.
  const strip = await boxOf(page, "region");
  expect(strip.height).toBeLessThan(STRIP_HEIGHT);
  // Sideways it does not move, so re-opening it is a click in the same place.
  expect(strip.width).toBeCloseTo(open.width, 0);
  expect(strip.y).toBeCloseTo(open.y, 0);
});

/**
 * The tallest the header may be at the pinned viewport, in pixels.
 *
 * Measured, not chosen: on 2026-08-28, after ah-30hg.2 folded the three amber advisory chips into
 * one, the header rendered at 37px on both the desktop shell and web, at the pinned 1280x720
 * viewport with a 16px root font. The budget is ~125% of that - loose enough that an ordinary
 * change does not trip it, tight enough that one more chip or a step up in the type scale does.
 *
 * It was 91 while the desktop shell still gave the actions group a row of its own, 4.75px over what
 * one line would take. Folding the chips saved ~216px on the game-state group, which closed that
 * gap with about 211px to spare - so a fourth advisory now costs a tab in the report panel rather
 * than a row here.
 *
 * Raising it is allowed and deliberate - a bead that genuinely needs a taller header changes this
 * number in the same commit as the header change, which is the whole point of ah-csni: the cost
 * lands on the change that caused it instead of on two unrelated drag tests a day later.
 */
const HEADER_BUDGET_PX = 46;

test("the header fits its budget, so a taller one fails here and not somewhere else", { tag: BOTH_SHELLS_TAG }, async ({
  page
}) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await waitForSettledHeader(page);

  const header = (await page.getByTestId("app-header").boundingBox())!;
  const rootFontPx = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).fontSize)
  );
  const viewportPx = page.viewportSize()!.height;

  // The ceiling itself: a chip, a control moved in, or a step up in the type scale trips this.
  expect(header.height).toBeLessThanOrEqual(HEADER_BUDGET_PX);

  // And the part that earns its keep: the header has not eaten so much of the vertical budget that
  // the orders editor's pin is already at its ceiling. Without this, that shows up as a *drag* test
  // failing somewhere else entirely - four incidents in five days.
  expect(railHasRoomToDrag(railRemFor(viewportPx, header.height, rootFontPx))).toBe(true);

  const group = (await page.getByTestId("header-game-state").boundingBox())!;
  // One line of chips. The group is `min-h-9`, so 36 is the unwrapped height and anything above it
  // is the row that wrapped - the whole of ah-30hg, and what silently costs every panel column 29px.
  expect(group.height).toBeLessThanOrEqual(36);
});

/**
 * A window with room for the orders/unit split to actually move.
 *
 * At the pinned viewport the editor's pin can already sit at its own ceiling once the header is
 * full (ah-1uj, ah-csni), so a test *about the drag mechanism* needs headroom the default does not
 * promise. Declaring it here is the point: these tests were the only ones that noticed, and they
 * noticed by failing.
 */
async function withRoomToDrag(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** Restores the default split, so later tests inherit the look they expect. */
async function resetSplit(page: Page) {
  await page.getByTestId("panel-splitter").dblclick();
}

test("the unit/orders split drags at the grip and survives a reload", async ({ page }) => {
  await loadReport(page);
  // The pinned window (1280x720, see playwright.config.ts) leaves the orders editor's pin already
  // at its own ceiling once
  // enough advisory-check chips share the header with it (ah-1uj is one of several) - dragging it
  // taller would then have nowhere to go, whatever the gesture. A taller window gives the split
  // room to move regardless of how many chips the header carries; this test is about the drag
  // mechanism, not about how little of it fits in the header's own default height.
  await withRoomToDrag(page);
  await selectHex(page, "1:7,53");
  // Before any geometry is read: the problems chip wraps the header onto a second row shortly
  // after the hex is selected, and every panel column below it loses that row's height.
  await waitForSettledHeader(page);
  const headerBefore = (await page.getByTestId("app-header").boundingBox())!.height;
  // Selecting a hex opens the panels; measuring "before" while that settles - slower or busier on
  // CI than locally - would pin a mid-animation size rather than the resting one.
  await waitForStableHeight(page, "orders");

  const before = await boxOf(page, "orders");
  const grip = page.getByTestId("panel-splitter");
  const gripBox = (await grip.boundingBox())!;
  const start = { x: gripBox.x + gripBox.width / 2, y: gripBox.y + gripBox.height / 2 };

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y - 120, { steps: 5 });
  await page.mouse.up();

  await expect.poll(async () => (await boxOf(page, "orders")).height).toBeGreaterThan(
    before.height + 20
  );

  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await selectHex(page, "1:7,53");
  // The reload rebuilds the page, so the validation round trip runs again and the chip arrives
  // again: the header is back to one row until it does.
  await waitForSettledHeader(page);
  await expect.poll(async () => (await boxOf(page, "orders")).height).toBeGreaterThan(
    before.height + 20
  );

  // The header is what this test's geometry is measured against, on both sides of the reload. It
  // grows a row when the problems chip lands and takes 29px off every panel column; `before` is
  // `min(19rem, 0.55 x rail)` here, so a row landing after it would move this comparison by 15.9px.
  // If it moves, say so here rather than in the height comparison below.
  expect((await page.getByTestId("app-header").boundingBox())!.height).toBeCloseTo(headerBefore, 0);

  await resetSplit(page);
  await expect.poll(async () => (await boxOf(page, "orders")).height).toBeCloseTo(
    before.height,
    0
  );
});

/**
 * In a short window the right column cannot hold its floors, and it used to run down under the units
 * dock, taking the orders splitter with it (ah-hgyl). The dock now yields first, down to its own
 * one-row floor, and whatever the column still cannot hold scrolls inside the column, so the
 * splitter never lies under the dock at any height.
 */
test("in a short window the orders splitter stays clear of the units dock and takes the mouse", { tag: BOTH_SHELLS_TAG }, async ({
  page
}) => {
  await page.setViewportSize({ width: 1200, height: 720 });
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await waitForSettledHeader(page);
  const grip = page.getByTestId("panel-splitter");
  const dock = page.locator('[data-map-overlay="bottom"]');

  for (let height = 720; height >= 350; height -= 10) {
    await page.setViewportSize({ width: 1200, height });
    await expect(grip).toBeInViewport();
    const strip = (await grip.boundingBox())!;
    const pane = (await dock.boundingBox())!;
    expect(strip.y + strip.height, `the orders splitter's strip at ${height}px`).toBeLessThanOrEqual(
      pane.y + 0.5
    );
    // The dock is still on screen, title bar and all.
    expect(pane.y + pane.height, `the units dock at ${height}px`).toBeLessThanOrEqual(height);
  }

  // At 1200x350 the strip is the mouse's to grab: its middle row hits the grip, and pressing
  // there starts the splitter's own drag (its pill widens) rather than anything of the dock's.
  const strip = (await grip.boundingBox())!;
  const middle = { x: strip.x + strip.width / 2, y: strip.y + strip.height / 2 };
  const hit = await page.evaluate(({ x, y }) => {
    const top = document.elementFromPoint(x, y);
    return Boolean(top && document.querySelector('[data-testid="panel-splitter"]')?.contains(top));
  }, middle);
  expect(hit).toBe(true);
  const pill = grip.locator("div").first();
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x, middle.y + 20, { steps: 3 });
  await expect(pill).toHaveClass(/w-12/);
  await page.mouse.up();
  await expect(pill).toHaveClass(/w-8/);

  // Nor can the dock be dragged up over it: dragged as far as it goes, it stops short of the strip.
  await page.setViewportSize({ width: 1200, height: 720 });
  const unitsGrip = page.getByTestId("units-splitter");
  const from = (await unitsGrip.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, 60, { steps: 6 });
  await page.mouse.up();
  const raised = (await grip.boundingBox())!;
  const raisedDock = (await dock.boundingBox())!;
  expect(raised.y + raised.height).toBeLessThanOrEqual(raisedDock.y + 0.5);
  // And the height the drag stored is the height drawn: the drag stops where the layout does,
  // rather than storing seven tenths of the column while the dock shows less.
  const storedPx = Number(await unitsGrip.getAttribute("aria-valuenow")) * 16;
  expect(Math.abs(storedPx - raisedDock.height)).toBeLessThan(2);
  await unitsGrip.dblclick();
});

/** The left or right overlay pane's current width, in CSS pixels. */
async function overlayWidth(page: Page, edge: "left" | "right") {
  const box = await page.locator(`[data-map-overlay="${edge}"]`).boundingBox();
  expect(box).not.toBeNull();
  return box!.width;
}

test("a rail drags at its edge pill and survives a reload", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const before = await overlayWidth(page, "left");
  const grip = page.getByTestId("rail-splitter-left");
  const gripBox = (await grip.boundingBox())!;
  const start = { x: gripBox.x + gripBox.width / 2, y: gripBox.y + gripBox.height / 2 };

  // The left rail grows when the pointer moves toward the map, i.e. to the right.
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 100, start.y, { steps: 5 });
  await page.mouse.up();

  await expect.poll(async () => overlayWidth(page, "left")).toBeGreaterThan(before + 80);

  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await selectHex(page, "1:7,53");
  await expect.poll(async () => overlayWidth(page, "left")).toBeGreaterThan(before + 80);

  await grip.dblclick();
  await expect.poll(async () => overlayWidth(page, "left")).toBeCloseTo(before, 0);
});

/** The units pane's outer height, as the player sees it. */
async function unitsPaneHeight(page: Page): Promise<number> {
  return (await boxOf(page, "units")).height;
}

test("the units pane drags at its grip and survives a reload", async ({ page }) => {
  await loadReport(page);
  // The pane may not be dragged into what the right column above it needs for its floors
  // (ah-hgyl), which at the pinned 1280x720 leaves it about 40px to grow; this test is about the
  // drag mechanism, so it takes a window with room for it.
  await withRoomToDrag(page);
  await selectHex(page, "1:7,53");

  const before = await unitsPaneHeight(page);
  const grip = page.getByTestId("units-splitter");
  const gripBox = (await grip.boundingBox())!;
  const start = { x: gripBox.x + gripBox.width / 2, y: gripBox.y + gripBox.height / 2 };

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y - 120, { steps: 5 });
  await page.mouse.up();

  await expect.poll(async () => unitsPaneHeight(page)).toBeGreaterThan(before + 80);

  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await selectHex(page, "1:7,53");
  await expect.poll(async () => unitsPaneHeight(page)).toBeGreaterThan(before + 80);

  await grip.dblclick();
  await expect.poll(async () => unitsPaneHeight(page)).toBeCloseTo(before, 0);
});

test("a dragged units pane keeps its height on a hex with fewer units and on an empty one", async ({
  page
}) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const grip = page.getByTestId("units-splitter");
  const gripBox = (await grip.boundingBox())!;
  const start = { x: gripBox.x + gripBox.width / 2, y: gripBox.y + gripBox.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y - 120, { steps: 5 });
  await page.mouse.up();
  const dragged = await unitsPaneHeight(page);

  // (1:7,51) is known only from a neighbour's exits and carries no units at all - the dragged
  // height must not shrink to fit it, which is the whole point of a dragged height being the
  // height rather than a ceiling (ah-2r3).
  await selectHex(page, "1:7,51");
  await expect(page.getByTestId("panel-units")).toContainText("No units reported in this hex.");
  expect(await unitsPaneHeight(page)).toBeCloseTo(dragged, 0);

  await selectHex(page, "1:7,53");
  expect(await unitsPaneHeight(page)).toBeCloseTo(dragged, 0);

  await grip.dblclick();
});

test("folding the units pane hides its grip", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await expect(page.getByTestId("units-splitter")).toBeVisible();

  await foldPanel(page, "units");
  await expect(page.getByTestId("units-splitter")).toHaveCount(0);

  await unfoldPanel(page, "units");
  await expect(page.getByTestId("units-splitter")).toBeVisible();
});

test("folding the unit panel hides the grip and hands the column to the editor", async ({
  page
}) => {
  await loadReport(page);
  // See "the unit/orders split drags..." above: at the default window height the editor's pin can
  // already sit at its own ceiling once enough advisory-check chips share the header with it, and
  // this test drags it taller twice over.
  await withRoomToDrag(page);
  await selectHex(page, "1:7,53");
  // Before any geometry is read: the problems chip wraps the header onto a second row shortly
  // after the hex is selected, and every panel column below it loses that row's height.
  await waitForSettledHeader(page);
  const headerBefore = (await page.getByTestId("app-header").boundingBox())!.height;
  // Selecting a hex opens the panels; measuring "before" while that settles - slower or busier on
  // CI than locally - would pin a mid-animation size rather than the resting one.
  await waitForStableHeight(page, "orders");

  const before = await boxOf(page, "orders");
  const grip = page.getByTestId("panel-splitter");
  const gripBox = (await grip.boundingBox())!;
  const start = { x: gripBox.x + gripBox.width / 2, y: gripBox.y + gripBox.height / 2 };

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y - 60, { steps: 5 });
  await page.mouse.up();
  // Polled, not a single read: the resize can still be settling (a CSS transition) the instant
  // after the pointer lifts, slower or busier on CI than locally.
  await expect
    .poll(async () => (await boxOf(page, "orders")).height)
    .toBeGreaterThan(before.height);
  const dragged = await boxOf(page, "orders");

  await foldPanel(page, "unit");
  await expect(grip).not.toBeVisible();
  await expect
    .poll(async () => (await boxOf(page, "orders")).height)
    .toBeGreaterThan(dragged.height);

  await unfoldPanel(page, "unit");
  await expect(grip).toBeVisible();
  await expect.poll(async () => (await boxOf(page, "orders")).height).toBeCloseTo(
    dragged.height,
    0
  );

  // The header is what this test's geometry is measured against. It grows a row when the problems
  // chip lands, ~310ms in, and takes 29px off every panel column - which is the whole of the
  // 1.9375px this test used to fail by. If it moves here, say so here.
  expect((await page.getByTestId("app-header").boundingBox())!.height).toBeCloseTo(headerBefore, 0);

  await resetSplit(page);
});

test("the orders editor takes the space a folded unit panel leaves", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  const pinned = await boxOf(page, "orders");

  await foldPanel(page, "unit");

  expect((await boxOf(page, "unit")).height).toBeLessThan(STRIP_HEIGHT);

  // The space goes to the panel beside it rather than to the map: the editor grows, and it grows
  // upward into what the unit panel gave up rather than pushing the column off the floor.
  const grown = await boxOf(page, "orders");
  expect(grown.height).toBeGreaterThan(pinned.height);
  expect(grown.y).toBeLessThan(pinned.y);
});

/** Any hex, not the pressed one, whose middle falls inside `rect` - or null if none does. */
async function hexUnder(
  page: Page,
  rect: { left: number; right: number; top: number; bottom: number }
) {
  return page.evaluate((r) => {
    for (const hex of document.querySelectorAll<SVGPolygonElement>("polygon[data-region-id]")) {
      if (hex.getAttribute("aria-pressed") === "true") {
        continue;
      }
      const box = hex.getBoundingClientRect();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      if (x > r.left && x < r.right && y > r.top && y < r.bottom) {
        return { regionId: hex.getAttribute("data-region-id") ?? "", x, y };
      }
    }
    return null;
  }, rect);
}

test("the map under a folded panel can be clicked", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");

  // The whole right-hand column, so what is freed is a rectangle rather than a sliver: with both
  // folded the column is two title bars and live map below them. Two, not three: the unit panel
  // and the movement planner share one slot and one fold since ah-zh5i.2.
  const covered = await boxOf(page, "orders");
  await foldPanel(page, "unit");
  await foldPanel(page, "orders");
  const strip = await boxOf(page, "orders");

  // The ground the column used to stand on and no longer does.
  const freed = {
    left: covered.x,
    right: covered.x + covered.width,
    top: strip.y + strip.height,
    bottom: covered.y + covered.height
  };

  // Which hex is under there depends on where the map framed itself, so it is asked for rather
  // than assumed. The units pane's own default height (ah-2r3) leaves less of the window for the
  // map than the old row-hugging pane did, so the fit taken before anything was selected now
  // sits further in and no hex reaches this corner unaided - so any hex is dragged there instead
  // of hoping one already sits under it. A pan moves the whole world by exactly the pointer's own
  // travel, so aiming at any hex's own centre and asking for the freed rectangle's centre lands it
  // there regardless of where the fit happened to leave it.
  let target = await hexUnder(page, freed);
  if (!target) {
    const anyHex = await page.evaluate(() => {
      for (const hex of document.querySelectorAll<SVGPolygonElement>("polygon[data-region-id]")) {
        if (hex.getAttribute("aria-pressed") === "true") {
          continue;
        }
        const box = hex.getBoundingClientRect();
        return { regionId: hex.getAttribute("data-region-id") ?? "", x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
      return null;
    });
    if (anyHex) {
      const destX = (freed.left + freed.right) / 2;
      const destY = (freed.top + freed.bottom) / 2;
      await page.mouse.move(anyHex.x, anyHex.y);
      await page.mouse.down();
      await page.mouse.move(destX, destY, { steps: 10 });
      await page.mouse.up();
      target = await hexUnder(page, freed);
    }
  }
  expect(target, "no hex sits under the folded panels, even panned").not.toBeNull();

  // `page.mouse` rather than `locator.click()`: before this was fixed the overlay swallowed the
  // click, and Playwright reports that as "element intercepts pointer events" - a murkier failure
  // than the selection simply not moving.
  await page.mouse.click(target!.x, target!.y);

  const [, coordinates] = target!.regionId.split(":");
  await expect(page.getByTestId("panel-units")).toContainText(`(${coordinates})`);
});

test("a folded panel is still folded after a reload", async ({ page }) => {
  await loadReport(page);

  const region = page.getByTestId("panel-region");
  await region.getByRole("button", { name: /Region/ }).click();
  await expect(region).toHaveAttribute("data-collapsed", "true");

  await page.reload();

  // The layout the user arranged outlives the reload, and since issue #34 so does the turn: the
  // game reopens on what was last worked on rather than on an empty workspace over a full database.
  await expect(page.getByTestId("panel-region")).toHaveAttribute("data-collapsed", "true");
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
});

test("every control that acts on the map view sits in one strip", { tag: BOTH_SHELLS_TAG }, async ({ page }) => {
  await loadReport(page);

  // ah-ljil: the zoom buttons moved up from the map's own top-right corner into the strip that
  // holds the Badges chip, so the two halves of one job are no longer in two corners.
  const chips = page.getByTestId("layer-chips");
  await expect(chips.getByRole("button", { name: "Badges", exact: true })).toBeVisible();
  await expect(chips.getByRole("button", { name: "Zoom in", exact: true })).toBeVisible();
  await expect(chips.getByRole("button", { name: "Zoom out", exact: true })).toBeVisible();
  await expect(chips.getByRole("button", { name: "Zoom to fit", exact: true })).toBeVisible();

  // Exactly one element marked as covering the top edge, which is what zoom-to-fit measures: two
  // would ask `useOverlayInsets` to union a pair on one edge, and none would let the fit frame the
  // world under the controls.
  await expect(page.locator('[data-map-overlay="top"]')).toHaveCount(1);

  // The strip lives inside the top forty-eight pixels of the map, which is the only band the
  // inspector panels' full-bleed overlay leaves clickable.
  const box = await chips.boundingBox();
  const map = await page.getByTestId("map-canvas").boundingBox();
  expect(box && map && box.y + box.height - map.y).toBeLessThanOrEqual(48);
});

/**
 * ah-v09e, both halves. The strip carries a `backdrop-blur`, which opens a stacking context, so an
 * open menu's own z-order can never lift it over the panel column on its own: the strip is lifted
 * instead, and only while a menu is open. Lifted always, it swallows clicks meant for whatever sits
 * under it. ah-ljil moved the zoom buttons into this strip, and this is what must have survived.
 */
test("the badge menu's lower rows take clicks, and give the map back when it closes", { tag: BOTH_SHELLS_TAG }, async ({
  page
}) => {
  await loadReport(page);

  const trigger = page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true });
  await trigger.click();
  const menu = page.getByTestId("badge-menu");
  const lowest = menu.getByRole("checkbox").last();
  const wasChecked = await lowest.isChecked();
  await lowest.click();
  expect(await lowest.isChecked()).toBe(!wasChecked);

  // Closed, the strip must stop claiming that area: whatever the menu covered takes clicks again.
  const where = await lowest.boundingBox();
  // Asserted rather than defaulted: a null box would otherwise send `elementFromPoint` to the
  // window's top-left corner, where it finds no strip and the test passes having checked nothing.
  expect(where).not.toBeNull();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  const under = await page.evaluate(
    (point) =>
      document
        .elementFromPoint(point.x, point.y)
        ?.closest("[data-testid='layer-chips']") === null,
    { x: where!.x + 4, y: where!.y + 4 }
  );
  expect(under).toBe(true);
});

test("the layer toggles live in settings, not over the map", async ({ page }) => {
  await loadReport(page);

  // ah-l9mp: staleness and movement moved into Settings > Global and gave the band back to the
  // map. The strip survives with the badge chip alone.
  const chips = page.getByTestId("layer-chips");
  await expect(chips.getByRole("checkbox")).toHaveCount(0);
  await expect(chips.getByRole("button", { name: "Badges", exact: true })).toBeVisible();

  await page.getByTestId("settings-indicator").click();
  const staleness = page.getByTestId("settings-layer-staleness");
  await expect(staleness).toBeChecked();
  await staleness.uncheck();
  await expect(staleness).not.toBeChecked();
  // ah-7czr: never-visited hexes have their own switch, independent of Staleness.
  const unvisited = page.getByTestId("settings-layer-unvisited");
  await expect(unvisited).toBeChecked();
  await unvisited.uncheck();
  await expect(unvisited).not.toBeChecked();
  await expect(page.getByTestId("settings-layer-movement")).toBeChecked();
  await page.keyboard.press("Escape");

  await expect(page.getByTestId("map-canvas")).toBeVisible();

  // The choice is the workspace store's, and it was already persisted - a reload must not undo it.
  await page.reload();
  await expect(page.getByTestId("map-canvas")).toBeVisible();
  await page.getByTestId("settings-indicator").click();
  await expect(page.getByTestId("settings-layer-staleness")).not.toBeChecked();
  await expect(page.getByTestId("settings-layer-unvisited")).not.toBeChecked();
  await page.keyboard.press("Escape");
});

/**
 * ah-4b4: the nexus used to be filed on the surface at (0,0), sharing the surface origin's
 * identity. A fresh faction's very first turn is nothing but the nexus, so it is the one report
 * that exercises this without any other setup.
 */
test("a first turn opens on the nexus, on a level of its own", async ({ page }) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Nexus game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  await page.setInputFiles('input[type="file"]', {
    name: "turn-0.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(readReport("g2f42t0"), "utf8")
  });

  await expect(page.getByTestId("import-status")).toContainText("1 region ·");

  // ah-l9mp: the level reads from the top bar now, and a single level is text rather than a
  // dead select.
  const header = page.getByTestId("app-header");
  await expect(header).toContainText("nexus");
  await expect(header.getByLabel("Map level")).toHaveCount(0);

  await selectHex(page, "0:0,0");
  await expect(page.getByTestId("panel-region")).toContainText("nexus (0,0)");
});

/**
 * ah-l9mp: the level moved out of the strip over the map and into the top bar, where it is
 * glanceable. A game that knows more than one level gets a real control there, and changing it
 * changes the level the map is drawn for.
 */
test("the level selector in the header changes level", { tag: BOTH_SHELLS_TAG }, async ({ page }) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Two levels");
  await expect(page.getByTestId("app-header")).toBeVisible();

  // The t0 report is the nexus alone; t23 is the surface. Together the game knows two levels, which
  // is what puts a real control in the header rather than a word.
  await page.setInputFiles('input[type="file"]', {
    name: "turn-0.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(readReport("g5f21t0"), "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("region");
  await page.setInputFiles('input[type="file"]', {
    name: "turn-23.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(readReport("g5f21t23"), "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("region");

  const selector = page.getByTestId("app-header").getByLabel("Map level");
  await expect(selector).toBeVisible();
  const values = await selector.locator("option").evaluateAll((options) =>
    options.map((option) => (option as HTMLOptionElement).value)
  );
  expect(values.length).toBeGreaterThan(1);

  // The nexus hex, which exists on the nexus level and nowhere else - so it is the map's own
  // answer to which level is being drawn, rather than the selector repeating itself back.
  const nexusHex = page.getByRole("button", { name: "hex 0:0,0", exact: true });

  const current = await selector.inputValue();
  const other = values.find((value) => value !== current) ?? current;
  await selector.selectOption(other);
  await expect(selector).toHaveValue(other);
  await expect(page.getByTestId("map-canvas")).toBeVisible();
  await expect(nexusHex).toHaveCount(other === "0" ? 1 : 0);

  await selector.selectOption(current);
  await expect(nexusHex).toHaveCount(current === "0" ? 1 : 0);
});

/**
 * The badges are what a hex says over its terrain, and a busy level says a great deal at once.
 * Each kind is switchable on its own - turning off the settlement names used to mean turning off
 * nothing, because the only controls were "units" and "structures" over nine kinds of mark - and
 * the set a player settles on is a preference, so it outlives a reload.
 */
test("each badge can be turned off on its own, and the set survives a reload", { tag: BOTH_SHELLS_TAG }, async ({ page }) => {
  await loadReport(page);

  const map = page.getByTestId("map-canvas");
  // The units pane's own default height (ah-2r3) leaves less of the window for the map than the
  // old row-hugging pane did, so the initial fit now lands a touch further out than the tier
  // that draws building glyphs at all - a couple of zoom-in steps is what every other test that
  // cares about mark detail already does (see "the map carries less detail the further out it is
  // zoomed").
  for (let step = 0; step < 3; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  // The atlas draws a settlement as a keep; the committed turn 71 has towns on it.
  const settlements = map.locator('[data-mark="settlement"]');
  const units = map.locator('[data-shield="own"]');
  await expect(settlements.first()).toBeVisible();

  const trigger = page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true });
  await expect(trigger).toHaveAttribute("data-badges-all", "true");

  await trigger.click();
  const badges = page.getByTestId("badge-menu");
  await expect(badges.getByRole("checkbox", { name: "Settlements", exact: true })).toBeChecked();

  await badges.getByRole("checkbox", { name: "Settlements", exact: true }).uncheck();
  // The chip itself says the map is showing less than everything, without the panel being open.
  await expect(trigger).toHaveAttribute("data-badges-all", "false");
  await expect(settlements).toHaveCount(0);
  // Only its own: the player's own units in those hexes are still drawn. The own shield
  // specifically, rather than any unit mark - a hex whose only remaining mark was a monster's
  // would otherwise satisfy this.
  await expect(units.first()).toBeVisible();

  await page.reload();
  // The unit marks first: a map that has not finished restoring turn 71 draws no settlement mark
  // either, so "no keeps" only means the badge survived once there is something on the map to miss.
  await expect(
    page.getByTestId("map-canvas").locator('[data-shield="own"]').first()
  ).toBeVisible();
  await expect(page.getByTestId("map-canvas").locator('[data-mark="settlement"]')).toHaveCount(0);
  await page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true }).click();
  await expect(
    page.getByTestId("badge-menu").getByRole("checkbox", { name: "Settlements", exact: true })
  ).not.toBeChecked();

  // And All brings the whole set back, which is the way out of a map cleared down to its terrain.
  await page.getByTestId("badge-menu").getByRole("button", { name: "All", exact: true }).click();
  await expect(
    page.getByTestId("map-canvas").locator('[data-mark="settlement"]').first()
  ).toBeVisible();
});

/**
 * Biome symbols (ah-d9jb.4) sit in the Badges menu under a Terrain heading of their own, but are
 * not a badge: off for every player until chosen, untouched by All and None, and never what lights
 * the chip. Once on they are sprinkled over the terrain at close and middle zoom, gone far out, and
 * the choice survives a reload like the badges do.
 */
test("biome symbols can be turned on from the Badges menu, are left alone by None, and survive a reload", async ({
  page
}) => {
  await loadReport(page);

  const map = page.getByTestId("map-canvas");
  const svg = page.locator("[data-testid='map-canvas'] svg");
  const symbols = map.locator("[data-biome-symbol]");
  for (let step = 0; step < 3; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  await expect(svg).not.toHaveClass(/map-far/);
  await expect(symbols).toHaveCount(0);

  const trigger = page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true });
  await expect(trigger).toHaveAttribute("data-badges-all", "true");
  await trigger.click();
  const menu = page.getByTestId("badge-menu");
  await expect(menu.getByText("Terrain", { exact: true })).toBeVisible();
  const box = menu.getByRole("checkbox", { name: "Biome symbols", exact: true });
  await expect(box).not.toBeChecked();

  await box.check();
  await expect(symbols.first()).toBeVisible();
  // Still open, as after every other row, and the chip still says nothing is hidden.
  await expect(menu).toBeVisible();
  await expect(trigger).toHaveAttribute("data-badges-all", "true");

  // None hides every mark and leaves the symbols where they were.
  await menu.getByRole("button", { name: "None", exact: true }).click();
  await expect(box).toBeChecked();
  await expect(symbols.first()).toBeVisible();
  await menu.getByRole("button", { name: "All", exact: true }).click();

  await page.reload();
  await expect(map.locator('[data-shield="own"]').first()).toBeAttached();
  await expect(symbols.first()).toBeAttached();
  await page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true }).click();
  await expect(
    page.getByTestId("badge-menu").getByRole("checkbox", { name: "Biome symbols", exact: true })
  ).toBeChecked();
  await page.keyboard.press("Escape");

  // Far out, where the unit marks and settlement squares go, the symbols go too.
  for (let step = 0; step < 12; step += 1) {
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  }
  await expect(svg).toHaveClass(/map-far/);
  await expect(symbols).toHaveCount(0);
});

/**
 * Hex coordinates (ah-ezyg) are on for every player until turned off: each known hex prints its x,y
 * just inside its top edge, a named hex carries them after its name up close and at its top edge at
 * middle zoom, and far out there are none. The switch sits under a Grid heading at the bottom of
 * the Badges menu, is not a badge (None leaves it, and off never lights the chip), and survives a
 * reload.
 */
test("hex coordinates are printed on the map by default, join a settlement's name up close, and can be switched off for good", async ({
  page
}) => {
  await loadReport(page);

  const map = page.getByTestId("map-canvas");
  const svg = page.locator("[data-testid='map-canvas'] svg").first();
  const labels = map.locator("[data-hex-coords]");
  const tails = map.locator("[data-coords-tail]");
  const zoomTo = async (band: "near" | "mid" | "far") => {
    const button = band === "near" ? "Zoom in" : "Zoom out";
    for (let step = 0; step < 16; step += 1) {
      if (((await svg.getAttribute("class")) ?? "").includes(`map-${band}`)) return;
      await page.getByRole("button", { name: button, exact: true }).click();
    }
    await expect(svg).toHaveClass(new RegExp(`map-${band}`));
  };

  // Up close: every known hex labelled, a settlement's name followed by its coordinates, and the
  // named hex's top-edge label stepping aside for the name.
  await zoomTo("near");
  await expect(labels.first()).toBeVisible();
  await expect(labels.first()).toHaveText(/^\d+,\d+$/);
  await expect(tails.first()).toBeVisible();
  await expect(tails.first()).toHaveText(/^ \d+,\d+$/);
  const named = map.locator("[data-hex-coords][data-named]").first();
  await expect(named).toBeAttached();
  await expect(named).toBeHidden();

  // Middle zoom: the names are gone, so the named hex's coordinates sit at its top edge.
  await zoomTo("mid");
  await expect(named).toBeVisible();

  // Far out: none, though the switch is still on.
  await zoomTo("far");
  await expect(labels).toHaveCount(0);

  await zoomTo("near");
  const trigger = page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true });
  await trigger.click();
  const menu = page.getByTestId("badge-menu");
  await expect(menu.getByText("Grid", { exact: true })).toBeVisible();
  const box = menu.getByRole("checkbox", { name: "Hex coordinates", exact: true });
  await expect(box).toBeChecked();

  // None hides every mark and leaves the coordinates where they were.
  await menu.getByRole("button", { name: "None", exact: true }).click();
  await expect(box).toBeChecked();
  await expect(labels.first()).toBeVisible();
  await menu.getByRole("button", { name: "All", exact: true }).click();

  await box.uncheck();
  await expect(labels).toHaveCount(0);
  await expect(tails).toHaveCount(0);
  // Still open, as after every other row, and the chip does not light for it.
  await expect(menu).toBeVisible();
  await expect(trigger).toHaveAttribute("data-badges-all", "true");

  await page.reload();
  await expect(map.locator('[data-shield="own"]').first()).toBeAttached();
  await zoomTo("near");
  await expect(labels).toHaveCount(0);
  await page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true }).click();
  await expect(
    page.getByTestId("badge-menu").getByRole("checkbox", { name: "Hex coordinates", exact: true })
  ).not.toBeChecked();
});

/**
 * A mark a map look draws where the coordinates go steps down beneath them (ah-qf24), and back
 * when they are switched off. Blueprint letters `TBD` on every never-surveyed sheet right at the top
 * edge, so it is the look that shows it on any report. The drop itself is CSS worked out from
 * `--map-scale`, which only a real engine can prove.
 */
test("a Blueprint revision note steps down beneath a hex's coordinates, and back when they are switched off", async ({
  page
}) => {
  await loadReport(page);
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-map-theme").selectOption("blueprint");
  await page.keyboard.press("Escape");

  const map = page.getByTestId("map-canvas");
  const svg = page.locator("[data-testid='map-canvas'] svg").first();
  await expect(svg).toHaveClass(/map-theme-blueprint/);
  for (let step = 0; step < 16; step += 1) {
    if (((await svg.getAttribute("class")) ?? "").includes("map-near")) break;
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  await expect(svg).toHaveClass(/map-near/);

  const stepped = map.locator("[data-steps-down] [data-note]").first();
  await expect(stepped).toBeAttached();
  // A stepped-down mark and the coordinates printed at the top of the same hex: the hex's own
  // label is a few pixels from its mark, the next one up the column a whole hex away.
  const measure = (selector: string, inView: boolean) =>
    page.evaluate(
      ({ selector, inView }) => {
        // One the player can see, where asked: inside the map's own box.
        const frame = document.querySelector("[data-testid='map-canvas']")!.getBoundingClientRect();
        const mark = [...document.querySelectorAll(selector)]
          .map((element) => element.getBoundingClientRect())
          .find(
            (box) =>
              !inView ||
              (box.top > frame.top + 40 &&
                box.bottom < frame.bottom - 40 &&
                box.left > frame.left + 40 &&
                box.right < frame.right - 40)
          );
        if (!mark) return null;
        const centre = mark.left + mark.width / 2;
        const label = [...document.querySelectorAll("[data-hex-coords]")]
          .map((element) => element.getBoundingClientRect())
          .filter((box) => Math.abs(box.left + box.width / 2 - centre) < 4)
          .sort((a, b) => Math.abs(a.bottom - mark.top) - Math.abs(b.bottom - mark.top))[0];
        return { centre, noteTop: mark.top, labelBottom: label ? label.bottom : null };
      },
      { selector, inView }
    );
  const measured = await measure("[data-steps-down] [data-note]", true);
  expect(measured, "a stepped-down revision note in view").not.toBeNull();
  const on = measured!;
  expect(on.labelBottom).not.toBeNull();
  // A text box runs past its ink by the font's ascent and descent, so the two boxes may meet by a
  // pixel or two while the lettering itself keeps the gap; before the step-down they overlapped by
  // most of the note's height.
  expect(on.noteTop).toBeGreaterThanOrEqual(on.labelBottom! - 2);
  // The battle star is drawn inside the look's own `scale(...)`, so its drop is divided back out of
  // it: an ink-tight box, so no slack.
  const star = await measure("[data-steps-down]:not([data-named]) [data-mark='battle'] path", false);
  expect(star, "a stepped-down battle star").not.toBeNull();
  expect(star!.labelBottom).not.toBeNull();
  expect(star!.noteTop).toBeGreaterThanOrEqual(star!.labelBottom! - 0.5);

  const trigger = page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true });
  await trigger.click();
  await page
    .getByTestId("badge-menu")
    .getByRole("checkbox", { name: "Hex coordinates", exact: true })
    .uncheck();
  await expect(map.locator("[data-hex-coords]")).toHaveCount(0);
  await expect(map.locator("[data-steps-down]")).toHaveCount(0);
  // The same note, found again as the nearest one in its column, is back up at its usual place.
  const offTop = await page.evaluate(({ centre, top }) => {
    const same = [...document.querySelectorAll("[data-note]")]
      .map((element) => element.getBoundingClientRect())
      .filter((box) => Math.abs(box.left + box.width / 2 - centre) < 1)
      .sort((a, b) => Math.abs(a.top - top) - Math.abs(b.top - top))[0];
    return same ? same.top : null;
  }, { centre: on.centre, top: on.noteTop });
  expect(offTop).not.toBeNull();
  expect(offTop!).toBeLessThan(on.noteTop - 1);
});

/**
 * Region decorations are on by default, like every other badge, so a player who has never opened
 * the Badges menu already sees province names on the map. Turning the badge off is the one
 * documented way to lose them, and the choice is a preference like the rest of the set.
 */
test("region decorations can be turned off from the Badges menu, and the choice survives a reload", async ({
  page
}) => {
  await loadReport(page);

  const decorations = page.getByTestId("map-canvas").getByTestId("region-decorations");
  await expect(decorations).toBeVisible();

  await page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true }).click();
  const badges = page.getByTestId("badge-menu");
  await expect(badges.getByRole("checkbox", { name: "Regions", exact: true })).toBeChecked();

  await badges.getByRole("checkbox", { name: "Regions", exact: true }).uncheck();
  await expect(decorations).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("map-canvas").getByTestId("region-decorations")).toHaveCount(0);
  await page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true }).click();
  await expect(
    page.getByTestId("badge-menu").getByRole("checkbox", { name: "Regions", exact: true })
  ).not.toBeChecked();
});

/**
 * The movement planner is behind a feature flag, and the flag starts off: the pane is the one
 * piece of the workspace still finding its shape, and a player who has not asked for it should
 * not have to scroll past it. The flag is a preference, so turning it on holds across a reload.
 */
test("the movement pane stays hidden until its flag is turned on", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-unit")).toBeVisible();
  // The planner shares the unit's slot as a tab, so what the flag adds is the tab strip: with the
  // flag off there is no Movement tab, and the slot is the unit panel it has always been.
  await expect(page.getByTestId("slot-tab-movement")).toHaveCount(0);

  await enableMovementPlanner(page);
  await expect(page.getByTestId("slot-tab-movement")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await expect(page.getByTestId("slot-tab-movement")).toBeVisible();
});

/**
 * The region panel writes everything out. It used to preview six market or structure lines and
 * offer the rest as "+ N more" that nothing could expand, so the only way to the full list was
 * the raw report; the pane scrolls, and scrolling is better than not knowing. Exits use the
 * compass shorthand MOVE orders are written in rather than the report's long names.
 */
test("the region panel writes every line out and abbreviates the exits", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const region = page.getByTestId("panel-region");
  // Inholm wants nine things; truffles are the ninth, which the six-line preview cut.
  await expect(region).toContainText("truffles");
  await expect(region).not.toContainText("more");
  // The sixth exit, in shorthand - and no long name anywhere in the list.
  await expect(region).toContainText("SE — ocean (8,54)");
  await expect(region).not.toContainText("Southeast");
});

test("the unit table filters", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Asserting the count, not just that one row went: the table windows its rows, so a unit far
  // down the list is absent from the page whether it was filtered out or merely scrolled past.
  // Only "every row but one has gone" tells the two apart.
  const rows = page.locator("[data-testid^='unit-row-']");
  expect(await rows.count()).toBeGreaterThan(1);

  await page.getByLabel("Filter units").fill("Seven of Eight");

  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId(`unit-row-${OWN_UNIT}`)).toBeVisible();
  await expect(page.getByTestId(`unit-row-${FOREIGN_UNIT}`)).toHaveCount(0);
});

/**
 * `ah-ykac`: the box finds a unit by what it carries. In 1:7,53 two units hold turtles [TURT], and
 * one of them lists picks first - so while the filter is in use its turtles must lead the cell,
 * where a narrow column's "…" cannot hide the mark.
 */
test("the unit table filters by what units carry, and marks what it found", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const rows = page.locator("[data-testid^='unit-row-']");
  await page.getByLabel("Filter units").fill("turt");

  await expect(rows).toHaveCount(2);
  for (const id of ["2184", "13722"]) {
    const row = page.getByTestId(`unit-row-${id}`);
    const items = row.locator("td", { has: page.locator("mark", { hasText: "TURT" }) });
    await expect(items).toHaveCount(1);
    // textContent, not innerText: a clipped cell reads "" under WebKit's driver.
    expect(await items.evaluate((cell) => cell.textContent ?? "")).toMatch(/^\s*\d+ TURT/);
  }

  // Clearing the box puts the cell's own order back and takes the marks away.
  await page.getByLabel("Filter units").fill("");
  await expect(page.locator("[data-testid^='unit-row-'] mark")).toHaveCount(0);
});

/**
 * Issue #8 asks that the interface stay interactive while the core works, and names a worker as the
 * way to get there. Measurement said otherwise, so this test is the evidence that stands in its
 * place.
 *
 * Parsing turn 71 - four thousand lines, eleven regions, some four hundred and fifty units - blocks
 * the main thread for about seventy milliseconds. A worker was built and measured before being
 * removed: it made the same load roughly five times slower and blocked the page for 755ms, because
 * the parsed model costs far more to clone across a thread boundary than it costs to parse.
 *
 * Remembering the turn used to cost more than parsing it, because committing the import parsed the
 * report a third time and round-tripped eleven regions through JSON. Issue #28 removed both: the
 * core remembers the parse it already made, and hands the region rows over already serialized.
 * Measured over three runs on one machine, the block fell from 1204-1945ms to 262-429ms.
 *
 * So the threshold is set against what remembering actually costs, and against a CI run rather
 * than a local one - a guard calibrated on the fastest machine available is a guard that fails
 * everywhere else. It is a regression guard, not a benchmark: it catches somebody reintroducing
 * work that stops the page, which is the failure that would matter.
 */
test("the interface is not blocked while the core reads a report", async ({ page }) => {
  // Load once and reload before measuring. The first load in a session pays for the dev server
  // transforming modules on demand, which is not the application's work and swamped the figure -
  // it was measured at 834ms cold against 70ms warm.
  await clearGames(page);
  await createGame(page, "Perf game");
  await page.setInputFiles('input[type="file"]', {
    name: "turn-71.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(REPORT, "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("11 regions");

  await page.reload();
  await expect(page.getByTestId("app-header")).toBeVisible();

  // And wait for the reload's own work to finish before starting the clock. Since issue #34 a
  // reload reopens the stored turn, which parses the report - so without this wait that parse
  // lands inside the sampling window and is charged to the import being measured.
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);

  // And for the checks that reopening runs on the restored orders, for the same reason. They wait
  // out a 300ms debounce, so they ran inside the sampling window and were charged to the import:
  // the reload's validation and preview were the whole of the 900ms this guard tripped on in CI,
  // against about a tenth of that for the import itself (`ah-q767`). The chip's problem count
  // landing is waited on directly (ah-119b), and one timer turn after it the preview queued beside it
  // has run too, since timers fire in due order.
  await waitForValidation(page);
  await page.evaluate(() => new Promise((resolve) => window.setTimeout(resolve, 0)));

  // Sample how long the main thread goes unresponsive, by watching a timer miss its deadline.
  await page.evaluate(() => {
    const state = window as unknown as { __gaps?: number[]; __sampler?: number };
    state.__gaps = [];
    let last = performance.now();
    state.__sampler = window.setInterval(() => {
      const now = performance.now();
      state.__gaps?.push(now - last);
      last = now;
    }, 4);
  });

  await page.setInputFiles('input[type="file"]', {
    name: "turn-71.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(REPORT, "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("11 regions");

  const worstBlockMs = await page.evaluate(() => {
    const state = window as unknown as { __gaps?: number[]; __sampler?: number };
    window.clearInterval(state.__sampler);
    return Math.max(...(state.__gaps ?? [0]));
  });

  // Reported so the figure this threshold is calibrated against can be read off a CI run rather
  // than guessed at. A guard calibrated on the fastest machine available is a guard that fails
  // everywhere else, so the figures below come from CI. 900 was set at about twice 400ms (web) and
  // 464ms (desktop shell), below the 1204-1945ms this measurement gave before the core cached its
  // parse - but those figures, and the 900ms that later turned this red, carried the reload's
  // checks. Measuring the import alone, CI gave 122ms (web) and 95ms (desktop shell) (`ah-q767`),
  // so 900 now has room for a large regression only.
  console.log(`report load: worst main-thread block ${Math.round(worstBlockMs)}ms`);
  expect(worstBlockMs).toBeLessThan(900);

  // And it really is still interactive afterwards: a hex selects and the panels follow.
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");
});

/**
 * ah-iauy: the order checks run after every pause in typing - validate_orders and preview_orders,
 * about 440ms and 155ms on this turn under a 6x CPU throttle - and as single wasm calls on the main
 * thread they froze the interface for their sum. They now run in the core's worker, so the main
 * thread only posts the request (measured at under a millisecond) and receives the answers (42KB
 * and 59KB of JSON, 2-4ms under the throttle); what is left in this window is the edit itself and
 * drawing the answer.
 *
 * Calibrated against CI, as the report-load guard above is. After: 126ms and 202ms on CI's smoke
 * shards (PR #1782), most of it the edit itself and drawing the answer. Before: these same checks
 * on this turn blocked CI for 650-950ms, as measured by ah-q767 when they were landing inside the
 * report-load guard's window. 450ms is about twice the slower "after" and under every "before", so
 * putting the checks back on the main thread fails it. Locally, for reference: 70ms before and
 * 20ms after unthrottled; 460ms before and 140-220ms after under the throttle, where about 140ms is
 * the throttle's own floor - this sampler reads 130-150ms gaps on the same page with the worker
 * idle.
 *
 * `ATLANTIS_CPU_THROTTLE=6` applies the throttle the acceptance names, through the DevTools
 * protocol, for a local run; CI runners are roughly that slow already and run it unthrottled.
 */
test("the interface is not blocked while the orders are checked", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  // The load's own checks, and their answers being drawn, are not what this measures.
  await waitForValidation(page);
  await page.waitForTimeout(2500);

  const throttle = Number(process.env.ATLANTIS_CPU_THROTTLE ?? "1");
  if (throttle > 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  }

  await page.evaluate(() => {
    const state = window as unknown as { __gaps?: number[]; __sampler?: number };
    state.__gaps = [];
    let last = performance.now();
    state.__sampler = window.setInterval(() => {
      const now = performance.now();
      state.__gaps?.push(now - last);
      last = now;
    }, 4);
  });

  // The shared-purse shortfall "a hex-level problem is shown in the region panel" uses: a finding
  // only the validate reply can put on screen, so its appearing says that reply has landed.
  await fillOrders(page, "GIVE 0 999999999 SILV");
  await expect(page.getByTestId("region-problems")).toContainText("short", { timeout: 20_000 });
  // The preview was asked straight after the check and is answered after it, so a little longer
  // keeps its answer inside the window too.
  await page.waitForTimeout(1500 * throttle);

  const worstBlockMs = await page.evaluate(() => {
    const state = window as unknown as { __gaps?: number[]; __sampler?: number };
    window.clearInterval(state.__sampler);
    return Math.max(...(state.__gaps ?? [0]));
  });

  console.log(`order checks (throttle ${throttle}x): worst main-thread block ${Math.round(worstBlockMs)}ms`);
  expect(worstBlockMs).toBeLessThan(450);
});

/**
 * The turn is committed to the faction's project and read back, in a real browser, against real
 * IndexedDB. That path is what lets the map remember earlier turns; without it a small report
 * stops at its own fringe and a hex named only in passing brings none of its exits back.
 *
 * The walk further down this file ("a route crosses ground only an earlier turn described")
 * covers accumulation itself, on real turns of faction 42 (game 3). This test stays about the
 * storage round trip - importing the same turn twice and getting the same map back - which is
 * orthogonal to whether an earlier turn is remembered alongside the current one.
 */
test("a loaded turn is remembered rather than only displayed", async ({ page }) => {
  await loadReport(page);

  // No warning means the project opened, the import committed and the sightings read back. The
  // status line is where remembering reports its failures.
  await expect(page.getByTestId("import-status")).not.toContainText("could not be remembered");

  // Loading the same turn again must refresh what is remembered rather than refuse it, and the map
  // must come back the same rather than doubled.
  await page.setInputFiles('input[type="file"]', {
    name: "turn-71.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(REPORT, "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("11 regions");
  await expect(page.getByTestId("import-status")).not.toContainText("could not be remembered");

  // The map is still the eleven regions the report describes, not twenty-two: a hex seen again
  // replaces the memory of it rather than accumulating a duplicate.
  await expect(page.getByTestId("import-status")).toContainText("11 regions");
});

test("planning a move shows its cost and what stands in the way", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // "* Seven of Eight (18642)" is a walker with two movement points, in a mountain whose north
  // neighbour is another mountain.
  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:7,51");

  await expect(page.getByTestId("planner-route")).toBeVisible();
  await expect(page.getByTestId("planner-route")).toContainText("2 movement points");
  await expect(page.getByTestId("planner-route")).toContainText("this month");
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");
  await expect(page.getByTestId("planner-risk")).toBeVisible();
});

test("an illegal move is refused with the reason", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // "  Northeast : ocean (8,52) in Atlantis Ocean." - a walker cannot go there.
  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:8,52");

  // The hex the player clicked on is the destination, so it gets the destination refusal rather
  // than "in the way" - which is untrue of the hex they asked for (ah-g9sf.6).
  await expect(page.getByTestId("planner-problem")).toHaveText(
    "(8,52) is ocean, and this unit would need a ship to be there."
  );
  await expect(page.getByTestId("planner-route")).toHaveCount(0);
});

/**
 * The same click, in a world that swims. `newage trident rules/movement_normal`: "Swimming units
 * are restricted to coastal ocean regions and lakes." (8,52) is named by (7,53)'s own exit list,
 * which is what makes it coastal, and the unit's items are what decide - the printed capacity line
 * is patched to agree with them rather than to do the deciding.
 */
test("a swimmer crosses the coastal water the walker was refused", async ({ page }) => {
  const swimmerReport = REPORT.replace(
    "  faction, holding, sharing, sailing battle spoils, leader [LEAD].\n  Weight: 10. Capacity: 0/0/15/0.",
    "  faction, holding, sharing, sailing battle spoils, lizardman [LIZA].\n  Weight: 10. Capacity: 0/0/15/15."
  ).replace(
    ";  sharing, sailing battle spoils, leader [LEAD]. Weight: 10. Capacity:\n;  0/0/15/0.",
    ";  sharing, sailing battle spoils, lizardman [LIZA]. Weight: 10. Capacity:\n;  0/0/15/15."
  );

  await clearGames(page);
  await page.getByTestId("game-ruleset").selectOption("newage-trident");
  await createGame(page, "Swimmer smoke");
  await importReport(page, "trident-turn.rep", swimmerReport);
  await closeRulesetCheck(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:8,52");

  await expect(page.getByTestId("planner-route")).toBeVisible();
  await expect(page.getByTestId("planner-route")).toContainText("ocean (8,52) · 1 · swimming");
  await expect(page.getByTestId("planner-problem")).toHaveCount(0);
});

/**
 * The same click in New Origins, for a unit carrying a giant turtle (GitHub #1382, ah-on09). New
 * Origins' `data/TURT` gives the turtle a swimming capacity of 20 and its `rules/movement_normal`
 * says "there are items that can enable your units to fly or walk on water", with no coastal
 * restriction. So the Swim tile shows the reported figure and the planner swims the sea.
 */
test("a New Origins unit with giant turtles swims across the sea", async ({ page }) => {
  const turtleReport = REPORT.replace(
    "  faction, holding, sharing, sailing battle spoils, leader [LEAD].\n  Weight: 10. Capacity: 0/0/15/0.",
    "  faction, holding, sharing, sailing battle spoils, leader [LEAD], giant turtle [TURT].\n  Weight: 60. Capacity: 0/70/85/70."
  ).replace(
    ";  sharing, sailing battle spoils, leader [LEAD]. Weight: 10. Capacity:\n;  0/0/15/0.",
    ";  sharing, sailing battle spoils, leader [LEAD], giant turtle [TURT]. Weight: 60. Capacity:\n;  0/70/85/70."
  );
  expect(turtleReport).not.toBe(REPORT);

  await loadReport(page, "Turtle smoke", turtleReport);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expect(page.getByText("Swim", { exact: true })).toBeVisible();
  await expect(page.getByText("Swim", { exact: true }).locator("xpath=following-sibling::div")).toHaveText("70");

  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:8,52");

  await expect(page.getByTestId("planner-route")).toBeVisible();
  await expect(page.getByTestId("planner-route")).toContainText("ocean (8,52) · 1 · swimming");
  await expect(page.getByTestId("planner-problem")).toHaveCount(0);
});

test("a planned route can be written into the unit's orders", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:7,51");
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");

  await page.getByTestId("planner-apply").click();
  await expectOrders(page, /MOVE N/);
});

/** Walks to a one-step route north, which is where every geometric assertion below starts. */
async function planOneStep(page: Page) {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:7,51");
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");
}

/**
 * The regression test for ah-zh5i.2.
 *
 * The right-hand column has 249px at this suite's pinned 1280x720 window, and the movement planner
 * used to stand as a third panel in it. One step of route was enough: the unit panel was crushed to
 * two pixels, the Movement panel took 245px, and the orders editor was laid out 156px inside the
 * units pane's band and painted underneath it. A player could press "Apply to orders" and watch the
 * text go into an editor they could not see - and the click itself was sitting on the 13px of
 * Apply that still cleared the pane.
 */
test("planning a move leaves the orders editor on screen", async ({ page }) => {
  await planOneStep(page);

  const orders = await boxOf(page, "orders");
  const unitsPane = await page.locator('[data-map-overlay="bottom"]').boundingBox();
  expect(unitsPane).not.toBeNull();

  expect(orders.y + orders.height).toBeLessThanOrEqual(unitsPane!.y);
});

/**
 * Focus follows the route, chosen with the navigator: the next likely action is under the hand and
 * Enter applies it. A refusal has no Apply button, so nothing moves there.
 */
test("a planned route puts the cursor on Apply to orders", async ({ page }) => {
  await planOneStep(page);

  await expect(page.getByTestId("planner-apply")).toBeFocused();

  await page.keyboard.press("Enter");
  await expectOrders(page, /MOVE N/);
});

test("Apply to orders stays put while the route scrolls", async ({ page }) => {
  await planOneStep(page);

  const scroller = await page.getByTestId("planner-scroll").boundingBox();
  const apply = await page.getByTestId("planner-apply").boundingBox();
  expect(scroller).not.toBeNull();
  expect(apply).not.toBeNull();

  // The button is below the scrolling part rather than inside it, which is what keeps it on screen
  // for a route of any length.
  expect(apply!.y).toBeGreaterThanOrEqual(scroller!.y + scroller!.height);
});

test("the unit's own panel is a tab away while a route stands", async ({ page }) => {
  await planOneStep(page);

  await page.getByTestId("slot-tab-unit").click();
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");
  await expect(page.getByTestId("planner-apply")).toHaveCount(0);

  await page.getByTestId("slot-tab-movement").click();
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");
});

test("planning again takes the tab back from the unit", async ({ page }) => {
  await planOneStep(page);

  await page.getByTestId("slot-tab-unit").click();
  await page.getByTestId("planner-arm").click();

  await expect(page.getByTestId("planner-arm")).toHaveText("Pick a hex…");
  await expect(page.getByTestId("slot-tab-movement")).toHaveAttribute("aria-selected", "true");
});

/** The Unit/Movement slot's title-line controls and the panel around them, as the player sees them. */
async function slotHeader(page: Page) {
  const panel = page.getByTestId("panel-unit");
  const box = async (locator: Locator) => {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found!;
  };
  return {
    panel: await box(panel),
    header: await box(panel.locator("header")),
    tabs: await box(page.getByTestId("slot-tabs")),
    arm: await box(page.getByTestId("planner-arm")),
    clear: await box(page.getByTestId("planner-clear")),
    fold: await box(panel.getByRole("button", { name: "Collapse Unit", exact: true }))
  };
}

type SlotHeader = Awaited<ReturnType<typeof slotHeader>>;

/** Nothing on the title line or the button row sticks out past the panel, and no label wraps. */
function expectInsidePanel(header: SlotHeader) {
  const right = header.panel.x + header.panel.width;
  for (const control of [header.tabs, header.arm, header.clear, header.fold]) {
    expect(control.x).toBeGreaterThanOrEqual(header.panel.x);
    expect(control.x + control.width).toBeLessThanOrEqual(right + 0.5);
  }
  // A one-line button is 26px high; "Pla / move" wrapped to about 45px.
  expect(header.arm.height).toBeLessThan(28);
  expect(header.clear.height).toBeLessThan(28);
}

/** The buttons sit on the title line, beside the tabs. */
function expectOneLine(header: SlotHeader) {
  const middle = header.arm.y + header.arm.height / 2;
  expect(middle).toBeGreaterThan(header.tabs.y);
  expect(middle).toBeLessThan(header.tabs.y + header.tabs.height);
  expect(header.fold.y).toBeLessThan(header.tabs.y + header.tabs.height);
}

/** The buttons sit on a row of their own under the title line, which keeps the tabs and the fold. */
function expectButtonRow(header: SlotHeader) {
  expect(header.arm.y).toBeGreaterThanOrEqual(header.tabs.y + header.tabs.height - 0.5);
  expect(header.clear.y).toBeGreaterThanOrEqual(header.tabs.y + header.tabs.height - 0.5);
  expect(header.fold.y + header.fold.height).toBeLessThanOrEqual(header.arm.y + 0.5);
  // Right-aligned: Clear ends where it would on the one-line header, one 4px gap before the fold.
  expect(Math.abs(header.clear.x + header.clear.width - (header.fold.x - 4))).toBeLessThanOrEqual(1);
  expect(header.arm.x + header.arm.width).toBeLessThanOrEqual(header.clear.x);
}

/** Narrows the right rail by whole rem steps from its 21rem default, the way the keyboard does. */
async function rightRailAt(page: Page, rem: number) {
  const grip = page.getByTestId("rail-splitter-right");
  await grip.focus();
  for (let step = 21; step > rem; step -= 1) {
    await page.keyboard.press("ArrowRight");
  }
  await expect(grip).toHaveAttribute("aria-valuenow", String(rem));
}

/**
 * ah-14xq: at the default width the title line holds the tabs, both buttons and the fold arrow on
 * one line in every state, the widest included - "Pick a hex…" while a route stands.
 */
test("the planner buttons fit the title line at the default width, even in its widest state", async ({
  page
}) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  // The strip keeps the route dot's room, so a route arriving changes nothing's width - not even
  // by the fraction of a pixel a rail dragged to a fractional width would wrap on.
  const tabsWithout = (await slotHeader(page)).tabs.width;
  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:7,51");
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");

  let header = await slotHeader(page);
  expect(header.tabs.width).toBe(tabsWithout);
  expectOneLine(header);
  expectInsidePanel(header);
  expect(header.header.height).toBeLessThanOrEqual(STRIP_HEIGHT);

  await page.getByTestId("planner-arm").click();
  await expect(page.getByTestId("planner-arm")).toHaveText("Pick a hex…");
  await expect(page.getByTestId("slot-tab-movement")).toHaveAccessibleName(
    "Movement, a route is planned"
  );
  header = await slotHeader(page);
  expectOneLine(header);
  expectInsidePanel(header);
  expect(header.header.height).toBeLessThanOrEqual(STRIP_HEIGHT);
});

/**
 * The panel width the title line needs to hold its widest state on one line: the frame, the
 * header's padding, the tab strip (which keeps the route dot's room) and the buttons' reserved room.
 * Measured rather than written down, since it is a matter of the platform's monospace font: CI's
 * Linux font fits the widest state at 20rem where macOS's does not.
 */
async function widestTitleLine(page: Page): Promise<number> {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="panel-unit"]') as HTMLElement;
    const header = panel.querySelector("header") as HTMLElement;
    const width = (selector: string) =>
      (panel.querySelector(selector) as HTMLElement).getBoundingClientRect().width;
    const style = getComputedStyle(header);
    const frame = panel.getBoundingClientRect().width - header.getBoundingClientRect().width;
    return (
      frame +
      Number.parseFloat(style.paddingLeft) +
      width('[data-testid="slot-tabs"]') +
      Number.parseFloat(style.columnGap) +
      width('[data-testid="planner-actions-room"]') +
      Number.parseFloat(style.paddingRight)
    );
  });
}

/** Drags the right rail until the unit panel is `width` pixels wide. */
async function unitPanelAt(page: Page, width: number) {
  const panel = page.getByTestId("panel-unit");
  const grip = (await page.getByTestId("rail-splitter-right").boundingBox())!;
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  const by = (await panel.boundingBox())!.width - width;
  // The right rail shrinks when the pointer moves away from the map, i.e. to the right.
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + by, start.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeCloseTo(width, 0);
}

/**
 * ah-14xq: when to drop the buttons to their own row is judged against the widest state, never the
 * one showing, so just below the width the widest state needs the header is already two rows before
 * Plan move is pressed - although "Plan move" itself would still fit - and pressing it, or Clear,
 * moves nothing.
 */
test("just below the default width the planner buttons sit on their own row, and pressing Plan move moves nothing", async ({
  page
}) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  const widest = await widestTitleLine(page);
  await unitPanelAt(page, Math.floor(widest) - 3);

  const idle = await slotHeader(page);
  // In the band the rule is about: what the header shows now would fit on one line.
  const showing =
    idle.panel.width -
    idle.header.width +
    (idle.tabs.x - idle.header.x) +
    idle.tabs.width +
    4 +
    (idle.clear.x + idle.clear.width - idle.arm.x) +
    (idle.header.x + idle.header.width - (idle.clear.x + idle.clear.width));
  expect(showing).toBeLessThan(idle.panel.width);
  expectButtonRow(idle);
  expectInsidePanel(idle);

  await page.getByTestId("planner-arm").click();
  await expect(page.getByTestId("planner-arm")).toHaveText("Pick a hex…");
  const armed = await slotHeader(page);
  expectButtonRow(armed);
  expectInsidePanel(armed);
  expect(armed.header.height).toBe(idle.header.height);

  await page.getByTestId("planner-clear").click();
  await expect(page.getByTestId("planner-arm")).toHaveText("Plan move");
  expect((await slotHeader(page)).header.height).toBe(idle.header.height);
});

/**
 * ah-14xq: at the rail's 12rem floor "Plan move" used to run past the rail's edge, wrapping as
 * "Pla / move". The buttons now drop to a slim row under the tabs, inside the panel; folding keeps
 * that row, and the keyboard still walks tabs, Plan move, Clear, then the fold arrow.
 */
test("at the narrowest right rail the planner buttons drop below the tabs and stay inside", async ({
  page
}) => {
  await planOneStep(page);
  await rightRailAt(page, 12);

  const planned = await slotHeader(page);
  expectButtonRow(planned);
  expectInsidePanel(planned);

  // With a route standing Clear is enabled, so the keyboard meets every control in turn.
  const fold = page.getByTestId("panel-unit").getByRole("button", { name: "Collapse Unit", exact: true });
  await page.getByTestId("slot-tab-movement").focus();
  for (const next of [page.getByTestId("planner-arm"), page.getByTestId("planner-clear"), fold]) {
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
  }

  await page.getByTestId("planner-arm").click();
  await expect(page.getByTestId("planner-arm")).toHaveText("Pick a hex…");
  const armed = await slotHeader(page);
  expectButtonRow(armed);
  expectInsidePanel(armed);
  expect(armed.header.height).toBe(planned.header.height);
  await page.getByTestId("planner-clear").click();

  await page.getByTestId("slot-tab-unit").click();
  await page.getByTestId("slot-tab-unit").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("planner-arm")).toBeFocused();
  // Clear is disabled with nothing to clear, so the next stop is the fold arrow.
  await expect(page.getByTestId("planner-clear")).toBeDisabled();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("panel-unit").getByRole("button", { name: "Collapse Unit", exact: true })).toBeFocused();

  await foldPanel(page, "unit");
  const folded = await slotHeader(page);
  expectButtonRow(folded);
  expectInsidePanel(folded);
  await expect(page.getByTestId("planner-arm")).toBeVisible();
});

/**
 * The keyboard half of the tab strip, which no test in `packages/shared` can reach: a roving
 * `tabIndex` re-renders but moves nothing, so a strip that only selected would leave the caret on
 * the tab it started from and every later arrow would ask for the same neighbour again.
 */
test("the arrow keys walk the tab strip and take the keyboard with them", async ({ page }) => {
  await planOneStep(page);

  await page.getByTestId("slot-tab-movement").focus();
  await page.keyboard.press("ArrowLeft");

  await expect(page.getByTestId("slot-tab-unit")).toBeFocused();
  await expect(page.getByTestId("slot-tab-unit")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");

  await page.keyboard.press("ArrowRight");

  await expect(page.getByTestId("slot-tab-movement")).toBeFocused();
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");
});

test("a tab click opens the folded slot on that tab", async ({ page }) => {
  await planOneStep(page);

  await foldPanel(page, "unit");
  await expect(page.getByTestId("slot-tab-unit")).toBeVisible();
  await expect(page.getByTestId("slot-tab-movement")).toBeVisible();
  await expect(page.getByTestId("planner-apply")).toHaveCount(0);

  await page.getByTestId("slot-tab-movement").click();

  await expect(page.getByTestId("panel-unit")).toHaveAttribute("data-collapsed", "false");
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");
});

/**
 * The multi-step, real-data case ah-5jm exists for: three real turns imported in one batch, a
 * route planned across a hex only the oldest of them describes, and the stale banner on that hex.
 *
 * `tundra (41,3)` is a region t40 visited and neither t41 nor t42 describes; t42 knows it only as
 * an exit of `forest (40,2)`, which has no exits of its own until t40 is remembered alongside it.
 * `Woodsmen (10293)` rides two tundra steps to `(42,2)` at four movement points, all in one month -
 * see `crates/core/tests/movement/plan/memory.rs` for the same route pinned against the core directly.
 */
test("a route crosses ground only an earlier turn described", async ({ page }) => {
  await clearGames(page);
  await createGame(page, "Multi-step game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  await page.setInputFiles('input[type="file"]', [
    { name: "f42-t42.rep", mimeType: "text/plain", buffer: Buffer.from(F42_T42, "utf8") },
    { name: "f42-t40.rep", mimeType: "text/plain", buffer: Buffer.from(F42_T40, "utf8") },
    { name: "f42-t41.rep", mimeType: "text/plain", buffer: Buffer.from(F42_T41, "utf8") }
  ]);

  const dialog = page.getByTestId("import-summary");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Imported 3 turns for The Disinherited Knights (42)");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await enableMovementPlanner(page);
  await selectHex(page, "1:40,2");
  await selectUnit(page, "10293");

  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:42,2");

  await expect(page.getByTestId("planner-route")).toBeVisible();
  await expect(page.getByTestId("planner-route")).toContainText("4 movement points");
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE SE NE");

  // (41,3) is the remembered hex the route crosses: last stood in at t40, two turns before the t42
  // now on screen.
  await selectHex(page, "1:41,3");
  await expect(page.getByTestId("panel-region")).toContainText(`Last seen turn ${F42_T40_TURN}`);
  await expect(page.getByTestId("panel-region")).toContainText("2 turns ago");

  // Whatever stood here at t40 may have moved, disbanded or died since - the units pane must not
  // show it as though it were still there (ah-o86).
  await expect(page.getByTestId("panel-units")).toContainText(`Not seen since turn ${F42_T40_TURN}`);
  await expect(page.getByTestId("panel-units").locator('[data-testid^="unit-row-"]')).toHaveCount(0);
});

test("only your own units can be planned for", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, FOREIGN_UNIT);

  await expect(page.getByTestId("planner-arm")).toBeDisabled();
});

/**
 * Issue #8's third vector: the map still pans and selects while the planner is working.
 *
 * The search itself is microseconds over the 57 hexes the faction knows. Planning hands the core
 * the report as text, and every plan used to re-parse four thousand lines and re-classify every
 * unit before searching; issue #28 made that text the key the core remembers its last parse under,
 * so a route over the turn already on screen parses nothing.
 *
 * Measured over three runs on one machine, the block here fell from 397-1391ms to ~150ms - but
 * that is mostly the load getting cheaper, since this window opens right after one and catches its
 * tail. Removing the planner's re-parse on its own does not move this figure.
 *
 * The threshold below is set against a CI run rather than a local one, because a
 * guard calibrated on the fastest machine available is a guard that fails everywhere else. It still
 * catches the thing worth catching: planning stopping the page for seconds.
 */
test("the map still answers while a route is being planned", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await page.evaluate(() => {
    const state = window as unknown as { __gaps?: number[]; __sampler?: number };
    state.__gaps = [];
    let last = performance.now();
    state.__sampler = window.setInterval(() => {
      const now = performance.now();
      state.__gaps?.push(now - last);
      last = now;
    }, 4);
  });

  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:7,51");
  await expect(page.getByTestId("planner-route")).toBeVisible();

  const worstBlockMs = await page.evaluate(() => {
    const state = window as unknown as { __gaps?: number[]; __sampler?: number };
    window.clearInterval(state.__sampler);
    return Math.max(...(state.__gaps ?? [0]));
  });
  // This window is the noisy one on CI: two runs of the same commit gave 620ms and 640ms, then
  // 809ms and 824ms. So the guard sits at roughly twice the worst of those rather than just above
  // it, which is the difference between a guard and a flake. Locally it measures about 150ms.
  //
  // Note what the figure is and is not. Reverting the planner's cache does not move it at all
  // (152ms either way): the parse that saves is smaller than the largest gap this window already
  // contains, and the window opens right after a load and catches its tail, so what fell from
  // 397-1391ms was mostly the load getting cheaper. That the planner stopped re-parsing is pinned
  // by counting parses in `a_second_route_over_the_same_turn_parses_nothing`, not by this
  // stopwatch. What this guard is for is the page staying responsive, and that is all it claims.
  console.log(`route plan: worst main-thread block ${Math.round(worstBlockMs)}ms`);
  expect(worstBlockMs).toBeLessThan(1_500);

  // And the map is still a map: dragging pans it, and a hex still selects.
  const canvas = page.getByTestId("map-canvas");
  const box = await canvas.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
  }

  await selectHex(page, "1:10,50");
  await expect(page.getByTestId("panel-region")).toContainText("Cebo");
});

/**
 * The movement chip was inert from #20 until now. Toggling it must change what is drawn without
 * disturbing the route itself, which lives in the planner panel rather than on the map.
 */
test("the movement layer controls the route overlay and nothing else", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await page.getByTestId("planner-arm").click();
  await selectHex(page, "1:7,51");
  await expect(page.getByTestId("planner-route")).toBeVisible();

  // The toggle starts on since #83, so this click turns the drawing OFF. It lives in
  // Settings > Global since ah-l9mp rather than in the strip over the map.
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-layer-movement").uncheck();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("route-line-solid")).toHaveCount(0);

  // The panel still knows the route; only the drawing follows the chip.
  await expect(page.getByTestId("planner-route")).toBeVisible();
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N");
});

/**
 * Issue #83: a unit's written MOVE order is drawn on the map - solid through what the coming month
 * covers, dotted for the rest - and it follows the editor as the player types.
 *
 * "* Seven of Eight (18642)" is a walker with two movement points in the mountain at (7,53). Its
 * north neighbour (7,51) is another mountain at two points, so MOVE N N N is one hex a month:
 * one solid step, then a dotted tail extrapolated into country nobody has described.
 */
test("a written move order is drawn solid for next turn and dotted beyond", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // The movement layer is on by default, so typing an order is all it takes to draw it.
  await fillOrders(page, "MOVE N N N");

  // Asserted by count and points rather than visibility: a due-north path is a straight vertical
  // line, whose zero-width bounding box Playwright counts as hidden.
  await expect(page.getByTestId("route-line-solid")).toHaveCount(1);
  await expect(page.getByTestId("route-line-solid")).toHaveAttribute("points", /.+ .+/);
  await expect(page.getByTestId("route-line-dotted")).toHaveCount(1);
  await expect(page.getByTestId("route-line-dotted")).toHaveAttribute("points", /.+ .+ .+/);

  // Cutting the order down to what one month affords leaves nothing for the dotted tail.
  await fillOrders(page, "MOVE N");
  await expect(page.getByTestId("route-line-dotted")).toHaveCount(0);
  await expect(page.getByTestId("route-line-solid")).toHaveCount(1);

  // "  Northeast : ocean (8,52)" - a walker's order to sea is drawn, but as doubt: nothing is
  // solid, however cheap the month arithmetic says the crossing is.
  await fillOrders(page, "MOVE NE");
  await expect(page.getByTestId("route-line-dotted")).toHaveCount(1);
  await expect(page.getByTestId("route-line-solid")).toHaveCount(0);

  // Arming the planner is a gesture about a different journey, so the order path steps aside.
  await page.getByTestId("planner-arm").click();
  await expect(page.getByTestId("route-line-solid")).toHaveCount(0);
  await expect(page.getByTestId("route-line-dotted")).toHaveCount(0);
});

/**
 * The drawn route's `points`, once the line has settled to `steps` steps.
 *
 * A capture taken straight after `fillOrders` can read the route the unit's **previous** orders
 * drew: `neworigins-3.0.0-g5-f21-t24.rep` carries its own orders template, which gives Drones
 * (10575) `sail se ne` (fixture line 2357), so a test that writes a one-step course over it sees
 * the two-step voyage until the edit lands and validation re-runs. On a fast machine the capture
 * wins that race and on a loaded CI runner it does not, which is how two of the tests below came
 * to fail on one smoke shard and pass in isolation (`ah-ofra`).
 *
 * A polyline of n steps has n + 1 vertices, so waiting on the vertex count is waiting for the
 * edit. It is not fail-open: an edit that never lands times the assertion out rather than letting
 * a wrong route be captured.
 *
 * It protects only a capture whose step count differs from the template's. A test that writes the
 * same two steps 10575 already carries needs no protection, because the two routes are the one
 * route - so passing `2` there is the honest step count rather than a guard.
 */
/** Straight pieces per hex step of a curved route line; `SAMPLES` in routeCurve.ts. */
const ROUTE_CURVE_SAMPLES = 12;

async function settledRoute(page: Page, steps: number): Promise<string | null> {
  const line = page.getByTestId("route-line-solid");
  await expect(line).toHaveCount(1);
  const vertex = String.raw`[\d.]+,[\d.]+`;
  // The line curves through the hex centres (routeCurve.ts): a single step stays straight, and a
  // longer route is sampled into ROUTE_CURVE_SAMPLES pieces per step.
  const vertices = steps < 2 ? steps + 1 : steps * ROUTE_CURVE_SAMPLES + 1;
  await expect(line).toHaveAttribute(
    "points",
    new RegExp(`^${Array.from({ length: vertices }, () => vertex).join(" ")}$`)
  );
  return line.getAttribute("points");
}

/**
 * ah-048: a unit standing aboard a sailing ship writes no order of its own, and the map used to
 * draw it nothing - though the units pane beside it already said "aboard Raft [235]", departing.
 *
 * Raft [235] sits in the plain at (36,44) of faction 21's turn 24, with Drones (10575) able to sail
 * it and Drones (10594) simply aboard. The captain's SAIL SE is written, and then the passenger is
 * selected: the map draws the passenger the same voyage, because it is the same voyage.
 */
test("selecting a passenger draws the fleet's voyage", async ({ page }) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Passenger game");
  await expect(page.getByTestId("app-header")).toBeVisible();
  await choose(page, "turn-24.rep", F21_T24);
  await expect(page.getByTestId("import-status")).toContainText("regions");

  await selectHex(page, "1:36,44");
  await selectUnit(page, "10575");
  await fillOrders(page, "sail se");

  // The captain's own voyage first, so the passenger's can be compared against something drawn.
  const captain = await settledRoute(page, 1);

  // The passenger wrote nothing, so its own block is empty - and the map draws the hull's route.
  await selectUnit(page, "10594");
  await expect(page.getByTestId("route-line-solid")).toHaveCount(1);
  await expect(page.getByTestId("route-line-solid")).toHaveAttribute("points", captain ?? "");
});

/**
 * ah-ofra: a fleet takes its course from its **owner** - the first unit listed under it
 * (`rules/world_structures`) - and nobody else (`rules/movement_sailing`). Raft [235] lists
 * Drones (10575) first, so a `SAIL SE` written by Drones (10594) sets no direction: the map keeps
 * drawing the owner's course, and the Problems pane says so.
 */
test("a course from a unit that does not own the fleet is overruled and reported", async ({
  page
}) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Wrong unit game");
  await expect(page.getByTestId("app-header")).toBeVisible();
  await choose(page, "turn-24.rep", F21_T24);
  await expect(page.getByTestId("import-status")).toContainText("regions");

  await selectHex(page, "1:36,44");

  // The owner's own voyage first, so the second unit's can be compared against something drawn.
  await selectUnit(page, "10575");
  await fillOrders(page, "sail se ne");
  const owners = await settledRoute(page, 2);

  // Drones (10594) is the second unit listed under the raft, so its SE lends a pair of hands and
  // sets no direction: the map keeps drawing the owner's SE NE.
  await selectUnit(page, "10594");
  await fillOrders(page, "sail se");
  await expect(page.getByTestId("route-line-solid")).toHaveCount(1);
  await expect(page.getByTestId("route-line-solid")).toHaveAttribute("points", owners ?? "");

  const chip = page.getByTestId("turn-report-chip");
  await chip.click();
  await page.getByTestId("turn-report-tab-problems").click();
  await expect(page.getByTestId("problems-panel")).toContainText(
    "Only Raft [235]'s owner, Drones (10575), can set its course: Drones (10594) ordered SAIL SE, and the owner ordered SE NE, so the ship sails SE NE."
  );
});

/**
 * ah-0fa: the same voyage, seen from the other end. Standing in the destination hex, the units table
 * already lists the units arriving there this month - but selecting one used to find nothing at all,
 * because the shell looked for the selected unit in the report's units for the hex and an arriving
 * unit is only in the preview. No trace was asked for and the pane stayed empty.
 *
 * Raft [235] sails SE out of the plain at (36,44) into the ocean at (37,45), so selecting its
 * captain in (37,45) - where it has not arrived yet - draws the path that is bringing it there.
 */
test("selecting an arriving unit in its destination hex draws its route", async ({ page }) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Arriving game");
  await expect(page.getByTestId("app-header")).toBeVisible();
  await choose(page, "turn-24.rep", F21_T24);
  await expect(page.getByTestId("import-status")).toContainText("regions");

  await selectHex(page, "1:36,44");
  await selectUnit(page, "10575");
  await fillOrders(page, "sail se");

  // The voyage as its origin hex draws it, to compare the destination's drawing against.
  const fromOrigin = await settledRoute(page, 1);

  // Now the destination, where the unit is listed as arriving rather than standing.
  await selectHex(page, "1:37,45");
  await selectUnit(page, "10575");

  // The pane fills - selecting something and getting nothing reads as broken - and the same voyage
  // is drawn, because the trace starts from the unit's own hex however the hex was reached.
  await expect(page.getByTestId("panel-unit")).toContainText("10575");
  await expect(page.getByTestId("route-line-solid")).toHaveCount(1);
  await expect(page.getByTestId("route-line-solid")).toHaveAttribute("points", fromOrigin ?? "");
});

/**
 * The bead's own case (ah-6yj2): a report imported the instant a game opens, before the ruleset
 * fetch that runs alongside the live Import control has settled.
 *
 * Every one of the 372 units in this fixture states what it holds, and every tag it uses is known
 * to the ruleset, so with classification running none of them - own or foreign - can be an
 * estimate. Loading it by hand marked them all, because the load raced the fetch and nothing ever
 * parsed the report again. Doing this slowly will not reproduce it, so this imports without
 * waiting for anything but the header.
 */
test("a loaded report marks no unit as an estimate", async ({ page }) => {
  // The window this bead is about is the ruleset fetch, and on a fast local asset it is far too
  // small for a driven browser to land inside reliably - the walk passed against the broken build.
  // Holding the asset back for a moment makes the race the one the navigator hit by hand, and the
  // load has to wait it out rather than parse without it.
  await page.route("**/ruleset.json", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });

  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Estimate game");
  await expect(page.getByTestId("app-header")).toBeVisible();

  // No settling wait between the header appearing and the file going in: that gap is the bug.
  await importReport(page, "g3-f42-t82.rep", F42_T82);
  await expect(page.getByTestId("import-status")).toContainText("regions");

  // Sweeps hexes rather than one, so both own and foreign units are covered - the table windows
  // its rows, so what is on screen per hex is a screenful rather than the lot.
  let seen = 0;
  let realFigure = false;
  for (const hex of ["1:36,4", "1:37,3", "1:36,2"]) {
    await selectHex(page, hex);
    const cells = await page.locator("[data-testid^='unit-row-'] td:nth-child(5)").allInnerTexts();
    expect(cells.filter((cell) => cell.startsWith("~"))).toEqual([]);
    seen += cells.length;
    // A figure that reads as a real count, so hiding the marker rather than counting the men
    // cannot pass this.
    realFigure ||= cells.some((cell) => Number(cell.replace(/[^0-9]/g, "")) > 0);
  }
  expect(seen).toBeGreaterThan(2);
  expect(realFigure).toBe(true);
});

/**
 * A report cannot be split into men and equipment on its own, so a unit's headcount is a guess
 * until it has been counted against the scraped item catalogue. Classification is what removes the
 * guess, and it has to run on the path that draws the table - not only inside the planner.
 *
 * It did not, briefly: every one of the 92 units in this hex rendered with a tilde, including the
 * single-race majority whose figure was exactly right. The cause was a callback closing over the
 * ruleset before it had loaded.
 */
test("men are counted rather than guessed once the ruleset is loaded", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // The table windows its rows, so this sweeps what is on screen rather than all 92. The bug it
  // guards against tilde'd every unit in the hex, the first one included, so a screenful still
  // catches it — but it is a screenful, not the lot.
  const cells = await page.locator("[data-testid^='unit-row-'] td:nth-child(5)").allInnerTexts();
  expect(cells.length).toBeGreaterThan(5);
  expect(cells.length).toBeLessThan(50);
  expect(cells.filter((cell) => cell.startsWith("~"))).toEqual([]);

  // And a multi-race unit reads as its parts rather than as its largest group.
  await selectHex(page, "1:26,52");
  await selectUnit(page, "15807");
  await expect(page.getByTestId("panel-unit")).toContainText("99");
  await expect(page.getByTestId("panel-unit")).toContainText("gnolls");
});

/**
 * The same guarantee for units that reach the screen through storage rather than the live parse.
 *
 * A merged ally's units exist only as stored sightings, and those used to be built from the plain
 * parse - so every merged unit wore a tilde forever, however complete the catalogue, and a reload
 * changed nothing. The hex here is one only faction 73 stood in, so everything in it came through
 * the merge.
 */
test("a merged hex's men are counted rather than guessed", async ({ page }) => {
  await loadReport(page);
  await choose(page, "turn-71-f73.rep", ALLY_REPORT);
  await page.getByTestId("foreign-report-merge").click();
  await expect(page.getByTestId("import-status")).toContainText("merged");

  await selectHex(page, "1:9,53");
  const cells = await page.locator("[data-testid^='unit-row-'] td:nth-child(5)").allInnerTexts();
  expect(cells.length).toBeGreaterThan(0);
  expect(cells.filter((cell) => cell.startsWith("~"))).toEqual([]);

  // And still counted when the same units come back off disk rather than out of the merge.
  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await selectHex(page, "1:9,53");
  const restored = await page.locator("[data-testid^='unit-row-'] td:nth-child(5)").allInnerTexts();
  expect(restored.length).toBeGreaterThan(0);
  expect(restored.filter((cell) => cell.startsWith("~"))).toEqual([]);
});

/**
 * The units table's resizable columns, and the bound that is the whole point of them (ah-1owr.2).
 *
 * PR #421 sized the columns in pixels; the table is `w-full table-fixed` inside a scroller that
 * hides horizontal overflow, so widening a rail past the point where the pixel total no longer fit
 * laid the rightmost columns out past the right edge, where nothing scrolled them back. Widths are
 * shares now, so the columns always add up to exactly the table - which is what this pins.
 */
test("column widths are dragged, survive a reload, and can never push a column off the edge", async ({
  page
}) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const table = page.locator("[data-testid='panel-units'] table");
  const nameHeader = page.getByRole("columnheader", { name: /Unit/ }).first();
  const handle = page.getByTestId("column-splitter-name-faction");
  const widthOf = async (nth: number) =>
    (await page.locator(`[data-testid^='unit-row-'] td:nth-child(${nth})`).first().boundingBox())
      ?.width ?? 0;

  await expect(nameHeader).toBeVisible();
  const tableWidthBefore = (await table.boundingBox())?.width ?? 0;
  const nameBefore = await widthOf(3);
  const factionBefore = await widthOf(4);

  // Drag the Unit/Faction boundary to the right: Unit grows by exactly what Faction gives up.
  const grip = await handle.boundingBox();
  await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip!.x + grip!.width / 2 + 60, grip!.y + grip!.height / 2, { steps: 6 });
  await page.mouse.up();

  const nameAfter = await widthOf(3);
  const factionAfter = await widthOf(4);
  expect(nameAfter).toBeGreaterThan(nameBefore + 20);
  expect(factionAfter).toBeLessThan(factionBefore - 20);
  // The table itself did not move, which is the invariant the shares model exists to hold.
  expect((await table.boundingBox())?.width ?? 0).toBeCloseTo(tableWidthBefore, 0);

  // Now what lost a column on PR #421: make the table far narrower than the pixel total the old
  // model stored. Every column must still be on screen, narrower but present.
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 900, height: viewport.height });
  await expect
    .poll(async () => (await table.boundingBox())?.width ?? 0)
    .toBeLessThan(tableWidthBefore - 100);
  const lastCell = page.locator("[data-testid^='unit-row-'] td:last-child").first();
  const lastBox = await lastCell.boundingBox();
  const tableBox = await table.boundingBox();
  expect(lastBox!.x + lastBox!.width).toBeLessThanOrEqual(tableBox!.x + tableBox!.width + 1);
  expect(lastBox!.width).toBeGreaterThan(0);

  await page.setViewportSize(viewport);

  // The shape survives a reload...
  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText("restored");
  await selectHex(page, "1:7,53");
  const ratioAfterReload = (await widthOf(3)) / ((await table.boundingBox())?.width ?? 1);
  expect(ratioAfterReload).toBeGreaterThan(nameAfter / tableWidthBefore - 0.02);

  // ...and Settings puts it back.
  await page.getByTestId("settings-indicator").click();
  // The column preferences live in their own Columns tab now (ah-20di).
  await page.getByTestId("settings-tab-columns").click();
  await page.getByTestId("settings-reset-column-widths").click();
  await page.keyboard.press("Escape");
  const nameReset = (await widthOf(3)) / ((await table.boundingBox())?.width ?? 1);
  expect(nameReset).toBeLessThan(ratioAfterReload - 0.01);
});

/**
 * The Flags column: each flag the report printed drawn as one letter, unbroken (ah-5wbc).
 */
test("the flags column shows each flag as a letter", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await expect(
    // exact-selector-exempt: a columnheader's accessible name is built from everything inside it,
    // and each header holds a reorder grip labelled "Move the Flags column" - so this cell's name
    // can never be exactly "Flags".
    page.getByTestId("panel-units").getByRole("columnheader", { name: "Flags" })
  ).toBeVisible();

  // Positional, like the assertions above: `flags` is the seventh column and this only holds while
  // nothing has been reordered. The cell holds the words for a screen reader as well as the letters
  // for the eye, so the assertion is on the visible span rather than on the cell's whole text.
  //
  // Over an own unit alone: the hex source draws every unit in the region, foreign ones included,
  // but the table is windowed (`visible.slice(start, end)`) and own units sort first, so a foreign
  // row in a hex this busy has no DOM node until it is scrolled to. The single-flag and no-flags
  // cases are pinned by the unit tests on `flagLetters` instead.
  await expect(
    page.locator("[data-testid='unit-row-18642'] td:nth-child(7) span[aria-hidden]")
  ).toHaveText("ABHRS");
});

/**
 * The units table's reorderable columns, and the feedback that is the whole point of them
 * (ah-1owr.3).
 *
 * PR #421 built the drag and showed nothing until the pointer came up: the prospective order was
 * computed on every move and never drawn, so a player was dragging blind. What this pins is that
 * the drop line and the chip are on screen *during* the gesture, that the column lands where the
 * line said, and that the order survives a reload and can be put back from Settings.
 *
 * It restores the shipped order before it ends: the assertions elsewhere in this file address
 * columns as `td:nth-child(5)`, which only holds while nothing has been reordered.
 */
test("a column is dragged to a new place, shows where it will land, and survives a reload", async ({
  page
}) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const headers = () => page.locator("[data-testid='panel-units'] thead th");
  const headerOrder = async () =>
    (await page.locator("[data-testid^='column-reorder-']").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).dataset.testid ?? "")
    )).map((testid) => testid.replace("column-reorder-", ""));

  await expect(headers().first()).toBeVisible();
  const before = await headerOrder();
  expect(before[1]).toBe("name");

  // Drag the Unit column rightwards, past the whole of Faction.
  const grip = await page.getByTestId("column-reorder-name").boundingBox();
  const factionCell = await page
    .locator("[data-testid^='unit-row-'] td:nth-child(4)")
    .first()
    .boundingBox();
  await page.mouse.move(grip!.x + grip!.width / 2, grip!.y + grip!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    grip!.x + grip!.width / 2 + factionCell!.width + 20,
    grip!.y + grip!.height / 2,
    { steps: 8 }
  );

  // The defect, as an assertion: both must be on screen while the pointer is still down.
  await expect(page.getByTestId("column-drop-line")).toBeVisible();
  await expect(page.getByTestId("column-drag-chip")).toBeVisible();
  await expect(page.getByTestId("column-drag-chip")).toHaveText("Unit");
  const lineBox = await page.getByTestId("column-drop-line").boundingBox();

  await page.mouse.up();

  // Gone the moment the gesture ends, and the column landed where the line was standing.
  await expect(page.getByTestId("column-drop-line")).toHaveCount(0);
  await expect(page.getByTestId("column-drag-chip")).toHaveCount(0);
  const after = await headerOrder();
  expect(after.indexOf("name")).toBeGreaterThan(before.indexOf("name"));
  // The line marks a gap in the table *as it was drawn during the drag* - the table deliberately
  // does not reorder under the pointer - so the column comes to rest in that gap, not at that same
  // pixel: everything to the right of the column's old slot shifts left by its width when the drag
  // commits. What must hold is the slot, so assert the neighbour the line stood beside (ah-gfzu).
  // Dragged past the whole of Faction, so the gap is Faction's right edge in the drag-time layout,
  // and Faction is what the column now sits after.
  expect(lineBox!.x).toBeCloseTo(factionCell!.x + factionCell!.width, 0);
  expect(after[after.indexOf("name") - 1]).toBe("faction");

  // The order survives a reload...
  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText("restored");
  await selectHex(page, "1:7,53");
  expect(await headerOrder()).toEqual(after);

  // ...and Settings puts it back, without disturbing the widths.
  await page.getByTestId("settings-indicator").click();
  // The column preferences live in their own Columns tab now (ah-20di).
  await page.getByTestId("settings-tab-columns").click();
  await page.getByTestId("settings-reset-column-order").click();
  await page.keyboard.press("Escape");
  expect(await headerOrder()).toEqual(before);
});

/** The ocean hex the report gives three hundred and eleven units. */
const CROWDED_HEX = "1:26,52";

/**
 * The point of issue #27. Selecting this hex used to build 311 rows of eight cells each in one
 * synchronous render; now it builds what fits on screen and stands in for the rest.
 */
test("a hex of three hundred units renders only the rows that fit", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, CROWDED_HEX);

  await expect(page.getByTestId("panel-units")).toContainText("311 units");

  const rows = page.locator("[data-testid^='unit-row-']");
  const count = await rows.count();
  expect(count).toBeGreaterThan(5);
  expect(count).toBeLessThan(50);

  // The whole list is still there to scroll through: the table claims all 311 rows to assistive
  // technology, the header counting as one of them. It is a grid rather than a table because its
  // rows are selectable.
  await expect(page.getByTestId("panel-units").getByRole("grid")).toHaveAttribute(
    "aria-rowcount",
    "312"
  );
});

/**
 * Rows are stood in for by spacers of a fixed height, so a row that renders taller than the
 * constant would drift the list out of alignment — by a pixel a row, which over 311 rows puts the
 * bottom of the list out of reach.
 */
test("a row is exactly as tall as the windowing arithmetic assumes", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Every rendered row, not one of them: the drift this guards against would come from a cell
  // whose contents happen to be taller, so measuring only the player's own short row would miss
  // it. Sampling the whole window costs nothing and covers the claim the comment above makes.
  const heights = await page
    .locator("[data-testid^='unit-row-']")
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));

  expect(heights.length).toBeGreaterThan(5);
  for (const height of heights) {
    // Close-to rather than exact: the value is pinned by an inline style, so it is deterministic,
    // but a bounding box is a float and sub-pixel noise should not fail the suite. The tolerance
    // is far tighter than the one-pixel drift that would actually break the list.
    expect(height).toBeCloseTo(ROW_HEIGHT, 1);
  }
});

/**
 * Issue #20 asked for a sortable table and did not deliver one. Sorting must not bury the player's
 * own units, which is why ownership is compared before the column and never reversed.
 */
test("sorting by a column reorders the table, own units still first", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Position in the whole list, not position among the rendered rows: only a screenful is built,
  // so the first row in the page is whatever the window starts at. aria-rowindex counts the header
  // as row one, so the first unit is row two.
  const ownRow = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await expect(ownRow).toHaveAttribute("aria-rowindex", "2");

  // Descending by men puts the biggest stack on top — of the foreign block. Inholm holds exactly
  // one unit of the player's, and it stays above all 91 others.
  //
  // Scoped to the panel: names match by substring, and the planner's "Movement" strip contains
  // "men" too.
  // `exact`, because every header now also carries a reorder grip whose accessible name is
  // "Move the Men column" - a substring match resolves to both (ah-1owr.3).
  const men = page.getByTestId("panel-units").getByRole("button", { name: "Men", exact: true });
  await men.click();
  await men.click();

  await expect(
    // exact-selector-exempt: a columnheader's accessible name is built from everything inside it,
    // and each header now holds a reorder grip labelled "Move the Men column" - so this cell's name
    // can never be exactly "Men". The button above is the exact one; this is its container.
    page.getByTestId("panel-units").getByRole("columnheader", { name: "Men" })
  ).toHaveAttribute("aria-sort", "descending");
  await expect(ownRow).toHaveAttribute("aria-rowindex", "2");

  // The column really did reorder: every foreign row on screen runs biggest first.
  const counts = await page.locator("[data-testid^='unit-row-'] td:nth-child(5)").allInnerTexts();
  const foreign = counts.slice(1).map((cell) => Number(cell.replace(/[^0-9]/g, "")));
  expect(foreign.length).toBeGreaterThan(3);
  expect(foreign).toEqual([...foreign].sort((left, right) => right - left));
});

/**
 * The pane opens on Id, so the same hex reads the same way every turn rather than in whatever
 * order the report listed its units (ah-26jt).
 */
test("the units table opens ordered by id, with the Id header marked", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await expect(
    // exact-selector-exempt: a columnheader's accessible name is built from everything inside it,
    // and each header also holds a reorder grip, so this cell's name can never be exactly "Id".
    page.getByTestId("panel-units").getByRole("columnheader", { name: "Id" })
  ).toHaveAttribute("aria-sort", "ascending");

  // nth-child(2) is the Id column: UNIT_COLUMNS runs own, unitId, name, faction, men, ...
  // Inholm holds exactly one unit of the player's, held above the foreign block by groupOwnFirst,
  // so the first row is dropped before checking the foreign rows run in ascending id order.
  const cells = await page
    .getByTestId("panel-units")
    .locator("[data-testid^='unit-row-'] td:nth-child(2)")
    .allInnerTexts();
  const foreign = cells.slice(1).map((cell) => Number(cell.replace(/[^0-9]/g, "")));
  expect(foreign.length).toBeGreaterThan(3);
  expect(foreign).toEqual([...foreign].sort((left, right) => left - right));
});

/**
 * The grouping is a default, not a cage: releasing it lets the biggest stack in the hex rise to the
 * top whoever it belongs to.
 */
test("the ownership toggle releases the own-units-first grouping", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // `exact`, because every header now also carries a reorder grip whose accessible name is
  // "Move the Men column" - a substring match resolves to both (ah-1owr.3).
  const men = page.getByTestId("panel-units").getByRole("button", { name: "Men", exact: true });
  await men.click();
  await men.click();

  const ownRow = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await expect(ownRow).toHaveAttribute("aria-rowindex", "2");

  const grouping = page.getByRole("button", { name: "Group own units first", exact: true });
  await expect(grouping).toHaveAttribute("aria-pressed", "true");
  await grouping.click();
  await expect(grouping).toHaveAttribute("aria-pressed", "false");

  // Released, the player's single unit sinks to wherever its headcount puts it among the other
  // ninety-one. Visibility asserted first: a negated attribute check alone would also pass if the
  // row vanished from the table, which is the regression the pane-height limit exists to avoid.
  await expect(ownRow).toBeVisible();
  await expect(ownRow).not.toHaveAttribute("aria-rowindex", "2");
});

/**
 * Tab reaches the table once and the arrows take over from there, so a keyboard user is not made
 * to walk through every unit on screen to get past the dock.
 *
 * The last assertion is the one with history: arrowing past the end of the list selects the row
 * already selected, which re-renders nothing. An earlier version armed a pending focus before
 * asking for that no-op selection, and the focus was never spent — it was left owing, and landed
 * on whatever was selected next. Pressing End twice and then selecting a hex would drag focus out
 * of the map and into the table.
 */
test("the units table is navigable by keyboard", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const firstRow = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await firstRow.focus();
  await expect(firstRow).toBeFocused();

  await page.keyboard.press("ArrowDown");
  await expect(firstRow).not.toBeFocused();
  await expect(page.locator("[data-testid^='unit-row-'][data-selected='true']")).toHaveAttribute(
    "aria-rowindex",
    "3"
  );

  await page.keyboard.press("ArrowUp");
  await expect(firstRow).toBeFocused();
  await expect(firstRow).toHaveAttribute("data-selected", "true");

  // End walks to the bottom of all 92, which is well outside the window it started in - the unit
  // list limit sizes the pane, never the list.
  await page.keyboard.press("End");
  await expect(page.locator("[data-testid^='unit-row-'][data-selected='true']")).toHaveAttribute(
    "aria-rowindex",
    "93"
  );

  // Arrowing past the end is a no-op: same row, so nothing re-renders.
  await page.keyboard.press("End");

  // Which is where a focus owed from that no-op would be spent. Selecting with the mouse must not
  // haul focus onto a row: only the arrow keys move focus, because only they asked to.
  await page
    .locator("[data-testid^='unit-row-']")
    .first()
    .getByRole("button", { name: /^unit / })
    .click();
  await expect(page.locator("[data-testid^='unit-row-']:focus")).toHaveCount(0);
});

/** Filtering everything out used to leave bare column headings over an empty table. */
test("a filter that matches nothing says so", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await page.getByLabel("Filter units").fill("no such unit");

  await expect(page.getByTestId("panel-units")).toContainText("No unit matches that filter.");
});

/**
 * A line the parser cannot read used to vanish without a trace: a player looking at a hex simply
 * did not see one of their own units, and nothing anywhere said so.
 *
 * The damaged report is built here rather than committed as a fixture, so that
 * `every_committed_report_is_read_completely` keeps meaning what it says - every real report is
 * read whole - and the one deliberately broken line lives beside the test that needs it.
 */
const UNREADABLE_UNIT = "* Nameless scout, avoiding, behind, 1 leader [LEAD].";
const DAMAGED_REPORT = REPORT.replace(
  "* Drones (14451), Borg TNG (95), avoiding, behind, sharing, swimming",
  UNREADABLE_UNIT
);

test("the header chip opens the lines that could not be read", { tag: BOTH_SHELLS_TAG }, async ({ page }) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Smoke game");
  await expect(page.getByTestId("app-header")).toBeVisible();
  await page.setInputFiles('input[type="file"]', {
    name: "turn-71-damaged.rep",
    mimeType: "text/plain",
    buffer: Buffer.from(DAMAGED_REPORT, "utf8")
  });
  await expect(page.getByTestId("import-status")).toContainText("11 regions");

  const chip = page.getByTestId("turn-report-chip");
  await expect(chip).toHaveAttribute("data-unreadable", "1");
  // The label adds the unreadable line to the turn's problems and its engine error, so its figure
  // is theirs as much as this test's. It used to say "1 to check", which held only as a substring
  // of "11 to check" until ah-yw4p took six problems away; the attribute above is the line's own.
  await expect(chip).toContainText("to check");

  await chip.click();
  await page.getByTestId("turn-report-tab-unreadable").click();

  const panel = page.getByTestId("unreadable-lines");
  await expect(panel).toBeVisible();
  // The raw line, verbatim and untruncated: the whole point is that the player can read what the
  // parser could not.
  await expect(panel).toContainText(UNREADABLE_UNIT);
  await expect(panel).toContainText("Unit");
  // The footer belongs to the report panel now, which carries the open tab's own sentence.
  await expect(page.getByTestId("turn-report")).toContainText(
    "None of this reached the map, except where a note says otherwise."
  );

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("turn-report")).toHaveCount(0);
});

test("a report it read completely has nothing on the Not read tab", async ({ page }) => {
  await loadReport(page);

  await expect(page.getByTestId("turn-report-chip")).toHaveAttribute("data-unreadable", "0");
});

/**
 * The turn's own account of itself, which the header used to count and never show.
 *
 * Turn 71 is one error and several hundred events, so this also exercises the case the panel was
 * sized for: a list long enough to scroll, read once and dismissed.
 */
test("the header chip opens the turn's errors and events", async ({ page }) => {
  await loadReport(page);

  const chip = page.getByTestId("turn-report-chip");
  await expect(chip).toHaveAttribute("data-errors", "1");
  await expect(chip).toHaveAttribute("data-events", /^[1-9]/);

  await chip.click();

  // Opens on the problems, because this turn has ten of them and they come first (ah-30hg.2).
  const panel = page.getByTestId("turn-report");
  await expect(panel).toBeVisible();
  await panel.getByTestId("turn-report-tab-engine").click();
  await expect(panel.getByTestId("turn-report-tab-engine")).toHaveAttribute(
    "aria-selected",
    "true"
  );
  // The verb is set apart from the message it belongs to, rather than left buried at the front of
  // the sentence.
  await expect(panel).toContainText("DECLARE");
  await expect(panel).toContainText("Can't declare towards your own faction.");

  await panel.getByTestId("turn-report-tab-events").click();
  await expect(panel).toContainText("Claims $50.");
});

test("a unit named in a turn message is a way back to it", { tag: BOTH_SHELLS_TAG }, async ({ page }) => {
  await loadReport(page);
  await page.getByTestId("turn-report-chip").click();
  await page.getByTestId("turn-report-tab-events").click();

  await page.getByTestId(`turn-messages-unit-${OWN_UNIT}`).first().click();

  // The panel has said what it had to say, and the workspace behind it is now describing the unit.
  await expect(page.getByTestId("turn-report")).toHaveCount(0);
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");
});

/**
 * ah-87he: the unit numbers in a problem list are inert - you read which unit has the problem and
 * then go and find it yourself. These two cover the click, there being no jsdom for the unit tests.
 */
test("a unit named in the problems panel is a way to go there", async ({ page }) => {
  await loadReport(page);

  // Somewhere else first, so the jump has a hex to move away from - the whole point of the
  // top-bar case is that the unit is not in the hex on screen.
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");

  await waitForValidation(page);
  await expect(page.getByTestId("turn-report-chip")).toHaveAttribute("data-problems", /^[1-9]/);
  await page.getByTestId("turn-report-chip").click();
  await page.getByTestId("turn-report-tab-problems").click();
  // Scoped to the panel: the region pane behind it carries links of its own, and this test is
  // about the top-bar one. Six of Two (13402) is one of the turn's own baseline findings - it is
  // already at the ruleset's maximum combat and still orders "@study comb" - and it stands in a
  // hex that is not Inholm, which is what makes the jump worth testing.
  const jump = page.getByTestId("problems-panel").getByTestId("problem-unit-13402").first();
  await expect(jump).toBeVisible();
  await jump.click();

  // The panel got out of the way, and the workspace behind it followed the unit to its own hex.
  await expect(page.getByTestId("turn-report")).toHaveCount(0);
  await expect(page.getByTestId("panel-unit")).toContainText("13402");
  await expect(page.getByTestId("panel-region")).not.toContainText("Inholm");
});

test("a unit named in the region pane's problems is a way to select it", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "give 1 1 silv");

  const jump = page.getByTestId("region-problems").getByTestId(`problem-unit-${OWN_UNIT}`).first();
  await expect(jump).toBeVisible();
  await jump.click();

  // Selected, and the region pane is not a popover - it stays exactly where it was.
  await expect(page.getByTestId("panel-unit")).toContainText(OWN_UNIT);
  await expect(page.getByTestId("region-problems")).toBeVisible();
});

/**
 * ah-pdly: a chip says `aria-haspopup="dialog"` and then opens one. These pin that the dialog is
 * where the user is put, and that closing puts them back where they were - the whole of the bead,
 * and browser-only because `packages/shared` has no jsdom and so runs no effects.
 */
test("closing the panel with Escape puts focus back on the chip", async ({ page }) => {
  await loadReport(page);

  await page.getByTestId("turn-report-chip").click();
  await expect(page.getByTestId("turn-report")).toBeFocused();

  await page.keyboard.press("Escape");

  await expect(page.getByTestId("turn-report-chip")).toBeFocused();
});

test("closing the panel with its own close button puts focus back on the chip", async ({
  page
}) => {
  await loadReport(page);

  await page.getByTestId("turn-report-chip").click();
  await page.getByRole("button", { name: "close turn report", exact: true }).click();

  await expect(page.getByTestId("turn-report")).toHaveCount(0);
  await expect(page.getByTestId("turn-report-chip")).toBeFocused();
});

/**
 * The header's chips dismiss one another in a single render, so the panel that just closed must
 * not drag focus back onto its own chip and off the one that just opened.
 */
test("opening a second popover leaves focus in the second panel", async ({ page }) => {
  await loadReport(page);

  await page.getByTestId("turn-report-chip").click();
  await expect(page.getByTestId("turn-report")).toBeFocused();

  // The trade chip, since the problems and messages chips this used to switch between are one
  // popover now (ah-30hg.2) and switching a popover with itself proves nothing.
  await page.getByTestId("trade-chip").click();

  await expect(page.getByTestId("turn-report")).toHaveCount(0);
  await expect(page.getByTestId("trade-panel")).toBeFocused();
});

/**
 * One rule, not two panels' worth: every popover shares `PopoverFrame`, so every one of them has
 * to behave the same way. Left out here because this fixture cannot reach them: `unreadable`
 * (needs a report with unreadable lines) and `merged` (needs a merged game).
 */
test("every header popover takes focus when it opens", async ({ page }) => {
  await loadReport(page);

  const chips: ReadonlyArray<readonly [string, string]> = [
    ["game-indicator", "game-picker"],
    ["turn-chip", "turn-picker"],
    ["faction-chip", "faction-panel"],
    ["export-menu", "export-menu-panel"],
    ["trade-chip", "trade-panel"],
    ["turn-report-chip", "turn-report"]
  ];

  for (const [chip, panel] of chips) {
    await page.getByTestId(chip).click();
    await expect(page.getByTestId(panel), chip).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId(panel), chip).toHaveCount(0);
  }
});

/**
 * The turn's battles, in full - opened from the header chip rather than a hex, since a battle's
 * location is not necessarily one the player has ever selected.
 */
test("the battles chip opens the turn's fighting, battle by battle", async ({ page }) => {
  await loadReport(page);

  const chip = page.getByTestId("battles-chip");
  await expect(chip).toContainText("2 battles");
  await chip.click();

  const dialog = page.getByTestId("battles-dialog");
  await expect(dialog).toBeVisible();

  // Opening the chip selects the first battle, so the detail is never empty.
  const detail = page.getByTestId("battle-detail");
  await expect(detail).toContainText("Pirates (14789)");
  await expect(detail).toContainText("Attackers");
  await expect(detail).toContainText("Defenders");
  await expect(detail).toContainText("Spoils");
  await expect(detail).toContainText("2531 silver");

  // The second battle, by clicking its row in the list rail.
  await page.getByTestId("battle-row-1").click();
  await expect(detail).toContainText("Sail (16352)");
  await expect(detail).toContainText("Looter (16779)");
  await expect(detail).toContainText("271 silver");

  // The battle statistics are folded away until asked for, and say how much they hold.
  const battleStatistics = page.getByTestId("battle-statistics");
  await expect(battleStatistics.locator("summary")).toContainText(/statistics \(\d+ lines?\)/);
  await expect(battleStatistics.getByText("successful attacks").first()).not.toBeVisible();
  await battleStatistics.locator("summary").click();
  await expect(battleStatistics.getByText("successful attacks").first()).toBeVisible();

  // The location links back to the map.
  await page.getByTestId("battles-show-on-map").click();
  await expect(page.getByTestId("battles-dialog")).toHaveCount(0);
  await expect(page.getByTestId("panel-region")).toContainText("(26,52)");
});

/*
 * The orders' attacks (ah-pbyfh). What each attack musters is `attackMuster.test.ts`'s; this walks
 * what only a browser can show: the chip following the editor live, focus on opening and closing,
 * Escape, and a unit name going to that unit.
 */
test("the attacks chip shows who of ours an attack typed into the orders would muster", async ({ page }) => {
  await loadReport(page);
  await expect(page.getByTestId("attacks-chip")).toHaveCount(0);

  await openOrders(page, "18642");
  await fillOrders(page, "ATTACK 2184");
  const chip = page.getByTestId("attacks-chip");
  await expect(chip).toHaveText("1 attack");

  await chip.click();
  const dialog = page.getByTestId("attacks-dialog");
  await expect(dialog).toContainText("Attacks · 1 in your orders");
  await expect(page.getByTestId("attacks-close")).toBeFocused();
  // Seven of Eight is avoiding and behind in this report; giving the order brings it in anyway.
  const detail = page.getByTestId("attack-detail");
  await expect(detail).toContainText("Seven of Eight (18642) attacks Unit (2184)");
  await expect(page.getByTestId("attack-group-backline")).toContainText(
    "gave the order, so it fights although it is avoiding"
  );
  // ah-wlia8, ah-3eegs: on a wide window the note sits in its column on the unit's row; a narrow
  // one puts it under the unit, in the same row. Boxes, not text, so the native shell's driver agrees.
  const unitRow = page.getByTestId("attack-unit-18642");
  const unitLine = unitRow.getByText("Seven of Eight", { exact: true });
  const reason = page.getByTestId("attack-group-backline").getByText("gave the order, so it fights although it is avoiding");
  const topOf = async (locator: Locator) => {
    const box = await locator.boundingBox();
    if (box === null) throw new Error("an attack line has no box");
    return box.y;
  };
  const tops = async () => [await topOf(unitLine), await topOf(reason)];
  const [unitTop, reasonTop] = await tops();
  expect(Math.abs(reasonTop - unitTop)).toBeLessThan(4);
  const wide = page.viewportSize();
  await page.setViewportSize({ width: 600, height: 720 });
  await expect.poll(async () => { const [u, r] = await tops(); return r - u; }).toBeGreaterThan(8);
  if (wide !== null) await page.setViewportSize(wide);

  // ah-3eegs: the whole row is the button. Compact view sits in the bar just before the close
  // button, which has focus: one Shift+Tab reaches it and Space ticks it. Its cut note is checked by
  // its box and its hover text, never its text, which WebKit's driver reads as "" once clipped.
  await expect(unitRow).toHaveCSS("cursor", "pointer");
  const compact = page.getByTestId("attacks-compact");
  await expect(compact).not.toBeChecked();
  await page.keyboard.press("Shift+Tab");
  await expect(compact).toBeFocused();
  await page.keyboard.press("Space");
  await expect(compact).toBeChecked();
  const note = page.getByTestId("attack-note-18642");
  await expect(note).toHaveAttribute("title", /gave the order, so it fights although it is avoiding$/);
  await page.setViewportSize({ width: 360, height: 720 });
  await expect
    .poll(async () => {
      const [noteBox, nameBox] = [await note.boundingBox(), await unitLine.boundingBox()];
      // One line: an inline name's box is a little shorter than a line, a second line doubles it.
      return noteBox === null || nameBox === null ? Infinity : noteBox.height / nameBox.height;
    })
    .toBeLessThan(1.5);
  if (wide !== null) await page.setViewportSize(wide);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(chip).toBeFocused();
  // The setting outlives the window.
  await chip.click();
  await expect(compact).toBeChecked();
  await page.keyboard.press("Escape");

  // A press outside the window closes it and hands focus back to the chip too, and so does a press
  // on the chip itself, which lies under the backdrop while the window is open.
  await chip.click();
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await expect(chip).toBeFocused();
  await chip.click();
  const chipBox = await chip.boundingBox();
  if (chipBox === null) throw new Error("the attacks chip has no box");
  await page.mouse.click(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
  await expect(dialog).toHaveCount(0);
  await expect(chip).toBeFocused();

  // From another hex, a unit's name goes to that unit and closes the window.
  await selectHex(page, "1:26,52");
  await chip.click();
  await page.getByTestId("attack-unit-18642").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("panel-unit")).toContainText("Seven of Eight");

  // Deleting the last attack with the window open: the chip goes, the window says so.
  await chip.click();
  await fillOrders(page, "");
  await expect(chip).toHaveCount(0);
  await expect(dialog).toContainText("Attacks · none in your orders");
  await expect(dialog).toContainText("Your orders have no attacks.");
});

/**
 * ah-7iyy0: one attack leaves the Attacks window as the Army export's battle file. Silver Hand (25)
 * has four scouts in Seven of Eight's hex; attacking one puts all four on the defending side
 * (rules/com_muster).
 */
test("an attack in the Attacks window exports as a battle file", async ({ page }, testInfo) => {
  await loadReport(page);
  await openOrders(page, "18642");
  await fillOrders(page, "ATTACK 1755");
  await page.getByTestId("attacks-chip").click();
  const dialog = page.getByTestId("attacks-dialog");
  const open = page.getByTestId("attack-export-open");
  await expect(open).toHaveText("Export to battle simulator…");

  await open.click();
  const box = page.getByTestId("attack-export-panel");
  await expect(page.getByTestId("attack-export-close")).toBeFocused();
  await expect(page.getByTestId("attack-export-attack")).toContainText("Seven of Eight (18642) attacks Scout (1755) in ");
  await expect(page.getByTestId("attack-export-defenders")).toContainText("4 units · 4 men — Silver Hand (25)");
  await expect(page.getByTestId("attack-export-notice").last()).toContainText(
    "Units whose faction you cannot see, and the defenders' allies, are not in the file."
  );

  // Escape closes the box alone, and focus goes back to the button.
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(open).toBeFocused();

  await open.click();
  const downloading = page.waitForEvent("download");
  await page.getByTestId("attack-export-confirm").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("seven-of-eight-18642-vs-silver-hand-25.json");
  const path = testInfo.outputPath("attack.json");
  await download.saveAs(path);
  const file = JSON.parse(readFileSync(path, "utf8")) as {
    attackers: { units: { name: string }[] };
    defenders: { units: { name: string }[] };
    attacker: { units: unknown[] };
    defender: { units: unknown[] };
  };
  expect(file.attackers.units.map((unit) => unit.name)).toContain("Seven of Eight (18642)");
  expect(file.defenders.units.map((unit) => unit.name).sort()).toEqual(
    ["Scout (1755)", "Scout (1766)", "Scout (2122)", "Scout (8768)"]
  );
  expect(file.defender.units).toHaveLength(4);

  await expect(box).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("attack-detail")).toContainText("Seven of Eight (18642) attacks Scout (1755)");
  await expect(page.getByTestId("import-status")).toContainText("exported Seven of Eight (18642) vs Silver Hand (25)");
});

/**
 * ah-fejfv: Compact view keeps every row one line, a name wider than the unit column included.
 * Boxes and the hover text, never the cut name's text, which WebKit's driver reads as "" once clipped.
 */
test("the attacks window keeps a long unit name on one line in Compact view", async ({ page }) => {
  await loadReport(page);
  // Both are aboard a ship in the ocean hex 7323 is in.
  await openOrders(page, "13401", "1:26,52");
  await fillOrders(page, "ATTACK 7323");
  await page.getByTestId("attacks-chip").click();
  await page.getByTestId("attacks-compact").check();

  const heightOf = async (unitId: string) =>
    (await page.getByTestId(`attack-unit-${unitId}`).boundingBox())?.height ?? Infinity;
  // A second line would make the long-named row half as tall again as the short-named attacker's.
  await expect.poll(async () => (await heightOf("13997")) / (await heightOf("13401"))).toBeLessThan(1.3);
  const name = page.getByTestId("attack-name-13997");
  await expect(name).toHaveAttribute("title", "Fourteen of Eight (13997)");
  const nameBox = await name.boundingBox();
  const numberBox = await name.getByText("(13997)", { exact: true }).boundingBox();
  if (nameBox === null || numberBox === null) throw new Error("the long name has no box");
  // The number is whole, inside the cell.
  expect(numberBox.x + numberBox.width).toBeLessThanOrEqual(nameBox.x + nameBox.width + 1);
  // Whether this name fits the column once it stops wrapping depends on the machine's fonts (it
  // just does in Chromium on macOS, with room to spare on Linux), so the cut is proven where no font
  // can fit it: a phone-wide window and the row squeezed to 150px, leaving the name ~3rem. Still one
  // line, and the name overflows its box, which is where the ellipsis is drawn.
  const wide = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByTestId("attack-unit-13997").evaluate((el) => {
    (el as HTMLElement).style.width = "150px";
  });
  await expect.poll(async () => (await heightOf("13997")) / (await heightOf("13401"))).toBeLessThan(1.3);
  await expect
    .poll(() => name.locator("span").first().evaluate((el) => el.scrollWidth > el.clientWidth))
    .toBe(true);
  if (wide !== null) await page.setViewportSize(wide);
});

test("the battles dialog closes on Escape", async ({ page }) => {
  await loadReport(page);

  await page.getByTestId("battles-chip").click();
  await expect(page.getByTestId("battles-dialog")).toBeVisible();

  await page.keyboard.press("Escape");

  await expect(page.getByTestId("battles-dialog")).toHaveCount(0);
});

/*
 * The map itself.
 *
 * None of this could be asserted while the map was a canvas: a canvas is one opaque element, so
 * the suite could only check that the accessibility shim beside it existed. These read the drawing.
 */

test("terrain is drawn as itself rather than as a picture of itself", async ({ page }) => {
  await loadReport(page);

  // Inholm is mountain, and several of the hexes this turn describes are ocean. Drawn in the
  // default theme's own palette: a theme whose stylesheet nobody imported renders every hex
  // unstyled, which is exactly the failure this catches.
  const mountain = page.locator("polygon.ct-terrain-mountain").first();
  const ocean = page.locator("polygon.ct-terrain-ocean").first();
  await expect(mountain).toBeAttached();
  await expect(ocean).toBeAttached();

  // The class alone proves nothing - the component writes it whether or not any stylesheet
  // loaded - so the paint itself is read. With the biome textures on, a hex's fill is an inline
  // `url(#biome-texture-...)`, which differs by terrain even under no stylesheet at all and would
  // make this vacuous; turning them off puts the fill back where the theme's rules decide it.
  await page.getByTestId("settings-indicator").click();
  // The texture set picker (ah-d9jb.1) belongs to the textures: on with them, off without them,
  // and it keeps its choice meanwhile.
  const textureSet = page.getByTestId("settings-texture-set");
  await expect(textureSet).toBeEnabled();
  await expect(textureSet).toHaveValue("standard");
  // Choosing Shapes (ah-d9jb.2) repaints the map at once from the set's own pictures, and they are
  // served.
  const mountainImage = page.locator("pattern[id^='biome-texture-mountain'] image").first();
  await expect(mountainImage).toHaveAttribute("href", "/biomes/mountain_512.png");
  await textureSet.selectOption("shapes");
  await expect(mountainImage).toHaveAttribute("href", "/biomes/shapes/mountain_512.png");
  expect((await page.request.get("/biomes/shapes/mountain_512.png")).ok()).toBe(true);
  await page.getByTestId("settings-biome-textures").uncheck();
  await expect(textureSet).toBeDisabled();
  await expect(textureSet).toHaveValue("shapes");
  await page.keyboard.press("Escape");

  const fillOf = (polygon: typeof mountain) =>
    polygon.evaluate((node) => getComputedStyle(node).fill);
  const [mountainFill, oceanFill] = await Promise.all([fillOf(mountain), fillOf(ocean)]);

  // Terrain is data, so two terrains must not paint the same - and neither may fall back to the
  // SVG default, which is what an unstyled map looks like.
  expect(mountainFill).not.toBe(oceanFill);
  for (const fill of [mountainFill, oceanFill]) {
    expect(fill).not.toBe("none");
    expect(fill).not.toBe("rgb(0, 0, 0)");
  }

  // Back on, so later tests inherit the map they expect.
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-biome-textures").check();
  await textureSet.selectOption("standard");
  await page.keyboard.press("Escape");
});

test("the Painted set replaces Standard once its pictures load, and a lost picture stays flat", async ({
  page
}) => {
  // One painted picture never arrives (ah-d9jb.3): that biome keeps its flat colour, the rest paint.
  await page.route("**/biomes/painted/mountain_512.png", (route) => route.abort());
  await loadReport(page);

  const mountain = page.locator("polygon.ct-terrain-mountain").first();
  const ocean = page.locator("polygon.ct-terrain-ocean").first();
  const fillOf = (polygon: typeof mountain) =>
    polygon.evaluate((node) => getComputedStyle(node).fill);
  const pictureOf = (polygon: typeof ocean) =>
    polygon.evaluate((node) => {
      const id = /url\("?#([^")]+)"?\)/.exec(getComputedStyle(node).fill)?.[1];
      return id ? document.getElementById(id)?.querySelector("image")?.getAttribute("href") : null;
    });
  await expect.poll(() => pictureOf(ocean)).toBe("/biomes/ocean_512.png");

  await page.getByTestId("settings-indicator").click();
  const textureSet = page.getByTestId("settings-texture-set");
  await textureSet.selectOption({ label: "Painted" });
  // The picker shows the choice at once, whatever the map is still doing.
  await expect(textureSet).toHaveValue("painted");
  await page.keyboard.press("Escape");

  await expect.poll(() => pictureOf(ocean)).toBe("/biomes/painted/ocean_512.png");
  expect(await fillOf(mountain)).not.toContain("url(");

  // A saved choice paints straight away on the next start, and the picker still shows it.
  await page.reload();
  await expect.poll(() => pictureOf(ocean)).toBe("/biomes/painted/ocean_512.png");
  await page.getByTestId("settings-indicator").click();
  await expect(page.getByTestId("settings-texture-set")).toHaveValue("painted");
  await page.keyboard.press("Escape");
});

test("coordinate rulers stay pinned to the edges of the view", async ({ page }) => {
  await loadReport(page);

  const across = page.getByTestId("map-ruler-x");
  const down = page.getByTestId("map-ruler-y");
  await expect(across).toBeAttached();
  await expect(down).toBeAttached();

  // The numbers are the point: a ruler with no readable coordinate on it is decoration.
  await expect(across).toContainText(/\d/);
  await expect(down).toContainText(/\d/);
});

test("zooming in and back out returns the map to the scale it started at", async ({ page }) => {
  await loadReport(page);
  const map = page.locator("[data-testid='map-canvas'] svg");
  const scale = () =>
    map.evaluate((node) => getComputedStyle(node).getPropertyValue("--map-scale").trim());

  const before = await scale();
  for (let step = 0; step < 3; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  expect(await scale()).not.toBe(before);

  for (let step = 0; step < 3; step += 1) {
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  }

  // The old renderer multiplied by 1.1 in and 0.9 out, so it never came back to where it started.
  expect(await scale()).toBe(before);
});

test("fitting the map puts every hex clear of the panes drawn over it", async ({ page }) => {
  await loadReport(page);

  await page.getByRole("button", { name: "Zoom to fit", exact: true }).click();

  // The panes float over the canvas rather than beside it, so fitting to the canvas centred the
  // world underneath them: the hexes were on screen and behind a panel, which is not "fitted" to
  // anyone looking at it. `visibleStrip` is the same value the map itself measured and fitted
  // against - not a second copy of the arithmetic re-derived from the pane boxes.
  const strip = await visibleStrip(page);
  const overflowing = await page.evaluate((visible) => {
    // Every known hex on this level, which is exactly the set the fit is computed from.
    return Array.from(document.querySelectorAll("polygon[data-region-id]"))
      .map((hex) => hex.getBoundingClientRect())
      .filter(
        (box) =>
          box.left < visible.x ||
          box.right > visible.x + visible.width ||
          box.top < visible.y ||
          box.bottom > visible.y + visible.height
      ).length;
  }, strip);

  expect(overflowing).toBe(0);
});

/**
 * The strip the fit is computed against is exposed, and the fit stays one-shot per level once a
 * pane's footprint changes underneath it (ah-lfo). Two facts pinned in one walk: `data-map-insets`
 * reads true against the layout the panes actually leave, and a pane folding after the first fit
 * moves nothing - the whole point of measuring the strip rather than re-fitting continuously.
 */
test("the first fit is against the strip the panes leave, and a later fold moves nothing", async ({
  page
}) => {
  await loadReport(page);

  // Every pane is open on a first load, so every inset is non-zero.
  const strip = await visibleStrip(page);
  expect(strip.width).toBeGreaterThan(0);
  expect(strip.height).toBeGreaterThan(0);

  const map = page.getByTestId("map-canvas");
  const before = await map.getAttribute("data-map-insets");
  const beforeInsets = JSON.parse(before as string) as { bottom: number };
  const transformBefore = await mapTransform(page);

  await foldPanel(page, "units");

  // The measured strip changes - the bottom inset shrinks once the units pane's footprint does -
  // but the map itself does not re-fit: the fit is one-shot per level (ah-ppd/ah-ian), and this
  // bead only makes the strip it used a measured, exposed value rather than a continuous one.
  await expect
    .poll(async () => {
      const raw = await map.getAttribute("data-map-insets");
      return raw ? (JSON.parse(raw) as { bottom: number }).bottom : null;
    })
    .toBeLessThan(beforeInsets.bottom);
  expect(await mapTransform(page)).toBe(transformBefore);
});

test("the map carries less detail the further out it is zoomed", async ({ page }) => {
  await loadReport(page);
  const map = page.locator("[data-testid='map-canvas'] svg");

  for (let step = 0; step < 8; step += 1) {
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  }
  await expect(map).toHaveClass(/map-far/);

  for (let step = 0; step < 12; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  await expect(map).toHaveClass(/map-near/);
});

test("arrow keys walk from hex to neighbouring hex", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // North of Inholm is (7,51), which this turn knows only from a neighbour's exits. Flat-top
  // geometry is what gives a hex a direct northern neighbour at all.
  await page.getByRole("button", { name: "hex 1:7,53", exact: true }).press("ArrowUp");
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "hex 1:7,51");
  await page.locator("polygon:focus").press("ArrowDown");
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "hex 1:7,53");

  // Left and right step to opposite corners of the hex, so one undoes the other. Two keys that
  // both led north would let focus drift with no way back.
  await page.locator("polygon:focus").press("ArrowRight");
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "hex 1:8,52");
  await page.locator("polygon:focus").press("ArrowLeft");
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "hex 1:7,53");
});

/**
 * The world's on-screen width, and where the map is drawn - the two numbers every wrap assertion
 * below is written against.
 *
 * Read from the map itself rather than assumed: `--map-scale` is what the renderer is using, and
 * the fixture game plays on the New Origins default map, which is 72 wide and wraps east-west.
 */
async function mapPeriod(page: Page): Promise<number> {
  const scale = await page
    .locator("[data-testid='map-canvas'] svg")
    .evaluate((node) => Number(getComputedStyle(node).getPropertyValue("--map-scale")));
  // 72 columns at the renderer's own column pitch.
  return 72 * COLUMN_PITCH * scale;
}

/** How far the world is translated across the screen, from the transform the map writes by hand. */
async function mapTx(page: Page): Promise<number> {
  return Number(/translate\(([-\d.]+)/u.exec(await mapTransform(page))?.[1] ?? "0");
}

/**
 * That a copy of the world - the world itself or one of the ghosts - is drawn across the view.
 *
 * The copies are moved to the repeats either side of wherever the camera has got to, so one of them
 * always spans the screen. A copy further than one world away means they stopped following, which
 * is the map running out and the player looking at empty ground.
 */
async function expectWorldUnderTheView(page: Page, period: number) {
  const tx = await mapTx(page);
  const offsets = await page
    .getByTestId("map-world-ghost")
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => node.getAttribute("display") !== "none")
        .map((node) => Number(node.getAttribute("x")))
    );
  const scale = await page
    .locator("[data-testid='map-canvas'] svg")
    .evaluate((node) => Number(getComputedStyle(node).getPropertyValue("--map-scale")));

  // Where each copy is drawn on screen, the world itself included, and how far the nearest is.
  const drawn = [0, ...offsets].map((offset) => tx + offset * scale);
  expect(Math.min(...drawn.map((x) => Math.abs(x)))).toBeLessThanOrEqual(period / 2 + 1);
}

/**
 * That copies of the world cover the visible strip from edge to edge, not merely somewhere near its
 * middle.
 *
 * The distinction is the whole of the verification failure this test was written for. Zoomed far
 * enough out the strip is wider than a single repeat, so a copy sitting under the centre says
 * nothing about the right-hand edge - and the right-hand edge is precisely where the emptiness
 * opened, because the copies were placed around the camera's origin rather than around what is on
 * screen.
 */
async function expectWorldAcrossTheView(page: Page, period: number) {
  const tx = await mapTx(page);
  const strip = await visibleStrip(page);
  const canvas = await page.locator("[data-testid='map-canvas']").boundingBox();
  const scale = await page
    .locator("[data-testid='map-canvas'] svg")
    .evaluate((node) => Number(getComputedStyle(node).getPropertyValue("--map-scale")));
  const offsets = await page
    .getByTestId("map-world-ghost")
    .evaluateAll((nodes) =>
      nodes
        .filter((node) => node.getAttribute("display") !== "none")
        .map((node) => Number(node.getAttribute("x")))
    );

  // Each copy is drawn across one period, starting where the world's left edge lands for it. In the
  // canvas's own coordinates, which is what the transform is written in.
  const left = strip.x - (canvas?.x ?? 0);
  const right = left + strip.width;
  const copies = [0, ...offsets]
    .map((offset) => tx + offset * scale)
    .sort((a, b) => a - b);

  // Walk east from the strip's left edge, taking whichever copy reaches furthest. A tolerance of a
  // pixel, because the transform is written rounded to two decimals.
  let reached = left;
  for (const start of copies) {
    if (start <= reached + 1 && start + period > reached) {
      reached = start + period;
    }
  }
  expect(reached).toBeGreaterThanOrEqual(right - 1);
}

/** Drags the map west-to-east by `dx` pixels in one gesture, from the middle of the visible strip. */
async function panMap(page: Page, dx: number) {
  const strip = await visibleStrip(page);
  const y = strip.y + strip.height / 2;
  const from = strip.x + strip.width * (dx > 0 ? 0.2 : 0.8);
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(from + dx, y, { steps: 10 });
  await page.mouse.up();
}

/**
 * ah-brgo.1: the map joins back onto itself, so a click on a copy of a hex beyond the seam selects
 * the hex it is a copy of - not one at an x the map does not hold.
 *
 * A browser test because it is about hit testing: the ghost copies take no pointer events, so the
 * click lands on the fog rect and the coordinate worked out from the pixel is folded back onto the
 * map. The fold itself is pinned in `mapViewport.test.ts`.
 */
test("a click beyond the seam selects the hex it is a copy of", async ({ page }) => {
  await loadReport(page);
  const period = await mapPeriod(page);
  const before = await mapTx(page);

  // East until the view has left the map's own range entirely: what is on screen is then a copy of
  // it, and a click there works out an x beyond the map's eastern end.
  for (let sweep = 0; sweep < 40 && (await mapTx(page)) < before + period; sweep += 1) {
    await panMap(page, 300);
  }
  expect(await mapTx(page)).toBeGreaterThan(before + period);

  const strip = await visibleStrip(page);
  await page.mouse.click(strip.x + strip.width / 2, strip.y + strip.height / 2);

  const label = await page.locator("polygon:focus").getAttribute("aria-label");
  const x = Number(/1:(-?\d+),/u.exec(label ?? "")?.[1]);
  // Without the fold this reads as a hex at an x the map does not hold.
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x).toBeLessThan(72);
});

/**
 * ah-brgo.1: panning east through several world widths never runs out of map.
 *
 * The camera is left where the player put it and the copies move around it, a whole world at a
 * time, so one of them always spans the screen. A whole world is exactly the distance at which a
 * copy is pixel-identical to the world itself, which is why nothing shifts on screen as it happens.
 */
test("panning east forever stays on the map", async ({ page }) => {
  await loadReport(page);
  const period = await mapPeriod(page);

  for (let sweep = 0; sweep < 12; sweep += 1) {
    await panMap(page, 300);
    await expectWorldUnderTheView(page, period);
  }
});

/**
 * ah-brgo.1, reopened: zoomed far out, the map still covers the screen to both edges.
 *
 * What the navigator saw was asymmetric - the left was right at every zoom, the right swapped its
 * copy out too early and back in too late, so a band of emptiness opened there. The asymmetry was
 * the tell: the copies were chosen by rounding on the camera's origin, which is the world's left
 * edge and not the middle of what is on screen, and a fixed one either side stops spanning the
 * screen as soon as the screen is wider than a repeat. Zooming out is how a screen becomes wider
 * than a repeat.
 *
 * `expectWorldAcrossTheView` rather than `expectWorldUnderTheView`: the older helper asks only that
 * a copy is near the centre, which stayed true throughout the failure.
 */
test("zoomed out, the map covers the screen to its right-hand edge", async ({ page }) => {
  await loadReport(page);

  // Far enough out that the screen is several worlds wide, which is the condition the bug needed.
  for (let step = 0; step < 6; step += 1) {
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  }

  await expectWorldAcrossTheView(page, await mapPeriod(page));

  // And it stays covered as the player drags, in both directions - the right-hand edge being the
  // one that failed.
  for (let sweep = 0; sweep < 6; sweep += 1) {
    await panMap(page, 300);
    await expectWorldAcrossTheView(page, await mapPeriod(page));
  }
  for (let sweep = 0; sweep < 12; sweep += 1) {
    await panMap(page, -300);
    await expectWorldAcrossTheView(page, await mapPeriod(page));
  }
});

/**
 * West as readily as east: the copies follow a translation running negative just as they follow one
 * running positive, and a westward drag is the commonest way to leave the map's own range at all.
 */
test("panning west past the origin stays on the map", async ({ page }) => {
  await loadReport(page);
  const period = await mapPeriod(page);

  for (let sweep = 0; sweep < 12; sweep += 1) {
    await panMap(page, -300);
    await expectWorldUnderTheView(page, period);
  }
});

/**
 * ah-brgo.2: the keyboard cursor folds onto the map exactly as the movement planner does, so
 * stepping east off the last column arrives at the first rather than at an x nobody has.
 *
 * A browser test because it is the one thing the unit tests cannot show: that the cursor lands on a
 * hex that genuinely exists and can be focused. The arithmetic is pinned in `mapViewport.test.ts`.
 */
test("the arrow keys cross the seam", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await page.getByRole("button", { name: "hex 1:7,53", exact: true }).press("ArrowRight");

  // East to the last column. Each press is one column east and one corner north, and the cursor is
  // free to wander off what the faction knows on the way - hence `unexplored` rather than `hex`.
  for (let step = 0; step < 63; step += 1) {
    await page.locator("polygon:focus").press("ArrowRight");
  }
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "unexplored 1:71,-11");

  // One more, and without the fold this would read `unexplored 1:72,-12` - a hex the map does not hold.
  await page.locator("polygon:focus").press("ArrowRight");
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "unexplored 1:0,-12");

  // And back west across the seam the same way.
  await page.locator("polygon:focus").press("ArrowLeft");
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "unexplored 1:71,-11");
});

/**
 * ah-brgo.2: the ruler names the hexes the map actually holds, on both of its edges.
 *
 * Panned east past the seam the labels used to keep counting - 70, 71, 72, 73 - directly above a
 * copy of hex 0, so the picture and the number disagreed in the same glance.
 */
test("the ruler folds its labels at the seam", async ({ page }) => {
  await loadReport(page);
  const period = await mapPeriod(page);
  const before = await mapTx(page);

  for (let sweep = 0; sweep < 40 && (await mapTx(page)) < before + period; sweep += 1) {
    await panMap(page, 300);
  }
  expect(await mapTx(page)).toBeGreaterThan(before + period);

  // Both edges of the ruler, read separately: it is easy to fold two of the four text nodes.
  const edges = await page.getByTestId("map-ruler-x").evaluateAll((nodes) => {
    const texts = Array.from(nodes[0].querySelectorAll("text"));
    const byEdge = new Map<string, number[]>();
    for (const text of texts) {
      const edge = text.getAttribute("y") ?? "";
      byEdge.set(edge, [...(byEdge.get(edge) ?? []), Number(text.textContent)]);
    }
    return Array.from(byEdge.values());
  });

  expect(edges).toHaveLength(2);
  for (const labels of edges) {
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label).toBeGreaterThanOrEqual(0);
      expect(label).toBeLessThan(72);
    }
  }
  expect(edges[0]).toEqual(edges[1]);
});

test("the cursor may wander as far into the unexplored as it likes", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Coordinates an ally names can lie a long way outside anything the faction has seen, so the
  // cursor is not fenced in. The view follows it, and focus never falls through to the body.
  await page.getByRole("button", { name: "hex 1:7,53", exact: true }).press("ArrowUp");
  for (let step = 0; step < 40; step += 1) {
    await page.locator("polygon:focus").press("ArrowUp");
  }

  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "unexplored 1:7,-29");
  await expect(page.getByTestId("map-focus-ring")).toBeVisible();
});

test("the map is a single tab stop rather than one per hex", async ({ page }) => {
  await loadReport(page);

  // Every hex is focusable, but only one is in the tab order: tabbing through a few thousand
  // hexes to reach the panel beyond them would be worse than the shim this replaced.
  const inTabOrder = page.locator("polygon[role='button'][tabindex='0']");
  await expect(inTabOrder).toHaveCount(1);
  await expect(page.locator("polygon[role='button']").first()).toBeAttached();
});

/**
 * Finds a point on the map where a hex is genuinely the topmost element.
 *
 * The inspector panels float over the map, so a hex can be perfectly visible and still sit under
 * one. Probing for a clear point tests the pointer path itself rather than the panel layout.
 */
async function clearHexPoint(page: Page) {
  return page.evaluate(() => {
    const map = document.querySelector('[data-testid="map-canvas"]');
    const bounds = map!.getBoundingClientRect();
    for (let down = 0.3; down <= 0.7; down += 0.04) {
      for (let across = 0.2; across <= 0.8; across += 0.04) {
        const x = bounds.x + bounds.width * across;
        const y = bounds.y + bounds.height * down;
        const top = document.elementFromPoint(x, y);
        if (top?.tagName === "polygon" && top.getAttribute("role") === "button") {
          return { x, y, label: top.getAttribute("aria-label") ?? "" };
        }
      }
    }
    return null;
  });
}

/*
 * Clicking, specifically.
 *
 * Every other hex test here drives focus and Enter, which is the keyboard path. That left the
 * pointer path with no coverage at all, and it broke: capturing the pointer on the map root to
 * make dragging work retargets the click to the root, so no hex ever received one. The map panned
 * and zoomed and refused to select.
 */
test("clicking a hex selects it", async ({ page }) => {
  await loadReport(page);

  const point = await clearHexPoint(page);
  expect(point, "expected some hex to be clickable, not covered by a panel").not.toBeNull();

  await page.mouse.click(point!.x, point!.y);

  await expect(page.getByRole("button", { name: point!.label })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
});

test("clicking a hex also focuses it, so the arrow keys work straight away", async ({ page }) => {
  await loadReport(page);

  const point = await clearHexPoint(page);
  await page.mouse.click(point!.x, point!.y);

  // Without this a player has to tab in past the whole header before a single arrow key does
  // anything, which reads as the keyboard being dead.
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", point!.label);

  await page.locator("polygon:focus").press("ArrowUp");
  await expect(page.locator("polygon:focus")).not.toHaveAttribute("aria-label", point!.label);
});

test("a drag that ends over a hex pans without selecting it", async ({ page }) => {
  await loadReport(page);

  const point = await clearHexPoint(page);
  const before = await page
    .getByRole("button", { name: point!.label })
    .getAttribute("aria-pressed");

  await page.mouse.move(point!.x, point!.y);
  await page.mouse.down();
  await page.mouse.move(point!.x + 90, point!.y + 60, { steps: 8 });
  await page.mouse.up();

  // Panning and selecting share the same gesture up to the point where the pointer moves, so a
  // drag that happens to finish over a hex must not also pick it.
  await expect(page.getByRole("button", { name: point!.label })).toHaveAttribute(
    "aria-pressed",
    before ?? "false"
  );
});

/**
 * A pan is a hand on the map, not a selection gesture. The browser does not know that: a drag
 * whose pointer crosses a pane starts native text selection there, and by the end of the pan the
 * whole window read as selected and stayed that way until the next click.
 *
 * Only WebKit - the engine the desktop shell actually runs in - anchors a selection on the SVG
 * and exhibits the bug; this Chromium suite never selects, so the outcome assertion at the end is
 * vacuous here (it was verified red under a webkit-engine run before the fix). What keeps this
 * test honest in Chromium is the pair in the middle: selection is switched off for the document
 * exactly while the pointer is down, and switched back on the moment it is released.
 */
test("a drag that crosses a pane does not select its text", async ({ page }) => {
  await loadReport(page);

  const point = await clearHexPoint(page);
  const pane = await page.getByTestId("panel-region").boundingBox();
  expect(pane, "the region pane must be on screen to drag across").not.toBeNull();

  await page.mouse.move(point!.x, point!.y);
  await page.mouse.down();
  // Through the middle of the region pane's text, the way a real pan wanders over it.
  await page.mouse.move(pane!.x + pane!.width / 2, pane!.y + pane!.height / 2, { steps: 12 });
  expect(await page.evaluate(() => document.body.style.userSelect)).toBe("none");
  await page.mouse.up();
  expect(await page.evaluate(() => document.body.style.userSelect)).toBe("");

  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(selected).toBe("");
});

/**
 * The other direction of the same gesture: a selection that STARTS in a pane may sweep the whole
 * pane, but must stop at its edge - dragging on past it used to mark every pane and the map too,
 * because nothing told the browser the panes are islands.
 */
test("a selection dragged out of a pane stays inside it", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");

  await waitForStableBox(page, "region");
  const pane = await page.getByTestId("panel-region").boundingBox();
  const point = await clearHexPoint(page);

  // Anchor in the pane's text, then drag well past its edge onto open map.
  await page.mouse.move(pane!.x + 12, pane!.y + 40);
  await page.mouse.down();
  await page.mouse.move(point!.x, point!.y, { steps: 12 });
  await page.mouse.up();

  const verdict = await page.evaluate(() => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return { selected: false, contained: true };
    }
    const paneNode = document.querySelector('[data-testid="panel-region"]');
    return {
      selected: selection.toString().length > 0,
      contained:
        paneNode !== null &&
        paneNode.contains(selection.anchorNode) &&
        paneNode.contains(selection.focusNode)
    };
  });
  // Marking the whole pane is fine; marking anything beyond it is the bug.
  expect(verdict.selected).toBe(true);
  expect(verdict.contained).toBe(true);
});

/** The control for the test above: killing selection during a pan must not kill it in the panes. */
test("text in a pane can still be selected by dragging inside it", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");

  const pane = await page.getByTestId("panel-region").boundingBox();
  await page.mouse.move(pane!.x + 12, pane!.y + 40);
  await page.mouse.down();
  await page.mouse.move(pane!.x + pane!.width - 12, pane!.y + pane!.height - 12, { steps: 8 });
  await page.mouse.up();

  const selected = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(selected).not.toBe("");
});

test("the focus ring does not appear after a drag", async ({ page }) => {
  await loadReport(page);

  const point = await clearHexPoint(page);
  await page.mouse.move(point!.x, point!.y);
  await page.mouse.down();
  await page.mouse.move(point!.x + 90, point!.y + 60, { steps: 8 });
  await page.mouse.up();

  // Panning must not leave a focus ring on the hex the drag started from.
  await expect(page.getByTestId("map-focus-ring")).not.toBeAttached();
});

test("the selected hex is marked by the double ring", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Presence and placement only - not the pulse animation, which WebKit timing makes flaky to
  // assert directly.
  const ring = page.getByTestId("map-selection-ring");
  await expect(ring).toBeAttached();
  const hexButton = page.getByRole("button", { name: "hex 1:7,53", exact: true });
  await expect(hexButton).toHaveAttribute("transform", /.+/);
  const hexTransform = await hexButton.getAttribute("transform");
  await expect(ring).toHaveAttribute("transform", hexTransform ?? "");

  // The ring is theme-independent: it stays attached with the same placement in the light theme.
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("theme-light").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await expect(ring).toBeAttached();
  await expect(ring).toHaveAttribute("transform", hexTransform ?? "");

  // Back to dark, so later tests inherit the default look. The dialog is still open from above.
  await page.getByTestId("theme-dark").click();
});

test("the focused hex is visibly marked, so arrowing about is not invisible", async ({ page }) => {
  await loadReport(page);

  const point = await clearHexPoint(page);
  await page.mouse.click(point!.x, point!.y);

  // Styling the hex with focus-visible was not enough: that pseudo-class does not apply after a
  // mouse click, so every arrow key moved a focus ring that was never drawn and the keyboard
  // looked dead.
  const ring = page.getByTestId("map-focus-ring");
  await expect(ring).toBeAttached();
  const before = await ring.getAttribute("transform");

  await page.locator("polygon:focus").press("ArrowUp");
  await expect(ring).not.toHaveAttribute("transform", before ?? "");
});

test("the keyboard cursor crosses unexplored ground between known hexes", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Unexplored hexes are one patterned rectangle, so there is no element out there to focus. The
  // cursor still has to cross them: two islands of visited ground with unvisited hexes between
  // them are otherwise unreachable from one another, and half the map cannot be walked at all.
  const seen: string[] = [];
  for (let step = 0; step < 6; step += 1) {
    await page.locator("polygon:focus").press("ArrowRight");
    seen.push((await page.locator("polygon:focus").getAttribute("aria-label")) ?? "");
  }

  // It leaves the hexes the report describes and keeps going.
  expect(seen.some((label) => label.startsWith("unexplored "))).toBe(true);
  // And it is still somewhere: focus never falls off the map onto the body.
  expect(seen[seen.length - 1]).not.toBe("");
});

test("unexplored ground can be selected from the keyboard, and the way back still works", async ({
  page
}) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await expect(page.getByRole("button", { name: "hex 1:7,53", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  // North of Inholm twice is ground this turn says nothing about.
  await page.locator("polygon:focus").press("ArrowUp");
  await page.locator("polygon:focus").press("ArrowUp");
  const away = await page.locator("polygon:focus").getAttribute("aria-label");
  expect(away).toBe("unexplored 1:7,49");

  // Coordinates a friend gave you are the whole reason to stand here, so Enter selects it and the
  // panel says which hex it is.
  await page.locator("polygon:focus").press("Enter");
  await expect(page.getByTestId("panel-region")).toContainText("unexplored (7,49)");
  await expect(page.getByTestId("panel-region")).toContainText("Nothing is known");
  await expect(page.getByRole("button", { name: "hex 1:7,53", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false"
  );

  // Down twice returns to where it started, because each arrow undoes its opposite.
  await page.locator("polygon:focus").press("ArrowDown");
  await page.locator("polygon:focus").press("ArrowDown");
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "hex 1:7,53");
});

test("clicking empty ground names the hex that was clicked", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // Inholm sits under the region panel, and a panel takes its own clicks. Folding it leaves the
  // map beneath live, which is where the hex being aimed at is.
  await waitForStableBox(page, "region");
  await foldPanel(page, "region");

  // One hex further north than Inholm's northern neighbour, stepped out in pixels from the two of
  // them: unexplored ground is one patterned rectangle, so there is no element out there to click
  // by name.
  const centre = (regionId: string) =>
    page.locator(`polygon[data-region-id="${regionId}"]`).evaluate((hex) => {
      const box = hex.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
  const here = await centre("1:7,53");
  const north = await centre("1:7,51");
  await page.mouse.click(north.x + (north.x - here.x), north.y + (north.y - here.y));

  await unfoldPanel(page, "region");

  await expect(page.getByTestId("panel-region")).toContainText("unexplored (7,49)");
  await expect(page.getByRole("button", { name: "hex 1:7,53", exact: true })).toHaveAttribute(
    "aria-pressed",
    "false"
  );
});

test("a move can be planned into unexplored country, and says it is a guess", async ({ page }) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // (7,51) is a mountain the report names; (7,49) beyond it is unexplored, and a friend's
  // coordinates are exactly the case this exists for.
  await page.getByTestId("planner-arm").click();
  await page.getByRole("button", { name: "hex 1:7,51", exact: true }).focus();
  await page.locator("polygon:focus").press("ArrowUp");
  await page.locator("polygon:focus").press("Enter");

  await expect(page.getByTestId("planner-route")).toBeVisible();
  await expect(page.getByTestId("planner-order")).toHaveText("MOVE N N");
  await expect(page.getByTestId("planner-estimate")).toContainText("unexplored");
  await expect(page.getByTestId("planner-route")).toContainText("estimated");
});

test("the unexplored lattice keeps a constant hairline at every zoom", async ({ page }) => {
  await loadReport(page);

  const measure = () =>
    page.evaluate(() => {
      const path = document.querySelector("#fog-lattice path")!;
      const svg = document.querySelector('[data-testid="map-canvas"] svg')!;
      const scale = Number(getComputedStyle(svg).getPropertyValue("--map-scale"));
      // The pattern is drawn under the world transform, so a stroke of 1/scale user units is
      // exactly one pixel on screen. Anything that fails to resolve falls back to 1 user unit and
      // the lattice thickens as the map is zoomed in.
      return parseFloat(getComputedStyle(path).strokeWidth) * scale;
    });

  const atRest = await measure();
  for (let step = 0; step < 4; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  const zoomedIn = await measure();
  for (let step = 0; step < 8; step += 1) {
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  }
  const zoomedOut = await measure();

  expect(atRest).toBeCloseTo(1, 3);
  expect(zoomedIn).toBeCloseTo(1, 3);
  expect(zoomedOut).toBeCloseTo(1, 3);
});

/**
 * Ground a neighbour merely named, which the map must say two things about at once.
 *
 * The fade over it is deliberately light, so the terrain the report gives is legible; what says
 * nobody has surveyed it is the rim. That division of labour only works if the rim outlives the
 * far zoom band - the band that hides every label precisely because labels stop fitting - so this
 * checks it where it would fail: zoomed all the way out, with nothing else left on the hex.
 */
test("unsurveyed ground is rimmed as such, and stays rimmed at the furthest zoom", async ({
  page
}) => {
  await loadReport(page);

  const rims = page.getByTestId("map-canvas").locator('[data-rim="unsurveyed"]');
  // Turn 71 names hexes it never visited, by way of its neighbours' exits.
  await expect(rims.first()).toBeAttached();
  const atRest = await rims.count();

  for (let step = 0; step < 8; step += 1) {
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  }

  // Still *visible*, not merely present. The map draws every hex on the level whatever the zoom
  // and the bands are pure CSS, so a count would be constant by construction - and a theme rule
  // hiding the rim in the far band, which is exactly the failure this guards, would slip past it.
  await expect(rims.first()).toBeVisible();
  expect(await rims.count()).toBe(atRest);
});

/**
 * The mirror of the lattice test above, and the point of ah-ebv.
 *
 * The lattice is a hairline the map holds at one screen pixel however far it is zoomed. A road is
 * the opposite kind of mark: it belongs to its hex, its spoke reaches to that hex's edge, and its
 * width has to fall with the map or it ends up wider than the hex it is drawn in - which at the
 * furthest zoom is exactly where the zoom band leaves roads as the last thing on screen. So the
 * invariant is a width constant in *user* units, and a screen width that shrinks with the scale.
 * The route is drawn over the roads and measured the same way, so a path and the road under it
 * keep their relationship at every zoom.
 */
test("a road and the route over it keep their proportion to the hex at every zoom", async ({
  page
}) => {
  await loadReport(page);
  await enableMovementPlanner(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "MOVE N");
  await expect(page.getByTestId("route-line-solid")).toHaveCount(1);

  const measure = () =>
    page.evaluate(() => {
      const svg = document.querySelector('[data-testid="map-canvas"] svg')!;
      const road = document.querySelector(".road-casing")!;
      const route = document.querySelector('[data-testid="route-line-solid"]')!;
      // The width alone cannot tell the two behaviours apart: `non-scaling-stroke` is a paint
      // effect, so the computed stroke-width reads the same 4 user units either way while the
      // browser draws 4 screen pixels. What the mark is measured in is the vector-effect.
      return {
        scale: Number(getComputedStyle(svg).getPropertyValue("--map-scale")),
        road: parseFloat(getComputedStyle(road).strokeWidth),
        roadEffect: getComputedStyle(road).vectorEffect,
        route: parseFloat(getComputedStyle(route).strokeWidth),
        routeEffect: getComputedStyle(route).vectorEffect
      };
    });

  const atRest = await measure();
  for (let step = 0; step < 4; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  const zoomedIn = await measure();
  for (let step = 0; step < 8; step += 1) {
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
  }
  const zoomedOut = await measure();

  // The scales really did move, or the rest of this proves nothing.
  expect(zoomedIn.scale).toBeGreaterThan(atRest.scale);
  expect(zoomedOut.scale).toBeLessThan(atRest.scale);

  // Measured in the world, not on the screen - at every zoom, since a stroke could in principle be
  // opted out of the transform only in one band.
  for (const sample of [atRest, zoomedIn, zoomedOut]) {
    expect(sample.roadEffect).toBe("none");
    expect(sample.routeEffect).toBe("none");
  }

  // Constant in user units: the same fraction of a hex, whatever the map is doing.
  expect(zoomedIn.road).toBeCloseTo(atRest.road, 3);
  expect(zoomedOut.road).toBeCloseTo(atRest.road, 3);
  expect(zoomedIn.route).toBeCloseTo(atRest.route, 3);
  expect(zoomedOut.route).toBeCloseTo(atRest.route, 3);

  // Which is to say: narrower on screen the further out the map goes.
  expect(zoomedOut.road * zoomedOut.scale).toBeLessThan(atRest.road * atRest.scale);
  expect(zoomedOut.route * zoomedOut.scale).toBeLessThan(atRest.route * atRest.scale);

  // A road is a line inside its hex rather than a mark across it - and because both are now in the
  // same units, holding at one zoom is holding at all of them. The hex is 2 * HEX_RADIUS = 36 units
  // wide; the bug this pins was a road wider than that once the map had shrunk it.
  expect(zoomedOut.road).toBeLessThan(36 / 4);
});

/**
 * Issue #81: the units table and the unit panel show the coming month as the player types orders.
 *
 * A renamed unit's row carries the new name styled as predicted, with the report's name in the
 * cell's hover text; a GUARD the game refuses raises no badge; a MOVE dims the row and says where the unit is bound.
 * All of it follows the editor on the same debounce as validation, so typing is all it takes.
 */
test("orders change the units table to show the coming month", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // A unit's description, as its report line printed it, sits under the faction line - here a
  // foreign unit's, whose line wraps before it (ah-q418s). The player's unit has none, so none.
  await selectUnit(page, "2184");
  await expect(page.getByTestId("unit-description")).toHaveText("DECLARE 8 ALLY");
  await selectUnit(page, OWN_UNIT);
  await expect(page.getByTestId("unit-description")).toHaveCount(0);

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await expect(row).toContainText("Seven of Eight");

  await fillOrders(page, 'NAME UNIT "Nine of Eight"\nGUARD 1');

  await expect(row).toContainText("Nine of Eight");
  await expect(row.locator('td[data-column="name"]')).toContainText("was: Seven of Eight");
  // Seven of Eight cannot tax (no combat skill, weapon or damaging spell), so the game refuses
  // his GUARD 1 (`Game::DoGuard1Orders`; rules/economy_taxingpillaging: "Only units which are
  // able to tax may be on guard.") and the row raises no badge for it (ah-pf4xo).
  await expect(row).not.toContainText("on guard");

  // AVOID is a flag the table has no column for; the unit panel's flag list shows the coming
  // month instead - the report's "avoiding" gone, the rest still standing.
  await fillOrders(page, "AVOID 0");
  const flags = page.getByTestId("panel-unit").locator('[data-predicted="true"]');
  await expect(flags).toContainText("behind");
  await expect(flags).not.toContainText("avoiding");

  // DESCRIBE UNIT gives the unit a description it did not have: the coming month's text, styled
  // as predicted, with the report's - none - on hover. With no text it clears nothing it had.
  await fillOrders(page, 'DESCRIBE UNIT "Banner bearer"');
  const description = page.getByTestId("unit-description");
  await expect(description).toHaveText("Banner bearer");
  await expect(description).toHaveAttribute("data-predicted", "true");
  await expect(description).toHaveAttribute("title", "was: —");
  await fillOrders(page, "DESCRIBE UNIT");
  await expect(description).toHaveCount(0);

  // A move dims the row into a departure that names where the unit ends the month, and the
  // destination hex's table gains the arriving row.
  await fillOrders(page, "MOVE N");
  await expect(row).toHaveAttribute("data-preview-status", "departing");
  await expect(row).toContainText("→ 1:7,51");
  await selectHex(page, "1:7,51");
  await expect(page.getByTestId(`unit-row-${OWN_UNIT}`)).toHaveAttribute(
    "data-preview-status",
    "arriving"
  );

  // Blanking the orders puts the report back on screen.
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "");
  await expect(row).toContainText("Seven of Eight");
  await expect(row).not.toHaveAttribute("data-preview-status", /.+/);
});

test("movement capacity updates in the unit list and detail", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  const panel = page.getByTestId("panel-unit");
  await expect(row).toContainText("Walking");
  await expect(panel).toContainText("Walking");
  const moveHeader = page.locator("th").filter({ has: page.getByTestId("column-reorder-movement") });
  await expect(moveHeader).toBeVisible();

  await fillOrders(page, "WITHDRAW 1 HORS");
  await expect(row).toContainText("Riding");
  await expect(panel).toContainText("Riding");
  await expect(row.locator('td[data-column="movement"]')).toContainText("up from Walking");

  await fillOrders(page, "");
  await expect(row).toContainText("Walking");
  await expect(panel).toContainText("Walking");
  await expect(row).not.toHaveAttribute("data-preview-status", /.+/);

  await page.setViewportSize({ width: 700, height: 800 });
  const table = page.getByRole("grid");
  const before = await row.boundingBox();
  const tableBox = await table.boundingBox();
  const moveBox = await moveHeader.boundingBox();
  expect(before?.height).toBe(ROW_HEIGHT);
  expect((moveBox?.x ?? 0) + (moveBox?.width ?? 0)).toBeLessThanOrEqual(
    (tableBox?.x ?? 0) + (tableBox?.width ?? 0) + 1
  );
  expect(moveBox?.x ?? 0).toBeGreaterThanOrEqual((tableBox?.x ?? 0) - 1);
});

/**
 * ah-agbm: a pending BUY marks the ITEMS cell as a projection, and resting on the cell opens its
 * popup. Hex 1:7,53 carries a "For Sale: ... perfume [PERF] ..." line, so a stated BUY settles
 * without contention from any other own unit.
 *
 * **Only that the cell and its popup reach the screen** (`ah-sybfj`). What the order settles to is
 * the core's (`crates/core/tests`), and what the popup says is `unitCellPopup.test.ts`'s and
 * `UnitTableDock.test.tsx`'s; asserting either here made every reword or settlement change rewrite
 * a browser walk. The tag is data, not wording, so it is the one thing read off the screen.
 */
test("a bought item marks the ITEMS cell as a projection", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  // The CLAIM pays for it: 18642 holds no silver of its own and is the only own unit in this hex,
  // so since `ah-szye` an unfunded BUY buys none - `rules/buy` buys as many as the unit can afford.
  await fillOrders(page, "CLAIM 500\nBUY 1 PERF");

  const itemsCell = row.locator('td[data-column="items"]');
  await expect(itemsCell).toHaveAttribute("data-predicted", "true");
  await expect(itemsCell).toContainText("PERF");

  await itemsCell.hover();
  const popup = page.getByTestId("unit-cell-popup");
  await expect(popup).toBeVisible();
  await expect(popup).toHaveAttribute("data-column", "items");
  await expect(popup).toContainText("PERF");
});

/**
 * ah-tguk: `All my units` showed the report's figures while `This hex` showed the coming month.
 * The same order, the same unit, the same column - read from the source that spans hexes, which is
 * the one you plan across hexes from. Only that the projection is drawn, as above (`ah-sybfj`).
 */
test("All my units shows the coming month too", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  // The CLAIM funds the purchase - see the ITEMS-projection test above (`ah-szye`).
  await fillOrders(page, "CLAIM 500\nBUY 1 PERF");

  await page.getByTestId("unit-source-own").click();

  const itemsCell = page.getByTestId(`unit-row-${OWN_UNIT}`).locator('td[data-column="items"]');
  await expect(itemsCell).toHaveAttribute("data-predicted", "true");
  await expect(itemsCell).toContainText("PERF");
});

/**
 * ah-cp8: a narrow window used to clip the right-hand end of the header (Export, the settings
 * gear) instead of adapting. The header now wraps into two groups, with the actions group
 * dropping to its own right-aligned row when the game-state group has already taken the width.
 */
test("a narrow window wraps the header instead of clipping it", { tag: BOTH_SHELLS_TAG }, async ({ page }) => {
  await loadReport(page);
  await page.setViewportSize({ width: 520, height: 720 });

  const exportMenu = page.getByTestId("export-menu");
  const settings = page.getByTestId("settings-indicator");
  await expect(exportMenu).toBeVisible();
  await expect(settings).toBeVisible();

  const exportBox = (await exportMenu.boundingBox())!;
  const settingsBox = (await settings.boundingBox())!;
  const view = page.viewportSize()!;
  expect(exportBox.x + exportBox.width).toBeLessThanOrEqual(view.width);
  expect(settingsBox.x + settingsBox.width).toBeLessThanOrEqual(view.width);

  // Taller than one row proves the actions group wrapped rather than merely shrinking in place.
  const headerBox = (await page.getByTestId("app-header").boundingBox())!;
  expect(headerBox.height).toBeGreaterThan(40);
});

/**
 * ah-cp8: the faction view's body was capped at 40vh regardless of how much room the window had,
 * so a faction with many declared attitudes always scrolled even with space to spare below it.
 * The clamp is `POPOVER_BODY_MAX_H` - `calc(100vh - 6rem)` - so the room follows the window.
 *
 * ah-zh5i.1: this used to ask its question at the fixed 1280x720 window, where this fixture's 32
 * declared factions need 671px of a 624px body and the answer is "no" - on a machine whose
 * `-apple-system` font wraps them that way. CI's Linux face wraps them shorter, the same
 * assertion answered "yes", and the spec failed locally and passed in CI for nine beads running.
 *
 * The window is now sized from what the browser actually laid out, so the question is the same one
 * in any font: given room for the whole list, does the body stop scrolling? The slack is
 * unconditional - the clamp reserves a constant 6rem and the window is given the content plus
 * 200px - so no font can make this test disagree with itself.
 */
test("the faction view uses the window before it scrolls", async ({ page }) => {
  await loadReport(page);
  await page.getByTestId("faction-chip").click();

  const panel = page.getByTestId("faction-panel");
  await expect(panel).toBeVisible();
  const body = panel.getByTestId("faction-panel-body");

  // The prefix addresses the attitude rows and nothing else. `faction-attitude-name-` used to sit
  // under it too, so `.last()` resolved to a faction name nested in the last row instead - which
  // is how this spec spent its life asserting something other than what it says (ah-zh5i.1).
  const rows = panel.locator('[data-testid^="faction-attitude-"]');
  await expect(rows.last()).toHaveAttribute("data-testid", "faction-attitude-Ally");

  // Whatever the window, the popover stays inside it: that is what the clamp is for. At the
  // pinned 1280x720 this is the assertion that catches the clamp being removed altogether.
  const pinnedWindow = page.viewportSize()!;
  const atPinned = (await panel.boundingBox())!;
  expect(atPinned.y + atPinned.height).toBeLessThanOrEqual(pinnedWindow.height);

  // What the list needs, as this browser laid it out. `scrollHeight` is the full content height
  // whether or not the clamp is currently cutting it off.
  const contentHeight = await body.evaluate((el) => el.scrollHeight);

  // Room for that content plus the 6rem the clamp reserves, and 100px over. A cap that grows with
  // the window clears this at any font; the 40vh cap this test exists to keep out never does,
  // because it grows slower than the content it has to hold.
  await page.setViewportSize({ width: 1280, height: contentHeight + 200 });
  await expect(panel).toBeVisible();

  await expect
    .poll(async () => body.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(0);
  await expect(rows.last()).toBeInViewport();

  const grownWindow = page.viewportSize()!;
  const atGrown = (await panel.boundingBox())!;
  expect(atGrown.y + atGrown.height).toBeLessThanOrEqual(grownWindow.height);
});

/**
 * ah-o1t.2: manual hex notes, written from the region panel's Notes section. A note survives a
 * reload and can be removed through the in-row confirmation.
 */
test("a note written on a hex is still there after a reload", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await page.getByTestId("region-note-add").click();
  await page.getByTestId("region-note-editor").locator("textarea").fill("Build a castle here");
  await page.keyboard.press("ControlOrMeta+Enter");

  const note = page.getByTestId("region-note").filter({ hasText: "Build a castle here" });
  await expect(note).toContainText(`turn ${STANDARD_TURN}`);
  // The row above appears optimistically, before the store's `add()` has awaited the actual
  // storage write; the editor closing is what proves that write landed. Reloading before this
  // is a real race - the note is durable in memory a tick before it is durable on disk.
  await expect(page.getByTestId("region-note-editor")).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId("import-status")).toContainText(`restored turn ${STANDARD_TURN}`);
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("region-note").filter({ hasText: "Build a castle here" })).toBeVisible();

  await note.getByTestId("region-note-remove").click();
  await expect(note).toContainText("Remove this note?");
  await note.getByTestId("region-note-remove").click();
  await expect(page.getByText("No notes on this hex.")).toBeVisible();
});

/** ah-o1t.2: the palette's "Add note to this hex" opens the editor, focused, for the selected hex. */
test("the palette can open the note editor for the selected hex", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("palette-input").fill("Add note");
  await expect(page.getByTestId("palette-item").first()).toContainText("Add note to this hex");
  await page.keyboard.press("Enter");

  const editor = page.getByTestId("region-note-editor").locator("textarea");
  await expect(editor).toBeFocused();
});

/**
 * ah-o1t.3: the map-owned pin for a map-visible note, and its tag stack - opening, closing, and
 * the Badges menu's `Notes` entry that hides the whole layer.
 */
test("a note pinned on the map opens its tags and selects the hex", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  // The pin is hidden at the far band, and a freshly imported report frames every explored hex -
  // usually far. Right-click recentres on the selected hex (the map's own gesture), then zoom in
  // about the viewport centre keeps it in view while the band changes.
  await page.getByRole("button", { name: "hex 1:7,53", exact: true }).click({ button: "right" });
  const map = page.locator("[data-testid='map-canvas'] svg");
  for (let step = 0; step < 12; step += 1) {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  }
  await expect(map).not.toHaveClass(/map-far/);

  await page.getByTestId("region-note-add").click();
  await page.getByTestId("region-note-editor").locator("textarea").fill("Allies mass here");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByTestId("region-note-editor")).toHaveCount(0);

  // Select another hex first, so the pin's own click is what selects 1:7,53 back.
  await selectHex(page, "1:8,54");

  const pin = page.getByTestId("map-note-pin");
  await expect(pin).toHaveAttribute("aria-label", "notes on hex 1:7,53");

  await pin.click();
  const tags = page.getByTestId("map-note-tags");
  await expect(tags).toBeVisible();
  await expect(tags).toContainText("Allies mass here");
  await expect(tags).toContainText(`turn ${STANDARD_TURN}`);
  await expect(
    page.getByRole("button", { name: "hex 1:7,53", exact: true })
  ).toHaveAttribute("aria-pressed", "true");
  // The pin also moves keyboard focus to the hex it selected, like a hex's own click handler
  // does - otherwise the arrow keys would carry on from wherever focus was before the pin click.
  await expect(page.locator("polygon:focus")).toHaveAttribute("aria-label", "hex 1:7,53");

  await page.keyboard.press("Escape");
  await expect(tags).toHaveCount(0);

  await pin.click();
  await expect(page.getByTestId("map-note-tags")).toBeVisible();

  // A press on empty page background - nothing to do with the pin or the tags - closes it too.
  await page.mouse.click(10, 10);
  await expect(page.getByTestId("map-note-tags")).toHaveCount(0);

  await page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true }).click();
  const badges = page.getByTestId("badge-menu");
  const notesCheckbox = badges.getByRole("checkbox", { name: "Notes", exact: true });
  await expect(notesCheckbox).toBeChecked();
  // Toggled by keyboard rather than a pointer click: this fixture's own always-on finding
  // (ah-1uj) grows the header by a chip's width, which pushes this popover's anchor - and with it
  // a list long enough to reach the units pane splitter below - just far enough that a real
  // pointer click here can land on the splitter instead. The checkbox itself is unaffected; only
  // where a mouse can safely land on it is.
  await notesCheckbox.focus();
  await page.keyboard.press("Space");
  await expect(notesCheckbox).not.toBeChecked();
  await expect(page.getByTestId("map-note-pin")).toHaveCount(0);

  // The menu stays open across a toggle - unchecking it does not dismiss the popover.
  await page.keyboard.press("Space");
  await expect(notesCheckbox).toBeChecked();
  await expect(page.getByTestId("map-note-pin")).toBeVisible();
});

/**
 * ah-46p.1: the panes' type used to be set in absolute `px`, which ignores the reader's own
 * font-size preference outright. The three `--text-pane*` tokens are `rem`, so raising the root
 * font size (what a reader's preference actually changes) must reach the panes - and the region
 * panel must still fit inside its rail once it does.
 */
test("the panes grow when the reader's text size does", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const header = page.getByTestId("app-header");
  const defaultSize = await header.evaluate(
    (element) => Number.parseFloat(getComputedStyle(element).fontSize)
  );

  await page.addStyleTag({ content: "html { font-size: 20px }" });

  const grownSize = await header.evaluate(
    (element) => Number.parseFloat(getComputedStyle(element).fontSize)
  );
  expect(grownSize).toBeGreaterThan(defaultSize);

  const rail = page.locator('[data-map-overlay="left"]');
  const railBox = (await rail.boundingBox())!;
  const view = page.viewportSize()!;
  expect(railBox.x).toBeGreaterThanOrEqual(0);
  expect(railBox.x + railBox.width).toBeLessThanOrEqual(view.width);
  expect(railBox.y + railBox.height).toBeLessThanOrEqual(view.height);
});

test("the web build offers no Send button, because it could never read the reply", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== "web",
    "the desktop bundle passes an uploader, so it has the control this pins the absence of"
  );

  await loadReport(page);

  // The game server sends no CORS headers, so the web shell passes no uploader and the control is
  // absent rather than disabled - the decision recorded on ah-etb0.2.
  await expect(page.getByTestId("send-orders")).toHaveCount(0);
});

test("a skill named in the unit panel opens its game data entry", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // The whole point of ah-5jkt.2: the names the panes already show are the way into the
  // dictionary, so nobody has to know the tag or find the palette first.
  const skill = page
    .getByTestId("panel-unit")
    .locator("[data-game-data-entry^='skill:']")
    .first();
  const name = (await skill.textContent())?.trim() ?? "";
  expect(name).not.toBe("");
  await skill.click();

  await expect(page.getByTestId("game-data-dialog")).toBeVisible();
  await expect(page.getByTestId("game-data-tab-skill")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("game-data-detail")).toContainText(name);
});

/**
 * ah-bu2c: a faction's name is a way into everything the turn knows about that faction.
 *
 * The hex is `1:10,50`, which holds several units of Elder Tree Forests (32), a faction the
 * attitudes block declares Ally toward and whose units are spread across three hexes - so the
 * dossier has an attitude, several hexes and a long unit list to show.
 */
const DOSSIER_HEX = "1:10,50";
const DOSSIER_FACTION = "32";

test("a faction name in the units table opens its dossier", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, DOSSIER_HEX);

  // Which row is selected before the name is clicked, so the click can be shown to have opened a
  // dossier and nothing else: the row is itself a click target that selects the unit, and a button
  // inside it would otherwise do both at once (Copilot, #478).
  const selectedBefore = await page
    .locator("tr[data-selected='true']")
    .first()
    .getAttribute("data-testid");

  await page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first().click();

  await expect(page.locator("tr[data-selected='true']").first()).toHaveAttribute(
    "data-testid",
    selectedBefore ?? ""
  );

  const dossier = page.getByTestId("faction-dossier");
  await expect(dossier).toBeVisible();
  await expect(dossier).toContainText("Elder Tree Forests");
  await expect(dossier).toContainText("Ally");
  // Their units stand in three hexes, each counted - so "seen in" is a real list, not one row.
  await expect(dossier).toContainText("swamp (10,50)");
  await expect(dossier).toContainText("8 units");
  await expect(dossier).toContainText(
    "Where their units are this turn. Earlier turns are not remembered."
  );
  // Their units are reached through the dock's own list now, not listed here (`ah-1mpx.5`).
  await expect(dossier).toContainText("Show their 79 units in the list");
  // The map is still there to draw a highlight on, which is the whole reason this is a popover
  // rather than a dialog: a modal would dim the very hex the ring goes on.
  await expect(page.getByTestId("panel-region")).toContainText("(10,50)");
});

test("a faction name in the attitudes list opens its dossier", async ({ page }) => {
  await loadReport(page);

  await page.getByTestId("faction-chip").click();
  await page.getByTestId("open-faction-dossier-2").click();

  const dossier = page.getByTestId("faction-dossier");
  await expect(dossier).toBeVisible();
  await expect(dossier).toContainText("Creatures");
  await expect(dossier).toContainText("Hostile");

  // The attitudes list cannot hold a nested popover - its body scrolls - so the dossier takes its
  // place, and there has to be a way back to where the reader came from.
  await expect(page.getByTestId("faction-panel")).toHaveCount(0);
  await page.getByTestId("dossier-back").click();
  await expect(page.getByTestId("faction-panel")).toBeVisible();
});

test("tabbing to a hex row rings it on the map", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, DOSSIER_HEX);
  await page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first().click();

  const row = page.getByTestId(`dossier-hex-${DOSSIER_HEX}`);
  await expect(row).toBeVisible();
  // The panel opens beside the name clicked, so it lands under the pointer and whichever row is
  // beneath it is genuinely hovered. Move away first, or "no ring yet" is not the state we are in.
  await page.mouse.move(4, 4);
  await expect(page.getByTestId("map-highlight-ring")).toHaveCount(0);

  // Focus, not hover: a hover-only implementation shows a keyboard reader nothing at all, and
  // every other test here would still pass.
  await row.focus();
  await expect(page.getByTestId("map-highlight-ring")).toHaveCount(1);

  await row.blur();
  await expect(page.getByTestId("map-highlight-ring")).toHaveCount(0);
});

test("a focused dossier row moves the map and leaves it there", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, DOSSIER_HEX);
  await page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first().click();

  const row = page.getByTestId(`dossier-hex-${DOSSIER_HEX}`);
  await expect(row).toBeVisible();
  // The panel opens beside the name clicked, over the map - so the ringed hex is underneath it,
  // which is the case that was reported (ah-mwqa): the highlight existed and could not be seen.
  await page.mouse.move(4, 4);
  const before = await mapTransform(page);

  await row.focus();
  await expect.poll(() => mapTransform(page)).not.toBe(before);
  const moved = await mapTransform(page);

  // Focus is navigation, not a peek: tabbing away must NOT put the map back. This is the decision
  // most likely to be "fixed" into a regression later - see the bead's user-facing decisions.
  await row.blur();
  await expect(page.getByTestId("map-highlight-ring")).toHaveCount(0);
  expect(await mapTransform(page)).toBe(moved);
});

test("a hovered dossier row peeks at its hex and the map comes back", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, DOSSIER_HEX);
  await page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first().click();

  const row = page.getByTestId(`dossier-hex-${DOSSIER_HEX}`);
  await expect(row).toBeVisible();
  await page.mouse.move(4, 4);
  const before = await mapTransform(page);

  await row.hover();
  await expect.poll(() => mapTransform(page)).not.toBe(before);

  // Leaving the row puts the view back exactly, and at once - a delayed restore reads as the map
  // drifting by itself.
  await page.mouse.move(4, 4);
  await expect.poll(() => mapTransform(page)).toBe(before);
});

test("reopening after dismissal draws no ring", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, DOSSIER_HEX);
  await page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first().click();

  await page.mouse.move(4, 4);
  await page.getByTestId(`dossier-hex-${DOSSIER_HEX}`).focus();
  await expect(page.getByTestId("map-highlight-ring")).toHaveCount(1);

  // Escape rather than the close button: clicking ✕ blurs the row, which clears the hover on the
  // way out and cannot reproduce the scar at all. Escape closes the panel with the row still
  // focused, so the row never fires blur or pointerleave and the last hover survives the
  // unmount - which is exactly how reopening drew a ring with the pointer nowhere near it
  // (Copilot, #398). Verified by mutation: deleting the forgetting effect fails this.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("faction-dossier")).toHaveCount(0);

  // Reopened from the keyboard, with the pointer parked far away: a mouse click would put the
  // pointer over the reopened panel, hover whichever row landed under it, and draw a ring for a
  // reason that has nothing to do with the scar - and moving the pointer off afterwards would
  // clear the stale hover too, hiding the very thing this test exists for. Verified by mutation:
  // deleting AppShell's forgetting effect fails this.
  const trigger = page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first();
  await trigger.focus();
  await trigger.press("Enter");
  await expect(page.getByTestId("faction-dossier")).toBeVisible();
  await expect(page.getByTestId("map-highlight-ring")).toHaveCount(0);
});

test("clicking a hex row selects that hex", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, DOSSIER_HEX);
  await page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first().click();

  await page.getByTestId(`dossier-hex-${DOSSIER_HEX}`).click();
  await expect(page.getByTestId("faction-dossier")).toHaveCount(0);
  await expect(page.getByTestId("panel-region")).toContainText("(10,50)");
});

/**
 * The dossier stopped listing the faction's units in `ah-1mpx.5`: the units dock's `Other factions`
 * source does it better, with the table's sorting, filtering, columns and drag. What is left here
 * is the line into that list; where it lands is `foreignUnits.spec.ts`.
 */
test("the dossier sends the reader to their units rather than listing them", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, DOSSIER_HEX);
  await page.getByTestId(`open-faction-dossier-${DOSSIER_FACTION}`).first().click();

  await expect(page.getByTestId("faction-dossier")).not.toContainText("Known units");
  await expect(page.getByTestId("dossier-unit-1962")).toHaveCount(0);
  await expect(page.getByTestId("dossier-show-units")).toBeVisible();
});

/**
 * The Silver column (`ah-1wcw.1`), on the real turn.
 *
 * What is walkable here is the column existing, carrying real figures for our own units and none
 * for anyone else's, and sorting on them. Every one of faction 95's units is `sharing`, so
 * `not-enough-silver` is anchored to the hex and names no unit; but the hex's pool holds nothing,
 * so 18642's STUDY is refused, and a refused order marks the cell with a ⚠ all the same
 * (`ah-rjz2`). The figure is read past that mark ([`silverFigures`]), and the test waits for the
 * mark before reading anything: until the checks land the cell shows a plain figure, and a read
 * that raced them is what made this test pass or fail by timing (`ah-qffa`).
 */
test("the silver column forecasts our own units and sorts on the figure", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@study obse");

  const header = page.getByTestId("panel-units").locator("thead th").last();
  await expect(header).toContainText("Silver");

  // Our own unit reads a figure; a foreign one, whose orders we cannot see, reads nothing. The
  // table windows its rows, so the foreign one is filtered into view rather than scrolled to.
  const cellOf = (unitId: string) =>
    page.getByTestId(`unit-row-${unitId}`).locator("td").last();
  const refusedMark = page.getByTestId(`unit-silver-${OWN_UNIT}`);
  await expect(refusedMark).toBeVisible();
  await expect.poll(async () => (await cellOf(OWN_UNIT).evaluateAll(silverFigures))[0]).toMatch(
    /^-?\d+$/
  );

  const filter = page.getByTestId("panel-units").getByLabel("Filter units");
  await filter.fill(FOREIGN_UNIT);
  await expect.poll(() => visibleText(cellOf(FOREIGN_UNIT))).toBe("");
  await filter.fill("");

  // A unit this month's own FORM orders create gets a figure too (`ah-jw85`): it is not in the
  // report at all, so a blank cell here would be the defect the bead exists to fix, not a foreign
  // unit's ordinary blank. It recruits because `rules/form` dissolves a formed unit that gains
  // nobody, and a dissolved unit has no row to carry a figure (`ah-dhga`). A recruit rather than a
  // gift of men: 18642 has studied a Foundation, and `rules/magic` forbids a mage to GIVE men
  // (`ah-t8ei`). Inholm's market sells 482 hill dwarves, so the line is served.
  // The CLAIM is what pays for the recruit, and it pays through the hex's shared purse: the formed
  // unit holds nothing of its own, and 18642 carries `sharing`, so `rules/share` funds the BUY
  // (`ah-szye`). Drop either the CLAIM or that flag and the formed unit recruits nobody, dissolves,
  // and this test fails at `formedRow` looking exactly like an `ah-dhga` regression instead.
  await fillOrders(page, "@study obse\nCLAIM 200\nFORM 1\nBUY 1 HDWA\nEND\n");
  const formedRow = page.getByTestId("unit-row-new-1");
  await expect(formedRow).toBeVisible();
  await expect.poll(() => visibleText(formedRow.locator("td").last())).toMatch(/^-?\d+$/);
  await fillOrders(page, "@study obse");
  await expect(formedRow).toHaveCount(0);
  await expect(refusedMark).toBeVisible();

  // Sorting ascending puts the lowest forecast first, and every figure on screen is in order.
  await header.getByRole("button", { name: "Silver", exact: true }).click();
  const figures = (
    await page.locator("[data-testid^='unit-row-'] td:last-child").evaluateAll(silverFigures)
  )
    .filter((text) => /^-?\d+$/.test(text))
    .map(Number);
  expect(figures.length).toBeGreaterThan(0);
  expect([...figures].sort((left, right) => left - right)).toEqual(figures);
});

/**
 * `ah-ottr`, found verifying `ah-yvgi`: 18642 claims 2000 and orders 50 gems, of which its silver
 * buys 9 (`rules/buy`: "it will attempt to buy as many as it can"). Its month ends in credit, so
 * the figure is not red; the shortfall is written beside it and opens the hover in red. A narrow
 * column shortens the shortfall, never the figure - the one thing here only a browser can show.
 */
test("a unit that cannot pay for its purchase shows the shortfall beside its figure", async ({
  page
}) => {
  // Wide enough for the Silver column's default share to hold `33  8650 short` in full.
  await page.setViewportSize({ width: 2400, height: 900 });
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@claim 50\n@study obse\nCLAIM 2000\nBUY 50 GEM\n");

  const cell = page.getByTestId(`unit-row-${OWN_UNIT}`).locator('td[data-column="silver"]');
  const shortfall = page.getByTestId(`silver-shortfall-${OWN_UNIT}`);
  await expect(shortfall).toBeVisible();
  // What is on screen, not what is in the DOM: clipping never changes `textContent`. The shortfall
  // must sit wholly inside the cell, and the figure is "whole" while its box is not truncating it.
  const layout = () =>
    cell.evaluate(async (node) => {
      // Two frames: the cell's resize is observed, re-measured and redrawn before this reads it.
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const box = node.getBoundingClientRect();
      const figure = node.querySelector<HTMLElement>("[data-silver-figure]")!;
      const short = node.querySelector<HTMLElement>("[data-testid^='silver-shortfall-']")!;
      const mark = short.getBoundingClientRect();
      return {
        figureWhole: figure.scrollWidth <= figure.clientWidth,
        figureText: (figure.textContent ?? "").trim(),
        shortInside: mark.width > 0 && mark.left >= box.left - 0.5 && mark.right <= box.right + 0.5,
        form: short.dataset.form
      };
    });

  await expect.poll(async () => (await layout()).form).toBe("long");
  const wide = await layout();
  expect(wide.figureText).toMatch(/^\d+$/);
  expect(wide.figureWhole).toBe(true);
  expect(wide.shortInside).toBe(true);
  await expect(shortfall.locator("[aria-hidden]")).toHaveText(/^\d+ short$/);
  await expect(cell).not.toHaveClass(/text-danger/);

  await cell.hover();
  const alert = page.getByTestId("unit-cell-popup-alert");
  await expect(alert).toHaveText(/^\d+ short: it buys 9 of the 50 gems ordered\.$/);
  await expect(page.getByTestId("unit-cell-popup")).not.toContainText("A red figure in the cell");
  await page.mouse.move(0, 0);

  // Narrowing the window a little at a time: the shortfall gives way to the arrow and the number
  // first, with the figure still whole, and only then to the arrow alone - which stays in view.
  // Stepped rather than set, because what width each form needs depends on this machine's fonts.
  // Read until two reads agree, so a step is judged only once its re-measuring has finished.
  const settled = async () => {
    let last = await layout();
    await expect
      .poll(async () => {
        const now = await layout();
        const same = now.form === last.form && now.shortInside === last.shortInside;
        last = now;
        return same;
      })
      .toBe(true);
    return last;
  };
  // One step narrower until the form is no longer `from`.
  const narrowPast = async (from: string) => {
    let now = await settled();
    for (let width = page.viewportSize()!.width; width >= 400 && now.form === from; width -= 40) {
      await page.setViewportSize({ width, height: 900 });
      now = await settled();
    }
    return now;
  };
  const narrow = await narrowPast("long");
  expect(narrow.form).toBe("short");
  expect(narrow.figureWhole).toBe(true);
  expect(narrow.shortInside).toBe(true);
  await expect(shortfall.locator("[aria-hidden]")).toHaveText(/^\u25be\d+$/);

  const narrowest = await narrowPast("short");
  expect(narrowest.form).toBe("cut");
  expect(narrowest.shortInside).toBe(true);
  await expect(shortfall.locator("[aria-hidden]")).toHaveText("\u25be\u2026");
});

/**
 * `ah-sa9p`: narrows the Silver column of our own unit, with `orders`, from where it opens to its
 * 36 px floor (`COLUMN_MIN_PX`), one splitter step at a time. Each step reports how much of the
 * figure and of the shortfall is on screen (each part's box clipped to the cell's content box),
 * whether the figure is truncated, the shortfall's form, and how much of a ⚠ is drawn - and
 * (`ah-j92v`) whether the figure's `…` is drawn, how much of it, and whether its digits are painted.
 * With `shortfall: false` it walks a row with no shortfall. It returns the steps seen, and the
 * splitter and the settling read so a test can walk back again.
 */
async function narrowSilverToItsFloor(
  page: Page,
  orders: string,
  { shortfall = true, warned = false } = {}
) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, orders);

  const cell = page.getByTestId(`unit-row-${OWN_UNIT}`).locator('td[data-column="silver"]');
  await expect(page.getByTestId(`silver-shortfall-${OWN_UNIT}`)).toHaveCount(shortfall ? 1 : 0);
  // The ⚠ arrives with the checks, after the figure: measuring before it would walk another row.
  if (warned) {
    await expect(page.getByTestId(`unit-silver-${OWN_UNIT}`)).toBeVisible();
  }
  await expect(cell.locator("[data-silver-figure]")).toBeVisible();
  const layout = () =>
    cell.evaluate(async (node) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const left = box.left + parseFloat(style.paddingLeft);
      const right = box.right - parseFloat(style.paddingRight);
      const shown = (element: Element | null) => {
        if (element === null) {
          return 0;
        }
        const part = element.getBoundingClientRect();
        return Math.max(0, Math.min(part.right, right) - Math.max(part.left, left));
      };
      const figure = node.querySelector<HTMLElement>("[data-silver-figure]")!;
      const short = node.querySelector<HTMLElement>("[data-testid^='silver-shortfall-']");
      const digits = figure.querySelector<HTMLElement>("[data-figure-digits]");
      const ellipsis = figure.parentElement!.querySelector("[data-figure-ellipsis]");
      const mark = [...node.querySelectorAll("button [aria-hidden]")].find((glyph) =>
        glyph.textContent?.includes("\u26a0")
      );
      return {
        cell: Math.round(box.width),
        figureShown: shown(figure),
        figureCut: figure.scrollWidth > figure.clientWidth,
        shortShown: shown(short),
        markShown: shown(mark ?? null),
        form: short?.dataset.form,
        // `ah-j92v`: whether the figure's `…` is drawn, and whether its digits are painted.
        ellipsis: ellipsis !== null,
        // ...and that a drawn `…` is whole, not clipped to a dot by its box.
        // Inside the cell's border box: a `…` may use the padding, but never be clipped.
        ellipsisShown:
          ellipsis === null
            ? 0
            : Math.min(ellipsis.getBoundingClientRect().right, box.right) -
              Math.max(ellipsis.getBoundingClientRect().left, box.left),
        ellipsisWidth: ellipsis?.getBoundingClientRect().width ?? 0,
        digitsPainted: digits !== null && getComputedStyle(digits).opacity !== "0",
      };
    });
  const settled = async () => {
    let last = await layout();
    await expect
      .poll(async () => {
        const now = await layout();
        const same = JSON.stringify(now) === JSON.stringify(last);
        last = now;
        return same;
      })
      .toBe(true);
    return last;
  };

  // The splitter between Long Order and Silver: each ArrowRight gives Silver's width to Long Order.
  const splitter = page.getByTestId("column-splitter-longOrder-silver");
  let now = await settled();
  const seen: (typeof now)[] = [now];
  for (let step = 0; step < 40; step++) {
    await splitter.focus();
    await page.keyboard.press("ArrowRight");
    const next = await settled();
    if (next.cell === now.cell) {
      break;
    }
    now = next;
    seen.push(now);
  }
  // It really reached the floor.
  expect(now.cell).toBeLessThanOrEqual(40);
  // At least one glyph of each, whatever the width: the figure's `…` and the red `▾` (each ~7 px).
  for (const step of seen) {
    expect(step.figureShown, JSON.stringify(step)).toBeGreaterThanOrEqual(6);
    if (shortfall) {
      expect(step.shortShown, JSON.stringify(step)).toBeGreaterThanOrEqual(6);
    }
    // `ah-j92v`: whole or not at all - a figure that does not fit draws `…` instead of its digits,
    // never some of them.
    expect(step.ellipsis, JSON.stringify(step)).toBe(step.figureCut);
    expect(step.digitsPainted, JSON.stringify(step)).toBe(!step.figureCut);
    expect(step.ellipsisShown, JSON.stringify(step)).toBeCloseTo(step.ellipsisWidth, 0);
  }
  return { seen, splitter, settled };
}

/**
 * `ah-sa9p`, found verifying `ah-ottr`: narrowing the Silver column itself, down to its floor, cut
 * the month-end figure to nothing while `▾…` kept its room. ah-ottr's agreed experience: "The
 * month-end figure is never the part that gets cut first, and a shortfall is never hidden
 * completely" - and the navigator's answer: the shortfall narrows to the red `▾` alone before the
 * figure loses a digit, and the figure is never 0 px, kept at least as an ellipsis.
 */
test("however narrow the Silver column, neither the figure nor the shortfall disappears", async ({
  page
}) => {
  const { seen } = await narrowSilverToItsFloor(page, "@claim 50\n@study obse\nCLAIM 2000\nBUY 50 GEM\n");
  for (const step of seen) {
    // The shortfall gave way first: the figure is cut only once nothing narrower is left of it.
    if (step.figureCut) {
      expect(step.form, JSON.stringify(step)).toBe("arrow");
    }
  }
});

/**
 * `ah-sa9p`, its review: a unit with a silver finding draws ⚠ before its figure, and at the floor
 * ⚠, `…` and `▾` do not fit in one row, so the `▾` was drawn outside the cell. The navigator's
 * answer: at the narrowest step the ⚠ glyph gives way - the button and its colour stay. Without
 * the CLAIM, Seven of Eight cannot pay for its study (the ⚠) nor for the gems (the shortfall).
 */
test("however narrow the Silver column, a warned unit's ⚠ gives way before its figure or shortfall", async ({
  page
}) => {
  const { seen } = await narrowSilverToItsFloor(page, "@study obse\nBUY 50 GEM\n", { warned: true });
  expect(seen[0]!.markShown, JSON.stringify(seen[0])).toBeGreaterThanOrEqual(6);
  for (const step of seen) {
    if (step.figureCut) {
      expect(["arrow", "unmarked"], JSON.stringify(step)).toContain(step.form);
    }
    // The ⚠ is drawn whole until the last step, and not at all after it.
    expect(step.markShown, JSON.stringify(step)).toBe(step.form === "unmarked" ? 0 : 12);
  }
  expect(seen.at(-1)!.form).toBe("unmarked");
});

/**
 * `ah-j92v`, found verifying `ah-sa9p`: at the floor the figure 33 was cut to `3` and a clipped
 * ellipsis, reading `3.▾` - like a month-end figure of 3. The agreed experience: a figure is shown
 * whole, or not at all; at the 36 px floor the found case reads `…▾`.
 */
test("at the Silver column's floor a cut figure reads … beside the red ▾, never a digit", async ({
  page
}) => {
  const { seen } = await narrowSilverToItsFloor(page, "@claim 50\n@study obse\nCLAIM 2000\nBUY 50 GEM\n");
  const floor = seen.at(-1)!;
  expect(floor.ellipsis, JSON.stringify(floor)).toBe(true);
  expect(floor.form, JSON.stringify(floor)).toBe("arrow");
  // A screen reader still hears the whole figure.
  await expect(
    page.getByTestId(`unit-row-${OWN_UNIT}`).locator('td[data-column="silver"] [data-figure-digits]')
  ).toHaveText("33");
});

/**
 * `ah-j92v`: the same rule on a row with no shortfall - a plain figure too wide for the column is
 * `…` alone rather than its leading digits, and widening the column brings it back whole.
 */
test("a Silver figure without a shortfall is shown whole or as … alone", async ({ page }) => {
  const { seen, splitter, settled } = await narrowSilverToItsFloor(
    page,
    "@claim 50\n@study obse\nCLAIM 2000\n",
    { shortfall: false }
  );
  // Where the column opens the figure fits, and it is drawn whole; this row carries no ⚠.
  expect(seen[0]!.figureCut, JSON.stringify(seen[0])).toBe(false);
  expect(seen[0]!.digitsPainted, JSON.stringify(seen[0])).toBe(true);
  expect(seen[0]!.markShown, JSON.stringify(seen[0])).toBe(0);
  expect(seen.at(-1)!.ellipsis, JSON.stringify(seen.at(-1))).toBe(true);
  for (let step = 0; step < 40; step++) {
    await splitter.focus();
    await page.keyboard.press("ArrowLeft");
    const now = await settled();
    if (!now.figureCut) {
      expect(now.ellipsis, JSON.stringify(now)).toBe(false);
      expect(now.digitsPainted, JSON.stringify(now)).toBe(true);
      return;
    }
  }
  throw new Error("widening the Silver column never brought its figure back whole");
});

/**
 * `ah-j92v`, its review: the same rule inside the ⚠ button of a warned row with no shortfall - the
 * figure gives way to `…` inside the button and the ⚠ stays. Without the CLAIM, Seven of Eight
 * cannot pay for its study, so it is warned; with no purchase, nothing is short.
 */
test("a warned Silver figure without a shortfall is shown whole or as … alone", async ({ page }) => {
  const { seen } = await narrowSilverToItsFloor(page, "@study obse\n", {
    shortfall: false,
    warned: true
  });
  expect(seen[0]!.markShown, JSON.stringify(seen[0])).toBeGreaterThan(0);
  expect(seen[0]!.figureCut, JSON.stringify(seen[0])).toBe(false);
  for (const step of seen) {
    expect(step.markShown, JSON.stringify(step)).toBeGreaterThan(0);
  }
});

/**
 * `ah-kyy6`: the same unit as above, at the layout a player who never dragged a column sees. At
 * 1400 px the Silver column's default share is wide enough for the shortfall in words, so it opens
 * as `<N> short` rather than ah-ottr's narrow-column `\u25be<N>`.
 */
test("at the default layout a shortfall is spelled out in words", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@claim 50\n@study obse\nCLAIM 2000\nBUY 50 GEM\n");

  const cell = page.getByTestId(`unit-row-${OWN_UNIT}`).locator('td[data-column="silver"]');
  const shortfall = page.getByTestId(`silver-shortfall-${OWN_UNIT}`);
  await expect(shortfall).toBeVisible();
  const layout = () =>
    cell.evaluate(async (node) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const box = node.getBoundingClientRect();
      const figure = node.querySelector<HTMLElement>("[data-silver-figure]")!;
      const short = node.querySelector<HTMLElement>("[data-testid^='silver-shortfall-']")!;
      const mark = short.getBoundingClientRect();
      return {
        figureWhole: figure.scrollWidth <= figure.clientWidth,
        shortInside: mark.width > 0 && mark.left >= box.left - 0.5 && mark.right <= box.right + 0.5,
        form: short.dataset.form
      };
    });
  await expect.poll(async () => (await layout()).form).toBe("long");
  // Read twice: a form settles in at most two steps, so "long" now is "long" for good.
  await expect.poll(async () => (await layout()).form).toBe("long");
  const shown = await layout();
  expect(shown.figureWhole).toBe(true);
  expect(shown.shortInside).toBe(true);
  await expect(shortfall.locator("[aria-hidden]")).toHaveText(/^\d{4} short$/);
});

/**
 * `ah-i984`: the same unit with a three-digit month-end figure. ah-kyy6's width held a two-digit
 * figure beside a four-digit shortfall; the default Silver share now holds a three-digit one too,
 * so at 1400 px the cell opens as `144  8350 short` rather than `144 \u25be8350`.
 */
test("at the default layout a three-digit figure beside a four-digit shortfall reads in words", async ({
  page
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "CLAIM 2300\nBUY 50 GEM\n");

  const cell = page.getByTestId(`unit-row-${OWN_UNIT}`).locator('td[data-column="silver"]');
  const shortfall = page.getByTestId(`silver-shortfall-${OWN_UNIT}`);
  await expect(shortfall).toBeVisible();
  const form = () =>
    cell.evaluate(async (node) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      return node.querySelector<HTMLElement>("[data-testid^='silver-shortfall-']")!.dataset.form;
    });
  await expect.poll(form).toBe("long");
  // Read twice: a form settles in at most four steps, so "long" now is "long" for good.
  await expect.poll(form).toBe("long");
  const figure = cell.locator("[data-silver-figure]");
  await expect(figure).toHaveText("144");
  expect(await figure.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const inside = await cell.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const mark = node
      .querySelector<HTMLElement>("[data-testid^='silver-shortfall-']")!
      .getBoundingClientRect();
    return mark.width > 0 && mark.left >= box.left - 0.5 && mark.right <= box.right + 0.5;
  });
  expect(inside).toBe(true);
  await expect(shortfall.locator("[aria-hidden]")).toHaveText("8350 short");
});

/**
 * `ah-i984`'s worst case, `999  9999 short`, measured in the real cell rather than reached through
 * orders: a figure of 999 cannot sit beside a shortfall on this fixture. Each part is measured by a
 * copy of the element that draws it, so the font, the tabular digits and the gap are the app's own,
 * and the cell must hold them with 3 px to spare - less than the ~5 px the default share leaves, so
 * a font that drifts fails here before it tips a player back to \u25be.
 */
test("at the default layout the Silver cell has room for 999 beside 9999 short", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "CLAIM 2300\nBUY 50 GEM\n");

  const cell = page.getByTestId(`unit-row-${OWN_UNIT}`).locator('td[data-column="silver"]');
  const shortfall = page.getByTestId(`silver-shortfall-${OWN_UNIT}`);
  await expect(shortfall).toBeVisible();
  // Settled on the long form first, so the margin read below is the long form's own.
  await expect(shortfall).toHaveAttribute("data-form", "long");
  const room = await cell.evaluate((node) => {
    const width = (source: HTMLElement, text: string) => {
      const copy = source.cloneNode(false) as HTMLElement;
      copy.textContent = text;
      Object.assign(copy.style, {
        position: "absolute",
        visibility: "hidden",
        whiteSpace: "nowrap",
        overflow: "visible",
        minWidth: "0",
        maxWidth: "none"
      });
      node.appendChild(copy);
      const measured = copy.getBoundingClientRect().width;
      copy.remove();
      return measured;
    };
    const figure = node.querySelector<HTMLElement>("[data-silver-figure]")!;
    const short = node.querySelector<HTMLElement>("[data-testid^='silver-shortfall-']")!;
    // The gap is the long form's own margin, read off the element so a changed class moves it too.
    const gap = parseFloat(getComputedStyle(short).marginLeft);
    const style = getComputedStyle(node);
    const content =
      node.getBoundingClientRect().width -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    return {
      form: short.dataset.form,
      content,
      needed: width(figure, "999") + gap + width(short, "9999 short")
    };
  });
  expect(room.form).toBe("long");
  expect(room.content).toBeGreaterThanOrEqual(room.needed + 3);
});

test("a row in All my units takes the map to the unit's hex", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");

  await page.getByTestId("unit-source-own").click();
  await page.getByLabel("Filter units").fill(OTHER_OWN_UNIT);
  await page.getByTestId(`unit-row-${OTHER_OWN_UNIT}`).click();

  await expect(page.getByTestId("panel-region")).toContainText("(26,52)");
  await expect(page.getByTestId("panel-unit")).toContainText(OTHER_OWN_UNIT);
  // The map moved; the list did not. Travelling changes the selected hex, and the source must not
  // follow it - `armies.spec.ts` pins the same rule for an Army.
  await expect(page.getByTestId("unit-source-own")).toHaveAttribute("data-selected", "true");
});

test("arrowing the units table selects without moving the map, and Enter goes", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await page.getByTestId("unit-source-own").click();
  await page.getByLabel("Filter units").fill("Seven of Eight");

  // Which way the other unit lies is read off the rows rather than forced by sorting on `Id`: that
  // header is a truncating span, and on a narrower viewport than this machine's it is clipped out
  // of reach, so clicking it timed out in CI while passing locally.
  const order = await page
    .getByTestId("panel-units")
    .locator("tbody tr[data-testid]")
    .evaluateAll((found) => found.map((row) => row.getAttribute("data-testid") ?? ""));
  const above = order.indexOf(`unit-row-${OTHER_OWN_UNIT}`);
  const here = order.indexOf(`unit-row-${OWN_UNIT}`);
  expect(above).toBeGreaterThanOrEqual(0);
  expect(here).toBeGreaterThanOrEqual(0);
  const toward = above < here ? "ArrowUp" : "ArrowDown";

  // 18642 stands in the hex already selected, so this press is agreed to change nothing visible.
  await page.getByTestId(`unit-row-${OWN_UNIT}`).click();
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");

  // Arrowing selects and nothing else - walking a long list must stay silent.
  await page.keyboard.press(toward);
  await expect(page.getByTestId(`unit-row-${OTHER_OWN_UNIT}`)).toHaveAttribute(
    "data-selected",
    "true"
  );
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");

  // Space is also how a reader stops a list scrolling, so it must not move the map either.
  await page.keyboard.press(" ");
  await expect(page.getByTestId("panel-region")).toContainText("Inholm");

  // Enter is the keyboard's only route to the hex, and it takes it.
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("panel-region")).toContainText("(26,52)");
});

test("a hex reselects the unit that was chosen in it", async ({ page }) => {
  await loadReport(page);

  // Landing on the hex selects the player's own unit, which is what the default has always done.
  await selectHex(page, "1:7,53");
  await expect(page.getByTestId("panel-unit")).toContainText(OWN_UNIT);

  // A deliberate choice of somebody else's unit in the same hex - "Unit (5812)", of Wanderers.
  await selectUnit(page, "5812");
  await expect(page.getByTestId("panel-unit")).toContainText("5812");

  // `1:10,50` rather than `1:9,53`: the plan named the latter, but that hex only exists in this
  // fixture once the ally report is merged in. `1:10,50` (swamp, Cebo) is in the base turn 71.
  await selectHex(page, "1:10,50");
  await selectHex(page, "1:7,53");

  await expect(page.getByTestId("panel-unit")).toContainText("5812");
});

test("the unit pane shows that unit's events and opens the rest", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  const panel = page.getByTestId("panel-unit");
  await expect(panel).toContainText("Claims $50.");
  await expect(panel).toContainText("Studies observation at a cost of 50 silver [SILV].");
  await expect(panel).toContainText("Claims 50 silver for maintenance.");

  await panel.getByTestId("unit-events-all").click();
  await expect(page.getByTestId("turn-report")).toBeVisible();
  await expect(page.getByTestId("turn-report-tab-events")).toHaveAttribute(
    "aria-selected",
    "true"
  );
});

/**
 * Every other cell opens a popup about that cell alone (`ah-rgkk.1`).
 *
 * The waits are the point of the first two: the first popup is owed the same rest the whole-unit
 * summary is, and moving along the row is owed no second wait at all (decision **C1**).
 */
test("resting on a cell opens a popup about that cell", async ({ page }) => {
  // Page time the walk advances itself, for the reason "resting on a unit row summarises it"
  // gives (ah-vvkzr).
  await page.clock.install();
  await page.clock.resume();
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await expect(row).toBeVisible();
  const popup = page.getByTestId("unit-cell-popup");

  await freezeClock(page);
  await row.locator('td[data-column="items"]').hover();
  await page.clock.runFor(HOVER_DELAY_MS - 1);
  await expect(popup).toHaveCount(0);

  await page.clock.runFor(1);
  await expect(popup).toBeVisible();
  await page.clock.resume();
  await expect(popup).toHaveAttribute("data-column", "items");
  await expect(popup).toContainText("Seven of Eight (18642) — items");
});

test("moving along a row swaps the popup without waiting again", async ({ page }) => {
  await page.clock.install();
  await page.clock.resume();
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  const popup = page.getByTestId("unit-cell-popup");

  await row.locator('td[data-column="items"]').hover();
  await expect(popup).toHaveAttribute("data-column", "items");

  // Held still, so no timer can fire: a swap that waited on one would never arrive. That proves
  // "no second wait" exactly, where a 100 ms wall-clock budget raced the runner (ah-vvkzr).
  await freezeClock(page);
  await row.locator('td[data-column="skills"]').hover();
  await expect(popup).toHaveAttribute("data-column", "skills");
  await expect(popup).toContainText("Seven of Eight (18642) — skills");
});

test("resting on the faction cell opens nothing", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);

  await row.locator('td[data-column="items"]').hover();
  await expect(page.getByTestId("unit-cell-popup")).toBeVisible();

  // A silent column closes what is open rather than leaving a stale popup over it.
  await row.locator('td[data-column="faction"]').hover();
  await expect(page.getByTestId("unit-cell-popup")).toHaveCount(0);
  await page.waitForTimeout(HOVER_DELAY_MS * 2);
  await expect(page.getByTestId("unit-cell-popup")).toHaveCount(0);
  await expect(page.getByTestId("unit-tooltip")).toHaveCount(0);
});

/**
 * A rearrangement that keeps the row keeps its popup (`ah-3oy3`).
 *
 * The rows are rebuilt from the keyboard so the pointer never moves: nothing re-arms the wait once
 * it has been cancelled, which is why the reported symptom is a popup that never appears however
 * long the pointer rests.
 */
test("a popup outlives the rows being rebuilt under it", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await page.getByTestId("unit-source-own").click();

  const filter = page.getByTestId("panel-units").getByLabel("Filter units");
  await filter.fill(OWN_UNIT);

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await expect(row).toBeVisible();
  const popup = page.getByTestId("unit-cell-popup");
  await row.locator('td[data-column="items"]').hover();
  await expect(popup).toBeVisible();

  // `locator.press` types with the keyboard and never moves the pointer: a click on the filter box
  // would take the pointer off the row and close the popup for an honest reason. `End` first, so
  // the character lands after the existing text rather than replacing a selection. A trailing
  // space is the rebuild that changes nothing else: the filter is matched on `needle.trim()`
  // (`unitTable.ts`), so the very same rows come back, in the same order and at the same widths -
  // and the cell under the motionless pointer is still the one the popup was opened for.
  await filter.press("End");
  await filter.press(" ");
  await expect(filter).toHaveValue(`${OWN_UNIT} `);
  await expect(row).toBeVisible();

  await expect(popup).toBeVisible();
  await expect(popup).toHaveAttribute("data-column", "items");
});

/**
 * The other half of the same rule (`ah-3oy3`): a rearrangement that *drops* the hovered row closes
 * its popup at once, and the row coming back does not reopen it - the pointer has not been near it
 * since.
 */
test("a popup dies with the row it belongs to, and does not come back with it", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await page.getByTestId("unit-source-own").click();

  const filter = page.getByTestId("panel-units").getByLabel("Filter units");
  await filter.fill(OWN_UNIT);

  const row = page.getByTestId(`unit-row-${OWN_UNIT}`);
  await expect(row).toBeVisible();
  const popup = page.getByTestId("unit-cell-popup");
  await row.locator('td[data-column="items"]').hover();
  await expect(popup).toBeVisible();

  // Keyboard only, so the pointer never leaves the row it is resting on: this is the rows changing
  // under a motionless hand, not the user pointing somewhere else.
  await filter.press("End");
  await filter.press("9");
  await expect(row).toHaveCount(0);
  await expect(popup).toHaveCount(0);

  await filter.press("Backspace");
  await expect(row).toBeVisible();
  // The row is back, and the popup does not come back with it: a key kept in state would have
  // reopened it at the point the pointer left, with no wait. What does happen afterwards is
  // honest and is not asserted here - the row reappearing beneath a resting pointer makes the
  // browser dispatch a real `pointerover`, which starts the usual wait from scratch. Asserting at
  // once rather than after a fraction of that wait leaves no window for a loaded machine to open
  // the popup legitimately and turn this red for something that is not a defect.
  await expect(popup).toHaveCount(0);
});

/**
 * The bug as it was reported (`ah-3oy3`): in `All my units` the filter is how a row standing in
 * another hex is brought into the windowed table at all, and the orders preview arriving a moment
 * later used to cancel the wait the pointer had just started.
 */
test("resting on a row in a filtered All my units list opens its popup", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await page.getByTestId("unit-source-own").click();
  await page.getByTestId("panel-units").getByLabel("Filter units").fill(OTHER_OWN_UNIT);

  const row = page.getByTestId(`unit-row-${OTHER_OWN_UNIT}`);
  await expect(row).toBeVisible();
  // The row stands in (26,52), not in the selected hex - which is the only way to reach one.
  await expect(row).toContainText("(26,52)");

  await row.locator('td[data-column="items"]').hover();
  const popup = page.getByTestId("unit-cell-popup");
  await expect(popup).toBeVisible();
  await expect(popup).toContainText(`Seven of Eight (${OTHER_OWN_UNIT})`);
});

/**
 * A battle is the one event that changes what you do this turn, so the hex it was fought in carries
 * a mark of its own, switchable like every other badge. Turn 72 is the fixture with battles in it -
 * turn 71, which the rest of this file loads, has none.
 */
test("a hex where a battle was fought carries a badge, and the badge switches it off", async ({
  page
}) => {
  await loadReport(page, "Battle smoke game", readReport("g7f95t72"), "regions");

  const map = page.getByTestId("map-canvas");
  // The default theme is Cartographer's Table, whose battle mark is crossed swords. Counted rather
  // than looked at: the initial fit can leave a battle hex outside the viewport, and whether the
  // map drew the mark at all is what this walk is about - the theme suites pin how it looks.
  const battles = map.locator('[data-mark="battle"]');
  await expect(battles).not.toHaveCount(0);

  const trigger = page.getByTestId("layer-chips").getByRole("button", { name: "Badges", exact: true });
  await trigger.click();
  const badges = page.getByTestId("badge-menu");
  await badges.getByRole("checkbox", { name: "Battles", exact: true }).uncheck();
  await expect(battles).toHaveCount(0);

  await badges.getByRole("button", { name: "All", exact: true }).click();
  await expect(battles).not.toHaveCount(0);
});

/**
 * ah-3u7c.1: `MOVE ... IN` travels through an inner passage to another region (`rules/move`, 4),
 * and no report anywhere names which region that is. The route used to carry on drawing from the
 * hex the unit never left - a solid brass line through country it never enters.
 *
 * The turn-zero nexus report's own unit 666 stands in `nexus (0,0,nexus)` beside seven
 * `Gateway to <terrain> [n]` structures. One browser test, because the three surfaces agreeing -
 * the line stopping, the ring appearing, the problem line counting the steps - is the thing no
 * unit test can see.
 */
test("a route through a passage stops at the structure and says why", async ({ page }) => {
  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Passage game");
  await expect(page.getByTestId("app-header")).toBeVisible();
  await importReport(page, "turn-0.rep", readReport("g4f17t0"));
  await expect(page.getByTestId("import-status")).toContainText("region");

  await selectHex(page, "0:0,0");
  await selectUnit(page, "666");
  await fillOrders(page, "MOVE 1 IN S S");

  // Nothing is drawn past the passage, in either weight.
  await expect(page.getByTestId("route-line-solid")).toHaveCount(0);
  await expect(page.getByTestId("route-line-dotted")).toHaveCount(0);

  // The hex the passage was entered from carries the mark instead.
  await expect(page.getByTestId("map-passage-ring")).toHaveCount(1);

  const ring = page.getByTestId("map-passage-ring");
  const hex = page.locator('polygon[data-region-id="0:0,0"]');
  const hexLine = (await hex.locator("title").textContent()) ?? "";
  expect(hexLine).not.toBe("");

  // The ring, not the hex under it, takes the pointer - and its hover leads with the hex's own line.
  await ring.hover();
  await expect(ring.locator("title")).toHaveText(
    `${hexLine}\n\nThrough the passage in Gateway to plain [1]\nWhere this passage comes out is not in any report yet, so the rest of the journey — 2 more steps — cannot be drawn.`
  );

  // Away from the ring the hex keeps its own hover, unchanged.
  const box = await hex.boundingBox();
  await hex.hover({ position: { x: box!.width / 2, y: box!.height * 0.85 } });
  await expect(hex.locator("title")).toHaveText(hexLine);

  // A click on the ring does what a click on the hex does: the hex is selected and takes focus.
  await ring.click();
  await expect(page.getByRole("button", { name: "hex 0:0,0", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "hex 0:0,0", exact: true })).toHaveAttribute("aria-pressed", "true");

  // A hand on the ring still pans the map, and a right-click on it still recentres: both gestures live
  // on the root svg and reach it only by bubbling up from the ring.
  const world = page.getByTestId("map-world");
  const before = await world.getAttribute("transform");
  const ringBox = (await ring.boundingBox())!;
  const grab = { x: ringBox.x + ringBox.width / 2, y: ringBox.y + ringBox.height / 2 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 80, grab.y + 60, { steps: 5 });
  await page.mouse.up();
  const panned = await world.getAttribute("transform");
  expect(panned).not.toBe(before);

  await ring.click({ button: "right" });
  await expect.poll(() => world.getAttribute("transform")).not.toBe(panned);
  const centred = await world.getAttribute("transform");
  // Centring on the hex the ring already stands at the middle of moves nothing: the first right-click
  // was a recentre and not some other movement.
  await ring.click({ button: "right" });
  // Read once rather than polled: `commit` writes the transform synchronously, and a poll would pass
  // on its first read before the click had any effect.
  expect(await world.getAttribute("transform")).toBe(centred);

  // And the count of what could not be placed is said in words.
  const problem = page
    .getByTestId("region-problems")
    .locator('[data-code="passage-with-no-known-exit"]');
  await expect(problem).toContainText(
    "no report says where that passage comes out, so the 2 steps after it cannot be placed on the map"
  );
});

/**
 * ah-3u7c.2.2: once one of our own units has gone through a passage and the next turn's report put
 * it somewhere else, the passage is known, and a route through it carries on where it comes out.
 *
 * No committed pair of consecutive turns carries a structure with an inner location, so the pair
 * is made here from `g3f42t40`/`g3f42t41` by turning the one Fort line into a Shaft. Unit 5480
 * stands beside it in turn 40 and is in `mountain (35,5)` in turn 41; unit 1162 is still there.
 */
test("a route through a known passage carries on where it comes out", async ({ page }) => {
  const FORT = "\n+ Building [1] : Fort.\n";
  const SHAFT = "\n+ Building [1] : Shaft, contains an inner location.\n";
  const passageT40 = F42_T40.replace(FORT, SHAFT);
  const passageT41 = F42_T41.replace(FORT, SHAFT);
  expect(passageT40).not.toBe(F42_T40);
  expect(passageT41).not.toBe(F42_T41);

  await clearGames(page);
  await expect(page.getByTestId("game-gate")).toBeVisible();
  await createGame(page, "Known passage game");
  await expect(page.getByTestId("app-header")).toBeVisible();
  await importReport(page, "turn-40.rep", passageT40);
  await expect(page.getByTestId("import-status")).toContainText("region");

  // The turn-40 draft is the crossing being ordered.
  await selectHex(page, "1:36,4");
  await selectUnit(page, "5480");
  await fillOrders(page, "MOVE 1 IN");
  await saveNow(page);

  // Turn 41 is the crossing answered.
  await importReport(page, "turn-41.rep", passageT41);
  await expect(page.getByTestId("import-status")).toContainText("region");

  await selectHex(page, "1:36,4");
  await selectUnit(page, "1162");
  await fillOrders(page, "MOVE 1 IN NW");

  const entry = page.getByTestId("map-passage-entry-ring");
  await expect(entry).toHaveCount(1);
  await entry.hover();
  await expect(entry.locator("title")).toHaveText(
    "mountain (36,4) in Slounspifra\n\nThrough the passage in Building [1]\nComes out in mountain (35,5). Costs 2 movement points, the cost of entering that mountain."
  );
  const exit = page.getByTestId("map-passage-exit-ring");
  await expect(exit).toHaveCount(1);
  await exit.hover();
  await expect(exit.locator("title")).toHaveText(
    "mountain (35,5) in Slounspifra\n\nOut of the passage from Building [1]\nOn the surface, in mountain (36,4). The journey carries on from here."
  );
  await expect(page.getByTestId("map-passage-ring")).toHaveCount(0);

  // The crossing spends the walker's month, so the step beyond it is next month's; nothing joins
  // the two ends.
  await expect(page.getByTestId("route-line-beyond-dotted")).not.toHaveCount(0);
  await expect(page.getByTestId("route-line-solid")).toHaveCount(0);

  // The rings prove only that the trace answered. A line the checker refuses outright proves the
  // checks have answered for this document too, so the missing warning is an answer, not a race.
  await fillOrders(page, "MOVE 1 IN NW\nFLY");
  await expect(page.getByTestId("orders-diagnostics")).toContainText("unknown order command: FLY");
  await expect(
    page.getByTestId("orders-diagnostics").locator('[data-code="passage-with-no-known-exit"]')
  ).toHaveCount(0);
  await expect(
    page.getByTestId("region-problems").locator('[data-code="passage-with-no-known-exit"]')
  ).toHaveCount(0);
});
