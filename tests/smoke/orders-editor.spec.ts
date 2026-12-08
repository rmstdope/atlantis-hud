import { expect, test, type Page } from "@playwright/test";
import {
  clearGames,
  createGame,
  expectOrders,
  expectOrdersNot,
  fillOrders,
  importReport,
  loadReport,
  onlyChecks,
  ordersInput,
  ordersText,
  saveNow,
  selectHex,
  selectUnit,
  closeRulesetCheck,
  boxOf,
  waitForStableHeight
} from "./gameSetup";
import { readReport } from "@atlantis/fixtures";

/**
 * The orders editor itself: undo, completion, and diagnostics in the margin (#89).
 *
 * These walks are about the editing surface rather than about what the orders mean, which
 * workspace.spec.ts already covers. They exist because the editor is CodeMirror now, and every
 * behaviour here - history, the completion popup, the lint gutter - is configuration that a
 * refactor could drop without any other test noticing.
 */

/** "Seven of Eight", the player's unit in Inholm at (7,53). */
const OWN_UNIT = "18642";
/** Another of the player's units, in the mountain at (26,52) - a different editor entirely. */
const OTHER_OWN_UNIT = "13401";

/** The standard report with one Trident builder in an unsettled region. */
const TRIDENT_REPORT = readReport("g7f95t71")
  .replace(
    "* Drone (13432), Borg TNG (95), avoiding, behind, revealing faction,\n  holding, sharing, sailing battle spoils, hill dwarf [HDWA], horse\n  [HORS], 22 silver [SILV]. Weight: 60. Capacity: 0/70/85/0. Skills:\n  none.",
    "* Drone (13432), Borg TNG (95), avoiding, behind, revealing faction,\n  holding, sharing, sailing battle spoils, hill dwarf [HDWA], horse\n  [HORS], 20 wood [WOOD], 22 silver [SILV]. Weight: 60. Capacity: 0/70/85/0. Skills:\n  building [BUIL] 2 (90)."
  )
  .replace(
    ";  sailing battle spoils, hill dwarf [HDWA], horse [HORS], 22 silver\n;  [SILV]. Weight: 60. Capacity: 0/70/85/0. Skills: none.",
    ";  sailing battle spoils, hill dwarf [HDWA], horse [HORS], 20 wood [WOOD], 22 silver\n;  [SILV]. Weight: 60. Capacity: 0/70/85/0. Skills: building [BUIL] 2 (90)."
  );

/**
 * Where the first character actually starts: `.cm-line`'s own bounding box is its border edge,
 * not its text - the line's `padding-left` (2px, per gh-205) sits between the two. Measuring the
 * box alone would let the budget pass while the text itself sat further right than agreed.
 */
async function textStartX(line: ReturnType<Page["locator"]>) {
  const box = await line.boundingBox();
  expect(box).not.toBeNull();
  const paddingLeft = await line.evaluate((element) =>
    parseFloat(getComputedStyle(element).paddingLeft)
  );
  return box!.x + paddingLeft;
}

/** The committed t40 report, whose Trader (6857) is a quartermaster owning a Caravanserai. */
const QUARTERMASTER_REPORT = readReport("g3f42t40");
/** Woodsmen, in forest (38,0) with 20 wood - three hexes from that Caravanserai. */
const SHIPPING_UNIT = "9431";

/** A loaded game with OWN_UNIT selected and its orders on screen - where every walk here starts. */
async function openEditor(page: Page) {
  await loadReport(page, "Editor smoke");
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
}

async function openTridentBuilder(page: Page) {
  await clearGames(page);
  await page.getByTestId("game-ruleset").selectOption("newage-trident");
  await createGame(page, "Trident placement smoke");
  await importReport(page, "trident-turn.rep", TRIDENT_REPORT);
  await expect(page.getByTestId("import-status")).toContainText("11 regions");
  await closeRulesetCheck(page);
  await selectHex(page, "1:10,50");
  await selectUnit(page, "13432");
  await expect(page.getByTestId("orders-input")).toBeVisible();
}

test("typing can be undone and redone from the keyboard", async ({ page }) => {
  await openEditor(page);

  await fillOrders(page, "@work");
  await expectOrders(page, /@work/);
  // History groups edits that land within half a second of each other; standing well clear of
  // that window is what makes "one undo, one step" deterministic rather than a race.
  await page.waitForTimeout(700);
  // The second edit is typed rather than filled: keystrokes are what the history feature
  // serves, and a whole-draft replacement is a burst of mutations whose echoes can still be
  // crossing React while the next assertion reads the editor.
  const orders = ordersInput(page);
  await orders.click();
  await orders.press("ControlOrMeta+a");
  await orders.press("ArrowRight");
  await orders.press("Enter");
  await orders.pressSequentially("TAX");
  await expectOrders(page, /TAX/);

  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^@work\n?$/);

  // Capital Z, deliberately: a real keyboard reports key "Z" for this chord, and CodeMirror
  // resolves the binding from that. Lowercase "z" here made Playwright synthesize an event no
  // keyboard produces - ctrl+shift with key "z" - whose first lookup candidate is Ctrl-z, which
  // is undo: the chord stepped BACKWARD, deterministically, on any non-mac platform.
  await ordersInput(page).press("ControlOrMeta+Shift+Z");
  await expectOrders(page, /TAX/);
});

test("undo cannot resurrect another unit's orders", async ({ page }) => {
  await openEditor(page);

  await fillOrders(page, "@work");
  await expectOrders(page, /@work/);

  await selectHex(page, "1:26,52");
  await selectUnit(page, OTHER_OWN_UNIT);
  // The second unit's own template orders, exactly as the report wrote them. Asserting the
  // verbatim text matters: an undo that rewound into 18642's draft, into an intermediate splice,
  // or into an empty editor would each leave something different here, and a looser "does not
  // contain @work" passed while one of those bugs existed.
  await expectOrders(page, /^@prepare staf\n@study comb\n?$/);

  // A fresh unit means a fresh history, and reconcile splices carry no history entry at all:
  // undo has nothing to undo, so nothing may change - not the text, and not the save state,
  // because an undo that "did something" here would write into the faction document.
  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^@prepare staf\n@study comb\n?$/);
  await expectOrdersNot(page, /@work/);
});

test("a half-typed command offers its completions", async ({ page }) => {
  await openEditor(page);

  // The vocabulary arrives from the core asynchronously; typing before it lands would get
  // silence and prove nothing about completion.
  await expect(page.locator('[data-commands-ready="true"]')).toBeVisible();

  // The template arrives with orders already on the unit; completion speaks only at the start
  // of a command, so the walk starts from a clean line rather than mid-word in "@study obse".
  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("stu");

  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  // The *selected* option, not merely a listed one: Enter accepts the selection, and until the
  // popup has made one it falls through to a plain newline - a race an assertion on the list
  // alone walked straight into.
  await expect(popup.locator("li[aria-selected]")).toContainText("STUDY");
  // acceptCompletion deliberately ignores Enter within 75ms of the popup opening (its
  // interactionDelay, there to stop a newline meant for the document accepting a completion).
  // A human never presses inside that window; this test just did.
  await page.waitForTimeout(150);

  await page.keyboard.press("Enter");
  await expectOrders(page, /STUDY/);
  await expect(popup).toHaveCount(0);
});

test("an argument offers the keywords the rules allow there", async ({ page }) => {
  await openEditor(page);

  await expect(page.locator('[data-commands-ready="true"]')).toBeVisible();

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("NAME U");

  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  await expect(popup.locator("li[aria-selected]")).toContainText("UNIT");
  // acceptCompletion deliberately ignores Enter within 75ms of the popup opening.
  await page.waitForTimeout(150);

  await page.keyboard.press("Enter");
  // The space `apply` leaves is pinned by the unit test on `apply`; asserting trailing
  // whitespace read back out of CodeMirror's DOM is a flake waiting to happen.
  await expectOrders(page, /NAME UNIT/);
  await expect(popup).toHaveCount(0);
});

test("an item argument offers what the hex sells", async ({ page }) => {
  await openEditor(page);

  await expect(page.locator('[data-commands-ready="true"]')).toBeVisible();

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("BUY 5 PER");

  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  // The report reaches the core call here, which no unit test can prove: unit 18642 stands in
  // Inholm, whose "For Sale" line carries 63 perfume [PERF] at $204.
  await expect(popup.locator("li[aria-selected]")).toContainText("PERF");
  // acceptCompletion deliberately ignores Enter within 75ms of the popup opening.
  await page.waitForTimeout(150);

  await page.keyboard.press("Enter");
  await expectOrders(page, /BUY 5 PERF/);
  await expect(popup).toHaveCount(0);
});

test("the caret follows the theme instead of defaulting to black", async ({ page }) => {
  await openEditor(page);

  // The editor uses the browser's native caret, and CodeMirror's base styles paint it black
  // unless told otherwise - invisible on the dark theme's near-black ground. Pinning the caret
  // to the text colour asserts the mechanism whatever the theme in force.
  const colors = await ordersInput(page).evaluate((element) => {
    const style = getComputedStyle(element);
    return { caret: style.caretColor, text: style.color };
  });
  expect(colors.caret).toBe(colors.text);
});

