import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aReportUnit } from "@atlantis/core-client";
import type { UnitMovement, UnitPreview } from "@atlantis/core-client";
import { readRuleset } from "@atlantis/fixtures";
import { parseGameData, type GameDataEntry, type GameDataIndex } from "../gameData";
import { buildMagicTree } from "../magicTree";
import { standingOf } from "../magicStanding";
import { findByTestId } from "../testing/elementTree";
import type { HexNode } from "../hexMapModel";
import { aHexNode } from "../testing/builders";
import { UnitPanel } from "./UnitPanel";
import { splitTurnMessages } from "../turnMessages";

const HEX: HexNode = aHexNode({
  province: "Inholm",
  label: "Inholm",
  settlementName: "Inholm",
  ownUnitCount: 1
});

/** Only `byId` matters here: it is what decides an item tag's category. */
const indexWith = (ids: string[]): GameDataIndex => ({
  entries: [],
  byId: new Map(ids.map((id) => [id, { id } as GameDataEntry])),
  detailOf: () => null,
  revealedBy: new Map(),
  terrainResources: new Map()
});

const UNIT = aReportUnit({
  skills: [{ name: "lumberjack", tag: "LUMB", level: 1, points: 30 }],
  items: [
    { amount: 2, name: "wood", tag: "WOOD" },
    { amount: 1, name: "widget", tag: "ZZZZ" }
  ]
});

const draw = (props: Partial<Parameters<typeof UnitPanel>[0]> = {}) =>
  renderToStaticMarkup(<UnitPanel unit={UNIT} hex={HEX} {...props} />);

describe("the panel's item list", () => {
  it("leaves silver out of the panel's item list", () => {
    const markup = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({
          items: [
            { amount: 12, name: "grain", tag: "GRAI" },
            { amount: 1000, name: "silver", tag: "SILV" }
          ]
        })}
        hex={HEX}
      />
    );

    expect(markup).toContain("GRAI");
    expect(markup).not.toContain("SILV");
  });
});

const RIDING: UnitMovement = {
  status: "ride",
  load: 60,
  fly: 0,
  ride: 70,
  walk: 85,
  capacityMode: "ride",
  swim: { kind: "absent" }
};

describe("naming game data in the unit pane", () => {
  it("opens a skill's game data entry from its name", () => {
    const html = draw({ gameData: indexWith([]), onOpenGameData: () => {} });
    expect(html).toContain('data-game-data-entry="skill:LUMB"');
  });

  it("links a skill's name and not its tag", () => {
    const html = draw({ gameData: indexWith([]), onOpenGameData: () => {} });
    expect(html).toContain(">lumberjack</button>");
    expect(html).not.toContain(">lumberjack LUMB</button>");
  });

  it("opens an item's game data entry from its name", () => {
    const html = draw({ gameData: indexWith(["equipment:WOOD"]), onOpenGameData: () => {} });
    expect(html).toContain('data-game-data-entry="equipment:WOOD"');
  });

  it("leaves an item whose category cannot be resolved as plain text", () => {
    const html = draw({ gameData: indexWith(["equipment:WOOD"]), onOpenGameData: () => {} });
    expect(html).toContain("widget");
    expect(html).not.toContain('data-game-data-entry="equipment:ZZZZ"');
    expect(html).not.toContain(">widget</button>");
  });

  it("links nothing while the ruleset has not loaded", () => {
    expect(draw()).not.toContain("data-game-data-entry");
    expect(draw({ gameData: null, onOpenGameData: () => {} })).not.toContain("data-game-data-entry");
  });
});

describe("a skill's study points in the unit pane (ah-ded4)", () => {
  it("renders level (points), the notation the report and the rest of the app use", () => {
    const html = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({ skills: [{ name: "mining", tag: "MINI", level: 2, points: 90 }], items: [] })}
        hex={HEX}
      />
    );

    expect(html).toContain("2 (90)");
    expect(html).not.toContain("2 · 90");
  });

  it("renders (0) for a skill with no points yet", () => {
    const html = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({ skills: [{ name: "mining", tag: "MINI", level: 0, points: 0 }], items: [] })}
        hex={HEX}
      />
    );

    expect(html).toContain("0 (0)");
  });
});

