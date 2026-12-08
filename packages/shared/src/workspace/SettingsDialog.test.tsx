import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { ADVISORY_CHECK_CODES } from "@atlantis/core-client";
import { resetSettingsStore, useSettingsStore } from "../settingsStore";
import { BOOLEAN_SETTINGS, BOOLEAN_SETTING_KEYS } from "../booleanSettings";
import { renderWithStoreState, restoreStoresForTest } from "../testing/storeState";
import { RULESETS } from "../rulesets";
import { COLUMN_LABELS, HIDEABLE_COLUMNS, allColumnsShown } from "../unitTable";
import { useWorkspaceStore } from "../workspaceStore";
import { UNSUPPORTED_UPDATES } from "./appUpdate";
import type { AppUpdateControl } from "./appUpdate";
import { mapCommitOf } from "../mapShape";
import {
  About,
  ColumnSettings,
  GlobalSettings,
  SettingsDialog,
  WARNING_GROUPS,
  WarningSettings
} from "./SettingsDialog";

/** A ruleset check that finds nothing missing; these tests are not about the ruleset control. */
const NO_GAPS_CHECK = async () => ({ totalTurns: 0, affectedTurns: [], groups: [], count: 0 });

/**
 * `ah-v9p2`. The titles and descriptions are user-facing copy and stay here, but a code that has no
 * entry at all is a gap nothing used to notice: the dialog simply did not offer a toggle for it.
 * A typo was already caught by `AdvisoryCheckCode`; an omission was not.
 */