test("a bad order is marked in the editor's own margin", async ({ page }) => {
  await openEditor(page);

  await fillOrders(page, "WROK");

  // The gutter mark and the underline are the editor's part of the story; the list below the
  // editor already has its own coverage and keeps working alongside them.
  await expect(page.getByTestId("orders-input").locator(".cm-lint-marker")).toBeVisible();
  await expect(page.getByTestId("orders-diagnostics")).toContainText("WROK");
});

/**
 * `ah-g9sf.11`: a refused founding site is an ordinary problem. It stands in the list beneath the
 * editor and in the region panel's Problems section, counted in the status line, marked by the
 * editor's amber lint bar, and a stop on the F8 walk - and switching its warning off in
 * Settings > Warnings > Building takes all of that away at once, with nothing left saying anything
 * is hidden.
 */
test("a refused Trident construction is an ordinary problem in both lists", async ({ page }) => {
  // This check alone, so the walk's first stop is this finding whatever else the fixture raises
  // (ah-8qh8).
  await onlyChecks(page, ["build-site-refused"]);
  await openTridentBuilder(page);

  await fillOrders(page, "BUILD CARAVANSERAI");

  const sentence =
    "Cannot start a Caravanserai here: this region has no settlement. No wood will be used.";
  const editorList = page.getByTestId("orders-diagnostics");
  const regionList = page.getByTestId("region-problems");
  const marker = page.getByTestId("orders-input").locator(".cm-lint-marker");

  await expect(editorList).toContainText(sentence);
  await expect(regionList).toContainText(sentence);
  await expect(regionList).toContainText("13432");
  await expect(marker).toHaveCount(1);
  await expect(page.getByTestId("orders-status")).toContainText("1 warning");

  // Nothing of its own inside the editor any more: the margin bar is the editor's whole part.
  await expect(page.getByTestId("build-placement-refusal")).toHaveCount(0);

  // An emptied list is removed from the page altogether, so the absence is a count rather than a
  // `not.toContainText`, which fails on a locator that resolves to nothing.
  await fillOrders(page, "@work");
  await expect(editorList).toHaveCount(0);
  await expect(regionList).toHaveCount(0);

  await fillOrders(page, "BUILD CARAVANSERAI");
  await expect(editorList).toContainText(sentence);

  // The walk stops on it and selects the order, which needs the finding's own column span.
  await ordersInput(page).click();
  await page.keyboard.press("F8");
  await expect(page.getByTestId("panel-unit")).toContainText("13432");
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toContain("BUILD");

  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-build-site-refused").uncheck();
  await page.getByTestId("settings-close").click();

  await expect(editorList).toHaveCount(0);
  await expect(regionList).toHaveCount(0);
  await expect(marker).toHaveCount(0);
  await expect(page.getByTestId("orders-status")).toContainText("0 warnings");

  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-build-site-refused").check();
  await page.getByTestId("settings-close").click();
  await expect(editorList).toContainText(sentence);
});

/**
 * `ah-7ale.2.2.1`: a shipment the game will refuse for distance is an ordinary problem. It stands in
 * the list beneath the editor and in the region panel's Problems section, counted in the status
 * line, marked by the editor's amber lint bar, and a stop on the F8 walk - and switching its warning
 * off in Settings > Warnings > Transport takes all of that away at once, with nothing left saying
 * anything is hidden.
 *
 * The fixture is the committed t40 report, whose Trader (6857) is a `QUAM 5` quartermaster owning
 * the Caravanserai in mountain (36,4), three hexes from Woodsmen (9431) in forest (38,0) - one more
 * than `rules/economy_transport` lets an ordinary unit ship to a quartermaster.
 */
test("a shipment the game will not carry is an ordinary problem in both lists", async ({ page }) => {
  // This check alone, so the walk's first stop is this finding whatever else the fixture raises -
  // as in the Trident construction case above (ah-8qh8).
  await onlyChecks(page, ["transport-out-of-reach"]);
  await loadReport(page, "Transport reach smoke", QUARTERMASTER_REPORT, "34 regions");
  await selectHex(page, "1:38,0");
  await selectUnit(page, SHIPPING_UNIT);
  await expect(page.getByTestId("orders-input")).toBeVisible();

  await fillOrders(page, "TRANSPORT 6857 5 WOOD");

  const sentence =
    "Unit 6857 is 3 hexes away and takes goods from 2 hexes, so 5 WOOD stay with this unit.";
  const editorList = page.getByTestId("orders-diagnostics");
  const regionList = page.getByTestId("region-problems");
  const marker = page.getByTestId("orders-input").locator(".cm-lint-marker");

  await expect(editorList).toContainText(sentence);
  await expect(regionList).toContainText(sentence);
  await expect(regionList).toContainText(SHIPPING_UNIT);
  await expect(marker).toHaveCount(1);
  await expect(page.getByTestId("orders-status")).toContainText("1 warning");

  // An emptied list is removed from the page altogether, so the absence is a count rather than a
  // `not.toContainText`, which fails on a locator that resolves to nothing.
  await fillOrders(page, "@work");
  await expect(editorList).toHaveCount(0);
  await expect(regionList).toHaveCount(0);

  await fillOrders(page, "TRANSPORT 6857 5 WOOD");
  await expect(editorList).toContainText(sentence);

  // The walk stops on it and selects the order, which needs the finding's own column span.
  await ordersInput(page).click();
  await page.keyboard.press("F8");
  await expect(page.getByTestId("panel-unit")).toContainText(SHIPPING_UNIT);
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toContain("TRANSPORT");

  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-transport-out-of-reach").uncheck();
  await page.getByTestId("settings-close").click();

  await expect(editorList).toHaveCount(0);
  await expect(regionList).toHaveCount(0);
  await expect(marker).toHaveCount(0);
  await expect(page.getByTestId("orders-status")).toContainText("0 warnings");

  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-transport-out-of-reach").check();
  await page.getByTestId("settings-close").click();
  await expect(editorList).toContainText(sentence);
});

/**
 * `ah-7ale.2.2.2`: the other half of the same switch. The case above proves the *sentence* goes;
 * this one proves the goods move, which is the only thing the player can see in the figures.
 */
test("silencing the transport warning delivers the shipment", async ({ page }) => {
  await loadReport(page, "Transport reach smoke", QUARTERMASTER_REPORT, "34 regions");
  await selectHex(page, "1:38,0");
  await selectUnit(page, SHIPPING_UNIT);
  await expect(page.getByTestId("orders-input")).toBeVisible();

  await fillOrders(page, "TRANSPORT 6857 5 WOOD");

  const reachSentence =
    "Unit 6857 is 3 hexes away and takes goods from 2 hexes, so 5 WOOD stay with this unit.";
  // What the ITEMS cell itself says once the goods move - the table's own wording, not the unit
  // panel's `Sends <n> <TAG> to unit <id>.`
  const sentSentence = "wood: sent 5 to Trader (6857).";
  const predicted = page
    .getByTestId(`unit-row-${SHIPPING_UNIT}`)
    .locator('[data-predicted="true"]');

  // The control, and `ah-7ale.2.1`'s behaviour: a refusal keeps the goods where they are, so the
  // row's figures say nothing changed this month - the refusal is a sentence and nothing else.
  await expect(page.getByTestId("region-problems")).toContainText(reachSentence);
  await expect(predicted).toHaveCount(0);

  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-transport-out-of-reach").uncheck();
  await page.getByTestId("settings-close").click();

  // Without touching the orders text: the forecast re-runs on the setting alone, which is what
  // the effect's dependency array buys.
  await expect(predicted.first()).toContainText("wood WOOD 15, down from 20");
  await expect(predicted.first()).toContainText(sentSentence);
  await expect(predicted.first()).not.toContainText(reachSentence);

  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-tab-warnings").click();
  await page.getByTestId("settings-warning-transport-out-of-reach").check();
  await page.getByTestId("settings-close").click();

  await expect(predicted).toHaveCount(0);
  await expect(page.getByTestId("region-problems")).toContainText(reachSentence);
});

test("the order text starts within 6px of the editor's edge, marker still showing (gh-205)", async ({
  page
}) => {
  await openEditor(page);

  const input = page.getByTestId("orders-input");
  const gutter = input.locator(".cm-gutter-lint");
  const marker = input.locator(".cm-lint-marker");

  // No-error state first: this is what the player looks at almost all the time, and it is
  // where the permanent margin is actually felt - the earlier version of this test never
  // pinned it at all.
  await fillOrders(page, "@work");
  await expect(marker).toHaveCount(0);

  const containerBoxClean = await input.boundingBox();
  expect(containerBoxClean).not.toBeNull();
  const textStartClean = await textStartX(input.locator(".cm-line").first());
  // Agreed budget from the mockup interview (2026-08-15, docs/ui/orders-editor-left-edge.html):
  // 6px from the container's edge to the first character, plus 0.5px of subpixel slack.
  expect(textStartClean - containerBoxClean!.x).toBeLessThanOrEqual(6.5);

  const gutterBoxClean = await gutter.boundingBox();
  expect(gutterBoxClean).not.toBeNull();
  expect(gutterBoxClean!.width).toBeLessThan(4);

  // Error state: the gutter is reserved space either way, so the budget must hold identically,
  // and the marker - now a 3px full-height bar in the danger token, not the stock dot - must
  // still be visible. A shrink that quietly hid the indicator would fail here.
  await fillOrders(page, "WROK");
  await expect(marker).toBeVisible();
  // `background-color` alone would still read the danger token even if the stock icon crept
  // back (a `content` replaced element paints over its own background) - pin the suppression
  // itself so a future CodeMirror remount cannot bring the hardcoded dot back unnoticed. This
  // browser reports the computed value of an overridden `content: none` as "normal" (its own
  // initial value, not the literal keyword) rather than "url(...)" - which is what CodeMirror's
  // stock rule would compute to if it were still winning the cascade.
  await expect(marker).toHaveCSS("content", "normal");

  const containerBoxError = await input.boundingBox();
  expect(containerBoxError).not.toBeNull();
  const textStartError = await textStartX(input.locator(".cm-line").first());
  expect(textStartError - containerBoxError!.x).toBeLessThanOrEqual(6.5);

  const gutterBoxError = await gutter.boundingBox();
  expect(gutterBoxError).not.toBeNull();
  expect(gutterBoxError!.width).toBeLessThan(4);
});