describe("the study tree door in the unit pane (ah-gjbs.1)", () => {
  const tree = buildMagicTree(parseGameData(readRuleset()) as GameDataIndex);

  const mage = aReportUnit({
    skills: [
      { name: "pattern", tag: "PATT", level: 1, points: 30 },
      { name: "force", tag: "FORC", level: 3, points: 450 }
    ],
    items: []
  });

  it("offers the study tree once for a mage, on their highest magic skill", () => {
    const opened: string[] = [];
    const panel = (
      <UnitPanel
        unit={mage}
        hex={HEX}
        magicTree={tree}
        onOpenMagicTree={(tag) => opened.push(tag)}
      />
    );

    const html = renderToStaticMarkup(panel);
    expect(html.split('data-testid="unit-magic-tree"').length - 1).toBe(1);
    // ah-eip5: drawn in map blue - it was `text-accent`, which names no token and drew body ink.
    expect(html).toMatch(/data-testid="unit-magic-tree"[^>]*class="[^"]*\btext-select\b/u);
    expect(html).toContain("Show in study tree");
    expect(html).toContain("Mage");

    (findByTestId(panel, "unit-magic-tree").props.onClick as () => void)();
    expect(opened).toEqual(["FORC"]);
  });

  it("offers nothing for a unit holding no magic skill", () => {
    const html = renderToStaticMarkup(
      <UnitPanel unit={UNIT} hex={HEX} magicTree={tree} onOpenMagicTree={() => {}} />
    );
    expect(html).not.toContain('data-testid="unit-magic-tree"');
  });

  it("offers nothing while the ruleset has not loaded", () => {
    const html = renderToStaticMarkup(<UnitPanel unit={mage} hex={HEX} />);
    expect(html).not.toContain('data-testid="unit-magic-tree"');
    expect(html).not.toContain("Show in study tree");
  });

  it("says how much is open to a mage", () => {
    const index = parseGameData(readRuleset()) as GameDataIndex;
    const standing = standingOf(mage, buildMagicTree(index), index);
    const html = renderToStaticMarkup(
      <UnitPanel
        unit={mage}
        hex={HEX}
        magicTree={tree}
        onOpenMagicTree={() => {}}
        standing={standing}
      />
    );

    expect(html).toContain(`Mage — ${standing.counts.open} magic skills open`);
    expect(html).toContain("Show in study tree");
  });

  it("says only Mage without a standing", () => {
    const html = renderToStaticMarkup(
      <UnitPanel unit={mage} hex={HEX} magicTree={tree} onOpenMagicTree={() => {}} />
    );

    expect(html).toContain("Mage");
    expect(html).not.toContain("magic skills open");
  });
});