describe("the warnings tab's coverage of the core's codes", () => {
  it("lists every advisory check code exactly once", () => {
    const listed = WARNING_GROUPS.flatMap((group) => group.entries.map((entry) => entry.code));

    expect([...listed].sort()).toEqual([...ADVISORY_CHECK_CODES].sort());
    expect(listed.length).toBe(new Set(listed).size);
  });

  /**
   * `ah-qwz7`. The words and the position are the navigator's decision, so they are pinned rather
   * than left to the next edit of this list: the entry sits in Orders, immediately after the
   * finding it is nearest in kind.
   */
  it("offers the self-transfer advisory next to the faction rule", () => {
    const orders = WARNING_GROUPS.find((group) => group.heading === "Orders");
    if (!orders) {
      throw new Error("the Orders group is missing");
    }
    const at = orders.entries.findIndex((entry) => entry.code === "transfer-to-itself");
    expect(orders.entries[at - 1]?.title).toBe("Taking from another faction");
    expect(orders.entries[at]).toEqual({
      code: "transfer-to-itself",
      title: "Transfers a unit writes to itself",
      description: "A GIVE or TAKE naming the unit that wrote it, which the game will refuse."
    });
  });

  /**
   * `ah-pfa0`. The words and the position are the navigator's decision: Resources, immediately
   * after "Promised more than the region has", on by default like every other entry.
   */
  it("offers the work-earns-nothing advisory right after the region-pool one", () => {
    const resources = WARNING_GROUPS.find((group) => group.heading === "Resources");
    if (!resources) {
      throw new Error("the Resources group is missing");
    }
    const at = resources.entries.findIndex((entry) => entry.code === "work-earns-nothing");
    expect(resources.entries[at - 1]?.code).toBe("region-pool-oversubscribed");
    expect(resources.entries[at]).toEqual({
      code: "work-earns-nothing",
      title: "Work that earns nothing",
      description: "A WORK order in a region that pays no wages, such as the open sea."
    });
  });

  /**
   * `ah-84b1`. The words and the position are the navigator's decision: Orders, immediately after
   * "Transfers a unit writes to itself", on by default like every other entry.
   */
  it("offers the shared-stock discard advisory right after the self-transfer one", () => {
    const orders = WARNING_GROUPS.find((group) => group.heading === "Orders");
    if (!orders) {
      throw new Error("the Orders group is missing");
    }
    const at = orders.entries.findIndex((entry) => entry.code === "discard-from-shared-stock");
    expect(orders.entries[at - 1]?.code).toBe("transfer-to-itself");
    expect(orders.entries[at]).toEqual({
      code: "discard-from-shared-stock",
      title: "Discards from shared stock",
      description:
        "A GIVE 0 that discards more than the unit holds, so the game throws away goods its sharing faction-mates hold."
    });
  });

  /**
   * `ah-vs4tp`. The words are the navigator's, from the bead's agreed experience; the place - last
   * in Orders, beside the other checks on what an order's text says - is the plan's.
   */
  it("offers the name-cut-short advisory last in the Orders group", () => {
    const orders = WARNING_GROUPS.find((group) => group.heading === "Orders");
    if (!orders) {
      throw new Error("the Orders group is missing");
    }
    expect(orders.entries[orders.entries.length - 1]).toEqual({
      code: "name-cut-short",
      title: "Names and descriptions the game will cut short",
      description:
        "A NAME or DESCRIBE order of several words without double quotes, so the game keeps only the first."
    });
  });

  /**
   * `ah-7ale.2.2.1`. The words, the heading and the position are the navigator's decision, recorded
   * in the family's agreed experience: a Transport group of its own, last, because no existing
   * group fits a shipment the game will not carry.
   */
  it("offers the transport advisory in a Transport group", () => {
    const transport = WARNING_GROUPS[WARNING_GROUPS.length - 1];

    expect(transport?.heading).toBe("Transport");
    expect(transport?.entries).toEqual([
      {
        code: "transport-out-of-reach",
        title: "Shipments the game will not carry",
        description: "A TRANSPORT order whose target is too far away, or too far to measure."
      }
    ]);
  });

  /**
   * `ah-egla`. Manipulation makes an apprentice, not a mage (data/MANI), but only a lone leader may
   * become one (rules/magic_apprentices), so the warning still covers it. The words are the
   * navigator's: they say what each skill makes, and stop calling manipulation magic. The code is
   * unchanged so a player's on/off choice carries over.
   */
  it("pins the lone-leader study row's words and place", () => {
    const studying = WARNING_GROUPS.find((group) => group.heading === "Studying/Teaching");
    if (!studying) {
      throw new Error("the Studying/Teaching group is missing");
    }
    const at = studying.entries.findIndex(
      (entry) => entry.code === "magic-study-needs-a-lone-leader"
    );
    expect(studying.entries[at - 1]?.code).toBe("magic-study-outside-building");
    expect(studying.entries[at]).toEqual({
      code: "magic-study-needs-a-lone-leader",
      title: "Study by a unit that cannot become a mage or apprentice",
      description:
        "A unit that is not one leader on its own ordered to begin force, pattern or spirit, which make a mage, or manipulation, which makes an apprentice."
    });
  });

  /**
   * The words and the position are the navigator's decision: a fourth row under Sailing, after the
   * land-to-land check it is nearest in kind, so either can be silenced on its own.
   */
  it("offers the neck-of-land check under Sailing", () => {
    const sailing = WARNING_GROUPS.find((group) => group.heading === "Sailing");
    if (!sailing) {
      throw new Error("the Sailing group is missing");
    }
    const at = sailing.entries.findIndex((entry) => entry.code === "sail-through-neck-of-land");
    expect(sailing.entries[at - 1]?.code).toBe("sail-between-land-hexes");
    expect(sailing.entries[at]?.title).toBe("Sailing through a neck of land");
    expect(sailing.entries[at]?.description).toBe(
      "A SAIL that crosses a land region in one month. A fleet may only leave by the side it entered or one beside it, unless there is a canal."
    );
  });
});

/**
 * `renderToStaticMarkup` runs with no `window`, so React's server branch reads the store's
 * `getInitialState()` rather than `getState()` - see `../testing/storeState.ts`, which is the one
 * place that trap is explained and worked around.
 */

/** The markup of one testid's tag, so an assertion about it cannot match a sibling's attribute. */
function tag(html: string, testid: string): string {
  const match = html.match(new RegExp(`<[^>]*data-testid="${testid}"[^>]*>`));
  if (!match) {
    throw new Error(`no element carries data-testid="${testid}"`);
  }

  return match[0];
}

describe("the Settings dialog width", () => {
  it("keeps every tab on one line when the viewport has room, without overflowing a narrow one", () => {
    const html = renderToStaticMarkup(
      <SettingsDialog
        platformLabel="Web"
        appUpdate={UNSUPPORTED_UPDATES}
        openExternal={() => undefined}
        game={null}
        busy={false}
        error={null}
        onChangeMapSizes={async () => true}
        onCheckRuleset={NO_GAPS_CHECK}
        onChangeRuleset={async () => undefined}
        onDismiss={() => {}}
      />
    );
    const panel = tag(html, "settings-panel");

    expect(panel).toContain("w-[40rem]");
    expect(panel).toContain("max-w-[94vw]");
    expect(panel).toContain("border-brass/60");
    expect(panel).toContain("shadow-xl");
    expect(html).toContain('class="mt-2 flex flex-wrap gap-1 rounded border border-edge bg-panel p-1"');
    expect(tag(html, "settings-tab-global")).toContain("border-brass bg-brass/10 text-brass");
  });
});