test("the marker paints in the warning colour for a warning-severity diagnostic (gh-205)", async ({
  page
}) => {
  await openEditor(page);

  // GIVE of an item outside the catalogue is a warning, not an error (it does not block
  // export) - one of the two severities the bar's colour must distinguish.
  await fillOrders(page, "GIVE 45 10 swordz");

  const marker = page.getByTestId("orders-input").locator(".cm-lint-marker");
  await expect(marker).toBeVisible();
  // See the error-state test above for why "normal" is the right expectation here.
  await expect(marker).toHaveCSS("content", "normal");
  const color = await marker.evaluate((element) => getComputedStyle(element).backgroundColor);
  const warnToken = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--color-warn").trim()
  );
  // An empty token (the variable missing) would make the probe below resolve to the browser's
  // default colour, which could accidentally match `color` and pass for the wrong reason -
  // guard the token is actually defined before trusting the comparison.
  expect(warnToken).not.toBe("");
  // Both read through getComputedStyle so token vs. literal formatting differences (hex vs
  // rgb()) do not cause a false mismatch - compare what the browser resolved both to.
  const warnColor = await page.evaluate((token) => {
    const probe = document.createElement("div");
    probe.style.color = token;
    document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, warnToken);
  expect(color).toBe(warnColor);
});

test("an accepted snippet expands with a tab-through placeholder", async ({ page }) => {
  await openEditor(page);

  // The snippet is created through the same settings pane the player would use.
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-tab-snippets").click();
  await page.getByTestId("snippet-name").fill("patrol");
  await page.getByTestId("snippet-body").fill("MOVE ${dir}\nGUARD 1");
  await page.getByTestId("snippet-add").click();
  await expect(page.getByTestId("snippet-row")).toHaveCount(1);
  await page.getByTestId("settings-close").click();

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("pat");

  const popup = page.locator(".cm-tooltip-autocomplete");
  await expect(popup).toBeVisible();
  await expect(popup.locator("li[aria-selected]")).toContainText("patrol");
  // Past acceptCompletion's 75ms interaction delay, as the completion walk above explains.
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");

  // The ${dir} field arrives as selected placeholder text, so typing replaces it - which is the
  // whole point of a field over a plain insertion.
  await expectOrders(page, /^MOVE dir\nGUARD 1\n?$/);
  await page.keyboard.type("N");
  await expectOrders(page, /^MOVE N\nGUARD 1\n?$/);
});

/** Ticks the Order OCD checkbox in the settings dialog and closes it again. */
async function enableOrderOcd(page: Page) {
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-order-ocd").check();
  await page.getByTestId("settings-close").click();
}

test("with Order OCD on, a keyword uppercases as the word ends and a quoted name is left alone", async ({
  page
}) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type('name unit "seven of eight" ');

  await expectOrders(page, /^NAME UNIT "seven of eight" ?/);

  // Clear of the half-second window history groups typing under, so the next press is a step of
  // its own rather than part of the run above.
  await page.waitForTimeout(700);
  await page.keyboard.type("study");
  await page.waitForTimeout(700);
  await page.keyboard.type(" ");
  await expectOrders(page, /STUDY $/);

  // One press puts back the word as typed and takes the space with it: the uppercasing and the
  // space are a single transaction, which is the whole promise of the setting.
  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /study$/);
});

test("with Order OCD off, nothing is uppercased", async ({ page }) => {
  await openEditor(page);

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type('name unit "seven of eight" ');

  await expectOrders(page, /^name unit "seven of eight" ?/);
});

/**
 * Proves the Order OCD vocabulary has arrived, without touching OWN_UNIT: a keyword typed into the
 * other unit is shouted only once it has. Saved straight after, so the "unsaved changes" a walk
 * then looks for can only come from what it does next.
 */
async function vocabularyHasArrived(page: Page) {
  await selectHex(page, "1:26,52");
  await selectUnit(page, OTHER_OWN_UNIT);
  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("study ");
  await expectOrders(page, /^STUDY $/);
  await saveNow(page);
}

/** Two frames: whatever effect a selection runs has landed, and React has rendered its result. */
async function settled(page: Page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
}

/**
 * Looking is not editing (ah-bdx8b): with Order OCD on, selecting a unit used to tidy its template
 * on open - `@study obse` became `@STUDY OBSE` and the panel said "unsaved changes" though nothing
 * had been typed. The setting shouts what the player types; a unit only looked at keeps its bytes.
 */
test("with Order OCD on, selecting a unit leaves its untouched orders exactly as they were", async ({
  page
}) => {
  await loadReport(page, "Untouched smoke");
  // On before any unit is open, so the switch itself has nothing on screen to tidy: whatever
  // changes below, the selection did it.
  await enableOrderOcd(page);
  // A tidy on open with no vocabulary yet would be a no-op, and this walk would pass by accident.
  await vocabularyHasArrived(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  await expectOrders(page, /^@claim 50\n@study obse\n?$/);
  await settled(page);
  await expect(ordersText(page)).resolves.toMatch(/^@claim 50\n@study obse\n?$/);
  await expect(page.getByTestId("orders-status-save")).not.toContainText("unsaved changes");
});

/**
 * ah-el6jv: Enter at the end of an untouched order used to shout only its last word, the one the
 * caret sat after - `@study obse` became `@study OBSE`. Enter ends the line, so it tidies the whole
 * of what it leaves behind, as it already does that line's indent.
 */
test("with Order OCD on, Enter at the end of an untouched order tidies the whole line", async ({
  page
}) => {
  await loadReport(page, "Untouched Enter smoke");
  await enableOrderOcd(page);
  await vocabularyHasArrived(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expectOrders(page, /^@claim 50\n@study obse\n?$/);

  // On an order line: a click below the last order lands on the empty line, from where go-to-end
  // rightly goes on to the document's end (ah-3vdep).
  await ordersInput(page).locator(".cm-line").first().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");

  await expectOrders(page, /^@claim 50\n@STUDY OBSE\n\n?$/);
  // One press hands the line back as it was: the tidy and the newline are one step.
  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^@claim 50\n@study obse\n?$/);
});

/**
 * ah-m5ee3: Space at the end of an untouched order shouted only its last word, as Enter did before
 * ah-el6jv - `@study obse` became `@study OBSE `. Space tidies every keyword before the caret, as
 * Enter does, so the line is never left half shouted.
 */
test("with Order OCD on, Space at the end of an untouched order tidies every keyword before it", async ({
  page
}) => {
  await loadReport(page, "Untouched Space smoke");
  await enableOrderOcd(page);
  await vocabularyHasArrived(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await expectOrders(page, /^@claim 50\n@study obse\n?$/);

  await ordersInput(page).locator(".cm-line").first().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Space");

  await expectOrders(page, /^@claim 50\n@STUDY OBSE \n?$/);
  // One press hands the line back as it was: the tidy and the space are one step.
  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^@claim 50\n@study obse\n?$/);
});

test("orders written before the setting was on are left as written when opened after a reload", async ({
  page
}) => {
  await openEditor(page);
  await fillOrders(page, "move n\nstudy combat");
  // The reload proves nothing until the draft has actually been written.
  await saveNow(page);

  // The setting is turned on for the *next* load only, in the persisted store rather than through
  // the dialog: ticking it here would tidy the mounted editor at once and the reload would then
  // persist an already-upper-case draft, leaving nothing for the vocabulary to arrive late for.
  await page.evaluate(() => {
    const key = "atlantis-hud-settings";
    const stored = JSON.parse(window.localStorage.getItem(key) ?? '{"state":{},"version":0}') as {
      state: Record<string, unknown>;
    };
    stored.state.orderOcd = true;
    window.localStorage.setItem(key, JSON.stringify(stored));
  });

  await page.reload();
  await vocabularyHasArrived(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);

  // Opening a unit is not an edit (ah-bdx8b): the draft is shown as it was saved, even once the
  // vocabulary has arrived, and nothing is owed.
  await expectOrders(page, /^move n\nstudy combat/);
  await settled(page);
  await expect(ordersText(page)).resolves.toMatch(/^move n\nstudy combat/);
  await expect(page.getByTestId("orders-status-save")).not.toContainText("unsaved changes");
});

test("turning Order OCD on tidies the unit already on screen", async ({ page }) => {
  await openEditor(page);
  await fillOrders(page, "move n\nstudy combat");
  await enableOrderOcd(page);

  await expectOrders(page, /^MOVE N\nSTUDY COMBAT/);
});

/**
 * ah-6q8tz: typing over the whole draft leaves exactly what was typed. @codemirror/view 6.44
 * read a stray line break after the last line when a typed character replaced a selection that
 * spanned several lines, so the draft gained an empty line at the end. patches/ restores the
 * guard 6.43 kept.
 */
test("typing over a select-all of a multi-line draft leaves no stray empty line", async ({ page }) => {
  await openEditor(page);
  await fillOrders(page, "work\ntax");
  await expectOrders(page, /^work\ntax/);

  await ordersInput(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("study");

  await expectOrders(page, /^study$/);
});

// The Order OCD walks below prove the editor's wiring - Enter, the dedent of a finished closer,
// the caret, undo, the tidy's clock. Which depth a line gets is `orderIndent`'s decision and is
// pinned in `orderIndent.test.ts` (`lineDepths`, `indentBlock`, `contentChanges`); a walk whose
// only claim is a depth belongs there, not here (ah-qh338).
test("with Order OCD on, Enter opens the next line at the block's depth", async ({ page }) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("turn\nform 1\nwork");

  // The keyword shouting and the auto-indent coexist in one run of typing: the newline that ends
  // each keyword both shouts it and opens the next line one level deeper.
  // `work` is still being typed - nothing has ended it - so it is not shouted yet, exactly as this
  // setting has always behaved; `FORM` above it was ended by a space and is.
  await expectOrders(page, /^TURN\n FORM 1\n {2}work/);
});

test("trailing blank lines survive Enter and collapse when the tidy next runs", async ({ page }) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "work");
  await ordersInput(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");

  // Enter is never absorbed - the player opens as many lines as they press it for.
  await expectOrders(page, /^WORK\n\n\n/);

  // The tidy's clock, not a continuous rule: switching the setting off and on again runs it.
  await page.getByTestId("settings-indicator").click();
  await page.getByTestId("settings-order-ocd").uncheck();
  await page.getByTestId("settings-order-ocd").check();
  await page.getByTestId("settings-close").click();

  await expectOrders(page, /^WORK\n$/);
});