describe("battle-derived skills in the unit pane (ah-1mpx.6.3)", () => {
  const foreignUnit = aReportUnit({ own: false, skills: [], items: [] });

  it("a foreign unit groups battle skills under their source", () => {
    const html = renderToStaticMarkup(
      <UnitPanel
        unit={foreignUnit}
        hex={HEX}
        derivedSkills={[
          { name: "riding", tag: "RIDI", level: 5, turn: 71, coordinate: { x: 25, y: 55, z: 1 }, terrain: "ocean" },
          { name: "combat", tag: "COMB", level: 2, turn: 71, coordinate: { x: 25, y: 55, z: 1 }, terrain: "ocean" }
        ]}
      />
    );

    expect(html).toContain("Skills from battle reports");
    expect(html).toContain("riding 5, combat 2");
    expect(html).toContain("Seen in the battle in ocean (25,55), turn 71.");
  });

  it("skills carried from a merged report title their section by where they came from (ah-oqxn)", () => {
    const carried = { name: "mining", tag: "MINI", level: 3, turn: 17, coordinate: null, terrain: null, from: "Borg (62)" };
    const battle = { name: "combat", tag: "COMB", level: 2, turn: 16, coordinate: null, terrain: null };

    const merged = renderToStaticMarkup(<UnitPanel unit={foreignUnit} hex={HEX} derivedSkills={[carried]} />);
    expect(merged).toContain("Skills from merged reports");
    expect(merged).toContain("From Borg (62)&#x27;s own report for turn 17.");

    const both = renderToStaticMarkup(
      <UnitPanel unit={foreignUnit} hex={HEX} derivedSkills={[battle, carried]} />
    );
    expect(both).toContain("Skills from battle and merged reports");
  });

  it("a foreign unit with no recovered skills explains the empty battle section", () => {
    const html = renderToStaticMarkup(<UnitPanel unit={foreignUnit} hex={HEX} derivedSkills={[]} />);

    expect(html).toContain("Skills from battle reports");
    expect(html).toContain(
      "No battle we have seen involved this unit. A report never shows another faction&#x27;s skills."
    );
  });

  it("a real skill keeps the native Skills section even with derived skills supplied", () => {
    const html = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({ own: false, skills: [{ name: "combat", tag: "COMB", level: 3, points: 180 }] })}
        hex={HEX}
        derivedSkills={[
          { name: "riding", tag: "RIDI", level: 5, turn: 71, coordinate: null, terrain: null }
        ]}
      />
    );

    expect(html).not.toContain("Skills from battle reports");
    expect(html).toContain("3 (180)");
  });

  it("an own unit with no skills keeps the native empty Skills section, not the battle one", () => {
    const html = renderToStaticMarkup(
      <UnitPanel unit={aReportUnit({ own: true, skills: [] })} hex={HEX} />
    );

    expect(html).not.toContain("Skills from battle reports");
  });

  it("shows named movement capacities and the active mode", () => {
    const html = draw({ unit: aReportUnit({ movement: RIDING }) });

    expect(html).toContain("Riding");
    expect(html).toContain("Fastest available movement");
    expect(html).toContain("Fly");
    expect(html).toContain("70");
    expect(html).toContain("85");
    expect(html).toContain("The load is 60. Ride and Walk can carry it.");
  });

  /**
   * `newage trident rules/movement_normal` lets a unit swim, so a swimming world gets a fourth
   * capacity tile. Swim is never the emphasised tile: the emphasis names the fastest available
   * movement, and swimming is not a speed.
   */
  it("shows a Swim tile and names Swim in the sentence", () => {
    const walker = { ...RIDING, status: "walk", capacityMode: "walk", load: 40, ride: 0, walk: 60 } as const;

    const enough = draw({
      unit: aReportUnit({ movement: { ...walker, swim: { kind: "stated", capacity: 60 } } })
    });

    expect(enough).toContain("Swim");
    expect(enough).toContain("60");
    expect(enough).toContain("The load is 40. Walk and Swim can carry it.");

    // A swimming capacity below the load drops out of the sentence, exactly as Fly and Ride do,
    // while the tile still reports the figure.
    const notEnough = draw({
      unit: aReportUnit({ movement: { ...walker, swim: { kind: "stated", capacity: 20 } } })
    });

    expect(notEnough).toContain("Swim");
    expect(notEnough).toContain("20");
    expect(notEnough).toContain("The load is 40. Walk can carry it.");

    // A world with no swimming rule shows no Swim at all - absent, not zero.
    const absent = draw({ unit: aReportUnit({ movement: { ...RIDING, swim: { kind: "absent" } } }) });

    expect(absent).not.toContain("Swim");
    expect(absent).toContain("The load is 60. Ride and Walk can carry it.");
  });

  /**
   * "This world has no swimming" and "nothing says how much this unit can carry doing it" are two
   * different answers, and only the second is a gap in the report worth marking.
   */
  it("reads not stated when the report does not say", () => {
    const html = draw({ unit: aReportUnit({ movement: { ...RIDING, swim: { kind: "unstated" } } }) });

    expect(html).toContain("Swim");
    expect(html).toContain("not stated");
    expect(html).toContain("text-warn");
    expect(html).toContain("The load is 60. Ride and Walk can carry it.");
  });

  it("uses the preview movement rather than the reported movement", () => {
    const preview: UnitPreview = {
      unit: aReportUnit({
        movement: { ...RIDING, status: "walk", capacityMode: "walk" }
      }),
      status: "present",
      changes: [{ field: "movement", original: "Riding" }],
      arrivingFrom: null,
      departingTo: null,
      aboard: null,
      uncounted: [],
      takenUnshown: [],
      produced: [],
      built: [],
      created: [],
      refusedCasts: [],
      transportSent: [],
      transportReceived: [],
      transportTargetIssues: [],
      shipmentUnmeasured: false,
      itemChanges: [],
      dissolvesInto: null,
      formed: false,
      dissolving: false,
      skillMerges: [],
      reportedSkills: [],
      recruitsUnmerged: false,
      menOfUnknownSkill: [],
      study: null
    };
    const html = draw({ unit: aReportUnit({ movement: RIDING }), preview });

    expect(html).toContain("Walking");
    expect(html).toContain("was: Riding");
  });
});