describe("the pane transparency setting", () => {
  afterEach(() => {
    restoreStoresForTest();
    resetSettingsStore();
  });

  it("shows the active theme's own value", () => {
    resetSettingsStore();
    const slider = tag(
      renderWithStoreState(<GlobalSettings />, useSettingsStore, {
        theme: "light",
        paneTransparency: { dark: 40, light: 15 }
      }),
      "pane-transparency"
    );

    expect(slider).toContain('value="15"');
  });

  it("shows the dark value again when dark is the active theme", () => {
    resetSettingsStore();
    const slider = tag(
      renderWithStoreState(<GlobalSettings />, useSettingsStore, {
        theme: "dark",
        paneTransparency: { dark: 40, light: 15 }
      }),
      "pane-transparency"
    );

    expect(slider).toContain('value="40"');
  });

  it("says in its hint that each theme is remembered separately", () => {
    resetSettingsStore();
    const html = renderToStaticMarkup(<GlobalSettings />);

    expect(html).toContain(
      "Makes the panes see-through so the map shows behind them. Remembered separately for the dark and light themes."
    );
  });
});

describe("the biome texture rotation setting", () => {
  afterEach(() => {
    restoreStoresForTest();
    resetSettingsStore();
  });

  it("is nested under biome textures and unavailable while textures are off", () => {
    const html = renderWithStoreState(<GlobalSettings />, useSettingsStore, {
      biomeTextures: false,
      biomeTextureRotation: true
    });

    expect(html).toContain("Rotate biome textures");
    expect(html).toContain("Turns each hex&#x27;s texture by a different angle.");
    expect(html).toContain('class="ml-4 space-y-2 border-l-2 border-brass/40 pl-2"');
    expect(tag(html, "settings-biome-texture-rotation")).toContain("disabled");
    expect(html).toContain("Animate water textures");
    // The ocean only, since a lake stays still (ah-vsjg); and the reason large maps keep it still.
    expect(html).toContain("Moves ocean textures along their texture direction.");
    expect(tag(html, "settings-water-animation")).toContain("disabled");
  });
});

describe("the texture set picker (ah-d9jb.1)", () => {
  afterEach(() => {
    restoreStoresForTest();
    resetSettingsStore();
  });

  it("opens the group under Biome textures, above Rotate and Animate, with Standard chosen", () => {
    const html = renderWithStoreState(<GlobalSettings />, useSettingsStore, { biomeTextures: true });

    expect(html).toContain("Texture set");
    expect(html).toContain("Which pictures the map uses for each biome.");
    const picker = tag(html, "settings-texture-set");
    expect(picker).toContain('aria-label="Texture set"');
    expect(picker).not.toContain("disabled");
    const options = html.match(/data-testid="settings-texture-set"[^>]*>(.*?)<\/select>/)?.[1] ?? "";
    // Painted (ah-d9jb.3) is always last.
    expect(options).toBe(
      '<option value="standard" selected="">Standard</option><option value="shapes">Shapes</option><option value="painted">Painted</option>'
    );

    const at = (needle: string) => html.indexOf(needle);
    expect(at('data-testid="settings-biome-textures"')).toBeLessThan(at('data-testid="settings-texture-set"'));
    expect(at("ml-4 space-y-2 border-l-2")).toBeLessThan(at('data-testid="settings-texture-set"'));
    expect(at('data-testid="settings-texture-set"')).toBeLessThan(
      at('data-testid="settings-biome-texture-rotation"')
    );
  });

  it("dims and disables with textures off, keeping its value for when they come back", () => {
    const html = renderWithStoreState(<GlobalSettings />, useSettingsStore, { biomeTextures: false });

    expect(tag(html, "settings-texture-set")).toContain("disabled");
    expect(html).toContain('<option value="standard" selected="">Standard</option>');
  });

  it("shows Shapes chosen when stored, and keeps it with textures off (ah-d9jb.2)", () => {
    for (const biomeTextures of [true, false]) {
      const html = renderWithStoreState(<GlobalSettings />, useSettingsStore, {
        biomeTextures,
        textureSet: "shapes"
      });

      expect(html).toContain('<option value="shapes" selected="">Shapes</option>');
      expect(html).not.toContain('<option value="standard" selected="">');
    }
  });
});