test("with Order OCD on, one undo takes back a newline and its indent together", async ({ page }) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("turn");
  // The completion popup is open on the half-typed keyword and its own Enter binding outranks the
  // editor's, so accepting a completion is what Enter would do here. Dismiss it first: this walk
  // is about the newline, not about completion.
  await page.keyboard.press("Escape");
  // Clear of the half-second window history groups typing under, as the walk above explains.
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await expectOrders(page, /^TURN\n[ \u00a0]$/);

  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^turn$/);
});

test("with Order OCD on, Enter dedents the closer the player has just finished", async ({ page }) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("turn\nform 1\nmove n\nend");
  // The completion popup outranks the editor's own Enter; this walk is about the newline.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");

  // `end` was opened at the block's inner depth, because it was inside the block when the line
  // began. Finishing it made it a closer, whose depth is the one outside the block - so the line
  // the player is leaving moves *left*, under its FORM, as well as being shouted.
  await expectOrders(page, /^TURN\n[ \u00a0]FORM 1\n[ \u00a0]{2}MOVE N\n[ \u00a0]END\n[ \u00a0]$/);
});

test("the caret lands on the new line after a dedent, not offset by the spaces removed", async ({
  page
}) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);

  // A line after the caret, so an anchor computed on the *old* document overshoots into text
  // instead of being clamped harmlessly at the end of the draft.
  await fillOrders(page, "endturn");
  await ordersInput(page).click();
  // A blank line above it, so the block typed next ends at a line of its own rather than running
  // straight into `endturn` and making one glued word of the two.
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+Home");
  await page.keyboard.type("turn\nform 1\nmove n\nend");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await page.keyboard.type("x");

  await expectOrders(
    page,
    /^TURN\n[ \u00a0]FORM 1\n[ \u00a0]{2}MOVE N\n[ \u00a0]END\n[ \u00a0]x\nendturn/
  );
});

test("with Order OCD on, one undo hands back the closer exactly as it was typed", async ({
  page
}) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);

  await fillOrders(page, "");
  await ordersInput(page).click();
  await page.keyboard.type("turn\nform 1\nmove n\nend");
  await page.keyboard.press("Escape");
  // Clear of the half-second window history groups a run of typing under.
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await expectOrders(page, /[ \u00a0]END\n[ \u00a0]$/);

  // The newline, the shout and the dedent are one transaction, so one press gives back the line
  // lowercase and at the indentation it was typed at.
  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^TURN\n[ \u00a0]FORM 1\n[ \u00a0]{2}MOVE N\n[ \u00a0]{2}end$/);
});

/**
 * The fixture that carries no orders template at all, and a unit it therefore never listed.
 *
 * Before ah-0gs8 this unit could not be ordered: the editor refused every unit in this report,
 * because the document it was editing was empty. The template is a convenience, not a permission
 * list (`rules/reportformat`), so the block is written on the first keystroke instead.
 */
test("a unit the report's template never listed can still be ordered", async ({ page }) => {
  await loadReport(page, "No template", readReport("g7f62t20"), "regions");

  await selectHex(page, "1:43,81");
  await selectUnit(page, "1656");

  await expect(page.getByTestId("orders-locked")).toHaveCount(0);
  await expect(ordersInput(page)).toBeVisible();

  await fillOrders(page, "buy 1 humn\nstudy forc");

  await expectOrders(page, /study forc/);
  await expect(page.getByTestId("orders-status")).toContainText("0 errors");
});

/**
 * A unit this month's `FORM` orders create edits its own orders, inside the `FORM` that makes it
 * (`ah-ty3s.1`, decisions A1, B1 and D1).
 *
 * The recipe is `workspace.spec.ts`'s: 18642 CLAIMs, FORMs and BUYs, which is what produces a
 * `new-1` row at all - `rules/form` dissolves a formed unit that gains nobody, and the hex's
 * shared purse (`rules/share`) is what pays for the recruit.
 *
 * The whole point is that this can only be seen here: the pane, the table and the document meet
 * inside `AppShell`, and `packages/shared` has no jsdom (`ah-nass`).
 */
test("a unit formed this month edits its own orders inside the FORM that creates it", async ({
  page
}) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@study obse\nCLAIM 200\nFORM 1\nBUY 1 HDWA\nEND\n");

  const formedRow = page.getByTestId("unit-row-new-1");
  await expect(formedRow).toBeVisible();
  // Decision D1: the Id cell names the row's own unit, so this click selects `new-1` itself.
  await formedRow.getByRole("button", { name: "unit new-1", exact: true }).click();

  // Decision A1: the pane says whose block the lines land in, and holds the FORM's own lines and
  // neither the `FORM` line nor its `END`.
  await expect(page.getByTestId("panel-orders")).toContainText("— new 1, in unit 18642's block");
  await expect(ordersInput(page)).toHaveAttribute("aria-label", "Orders for new 1");
  await expectOrders(page, /^BUY 1 HDWA$/);
  await expectOrdersNot(page, /FORM|END/);

  await fillOrders(page, "BUY 1 HDWA\n@work");

  // Decision B1: the creator's editor is unchanged and still shows the whole block, the new order
  // inside the `FORM`/`END` pair. Trimmed, because Order OCD re-indents from the top of whatever
  // editor last wrote the lines (`ah-ty3s.1`'s traps).
  await selectUnit(page, OWN_UNIT);
  await expect
    .poll(async () =>
      (await ordersText(page))
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "")
    )
    .toEqual(["@study obse", "CLAIM 200", "FORM 1", "BUY 1 HDWA", "@work", "END"]);

  // That the typing never invented a literal `unit new-1` block is `ordersDocument.test.ts`'s
  // "never invents a unit new-1 block": an editor shows one block, so no walk here can see the
  // whole document.
});

/**
 * A problem inside a FORM block is the formed unit's (`ah-ty3s.1`, F1), so the editor that wrote the
 * block shows its lines clean and its foot does not count them - but its FORM line carries a tag
 * saying what is wrong inside, which leads to the formed unit (`ah-j10j`,
 * docs/ui/ah-j10j-form-line-tag.html).
 */