describe("the Events section", () => {
  const EVENTS = splitTurnMessages([
    "Unit (1): Claims $50.",
    "Unit (1): STUDY: Studies observation at a cost of 50 silver [SILV]."
  ]);

  it("lists the selected unit's own events", () => {
    const markup = draw({ events: EVENTS, totalEvents: 452, onOpenEvents: () => {} });

    expect(markup).toContain('data-testid="unit-events"');
    expect(markup).toContain("Claims $50.");
    expect(markup).toContain("Studies observation at a cost of 50 silver [SILV].");
    expect(markup).toContain("STUDY");
  });

  it("lists a single event, with a count of one", () => {
    const markup = draw({
      events: splitTurnMessages(["Unit (1): Claims 50 silver for maintenance."]),
      totalEvents: 452,
      onOpenEvents: () => {}
    });

    expect(markup).toContain('data-testid="unit-events"');
    expect(markup).toContain("Claims 50 silver for maintenance.");
    // The section's own count, not a stray 1 elsewhere in the markup.
    expect(markup).toMatch(/Events<span[^>]*text-ink-dim">1<\/span>/);
    expect(markup.match(/<li /g)).toHaveLength(1);
  });

  it("says so when the unit has no events this turn", () => {
    expect(draw()).toContain("No events for this unit this turn.");
  });

  it("offers the whole turn's events, and only when the turn has any", () => {
    const withEvents = draw({ events: EVENTS, totalEvents: 452, onOpenEvents: () => {} });
    expect(withEvents).toContain("All 452 events this turn");
    expect(withEvents).toContain('data-testid="unit-events-all"');
    expect(withEvents).toMatch(/data-testid="unit-events-all"[^>]*class="[^"]*\btext-select\b/u);

    // The real zero case: a turn with no events at all, which is the only way `totalEvents` can be
    // 0 - `AppShell` derives both from the same array.
    const without = draw({ events: [], totalEvents: 0, onOpenEvents: () => {} });
    expect(without).not.toContain('data-testid="unit-events-all"');
  });
});

describe("a unit whose line the report did not fully carry", () => {
  const CATALOGUE = indexWith(["mount:HORS"]);
  const WEIGHING: GameDataIndex = { ...CATALOGUE, detailOf: () => ({ kind: "item", weight: 50 }) as never };

  it("banners a unit whose line was not read, and refuses its figures", () => {
    const markup = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({
          read: "nothing",
          items: [],
          flags: [],
          skills: [],
          men: 0,
          weight: null,
          capacity: null,
          movement: null
        })}
        hex={HEX}
      />
    );

    expect(markup).toContain('data-testid="unit-unread-banner"');
    expect(markup).toContain("This unit was not read.");
    expect(markup).toContain("Weight");
    expect(markup).toContain("Capacity");
    expect(markup).toContain("not known");
    expect(markup).not.toContain("Movement not disclosed");
    expect(markup).not.toContain(">none<");
  });

  it("keeps what a part-read unit did have, and says more is missing", () => {
    const markup = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({
          read: "partial",
          items: [{ amount: 2, name: "horse", tag: "HORS" }],
          weight: null,
          capacity: null,
          movement: null
        })}
        hex={HEX}
        gameData={WEIGHING}
      />
    );

    expect(markup).toContain("Part of this unit was not read.");
    expect(markup).toContain("horse");
    expect(markup).toContain("and more, not known");
    expect(markup).toContain("100 or more");
  });

  it("leaves a unit that was read completely exactly as it was", () => {
    const markup = renderToStaticMarkup(<UnitPanel unit={UNIT} hex={HEX} />);

    expect(markup).not.toContain('data-testid="unit-unread-banner"');
    expect(markup).not.toContain('data-testid="unit-quiet-note"');
    expect(markup).not.toContain("not known");
  });

  it("notes quietly a unit whose only unread part is the end of its line (ah-lykp4)", () => {
    const markup = renderToStaticMarkup(
      <UnitPanel unit={{ ...UNIT, lineEndUnread: true }} hex={HEX} />
    );

    expect(markup).toContain('data-testid="unit-quiet-note"');
    expect(markup).toContain(
      "The end of this unit&#x27;s line in the turn report could not be read. Everything it holds was read."
    );
    expect(markup).not.toContain('data-testid="unit-unread-banner"');
    expect(markup).not.toContain("not known");
    // Every figure exactly as for the same unit read in full: the note is the only difference.
    expect(markup.replace(/<p data-testid="unit-quiet-note"[^>]*>[^<]*<\/p>/, "")).toBe(
      renderToStaticMarkup(<UnitPanel unit={UNIT} hex={HEX} />)
    );
  });

  it("keeps the amber banner, and no quiet note, for a part-read unit", () => {
    const markup = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({ read: "partial", lineEndUnread: true, weight: null, capacity: null, movement: null })}
        hex={HEX}
      />
    );

    expect(markup).toContain("Part of this unit was not read.");
    expect(markup).not.toContain('data-testid="unit-quiet-note"');
  });
});