describe("the Interface size setting", () => {
  afterEach(() => {
    restoreStoresForTest();
    resetSettingsStore();
  });

  it("renders the slider at its default with the map-unaffected hint", () => {
    resetSettingsStore();
    const html = renderToStaticMarkup(<GlobalSettings />);

    const slider = tag(html, "settings-interface-size");
    expect(slider).toContain('min="50"');
    expect(slider).toContain('max="200"');
    expect(slider).toContain('step="25"');
    expect(slider).toContain('value="100"');
    expect(html).toContain("Makes the panes, the header and the dialogs smaller or bigger. The map is not affected.");
  });

  it("reflects a changed interface size", () => {
    useSettingsStore.getState().setInterfaceSize(150);
    const html = renderWithStoreState(<GlobalSettings />, useSettingsStore);

    expect(tag(html, "settings-interface-size")).toContain('value="150"');
  });
});

describe("the Warnings settings tab", () => {
  afterEach(() => {
    restoreStoresForTest();
    resetSettingsStore();
  });

  it("renders one toggle per advisory code, grouped Studying/Teaching / Resources / Guarding / Orders / Building / Producing / Sailing", () => {
    resetSettingsStore();
    const html = renderToStaticMarkup(<WarningSettings />);

    expect(html).toContain("Studying/Teaching");
    expect(html).toContain(
      "A teacher is not all leaders or cannot teach what a student is studying."
    );
    expect(html).toContain("Resources");
    expect(html).toContain("Guarding");
    expect(html).toContain("Orders");
    expect(html).toContain("Building");
    expect(html).toContain("Construction sites the game will refuse");
    expect(html).toContain("A BUILD order that cannot start a new building in this region.");
    expect(html).toContain("Producing");
    expect(html).toContain("Sailing");

    const titles = [
      "Teachers with free slots",
      "Oversubscribed teachers",
      "Teachers unable to teach",
      "Students not studying",
      "Students elsewhere",
      "Overspent silver",
      "Overdrawn items",
      "Guards that cannot take watch",
      "Dropped guards",
      "Unguarded hexes",
      "Reused FORM numbers",
      "Gifts to units that are not here",
      "Taking from another faction",
      "Overloaded units",
      "Units that do nothing",
      "Building what is built",
      "Building outside a structure",
      "Helping a unit that is not building",
      "Building without the skill",
      "Producing without the skill",
      "Producing what the region has not",
      "Overloaded fleets",
      "Undercrewed fleets",
      "Courses set by the wrong unit",
      "More quartermasters than allowed",
      "Study of an unlearnable skill",
      "Taxing and trading in too many regions",
      "Claiming more than the faction has",
      "Upkeep the faction cannot pay",
      "Taxing a hex you are pillaging",
      "Pillaging without the men",
      "Taxing without combat-ready men",
      "Promised more than the region has",
      "Taxing or pillaging a hex someone else guards"
    ];
    for (const title of titles) {
      expect(html).toContain(title);
    }
    expect(html).toContain(
      "PRODUCE, TAX and PILLAGE orders in more regions than the faction&#x27;s allowance permits."
    );
    expect(html).toContain(
      "A GIVE or TAKE naming items that cannot change hands, men given to another faction, or a whole unit given to unit 0 or to a unit that is already yours."
    );
    // One switch covers every reason a GUARD cannot take watch, the sea included (`ah-ah66`), and
    // a guard already held that the unit can no longer tax for (`ah-xfepw`).
    expect(html).toContain(
      "A GUARD 1 order given to a unit that cannot guard (one that cannot tax, or one at sea), or a unit already on guard that will no longer be able to tax."
    );
    expect(html).not.toContain("cannot tax and therefore cannot guard");
    expect(html).toContain(
      "A TAKE naming a visible unit from another faction, which the game will refuse."
    );

    // Two orders draw on the one fund, and the description is where that detail lives - the row's
    // title stays what a returning user looks for (`ah-tdsi`).
    expect(html).toContain(
      "CLAIM and WITHDRAW orders across all your units asking for more unclaimed silver than the faction holds."
    );

    // One switch for one problem (`ah-m1th`, S1): the units left short, and the lines that drained
    // the fund. Escaped as the pillage description below explains.
    expect(html).toContain(
      "Units that cannot pay their maintenance, when the faction&#x27;s unclaimed silver will not cover the shortfall either, and the CLAIM and WITHDRAW orders that took that silver."
    );

    // A pillage empties the hex before any TAX reaches it, and the description is what says so
    // (`ah-cxxa`). Asserted against the escaped markup, because React escapes the apostrophe in
    // "region's" - the shipped string itself is the plain one.
    expect(html).toContain(
      "TAX orders in a hex where one of your own units is ordered to PILLAGE, which collects the region&#x27;s money first."
    );
    expect(html).toContain(
      "A TAX order or taxing flag on a unit with no combat-ready men."
    );

    // A race may stop a unit short of the skill's own maximum, and the description is what says so
    // (`ah-9hp7.2`). The title stays what a returning user looks for.
    expect(html).toContain("Study with nothing to learn");
    expect(html).toContain(
      "A unit ordered to study a skill that at least one of its races cannot learn any further."
    );

    expect(html).toContain("Taxing or pillaging a hex someone else guards");
    expect(html).toContain(
      "TAX and PILLAGE orders in a hex where another faction has a unit on guard. TAX may be blocked; PILLAGE is always blocked."
    );

    // A region's pools are shared, and the description is what says which of them this is about
    // (`ah-t2pn.4`). Asserted against the escaped markup, because React escapes the apostrophe in
    // "region or its market" - the shipped string itself is the plain one.
    expect(html).toContain(
      "Your units in one hex ordered to tax, work, entertain or trade for more than the region or its market can supply between them."
    );

    // One toggle per code the wire actually carries - a title added here without a code, or a
    // code without a title, would otherwise go unnoticed.
    for (const code of ADVISORY_CHECK_CODES) {
      expect(html).toContain(`data-testid="settings-warning-${code}"`);
    }
    expect(html).toContain("Construction sites the game will refuse");
    expect(html).toContain(
      "A BUILD order that cannot start a new building in this region."
    );
    expect(html).toContain('data-testid="settings-warning-build-site-refused"');
  });

  it("starts every check on, except the unguarded-hex one", () => {
    resetSettingsStore();
    const html = renderToStaticMarkup(<WarningSettings />);

    expect(tag(html, "settings-warning-hex-unguarded")).not.toContain('checked=""');
    for (const code of ADVISORY_CHECK_CODES) {
      if (code === "hex-unguarded") {
        continue;
      }
      expect(tag(html, `settings-warning-${code}`)).toContain('checked=""');
    }
  });

  it("reflects a toggled check", () => {
    resetSettingsStore();
    useSettingsStore.getState().setAdvisoryCheck("not-enough-silver", false);
    const html = renderWithStoreState(<WarningSettings />, useSettingsStore);

    expect(tag(html, "settings-warning-not-enough-silver")).not.toContain('checked=""');
  });

  it("starts the passage check on, in its own Movement group", () => {
    resetSettingsStore();
    const html = renderToStaticMarkup(<WarningSettings />);

    expect(html).toContain("Passages with no known exit");
    expect(tag(html, "settings-warning-passage-with-no-known-exit")).toContain(
      'checked=""'
    );
  });

  it("reflects a toggled refused-site check", () => {
    resetSettingsStore();
    useSettingsStore.getState().setAdvisoryCheck("build-site-refused", false);
    const html = renderWithStoreState(<WarningSettings />, useSettingsStore);

    expect(tag(html, "settings-warning-build-site-refused")).not.toContain('checked=""');
  });
});