test("a problem inside a FORM block tags the creator's FORM line and leads to the formed unit", async ({
  page
}) => {
  await openEditor(page);
  await fillOrders(page, "@study obse\nFORM 1\nWROK\nEND\n");

  const tag = page.getByTestId("orders-input").getByTestId("form-tag");
  await expect(tag).toHaveText("new 1: 1 error");
  await expect(tag).toHaveAttribute("data-severity", "error");
  // On a row of its own right under the FORM line (`ah-z27v`), and the tag's words are no part of
  // the orders.
  await expect
    .poll(() =>
      page
        .getByTestId("orders-input")
        .evaluate((root) => root.querySelector("[data-testid=form-tag-row]")?.previousElementSibling?.textContent ?? null)
    )
    .toMatch(/^[ \u00a0]*FORM 1$/);
  await expectOrders(page, /^@study obse\n[ \u00a0]*FORM 1\n[ \u00a0]*WROK\n[ \u00a0]*END/);
  // The creator's own counts and list are unchanged by it: the error is new 1's. (The creator does
  // carry a warning of its own here, on the FORM line, which is no business of this test.)
  await expect(page.getByTestId("orders-status-errors")).toHaveText("0 errors");
  await expect(page.getByTestId("orders-status-warnings")).toHaveText("1 warning");
  await expect(page.getByTestId("orders-diagnostic").filter({ hasText: "WROK" })).toHaveCount(0);

  await tag.hover();
  const hover = page.getByTestId("form-tag-hover");
  await expect(hover).toBeVisible();
  await expect(hover.locator("b")).toHaveText("new 1");
  await expect(hover).toContainText("line 1 · ");
  await expect(hover).toContainText("Click to open new 1's orders");

  await tag.click();
  await expect(page.getByTestId("panel-orders")).toContainText("— new 1, in unit 18642's block");
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toBe("WROK");

  // Fixed in the formed unit's editor, the tag goes when the orders are next checked.
  await fillOrders(page, "@work");
  await selectUnit(page, OWN_UNIT);
  await expect(page.getByTestId("orders-input").getByTestId("form-tag")).toHaveCount(0);
  await expect(page.getByTestId("orders-input").getByTestId("form-tag-row")).toHaveCount(0);
});

/**
 * With Order OCD on, the creator's editor indents a FORM block's lines by one space. The formed
 * unit's own editor used to tidy that indent away as it opened, so a landing counted in the indented
 * text selected one character to the right (`ah-2zxh`); since ah-bdx8b nothing tidies on open and
 * both editors show the indented line, so this walk pins that the landing still selects exactly the
 * problem's words. The column shift itself is pinned in `orderEditor.test.ts`. Both ways onto the formed unit from its creator:
 * the FORM line's tag, and F8.
 */
test("landing in a formed unit from its creator selects the problem's words when Order OCD indents the FORM block", async ({
  page
}) => {
  await openEditor(page);
  await enableOrderOcd(page);
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@study obse\nFORM 1\n WROK\nEND\n");
  await expectOrders(page, /^@study obse\nFORM 1\n[ \u00a0]WROK\nEND/);

  const tag = page.getByTestId("orders-input").getByTestId("form-tag");
  await expect(tag).toHaveText("new 1: 1 error");
  await tag.click();
  await expect(page.getByTestId("panel-orders")).toContainText("— new 1, in unit 18642's block");
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toBe("WROK");

  // The walk still stands on new 1's stop, so Shift-F8 steps back to the creator's own FORM-line
  // warning - its block still indented - and F8 then lands in new 1 from there.
  await ordersInput(page).click();
  await page.keyboard.press("Shift+F8");
  await expect(page.getByTestId("panel-orders")).toContainText(`— unit ${OWN_UNIT}`);
  await expectOrders(page, /^@study obse\nFORM 1\n[ \u00a0]WROK\nEND/i);
  await page.keyboard.press("F8");
  await expect(page.getByTestId("panel-orders")).toContainText("— new 1, in unit 18642's block");
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString() ?? ""))
    .toBe("WROK");
});

/**
 * The tag sits on a row of its own directly beneath its FORM line (`ah-z27v`,
 * docs/ui/ah-z27v-form-tag-row.html), short line or long: it never scrolls sideways with the text,
 * so a long note typed after `FORM 1` cannot push it out of view, and Enter at the end of the FORM
 * line opens the new line below the FORM line rather than taking the row with it.
 */
test("a FORM line's tag sits on a row of its own beneath the FORM line, through a long line and through Enter", async ({
  page
}) => {
  await openEditor(page);
  const input = page.getByTestId("orders-input");
  const tag = input.getByTestId("form-tag");
  /** The text of the line just above the tag row: always the FORM line. */
  const lineAboveRow = () =>
    input.evaluate((root) => root.querySelector("[data-testid=form-tag-row]")?.previousElementSibling?.textContent ?? null);

  // Short: on its own row all the same, even with room beside the text.
  await fillOrders(page, "FORM 1\nWROK\nEND\n");
  await expect(tag).toHaveText("new 1: 1 error");
  await expect(input.getByTestId("form-tag-row")).toContainText("↳");
  expect(await lineAboveRow()).toMatch(/^[ \u00a0]*FORM 1$/);

  // Long, with the caret at its end: the editor scrolls to follow it, and the tag stays whole.
  const comment = "; " + "a long note about this new unit ".repeat(6);
  await fillOrders(page, `FORM 1 ${comment}\nWROK\nEND\n`);
  await expect(tag).toHaveText("new 1: 1 error");
  await input.locator(".cm-line").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("End");
  const scroller = input.locator(".cm-scroller");
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const view = (await scroller.boundingBox())!;
  const box = (await tag.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(view.x);
  expect(box.x + box.width).toBeLessThanOrEqual(view.x + view.width);
  // Still one visual line, as ah-j10j agreed.
  const formBox = (await input.locator(".cm-line", { hasText: "FORM 1" }).boundingBox())!;
  const otherBox = (await input.locator(".cm-line", { hasText: "WROK" }).boundingBox())!;
  expect(formBox.height).toBeLessThan(otherBox.height * 1.5);

  // Enter at the end of a short FORM line: read at once, before the next check could put it back.
  await fillOrders(page, "FORM 1\nWROK\nEND\n");
  await expect(tag).toHaveText("new 1: 1 error");
  await input.locator(".cm-line").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  expect(await lineAboveRow()).toMatch(/^[ \u00a0]*FORM 1$/);
});

/**
 * The tag row is not a line of orders (`ah-z27v`): the caret steps from the FORM line straight to
 * the next order, a copy across it carries only the orders, only the tag itself opens the formed
 * unit, and the hover box opens beneath the tag.
 */
test("a FORM line's tag row is not a line of orders", async ({ page }) => {
  await openEditor(page);
  await fillOrders(page, "FORM 1\nWROK\nEND\n");
  const input = page.getByTestId("orders-input");
  const tag = input.getByTestId("form-tag");
  await expect(tag).toHaveText("new 1: 1 error");

  const caretLine = () =>
    page.evaluate(() => {
      const node = window.getSelection()?.anchorNode;
      const element = node instanceof Element ? node : node?.parentElement;
      return element?.closest(".cm-line")?.textContent ?? null;
    });
  await input.locator(".cm-line").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown");
  await expect.poll(caretLine).toMatch(/WROK/);
  await page.keyboard.press("ArrowUp");
  await expect.poll(caretLine).toMatch(/FORM 1/);

  // A proxy for a copy (CodeMirror copies from the document, which never holds the tag): the
  // selection a person sees across the row shows only the orders.
  await page.keyboard.press("ControlOrMeta+a");
  const copied = await page.evaluate(() => window.getSelection()?.toString() ?? "");
  expect(copied).toMatch(/FORM 1/);
  expect(copied).not.toMatch(/new 1|↳/);

  // The arrow is a mark, not a way in: the panel stays on the creator.
  await input.locator(".cm-content").evaluate((element) => (element as HTMLElement).blur());
  await input.locator(".cm-form-tag-arrow").click();
  await expect(page.getByTestId("panel-orders")).not.toContainText("— new 1");
  // ...and the click is the editor's, as between lines: it keeps focus and puts the caret on an
  // order line rather than being swallowed by the row.
  await expect(input.locator(".cm-editor")).toHaveClass(/cm-focused/);
  await expect.poll(caretLine).toMatch(/FORM 1|WROK/);

  await tag.hover();
  const hover = page.getByTestId("form-tag-hover");
  await expect(hover).toBeVisible();
  const tagBox = (await tag.boundingBox())!;
  const hoverBox = (await hover.boundingBox())!;
  expect(hoverBox.y).toBeGreaterThanOrEqual(tagBox.y + tagBox.height - 1);
});

/**
 * A `FORM` that recruits nobody keeps its row, marked as dissolving (`ah-ty3s.3`, decision K2).
 *
 * The negative of the walk above: the same recipe with `CLAIM 200` dropped, so the hex's shared
 * purse (`rules/share`) cannot pay for the recruit, no recruit is gained and `rules/form`
 * dissolves the unit. The row stays all the same, so `new 1` never disappears from under a player
 * working on it, and it says why.
 */
test("a formed unit that recruits nobody keeps its row, marked as dissolving", async ({ page }) => {
  await loadReport(page);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, "@study obse\nFORM 1\nBUY 1 HDWA\nEND\n");

  const formedRow = page.getByTestId("unit-row-new-1");
  await expect(formedRow).toBeVisible();
  await expect(formedRow).toHaveAttribute("data-preview-dissolving", "true");
  await expect(formedRow).toContainText("dissolves — no recruits");
  // The Silver column shows no month end for a unit that will not exist (decision S1).
  await expect(formedRow.getByTestId("unit-silver-new-1")).toHaveCount(0);
  // Decision S1: an em dash, not an empty cell and not a figure. This is the one place the real
  // silver forecast and the real cell meet - the unit tests stub `getSilver`.
  await expect(formedRow.locator("td").last()).toContainText("—");
  await expect(formedRow.locator("td").last()).not.toHaveText(/\d/);

  // Pay for the recruit, and the row reads like any other new unit.
  await fillOrders(page, "@study obse\nCLAIM 200\nFORM 1\nBUY 1 HDWA\nEND\n");

  await expect(formedRow).toHaveAttribute("data-preview-formed", "true");
  await expect(formedRow).not.toContainText("dissolves — no recruits");
  await expect(formedRow.locator("td").last()).toHaveText(/\d/);
});