describe("a part-read unit whose own figures did reach the model", () => {
  it("keeps a Weight the report carried rather than replacing it with a smaller floor", () => {
    // `bad_field` marks a unit `partial` on a line that was fully present but held one malformed
    // item (`crates/core/src/report/unit.rs`), so `Weight:` itself was read. The game's own figure
    // beats a floor derived from items every time.
    const markup = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({
          read: "partial",
          items: [{ amount: 2, name: "horse", tag: "HORS" }],
          weight: 40,
          capacity: null,
          movement: null
        })}
        hex={HEX}
        gameData={{ ...indexWith(["mount:HORS"]), detailOf: () => ({ kind: "item", weight: 50 }) as never }}
      />
    );

    expect(markup).toContain("40");
    expect(markup).not.toContain("100 or more");
  });

  it("groups a heavy unit's weight the same way however much of the line was read", () => {
    // Both arms of the Weight field, at a figure large enough to tell them apart: the review found
    // the same ungrouped-figure defect in each one in turn, which is what a test is for.
    const heavy = { weight: 4200, capacity: null, movement: null };
    for (const read of ["complete", "partial"] as const) {
      const markup = renderToStaticMarkup(
        <UnitPanel unit={aReportUnit({ ...heavy, read })} hex={HEX} />
      );
      expect(markup, `read: ${read}`).toContain("4,200");
      expect(markup, `read: ${read}`).not.toContain(">4200<");
    }
  });

  it("says only that more is missing when no item row survived", () => {
    // `withoutSilver` is what the Items section iterates, so a part-read unit that read only
    // silver has no rows. "not known" above "and more, not known" is two answers to one question.
    const markup = renderToStaticMarkup(
      <UnitPanel
        unit={aReportUnit({
          read: "partial",
          items: [{ amount: 30, name: "silver", tag: "SILV" }],
          movement: null
        })}
        hex={HEX}
      />
    );

    // Not a count over the whole pane - Men, Weight, Capacity and the rest all say `not known`
    // here quite rightly. What must not appear is the Items section answering twice. Sliced
    // between its heading and the next rather than matched on `Absent`'s class string, which a
    // Tailwind reorder in `primitives.tsx` would let pass vacuously.
    expect(markup).toContain("and more, not known");
    const itemsSection = markup.slice(markup.indexOf("Items"), markup.indexOf("Events"));
    expect(itemsSection).toContain("and more, not known");
    expect(itemsSection.replace("and more, not known", "")).not.toContain("not known");
  });
});

describe("a unit filled in from a merged report (ah-oqxn)", () => {
  const drones = (over: Parameters<typeof aReportUnit>[0] = {}) => ({
    ...aReportUnit({
      unitId: "7124",
      name: "Drones",
      own: false,
      factionId: "62",
      factionName: "Borg",
      skills: [{ name: "mining", tag: "MINI", level: 3, points: 200 }],
      items: [
        { amount: 2, name: "humans", tag: "HUMN" },
        { amount: 43, name: "silver", tag: "SILV" }
      ],
      ...over
    }),
    mergedFrom: { factionLabel: "Borg (62)", turn: 17 }
  });

  it("carries the band naming its report, directly under the faction line", () => {
    const html = renderToStaticMarkup(<UnitPanel unit={drones()} hex={HEX} />);

    expect(html).toContain("From Borg (62)&#x27;s own report for turn 17. You can&#x27;t write orders for this unit.");
    expect(html.indexOf("not your faction")).toBeLessThan(html.indexOf("data-testid=\"merged-band\""));
    expect(html.indexOf("data-testid=\"merged-band\"")).toBeLessThan(html.indexOf(">Hex<"));
  });

  it("reads like one of ours: its skills, and silver among its items", () => {
    const html = renderToStaticMarkup(<UnitPanel unit={drones()} hex={HEX} />);

    expect(html).toContain("3 (200)");
    expect(html).toContain("SILV");
    expect(html).not.toContain("Skills from battle reports");
  });

  it("says none for skills its own report states it has none of", () => {
    const html = renderToStaticMarkup(<UnitPanel unit={drones({ skills: [] })} hex={HEX} />);

    expect(html).not.toContain("Skills from battle reports");
    expect(html).toMatch(/Skills[\s\S]*none/);
  });

  it("carries no band on any other unit", () => {
    expect(renderToStaticMarkup(<UnitPanel unit={drones()} hex={HEX} />)).toContain("merged-band");
    expect(draw()).not.toContain("merged-band");
  });
});