/**
 * The whole-table reset for the units table's dragged column widths (ah-1owr.2). That it actually
 * clears the store is pinned in `workspaceStore.test.ts` and end to end in the smoke suite; what
 * matters here is that it exists, is named as the navigator settled it, and is reachable.
 */
describe("the units table's column widths (ah-1owr.2)", () => {
  // The row moved to the Columns tab (ah-20di); it is unchanged apart from where it lives.
  it("offers a way to put the units table's columns back", () => {
    const html = renderToStaticMarkup(<ColumnSettings />);

    expect(html).toContain("Units table columns");
    expect(tag(html, "settings-reset-column-widths")).toContain("<button");
    expect(html).toContain("Reset widths");
  });

  it("offers a way to put the column order back", () => {
    const html = renderToStaticMarkup(<ColumnSettings />);

    expect(tag(html, "settings-reset-column-order")).toContain("<button");
    expect(html).toContain("Reset order");
    // Two buttons, not one: order and widths are stored separately, so undoing one must not cost
    // the other (ah-1owr.3).
    expect(tag(html, "settings-reset-column-widths")).toContain("<button");
  });
});

describe("the map layer settings", () => {
  afterEach(() => {
    restoreStoresForTest();
    resetSettingsStore();
  });

  it("offers Staleness and Movement in the Global tab, with the hints the chips' names imply", () => {
    // They used to sit in the strip over the map (ah-l9mp). They are set once and then forgotten,
    // so they belong beside the other display preferences and give the band back to the map.
    const html = renderToStaticMarkup(<GlobalSettings />);

    expect(html).toContain("Staleness");
    expect(html).toContain("Shade hexes by how long ago you last saw them.");
    expect(html).toContain("Movement");
    expect(html).toContain("Draw the routes units are ordered to travel.");
    expect(tag(html, "settings-layer-staleness")).toContain('type="checkbox"');
    expect(tag(html, "settings-layer-movement")).toContain('type="checkbox"');
  });

  it("offers Unvisited hexes directly beneath Staleness, on by default (ah-7czr)", () => {
    const html = renderToStaticMarkup(<GlobalSettings />);

    expect(html).toContain("Unvisited hexes");
    expect(html).toContain(
      "Dim and outline hexes you have never visited, known only from a neighbouring hex&#x27;s exits."
    );
    expect(tag(html, "settings-layer-unvisited")).toContain('type="checkbox"');
    expect(tag(html, "settings-layer-unvisited")).toContain("checked");
    const order = ["settings-layer-staleness", "settings-layer-unvisited", "settings-layer-movement"];
    const at = order.map((id) => html.indexOf(`data-testid="${id}"`));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("shows each layer's current state", () => {
    const html = renderToStaticMarkup(<GlobalSettings />);

    // Both layers start on, as the workspace store's initial state has them.
    expect(tag(html, "settings-layer-staleness")).toContain("checked");
    expect(tag(html, "settings-layer-movement")).toContain("checked");
  });
});

describe("the upkeep setting (ah-1wcw.4)", () => {
  afterEach(() => {
    restoreStoresForTest();
    resetSettingsStore();
  });

  it("offers it in the Global tab, checked, saying what it charges and how food pays", () => {
    const html = renderToStaticMarkup(<GlobalSettings />);

    expect(html).toContain("Count upkeep in the Silver column");
    expect(html).toContain(
      "Charge each unit its monthly maintenance at the rates of the world its game is played in, paid with food first where the unit is set to consume it."
    );
    expect(html).not.toContain("50 a leader");
    expect(tag(html, "settings-count-upkeep")).toContain('type="checkbox"');
    // On by default: upkeep is a real cost every month.
    expect(tag(html, "settings-count-upkeep")).toContain("checked");
  });

  it("reflects the setting turned off", () => {
    const html = renderWithStoreState(<GlobalSettings />, useSettingsStore, {
      countUpkeep: false
    });

    expect(tag(html, "settings-count-upkeep")).not.toContain("checked");
  });
});

describe("About", () => {
  const html = () =>
    renderToStaticMarkup(
      <About
        platformLabel="Desktop (Windows)"
        appUpdate={UNSUPPORTED_UPDATES}
        openExternal={() => undefined}
      />
    );

  const text = () => html().replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'");

  it("says what the app is, what it needs, and where to report a problem", () => {
    const screenText = text();
    expect(screenText).toContain("the play-by-email game");
    expect(screenText).toContain("the particular Atlantis variant");
    expect(screenText).toContain("project's issue page");
  });

  it("reads the variants from the build rather than restating them", () => {
    const screenText = text();
    expect(screenText).toContain(RULESETS.map((ruleset) => ruleset.label).join(", "));
    expect(html()).toContain('data-testid="app-variants"');
  });

  it("never calls the app web based, which the Build row above it contradicts", () => {
    expect(text().toLowerCase()).not.toContain("web based");
  });

  it("gives the issue page a button rather than an anchor, so the desktop shell can open it", () => {
    const markup = html();
    expect(markup).toContain('data-testid="about-issues-link"');
    expect(markup).not.toContain("<a ");
  });
});

/** The support card at the foot of About: a modest thanks, and Buy Me a Coffee's own button. */
describe("About's support card", () => {
  const markup = () =>
    renderToStaticMarkup(
      <About platformLabel="Desktop (macOS)" appUpdate={UNSUPPORTED_UPDATES} openExternal={() => undefined} />
    );

  it("closes the tab with a short thanks and a button in Buy Me a Coffee's own style", () => {
    const html = markup();
    const card = html.slice(html.indexOf('data-testid="about-support"'));

    expect(card).toContain("Enjoying Atlantis HUD?");
    expect(card).toContain("It is free, and made in spare time.");
    expect(card).toMatch(/<button[^>]*data-testid="about-donate"[^>]*class="bmc-button"/);
    expect(card).toContain(">Buy me a coffee</span>");
    // The last thing in the tab, after the issues paragraph.
    expect(html.indexOf('data-testid="about-support"')).toBeGreaterThan(html.indexOf('data-testid="about-issues-link"'));
  });

  it("is a button the shell opens in the player's browser, never a link or a third-party script", () => {
    const html = markup();
    expect(html).toContain('title="Opens buymeacoffee.com/rmstdope in your browser"');
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<script");
  });
});

/** ah-sw92: the update section at the top of About, and the mark on the About tab. */
describe("About's update section", () => {
  const noop = () => undefined;
  const render = (appUpdate: AppUpdateControl) =>
    renderToStaticMarkup(
      <About platformLabel="Desktop (macOS)" appUpdate={appUpdate} openExternal={noop} />
    );
  const newer: AppUpdateControl = {
    state: "idle",
    check: noop,
    download: noop,
    newerVersion: "0.26.0"
  };

  it("sits above the Version row in every state", () => {
    for (const appUpdate of [newer, UNSUPPORTED_UPDATES, { state: "current", check: noop } as const]) {
      const markup = render(appUpdate);
      expect(markup.indexOf('data-testid="update-section"')).toBeGreaterThanOrEqual(0);
      expect(markup.indexOf('data-testid="update-section"')).toBeLessThan(
        markup.indexOf('data-testid="app-version"')
      );
    }
  });

  it("turns into an amber notice naming both versions, with the two buttons inside it", () => {
    const markup = render(newer);
    const notice = tag(markup, "update-notice");
    expect(notice).toContain("border-brass");
    const inside = markup.slice(markup.indexOf('data-testid="update-notice"'));
    expect(inside).toMatch(/<strong[^>]*>Version 0\.26\.0 is available\.<\/strong> You have /);
    expect(inside.indexOf('data-testid="update-download"')).toBeGreaterThan(0);
    expect(inside.indexOf('data-testid="check-for-updates"')).toBeGreaterThan(0);
    expect(markup).toContain(">Download 0.26.0<");
    expect(markup).toContain(">Check now<");
    expect(tag(markup, "update-download")).not.toContain('disabled=""');
  });

  it("greys out the download and shows no notice when nothing is newer", () => {
    const markup = render({ state: "current", check: noop, download: noop });
    expect(markup).not.toContain('data-testid="update-notice"');
    expect(tag(markup, "update-download")).toContain('disabled=""');
    expect(markup).toContain(">Download update<");
    expect(markup).toContain("You are on the latest version.");
  });

  it("gives a failed manual check the error colour", () => {
    const markup = render({ state: "failed", check: noop, download: noop });
    expect(tag(markup, "update-status")).toContain("text-danger");
  });

  it("keeps the web's single button inside the notice while a build waits", () => {
    const markup = render({ state: "available", check: noop, apply: noop });
    const inside = markup.slice(markup.indexOf('data-testid="update-notice"'));
    expect(inside).toMatch(/<strong[^>]*>A new version is ready\.<\/strong> Reload to start using it\./);
    expect(inside).toContain(">Reload to update<");
    expect(markup).not.toContain('data-testid="update-download"');
  });

  it("marks the About tab only while a newer version exists", () => {
    const dialog = (appUpdate: AppUpdateControl) =>
      renderToStaticMarkup(
        <SettingsDialog
          platformLabel="Desktop"
          appUpdate={appUpdate}
          openExternal={noop}
          game={null}
          busy={false}
          error={null}
          onChangeMapSizes={async () => true}
          onCheckRuleset={NO_GAPS_CHECK}
          onChangeRuleset={async () => undefined}
          onDismiss={noop}
        />
      );
    const marked = dialog(newer);
    const aboutTab = marked.slice(marked.indexOf('data-testid="settings-tab-about"'));
    expect(aboutTab.slice(0, aboutTab.indexOf("</button>"))).toContain(
      'data-testid="settings-tab-about-dot"'
    );
    expect(tag(marked, "settings-tab-about-dot")).toContain('aria-hidden="true"');
    expect(dialog(UNSUPPORTED_UPDATES)).not.toContain("settings-tab-about-dot");
  });
});

describe("a per-game map whose wrapping cannot be drawn", () => {
  it("does not commit a map whose wrapping cannot be drawn", () => {
    // This form has no Save button - numbers commit on blur and checkboxes at once - so the
    // refusal is a guard on the commit itself: the game keeps the map it had.
    expect(mapCommitOf({ width: "71", height: "96", wrapX: true, wrapY: false })).toBeNull();
    expect(mapCommitOf({ width: "72", height: "95", wrapX: false, wrapY: true })).toBeNull();
  });

  it("commits again as soon as either field makes the pair valid", () => {
    expect(mapCommitOf({ width: "72", height: "96", wrapX: true, wrapY: false })).toEqual({
      store: { width: 72, height: 96, wrapX: true, wrapY: false }
    });
    expect(mapCommitOf({ width: "71", height: "96", wrapX: false, wrapY: false })).toEqual({
      store: { width: 71, height: 96, wrapX: false, wrapY: false }
    });
  });

  it("still records nothing for cleared fields", () => {
    expect(mapCommitOf({ width: "", height: "", wrapX: true, wrapY: true })).toEqual({
      store: undefined
    });
  });
});

describe("the Columns tab (ah-20di)", () => {
  afterEach(restoreStoresForTest);

  it("offers a checkbox for every hideable column and none for the fixed ones", () => {
    const markup = renderToStaticMarkup(<ColumnSettings />);
    for (const column of HIDEABLE_COLUMNS) {
      expect(markup).toContain(`data-testid="settings-column-${column}"`);
      expect(markup).toContain(`>${COLUMN_LABELS[column]}<`);
    }
    expect(markup).not.toContain('data-testid="settings-column-own"');
    expect(markup).not.toContain('data-testid="settings-column-unitId"');
    expect(markup).not.toContain('data-testid="settings-column-name"');
  });

  it("shows an unchecked column as unchecked", () => {
    const markup = renderWithStoreState(<ColumnSettings />, useWorkspaceStore, {
      unitColumnsShown: { ...allColumnsShown(), skills: false }
    });
    const inputFor = (column: string) =>
      new RegExp(`<input[^>]*data-testid="settings-column-${column}"[^>]*>`).exec(markup)?.[0] ?? "";
    expect(inputFor("skills")).not.toBe("");
    expect(inputFor("skills")).not.toContain("checked");
    expect(inputFor("items")).toContain("checked");
  });

  it("carries the column reset buttons, which the Global tab no longer does", () => {
    const columns = renderToStaticMarkup(<ColumnSettings />);
    expect(columns).toContain('data-testid="settings-show-all-columns"');
    expect(columns).toContain('data-testid="settings-reset-column-widths"');
    expect(columns).toContain('data-testid="settings-reset-column-order"');

    const global = renderToStaticMarkup(<GlobalSettings />);
    expect(global).not.toContain('data-testid="settings-reset-column-widths"');
    expect(global).not.toContain('data-testid="settings-reset-column-order"');
  });
});

describe("the global tab's coverage of the boolean settings", () => {
  it("offers every boolean setting exactly once in the Global tab", () => {
    const html = renderToStaticMarkup(<GlobalSettings />);

    for (const key of BOOLEAN_SETTING_KEYS) {
      const spec = BOOLEAN_SETTINGS[key];
      expect(html.split(`data-testid="${spec.testId}"`).length - 1, key).toBe(1);
      expect(html, key).toContain(spec.title);
    }
  });
});

describe("moving the Settings dialog (ah-aak5)", () => {
  it("opens unmoved: centred under the veil, with a top bar that drags", () => {
    const html = renderToStaticMarkup(
      <SettingsDialog
        platformLabel="Web"
        appUpdate={UNSUPPORTED_UPDATES}
        openExternal={() => undefined}
        game={null}
        busy={false}
        error={null}
        onChangeMapSizes={async () => true}
          onCheckRuleset={NO_GAPS_CHECK}
          onChangeRuleset={async () => undefined}
        onDismiss={() => {}}
      />
    );
    expect(tag(html, "settings-backdrop")).toContain("bg-black/50");
    expect(tag(html, "settings-panel")).not.toContain("position:fixed");
    expect(html).toMatch(/<div[^>]*data-dialog-bar=""[^>]*class="[^"]*cursor-move[^"]*"/);
  });
});