/**
 * ah-nup4: the editor keeps its room when the problem list appears.
 *
 * The list used to keep its full height and leave the editor about a line and a half, with the line
 * just typed scrolled out of sight. Now the editor holds three lines at the panel's smallest height,
 * the list shrinks to one row and scrolls, and a dim "N more ↓" counts what it is hiding
 * (docs/ui/ah-nup4-orders-room.html). Geometry, so only a real browser can say it holds.
 */
const FIVE_PROBLEMS = "AVOID 1\nAVOID 0\nAVOID 1\nWROK\nWROK\nWROK\nWROK\nWROK";

/** Drag the unit/orders split far down, so the orders panel clamps to its smallest height. */
async function shrinkOrders(page: Page) {
  await waitForStableHeight(page, "orders");
  const grip = (await page.getByTestId("panel-splitter").boundingBox())!;
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y + 1000, { steps: 5 });
  await page.mouse.up();
  // 9.4375rem, `ORDERS_MIN_REM` (ah-8zbc).
  await expect.poll(async () => (await boxOf(page, "orders")).height).toBeCloseTo(151, 0);
}

/** What the editor and the list each show, in pixels, and whether the panel body overflows. */
async function ordersRoom(page: Page) {
  return page.getByTestId("panel-orders").evaluate((panel) => {
    const scroller = panel.querySelector<HTMLElement>(".cm-scroller")!;
    const line = panel.querySelector<HTMLElement>(".cm-line")!;
    const list = panel.querySelector<HTMLElement>('[data-testid="orders-diagnostics"]');
    const row = list?.querySelector<HTMLElement>("li") ?? null;
    const body = panel.querySelector<HTMLElement>('[data-testid="orders-status"]')!.parentElement!
      .parentElement!;
    return {
      editorLines: scroller.clientHeight / line.getBoundingClientRect().height,
      listHeight: list?.clientHeight ?? 0,
      rowHeight: row?.getBoundingClientRect().height ?? 0,
      bodyOverflow: body.scrollHeight - body.clientHeight
    };
  });
}

/** Whether `inner` lies wholly inside `outer`, give or take a pixel of rounding. */
async function within(inner: ReturnType<Page["locator"]>, outer: ReturnType<Page["locator"]>) {
  const a = await inner.boundingBox();
  const b = await outer.boundingBox();
  return a !== null && b !== null && a.y >= b.y - 1 && a.y + a.height <= b.y + b.height + 1;
}

test("at its smallest height the orders panel keeps three editor lines and one problem row", async ({
  page
}) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);

  await fillOrders(page, FIVE_PROBLEMS);
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(5);

  await expect.poll(async () => (await ordersRoom(page)).editorLines).toBeGreaterThanOrEqual(2.98);
  const room = await ordersRoom(page);
  expect(room.listHeight).toBeGreaterThanOrEqual(room.rowHeight - 0.5);
  expect(room.bodyOverflow, "the panel body itself must not scroll").toBeLessThanOrEqual(0);
});

/**
 * ah-sgvo: the status line never wraps, so ah-nup4's promise holds whatever it says. With "N
 * elsewhere" showing it used to wrap to three lines in the right rail and push the one guaranteed
 * problem row out of the panel (docs/ui/ah-sgvo-status-one-line.html).
 */
async function withProblemsElsewhere(page: Page) {
  // The bead's own window: its 348 px right rail is where the line used to wrap.
  await page.setViewportSize({ width: 1400, height: 813 });
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);
  await selectHex(page, "1:26,52");
  await selectUnit(page, OTHER_OWN_UNIT);
  await fillOrders(page, "WROK");
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, FIVE_PROBLEMS);
  await saveNow(page);
  await expect(page.getByTestId("orders-status-elsewhere")).toHaveText("1 elsewhere");
  await expect(page.getByTestId("orders-status-save")).toHaveText(/saved \d/u);
}

/** Each piece of the status line: its full width, the width it is given, and its tooltip. */
async function statusPieces(page: Page) {
  return page.getByTestId("orders-status").evaluate((status) => {
    const piece = (name: string) => {
      const element = status.querySelector<HTMLElement>(`[data-testid="orders-status-${name}"]`)!;
      return {
        full: element.scrollWidth,
        shown: element.clientWidth,
        title: element.getAttribute("title")
      };
    };
    const errors = status.querySelector<HTMLElement>('[data-testid="orders-status-errors"]')!;
    return {
      errors: piece("errors"),
      warnings: piece("warnings"),
      elsewhere: piece("elsewhere"),
      save: piece("save"),
      /** More than one line's worth means the line wrapped. */
      wrapped: status.getBoundingClientRect().height >= 2 * errors.getBoundingClientRect().height
    };
  });
}

/** Constrains the status line to `width` pixels, as a narrow rail or a large text size would. */
async function squeezeStatus(page: Page, width: number) {
  await page.getByTestId("orders-status").evaluate((status, px) => {
    status.style.width = `${px}px`;
  }, width);
}

test("with problems elsewhere the smallest orders panel keeps one status line, three editor lines and one problem row", async ({
  page
}) => {
  await withProblemsElsewhere(page);

  await expect.poll(async () => (await ordersRoom(page)).editorLines).toBeGreaterThanOrEqual(2.98);
  const room = await ordersRoom(page);
  expect(room.listHeight).toBeGreaterThanOrEqual(room.rowHeight - 0.5);
  expect(room.bodyOverflow, "the panel body itself must not scroll").toBeLessThanOrEqual(0);
  const pieces = await statusPieces(page);
  expect(pieces.wrapped).toBe(false);
  // The case is reached: at the rail's own width the line does not fit, and the save notice is
  // what gave way - cut, with its full text on hover.
  const saveText = (await page.getByTestId("orders-status-save").textContent())!;
  await expect.poll(async () => (await statusPieces(page)).save.title).toBe(saveText);
  expect(pieces.elsewhere.title).toBeNull();
});

test("a narrow status line cuts the save notice to … before the elsewhere count, and never the counts", async ({
  page
}) => {
  await withProblemsElsewhere(page);
  const natural = await statusPieces(page);
  const saveText = (await page.getByTestId("orders-status-save").textContent())!;
  // errors | warnings | elsewhere | spacer | save, `gap-3` between each.
  const gaps = 4 * 12;
  const counts = natural.errors.full + natural.warnings.full + gaps;

  // Wide enough for everything: shown whole, no tooltip anywhere.
  await squeezeStatus(page, counts + natural.elsewhere.full + natural.save.full + 20);
  await expect.poll(async () => (await statusPieces(page)).save.title).toBeNull();
  let pieces = await statusPieces(page);
  expect(pieces.elsewhere.title).toBeNull();

  // Room for the counts and a sliver of the save notice: only the save notice gives way.
  await squeezeStatus(page, counts + natural.elsewhere.full + 30);
  await expect.poll(async () => (await statusPieces(page)).save.title).toBe(saveText);
  pieces = await statusPieces(page);
  expect(pieces.save.shown).toBeLessThan(pieces.save.full);
  expect(pieces.elsewhere.shown).toBeGreaterThanOrEqual(pieces.elsewhere.full);
  expect(pieces.elsewhere.title).toBeNull();
  expect(pieces.wrapped).toBe(false);

  // Narrower still: the save notice is down to "…", and the elsewhere count is cut too.
  await squeezeStatus(page, counts + 12 + 20);
  await expect.poll(async () => (await statusPieces(page)).elsewhere.title).toBe("1 elsewhere");
  pieces = await statusPieces(page);
  expect(pieces.elsewhere.shown).toBeLessThan(pieces.elsewhere.full);
  expect(pieces.save.title).toBe(saveText);
  expect(pieces.save.shown).toBeLessThanOrEqual(13);
  expect(pieces.wrapped).toBe(false);

  // The error and warning counts are never shortened.
  expect(pieces.errors.shown).toBeGreaterThanOrEqual(pieces.errors.full);
  expect(pieces.warnings.shown).toBeGreaterThanOrEqual(pieces.warnings.full);
  expect(pieces.errors.title).toBeNull();
  expect(pieces.warnings.title).toBeNull();

  // Room again: the line re-fits at once, and what now fits is shown whole, without a tooltip.
  await squeezeStatus(page, counts + natural.elsewhere.full + natural.save.full + 20);
  await expect.poll(async () => (await statusPieces(page)).save.title).toBeNull();
  await expect.poll(async () => (await statusPieces(page)).elsewhere.title).toBeNull();
});

test("the line just typed stays visible when its warning list appears", async ({ page }) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);

  await fillOrders(page, "AVOID 1\nAVOID 0\nAVOID 1\nAVOID 0\nAVOID 1");
  await expect(page.getByTestId("orders-diagnostics")).toHaveCount(0);
  await ordersInput(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("WROK");

  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(1);
  const typed = page.getByTestId("orders-input").locator(".cm-line", { hasText: "WROK" });
  const scroller = page.getByTestId("orders-input").locator(".cm-scroller");
  await expect.poll(() => within(typed, scroller)).toBe(true);
});