describe("a unit's description in the unit pane (ah-q418s)", () => {
  const changedTo = (description: string | undefined, original: string): UnitPreview => ({
    unit: aReportUnit({ description }),
    status: "present",
    changes: [{ field: "description", original }],
    arrivingFrom: null,
    departingTo: null,
    aboard: null,
    uncounted: [],
    takenUnshown: [],
    produced: [],
    built: [],
    created: [],
    refusedCasts: [],
    transportSent: [],
    transportReceived: [],
    transportTargetIssues: [],
    shipmentUnmeasured: false,
    itemChanges: [],
    dissolvesInto: null,
    formed: false,
    dissolving: false,
    skillMerges: [],
    reportedSkills: [],
    recruitsUnmerged: false,
    menOfUnknownSkill: [],
    study: null
  });

  it("sits under the faction line and above the figures, in soft italic, without quotes", () => {
    const html = draw({ unit: aReportUnit({ description: "Merlin's helper" }) });
    const line = html.match(/<p data-testid="unit-description"[^>]*>([^<]*)<\/p>/);

    expect(line?.[1]).toBe("Merlin&#x27;s helper");
    expect(line?.[0]).toContain("italic");
    expect(line?.[0]).toContain("text-ink-soft");
    expect(line?.[0]).not.toContain("data-predicted");
    expect(html.indexOf("your faction")).toBeLessThan(html.indexOf('data-testid="unit-description"'));
    expect(html.indexOf('data-testid="unit-description"')).toBeLessThan(html.indexOf("<dl"));
  });

  it("is shown the same for a foreign unit", () => {
    const html = draw({ unit: aReportUnit({ own: false, description: "Toll keeper" }) });

    expect(html).toContain("not your faction");
    expect(html).toMatch(/<p data-testid="unit-description" class="[^"]*text-ink-soft[^"]*">Toll keeper<\/p>/);
  });

  it("draws nothing for a unit without one", () => {
    expect(draw({ unit: aReportUnit() })).not.toContain("unit-description");
  });

  it("wraps a long description in full rather than cutting it", () => {
    const long = "Second of the Riders, ".repeat(20).trim();
    const html = draw({ unit: aReportUnit({ description: long }) });

    expect(html).toContain(long);
    expect(html).toContain("[overflow-wrap:anywhere]");
    expect(html).not.toContain("line-clamp");
  });

  it("shows the description an order leaves in italic brass, with the report's on hover", () => {
    const html = draw({
      unit: aReportUnit({ description: "Old hand" }),
      preview: changedTo("Banner bearer", "Old hand")
    });
    const line = html.match(/<p data-testid="unit-description"[^>]*>([^<]*)<\/p>/);

    expect(line?.[1]).toBe("Banner bearer");
    expect(line?.[0]).toContain("text-brass");
    expect(line?.[0]).toContain('data-predicted="true"');
    expect(line?.[0]).toContain('title="was: Old hand"');
  });

  it("appears with was: — for a unit the report showed without one", () => {
    const html = draw({ unit: aReportUnit(), preview: changedTo("Outrider", "") });

    expect(html).toMatch(/title="was: —"[^>]*>Outrider<\/p>/);
  });

  it("says no description when an order clears it", () => {
    const html = draw({
      unit: aReportUnit({ description: "Old hand" }),
      preview: changedTo(undefined, "Old hand")
    });

    expect(html).toMatch(/title="was: Old hand"[^>]*>no description<\/p>/);
  });
});