/**
 * The count at the default rail and the smallest panel, out of five rows. The list holds two lines:
 * where a row wraps onto two (macOS's fonts) one row fills it and four are below; where it stays on
 * one (CI's Linux fonts) the second row starts on screen, and a row whose start is on screen is not
 * "more" (ah-txyp), so three are. The narrow-rail tests below pin the rule exactly.
 */
const DEFAULT_RAIL_MORE = /^[34] more ↓$/;

test("a problem list with more rows than fit says how many are below, until scrolled to the end", async ({
  page
}) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);

  await fillOrders(page, FIVE_PROBLEMS);
  const more = page.getByTestId("orders-diagnostics-more");
  await expect(more).toHaveText(DEFAULT_RAIL_MORE);

  await page.getByTestId("orders-diagnostics").evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  await expect(more).toHaveCount(0);
});

/**
 * ah-8zbc: the count sits over room every row leaves for it, never over text
 * (docs/ui/ah-8zbc-count-room.html). Everything the visible row draws - its line, a quoted token
 * where the check has one, and the message - is measured glyph box by glyph box, since a wrapped
 * message is several boxes.
 */
const FIVE_WROK = "WROK\nWROK\nWROK\nWROK\nWROK";

/** The right edge of the first row's text, as drawn, and the left edge of the count. */
async function textBesideCount(page: Page) {
  return page.getByTestId("orders-diagnostics-room").evaluate((room) => {
    const row = room.querySelector<HTMLElement>('[data-testid="orders-diagnostic"]')!;
    const count = room.querySelector<HTMLElement>('[data-testid="orders-diagnostics-more"]')!;
    const range = document.createRange();
    range.selectNodeContents(row);
    const boxes = Array.from(range.getClientRects()).filter((box) => box.width > 0);
    const rowBox = row.getBoundingClientRect();
    return {
      text: row.textContent,
      textRight: Math.max(...boxes.map((box) => box.right)),
      countLeft: count.getBoundingClientRect().left,
      // Where the room every row keeps for the count begins, whether or not the count shows.
      roomLeft: rowBox.right - parseFloat(getComputedStyle(row).paddingRight)
    };
  });
}

test("the hidden-row count never covers the visible row's text", async ({ page }) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);

  await fillOrders(page, FIVE_WROK);
  await expect(page.getByTestId("orders-diagnostics-more")).toHaveText(DEFAULT_RAIL_MORE);
  const first = page.getByTestId("orders-diagnostic").first();
  await expect(first).toContainText("line 1");
  await expect(first).toContainText("unknown order command: WROK");

  const drawn = await textBesideCount(page);
  expect(drawn.textRight, `"${drawn.text}" runs under the count`).toBeLessThanOrEqual(drawn.countLeft);
});

test("the problem rows do not re-wrap when the hidden-row count disappears", async ({ page }) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);

  await fillOrders(page, FIVE_WROK);
  const more = page.getByTestId("orders-diagnostics-more");
  await expect(more).toHaveText(DEFAULT_RAIL_MORE);
  const rowHeights = () =>
    page
      .getByTestId("orders-diagnostic")
      .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  const before = await rowHeights();

  await page.getByTestId("orders-diagnostics").evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  await expect(more).toHaveCount(0);
  expect(await rowHeights()).toEqual(before);
});

/**
 * Drag the right rail down to its 12rem floor: narrow enough that the acceptance row wraps well past
 * two lines whatever font the platform draws it in (CI's Linux fonts wrap it less than macOS's).
 */
async function narrowRightRail(page: Page) {
  const overlay = page.locator('[data-map-overlay="right"]');
  const grip = (await page.getByTestId("rail-splitter-right").boundingBox())!;
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  // The right rail shrinks when the pointer moves away from the map, i.e. to the right.
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 1000, start.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await overlay.boundingBox())!.width).toBeLessThan(200);
}

/**
 * ah-mzuw: at the rail's narrowest the row's fixed columns used to be wider than the room left
 * beside the count, and the count was drawn over the text. The row now flows as one run of text
 * (docs/ui/ah-mzuw-narrow-a.html), so it wraps before the room at every width.
 */
test("at the narrowest right rail the hidden-row count never covers the visible row's text", async ({
  page
}) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await narrowRightRail(page);
  await shrinkOrders(page);

  await fillOrders(page, FIVE_WROK);
  await expect(page.getByTestId("orders-diagnostics-more")).toHaveText("4 more ↓");

  const drawn = await textBesideCount(page);
  expect(drawn.text).toContain("unknown order command: WROK");
  expect(drawn.textRight, `"${drawn.text}" runs under the count`).toBeLessThanOrEqual(drawn.countLeft);
  expect(drawn.textRight, `"${drawn.text}" runs into the count's room`).toBeLessThanOrEqual(drawn.roomLeft + 0.5);
});

/**
 * ah-mzuw: a quoted order word longer than the row wraps inside its chip, whole, and the message's
 * own copy of it breaks mid-word - neither runs into the count's room
 * (docs/ui/ah-mzuw-long-word-a.html). Boxes and `textContent` only: WebKit's driver reads clipped
 * text as empty.
 */
test("a quoted order word longer than the row wraps inside its chip, never under the count", async ({
  page
}) => {
  const word = "XYZZYPLUGHXYZZYPLUGHXYZZYPLUGHXYZZYPLUGH";
  await onlyChecks(page, []);
  await openEditor(page);
  await narrowRightRail(page);
  await shrinkOrders(page);

  await fillOrders(page, Array.from({ length: 5 }, () => `${word} 1`).join("\n"));
  await expect(page.getByTestId("orders-diagnostics-more")).toHaveText("4 more ↓");

  const chip = await page
    .getByTestId("orders-diagnostic")
    .first()
    .getByTestId("orders-diagnostic-token")
    .evaluate((code) => ({
      text: code.textContent,
      lines: code.getClientRects().length
    }));
  expect(chip.text, "the quoted word is never cut short").toBe(word);
  expect(chip.lines, "the chip wraps inside itself").toBeGreaterThan(1);

  const drawn = await textBesideCount(page);
  expect(drawn.textRight, `"${drawn.text}" runs under the count`).toBeLessThanOrEqual(drawn.countLeft);
  expect(drawn.textRight, `"${drawn.text}" runs into the count's room`).toBeLessThanOrEqual(drawn.roomLeft + 0.5);
});

/**
 * ah-8zbc: the smallest panel holds a row of up to two lines; a longer one shows two and scrolls
 * inside the list, and the panel keeps its height (docs/ui/ah-8zbc-long-row.html). Boxes only, never
 * the clipped row's text - WebKit's driver reads clipped text as empty.
 */
test("at the smallest panel a row of three lines or more shows two and scrolls, and the panel does not grow", async ({
  page
}) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await narrowRightRail(page);
  await shrinkOrders(page);

  await fillOrders(page, FIVE_WROK);
  // Four: the first row is partly shown, and a row whose start is on screen is not "more"
  // (ah-txyp, `rowsBelow`).
  await expect(page.getByTestId("orders-diagnostics-more")).toHaveText("4 more ↓");
  const list = page.getByTestId("orders-diagnostics");
  const shape = () =>
    list.evaluate((element) => ({
      shown: element.clientHeight,
      lineHeight: parseFloat(getComputedStyle(element).lineHeight),
      firstRow: element.querySelector("li")!.getBoundingClientRect().height
    }));
  await expect.poll(async () => (await shape()).firstRow).toBeGreaterThan(40);

  const { shown, lineHeight, firstRow } = await shape();
  expect(firstRow / lineHeight, "the first row wraps onto three lines or more").toBeGreaterThan(2.5);
  expect(shown, "two lines of it are shown").toBeGreaterThanOrEqual(2 * lineHeight - 0.5);
  expect(shown, "and the rest is below, for the list to scroll to").toBeLessThan(firstRow);
  expect((await boxOf(page, "orders")).height).toBeCloseTo(151, 0);
  // The editor keeps its three lines, and the status line stays one line (ah-sgvo), so the body
  // holds all of it.
  const room = await ordersRoom(page);
  expect(room.editorLines).toBeGreaterThanOrEqual(2.98);
  expect(room.bodyOverflow, "the panel body itself must not scroll").toBeLessThanOrEqual(0);
});

/**
 * ah-txyp: a row whose start is on screen is not "more", however much of it wraps below the list's
 * bottom - one partly shown row and nothing after it shows no count.
 */
test("a single problem row that wraps past the list's bottom shows no hidden-row count", async ({ page }) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await narrowRightRail(page);
  await shrinkOrders(page);

  await fillOrders(page, "WROK");
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(1);
  const list = page.getByTestId("orders-diagnostics");
  // The row really is cut off, or this would prove nothing.
  await expect
    .poll(() => list.evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(1);
  await expect(page.getByTestId("orders-diagnostics-more")).toHaveCount(0);
});

test("in a tall orders panel a long problem list is capped and the editor keeps the rest", async ({
  page
}) => {
  // The pinned 1280x720 window leaves the default panel near its minimum; a taller one gives it the
  // 19rem it is pinned at.
  await page.setViewportSize({ width: 1280, height: 1100 });
  await onlyChecks(page, []);
  await openEditor(page);
  await waitForStableHeight(page, "orders");
  await expect.poll(async () => (await boxOf(page, "orders")).height).toBeGreaterThanOrEqual(300);

  await fillOrders(page, FIVE_PROBLEMS);
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(5);
  await expect.poll(async () => (await ordersRoom(page)).editorLines).toBeGreaterThanOrEqual(5);
  // `max-h-20`, the list's height before ah-nup4.
  expect((await ordersRoom(page)).listHeight).toBeLessThanOrEqual(80);
});

test("walking the problems scrolls the list to the walked row", async ({ page }) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);

  await fillOrders(page, FIVE_PROBLEMS);
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(5);
  await ordersInput(page).click();
  for (let step = 0; step < 5; step++) {
    await page.keyboard.press("F8");
  }
  await expect(page.getByTestId("walk-position")).toHaveAttribute("data-position", "5/5");

  const last = page.getByTestId("orders-diagnostic").last();
  await expect.poll(() => within(last, page.getByTestId("orders-diagnostics"))).toBe(true);
});

test("another unit's problem list starts at the top", async ({ page }) => {
  await onlyChecks(page, []);
  await openEditor(page);
  await shrinkOrders(page);

  // Both units get problems first, so the list stays on screen across the switch below - only the
  // reset can bring it back to the top, not the list going away and coming back.
  await selectHex(page, "1:26,52");
  await selectUnit(page, OTHER_OWN_UNIT);
  await fillOrders(page, FIVE_PROBLEMS);
  await selectHex(page, "1:7,53");
  await selectUnit(page, OWN_UNIT);
  await fillOrders(page, FIVE_PROBLEMS);
  const list = page.getByTestId("orders-diagnostics");
  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

  await selectHex(page, "1:26,52");
  await selectUnit(page, OTHER_OWN_UNIT);

  await expect(page.getByTestId("panel-orders")).toContainText(`unit ${OTHER_OWN_UNIT}`);
  await expect(page.getByTestId("orders-diagnostic")).toHaveCount(5);
  expect(await list.evaluate((element) => element.scrollTop)).toBe(0);
});

/** The bead's repro orders (`ah-zjcj`), on a fresh game from `g5-f21-t24`. */
async function landingHexShortfall(page: Page) {
  await loadReport(
    page,
    "Landing hex smoke",
    readReport("g5f21t24"),
    "regions"
  );

  await selectHex(page, "1:36,44");
  await selectUnit(page, "10575");
  await fillOrders(page, "sail se ne\nSHARE 0");
  await selectHex(page, "1:38,44");
  await selectUnit(page, "9508");
  await fillOrders(page, "@study sail\nGIVE 9579 650 SILV");
  await selectUnit(page, "9579");
  await fillOrders(page, "@produce fish\n@transport 8333 all fish\nSHARE 0");
}

/** 10594's STUDY marker, hovered, and its tooltip's button. */
async function landingHexButton(page: Page) {
  await selectHex(page, "1:36,44");
  await selectUnit(page, "10594");
  await expectOrders(page, /study fish/);

  // The marker underlines the STUDY keyword, the one warning on this unit's block.
  const marked = page.getByTestId("orders-input").locator(".cm-lintRange-warning", {
    hasText: "study"
  });
  await expect(marked).toHaveCount(1);
  await marked.hover();
  // CodeMirror names an action "Action: <name>." for assistive technology; the words a person
  // reads are the button's text.
  const button = page.locator(".cm-tooltip-lint .cm-diagnosticAction");
  return button;
}

/**
 * `ah-zjcj`: a sailing passenger whose STUDY the hex its fleet lands in refuses (`ah-1uja`) is
 * marked on its STUDY line naming that hex, and the tooltip's button goes there - not to the hex
 * on screen. The bead's own repro on `g5-f21-t24`: Drones (10575) sails 10594 from Lonthax
 * (36,44) to ocean (38,44), where 9508 gives its silver to 9579 and nothing there shares.
 */
test("Show problems on a passenger's landing-hex marker goes to that hex", async ({ page }) => {
  await landingHexShortfall(page);
  const button = await landingHexButton(page);
  await expect(button).toHaveText("Show problems in ocean (38,44)");
  await button.click();

  // The landing hex, selected as a pick from the map would select it, with a unit of ours.
  await expect(page.getByTestId("panel-region")).toContainText("(38,44)");
  await expect(page.getByRole("button", { name: "hex 1:38,44", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  await expect(page.getByTestId("panel-unit")).toContainText(/\(95(08|79)\)/);

  // Its Problems open, and the shortfall naming the passenger's STUDY flashed and focused.
  const flashed = page.getByTestId("region-problems").locator("[data-flash]");
  await expect(flashed).toHaveCount(1);
  await expect(flashed).toContainText("arriving by sea");
  await expect(flashed).toContainText("10594");
  await expect(flashed).toBeFocused();

  // The flash runs once and the line reads as normal again, keeping the keyboard where it is.
  await expect(flashed).not.toHaveClass(/region-problem-flash/);
  await expect(flashed).toBeFocused();

  // Leaving and coming back is an ordinary visit: nothing is marked or flashed again.
  await selectHex(page, "1:36,44");
  await selectHex(page, "1:38,44");
  await expect(page.getByTestId("region-problems")).toContainText("arriving by sea");
  await expect(flashed).toHaveCount(0);
});

/**
 * `ah-zjcj` review, finding 1: pressed while the Region panel is folded, the request is spent
 * then - the panel stays folded, as today's "Show problems" leaves it - and no later visit to the
 * landing hex flashes its line or takes the keyboard.
 */
test("a landing-hex jump made with the Region panel folded never flashes later", async ({
  page
}) => {
  await landingHexShortfall(page);
  const region = page.getByTestId("panel-region");
  await region.getByRole("button", { expanded: true }).click();
  await expect(region).toHaveAttribute("data-collapsed", "true");

  await (await landingHexButton(page)).click();
  await expect(region).toContainText("(38,44)");
  await expect(region).toHaveAttribute("data-collapsed", "true");

  await selectHex(page, "1:36,44");
  await region.getByRole("button", { expanded: false }).click();
  await expect(region).toHaveAttribute("data-collapsed", "false");
  await selectHex(page, "1:38,44");
  await expect(page.getByTestId("region-problems")).toContainText("arriving by sea");
  await expect(page.getByTestId("region-problems").locator("[data-flash]")).toHaveCount(0);
});

/**
 * `ah-vs4tp`: an unquoted DESCRIBE of several words is warned, only the dropped words underlined,
 * and the hover box's "Add quotes" - reached from the keyboard like any of its buttons - rewrites
 * the line in one undoable step.
 */
test("Add quotes mends a description the game would cut to its first word", async ({ page }) => {
  await openEditor(page);
  await fillOrders(page, "DESCRIBE UNIT Outlaw of Sherwood");

  const marked = page.getByTestId("orders-input").locator(".cm-lintRange-warning", {
    hasText: "of Sherwood"
  });
  await expect(marked).toHaveCount(1);
  await expect(page.getByTestId("orders-diagnostics")).toContainText(
    "only “Outlaw” will be kept: a description of more than one word needs double quotes"
  );
  await marked.hover();
  const button = page.locator(".cm-tooltip-lint .cm-diagnosticAction");
  await expect(button).toHaveText("Add quotes");
  await button.focus();
  await button.press("Enter");

  await expectOrders(page, /^DESCRIBE UNIT "Outlaw of Sherwood"\n?$/);
  await expect(page.getByTestId("orders-input").locator(".cm-lintRange-warning")).toHaveCount(0);
  await expect(page.getByTestId("orders-diagnostics")).not.toContainText("will be kept");

  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^DESCRIBE UNIT Outlaw of Sherwood\n?$/);
});

/**
 * `ah-vs4tp`: a DESCRIBE whose quote is never closed stays the blocking error it always was, says
 * what the game will do, and "Close the quote" closes it before the player's comment.
 */
test("Close the quote mends a description the game would clear", async ({ page }) => {
  await openEditor(page);
  await fillOrders(page, 'DESCRIBE UNIT "Outlaw of Sherwood ; my note');

  const marked = page.getByTestId("orders-input").locator(".cm-lintRange-error", {
    hasText: "Outlaw of Sherwood"
  });
  await expect(marked).toHaveCount(1);
  await expect(page.getByTestId("orders-diagnostics")).toContainText(
    "the closing double quote is missing, so the description will be cleared"
  );
  // Still the error it always was, counted in the error total.
  await expect(page.getByTestId("orders-status")).toContainText(/^1 error(?!s)/);

  await marked.hover();
  const button = page.locator(".cm-tooltip-lint .cm-diagnosticAction");
  await expect(button).toHaveText("Close the quote");
  await button.focus();
  await button.press("Enter");

  await expectOrders(page, /^DESCRIBE UNIT "Outlaw of Sherwood" ; my note\n?$/);
  await expect(page.getByTestId("orders-input").locator(".cm-lintRange-error")).toHaveCount(0);
  await expect(page.getByTestId("orders-status")).toContainText("0 errors");

  await ordersInput(page).press("ControlOrMeta+z");
  await expectOrders(page, /^DESCRIBE UNIT "Outlaw of Sherwood ; my note\n?$/);
});
