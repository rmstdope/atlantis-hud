import type { ReportUnit, StudyDoubt, StudyForecast, UnitSilver } from "@atlantis/core-client";
import { aReportUnit, aUnitSilver } from "@atlantis/core-client";
import { describe, expect, it } from "vitest";
import type { PreviewedUnit } from "./unitPreview";
import { NO_ORDERS_TEMPLATE, type ReportedLongOrder } from "./ordersDocument";
import { UNIT_COLUMNS, unitNamesByRow, unitRowKey } from "./unitTable";
import {
  columnHasPopup,
  popupAsText,
  popupForCell,
  popupLabelInk,
  popupValueInk,
  reportedFlags,
  reportedItems,
  type ColumnPopup,
  type PopupFacts,
  uncountedSilverShipments
} from "./unitCellPopup";

const unit = (overrides: Partial<PreviewedUnit> = {}): PreviewedUnit => ({
  ...(aReportUnit({ unitId: "1487", name: "Braves" }) as ReportUnit),
  ...overrides
});

/** The hex `unit()` and `own()` stand in, so a row key for a giver beside them reads right. */
const HERE = aReportUnit().regionId;

const reported = (order: string | null): ReportedLongOrder => ({ kind: "known", order });

const facts = (overrides: Partial<PopupFacts> = {}): PopupFacts => ({
  structureLabel: null,
  reportedStructureLabel: null,
  longOrder: null,
  reportedLongOrder: NO_ORDERS_TEMPLATE,
  silver: null,
  silverWarned: false,
  countUpkeep: false,
  derivedSkills: [],
  dissolving: false,
  unitNames: new Map(),
  structureFinish: null,
  ...overrides
});

describe("which columns open anything", () => {
  it("the ownership marker, faction, hex, seen and remove columns open nothing", () => {
    for (const column of ["own", "faction", "hex", "seen", "remove"] as const) {
      expect(columnHasPopup(column)).toBe(false);
      expect(popupForCell(column, unit(), facts())).toEqual({ kind: "silent" });
    }
  });

  it("name and id open the whole-unit summary", () => {
    for (const column of ["name", "unitId"] as const) {
      expect(columnHasPopup(column)).toBe(true);
      expect(popupForCell(column, unit(), facts())).toEqual({ kind: "unit" });
    }
  });
});

const columnPopup = (spec: ReturnType<typeof popupForCell>) => {
  if (spec.kind !== "column") {
    throw new Error(`expected a column popup, got ${spec.kind}`);
  }
  return spec.popup;
};

describe("reportedFlags", () => {
  it("the report's own flag list is read back from the change", () => {
    expect(reportedFlags("behind, on guard")).toEqual(["behind", "on guard"]);
    expect(reportedFlags("")).toEqual([]);
    expect(reportedFlags("avoiding")).toEqual(["avoiding"]);
  });
});

describe("the column popups", () => {
  it("heads every popup with the unit and the column", () => {
    expect(columnPopup(popupForCell("men", unit(), facts())).title).toBe("Braves (1487) — men");
    expect(columnPopup(popupForCell("longOrder", unit(), facts())).title).toBe(
      "Braves (1487) — long order"
    );
  });

  it("the men popup says what the report counted and why a figure is a guess", () => {
    const popup = columnPopup(
      popupForCell("men", unit({ men: 12, menEstimated: true }), facts())
    );
    expect(popup.lines).toEqual([{ label: "men", value: "~12" }]);
    expect(popup.notes).toContain(
      "Estimated: the report has not been matched against the item catalogue, so only the first group of people is counted."
    );
  });

  it("the men popup marks a change as the pair it came from", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({ men: 12, previewChanges: [{ field: "men", original: "8" }] }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "men", value: "12", change: { direction: "up", from: "8" } }
    ]);
  });

  it("the men popup formats both halves of the pair the same way", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({ men: 42255, previewChanges: [{ field: "men", original: "42100" }] }),
        facts()
      )
    );
    // Grouped through `toLocaleString`, which follows the runner's own locale - so the pinned
    // expectation is that both halves are grouped the same way, not that the separator is a comma.
    // Five figures rather than four: many locales set `minimumGroupingDigits: 2` and leave a
    // four-figure number ungrouped (`es-ES` gives `4210`), which would make the expectation equal
    // to the raw string the old code passed through, and the test would pass against it.
    expect(popup.lines).toEqual([
      {
        label: "men",
        value: (42255).toLocaleString(),
        change: { direction: "up", from: (42100).toLocaleString() }
      }
    ]);
  });

  it("the men popup quotes the report when it recorded no original figure", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({ men: 12, previewChanges: [{ field: "men", original: "" }] }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "men", value: "12", why: "was: —" }]);
  });

  it("the men popup falls back to the report's own words when the original is not a number", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({ men: 12, previewChanges: [{ field: "men", original: "~8" }] }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "men", value: "12", why: "was: ~8" }]);
  });

  it("the men popup draws a line for each race, paired against the report", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 15,
          menByRace: [
            { amount: 13, name: "humans", tag: "HUMN" },
            { amount: 2, name: "orcs", tag: "ORC" }
          ],
          previewChanges: [
            { field: "men", original: "14" },
            { field: "items", original: "10 HUMN, 4 ORC, 380 SILV" }
          ]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "men", value: "15", change: { direction: "up", from: "14" } },
      { label: "humans HUMN", value: "13", change: { direction: "up", from: "10" } },
      { label: "orcs ORC", value: "2", change: { direction: "down", from: "4" } }
    ]);
  });

  it("a race the report never listed starts at none, and one it no longer holds ends at gone", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 15,
          menByRace: [{ amount: 15, name: "humans", tag: "HUMN" }],
          itemChanges: [
            {
              tag: "ORC",
              name: "orcs",
              delta: -14,
              cause: "given-away",
              line: null,
              unitPrice: null,
              other: null,
              isMan: true
            }
          ],
          previewChanges: [{ field: "items", original: "14 ORC" }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "men", value: "15" },
      { label: "humans HUMN", value: "15", change: { direction: "up", from: "none" } },
      // Its label comes from the `ItemChange`'s own name: `menByRace` no longer carries it.
      { label: "orcs ORC", value: "gone", change: { direction: "down", from: "14" } }
    ]);
  });

  it("the men popup draws no race pairs when the report's item list cannot be parsed", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 15,
          menByRace: [{ amount: 15, name: "humans", tag: "HUMN" }],
          previewChanges: [{ field: "items", original: "was: 10 HUMN" }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "men", value: "15" },
      { label: "humans HUMN", value: "15" }
    ]);
  });

  it("the men popup draws no race lines for an estimated headcount", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 50,
          menEstimated: true,
          menByRace: [{ amount: 50, name: "humans", tag: "HUMN" }],
          previewChanges: [{ field: "items", original: "50 HUMN" }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "men", value: "~50" }]);
  });

  const manChange = (
    overrides: Partial<NonNullable<PreviewedUnit["itemChanges"]>[number]>
  ) =>
    ({
      tag: "HUMN",
      name: "humans",
      delta: 1,
      cause: "bought",
      line: null,
      unitPrice: null,
      other: null,
      isMan: true,
      ...overrides
    }) as NonNullable<PreviewedUnit["itemChanges"]>[number];

  it("the men popup names every movement of one race in a single sentence", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 15,
          menByRace: [
            { amount: 13, name: "humans", tag: "HUMN" },
            { amount: 2, name: "orcs", tag: "ORC" }
          ],
          previewChanges: [
            { field: "men", original: "14" },
            { field: "items", original: "10 HUMN, 4 ORC, 380 SILV" }
          ],
          itemChanges: [
            manChange({ cause: "bought", delta: 6, unitPrice: 60 }),
            manChange({
              cause: "given-away",
              delta: -3,
              other: { unitId: "1604", name: "Watch", formedBy: null }
            }),
            manChange({
              tag: "ORC",
              name: "orcs",
              cause: "was-taken-from",
              delta: -2,
              other: { unitId: "1502", name: "Scouts", formedBy: null }
            })
          ]
        }),
        facts()
      )
    );
    expect(popup.notes).toEqual([
      "humans: recruited 6 at 60 silver each, gave 3 to Watch (1604).",
      "orcs: 2 taken by Scouts (1502)."
    ]);
  });

  // `ah-uxaw`: a unit this month's FORM creates is named once, by its alias and its former.
  it("the men popup names a formed unit by its alias and the unit that formed it", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 11,
          items: [{ amount: 11, name: "humans", tag: "HUMN" }],
          previewChanges: [{ field: "men", original: "14" }],
          itemChanges: [
            manChange({
              cause: "given-away",
              delta: -3,
              other: { unitId: "new-1", name: "Unit (new 1)", formedBy: "Ivanhoe (683)" }
            })
          ]
        }),
        facts()
      )
    );
    expect(popup.notes).toEqual(["humans: gave 3 to new 1, formed by Ivanhoe (683)."]);
  });

  it("the men popup names men taken from a unit the report does not show", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({ men: 15, menOfUnknownSkill: [{ amount: 4, tag: "HUMN", from: "1502" }] }),
        facts()
      )
    );
    expect(popup.notes).toContain("4 men taken from unit 1502, which your report does not show.");
  });

  it("the men popup does not claim nothing changed when only the races moved", () => {
    // Three orcs given away and three humans recruited: the headcount is unmoved, so the core
    // records no `men` change at all while two races moved.
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 3,
          menByRace: [{ amount: 3, name: "humans", tag: "HUMN" }],
          previewChanges: [{ field: "items", original: "3 ORC" }],
          itemChanges: [manChange({ cause: "bought", delta: 3, unitPrice: 60 })]
        }),
        facts()
      )
    );
    expect(popup.notes).not.toContain("Nothing this month changes this.");
  });

  it("a unit whose men nothing touched still says so", () => {
    expect(columnPopup(popupForCell("men", unit({ men: 3 }), facts())).notes).toContain(
      "Nothing this month changes this."
    );
  });

  it("the men popup warns that an estimated headcount cannot be worked out", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 50,
          menEstimated: true,
          itemChanges: [manChange({ cause: "bought", delta: 6, unitPrice: 60 })]
        }),
        facts()
      )
    );
    expect(popup.warning).toBe(
      "This unit's headcount is a guess, so what this month does to it cannot be worked out."
    );
    expect(popup.notes).toContain("humans: recruited 6 at 60 silver each.");
    expect(popup.notes).toContain(
      "Estimated: the report has not been matched against the item catalogue, so only the first group of people is counted."
    );
  });

  it("a column with nothing to change says so", () => {
    expect(columnPopup(popupForCell("men", unit(), facts())).notes).toContain(
      "Nothing this month changes this."
    );
    expect(columnPopup(popupForCell("items", unit(), facts())).notes).toContain(
      "Nothing this month changes these."
    );
  });

  it("the movement popup says the movement is not disclosed when the report says nothing", () => {
    const popup = columnPopup(popupForCell("movement", unit({ movement: null }), facts()));
    expect(popup.lines).toEqual([]);
    expect(popup.notes).toContain("Movement not disclosed.");
  });

  it("the movement popup names the mode the report showed", () => {
    const popup = columnPopup(
      popupForCell(
        "movement",
        unit({
          movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } }
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "move", value: "Walking" },
      { label: "weight", value: "10" },
      { label: "can carry flying", value: "0", stress: "aside" },
      { label: "can carry riding", value: "0", stress: "aside" },
      { label: "can carry walking", value: "20", stress: "deciding" }
    ]);
  });

  const movementPopup = (overrides: Partial<PreviewedUnit>) =>
    columnPopup(popupForCell("movement", unit(overrides), facts()));

  const carried = (
    overrides: Partial<NonNullable<PreviewedUnit["itemChanges"]>[number]> = {}
  ) =>
    ({
      tag: "GRAI",
      name: "grain",
      delta: 6,
      cause: "was-given",
      line: null,
      unitPrice: null,
      other: { unitId: "1502", name: "Farmers" },
      isMan: false,
      ...overrides
    }) as NonNullable<PreviewedUnit["itemChanges"]>[number];

  it("the movement popup draws the load and each carrying capacity", () => {
    const popup = movementPopup({
      movement: { status: "ride", load: 60, fly: 0, ride: 70, walk: 85, capacityMode: "ride", swim: { kind: "absent" } }
    });
    expect(popup.lines).toEqual([
      { label: "move", value: "Riding" },
      { label: "weight", value: "60" },
      { label: "can carry flying", value: "0", stress: "aside" },
      { label: "can carry riding", value: "70", stress: "deciding" },
      { label: "can carry walking", value: "85", stress: "aside" }
    ]);
  });

  /**
   * The popup and the unit detail panel must say the same things, so neither has to be trusted
   * over the other. The label matches its three siblings - `can carry flying`, `can carry riding`,
   * `can carry walking` - and the line is never `deciding`, because swimming is not a speed.
   */
  it("draws the swimming capacity when the world has swimming", () => {
    const rider = { status: "ride", load: 60, fly: 0, ride: 70, walk: 85, capacityMode: "ride" } as const;

    const stated = movementPopup({
      movement: { ...rider, swim: { kind: "stated", capacity: 60 } }
    });
    expect(stated.lines).toEqual([
      { label: "move", value: "Riding" },
      { label: "weight", value: "60" },
      { label: "can carry flying", value: "0", stress: "aside" },
      { label: "can carry riding", value: "70", stress: "deciding" },
      { label: "can carry walking", value: "85", stress: "aside" },
      { label: "can carry swimming", value: "60", stress: "aside" }
    ]);

    const unstated = movementPopup({ movement: { ...rider, swim: { kind: "unstated" } } });
    expect(unstated.lines.at(-1)).toEqual({
      label: "can carry swimming",
      value: "not stated",
      stress: "aside"
    });

    // A world with no swimming rule leaves the popup with exactly the five lines it has today.
    const absent = movementPopup({ movement: { ...rider, swim: { kind: "absent" } } });
    expect(absent.lines).toHaveLength(5);
    expect(absent.lines.map((line) => line.label)).not.toContain("can carry swimming");
  });

  it("marks the largest capacity as the deciding one for an overloaded unit", () => {
    const popup = movementPopup({
      movement: { status: "overloaded", load: 90, fly: 0, ride: 70, walk: 85, capacityMode: "walk", swim: { kind: "absent" } }
    });
    const stress = Object.fromEntries(popup.lines.map((line) => [line.label, line.stress]));
    expect(stress["can carry walking"]).toBe("deciding");
    expect(stress["can carry riding"]).toBe("aside");
    expect(stress["can carry flying"]).toBe("aside");
  });

  it("draws the mode as a pair when it rose", () => {
    const popup = movementPopup({
      movement: { status: "ride", load: 60, fly: 0, ride: 70, walk: 85, capacityMode: "ride", swim: { kind: "absent" } },
      previewChanges: [{ field: "movement", original: "Walking" }]
    });
    expect(popup.lines[0]).toEqual({
      label: "move",
      value: "Riding",
      change: { direction: "up", from: "Walking" }
    });
  });

  it("draws a lost mode as a fall", () => {
    const popup = movementPopup({
      movement: { status: "overloaded", load: 90, fly: 0, ride: 70, walk: 85, capacityMode: "walk", swim: { kind: "absent" } },
      previewChanges: [{ field: "movement", original: "Riding" }]
    });
    expect(popup.lines[0]).toEqual({
      label: "move",
      value: "Overloaded",
      change: { direction: "down", from: "Riding" }
    });
  });

  it("says nothing about silver in the movement popup", () => {
    const popup = movementPopup({
      movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } },
      items: [],
      itemChanges: [
        carried({
          tag: "SILV",
          name: "silver",
          delta: -100,
          cause: "given-away",
          line: 3,
          other: { unitId: "901", name: "Ferry", formedBy: null }
        })
      ]
    });
    // The month said nothing about this unit's load, so the popup falls back to the shared
    // nothing-changed sentence rather than saying the load moved.
    expect(popup.notes).toEqual(["Nothing this month changes this."]);
    expect(popup.notes.filter((note) => /silver|load changed/i.test(note))).toEqual([]);
  });

  it("quotes a mode word it does not know rather than ranking it", () => {
    const popup = movementPopup({
      movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } },
      previewChanges: [{ field: "movement", original: "Swimming" }]
    });
    expect(popup.lines[0]).toEqual({ label: "move", value: "Walking", why: "was: Swimming" });
  });

  it("names every item the month moved, in the month's order", () => {
    const popup = movementPopup({
      movement: { status: "overloaded", load: 90, fly: 0, ride: 70, walk: 85, capacityMode: "walk", swim: { kind: "absent" } },
      items: [
        { name: "grain", tag: "GRAI", amount: 6 },
        { name: "horse", tag: "HORS", amount: 1 }
      ],
      itemChanges: [
        carried({}),
        carried({ tag: "HORS", name: "horse", delta: 1, cause: "bought", unitPrice: 65, other: null })
      ]
    });
    expect(popup.notes.slice(-2)).toEqual([
      "Grain: given 6 by Farmers (1502).",
      "Horse: bought 1 at 65 silver each."
    ]);
  });

  it("counts the items it does not have room to name", () => {
    const tags = Array.from({ length: 14 }, (_, index) => `T${index}`);
    const popup = movementPopup({
      movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } },
      items: tags.map((tag) => ({ name: tag.toLowerCase(), tag, amount: 1 })),
      itemChanges: tags.map((tag) => carried({ tag, name: tag.toLowerCase(), other: null }))
    });
    // One N2 sentence, twelve named tags, and the counting line.
    expect(popup.notes).toHaveLength(14);
    expect(popup.notes[13]).toBe("… and 2 more; the Items column has them all.");
  });

  it("says the load moved when the mode did not", () => {
    const popup = movementPopup({
      movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } },
      items: [{ name: "grain", tag: "GRAI", amount: 6 }],
      itemChanges: [carried({})]
    });
    expect(popup.notes[0]).toBe("Its load changed this month, but not the mode it travels in.");
    expect(popup.notes).not.toContain("Nothing this month changes this.");
  });

  it("names the causes and no N2 sentence when the mode moved too", () => {
    const popup = movementPopup({
      movement: { status: "overloaded", load: 90, fly: 0, ride: 70, walk: 85, capacityMode: "walk", swim: { kind: "absent" } },
      items: [{ name: "grain", tag: "GRAI", amount: 6 }],
      itemChanges: [carried({})],
      previewChanges: [{ field: "movement", original: "Riding" }]
    });
    expect(popup.notes).toEqual(["Grain: given 6 by Farmers (1502)."]);
  });

  it("keeps the shared sentence for a month that moved nothing", () => {
    const popup = movementPopup({
      movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } }
    });
    expect(popup.notes).toContain("Nothing this month changes this.");
    expect(popup.notes).not.toContain("Its load changed this month, but not the mode it travels in.");
  });

  it("warns when an order this month could not be counted", () => {
    const popup = movementPopup({
      movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } },
      uncounted: ["BUY 1 ZZZZ"]
    });
    expect(popup.warning).toBe(
      "An order this month could not be counted, so these are the report\u2019s own figures, not this month\u2019s."
    );
  });

  it("warns when a cast's yield is still a range", () => {
    const popup = movementPopup({
      movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } },
      created: [{ fewest: 1, most: 3, tag: "MITH", summoned: false }]
    });
    expect(popup.warning).toBe(
      "An order this month could not be counted, so these are the report\u2019s own figures, not this month\u2019s."
    );
  });

  it("the hidden sentence names the capacity that decides", () => {
    const popup = movementPopup({
      movement: { status: "ride", load: 60, fly: 0, ride: 70, walk: 85, capacityMode: "ride", swim: { kind: "absent" } }
    });
    expect(popupAsText(popup)).toContain("can carry riding 70, which is the one that decides.");
  });

  it("says how a line's label is drawn", () => {
    expect(popupLabelInk({ label: "can carry riding", value: "70", stress: "deciding" })).toBe(
      "text-brass"
    );
    expect(popupLabelInk({ label: "can carry flying", value: "0", stress: "aside" })).toBe(
      "text-ink-dim"
    );
    expect(popupLabelInk({ label: "move", value: "Riding" })).toBe("");
  });

  it("the flags popup gives every flag a line, on or off", () => {
    const popup = columnPopup(
      popupForCell("flags", unit({ flags: ["behind", "riding battle spoils"] }), facts())
    );
    expect(popup.lines.map((line) => [line.label, line.value])).toEqual([
      ["avoiding", "off"],
      ["behind", "on"],
      ["guarding", "off"],
      ["holding", "off"],
      ["receiving no aid", "off"],
      ["won't cross water", "off"],
      ["revealing", "off"],
      ["sharing", "off"],
      ["taxing", "off"],
      ["consuming", "silver first"],
      ["battle spoils", "riding"]
    ]);
  });

  it("a flag the report printed that no setting covers gets its own line last", () => {
    const popup = columnPopup(popupForCell("flags", unit({ flags: ["under strength"] }), facts()));
    expect(popup.lines).toHaveLength(12);
    expect(popup.lines[11]).toEqual({ label: "under strength", value: "on" });
  });

  it("a flag this month set draws the pair and names the order", () => {
    const popup = columnPopup(
      popupForCell(
        "flags",
        unit({
          flags: ["guarding", "sharing"],
          previewChanges: [{ field: "flags", original: "behind" }]
        }),
        facts()
      )
    );
    const line = (label: string) => popup.lines.find((entry) => entry.label === label);
    expect(line("guarding")).toEqual({
      label: "guarding",
      value: "on",
      change: { direction: "up", from: "off" },
      why: "GUARD 1"
    });
    expect(line("sharing")).toEqual({
      label: "sharing",
      value: "on",
      change: { direction: "up", from: "off" },
      why: "SHARE 1"
    });
    expect(line("behind")).toEqual({
      label: "behind",
      value: "off",
      change: { direction: "down", from: "on" },
      why: "BEHIND 0"
    });
  });

  it("the changed flags come first", () => {
    const popup = columnPopup(
      popupForCell(
        "flags",
        unit({
          flags: ["guarding", "sharing"],
          previewChanges: [{ field: "flags", original: "behind" }]
        }),
        facts()
      )
    );
    expect(popup.lines.slice(0, 4).map((line) => line.label)).toEqual([
      "behind",
      "guarding",
      "sharing",
      "avoiding"
    ]);
  });

  it("an avoid order that cancels guarding names the avoid order on both lines", () => {
    const popup = columnPopup(
      popupForCell(
        "flags",
        unit({ flags: ["avoiding"], previewChanges: [{ field: "flags", original: "on guard" }] }),
        facts()
      )
    );
    const line = (label: string) => popup.lines.find((entry) => entry.label === label);
    expect(line("avoiding")?.why).toBe("AVOID 1");
    expect(line("guarding")?.why).toBe("AVOID 1");
  });

  it("a guard order that cancels avoiding names the guard order on both lines", () => {
    const popup = columnPopup(
      popupForCell(
        "flags",
        unit({ flags: ["guarding"], previewChanges: [{ field: "flags", original: "avoiding" }] }),
        facts()
      )
    );
    const line = (label: string) => popup.lines.find((entry) => entry.label === label);
    expect(line("guarding")?.why).toBe("GUARD 1");
    expect(line("avoiding")?.why).toBe("GUARD 1");
  });

  it("every setting names the order that put it in its new state", () => {
    const cause = (flags: string[], original: string, label: string) =>
      columnPopup(
        popupForCell("flags", unit({ flags, previewChanges: [{ field: "flags", original }] }), facts())
      ).lines.find((line) => line.label === label)?.why;

    expect(cause(["taxing"], "", "taxing")).toBe("AUTOTAX 1");
    expect(cause([], "taxing", "taxing")).toBe("AUTOTAX 0");
    expect(cause(["holding"], "", "holding")).toBe("HOLD 1");
    expect(cause([], "holding", "holding")).toBe("HOLD 0");
    expect(cause(["receiving no aid"], "", "receiving no aid")).toBe("NOAID 1");
    expect(cause([], "receiving no aid", "receiving no aid")).toBe("NOAID 0");
    expect(cause(["won't cross water"], "", "won't cross water")).toBe("NOCROSS 1");
    expect(cause([], "won't cross water", "won't cross water")).toBe("NOCROSS 0");

    expect(cause(["revealing unit"], "", "revealing")).toBe("REVEAL UNIT");
    expect(cause(["revealing faction"], "", "revealing")).toBe("REVEAL FACTION");
    expect(cause([], "revealing faction", "revealing")).toBe("REVEAL");

    expect(cause(["consuming unit's food"], "", "consuming")).toBe("CONSUME UNIT");
    expect(cause(["consuming faction's food"], "", "consuming")).toBe("CONSUME FACTION");
    expect(cause([], "consuming unit's food", "consuming")).toBe("CONSUME");

    expect(cause(["walking battle spoils"], "riding battle spoils", "battle spoils")).toBe(
      "SPOILS WALK"
    );
    expect(cause(["riding battle spoils"], "", "battle spoils")).toBe("SPOILS RIDE");
    expect(cause(["flying battle spoils"], "", "battle spoils")).toBe("SPOILS FLY");
    expect(cause(["swimming battle spoils"], "", "battle spoils")).toBe("SPOILS SWIM");
    expect(cause(["sailing battle spoils"], "", "battle spoils")).toBe("SPOILS SAIL");
    expect(cause(["weightless battle spoils"], "", "battle spoils")).toBe("SPOILS NONE");
    expect(cause([], "riding battle spoils", "battle spoils")).toBe("SPOILS ALL");
  });

  it("the flags popup no longer says any flag order is unsupported", () => {
    const popup = columnPopup(popupForCell("flags", unit({ own: true, flags: [] }), facts()));
    expect(popup.notes).toEqual([]);
  });

  it("another faction's flags say nothing about your orders", () => {
    const popup = columnPopup(popupForCell("flags", unit({ own: false, flags: [] }), facts()));
    expect(popup.notes).toEqual([
      "Another faction's flags, as your report printed them. Nothing you order changes them."
    ]);
  });

  it("a merged faction's unit says its flags are its own report's (ah-oqxn)", () => {
    const merged = { ...unit({ own: false, flags: [] }), mergedFrom: { factionLabel: "Borg (62)", turn: 17 } };
    const popup = columnPopup(popupForCell("flags", merged, facts()));
    expect(popup.notes).toEqual([
      "Another faction's flags, as its own report printed them. Nothing you order changes them."
    ]);
  });

  it("a unit formed this month says where its flags came from", () => {
    const popup = columnPopup(
      popupForCell("flags", unit({ own: true, formed: true, flags: [] }), facts())
    );
    expect(popup.notes).toEqual([
      "Formed this month, so it inherits its flags from the unit forming it — every one but " +
        "guard and autotax, which have to be set in its own orders."
    ]);
  });

  it("the flags popup does not add the family's no-change sentence", () => {
    for (const own of [true, false]) {
      const popup = columnPopup(popupForCell("flags", unit({ own, flags: [] }), facts()));
      expect(popup.notes).not.toContain("Nothing this month changes this.");
    }
  });

  it("a setting moving between two real values reads up, and back to the default the game names down", () => {
    // `direction` is `down` only where the setting returns to its `resting` value, which on an
    // on/off setting coincides with `off`. These are the settings where it does not.
    const spoils = columnPopup(
      popupForCell(
        "flags",
        unit({
          flags: ["riding battle spoils"],
          previewChanges: [{ field: "flags", original: "flying battle spoils" }]
        }),
        facts()
      )
    );
    expect(spoils.lines.find((line) => line.label === "battle spoils")).toEqual({
      label: "battle spoils",
      value: "riding",
      change: { direction: "up", from: "flying" },
      why: "SPOILS RIDE"
    });

    const consuming = columnPopup(
      popupForCell(
        "flags",
        unit({ flags: [], previewChanges: [{ field: "flags", original: "consuming unit's food" }] }),
        facts()
      )
    );
    expect(consuming.lines.find((line) => line.label === "consuming")).toEqual({
      label: "consuming",
      value: "silver first",
      change: { direction: "down", from: "unit's food" },
      why: "CONSUME"
    });

    const toAll = columnPopup(
      popupForCell(
        "flags",
        unit({ flags: [], previewChanges: [{ field: "flags", original: "riding battle spoils" }] }),
        facts()
      )
    );
    expect(toAll.lines.find((line) => line.label === "battle spoils")).toEqual({
      label: "battle spoils",
      value: "all",
      change: { direction: "up", from: "riding" },
      why: "SPOILS ALL"
    });
  });

  it("an unsettled flag comes after the settings the month did not change", () => {
    const popup = columnPopup(
      popupForCell(
        "flags",
        unit({
          flags: ["behind", "under strength"],
          previewChanges: [{ field: "flags", original: "under strength" }]
        }),
        facts()
      )
    );
    expect(popup.lines[0]?.label).toBe("behind");
    expect(popup.lines[popup.lines.length - 1]).toEqual({
      label: "under strength",
      value: "on"
    });
  });

  it("an unchanged off line is drawn quietly", () => {
    const popup = columnPopup(
      popupForCell("flags", unit({ flags: ["behind", "riding battle spoils"] }), facts())
    );
    const line = (label: string) => popup.lines.find((entry) => entry.label === label);
    expect(line("avoiding")?.stress).toBe("aside");
    expect(line("battle spoils")?.stress).toBeUndefined();
    expect(line("behind")?.stress).toBeUndefined();

    const unordered = columnPopup(popupForCell("flags", unit({ flags: ["behind"] }), facts()));
    const quiet = (label: string) => unordered.lines.find((entry) => entry.label === label);
    expect(quiet("battle spoils")?.value).toBe("all");
    expect(quiet("battle spoils")?.stress).toBeUndefined();
  });

  it("the skills popup lists a unit's own skills with their study points", () => {
    const popup = columnPopup(
      popupForCell(
        "skills",
        unit({ own: true, skills: [{ name: "combat", tag: "COMB", level: 2, points: 90 }] }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "combat COMB", value: "2 (90)" }]);
  });

  it("the skills popup says a report never shows another faction's skills", () => {
    const popup = columnPopup(
      popupForCell("skills", unit({ own: false, skills: [] }), facts())
    );
    expect(popup.lines).toEqual([]);
    expect(popup.notes).toContain("A report never shows another faction's skills.");
  });

  it("the skills popup of a merged faction's unit names its report, never the notice (ah-oqxn)", () => {
    const from = { factionLabel: "Borg (62)", turn: 17 };
    const none = columnPopup(
      popupForCell("skills", { ...unit({ own: false, skills: [] }), mergedFrom: from } as PreviewedUnit, facts())
    );
    expect(none.lines).toEqual([]);
    expect(none.notes[0]).toBe("Details from Borg (62)'s own report for turn 17.");
    expect(none.notes).not.toContain("A report never shows another faction's skills.");

    const some = columnPopup(
      popupForCell(
        "skills",
        {
          ...unit({ own: false, skills: [{ name: "mining", tag: "MINI", level: 3, points: 200 }] }),
          mergedFrom: from
        } as PreviewedUnit,
        facts()
      )
    );
    expect(some.lines).toEqual([{ label: "mining MINI", value: "3 (200)" }]);
    expect(some.notes[0]).toBe("Details from Borg (62)'s own report for turn 17.");
  });

  it("the skills popup names the battle a foreign unit's skills were read from", () => {
    const popup = columnPopup(
      popupForCell(
        "skills",
        unit({ own: false, skills: [] }),
        facts({
          derivedSkills: [
            { name: "combat", tag: "COMB", level: 3, turn: 71, coordinate: null, terrain: null }
          ]
        })
      )
    );
    expect(popup.lines).toEqual([{ label: "combat COMB", value: "3" }]);
    expect(popup.notes.slice(0, 2)).toEqual([
      "Read from a battle on turn 71.",
      "A report never shows another faction's skills."
    ]);
  });

  it("the items popup of a merged faction's unit lists the silver its cell shows (ah-oqxn)", () => {
    const merged = {
      ...unit({
        own: false,
        items: [
          { amount: 2, name: "humans", tag: "HUMN" },
          { amount: 43, name: "silver", tag: "SILV" }
        ]
      }),
      mergedFrom: { factionLabel: "Borg (62)", turn: 17 }
    } as PreviewedUnit;

    const popup = columnPopup(popupForCell("items", merged, facts()));

    expect(JSON.stringify(popup.lines)).toContain("SILV");
    expect(JSON.stringify(columnPopup(popupForCell("items", unit({ own: false, items: merged.items }), facts())).lines)).not.toContain("SILV");
  });

  it("the items popup carries today's items tooltip and explains the plus-question mark", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "grain", tag: "GRAI", amount: 40 }],
          uncounted: ["@TAX"]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "grain GRAI", value: "40" }]);
    expect(popup.notes).toContain("and more that cannot be counted: @TAX");
    expect(popup.warning).toBe(
      "“?” in the cell: this month is only partly counted, so these figures may be off."
    );
  });

  it("the items popup says so when the unit holds nothing", () => {
    const popup = columnPopup(popupForCell("items", unit({ items: [] }), facts()));
    expect(popup.notes).toContain("No items.");
    expect(popup.warning).toBeNull();
  });

  it("the structure popup says the unit is in no structure", () => {
    expect(columnPopup(popupForCell("structure", unit(), facts())).notes).toContain(
      "In no structure."
    );
  });

  it("the structure popup names the structure the row drew", () => {
    const popup = columnPopup(
      popupForCell("structure", unit(), facts({ structureLabel: "Shaft [1] (Mine)" }))
    );
    expect(popup.lines).toEqual([{ label: "structure", value: "Shaft [1] (Mine)" }]);
  });

  it("the structure popup reads its change off the report's own field name", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: "329",
          previewChanges: [{ field: "structureId", original: "", cause: "ENTER 329" }]
        }),
        facts({ structureLabel: "Wavecrest [329] · Longship" })
      )
    );
    expect(popup.lines[0]).toEqual({ label: "was", value: "in the open" });
    expect(popup.lines[1]?.why).toBe("ENTER 329");
    expect(popup.notes).not.toContain("Nothing this month changes this.");
  });

  it("the structure popup names both sides of a move and the order that made it", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: "12",
          previewChanges: [{ field: "structureId", original: "329", cause: "ENTER 12" }]
        }),
        facts({
          structureLabel: "Odds and Ends [12] · Fort",
          reportedStructureLabel: "Wavecrest [329] · Longship"
        })
      )
    );
    expect(popup.lines).toEqual([
      { label: "was", value: "Wavecrest [329] · Longship" },
      { label: "structure", value: "Odds and Ends [12] · Fort", why: "ENTER 12" }
    ]);
    expect(popup.notes).toEqual([]);
  });

  it("the structure popup says a unit entered from the open", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: "12",
          previewChanges: [{ field: "structureId", original: "", cause: "ENTER 12" }]
        }),
        facts({ structureLabel: "Odds and Ends [12] · Fort", reportedStructureLabel: null })
      )
    );
    expect(popup.lines[0]?.value).toBe("in the open");
    expect(popup.lines[1]?.why).toBe("ENTER 12");
  });

  it("the structure popup says a unit left into the open", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: null,
          previewChanges: [{ field: "structureId", original: "12", cause: "LEAVE" }]
        }),
        facts({ structureLabel: null, reportedStructureLabel: "Odds and Ends [12] · Fort" })
      )
    );
    expect(popup.lines).toEqual([
      { label: "was", value: "Odds and Ends [12] · Fort" },
      { label: "structure", value: "in the open", why: "LEAVE" }
    ]);
    expect(popup.notes).not.toContain("In no structure.");
    expect(popup.notes.some((note) => note.startsWith("Was: "))).toBe(false);
  });

  it("the structure popup names the order the core says did it", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: null,
          previewChanges: [{ field: "structureId", original: "12", cause: "MOVE OUT" }]
        }),
        facts({ structureLabel: null, reportedStructureLabel: "Odds and Ends [12] · Fort" })
      )
    );
    expect(popup.lines).toEqual([
      { label: "was", value: "Odds and Ends [12] · Fort" },
      { label: "structure", value: "in the open", why: "MOVE OUT" }
    ]);
  });

  it("the structure popup leaves the clause off when no order is named", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({ structureId: null, previewChanges: [{ field: "structureId", original: "12" }] }),
        facts({ structureLabel: null, reportedStructureLabel: "Odds and Ends [12] · Fort" })
      )
    );
    expect(popup.lines[1]?.why).toBeUndefined();
  });

  it("the structure popup says when the report never described a structure it names", () => {
    const moved = columnPopup(
      popupForCell(
        "structure",
        unit({ structureId: "12", previewChanges: [{ field: "structureId", original: "329" }] }),
        facts({ structureLabel: "Odds and Ends [12] · Fort", reportedStructureLabel: "[329]" })
      )
    );
    expect(moved.notes).toEqual([
      "This region\u2019s report does not describe [329], so only its number is shown."
    ]);

    const still = columnPopup(
      popupForCell("structure", unit({ structureId: "12" }), facts({ structureLabel: "[12]" }))
    );
    expect(still.notes).toEqual([
      "This region\u2019s report does not describe [12], so only its number is shown.",
      "Nothing this month changes this."
    ]);
  });

  it("an empty column still says what the report had there", () => {
    const moved = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: null,
          previewChanges: [{ field: "structureId", original: "329", cause: "LEAVE" }]
        }),
        facts({ structureLabel: null, reportedStructureLabel: "Wavecrest [329] · Longship" })
      )
    );
    expect(moved.lines).toEqual([
      { label: "was", value: "Wavecrest [329] · Longship" },
      { label: "structure", value: "in the open", why: "LEAVE" }
    ]);
    expect(moved.notes).toEqual([]);

    const unflagged = columnPopup(
      popupForCell(
        "flags",
        unit({ flags: [], previewChanges: [{ field: "flags", original: "behind" }] }),
        facts()
      )
    );
    expect(unflagged.lines.find((line) => line.label === "behind")).toEqual({
      label: "behind",
      value: "off",
      change: { direction: "down", from: "on" },
      why: "BEHIND 0"
    });

    const still = columnPopup(
      popupForCell(
        "movement",
        unit({ movement: null, previewChanges: [{ field: "movement", original: "Walking" }] }),
        facts()
      )
    );
    expect(still.notes).toEqual(["Movement not disclosed.", "Was: Walking."]);
  });

  it("says the report's own figure once, not twice", () => {
    // The pair carries the report's figure now, so no note may restate it - it would be read out
    // twice, once in the popup and once in the cell's hidden sentence.
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "grain", tag: "GRAI", amount: 40 }],
          previewChanges: [{ field: "items", original: "20 GRAI" }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "grain GRAI", value: "40", change: { direction: "up", from: "20" } }
    ]);
    expect(popup.notes.filter((note) => /20 GRAI/.test(note))).toEqual([]);
  });

  it("draws what a unit that gave everything away used to hold", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({ items: [], previewChanges: [{ field: "items", original: "20 GRAI" }] }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "GRAI", value: "gone", change: { direction: "down", from: "20" } }
    ]);
    // It has lines, so the shared "Was: ..." sentence never fires and the list is not empty.
    expect(popup.notes).not.toContain("No items.");
  });

  it("says nothing moved when the report's figure is the one already shown", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({ men: 12, previewChanges: [{ field: "men", original: "12" }] }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "men", value: "12" }]);
    expect(popup.notes).toEqual([]);
  });

  it("quotes the report on a foreign unit's recovered skills", () => {
    const popup = columnPopup(
      popupForCell(
        "skills",
        unit({ own: false, skills: [], previewChanges: [{ field: "skills", original: "" }] }),
        facts({
          derivedSkills: [
            { name: "combat", tag: "COMB", level: 3, turn: 71, coordinate: null, terrain: null }
          ]
        })
      )
    );
    expect(popup.lines[0]?.why).toBe("was: —");
  });

  it("the long order popup says another faction's orders are not in your report", () => {
    expect(
      columnPopup(popupForCell("longOrder", unit({ own: false }), facts())).notes
    ).toContain("Another faction's orders are not in your report.");
  });

  it("the long order popup says when one of ours wrote none", () => {
    expect(
      columnPopup(popupForCell("longOrder", unit({ own: true }), facts())).notes
    ).toContain("No long order this month.");
  });

  it("the long order popup quotes the order the unit wrote", () => {
    const popup = columnPopup(
      popupForCell("longOrder", unit({ own: true }), facts({ longOrder: "STUDY COMB" }))
    );
    expect(popup.lines).toEqual([{ label: "long order", value: "STUDY COMB" }]);
  });

  const longOrderPopup = (overrides: Partial<PopupFacts>) =>
    columnPopup(popupForCell("longOrder", unit({ own: true }), facts(overrides)));

  it("the long order popup names both sides when this month's differs from the report's", () => {
    const popup = longOrderPopup({ longOrder: "TAX", reportedLongOrder: reported("@study obse") });
    expect(popup.lines).toEqual([
      { label: "was", value: "@study obse" },
      { label: "long order", value: "TAX" }
    ]);
    expect(popup.notes).toEqual(["Changed since your report arrived."]);
  });

  it("the long order popup says the report arrived with none", () => {
    const popup = longOrderPopup({ longOrder: "MOVE N NE", reportedLongOrder: reported(null) });
    expect(popup.lines).toEqual([{ label: "long order", value: "MOVE N NE" }]);
    expect(popup.notes).toEqual(["Your report arrived with no long order for this unit."]);
  });

  it("the long order popup keeps the report's order when this month has none", () => {
    const popup = longOrderPopup({ longOrder: null, reportedLongOrder: reported("@work") });
    expect(popup.lines).toEqual([{ label: "was", value: "@work" }]);
    expect(popup.notes).toEqual(["No long order this month."]);
  });

  it("the long order popup says nothing changed when it did not", () => {
    const popup = longOrderPopup({
      longOrder: "@study obse",
      reportedLongOrder: reported("@study obse")
    });
    expect(popup.lines).toEqual([{ label: "long order", value: "@study obse" }]);
    expect(popup.notes).toEqual(["Nothing this month changes this."]);
  });

  it("the long order popup says when neither side has one", () => {
    const popup = longOrderPopup({ longOrder: null, reportedLongOrder: reported(null) });
    expect(popup.lines).toEqual([]);
    expect(popup.notes).toEqual(["No long order this month.", "Your report arrived with none either."]);
  });

  it("the long order popup ignores capitalisation and spacing but not the repeat marker", () => {
    const typed = longOrderPopup({
      longOrder: "@STUDY  OBSE",
      reportedLongOrder: reported("@study obse")
    });
    expect(typed.lines).toEqual([{ label: "long order", value: "@STUDY  OBSE" }]);
    expect(typed.notes).toEqual(["Nothing this month changes this."]);

    const marker = longOrderPopup({
      longOrder: "STUDY OBSE",
      reportedLongOrder: reported("@study obse")
    });
    expect(marker.lines).toEqual([
      { label: "was", value: "@study obse" },
      { label: "long order", value: "STUDY OBSE" }
    ]);
    expect(marker.notes).toEqual(["Changed since your report arrived."]);
  });

  it("the long order popup says when the report carried no orders template", () => {
    const popup = longOrderPopup({ longOrder: "TAX", reportedLongOrder: NO_ORDERS_TEMPLATE });
    expect(popup.lines).toEqual([{ label: "long order", value: "TAX" }]);
    expect(popup.notes).toEqual([
      "Your report carries no orders template, so there is nothing to compare with."
    ]);
  });

  it("the long order popup says when the template never listed this unit", () => {
    const popup = longOrderPopup({
      longOrder: "MOVE N",
      reportedLongOrder: { kind: "not-listed" }
    });
    expect(popup.lines).toEqual([{ label: "long order", value: "MOVE N" }]);
    expect(popup.notes).toEqual([
      "This unit is not in your report\u2019s orders template, so there is nothing to compare with."
    ]);
  });

  it("a unit with neither a long order nor a baseline says both", () => {
    const popup = longOrderPopup({ longOrder: null, reportedLongOrder: NO_ORDERS_TEMPLATE });
    expect(popup.lines).toEqual([]);
    expect(popup.notes).toEqual([
      "No long order this month.",
      "Your report carries no orders template, so there is nothing to compare with."
    ]);
  });

  // `ah-jzs9`: a study that cannot raise the level is not charged for, and the popup says why.
  it("the silver popup says a capped study costs nothing", () => {
    const capped = (limitingRaces: { tag: string; name: string }[]) =>
      columnPopup(
        popupForCell(
          "silver",
          unit({ own: true }),
          facts({
            silver: aUnitSilver({
              held: 900,
              atMonthEnd: 900,
              changes: [],
              noStudyFee: { skillName: "combat", ceilingLevel: 5, limitingRaces }
            })
          })
        )
      );

    const byRace = capped([{ tag: "GNOL", name: "gnoll" }]);
    expect(byRace.lines.map((line) => line.label)).not.toContain("studied");
    expect(byRace.notes).toContain(
      "No study fee: no gnoll may take combat past level 5, so this month costs nothing."
    );

    const bySkill = capped([]);
    expect(bySkill.notes).toContain(
      "No study fee: combat stops at level 5 for this unit, so this month costs nothing."
    );
  });

  // ah-kjy47 review finding 1: a month never added up has no month end to say costs nothing, so
  // the unread-line popup leaves the capped-study note out, as it did before the note moved.
  it("a month lost to an unread line says nothing of a capped study", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 900,
            atMonthEnd: null,
            doubt: "silver-never-read",
            noStudyFee: { skillName: "combat", ceilingLevel: 5, limitingRaces: [] }
          })
        })
      )
    );
    expect(popup.lines.map((line) => line.label)).toEqual(["silver", "at month end"]);
    expect(popupAsText(popup)).not.toContain("No study fee");
  });

  it("the capped-study note is the last thing said under the silver lines", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 900,
            atMonthEnd: 1060,
            upkeep: 40,
            changes: [{ amount: 200, cause: "taxed", line: 2, other: null }],
            noStudyFee: { skillName: "combat", ceilingLevel: 5, limitingRaces: [] }
          })
        })
      )
    );

    expect(popup.notes.length).toBeGreaterThan(0);
    expect(popup.notes[popup.notes.length - 1]).toBe(
      "No study fee: combat stops at level 5 for this unit, so this month costs nothing."
    );
  });

  // `ah-rgkk.4.3`, decision **V2**: the pair, then one line per cause, in the turn's own order.
  // The scene is the chosen mockup's - Collectors, holding 340, ending on 320.
  it("the silver popup draws the month's total as a pair and one line per cause", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 340,
            atMonthEnd: 320,
            changes: [
              { amount: 200, cause: "taxed", line: 2, other: null },
              { amount: 50, cause: "was-given", line: null, other: "Watch (1604)" },
              { amount: -60, cause: "studied", line: 3, other: null },
              { amount: -90, cause: "bought", line: 4, other: null },
              { amount: -40, cause: "gave-away", line: 5, other: "Scouts (1502)" }
            ]
          })
        })
      )
    );
    expect(popup.lines).toEqual([
      { label: "silver", value: "320", change: { direction: "down", from: "340" } },
      { label: "taxed", value: "+200", tone: "up" },
      { label: "was given", value: "+50", tone: "up", why: "from Watch (1604)" },
      { label: "studied", value: "-60", tone: "down" },
      { label: "bought", value: "-90", tone: "down" },
      { label: "gave away", value: "-40", tone: "down", why: "to Scouts (1502)" }
    ]);
  });

  it("draws priced shipments as one shipped line with their rate (ah-7ale.3)", () => {
    const shipment = (line: number, to: string, sent: string, weight: number, rate: number) => ({
      line,
      to,
      sent,
      weight,
      rate,
      cost: weight * rate,
      conditional: false
    });
    const shippedLine = (shipping: ReturnType<typeof shipment>[]) =>
      columnPopup(
        popupForCell(
          "silver",
          unit({ own: true }),
          facts({
            silver: aUnitSilver({
              held: 1000,
              atMonthEnd: 1000 - shipping.reduce((sum, one) => sum + one.cost, 0),
              changes: shipping.map((one) => ({
                amount: -one.cost,
                cause: "shipped" as const,
                line: one.line,
                other: null
              })),
              shipping
            })
          })
        )
      ).lines.find((line) => line.label === "shipped");

    expect(
      shippedLine([shipment(2, "901", "9 FUR", 9, 5), shipment(3, "902", "20 GRAI", 100, 5)])
    ).toEqual({ label: "shipped", value: "-545", tone: "down", why: "109 weight at 5 silver" });
    expect(
      shippedLine([shipment(2, "901", "9 FUR", 9, 15), shipment(3, "902", "9 FUR", 9, 5)])?.why
    ).toBe("9 weight at 5 silver and 9 weight at 15 silver");
  });

  it("shows an acceptance-unknown shipment as conditional and keeps the headline as a pair", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 1000,
            atMonthEnd: 1000,
            // acceptance is unknown: priced but not charged
            shipping: [
              {
                line: 2,
                to: "7003",
                sent: "9 FUR",
                weight: 9,
                rate: 5,
                cost: 45,
                conditional: true
              }
            ],
            changes: []
          })
        })
      )
    );
    expect(popup.lines[0]).toEqual({
      label: "silver",
      value: "1000 or 955",
      change: { direction: "down", from: "1000" }
    });
    expect(popup.lines.find((line) => line.label === "shipped")).toEqual({
      label: "shipped",
      value: "-45",
      tone: "down",
      why: "9 weight at 5 silver, if unit 7003 accepts"
    });
  });

  it("bounds the headline when a hex-mate's line could not be read (ah-0n2k.1)", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 522,
            income: 60,
            lateIncome: 60,
            atMonthEnd: 582,
            lateIncomeAtMost: true,
            changes: [{ amount: 60, cause: "entertained", line: 2, other: null }]
          })
        })
      )
    );

    // The headline carries the ceiling and keeps its pair; the cause line stays plain, so the
    // qualifier is not repeated three times in one small popup.
    expect(popup.lines[0]).toEqual({
      label: "silver",
      value: "582 at most",
      change: { direction: "up", from: "522" }
    });
    expect(popup.lines[1]).toEqual({
      label: "entertained",
      value: "+60",
      tone: "up",
      why: "arrives too late"
    });
    expect(popup.notes).toContain(
      "Another of your units here draws on the same pool and its line could not be read from the turn report, so this unit may be paid less than this."
    );
  });

  it("the silver popup shows no pair for a figure that did not move or could not be priced", () => {
    const still = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver({ held: 100, atMonthEnd: 100 }) })
      )
    );
    expect(still.lines[0]).toEqual({ label: "silver", value: "100" });

    const doubted = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver({ held: 100, atMonthEnd: null, doubt: "unknown-tax-base" }) })
      )
    );
    expect(doubted.lines[0]).toEqual({ label: "silver", value: "?" });
  });

  it("says the money is not known when the line lost it", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true, read: "nothing" }),
        facts({
          silver: aUnitSilver({
            held: 0,
            income: null,
            lateIncome: null,
            expense: null,
            upkeep: null,
            atMonthEnd: null,
            doubt: "silver-never-read"
          })
        })
      )
    );
    expect(popup.lines).toEqual([
      { label: "silver", value: "not known" },
      { label: "at month end", value: "not known" }
    ]);
    expect(popup.notes).toEqual([
      "This unit's line in the turn report could not be read, so how much silver it holds is not known. It is not zero \u2014 it was never read."
    ]);
  });

  it("shows silver it did read above a month it could not price", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({
          own: true,
          read: "partial",
          items: [{ tag: "SILV", name: "silver", amount: 7500 }]
        }),
        facts({
          silver: aUnitSilver({
            held: 7500,
            income: null,
            lateIncome: null,
            expense: null,
            upkeep: null,
            atMonthEnd: null,
            doubt: "unit-line-cut-short"
          })
        })
      )
    );
    expect(popup.lines).toEqual([
      { label: "silver", value: "7500" },
      { label: "at month end", value: "not known" }
    ]);
    expect(popup.notes).toEqual([
      "Part of this unit's line in the turn report could not be read, so this unit's month cannot be added up."
    ]);
  });

  it("the silver popup attributes each giver's contribution separately", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 6741,
            changes: [
              { amount: 144, cause: "was-given", line: 2, other: "HM (2000)" },
              { amount: 6597, cause: "was-given", line: null, other: "Other (2001)" }
            ]
          })
        })
      )
    );
    expect(popup.lines.slice(1)).toEqual([
      { label: "was given", value: "+144", tone: "up", why: "from HM (2000)" },
      { label: "was given", value: "+6597", tone: "up", why: "from Other (2001)" }
    ]);
  });

  // `ah-6c76`: two GIVE lines from one unit merge into its one line, and named it twice.
  it("the silver popup names a giver who gave twice once", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 15,
            changes: [
              { amount: 10, cause: "was-given", line: 2, other: "Ivanhoe, son of Cedric (683)" },
              { amount: 5, cause: "was-given", line: 3, other: "Ivanhoe, son of Cedric (683)" }
            ]
          })
        })
      )
    );
    expect(popup.lines.slice(1)).toEqual([
      { label: "was given", value: "+15", tone: "up", why: "from Ivanhoe, son of Cedric (683)" }
    ]);
  });

  // `SilverChangeCause` is generated, so the core may ship a cause this package has not been
  // taught: it still gets a line, a figure and a readable label.
  it("the silver popup gives a cause it has not been taught a line of its own", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 25,
            changes: [
              { amount: 25, cause: "found-treasure" as never, line: null, other: null }
            ]
          })
        })
      )
    );
    expect(popup.lines[1]).toEqual({ label: "found treasure", value: "+25", tone: "up" });
  });

  it("the silver popup names who gave and who was taken from", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 30,
            changes: [{ amount: 30, cause: "took", line: 2, other: "Watch (1604)" }]
          })
        })
      )
    );
    expect(popup.lines[1]?.why).toBe("from Watch (1604)");
  });

  it("the silver popup says which sources of a take the report does not show", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 70,
            changes: [
              { amount: 30, cause: "took", line: 2, other: "Watch (1604)" },
              { amount: 40, cause: "took-unshown", line: 2, other: "unit 1901" }
            ]
          })
        })
      )
    );
    expect(popup.lines[1]).toEqual({
      label: "took",
      value: "+70",
      tone: "up",
      why: "from Watch (1604), from unit 1901, which your report does not show"
    });
  });

  it("the silver popup says where a sharing unit's loan went", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 90,
            atMonthEnd: 0,
            changes: [{ amount: -90, cause: "lent", line: null, other: null }]
          })
        })
      )
    );
    expect(popup.lines.find((line) => line.label === "lent")).toMatchObject({
      value: "-90",
      why: "to a faction-mate's orders in this hex"
    });
  });

  it("the silver popup says who took a unit's silver", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 60,
            atMonthEnd: 0,
            changes: [{ amount: -60, cause: "was-taken", line: null, other: "Buyers (900)" }]
          })
        })
      )
    );
    expect(popup.lines.find((line) => line.label === "was taken")).toMatchObject({
      value: "-60",
      why: "by Buyers (900)"
    });
  });

  // `rules/form`: an empty formed unit's silver "will revert to the first unit you have in that
  // region" (`ah-09bu`).
  it("the silver popup says silver reverted from a unit that formed with nobody", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 1000,
            changes: [{ amount: 1000, cause: "gift-reverted", line: null, other: "new 1, formed by Ivanhoe (683)" }]
          })
        })
      )
    );
    expect(popup.lines.find((line) => line.label === "reverted")).toMatchObject({
      value: "+1000",
      why: "from new 1, formed by Ivanhoe (683), which formed with nobody"
    });
  });

  it("the silver popup of a unit that formed with nobody says where its silver reverted", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 0,
            changes: [
              { amount: 1000, cause: "was-given", line: 5, other: "Drones (3305)" },
              { amount: -1000, cause: "gift-reverted", line: null, other: "Drones (2404)" }
            ]
          })
        })
      )
    );
    expect(popup.lines.find((line) => line.label === "reverted")).toMatchObject({
      value: "-1000",
      why: "to Drones (2404), as this unit formed with nobody"
    });
  });

  it("the silver popup names the neighbours' money that paid", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            atMonthEnd: -1600,
            borrowedForOrders: 1600,
            changes: [{ amount: 1600, cause: "was-lent", line: null, other: null }]
          })
        })
      )
    );
    expect(popup.lines.find((line) => line.label === "was lent")).toMatchObject({
      value: "+1600",
      why: "by your units in this hex"
    });
    expect(popup.notes).not.toContain(
      "A faction-mate's silver in this hex pays for this unit's orders."
    );
  });

  it("the sentence stays where no `was lent` line is drawn", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            borrowedForOrders: 1600,
            sharedSilverForOrders: 1600,
            changes: []
          })
        })
      )
    );
    expect(popup.notes).toContain(
      "A faction-mate's silver in this hex pays for this unit's orders."
    );
  });

  // `ah-myko`: a loan for a faction-mate's orders inside the hex names the other unit or units,
  // word for word like the upkeep-loan lines (`docs/ui/ah-myko-order-loan-names-units.html`).
  describe("a loan inside the hex", () => {
    const silverWhy = (label: string, silver: Partial<UnitSilver>) =>
      columnPopup(popupForCell("silver", unit({ own: true }), facts({ silver: aUnitSilver(silver) }))).lines.find(
        (line) => line.label === label
      );
    const lent = (other: string, amount: number) => ({ amount: -amount, cause: "lent" as const, line: null, other });
    const wasLent = (other: string, amount: number) => ({ amount, cause: "was-lent" as const, line: null, other });

    it("the lender names the one unit it paid for", () => {
      expect(silverWhy("lent", { changes: [lent("Drones (3740)", 200)] })).toMatchObject({
        value: "-200",
        why: "to Drones (3740)"
      });
    });

    it("the lender names several units it paid for", () => {
      expect(
        silverWhy("lent", { changes: [lent("Drones (3740)", 100), lent("Drones (3741)", 100)] })
      ).toMatchObject({ value: "-200", why: "to Drones (3740) and Drones (3741)" });
    });

    it("the lender names every unit however many, with no count", () => {
      const ids = [3740, 3741, 3742, 3743, 3744, 3745, 3746];
      expect(
        silverWhy("lent", { changes: ids.map((id) => lent(`Drones (${id})`, 10)) })
      ).toMatchObject({
        value: "-70",
        why: "to Drones (3740), Drones (3741), Drones (3742), Drones (3743), Drones (3744), Drones (3745) and Drones (3746)"
      });
    });

    it("the borrower names the one unit that paid", () => {
      expect(
        silverWhy("was lent", { borrowedForOrders: 200, changes: [wasLent("Drones (3732)", 200)] })
      ).toMatchObject({ value: "+200", why: "by Drones (3732)" });
    });

    it("the borrower names several units that paid", () => {
      expect(
        silverWhy("was lent", {
          borrowedForOrders: 200,
          changes: [wasLent("Drones (3732)", 150), wasLent("Drones (3755)", 50)]
        })
      ).toMatchObject({ value: "+200", why: "by Drones (3732) and Drones (3755)" });
    });

    it("a unit lent at two moments by one sharer is named once", () => {
      expect(
        silverWhy("was lent", {
          borrowedForOrders: 200,
          changes: [wasLent("Drones (3732)", 150), wasLent("Drones (3732)", 50)]
        })
      ).toMatchObject({ value: "+200", why: "by Drones (3732)" });
    });

    it("the lender's in-hex names come first, then the passengers across a sailing", () => {
      expect(
        silverWhy("lent", {
          changes: [
            lent("Drones (3740)", 50),
            lent("Drones (3741)", 50),
            { amount: -200, cause: "lent", line: null, other: "Drones (10594)", place: "Lonthax (36,44)" }
          ]
        })
      ).toMatchObject({
        value: "-300",
        why: "to Drones (3740) and Drones (3741), and to Drones (10594), arriving by fleet from Lonthax (36,44)"
      });
    });

    it("the borrower's in-hex lenders come first, then where its fleet lands", () => {
      expect(
        silverWhy("was lent", {
          borrowedForOrders: 250,
          changes: [
            wasLent("Drones (3732)", 50),
            { amount: 200, cause: "was-lent", line: null, other: "Drones (9508)", place: "ocean (38,44)" }
          ]
        })
      ).toMatchObject({
        value: "+250",
        why: "by Drones (3732), and by Drones (9508), where its fleet lands in ocean (38,44)"
      });
    });

    it("a part no unit can be named for keeps today's words, after the names", () => {
      expect(
        silverWhy("lent", {
          changes: [lent("Drones (3740)", 50), { amount: -20, cause: "lent", line: null, other: null }]
        })
      ).toMatchObject({ value: "-70", why: "to Drones (3740), and to a faction-mate's orders in this hex" });
      expect(
        silverWhy("was lent", {
          borrowedForOrders: 70,
          changes: [wasLent("Drones (3732)", 50), { amount: 20, cause: "was-lent", line: null, other: null }]
        })
      ).toMatchObject({ value: "+70", why: "by Drones (3732), and by your units in this hex" });
    });
  });

  // `ah-kjq5`: a STUDY fee lent across a fleet's move names the other unit and its hex
  // (`docs/ui/ah-kjq5-loan-across-a-sailing.html`).
  describe("a loan across a sailing", () => {
    const silverWhy = (label: string, silver: Partial<UnitSilver>) =>
      columnPopup(popupForCell("silver", unit({ own: true }), facts({ silver: aUnitSilver(silver) }))).lines.find(
        (line) => line.label === label
      );

    it("the passenger's line names its lender where its fleet lands", () => {
      expect(
        silverWhy("was lent", {
          borrowedForOrders: 200,
          borrowedWhereFleetLands: "ocean (38,44)",
          changes: [{ amount: 200, cause: "was-lent", line: null, other: "Drones (9508)", place: "ocean (38,44)" }]
        })
      ).toMatchObject({ value: "+200", why: "by Drones (9508), where its fleet lands in ocean (38,44)" });
    });

    it("the passenger's line names every lender, and the hex once", () => {
      expect(
        silverWhy("was lent", {
          borrowedForOrders: 200,
          changes: [
            { amount: 30, cause: "was-lent", line: null, other: "Drones (9508)", place: "ocean (38,44)" },
            { amount: 170, cause: "was-lent", line: null, other: "Drones (9579)", place: "ocean (38,44)" }
          ]
        })
      ).toMatchObject({
        value: "+200",
        why: "by Drones (9508) and Drones (9579), where its fleet lands in ocean (38,44)"
      });
    });

    it("the lender's line names the passenger and the hex it sails from", () => {
      expect(
        silverWhy("lent", {
          changes: [{ amount: -200, cause: "lent", line: null, other: "Drones (10594)", place: "Lonthax (36,44)" }]
        })
      ).toMatchObject({ value: "-200", why: "to Drones (10594), arriving by fleet from Lonthax (36,44)" });
    });

    it("a sailing lender names its passenger where its fleet lands", () => {
      expect(
        silverWhy("lent", {
          changes: [{ amount: -200, cause: "lent", line: null, other: "Drones (10594)", lands: "ocean (38,44)" }]
        })
      ).toMatchObject({ value: "-200", why: "to Drones (10594), where its fleet lands in ocean (38,44)" });
    });

    it("a sailing lender names every unit it paid where its fleet lands, and the hex once", () => {
      expect(
        silverWhy("lent", {
          changes: [
            { amount: -200, cause: "lent", line: null, other: "Drones (10594)", lands: "ocean (38,44)" },
            { amount: -200, cause: "lent", line: null, other: "Drones (10603)", lands: "ocean (38,44)" }
          ]
        })
      ).toMatchObject({
        value: "-400",
        why: "to Drones (10594) and Drones (10603), where its fleet lands in ocean (38,44)"
      });
    });

    it("a sailing lender names a unit already standing where it lands in the same list", () => {
      expect(
        silverWhy("lent", {
          changes: [
            { amount: -200, cause: "lent", line: null, other: "Drones (10594)", lands: "ocean (38,44)" },
            { amount: -50, cause: "lent", line: null, other: "Drones (9579)", lands: "ocean (38,44)" }
          ]
        })
      ).toMatchObject({
        value: "-250",
        why: "to Drones (10594) and Drones (9579), where its fleet lands in ocean (38,44)"
      });
    });

    it("a sailing lender joins three or more units with commas, and names the hex once", () => {
      expect(
        silverWhy("lent", {
          changes: [
            { amount: -200, cause: "lent", line: null, other: "Drones (10594)", lands: "ocean (38,44)" },
            { amount: -200, cause: "lent", line: null, other: "Drones (10603)", lands: "ocean (38,44)" },
            { amount: -50, cause: "lent", line: null, other: "Drones (9579)", lands: "ocean (38,44)" }
          ]
        })
      ).toMatchObject({
        value: "-450",
        why: "to Drones (10594), Drones (10603) and Drones (9579), where its fleet lands in ocean (38,44)"
      });
    });

    it("the lender's line names each passenger with its own hex", () => {
      expect(
        silverWhy("lent", {
          changes: [
            { amount: -200, cause: "lent", line: null, other: "Drones (10594)", place: "Lonthax (36,44)" },
            { amount: -200, cause: "lent", line: null, other: "Drones (10599)", place: "plain (37,43)" }
          ]
        })
      ).toMatchObject({
        value: "-400",
        why: "to Drones (10594), arriving by fleet from Lonthax (36,44), and Drones (10599), arriving by fleet from plain (37,43)"
      });
    });

    it("the lender's in-hex loan keeps today's clause and the passengers follow it", () => {
      expect(
        silverWhy("lent", {
          changes: [
            { amount: -50, cause: "lent", line: null, other: null },
            { amount: -200, cause: "lent", line: null, other: "Drones (10594)", place: "Lonthax (36,44)" }
          ]
        })
      ).toMatchObject({
        value: "-250",
        why: "to a faction-mate's orders in this hex, and to Drones (10594), arriving by fleet from Lonthax (36,44)"
      });
    });

    it("a passenger lent in its own hex too keeps today's clause first", () => {
      expect(
        silverWhy("was lent", {
          borrowedForOrders: 250,
          changes: [
            { amount: 50, cause: "was-lent", line: null, other: null },
            { amount: 200, cause: "was-lent", line: null, other: "Drones (9508)", place: "ocean (38,44)" }
          ]
        })
      ).toMatchObject({
        value: "+250",
        why: "by your units in this hex, and by Drones (9508), where its fleet lands in ocean (38,44)"
      });
    });

    it("the fallback sentence names where the fleet lands", () => {
      const popup = columnPopup(
        popupForCell(
          "silver",
          unit({ own: true }),
          facts({
            silver: aUnitSilver({
              borrowedForOrders: 200,
              sharedSilverForOrders: 200,
              borrowedWhereFleetLands: "ocean (38,44)",
              changes: []
            })
          })
        )
      );
      expect(popup.notes).toContain(
        "A faction-mate's silver where its fleet lands, in ocean (38,44), pays for this unit's orders."
      );
      expect(popup.notes).not.toContain("A faction-mate's silver in this hex pays for this unit's orders.");
    });
  });

  it("the silver popup merges two takers into one line", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 60,
            atMonthEnd: 0,
            changes: [
              { amount: -40, cause: "was-taken", line: null, other: "Buyers (900)" },
              { amount: -20, cause: "was-taken", line: null, other: "Scouts (901)" }
            ]
          })
        })
      )
    );
    expect(popup.lines.find((line) => line.label === "was taken")).toMatchObject({
      value: "-60",
      why: "by Buyers (900) and Scouts (901)"
    });
  });

  it("the silver popup prices a purchase from the item ledger", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({
          own: true,
          itemChanges: [
            {
              tag: "HORS",
              name: "horse",
              delta: 2,
              cause: "bought",
              line: 7,
              unitPrice: 45,
              other: null,
              isMan: false
            }
          ]
        }),
        facts({
          silver: aUnitSilver({
            held: 100,
            atMonthEnd: 10,
            changes: [{ amount: -90, cause: "bought", line: 7, other: null }]
          })
        })
      )
    );
    expect(popup.lines[1]?.why).toBe("2 horses at 45 each");
  });

  // ah-yvgi: Farmers (3493) in Aportheo read "sold 114 livestocks at 21 each"; the report's own
  // plural is "livestock", and the core now carries it on the change.
  it("the silver popup counts goods with the plural the report prints", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({
          own: true,
          itemChanges: [
            {
              tag: "LIVE",
              name: "livestock",
              plural: "livestock",
              delta: -114,
              cause: "sold",
              line: 4,
              unitPrice: 21,
              other: null,
              isMan: false
            }
          ]
        }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 2394,
            changes: [{ amount: 2394, cause: "sold", line: 4, other: null }]
          })
        })
      )
    );
    expect(popup.lines.find((line) => line.label === "sold")?.why).toBe("114 livestock at 21 each");
  });

  it("the silver popup says when a unit taxes or works without an order", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 250,
            taxesByFlag: true,
            worksByDefault: true,
            changes: [
              { amount: 200, cause: "taxed", line: null, other: null },
              { amount: 50, cause: "worked", line: null, other: null }
            ]
          })
        })
      )
    );
    expect(popup.lines[1]?.why).toBe("set to tax every turn");
    expect(popup.lines[2]?.why).toBe("no month-long order, arrives too late");
  });

  // `rules/economy_taxingpillaging`: without Combat skill a man taxes only with a weapon or mount
  // he can use, so the taxed row says how many of the unit's men can (`ah-91xus`).
  describe("a partly armed taxer's taxed row", () => {
    const taxedWhy = (overrides: Parameters<typeof aUnitSilver>[0], line: number | null) =>
      columnPopup(
        popupForCell(
          "silver",
          unit({ own: true }),
          facts({
            silver: aUnitSilver({
              held: 2500,
              atMonthEnd: 3900,
              changes: [{ amount: 1400, cause: "taxed", line, other: null }],
              ...overrides
            })
          })
        )
      ).lines.find((row) => row.label === "taxed")?.why;

    it("follows the every-turn words with the count", () => {
      expect(taxedWhy({ taxesByFlag: true, taxReady: { ready: 28, men: 445 } }, null)).toBe(
        "set to tax every turn, 28 of 445 men can tax"
      );
    });

    it("is the count alone under a TAX order", () => {
      expect(taxedWhy({ taxReady: { ready: 28, men: 445 } }, 3)).toBe("28 of 445 men can tax");
    });

    it("counts one man", () => {
      expect(taxedWhy({ taxesByFlag: true, taxReady: { ready: 1, men: 445 } }, null)).toBe(
        "set to tax every turn, 1 of 445 men can tax"
      );
    });

    it("says nothing new when every man can tax", () => {
      expect(taxedWhy({ taxesByFlag: true }, null)).toBe("set to tax every turn");
      expect(taxedWhy({}, 3)).toBeUndefined();
    });
  });

  // `rules/sequenceofevents`: ENTERTAIN and WORK are processed after STUDY, BUY and BUILD, so a
  // wage cannot pay for any of them.
  it("the silver popup says that wages arrive too late", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 20,
            changes: [{ amount: 20, cause: "entertained", line: 2, other: null }]
          })
        })
      )
    );
    expect(popup.lines[1]?.why).toBe("arrives too late");
  });

  it("the silver popup draws upkeep only while the column counts it", () => {
    const silver = aUnitSilver({
      held: 340,
      atMonthEnd: 400,
      upkeep: 80,
      changes: [{ amount: 60, cause: "taxed", line: 2, other: null }]
    });
    const counted = columnPopup(
      popupForCell("silver", unit({ own: true }), facts({ silver, countUpkeep: true }))
    );
    expect(counted.lines[0]).toEqual({
      label: "silver",
      value: "320",
      change: { direction: "down", from: "340" }
    });
    expect(counted.lines.at(-1)).toEqual({ label: "upkeep", value: "-80", tone: "down" });

    const uncounted = columnPopup(
      popupForCell("silver", unit({ own: true }), facts({ silver, countUpkeep: false }))
    );
    expect(uncounted.lines[0]).toEqual({
      label: "silver",
      value: "400",
      change: { direction: "up", from: "340" }
    });
    expect(uncounted.lines.map((line) => line.label)).not.toContain("upkeep");
  });

  // Decision **W1**: one amber line at the foot, each sentence naming the mark it explains.
  it("the silver popup explains a red figure that ends below zero", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver({ held: 0, atMonthEnd: -60 }) })
      )
    );
    expect(popup.warning).toBe("A red figure in the cell: this unit ends the month 60 short.");
  });

  // `ah-ottr`: the red figure is gone for a unit in credit, so its footnote goes too, and the
  // reason opens the popup in red instead.
  describe("a unit whose orders cannot be paid", () => {
    const silverPopup = (silver: Partial<UnitSilver>, silverWarned = false) =>
      columnPopup(
        popupForCell(
          "silver",
          unit({ own: true }),
          facts({ silver: aUnitSilver(silver), silverWarned, countUpkeep: false })
        )
      );

    it("opens with how many a cut purchase buys of how many were ordered", () => {
      const popup = silverPopup({
        held: 0,
        atMonthEnd: 33,
        shortForOrders: 8650,
        shortOn: "buy",
        shortBuy: { ordered: 50, bought: 9, orderedNamed: "50 gems" }
      });
      expect(popup.alert).toBe("8650 short: it buys 9 of the 50 gems ordered.");
      expect(popup.warning).toBeNull();
      expect(popup.notes.join(" ")).not.toContain("short of what");
    });

    it("says a purchase it can pay none of buys none", () => {
      const popup = silverPopup({
        held: 120,
        atMonthEnd: 120,
        shortForOrders: 2010,
        shortOn: "buy",
        shortBuy: { ordered: 10, bought: 0, orderedNamed: "10 gems" }
      });
      expect(popup.alert).toBe("2010 short: it buys none of the 10 gems ordered.");
    });

    it("keeps today's sentence, moved to the top, for any other order", () => {
      const said = (shortOn: UnitSilver["shortOn"]) =>
        silverPopup({ held: 100, atMonthEnd: 12, shortForOrders: 38, shortOn }).alert;
      expect(said("study")).toBe("38 short of what its study costs.");
      expect(said("produce")).toBe("38 short of what its production costs.");
      expect(said("cast")).toBe("38 short of what its casting costs.");
      expect(said("give")).toBe("38 short of what it gives away.");
      // A refused TRANSPORT's fee, beside a study refused on its own line (`ah-01c9d`).
      expect(said("ship")).toBe("38 short of what its shipping costs.");
      expect(said(null)).toBe("38 short of what its orders cost.");
      // A purchase the core could not tie to one line is named the plain way.
      expect(said("buy")).toBe("38 short of what its purchase costs.");
    });

    it("drops the lower shortfall sentence and the red-figure footnote", () => {
      const popup = silverPopup({ held: 100, atMonthEnd: 12, shortForOrders: 38, shortOn: "study" });
      expect(popup.notes).not.toContain("This unit is 38 short of what its study costs.");
      expect(popup.warning).toBeNull();
    });

    it("says both amounts for a unit in debt that is also short, once", () => {
      const popup = silverPopup({ held: 40, atMonthEnd: -50, shortForOrders: 30, shortOn: "study" });
      expect(popup.alert).toBe("Ends the month 50 short, and 30 short of what its study costs.");
      expect(popup.warning).toBeNull();
    });

    it("still explains the warning mark, and nothing else, below", () => {
      const popup = silverPopup({ held: 100, atMonthEnd: 12, shortForOrders: 38, shortOn: "study" }, true);
      expect(popup.warning).toBe(
        "⚠ in the cell: a check warns about this unit's money. Select the unit to read it in the Problems panel."
      );
    });

    it("is read first by a screen reader", () => {
      const popup = silverPopup({ held: 100, atMonthEnd: 12, shortForOrders: 38, shortOn: "study" });
      expect(popupAsText(popup).startsWith("38 short of what its study costs. ")).toBe(true);
    });

    it("has no first line when nothing is short", () => {
      expect(silverPopup({ held: 100, atMonthEnd: 100, shortForOrders: 0 }).alert).toBeNull();
      expect(silverPopup({ held: 0, atMonthEnd: -60, shortForOrders: 0 }).alert).toBeNull();
    });
  });

  it("the silver popup explains the warning mark", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver({ held: 100, atMonthEnd: 100 }), silverWarned: true })
      )
    );
    expect(popup.warning).toBe(
      "⚠ in the cell: a check warns about this unit's money. Select the unit to read it in the Problems panel."
    );
  });

  it("the silver popup explains both marks in one amber line", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver({ held: 0, atMonthEnd: -60 }), silverWarned: true })
      )
    );
    expect(popup.warning).toBe(
      "A red figure in the cell: this unit ends the month 60 short. ⚠ in the cell: a check warns about this unit's money. Select the unit to read it in the Problems panel."
    );
  });

  // ah-5znb, failed verification: a lone sharer in the navigator's desert (12,10) whose STUDY and
  // upkeep nothing visible can pay. Its hex's silver is pooled, so the core anchors the shortfall
  // to the hex and names no unit - `silverWarned` is false, and the popup used to read that silence
  // as "shared silver covers it" while leaving out the allied-upkeep sentence
  // (rules/economy_maintenance names allied silver and food as the last payment sources).
  it("a unit in a hex whose shared silver falls short is told an ally might feed it", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            expense: 10,
            atMonthEnd: -10,
            upkeep: 10,
            sharedSilverCoverage: "shortfall"
          }),
          silverWarned: false,
          silverHexShort: true,
          countUpkeep: true
        })
      )
    );
    expect(popup.notes).toContain(
      "This unit may avoid starvation if a same-region allied unit is sharing silver or food."
    );
    expect(popup.notes).not.toContain("Shared silver in this hex covers the shortfall.");
  });

  // ah-s6gk, found verifying ah-rjz2: Drone (13432) in swamp (10,50) holds 24, its STUDY STEA is
  // refused for want of the 50 fee, and it pays its 10 upkeep itself - 14 left. The refusal warns,
  // so the amber line stays, but nothing about it is starvation (rules/economy_maintenance).
  it("a warned unit that pays its own upkeep is not told an ally might feed it", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 24,
            atMonthEnd: 24,
            upkeep: 10,
            refused: [{ cause: "studied", line: 3, cost: 50, available: 24, afterSpending: false }]
          }),
          silverWarned: true,
          countUpkeep: true
        })
      )
    );
    expect(popup.notes.join(" ")).not.toContain("may avoid starvation");
    expect(popup.warning).toBe(
      "⚠ in the cell: a check warns about this unit's money. Select the unit to read it in the Problems panel."
    );
  });

  // ah-0jxx: the forecast's explicit unjudged result must not be read as coverage.
  it("a short unit beside a doubted sharer is not told shared silver covers it", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            expense: 10,
            atMonthEnd: -10,
            poolDoubted: true,
            sharedSilverCoverage: "unjudged"
          }),
          silverWarned: false,
          countUpkeep: true
        })
      )
    );
    expect(popup.notes).not.toContain("Shared silver in this hex covers the shortfall.");
  });

  // ah-pbxj: that short unit is told why no warning appears.
  const UNJUDGED =
    "Shared silver in this hex could not be added up, because a sharing unit's month is uncertain, so whether it covers this unit's shortfall cannot be said.";
  const doubtedPoolNotes = (
    atMonthEnd: number | null,
    more: {
      silverWarned?: boolean;
      silverHexShort?: boolean;
      sharedSilverCoverage?: "shortfall" | "unjudged";
    } = {}
  ) => {
    const { sharedSilverCoverage, ...diagnostics } = more;
    return columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 0,
            expense: 10,
            atMonthEnd,
            poolDoubted: true,
            sharedSilverCoverage: sharedSilverCoverage ?? "unjudged"
          }),
          silverWarned: false,
          countUpkeep: true,
          ...diagnostics
        })
      )
    ).notes;
  };

  it("a short unit beside a doubted sharer is told the pool could not be added up, first", () => {
    // `ah-3aaj` moved the sentence from the notes to the popup's opening lines.
    const notes = doubtedPoolNotes(-10);
    expect(notes).not.toContain(UNJUDGED);
    expect(notes).not.toContain("Shared silver in this hex covers the shortfall.");
  });

  // ah-3aaj: the cell no longer claims the shortfall, so the hover opens with why and gives the
  // amount on the unit's own purse, and says nothing else that calls the shortfall certain.
  const unjudgedPopup = (silver: Partial<UnitSilver>, silverWarned = false) =>
    columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({ poolDoubted: true, sharedSilverCoverage: "unjudged", ...silver }),
          silverWarned,
          countUpkeep: true
        })
      )
    );

  it("a dependant that would end the month in debt opens with the sentence and its own figure", () => {
    const popup = unjudgedPopup({ held: 0, expense: 500, atMonthEnd: -500, upkeep: 0 });
    expect(popup.caveat).toEqual([
      UNJUDGED,
      "On its own purse this unit would end the month at -500."
    ]);
    expect(popup.alert).toBeNull();
    expect(popup.notes).not.toContain(UNJUDGED);
    // The cell is not red, so the popup does not explain a red figure.
    expect(popup.warning).toBeNull();
    expect(popupAsText(popup).startsWith(`${UNJUDGED} On its own purse`)).toBe(true);
  });

  it("a dependant in debt for its orders as well keeps one own-purse line, and no red line", () => {
    const popup = unjudgedPopup({
      held: 0,
      expense: 500,
      atMonthEnd: -500,
      upkeep: 0,
      shortForOrders: 30,
      shortOn: "study"
    });
    expect(popup.caveat).toEqual([
      UNJUDGED,
      "On its own purse this unit would end the month at -500."
    ]);
    expect(popup.alert).toBeNull();
    expect(popup.notes.some((note) => note.includes("30 short"))).toBe(false);
  });

  it("a dependant in credit but short for its orders gives the shortfall on its own purse", () => {
    const popup = unjudgedPopup({
      held: 135,
      expense: 95,
      atMonthEnd: 40,
      upkeep: 0,
      shortForOrders: 95,
      shortOn: "buy",
      lateIncome: 60
    });
    expect(popup.caveat).toEqual([
      UNJUDGED,
      "On its own purse this unit would be 95 short of paying for its orders."
    ]);
    expect(popup.alert).toBeNull();
    expect(popup.notes.some((note) => note.includes("95 short"))).toBe(false);
  });

  it("a dependant in credit and not short has no opening lines", () => {
    const popup = unjudgedPopup({ held: 40, atMonthEnd: 40, upkeep: 0 });
    expect(popup.caveat ?? []).toEqual([]);
  });

  it("the ⚠ sentence stays beside the opening lines", () => {
    const popup = unjudgedPopup({ held: 0, expense: 500, atMonthEnd: -500, upkeep: 0 }, true);
    expect(popup.warning).toBe(
      "⚠ in the cell: a check warns about this unit's money. Select the unit to read it in the Problems panel."
    );
  });

  it("a judged pool keeps its red first line and has no opening lines", () => {
    const popup = unjudgedPopup({
      held: 135,
      expense: 95,
      atMonthEnd: 40,
      upkeep: 0,
      shortForOrders: 95,
      shortOn: "buy",
      sharedSilverCoverage: "shortfall"
    });
    expect(popup.caveat ?? []).toEqual([]);
    expect(popup.alert).not.toBeNull();
  });

  it("a shortfall judgement gets no unjudged-pool note when a warning is also present", () => {
    expect(
      doubtedPoolNotes(-10, {
        silverWarned: true,
        sharedSilverCoverage: "shortfall"
      })
    ).not.toContain(UNJUDGED);
  });

  it("a short unit in a hex found short gets no unjudged-pool note", () => {
    expect(
      doubtedPoolNotes(-10, {
        silverHexShort: true,
        sharedSilverCoverage: "shortfall"
      })
    ).not.toContain(UNJUDGED);
  });

  it("a unit beside a doubted sharer that is not short gets no unjudged-pool note", () => {
    expect(doubtedPoolNotes(5)).not.toContain(UNJUDGED);
  });

  it("a unit with no month-end figure gets no unjudged-pool note", () => {
    expect(doubtedPoolNotes(null)).not.toContain(UNJUDGED);
  });

  it("the silver popup leaves an unmarked cell without an amber line", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver({ held: 100, atMonthEnd: 100 }) })
      )
    );
    expect(popup.warning).toBeNull();
  });

  // Decision **N2**: the six notes whose whole content the lines now restate stop being drawn on
  // this surface; every caveat stays.
  it("the silver popup drops the notes its lines already say", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silverWarned: true,
          countUpkeep: true,
          silver: aUnitSilver({
            held: 0,
            atMonthEnd: 280,
            upkeep: 10,
            unclaimedContended: true,
            received: 50,
            givers: ["Watch (1604)"],
            taken: 30,
            takenFrom: ["Scouts (1502)"],
            takenUnshown: 40,
            takenUnshownFrom: ["unit 1901"],
            givenToNobody: 10,
            taxesByFlag: true,
            worksByDefault: true,
            changes: [
              { amount: 200, cause: "taxed", line: null, other: null },
              { amount: 50, cause: "was-given", line: null, other: "Watch (1604)" }
            ]
          })
        })
      )
    );
    const said = popup.notes.join(" ");
    for (const restated of ["was given", "took", "taxes every turn", "no month-long order"]) {
      expect(said.toLowerCase()).not.toContain(restated.toLowerCase());
    }
    expect(popup.notes).toContain(
      "There is not enough unclaimed silver to feed every unit that needs it."
    );
  });

  // A doubted month draws no cause lines at all, so there is nothing to have restated the notes:
  // dropping them then would take the sentence away and put nothing in its place.
  it("the silver popup keeps every note for a month it cannot add up", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 100,
            atMonthEnd: null,
            doubt: "unknown-tax-base",
            received: 50,
            givers: ["Watch (1604)"],
            givenToNobody: 10,
            taxesByFlag: true,
            changes: []
          })
        })
      )
    );
    const said = popup.notes.join(" ");
    expect(said).toContain("Includes 50");
    expect(said).toContain("Includes 10 given away to nobody.");
    expect(said).toContain("set to tax every turn");
  });

  it("the silver popup keeps the taxing note for a unit that taxes nothing", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 100,
            atMonthEnd: 60,
            taxesByFlag: true,
            changes: [{ amount: -40, cause: "studied", line: 2, other: null }]
          })
        })
      )
    );
    expect(popup.notes.join(" ")).toContain("set to tax every turn");
  });

  it("the silver popup draws no line for a cause whose movements cancel", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 100,
            atMonthEnd: 100,
            changes: [
              { amount: 40, cause: "was-given", line: null, other: "Watch (1604)" },
              { amount: -40, cause: "was-given", line: null, other: "Watch (1604)" }
            ]
          })
        })
      )
    );
    expect(popup.lines).toEqual([{ label: "silver", value: "100" }]);
  });

  it("the silver popup says a doubted month cannot be added up", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({
          silver: aUnitSilver({
            held: 100,
            atMonthEnd: null,
            doubt: "unknown-tax-base",
            changes: []
          })
        })
      )
    );
    expect(popup.lines).toEqual([{ label: "silver", value: "?" }]);
    expect(popup.notes[0]).toBe(
      "This month cannot be added up, so what moved this unit's silver is not listed."
    );
  });

  it("an_unpriced_shipment_reads_as_a_question_mark_with_a_note_for_each_cause", () => {
    const shipped = (flags: boolean) =>
      columnPopup(
        popupForCell(
          "silver",
          unit({ own: true }),
          facts({
            silver: aUnitSilver({
              held: 100,
              doubt: "unpriced-shipment",
              expense: null,
              atMonthEnd: null,
              changes: [],
              shippingDistanceUnknown: flags,
              shippingTargetUnshown: flags
            })
          })
        )
      );
    const both = shipped(true);
    expect(both.lines).toEqual([{ label: "silver", value: "?" }]);
    expect(both.notes).toEqual([
      "This month cannot be added up, so what moved this unit's silver is not listed.",
      "The distance a shipment must travel is not known, so what it costs cannot be said.",
      "A shipment's target is not in your report, so what it costs cannot be said."
    ]);
    expect(shipped(false).notes).toEqual([
      "This month cannot be added up, so what moved this unit's silver is not listed."
    ]);
  });

  it("the silver popup shows no working for a row the game dissolves", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver({ held: 100 }), dissolving: true })
      )
    );
    expect(popup.lines).toEqual([]);
    expect(popup.notes).toContain(
      "The game dissolves this unit before the month ends, so it has no month end."
    );
  });

  it("the silver popup says only our own units have a forecast", () => {
    expect(columnPopup(popupForCell("silver", unit({ own: false }), facts())).notes).toContain(
      "Only your own units have a silver forecast."
    );
  });

  it("a popup with more lines than it can show says how many were left out", () => {
    const items = Array.from({ length: 19 }, (_, index) => ({
      name: `thing${index}`,
      tag: `T${index}`,
      amount: 20 - index
    }));
    const popup = columnPopup(popupForCell("items", unit({ items }), facts()));
    expect(popup.lines).toHaveLength(12);
    expect(popup.notes).toContain("… and 7 more; select the unit to see them all.");
  });
});

describe("popupAsText", () => {
  it("reads as sentences without repeating the column name", () => {
    const text = popupAsText({
      title: "Braves (1487) — items",
      lines: [
        { label: "silver SILV", value: "40", change: { direction: "up", from: "36" } },
        {
          label: "grain GRAI",
          value: "2",
          change: { direction: "down", from: "3" },
          why: "1 eaten"
        }
      ],
      notes: ["was: 36 SILV, 3 GRAI."],
      warning: "This month is only partly counted.",
      alert: null,
      month: "changes"
    });
    expect(text).toBe(
      "silver SILV 40, up from 36. grain GRAI 2, down from 3, 1 eaten. was: 36 SILV, 3 GRAI. This month is only partly counted."
    );
  });

  it("says nothing about a change a line does not carry", () => {
    expect(
      popupAsText({ title: "x", lines: [{ label: "men", value: "12" }], notes: [], warning: null, alert: null, month: null })
    ).toBe("men 12.");
  });
});

describe("the skills popup's chain and its sentences (ah-rgkk.2.3)", () => {
  const skill = (name: string, tag: string, level: number, points: number) => ({
    name,
    tag,
    level,
    points
  });

  const own = (overrides: Partial<PreviewedUnit> = {}) =>
    unit({ own: true, previewChanges: [{ field: "skills", original: "COMB 2 (90)" }], ...overrides });

  const skillsPopup = (u: PreviewedUnit, f = facts()) =>
    columnPopup(popupForCell("skills", u, f));

  const forecast = (overrides: Partial<StudyForecast> = {}): StudyForecast => ({
    tag: "COMB",
    name: "combat",
    levelBefore: 1,
    pointsBefore: 53,
    monthsNumerator: 1,
    monthsDenominator: 1,
    teachers: [],
    halvedOutsideABuilding: false,
    pointsAfter: 98,
    levelAfter: 2,
    ceilingLevel: 5,
    limitingRaces: [],
    cannotRaiseTheLevel: false,
    doubts: [],
    ...overrides
  });

  it("the skills popup draws what the report said and what the market left", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53)]
      })
    );
    expect(popup.lines).toEqual([
      {
        label: "combat COMB",
        value: "1 (53)",
        steps: [
          { value: "2 (90)", mark: "reported" },
          { value: "1 (53)", mark: "down" }
        ]
      }
    ]);
  });

  it("the skills popup draws one figure for a skill this month did not touch", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 2, 90)]
      })
    );
    expect(popup.lines).toEqual([{ label: "combat COMB", value: "2 (90)" }]);
  });

  it("the skills popup draws one figure for a unit the orders left alone", () => {
    const popup = skillsPopup(
      unit({ own: true, skills: [skill("combat", "COMB", 2, 90)] })
    );
    expect(popup.lines).toEqual([{ label: "combat COMB", value: "2 (90)" }]);
  });

  it("a skill diluted out of the list ends its chain at gone", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 1, 30), skill("riding", "RIDI", 1, 30)],
        skills: [skill("combat", "COMB", 0, 6)]
      })
    );
    expect(popup.lines[1]).toEqual({
      label: "riding RIDI",
      value: "gone",
      steps: [
        { value: "1 (30)", mark: "reported" },
        { value: "gone", mark: "down" }
      ]
    });
    expect(popup.notes).toContain("Riding drops below one point per man, so the unit loses it.");
  });

  it("a skill the arriving men brought starts its chain at none", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53), skill("observation", "OBSE", 0, 25)]
      })
    );
    expect(popup.lines[1]!.steps).toEqual([
      { value: "none", mark: "reported" },
      { value: "0 (25)", mark: "up" }
    ]);
  });

  it("the skills popup keeps the report's order, not the core's tag order", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("lumberjack", "LUMB", 2, 90), skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53), skill("lumberjack", "LUMB", 1, 53)]
      })
    );
    expect(popup.lines.map((line) => line.label)).toEqual(["lumberjack LUMB", "combat COMB"]);
  });

  it("the skills popup says who joined and what they brought", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53)],
        skillMerges: [
          {
            cause: "given",
            from: "1502",
            men: 2,
            menBefore: 4,
            menArriving: [],
            countInferred: false,
            arrivingSkills: [skill("observation", "OBSE", 3, 180)],
            skills: []
          }
        ]
      }),
      facts({ unitNames: new Map([[unitRowKey(HERE, "1502"), "Scouts"]]) })
    );
    expect(popup.notes).toContain("2 men joined from Scouts (1502), bringing observation 3.");
  });

  it("the skills popup names the giver in this row's own hex", () => {
    const popup = skillsPopup(
      own({
        regionId: "1:8,54",
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53)],
        skillMerges: [
          {
            cause: "given",
            from: "new-1",
            men: 2,
            menBefore: 4,
            menArriving: [],
            countInferred: false,
            arrivingSkills: [],
            skills: []
          }
        ]
      }),
      facts({
        unitNames: unitNamesByRow([
          { regionId: "1:7,53", unitId: "new-1", name: "North Scouts" },
          { regionId: "1:8,54", unitId: "new-1", name: "South Scouts" }
        ])
      })
    );

    expect(popup.notes).toContain("2 men joined from South Scouts (new-1).");
  });

  it("the skills popup names a giver the table is not drawing", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53)],
        skillMerges: [
          {
            cause: "given",
            from: "1502",
            men: 2,
            menBefore: 4,
            menArriving: [],
            countInferred: false,
            arrivingSkills: [],
            skills: []
          }
        ]
      })
    );
    expect(popup.notes).toContain("2 men joined from unit 1502.");
  });

  it("the skills popup says recruits bring nothing", () => {
    const merge = (overrides = {}) => ({
      cause: "recruited" as const,
      from: "",
      men: 6,
      menBefore: 4,
      menArriving: [{ amount: 6, name: "human", tag: "HUMN" }],
      countInferred: false,
      arrivingSkills: [],
      skills: [],
      ...overrides
    });
    expect(
      skillsPopup(own({ reportedSkills: [], skills: [], skillMerges: [merge()] })).notes
    ).toContain("6 humans recruited, and recruits bring no skills.");
    expect(
      skillsPopup(
        own({
          reportedSkills: [],
          skills: [],
          skillMerges: [merge({ menArriving: [], countInferred: true })]
        })
      ).notes
    ).toContain("6 men recruited, and recruits bring no skills.");
  });

  it("the skills popup names men whose own skills the report does not show", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53)],
        menOfUnknownSkill: [{ amount: 3, tag: "HUMN", from: "1502" }]
      }),
      facts({ unitNames: new Map([[unitRowKey(HERE, "1502"), "Scouts"]]) })
    );
    expect(popup.notes).toContain(
      "3 men came from Scouts (1502), whose skills the report does not show, so these figures do not count them."
    );
  });

  it("the skills popup says when an estimated headcount stopped the dilution being worked out", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 2, 90)],
        recruitsUnmerged: true
      })
    );
    expect(popup.warning).toBe(
      "This unit's headcount is a guess, so what recruiting does to these cannot be worked out."
    );
  });

  it("the skills popup ends a studied skill's chain in next turn's figure", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 90)],
        skills: [skill("combat", "COMB", 1, 53)],
        study: forecast({
          monthsNumerator: 3,
          monthsDenominator: 2,
          teachers: [{ unitId: "1774", name: "Elders", slots: 10, students: 5, formedBy: null }]
        })
      })
    );
    expect(popup.lines[0]!.steps![2]).toEqual({ value: "2 (98)", mark: "projected" });
    expect(popup.notes).toContain(
      "Studying combat, taught by Elders (1774): worth one and a half months. The blue figure is next turn's report; everything before it is this month."
    );
  });

  // ah-30y0: Hangaround (8446) in neworigins-3.0.0-g3-f42-t42.rep, @STUDY MANI with nothing else
  // touching its skills - no report change, so only the drawn chain says the month moves the row.
  it("the skills popup never says nothing changes beside a skill this month's study moves", () => {
    const popup = skillsPopup(
      own({
        previewChanges: [],
        reportedSkills: [skill("manipulation", "MANI", 2, 90)],
        skills: [skill("manipulation", "MANI", 2, 90)],
        study: forecast({
          tag: "MANI",
          name: "manipulation",
          levelBefore: 2,
          pointsBefore: 90,
          levelAfter: 2,
          pointsAfter: 120
        })
      })
    );
    expect(popup.lines[0]!.steps).toEqual([
      { value: "2 (90)", mark: "reported" },
      { value: "2 (120)", mark: "projected" }
    ]);
    expect(popup.notes).toContain(
      "Studying manipulation: worth one month. The blue figure is next turn's report; everything before it is this month."
    );
    expect(popup.notes).not.toContain("Nothing this month changes these.");
  });

  it("the skills popup gives a studied skill a line of its own when the unit has never held it", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [],
        skills: [],
        study: forecast({ tag: "RIDI", name: "riding", levelAfter: 1, pointsAfter: 30 })
      })
    );
    expect(popup.lines[0]!.label).toBe("riding RIDI");
    expect(popup.lines[0]!.steps).toEqual([
      { value: "none", mark: "reported" },
      { value: "1 (30)", mark: "projected" }
    ]);
  });

  it("the skills popup says what the race ceiling holds back", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 2, 95)],
        skills: [skill("combat", "COMB", 2, 95)],
        study: forecast({
          cannotRaiseTheLevel: true,
          ceilingLevel: 2,
          levelBefore: 2,
          limitingRaces: [{ tag: "HDWA", name: "hill dwarf" }]
        })
      })
    );
    expect(popup.warning).toBe(
      "No hill dwarf may take combat past level 2, and this unit is already there, so studying it this month changes nothing."
    );
  });

  // `ah-dpvh`: a study that cannot raise the level has no next turn to draw, no "worth one month"
  // note, and one amber sentence saying why.
  const cappedLeader = (overrides: Partial<StudyForecast> = {}) =>
    own({
      reportedSkills: [skill("combat", "COMB", 5, 450)],
      skills: [skill("combat", "COMB", 5, 450)],
      study: forecast({
        cannotRaiseTheLevel: true,
        ceilingLevel: 5,
        levelBefore: 5,
        pointsBefore: 450,
        levelAfter: 5,
        pointsAfter: 480,
        ...overrides
      })
    });

  it("the skills popup draws no next-turn figure for a study that cannot raise the level", () => {
    const popup = skillsPopup(cappedLeader());
    expect(popup.lines[0]!.steps).toBeUndefined();
    expect(popup.notes.join(" ")).not.toContain("worth one month");
  });

  it("the skills popup says why a study at the skill's own maximum changes nothing", () => {
    const popup = skillsPopup(cappedLeader());
    expect(popup.warning).toBe(
      "Combat stops at level 5 and this unit is already there, so studying it this month changes nothing."
    );
  });

  it("the skills popup names the level a unit past its ceiling actually stands at", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 3, 180)],
        skills: [skill("combat", "COMB", 3, 180)],
        study: forecast({
          cannotRaiseTheLevel: true,
          ceilingLevel: 2,
          levelBefore: 3,
          limitingRaces: [{ tag: "HDWA", name: "hill dwarf" }]
        })
      })
    );
    expect(popup.warning).toBe(
      "No hill dwarf may take combat past level 2, and this unit is already at level 3, so studying it this month changes nothing."
    );
  });

  it("the skills popup keeps the ceiling sentence before a doubt", () => {
    const popup = skillsPopup(
      cappedLeader({ doubts: [{ reason: "feeShort", fee: 100, shortBy: 40, teacher: "" }] })
    );
    expect(popup.warning).toMatch(/^Combat stops at level 5/);
    expect(popup.warning).toContain("is 40 short");
  });

  it("the skills popup still draws the pair a GIVE of men made", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 5, 450)],
        skills: [skill("combat", "COMB", 5, 400)],
        study: forecast({
          cannotRaiseTheLevel: true,
          ceilingLevel: 5,
          levelBefore: 5,
          pointsBefore: 450,
          levelAfter: 5,
          pointsAfter: 480
        })
      })
    );
    expect(popup.lines[0]!.steps).toEqual([
      { value: "5 (450)", mark: "reported" },
      { value: "5 (400)", mark: "down" }
    ]);
  });

  it("the skills popup says a magic month spent outside a building is half a month", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("force", "FORC", 1, 53)],
        skills: [skill("force", "FORC", 1, 53)],
        study: forecast({
          tag: "FORC",
          name: "force",
          halvedOutsideABuilding: true,
          monthsNumerator: 1,
          monthsDenominator: 2
        })
      })
    );
    expect(popup.notes.join(" ")).toContain(
      "Studying force: worth half a month. Studying a magic skill past level 2 outside a building that houses mages, so half the month is lost."
    );
  });

  it("a month worth no round fraction is said as a figure", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 1, 53)],
        skills: [skill("combat", "COMB", 1, 53)],
        study: forecast({ monthsNumerator: 10, monthsDenominator: 13 })
      })
    );
    expect(popup.notes.join(" ")).toContain("worth 0.77 months.");
  });

  it("a doubted projection carries a question mark and says what the doubt is", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 1, 53)],
        skills: [skill("combat", "COMB", 1, 53)],
        study: forecast({
          doubts: [{ reason: "feeShort", fee: 200, shortBy: 160, teacher: "" }]
        })
      })
    );
    expect(popup.lines[0]!.steps![1]).toEqual({
      value: "2 (98)",
      mark: "projected",
      uncertain: true
    });
    expect(popup.warning).toBe(
      "Studying combat costs 200 silver and this unit is 160 short, so the study may not happen at all."
    );
  });

  it("every doubt has its own sentence", () => {
    const warningFor = (doubt: StudyDoubt) =>
      skillsPopup(
        own({
          reportedSkills: [skill("combat", "COMB", 1, 53)],
          skills: [skill("combat", "COMB", 1, 53)],
          study: forecast({ doubts: [doubt] })
        })
      ).warning;
    const doubt = (overrides: Partial<StudyDoubt>): StudyDoubt => ({
      reason: "feeShort",
      fee: 0,
      shortBy: 0,
      teacher: "",
      ...overrides
    });
    expect(warningFor(doubt({ reason: "feeShort", fee: 200, shortBy: 160 }))).toBe(
      "Studying combat costs 200 silver and this unit is 160 short, so the study may not happen at all."
    );
    expect(warningFor(doubt({ reason: "feeUnpriced" }))).toBe(
      "The data page prices combat nowhere, so what studying it costs cannot be said."
    );
    expect(warningFor(doubt({ reason: "headcountEstimated" }))).toBe(
      "This unit's headcount is a guess, so recruiting may pull these back below what is shown."
    );
    expect(warningFor(doubt({ reason: "teacherUnsettled", teacher: "Elders (1774)" }))).toBe(
      "Whether Elders (1774) may teach cannot be settled from this report, so its month is not counted here."
    );
    expect(
      warningFor(doubt({ reason: "teacherStudentsUnknown", teacher: "Elders (1774)" }))
    ).toBe(
      "Elders (1774) also teaches a unit of another faction whose headcount the report does not show, so how far its teaching spreads cannot be said."
    );
    // `ah-uxaw` review: a formed teacher's phrase is closed before the sentence goes on.
    const formed = "new 1, formed by Ivanhoe (683)";
    expect(warningFor(doubt({ reason: "teacherUnsettled", teacher: formed }))).toBe(
      "Whether new 1, formed by Ivanhoe (683), may teach cannot be settled from this report, so its month is not counted here."
    );
    expect(warningFor(doubt({ reason: "teacherStudentsUnknown", teacher: formed }))).toBe(
      "new 1, formed by Ivanhoe (683), also teaches a unit of another faction whose headcount the report does not show, so how far its teaching spreads cannot be said."
    );
    expect(warningFor(doubt({ reason: "shelterUnknown" }))).toBe(
      "This unit ends the month in a structure this region's report does not list, so whether it shelters a mage cannot be said."
    );
  });

  it("an estimated headcount is said once, not twice", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [skill("combat", "COMB", 1, 53)],
        skills: [skill("combat", "COMB", 1, 53)],
        recruitsUnmerged: true,
        study: forecast({
          doubts: [{ reason: "headcountEstimated", fee: 0, shortBy: 0, teacher: "" }]
        })
      })
    );
    expect(popup.warning).toBe(
      "This unit's headcount is a guess, so what recruiting does to these cannot be worked out."
    );
  });

  it("a chain reads as figures and directions, not as arrows", () => {
    expect(
      popupAsText({
        title: "Braves (1487) — skills",
        lines: [
          {
            label: "combat COMB",
            value: "1 (53)",
            steps: [
              { value: "2 (90)", mark: "reported" },
              { value: "1 (53)", mark: "down" },
              { value: "2 (98)", mark: "projected" }
            ]
          }
        ],
        notes: [],
        warning: null,
        alert: null,
        month: "changes"
      })
    ).toBe("combat COMB 2 (90), down to 1 (53), 2 (98) next turn.");
    expect(
      popupAsText({
        title: "Braves (1487) — skills",
        lines: [
          {
            label: "combat COMB",
            value: "1 (53)",
            steps: [
              { value: "1 (53)", mark: "reported" },
              { value: "2 (98)", mark: "projected", uncertain: true }
            ]
          }
        ],
        notes: [],
        warning: null,
        alert: null,
        month: "changes"
      })
    ).toBe("combat COMB 1 (53), 2 (98) next turn if it happens.");
  });

  it("an own unit with nothing to draw still says it has no skills", () => {
    const popup = skillsPopup(unit({ own: true, skills: [] }));
    expect(popup.lines).toEqual([]);
    expect(popup.notes).toContain("No skills.");
  });

  it("an own unit with no skills at all still gets a line for what it is studying", () => {
    const popup = skillsPopup(
      own({
        reportedSkills: [],
        skills: [],
        study: forecast({ tag: "RIDI", name: "riding", levelAfter: 1, pointsAfter: 30 })
      })
    );
    expect(popup.lines[0]!.label).toBe("riding RIDI");
    expect(popup.notes).not.toContain("No skills.");
  });

  it("the study note promises no blue figure the twelve-line cap has taken away", () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      name: `skill${index}`,
      tag: `SK${index}`,
      level: 1,
      points: 30
    }));
    const popup = skillsPopup(
      own({
        reportedSkills: many,
        skills: many,
        study: forecast({ tag: "RIDI", name: "riding", levelAfter: 1, pointsAfter: 30 })
      })
    );
    expect(popup.lines).toHaveLength(12);
    expect(popup.notes.join(" ")).not.toContain("The blue figure is next turn's report");
  });
});

describe("reportedItems", () => {
  it("reads the report's own figure for each item off the items change", () => {
    expect(reportedItems("20 SILV, 3 GRAI")).toEqual(
      new Map([
        ["SILV", 20],
        ["GRAI", 3]
      ])
    );
  });

  it("reads an empty original as the report saying the unit held nothing", () => {
    expect(reportedItems("")).toEqual(new Map());
  });

  it("gives up on an original it cannot parse", () => {
    expect(reportedItems("was: 20 SILV")).toBeUndefined();
    expect(reportedItems("~8 SWOR")).toBeUndefined();
  });
});

describe("the items popup's pairs", () => {
  it("pairs each item with what the report said", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "sword", tag: "SWOR", amount: 12 }],
          previewChanges: [{ field: "items", original: "8 SWOR" }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "sword SWOR", value: "12", change: { direction: "up", from: "8" } }
    ]);
  });

  it("an item the unit no longer holds ends at gone", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [],
          previewChanges: [{ field: "items", original: "20 GRAI" }],
          itemChanges: [
            {
              tag: "GRAI",
              name: "grain",
              delta: -20,
              cause: "given-away",
              line: 3,
              unitPrice: null,
              other: { unitId: "1502", name: "Scouts", formedBy: null },
              isMan: false
            }
          ]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "grain GRAI", value: "gone", change: { direction: "down", from: "20" } }
    ]);
    expect(popup.notes).not.toContain("No items.");
  });

  it("keeps fully transferred production visible with its production and gift", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [],
          previewChanges: [{ field: "items", original: "" }],
          produced: [{ amount: 6, tag: "GRAI" }],
          itemChanges: [
            {
              tag: "GRAI",
              name: "grain",
              delta: 6,
              cause: "produced",
              line: null,
              unitPrice: null,
              other: null,
              isMan: false
            },
            {
              tag: "GRAI",
              name: "grain",
              delta: -6,
              cause: "given-away",
              line: 3,
              unitPrice: null,
              other: { unitId: "1502", name: "Scouts", formedBy: null },
              isMan: false
            }
          ]
        }),
        facts()
      )
    );

    // `ah-yooe9`: the unit neither started nor ended the month with grain, so the row reads
    // `none -> none`, flat - not `gone`, which reads as a loss (`ah-6c76` dropped the down pair).
    expect(popup.lines).toEqual([
      { label: "grain GRAI", value: "none", change: { direction: "flat", from: "none" } }
    ]);
    expect(popup.notes).toContain("grain: produced 6, gave 6 to Scouts (1502).");
  });

  // `ah-dqvi`: a sharer given wood that it then lends to a faction-mate's BUILD starts and ends
  // the month with none, its item list unchanged - so the only trace of the wood is the two
  // movements, and the hover drew no line for them at all.
  it("keeps goods a sharer was given and then lent away visible with both movements", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "orcs", tag: "ORC", amount: 20 }],
          itemChanges: [
            {
              tag: "WOOD",
              name: "wood",
              delta: 10,
              cause: "was-given",
              line: 6,
              unitPrice: null,
              other: { unitId: "2874", name: "Lumbers", formedBy: null },
              isMan: false
            },
            {
              tag: "WOOD",
              name: "wood",
              delta: -10,
              cause: "build-spent",
              line: null,
              unitPrice: null,
              other: { unitId: "902", name: "Fieldhands", formedBy: null },
              isMan: false
            }
          ]
        }),
        facts()
      )
    );

    expect(popup.lines).toContainEqual({
      label: "wood WOOD",
      value: "none",
      change: { direction: "flat", from: "none" }
    });
    expect(popup.notes).toContain(
      "wood: given 10 by Lumbers (2874), spent 10 for Fieldhands (902) to build."
    );
  });

  // `ah-jm7c`: the other side of `ah-dqvi`. A producer holding no iron draws it from a sharing
  // faction-mate, and its own row carries what it drew - naming whose it was - and then the
  // whole spend, which net to nothing.
  it("names the sharer a producer drew its material from", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [
            { name: "orcs", tag: "ORC", amount: 5 },
            { name: "swords", tag: "SWOR", amount: 5 }
          ],
          produced: [{ tag: "SWOR", amount: 5 }],
          itemChanges: [
            {
              tag: "IRON",
              name: "iron",
              delta: 10,
              cause: "drawn-from-sharer",
              line: 7,
              unitPrice: null,
              other: { unitId: "4008", name: "Unit", formedBy: null },
              isMan: false
            },
            {
              tag: "IRON",
              name: "iron",
              delta: -10,
              cause: "production-spent",
              line: 7,
              unitPrice: null,
              other: null,
              isMan: false
            },
            {
              tag: "SWOR",
              name: "swords",
              delta: 5,
              cause: "produced",
              line: 7,
              unitPrice: null,
              other: null,
              isMan: false
            }
          ]
        }),
        facts()
      )
    );

    expect(popup.lines).toContainEqual({
      label: "iron IRON",
      value: "none",
      change: { direction: "flat", from: "none" }
    });
    expect(popup.notes).toContain(
      "iron: drew 10 from Unit (4008)'s shared stock, used 10 as material."
    );
  });

  // `ah-yooe9`: a quartermaster holding no pikes ships five drawn from a sharer. It held none
  // before and holds none after, so its row reads `none -> none` and is read aloud as `still none`.
  it("reads none to none for goods a quartermaster shipped on from a sharer", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "horses", tag: "HORS", amount: 2 }],
          itemChanges: [
            {
              tag: "PIKE",
              name: "pikes",
              delta: 5,
              cause: "drawn-from-sharer",
              line: 4,
              unitPrice: null,
              other: { unitId: "686", name: "Unit", formedBy: null },
              isMan: false
            },
            {
              tag: "PIKE",
              name: "pikes",
              delta: -5,
              cause: "transported-out",
              line: 4,
              unitPrice: null,
              other: { unitId: "5", name: "Consul Haughtthan", formedBy: null },
              isMan: false
            }
          ]
        }),
        facts()
      )
    );

    expect(popup.lines[0]).toEqual({
      label: "pikes PIKE",
      value: "none",
      change: { direction: "flat", from: "none" }
    });
    expect(popup.notes).toContain(
      "pikes: drew 5 from Unit (686)'s shared stock, sent 5 to Consul Haughtthan (5)."
    );
    expect(popupAsText(popup)).toContain("pikes PIKE none, still none.");
  });

  it("draws no silver line in the items popup", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [
            { name: "silver", tag: "SILV", amount: 900 },
            { name: "grain", tag: "GRAI", amount: 12 }
          ]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "grain GRAI", value: "12" }]);
  });

  it("draws no line for silver the report listed and the month spent", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({ items: [], previewChanges: [{ field: "items", original: "20 SILV" }] }),
        facts()
      )
    );
    expect(popup.lines).toEqual([]);
    expect(popup.notes).toContain("No items.");
  });

  it("says nothing about a gift of silver in the items popup", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "grain", tag: "GRAI", amount: 12 }],
          itemChanges: [
            {
              tag: "SILV",
              name: "silver",
              delta: -100,
              cause: "given-away",
              line: 3,
              unitPrice: null,
              other: { unitId: "901", name: "Ferry", formedBy: null },
              isMan: false
            }
          ]
        }),
        facts()
      )
    );
    expect(popup.notes.filter((note) => /silver/i.test(note))).toEqual([]);
  });

  it("an item the report never listed starts at none", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "sword", tag: "SWOR", amount: 4 }],
          previewChanges: [{ field: "items", original: "" }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "sword SWOR", value: "4", change: { direction: "up", from: "none" } }
    ]);
  });

  it("doubles a tag that is its own display name, as it always did", () => {
    const popup = columnPopup(
      popupForCell("items", unit({ items: [{ name: "WOOD", tag: "WOOD", amount: 4 }] }), facts())
    );
    expect(popup.lines).toEqual([{ label: "WOOD WOOD", value: "4" }]);
  });

  it("draws a cast item's range exactly as the cell does", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "iron", tag: "IRON", amount: 5 }],
          created: [{ fewest: 2, most: 5, tag: "IRON", summoned: false }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "iron IRON", value: "2-5" }]);
  });

  it("quotes the report's own words when the change cannot be parsed", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "sword", tag: "SWOR", amount: 12 }],
          previewChanges: [{ field: "items", original: "~8 SWOR" }]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([{ label: "sword SWOR", value: "12", why: "was: ~8 SWOR" }]);
  });
});

describe("the items popup's order", () => {
  const change = (tag: string, delta: number) => ({
    tag,
    name: tag.toLowerCase(),
    delta,
    cause: "produced" as const,
    line: null,
    unitPrice: null,
    other: null,
    isMan: false
  });

  it("draws every item this month moved before the ones it did not", () => {
    // Fifteen tags, of which the two smallest moved: without the moved-first rule both would fall
    // outside the twelve lines the popup draws.
    const tags = Array.from({ length: 15 }, (_, i) => `T${String(i).padStart(2, "0")}`);
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: tags.map((tag, i) => ({ name: tag.toLowerCase(), tag, amount: 100 - i })),
          itemChanges: [change("T13", 1), change("T14", 1)]
        }),
        facts()
      )
    );
    expect(popup.lines.slice(0, 2).map((line) => line.label)).toEqual(["t13 T13", "t14 T14"]);
    // The rest keep the cell's own amount-descending order.
    expect(popup.lines.slice(2).map((line) => line.label)).toEqual(
      tags.slice(0, 10).map((tag) => `${tag.toLowerCase()} ${tag}`)
    );
  });

  it("puts the moved items in the month's own order", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [
            { name: "grain", tag: "GRAI", amount: 40 },
            { name: "wood", tag: "WOOD", amount: 2 }
          ],
          itemChanges: [change("WOOD", 2), change("GRAI", 1)]
        }),
        facts()
      )
    );
    expect(popup.lines.map((line) => line.label)).toEqual(["wood WOOD", "grain GRAI"]);
  });

  it("keeps an unmoved item behind a moved one when a tag moved more than once", () => {
    // The month's order is the order tags *first* appear, not the raw index of each change: a tag
    // bought at three prices writes three entries, and ranking on the raw index would push a later
    // moved tag past the unmoved block.
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [
            { name: "zinc", tag: "ZINC", amount: 90 },
            { name: "grain", tag: "GRAI", amount: 3 },
            { name: "bread", tag: "BREA", amount: 1 }
          ],
          itemChanges: [
            change("GRAI", 1),
            change("GRAI", 1),
            change("GRAI", 1),
            change("BREA", 1)
          ]
        }),
        facts()
      )
    );
    expect(popup.lines.map((line) => line.label)).toEqual([
      "grain GRAI",
      "bread BREA",
      "zinc ZINC"
    ]);
  });

  it("keeps an item whose movement the core did not record in the moved block", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [
            { name: "grain", tag: "GRAI", amount: 40 },
            { name: "wood", tag: "WOOD", amount: 5 }
          ],
          previewChanges: [{ field: "items", original: "40 GRAI, 2 WOOD" }]
        }),
        facts()
      )
    );
    expect(popup.lines.map((line) => line.label)).toEqual(["wood WOOD", "grain GRAI"]);
  });
});

describe("the items popup's cause sentences", () => {
  const moved = (
    overrides: Partial<{
      tag: string;
      name: string;
      delta: number;
      cause: string;
      line: number | null;
      unitPrice: number | null;
      other: { unitId: string; name: string | null } | null;
      borrower: { unitId: string; name: string | null };
      isMan: boolean;
    }> = {}
  ) =>
    ({
      tag: "GRAI",
      name: "grain",
      delta: -1,
      cause: "sold",
      line: null,
      unitPrice: null,
      other: null,
      isMan: false,
      ...overrides
    }) as NonNullable<PreviewedUnit["itemChanges"]>[number];

  const notesFor = (overrides: Partial<PreviewedUnit>) =>
    columnPopup(popupForCell("items", unit(overrides), facts())).notes;

  it("calls a market purchase of men a recruitment, as the Men and Move popups do", () => {
    expect(
      notesFor({
        items: [{ name: "humans", tag: "HUMN", amount: 16 }],
        itemChanges: [
          moved({ tag: "HUMN", name: "humans", isMan: true, cause: "bought", delta: 6, unitPrice: 60 })
        ]
      })[0]
    ).toBe("humans: recruited 6 at 60 silver each.");
  });

  it("still calls a purchase of goods a purchase", () => {
    expect(
      notesFor({
        items: [{ name: "horse", tag: "HORS", amount: 5 }],
        itemChanges: [
          moved({ tag: "HORS", name: "horse", isMan: false, cause: "bought", delta: 1, unitPrice: 65 })
        ]
      })[0]
    ).toBe("horse: bought 1 at 65 silver each.");
  });

  it("says nothing about a changed item the core recorded no movement for", () => {
    const notes = notesFor({
      items: [{ name: "grain", tag: "GRAI", amount: 8 }],
      previewChanges: [{ field: "items", original: "12 GRAI" }]
    });
    expect(notes.some((note) => note.startsWith("grain:"))).toBe(false);
  });

  // ah-ymms: movements that net to zero leave no `items` report change, but the hover still lists
  // them, so it must not also say nothing changes.
  it("does not say nothing changes when it lists movements that net to zero", () => {
    const notes = notesFor({
      items: [{ name: "iron", tag: "IRON", amount: 0 }],
      itemChanges: [
        moved({ tag: "IRON", name: "iron", cause: "was-given", delta: 10, other: { unitId: "4686", name: "Unit" } }),
        moved({ tag: "IRON", name: "iron", cause: "production-spent", delta: -10, other: { unitId: "4840", name: "Unit" } })
      ]
    });
    expect(notes).toContain("iron: given 10 by Unit (4686), used 10 for Unit (4840) to produce.");
    expect(notes).not.toContain("Nothing this month changes these.");
  });

  it("does not say nothing changes for a builder that drew all its material from a sharer", () => {
    const notes = notesFor({
      items: [],
      itemChanges: [
        moved({ tag: "WOOD", name: "wood", cause: "drawn-from-sharer", delta: 5, other: { unitId: "4008", name: "Sharer" } }),
        moved({ tag: "WOOD", name: "wood", cause: "build-spent", delta: -5 })
      ]
    });
    expect(notes[0]).toMatch(/^wood: drew 5 from Sharer \(4008\)'s shared stock, spent 5 /);
    expect(notes).not.toContain("Nothing this month changes these.");
  });

  it("says a sharer lent the goods for another unit's GIVE rather than giving to its receiver", () => {
    const notes = notesFor({
      items: [{ name: "iron", tag: "IRON", amount: 32 }],
      itemChanges: [
        moved({
          tag: "IRON",
          name: "iron",
          cause: "lent-for-give",
          delta: -14,
          other: { unitId: "4840", name: "Unit" },
          borrower: { unitId: "4008", name: "Unit" }
        }),
        moved({ tag: "IRON", name: "iron", cause: "given-away", delta: -14, other: { unitId: "4008", name: "Unit" } })
      ]
    });
    expect(notes[0]).toBe("iron: lent 14 for Unit (4008) to give to Unit (4840), gave 14 to Unit (4008).");
    expect(notes.join(" ")).not.toContain("gave 14 to Unit (4840)");
  });

  // `ah-iidht`: a sharer's goods made up another unit's exact TRANSPORT (../Atlantis
  // `runorders.cpp`, `RunTransportOrders`; `rules/share`), and passed through the sender.
  it("says a sharer lent the goods for another unit's TRANSPORT, naming the sender and the receiver", () => {
    expect(
      notesFor({
        items: [{ name: "picks", tag: "PICK", amount: 5 }],
        itemChanges: [
          moved({
            tag: "PICK",
            name: "picks",
            cause: "lent-for-transport",
            delta: -5,
            other: { unitId: "5530", name: "Sender" },
            borrower: { unitId: "6857", name: "Quartermaster" }
          })
        ]
      })[0]
    ).toBe("picks: lent 5 for Quartermaster (6857) to send to Sender (5530).");
  });

  // `ah-w5yu0`: a shipment refused for its fee leaves the sharer's goods on the sender (`ah-b7g4d`;
  // ../Atlantis `runorders.cpp`, `RunTransportOrders`), so the loan line says they were not sent.
  const refusedLoan = (other: { unitId: string; name: string | null } | null) =>
    notesFor({
      items: [],
      itemChanges: [
        moved({
          tag: "STON",
          name: "stone",
          cause: "lent-for-refused-transport",
          delta: -57,
          other,
          borrower: { unitId: "1769", name: "Praetor Cuffdower" }
        })
      ]
    })[0];

  it("says a sharer's goods for a shipment refused for its fee went to the sender and were not sent", () => {
    expect(refusedLoan({ unitId: "5", name: "Consul Haughtthan" })).toBe(
      "stone: lent 57 to Praetor Cuffdower (1769), not sent to Consul Haughtthan (5): the hex is short of silver for the fee."
    );
  });

  it("words an unshown receiver of a refused shipment as the loan line does", () => {
    expect(refusedLoan({ unitId: "5", name: null })).toBe(
      "stone: lent 57 to Praetor Cuffdower (1769), not sent to unit 5, which your report does not show: the hex is short of silver for the fee."
    );
  });

  it("words another faction's receiver of a refused shipment as the loan line does", () => {
    expect(refusedLoan(null)).toBe(
      "stone: lent 57 to Praetor Cuffdower (1769), not sent to another faction: the hex is short of silver for the fee."
    );
  });

  it("says a shipment drawn from a sharer passes through its sender", () => {
    expect(
      notesFor({
        items: [],
        itemChanges: [
          moved({ tag: "PICK", name: "picks", cause: "drawn-from-sharer", delta: 5, other: { unitId: "6858", name: "Hauler" } }),
          moved({ tag: "PICK", name: "picks", cause: "transported-out", delta: -5, other: { unitId: "5530", name: "Sender" } })
        ]
      })[0]
    ).toBe("picks: drew 5 from Hauler (6858)'s shared stock, sent 5 to Sender (5530).");
  });

  // `ah-84b1`: a sharer's goods made up another unit's numbered GIVE 0 (`rules/give`, `rules/share`).
  it("says a sharer lent the goods for another unit's discard, naming the discarder", () => {
    expect(
      notesFor({
        items: [{ name: "swords", tag: "SWOR", amount: 0 }],
        itemChanges: [
          moved({
            tag: "SWOR",
            name: "swords",
            cause: "lent-for-discard",
            delta: -30,
            borrower: { unitId: "12878", name: "Two of Seven" }
          })
        ]
      })[0]
    ).toBe("swords: lent 30 for Two of Seven (12878) to discard.");
  });

  it("names each discard a sharer lent for, after its own discard and beside its other loans, in month order", () => {
    expect(
      notesFor({
        items: [{ name: "swords", tag: "SWOR", amount: 0 }],
        itemChanges: [
          moved({ tag: "SWOR", name: "swords", cause: "discarded", delta: -5 }),
          moved({
            tag: "SWOR",
            name: "swords",
            cause: "lent-for-discard",
            delta: -20,
            borrower: { unitId: "12878", name: "Two of Seven" }
          }),
          moved({
            tag: "SWOR",
            name: "swords",
            cause: "lent-for-discard",
            delta: -10,
            borrower: { unitId: "12879", name: "Three of Seven" }
          }),
          moved({
            tag: "SWOR",
            name: "swords",
            cause: "lent-for-give",
            delta: -8,
            other: { unitId: "12884", name: "Seven of Seven" },
            borrower: { unitId: "12883", name: "Six of Seven" }
          })
        ]
      })[0]
    ).toBe(
      "swords: discarded 5, lent 20 for Two of Seven (12878) to discard, lent 10 for Three of Seven (12879) to discard, lent 8 for Six of Seven (12883) to give to Seven of Seven (12884)."
    );
  });

  it("names each loan in one month, in the order they run", () => {
    expect(
      notesFor({
        items: [{ name: "iron", tag: "IRON", amount: 9 }],
        itemChanges: [
          moved({
            tag: "IRON",
            name: "iron",
            cause: "lent-for-give",
            delta: -14,
            other: { unitId: "4840", name: "Unit" },
            borrower: { unitId: "4008", name: "Unit" }
          }),
          moved({
            tag: "IRON",
            name: "iron",
            cause: "lent-for-give",
            delta: -7,
            other: { unitId: "1604", name: "Watch" },
            borrower: { unitId: "4012", name: "Scouts" }
          })
        ]
      })[0]
    ).toBe(
      "iron: lent 14 for Unit (4008) to give to Unit (4840), lent 7 for Scouts (4012) to give to Watch (1604)."
    );
  });

  it("still says nothing changes when it lists no movement", () => {
    expect(notesFor({ items: [{ name: "grain", tag: "GRAI", amount: 8 }] })).toContain(
      "Nothing this month changes these."
    );
  });

  it("names every movement of one item in a single sentence", () => {
    expect(
      notesFor({
        items: [{ name: "grain", tag: "GRAI", amount: 8 }],
        itemChanges: [
          moved({ cause: "sold", delta: -12, unitPrice: 12 }),
          moved({
            cause: "transported-out",
            delta: -20,
            other: { unitId: "4102", name: "Ferry" }
          })
        ]
      })[0]
    ).toBe("grain: sold 12 at 12 silver each, sent 20 to Ferry (4102).");
  });

  const cases: Array<[string, Parameters<typeof moved>[0], string]> = [
    ["bought with a price", { cause: "bought", delta: 4, unitPrice: 60 }, "bought 4 at 60 silver each"],
    ["bought without one", { cause: "bought", delta: 4 }, "bought 4"],
    ["sold without a price", { cause: "sold", delta: -12 }, "sold 12"],
    ["withdrawn", { cause: "withdrawn", delta: 10 }, "withdrew 10 from the faction's stores"],
    ["produced", { cause: "produced", delta: 5 }, "produced 5"],
    [
      "spent on another unit's production",
      { cause: "production-spent", delta: -3, other: { unitId: "1487", name: "Braves" } },
      "used 3 for Braves (1487) to produce"
    ],
    ["spent as material", { cause: "production-spent", delta: -3 }, "used 3 as material"],
    [
      "spent on another unit's build",
      { cause: "build-spent", delta: -10, other: { unitId: "1487", name: "Braves" } },
      "spent 10 for Braves (1487) to build"
    ],
    ["consumed by a spell", { cause: "cast-spent", delta: -2 }, "consumed 2 by a spell"],
    ["spent founding a village", { cause: "create-spent", delta: -100 }, "used 100 to found a village"],
    ["handed in on a quest", { cause: "quest-spent", delta: -3 }, "handed in 3 on a quest"],
    ["studied on an exploration", { cause: "explore-spent", delta: -1 }, "used 1 to explore"],
    [
      "transported to a unit the report does not show",
      { cause: "transported-out", delta: -20, other: { unitId: "4102", name: null } },
      "sent 20 to unit 4102, which your report does not show"
    ],
    [
      "transported in",
      { cause: "transported-in", delta: 20, other: { unitId: "1913", name: "Porters" } },
      "received 20 from Porters (1913)"
    ],
    [
      "abandoned",
      { cause: "abandoned", delta: -4 },
      "left behind, unfinished, when the unit leaves the hex"
    ],
    [
      "given away",
      { cause: "given-away", delta: -2, other: { unitId: "1502", name: "Scouts" } },
      "gave 2 to Scouts (1502)"
    ],
    ["given to a foreign faction", { cause: "given-away", delta: -2 }, "gave 2 to another faction"],
    [
      "lent for another unit's give",
      {
        cause: "lent-for-give",
        delta: -14,
        other: { unitId: "4840", name: "Unit" },
        borrower: { unitId: "4008", name: "Unit" }
      },
      "lent 14 for Unit (4008) to give to Unit (4840)"
    ],
    [
      "lent for a give to a unit the report does not show",
      {
        cause: "lent-for-give",
        delta: -14,
        other: { unitId: "4840", name: null },
        borrower: { unitId: "4008", name: "Unit" }
      },
      "lent 14 for Unit (4008) to give to unit 4840, which your report does not show"
    ],
    [
      "lent for a give to another faction",
      { cause: "lent-for-give", delta: -14, other: null, borrower: { unitId: "4008", name: "Unit" } },
      "lent 14 for Unit (4008) to give to another faction"
    ],
    [
      "lent with no borrower named",
      { cause: "lent-for-give", delta: -14, other: { unitId: "4840", name: "Unit" } },
      "lent 14 to give to Unit (4840)"
    ],
    [
      "lent for a give by a unit known only by number",
      {
        cause: "lent-for-give",
        delta: -14,
        other: { unitId: "4840", name: "Unit" },
        borrower: { unitId: "4008", name: null }
      },
      "lent 14 for unit 4008 to give to Unit (4840)"
    ],
    [
      "given to it",
      { cause: "was-given", delta: 30, other: { unitId: "1774", name: "Elders" } },
      "given 30 by Elders (1774)"
    ],
    [
      "taken",
      { cause: "took", delta: 3, other: { unitId: "1604", name: "Watch" } },
      "took 3 from Watch (1604)"
    ],
    [
      "taken from it",
      { cause: "was-taken-from", delta: -3, other: { unitId: "1604", name: "Watch" } },
      "3 taken by Watch (1604)"
    ],
    ["discarded", { cause: "discarded", delta: -5 }, "discarded 5"],
    [
      "reverted",
      { cause: "gift-reverted", delta: -2 },
      "2 reverted from a unit that formed with nobody"
    ],
    ["eaten for upkeep", { cause: "eaten-for-upkeep", delta: -2 }, "2 eaten for upkeep"],
    // `ah-nzb0`: food the faction pool gave up names the unit that ate it.
    [
      "eaten for upkeep by another unit",
      { cause: "eaten-for-upkeep", delta: -1, other: { unitId: "1162", name: "Robin Hood" } },
      "1 eaten for upkeep by Robin Hood (1162)"
    ],
    ["a cause it has not been taught", { cause: "unheard-of", delta: 4 }, "gained 4"],
    ["a loss it has not been taught", { cause: "unheard-of", delta: -4 }, "lost 4"]
  ];

  for (const [name, change, clause] of cases) {
    it(`says ${name} as “${clause}”`, () => {
      expect(
        notesFor({
          items: [{ name: "grain", tag: "GRAI", amount: 8 }],
          itemChanges: [moved(change)]
        })[0]
      ).toBe(`grain: ${clause}.`);
    });
  }

  it("names the structure a build spend went into", () => {
    expect(
      notesFor({
        items: [{ name: "wood", tag: "WOOD", amount: 2 }],
        itemChanges: [moved({ tag: "WOOD", name: "wood", cause: "build-spent", delta: -10 })],
        built: [
          {
            materials: [{ amount: 10, tag: "WOOD", name: "wood" }],
            amount: 10,
            place: "Fort",
            founding: false,
            helping: null,
            couldDo: 10,
            cappedBy: null,
            finishes: null
          }
        ]
      })[0]
    ).toBe("wood: spent 10 on Fort.");
  });

  it("names the structure for both halves of a mixed build", () => {
    // One New Age build may spend stone and then wood (`rules/build`), so each debit has to find
    // the same spend.
    const notes = notesFor({
      items: [
        { name: "wood", tag: "WOOD", amount: 14 },
        { name: "stone", tag: "STON", amount: 0 }
      ],
      itemChanges: [
        moved({ tag: "STON", name: "stone", cause: "build-spent", delta: -4 }),
        moved({ tag: "WOOD", name: "wood", cause: "build-spent", delta: -6 })
      ],
      built: [
        {
          materials: [
            { amount: 4, tag: "STON", name: "stone" },
            { amount: 6, tag: "WOOD", name: "wood" }
          ],
          amount: 10,
          place: "Farm",
          founding: true,
          helping: null,
          couldDo: 30,
          cappedBy: null,
          finishes: null
        }
      ]
    });

    expect(notes).toContain("stone: spent 4 on a new Farm.");
    expect(notes).toContain("wood: spent 6 on a new Farm.");
  });

  it("falls back to a bare build when it cannot match the spend", () => {
    expect(
      notesFor({
        items: [{ name: "wood", tag: "WOOD", amount: 2 }],
        itemChanges: [moved({ tag: "WOOD", name: "wood", cause: "build-spent", delta: -10 })]
      })[0]
    ).toBe("wood: spent 10 on a build.");
  });

  it("says a summoned item was summoned, and gives its range", () => {
    expect(
      notesFor({
        items: [{ name: "imp", tag: "IMP", amount: 3 }],
        created: [{ fewest: 1, most: 3, tag: "IMP", summoned: true }],
        itemChanges: [moved({ tag: "IMP", name: "imp", cause: "cast-created", delta: 3 })]
      })[0]
    ).toBe("imp: summoned 1-3.");
  });

  it("says an item made by casting was created by casting", () => {
    expect(
      notesFor({
        items: [{ name: "iron", tag: "IRON", amount: 3 }],
        created: [{ fewest: 3, most: 3, tag: "IRON", summoned: false }],
        itemChanges: [moved({ tag: "IRON", name: "iron", cause: "cast-created", delta: 3 })]
      })[0]
    ).toBe("iron: created 3 by casting.");
  });

  it("says a transport with no other unit as a bare send", () => {
    expect(
      notesFor({
        items: [{ name: "grain", tag: "GRAI", amount: 8 }],
        itemChanges: [moved({ cause: "transported-out", delta: -20 })]
      })[0]
    ).toBe("grain: sent 20.");
  });

  it("says an arrival with no other unit as a bare receipt", () => {
    expect(
      notesFor({
        items: [{ name: "grain", tag: "GRAI", amount: 28 }],
        itemChanges: [moved({ cause: "transported-in", delta: 20 })]
      })[0]
    ).toBe("grain: received 20.");
  });

  it("adds up a tag two casts create", () => {
    expect(
      notesFor({
        items: [{ name: "wolf", tag: "WOLF", amount: 8 }],
        created: [
          { fewest: 1, most: 4, tag: "WOLF", summoned: true },
          { fewest: 2, most: 4, tag: "WOLF", summoned: true }
        ],
        itemChanges: [moved({ tag: "WOLF", name: "wolf", cause: "cast-created", delta: 8 })]
      })[0]
    ).toBe("wolf: summoned 3-8.");
  });

  it("says nothing about an item the cap never drew", () => {
    // S2 promises the prose block can never be longer than the list above it, so a sentence for a
    // figure the reader cannot see would break the density the decision was made for.
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: Array.from({ length: 14 }, (_, i) => ({
            name: `t${i}`,
            tag: `T${String(i).padStart(2, "0")}`,
            amount: 100 - i
          })),
          itemChanges: Array.from({ length: 14 }, (_, i) =>
            moved({ tag: `T${String(i).padStart(2, "0")}`, name: `t${i}`, cause: "produced", delta: 1 })
          )
        }),
        facts()
      )
    );
    expect(popup.lines).toHaveLength(12);
    expect(popup.notes.filter((note) => /^t\d+:/.test(note))).toHaveLength(12);
    expect(popup.notes.some((note) => note.startsWith("t13:"))).toBe(false);
  });

  it("an item whose movement the core did not record gets no sentence", () => {
    const notes = notesFor({
      items: [{ name: "grain", tag: "GRAI", amount: 12 }],
      previewChanges: [{ field: "items", original: "8 GRAI" }]
    });
    expect(notes.filter((note) => note.startsWith("grain:"))).toEqual([]);
  });
});

// `ah-2ql5`: the unfinished mark, and what the hover says about it.
describe("the unfinished mark in the popups", () => {
  const STOCKADE = "Building [11] · Stockade";

  it("marks an unfinished building's line and says it is still being built", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({ structureId: "11" }),
        facts({ structureLabel: STOCKADE, structureFinish: "unfinished" })
      )
    );
    expect(popup.lines).toEqual([{ label: "structure", value: STOCKADE, unfinished: "value" }]);
    expect(popup.notes[0]).toBe("Unfinished — still being built.");
  });

  it("drops the mark for a building this month's work finishes, and says why", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({ structureId: "11" }),
        facts({ structureLabel: STOCKADE, structureFinish: "finishing" })
      )
    );
    expect(popup.lines).toEqual([{ label: "structure", value: STOCKADE }]);
    expect(popup.notes).toEqual(["Unfinished in the report; this month's building finishes it."]);
  });

  it("marks the month-end line of a unit that moves into an unfinished building", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: "11",
          previewChanges: [{ field: "structureId", original: "", cause: "ENTER 11" }]
        }),
        facts({ structureLabel: STOCKADE, structureFinish: "unfinished" })
      )
    );
    expect(popup.lines).toEqual([
      { label: "was", value: "in the open" },
      { label: "structure", value: STOCKADE, why: "ENTER 11", unfinished: "value" }
    ]);
    expect(popup.notes).toContain("Unfinished — still being built.");
  });

  it("leaves a finished structure's popup as it was", () => {
    const popup = columnPopup(
      popupForCell("structure", unit({ structureId: "12" }), facts({ structureLabel: "Odds and Ends [12] · Fort" }))
    );
    expect(popup.lines).toEqual([{ label: "structure", value: "Odds and Ends [12] · Fort" }]);
    expect(popup.notes.join(" ")).not.toContain("Unfinished");
  });

  it("marks an unfinished ship's item line, in the report's own words", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [
            { amount: 85, name: "wood", tag: "WOOD" },
            { amount: 1, name: "unfinished Galleon", tag: "GALL" }
          ]
        }),
        facts()
      )
    );
    expect(popup.lines).toEqual([
      { label: "wood WOOD", value: "85" },
      { label: "unfinished Galleon GALL", value: "1", unfinished: "label" }
    ]);
    expect(popupAsText(popup)).toContain("unfinished Galleon GALL 1.");
  });

  it("keeps the mark on an unfinished ship the month takes out of Items", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ amount: 85, name: "wood", tag: "WOOD" }],
          previewChanges: [{ field: "items", original: "85 WOOD, 1 GALL" }],
          itemChanges: [
            {
              tag: "GALL",
              name: "unfinished Galleon",
              delta: -1,
              cause: "abandoned",
              line: null,
              unitPrice: null,
              other: null,
              isMan: false
            }
          ]
        }),
        facts()
      )
    );
    const ship = popup.lines.find((line) => line.label === "unfinished Galleon GALL");
    expect(ship).toMatchObject({ value: "gone", unfinished: "label" });
  });

  // `ah-yooe9`: an unfinished ship the unit was handed and passed on reads `none -> none`, and
  // keeps its mark leading the label as a `gone` line does.
  it("keeps an unfinished ship's mark on a none to none line", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ amount: 85, name: "wood", tag: "WOOD" }],
          itemChanges: [
            {
              tag: "GALL",
              name: "unfinished Galleon",
              delta: 1,
              cause: "was-given",
              line: null,
              unitPrice: null,
              other: { unitId: "2874", name: "Lumbers", formedBy: null },
              isMan: false
            },
            {
              tag: "GALL",
              name: "unfinished Galleon",
              delta: -1,
              cause: "given-away",
              line: 3,
              unitPrice: null,
              other: { unitId: "1502", name: "Scouts", formedBy: null },
              isMan: false
            }
          ]
        }),
        facts()
      )
    );
    const ship = popup.lines.find((line) => line.label === "unfinished Galleon GALL");
    expect(ship).toMatchObject({
      value: "none",
      unfinished: "label",
      change: { direction: "flat", from: "none" }
    });
  });

  // `ah-uxmh`, the words agreed for `ah-2ql5` (mockup 6a): a ship this month's BUILD finishes
  // leaves Items, its line reads `1 -> gone` under the mark, and the note says why.
  it("says a ship this month's building finishes becomes a ship", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ amount: 60, name: "wood", tag: "WOOD" }],
          previewChanges: [{ field: "items", original: "85 WOOD, 1 GALL" }],
          itemChanges: [
            {
              tag: "GALL",
              name: "unfinished Galleon",
              delta: -1,
              cause: "ship-finished",
              line: 2,
              unitPrice: null,
              other: null,
              isMan: false
            }
          ]
        }),
        facts()
      )
    );
    const ship = popup.lines.find((line) => line.label === "unfinished Galleon GALL");
    expect(ship).toMatchObject({
      value: "gone",
      unfinished: "label",
      change: { direction: "down", from: "1" }
    });
    expect(popup.notes).toContain("Finished this month: becomes a ship.");
    expect(popup.notes.some((note) => note.startsWith("unfinished Galleon:"))).toBe(false);
  });
});

// `ah-ywyf`: a ship a founding BUILD begins this month, in the Structure and Items hovers.
describe("a new ship in the popups", () => {
  const NEW_SHIP = "Ship [new] · Longship";

  it("says a new ship is finished with this unit aboard", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({ newShip: { name: "Longship", tag: "LONG", outcome: "new-fleet" } }),
        facts({ structureLabel: NEW_SHIP })
      )
    );
    expect(popup.lines).toEqual([{ label: "structure", value: NEW_SHIP }]);
    expect(popup.notes).toEqual(["Finished this month: a new Longship, with this unit aboard."]);
  });

  it("shows only the new ship, even for a builder leaving a building for it", () => {
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: "4",
          previewChanges: [{ field: "structureId", original: "", cause: "ENTER 4" }],
          newShip: { name: "Longship", tag: "LONG", outcome: "new-fleet" }
        }),
        facts({ structureLabel: NEW_SHIP })
      )
    );
    expect(popup.lines).toEqual([{ label: "structure", value: NEW_SHIP }]);
  });

  it("says a new ship joins the fleet the unit is aboard", () => {
    const FLEET = "Ship [250] · Longship";
    const popup = columnPopup(
      popupForCell(
        "structure",
        unit({
          structureId: "250",
          newShip: { name: "Longship", tag: "LONG", outcome: "joins-fleet" }
        }),
        facts({ structureLabel: FLEET })
      )
    );
    expect(popup.lines).toEqual([{ label: "structure", value: FLEET }]);
    expect(popup.notes).toEqual(["Finished this month: a new Longship joins this fleet."]);
  });

  it("says a ship started this month is still unfinished, under the mark", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [
            { amount: 10, name: "goblins", tag: "GBLN" },
            { amount: 1, name: "unfinished Galleon", tag: "GALL" }
          ],
          previewChanges: [{ field: "items", original: "10 GBLN" }],
          newShip: { name: "Galleon", tag: "GALL", outcome: "unfinished" },
          itemChanges: [
            {
              tag: "GALL",
              name: "unfinished Galleon",
              delta: 1,
              cause: "ship-started",
              line: 2,
              unitPrice: null,
              other: null,
              isMan: false
            }
          ]
        }),
        facts()
      )
    );
    const ship = popup.lines.find((line) => line.label === "unfinished Galleon GALL");
    expect(ship).toMatchObject({
      value: "1",
      unfinished: "label",
      change: { direction: "up", from: "none" }
    });
    expect(popup.notes).toContain("Started this month: still unfinished.");
    expect(popup.notes.some((note) => note.startsWith("unfinished Galleon:"))).toBe(false);
  });
});

// ah-k52u: whether a hover adds "Nothing this month changes ..." is decided once, so no column can
// list a movement and then say nothing changes. Since ah-v3ro it is decided from the month each body
// states rather than from what it wrote (see "the month each column popup states").
describe("the shared no-change sentence", () => {
  const NOTHING = ["Nothing this month changes this.", "Nothing this month changes these."];
  const item = (overrides: Partial<NonNullable<PreviewedUnit["itemChanges"]>[number]>) =>
    ({
      tag: "IRON",
      name: "iron",
      delta: 10,
      cause: "was-given",
      line: null,
      unitPrice: null,
      other: { unitId: "4686", name: "Unit" },
      isMan: false,
      ...overrides
    }) as NonNullable<PreviewedUnit["itemChanges"]>[number];
  // Ten iron given in and ten spent: the month ends as the report began, so no report change.
  const netZeroIron = [item({}), item({ cause: "production-spent", delta: -10 })];
  const merge = {
    cause: "given" as const,
    from: "1502",
    men: 2,
    menBefore: 4,
    menArriving: [],
    countInferred: false,
    arrivingSkills: [],
    skills: []
  };

  const cases: readonly { column: "men" | "movement" | "skills" | "items" | "structure"; unit: PreviewedUnit; facts: PopupFacts }[] = [
    {
      column: "men",
      unit: unit({
        men: 3,
        menByRace: [{ amount: 3, name: "humans", tag: "HUMN" }],
        itemChanges: [
          item({ tag: "HUMN", name: "humans", isMan: true, cause: "bought", delta: 3, unitPrice: 60, other: null }),
          item({ tag: "HUMN", name: "humans", isMan: true, cause: "given-away", delta: -3 })
        ]
      }),
      facts: facts()
    },
    {
      column: "movement",
      unit: unit({
        movement: { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } },
        items: [],
        itemChanges: netZeroIron
      }),
      facts: facts()
    },
    {
      column: "skills",
      unit: unit({ own: true, skillMerges: [merge] }),
      facts: facts()
    },
    { column: "items", unit: unit({ items: [], itemChanges: netZeroIron }), facts: facts() },
    {
      column: "structure",
      unit: unit({ structureId: "11" }),
      facts: facts({ structureLabel: "Stockade [11]", structureFinish: "finishing" })
    }
  ];

  for (const { column, unit: u, facts: f } of cases) {
    it(`the ${column} hover lists its movement and never says nothing changes`, () => {
      const popup = columnPopup(popupForCell(column, u, f));
      expect(popup.notes.length).toBeGreaterThan(0);
      for (const sentence of NOTHING) {
        expect(popup.notes).not.toContain(sentence);
      }
    });
  }

  it("a men line drawn with a before and after never sits beside the sentence", () => {
    const popup = columnPopup(
      popupForCell(
        "men",
        unit({
          men: 3,
          menByRace: [{ amount: 3, name: "humans", tag: "HUMN" }],
          previewChanges: [{ field: "items", original: "3 ORC" }]
        }),
        facts()
      )
    );
    expect(popup.lines.some((line) => line.change)).toBe(true);
    expect(popup.notes).not.toContain("Nothing this month changes this.");
  });

  it("a skills hover with nothing to list still opens with No skills., ahead of who joined", () => {
    const popup = columnPopup(popupForCell("skills", unit({ own: true, skillMerges: [merge] }), facts()));
    expect(popup.notes[0]).toBe("No skills.");
    expect(popup.notes[1]).toMatch(/^2 men joined from /);
  });

  it("an unchanged long order still says so, through the same decision", () => {
    const popup = columnPopup(
      popupForCell(
        "longOrder",
        unit({ own: true }),
        facts({ longOrder: "WORK", reportedLongOrder: reported("WORK") })
      )
    );
    expect(popup.notes).toEqual(["Nothing this month changes this."]);
  });
});

// `rules/economy_maintenance` (New Age: Trident) pays upkeep from "Silver in the unit's possession",
// then "Silver from other faction units in the same region": the core books that step as a
// `was-lent-for-upkeep` / `lent-for-upkeep` pair, and the hover draws it above the `upkeep` row
// (`ah-2zku`, docs/ui/ah-2zku-upkeep-lent.html).
describe("upkeep a faction-mate paid, in the silver popup", () => {
  const silverPopup = (silver: Parameters<typeof aUnitSilver>[0], more: Partial<PopupFacts> = {}) =>
    columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver(silver), countUpkeep: true, ...more })
      )
    );
  const labels = (popup: ColumnPopup) => popup.lines.map((line) => line.label);

  // Unit (4862) of the bead: drained of 789 by a faction-mate's GIVE, its wage shipped, its 100
  // upkeep paid by Unit (3431).
  const drained = {
    held: 789,
    atMonthEnd: 0,
    upkeep: 0,
    sharedSilverCovered: 100,
    changes: [
      { amount: 226, cause: "worked" as const, line: null, other: null },
      { amount: -789, cause: "lent" as const, line: null, other: null },
      { amount: -226, cause: "gave-away" as const, line: 7, other: "Prefect Elfried (5508)" },
      { amount: 100, cause: "was-lent-for-upkeep" as const, line: null, other: "Unit (3431)" }
    ]
  };

  it("keeps the GIVE's draw whole and draws the fed unit's line directly above the upkeep row", () => {
    const popup = silverPopup(drained);
    expect(labels(popup)).toEqual([
      "silver",
      "worked",
      "lent",
      "gave away",
      "was lent for upkeep",
      "upkeep"
    ]);
    expect(popup.lines.find((line) => line.label === "lent")).toMatchObject({ value: "-789" });
    expect(popup.lines.find((line) => line.label === "was lent for upkeep")).toEqual({
      label: "was lent for upkeep",
      value: "+100",
      tone: "up",
      why: "by Unit (3431)"
    });
    expect(popup.lines.at(-1)).toEqual({ label: "upkeep", value: "-100", tone: "down" });
    expect(popup.lines[0]).toMatchObject({ value: "0", change: { from: "789" } });
  });

  it("says nothing about starvation, and drops the faction-mate's part of who paid", () => {
    const popup = silverPopup(drained, { silverWarned: true });
    expect(popup.notes.join(" ")).not.toContain("may avoid starvation");
    expect(popup.notes.join(" ")).not.toContain("upkeep was paid by");
  });

  it("keeps the rest of who paid the upkeep", () => {
    const popup = silverPopup({
      ...drained,
      ownFoodCovered: 8,
      changes: [{ amount: 100, cause: "was-lent-for-upkeep", line: null, other: "Unit (3431)" }]
    });
    expect(popup.notes).toContain("This unit's upkeep was paid by its own food (8).");
  });

  it("names every payer on one line", () => {
    const popup = silverPopup({
      ...drained,
      changes: [
        { amount: 63, cause: "was-lent-for-upkeep", line: null, other: "Unit (4682)" },
        { amount: 37, cause: "was-lent-for-upkeep", line: null, other: "Unit (4829)" }
      ]
    });
    expect(popup.lines.filter((line) => line.label === "was lent for upkeep")).toEqual([
      { label: "was lent for upkeep", value: "+100", tone: "up", why: "by Unit (4682) and Unit (4829)" }
    ]);
  });

  it("draws the payer's line above its own upkeep row, and takes it off the month end", () => {
    const popup = silverPopup({
      held: 0,
      atMonthEnd: 1645,
      upkeep: 30,
      upkeepLent: 100,
      changes: [
        { amount: 1578, cause: "was-given", line: 3, other: "Unit (4868)" },
        { amount: 67, cause: "worked", line: null, other: null },
        { amount: -100, cause: "lent-for-upkeep", line: null, other: "Unit (4862)" }
      ]
    });
    expect(labels(popup).slice(-2)).toEqual(["lent for upkeep", "upkeep"]);
    expect(popup.lines.find((line) => line.label === "lent for upkeep")).toEqual({
      label: "lent for upkeep",
      value: "-100",
      tone: "down",
      why: "to Unit (4862)"
    });
    expect(popup.lines.at(-1)).toEqual({ label: "upkeep", value: "-30", tone: "down" });
    expect(popup.lines[0]).toMatchObject({ value: "1515" });
  });

  it("names every unit one payer fed on one line, with the total", () => {
    const popup = silverPopup({
      held: 500,
      atMonthEnd: 500,
      upkeep: 10,
      upkeepLent: 150,
      changes: [
        { amount: -100, cause: "lent-for-upkeep", line: null, other: "Unit (4862)" },
        { amount: -50, cause: "lent-for-upkeep", line: null, other: "Unit (4870)" }
      ]
    });
    expect(popup.lines.find((line) => line.label === "lent for upkeep")).toMatchObject({
      value: "-150",
      why: "to Unit (4862) and Unit (4870)"
    });
  });

  it("keeps the starvation sentence where faction-mates could pay only part", () => {
    const popup = silverPopup(
      {
        held: 0,
        atMonthEnd: 0,
        upkeep: 50,
        sharedSilverCovered: 50,
        changes: [{ amount: 50, cause: "was-lent-for-upkeep", line: null, other: "Unit (4682)" }]
      },
      { silverWarned: true }
    );
    expect(popup.lines.slice(-2)).toEqual([
      { label: "was lent for upkeep", value: "+50", tone: "up", why: "by Unit (4682)" },
      { label: "upkeep", value: "-100", tone: "down" }
    ]);
    expect(popup.lines[0]).toMatchObject({ value: "-50" });
    expect(popup.notes).toContain(
      "This unit may avoid starvation if a same-region allied unit is sharing silver or food."
    );
  });

  it("hides both lines with the upkeep row when upkeep is not counted", () => {
    const fed = silverPopup(drained, { countUpkeep: false });
    expect(labels(fed)).toEqual(["silver", "worked", "lent", "gave away"]);
    const payer = silverPopup(
      {
        held: 0,
        atMonthEnd: 1645,
        upkeep: 30,
        upkeepLent: 100,
        changes: [{ amount: -100, cause: "lent-for-upkeep", line: null, other: "Unit (4862)" }]
      },
      { countUpkeep: false }
    );
    expect(labels(payer)).toEqual(["silver"]);
    expect(payer.lines[0]).toMatchObject({ value: "1645" });
  });

  it("draws neither where the month cannot be added up", () => {
    const popup = silverPopup({
      ...drained,
      upkeep: 0,
      doubt: "estimated-men",
      changes: []
    });
    expect(labels(popup)).not.toContain("was lent for upkeep");
    expect(labels(popup)).not.toContain("upkeep");
  });

  it("reads the new lines out like every other movement line", () => {
    expect(popupAsText(silverPopup(drained))).toContain(
      "was lent for upkeep +100, by Unit (3431). upkeep -100."
    );
  });
});

// `ah-suqu`, docs/ui/ah-suqu-upkeep-payer.html: the pair `ah-2zku` agreed for drained sharers is
// every unit's. Maintenance pays upkeep from "Silver from other faction units in the same region"
// for any unit (`rules/economy_maintenance`), sharing or not. The composer is never told whether
// a unit shares, so the non-sharing guard is in core (`semantics.rs`, `ah-suqu` scenes); these pin
// the test turn's strings and the split with the unclaimed fund.
describe("upkeep a faction-mate paid, for a unit that shares nothing", () => {
  const silverPopup = (silver: Parameters<typeof aUnitSilver>[0], more: Partial<PopupFacts> = {}) =>
    columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver: aUnitSilver(silver), countUpkeep: true, ...more })
      )
    );

  // Transporter (2418) of the test turn (share-purse-batch, forest (38,2)): nothing held, nothing
  // lent, its $10 paid by a faction-mate.
  it("draws the fed unit's line above upkeep, with no who-paid or starvation sentence", () => {
    const popup = silverPopup(
      {
        held: 0,
        atMonthEnd: 0,
        upkeep: 0,
        sharedSilverCovered: 10,
        changes: [{ amount: 10, cause: "was-lent-for-upkeep", line: null, other: "Unit (7826)" }]
      },
      { silverWarned: true }
    );
    expect(popup.lines.map((line) => line.label)).toEqual([
      "silver",
      "was lent for upkeep",
      "upkeep"
    ]);
    expect(popup.lines.slice(-2)).toEqual([
      { label: "was lent for upkeep", value: "+10", tone: "up", why: "by Unit (7826)" },
      { label: "upkeep", value: "-10", tone: "down" }
    ]);
    expect(popup.lines[0]).toMatchObject({ value: "0" });
    expect(popup.notes.join(" ")).not.toContain("upkeep was paid by");
    expect(popup.notes.join(" ")).not.toContain("may avoid starvation");
  });

  it("draws the payer's line to both units it fed, with the total", () => {
    const popup = silverPopup({
      held: 50,
      atMonthEnd: 50,
      upkeep: 10,
      upkeepLent: 20,
      changes: [
        { amount: -10, cause: "lent-for-upkeep", line: null, other: "Transporter (2418)" },
        { amount: -10, cause: "lent-for-upkeep", line: null, other: "Ship1 (4671)" }
      ]
    });
    expect(popup.lines.slice(-2)).toEqual([
      {
        label: "lent for upkeep",
        value: "-20",
        tone: "down",
        why: "to Transporter (2418) and Ship1 (4671)"
      },
      { label: "upkeep", value: "-10", tone: "down" }
    ]);
    expect(popup.lines[0]).toMatchObject({ value: "20" });
  });

  // Settled 2026-10-15: the upkeep row is the fee left after the unclaimed fund and food paid, so
  // the lines add up to the month end (0 + 6 - 6 = 0); the fund's share stays in the sentence.
  it("splits with the unclaimed fund: upkeep is what the fund left, the fund is in the sentence", () => {
    const popup = silverPopup({
      held: 0,
      atMonthEnd: 0,
      upkeep: 0,
      sharedSilverCovered: 6,
      unclaimedCovered: 4,
      changes: [{ amount: 6, cause: "was-lent-for-upkeep", line: null, other: "Unit (7826)" }]
    });
    expect(popup.lines.slice(-2)).toEqual([
      { label: "was lent for upkeep", value: "+6", tone: "up", why: "by Unit (7826)" },
      { label: "upkeep", value: "-6", tone: "down" }
    ]);
    expect(popup.lines[0]).toMatchObject({ value: "0" });
    expect(popup.notes).toContain(
      "This unit's upkeep was paid by the faction's unclaimed silver (4)."
    );
  });
});

// `ah-44at`, revised by `ah-rjz2`: a CAST the game refuses takes nothing (`RunCreateArtifact`,
// `spells.cpp`), so the core moves none of its materials and the popup draws no red figure: the
// product is struck through with its reason, and a cast short of a material ends the hover with the
// Items ⚠ sentence. `data/SWIN` level 3 makes a Cloudship [CLOU] "at a cost of 75 floater hides
// [FLOA] and 75 ironwood [IRWD]"; the worked example is Ivanhoe (683), holding 75 ironwood and no
// hides, with nobody to lend him any.
describe("a refused cast in the items popup", () => {
  type Change = NonNullable<PreviewedUnit["itemChanges"]>[number];
  type Refused = NonNullable<PreviewedUnit["refusedCasts"]>[number];
  const spent = (tag: string, name: string, delta: number, line = 3): Change => ({
    tag,
    name,
    delta,
    cause: "cast-spent",
    line,
    unitPrice: null,
    other: null,
    isMan: false
  });
  const cloudship = (short: Refused["short"], silverShort = 0): Refused => ({
    line: 3,
    product: { tag: "CLOU", name: "Cloudship", fewest: 0, most: 1 },
    silverShort,
    short
  });
  const FLOA = (amount: number) => ({ tag: "FLOA", name: "floater hide", plural: "floater hides", amount });
  const IRWD = (amount: number) => ({ tag: "IRWD", name: "ironwood", plural: "ironwood", amount });
  const ivanhoe = (overrides: Partial<PreviewedUnit>) =>
    unit({ unitId: "683", name: "Ivanhoe", ...overrides });
  const popupOf = (overrides: Partial<PreviewedUnit>) =>
    columnPopup(popupForCell("items", ivanhoe(overrides), facts()));
  const STRUCK_CLOUDSHIP = {
    label: "Cloudship CLOU",
    value: "0-1",
    change: { direction: "up", from: "none" },
    struck: true
  };
  const ITEMS_WARNED =
    "⚠ in the cell: a check warns about this unit's items. Select the unit to read it in the Problems panel.";

  it("draws no missing material, strikes the product through, says why and ends with the ⚠", () => {
    const popup = popupOf({
      items: [{ name: "ironwood", tag: "IRWD", amount: 75 }],
      refusedCasts: [cloudship([FLOA(75)])]
    });
    expect(popup.lines).toEqual([STRUCK_CLOUDSHIP, { label: "ironwood IRWD", value: "75" }]);
    expect(popup.notes).toEqual(["Cloudship: not created — the cast is 75 floater hides short."]);
    expect(popup.warning).toBe(ITEMS_WARNED);
  });

  it("leaves a partly held material where it is", () => {
    const popup = popupOf({
      items: [
        { name: "floater hides", tag: "FLOA", amount: 50 },
        { name: "ironwood", tag: "IRWD", amount: 75 }
      ],
      refusedCasts: [cloudship([FLOA(25)])]
    });
    expect(popup.lines).toContainEqual({ label: "floater hides FLOA", value: "50" });
    expect(popup.lines.some((line) => line.value.startsWith("-"))).toBe(false);
    expect(popup.notes).toEqual(["Cloudship: not created — the cast is 25 floater hides short."]);
  });

  it("names every short material in the product's reason", () => {
    const popup = popupOf({ items: [], refusedCasts: [cloudship([FLOA(75), IRWD(75)])] });
    expect(popup.lines).toEqual([STRUCK_CLOUDSHIP]);
    expect(popup.notes).toEqual([
      "Cloudship: not created — the cast is 75 floater hides and 75 ironwood short."
    ]);
    expect(popup.warning).toBe(ITEMS_WARNED);
  });

  it("strikes a cast refused for silver through, naming the silver, with no Items ⚠", () => {
    const popup = popupOf({
      items: [
        { name: "floater hides", tag: "FLOA", amount: 75 },
        { name: "ironwood", tag: "IRWD", amount: 75 }
      ],
      refusedCasts: [cloudship([], 200)]
    });
    expect(popup.lines).toEqual([
      STRUCK_CLOUDSHIP,
      { label: "floater hides FLOA", value: "75" },
      { label: "ironwood IRWD", value: "75" }
    ]);
    expect(popup.notes).toEqual(["Cloudship: not created — the cast is 200 silver short."]);
    expect(popup.warning).toBeNull();
  });

  it("names the silver for a cast short of both, and still carries the Items ⚠", () => {
    const popup = popupOf({
      items: [{ name: "ironwood", tag: "IRWD", amount: 75 }],
      refusedCasts: [cloudship([FLOA(75)], 200)]
    });
    expect(popup.lines.some((line) => line.value.startsWith("-"))).toBe(false);
    expect(popup.notes).toEqual(["Cloudship: not created — the cast is 200 silver short."]);
    expect(popup.warning).toBe(ITEMS_WARNED);
  });

  it("leaves a cast that goes ahead as it is today", () => {
    const popup = popupOf({
      items: [{ name: "Cloudship", tag: "CLOU", amount: 1 }],
      previewChanges: [{ field: "items", original: "75 FLOA, 75 IRWD" }],
      created: [{ fewest: 0, most: 1, tag: "CLOU", summoned: false }],
      itemChanges: [
        spent("FLOA", "floater hide", -75),
        spent("IRWD", "ironwood", -75),
        { ...spent("CLOU", "Cloudship", 1), cause: "cast-created" }
      ]
    });
    expect(popup.lines.some((line) => line.struck)).toBe(false);
    expect(popup.notes).toContain("Cloudship: created 0-1 by casting.");
    expect(popup.warning).toBeNull();
  });

  it("strikes only the refused one of two casts of the same product", () => {
    const popup = popupOf({
      items: [{ name: "Cloudship", tag: "CLOU", amount: 1 }],
      previewChanges: [{ field: "items", original: "75 FLOA, 75 IRWD" }],
      created: [{ fewest: 0, most: 1, tag: "CLOU", summoned: false }],
      itemChanges: [
        spent("FLOA", "floater hide", -75),
        spent("IRWD", "ironwood", -75),
        { ...spent("CLOU", "Cloudship", 1), cause: "cast-created" }
      ],
      refusedCasts: [{ ...cloudship([FLOA(75)]), line: 4 }]
    });
    const cloudships = popup.lines.filter((line) => line.label === "Cloudship CLOU");
    expect(cloudships).toEqual([
      { label: "Cloudship CLOU", value: "0-1", change: { direction: "up", from: "none" } },
      STRUCK_CLOUDSHIP
    ]);
  });

  it("gives a caster with no items the struck line and the ⚠, never 'No items.'", () => {
    const popup = popupOf({ items: [], refusedCasts: [cloudship([FLOA(75)])] });
    expect(popup.lines).toEqual([STRUCK_CLOUDSHIP]);
    expect(popup.notes).not.toContain("No items.");
    expect(popup.warning).toBe(ITEMS_WARNED);
  });

  it("keeps the struck line inside the cap on a crowded unit", () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      name: `good ${index}`,
      tag: `G${index}`,
      amount: 100 + index
    }));
    const popup = popupOf({ items: many, refusedCasts: [cloudship([FLOA(75)])] });
    expect(popup.lines[0]?.struck).toBe(true);
  });

  it("ends with the ⚠ sentence, after the partly-counted one", () => {
    const popup = popupOf({
      items: [],
      uncounted: ["buy all HORS"],
      refusedCasts: [cloudship([FLOA(75)])]
    });
    expect(popup.warning).toBe(
      `“?” in the cell: this month is only partly counted, so these figures may be off. ${ITEMS_WARNED}`
    );
  });
});

// `ah-9qzs`: silver a TRANSPORT moves reads the way the ITEMS breakdown words a shipment, apart
// from a GIVE, and a silver TRANSPORT the forecast cannot count is a dimmed line in no total.
describe("silver moved by TRANSPORT", () => {
  type Issue = NonNullable<PreviewedUnit["transportTargetIssues"]>[number];
  // `silverWorking` is the core's (`transport_wording::silver_working`, `ah-kjy47`): each fixture
  // carries the mark the core gives its fields, and `undefined` drops it, as the core omits it.
  const issue = (overrides: Partial<Issue> = {}): Issue => {
    const built: Issue = {
      to: "999",
      amount: 200,
      tag: "SILV",
      reason: "eligibilityUnknown",
      orderIndex: 0,
      reach: null,
      toUnshown: true,
      unsettled: false,
      sentence: "",
      silverWorking: "uncounted",
      ...overrides
    };
    if (built.silverWorking === undefined) {
      delete built.silverWorking;
    }
    return built;
  };
  const silverPopup = (sender: PreviewedUnit, silver: Parameters<typeof aUnitSilver>[0]) =>
    columnPopup(popupForCell("silver", sender, facts({ silver: aUnitSilver(silver) })));

  it("the sender reads sent, to the unit by number", () => {
    const popup = silverPopup(unit({ own: true, unitId: "4670", name: "Njosn" }), {
      held: 5,
      atMonthEnd: 0,
      changes: [{ amount: -5, cause: "sent", line: 2, other: "unit 8451" }]
    });
    expect(popup.lines.slice(1)).toEqual([{ label: "sent", value: "-5", tone: "down", why: "to unit 8451" }]);
  });

  // `ah-6c76`: a matched EXCHANGE is named as one, with the other side, both ways.
  it("an exchange reads exchanged, with the other side, on both sides", () => {
    const paid = silverPopup(unit({ own: true }), {
      held: 0,
      atMonthEnd: 200,
      changes: [{ amount: 200, cause: "exchanged", line: 2, other: "Maurice de Bracy (1160)" }]
    });
    expect(paid.lines.slice(1)).toEqual([
      { label: "exchanged", value: "+200", tone: "up", why: "with Maurice de Bracy (1160)" }
    ]);
    const payer = silverPopup(unit({ own: true }), {
      held: 200,
      atMonthEnd: 0,
      changes: [{ amount: -200, cause: "exchanged", line: 2, other: "Ivanhoe, son of Cedric (683)" }]
    });
    expect(payer.lines.slice(1)).toEqual([
      { label: "exchanged", value: "-200", tone: "down", why: "with Ivanhoe, son of Cedric (683)" }
    ]);
  });

  // Review finding 1 on PR #1688: `exchanged` is signed, so two exchanges in opposite directions
  // must stay two lines rather than net out to nothing.
  it("two exchanges in opposite directions stay two lines", () => {
    const popup = silverPopup(unit({ own: true }), {
      held: 200,
      atMonthEnd: 200,
      changes: [
        { amount: -200, cause: "exchanged", line: 2, other: "B (2)" },
        { amount: 200, cause: "exchanged", line: 3, other: "C (3)" }
      ]
    });
    expect(popup.lines.slice(1)).toEqual([
      { label: "exchanged", value: "-200", tone: "down", why: "with B (2)" },
      { label: "exchanged", value: "+200", tone: "up", why: "with C (3)" }
    ]);
  });

  it("an exchange of goods reads exchanged, with the other side", () => {
    const popup = columnPopup(
      popupForCell(
        "items",
        unit({
          items: [{ name: "horses", tag: "HORS", amount: 2 }],
          previewChanges: [{ field: "items", original: "4 horses [HORS]" }],
          itemChanges: [
            {
              tag: "HORS",
              name: "horse",
              delta: -2,
              cause: "exchanged",
              line: 2,
              unitPrice: null,
              other: { unitId: "1160", name: "Maurice de Bracy", formedBy: null },
              isMan: false
            }
          ]
        }),
        facts()
      )
    );
    expect(popup.notes).toContain("horses: exchanged 2 with Maurice de Bracy (1160).");
  });

  it("the receiver reads received, from the sender by name and number", () => {
    const popup = silverPopup(unit({ own: true, unitId: "8451", name: "Unit" }), {
      held: 0,
      atMonthEnd: 5,
      changes: [{ amount: 5, cause: "received", line: null, other: "Njosn (4670)" }]
    });
    expect(popup.lines.slice(1)).toEqual([
      { label: "received", value: "+5", tone: "up", why: "from Njosn (4670)" }
    ]);
  });

  it("a GIVE and a TRANSPORT in one month are two lines on each side, never one", () => {
    const sender = silverPopup(unit({ own: true }), {
      held: 5,
      atMonthEnd: 0,
      changes: [
        { amount: -2, cause: "gave-away", line: 2, other: "unit 8451" },
        { amount: -3, cause: "sent", line: 3, other: "unit 8451" }
      ]
    });
    expect(sender.lines.slice(1)).toEqual([
      { label: "gave away", value: "-2", tone: "down", why: "to unit 8451" },
      { label: "sent", value: "-3", tone: "down", why: "to unit 8451" }
    ]);
    const receiver = silverPopup(unit({ own: true }), {
      held: 0,
      atMonthEnd: 5,
      changes: [
        { amount: 2, cause: "was-given", line: 2, other: "Njosn (4670)" },
        { amount: 3, cause: "received", line: null, other: "Njosn (4670)" }
      ]
    });
    expect(receiver.lines.slice(1)).toEqual([
      { label: "was given", value: "+2", tone: "up", why: "from Njosn (4670)" },
      { label: "received", value: "+3", tone: "up", why: "from Njosn (4670)" }
    ]);
  });

  it("received silver from two senders is a line per sender", () => {
    const popup = silverPopup(unit({ own: true }), {
      held: 0,
      atMonthEnd: 8,
      changes: [
        { amount: 5, cause: "received", line: null, other: "Njosn (4670)" },
        { amount: 3, cause: "received", line: null, other: "Ship3 (4672)" }
      ]
    });
    expect(popup.lines.slice(1)).toEqual([
      { label: "received", value: "+5", tone: "up", why: "from Njosn (4670)" },
      { label: "received", value: "+3", tone: "up", why: "from Ship3 (4672)" }
    ]);
  });

  it("a receiver the report does not show is a not counted line saying so", () => {
    expect(uncountedSilverShipments(unit({ transportTargetIssues: [issue()] }))).toEqual([
      {
        label: "not counted",
        value: "(\u2212200)",
        why: "sent to unit 999, which your report does not show",
        uncounted: true
      }
    ]);
  });

  it("another faction's unit that may not accept is a not counted line saying so", () => {
    for (const reason of ["eligibilityUnknown", "acceptanceUnknown"] as const) {
      expect(
        uncountedSilverShipments(
          unit({ transportTargetIssues: [issue({ to: "5120", reason, toUnshown: false })] })
        )
      ).toEqual([
        {
          label: "not counted",
          value: "(\u2212200)",
          why: "sent to unit 5120, which may not accept it",
          uncounted: true
        }
      ]);
    }
  });

  // Which issues are not counted is the core's to say (ah-kjy47); its cases are pinned in
  // `transport_wording.rs`. Here only the mark decides.
  it("an issue the core does not mark as not counted draws no line", () => {
    const none: Issue[] = [
      issue({ reason: "notQuartermaster", toUnshown: false, silverWorking: "refused" }),
      issue({ reason: "distanceUnmeasured", toUnshown: false, silverWorking: undefined }),
      issue({ tag: "STON", silverWorking: undefined }),
      issue({ amount: 0, silverWorking: undefined })
    ];
    expect(uncountedSilverShipments(unit({ transportTargetIssues: none }))).toEqual([]);
    expect(uncountedSilverShipments(unit())).toEqual([]);
  });

  it("the tag is matched whatever its case, and several lines keep document order", () => {
    expect(
      uncountedSilverShipments(
        unit({
          transportTargetIssues: [
            issue({ to: "999", amount: 200, tag: "silv" }),
            issue({ to: "5120", amount: 30, toUnshown: false, orderIndex: 1 })
          ]
        })
      ).map((line) => line.why)
    ).toEqual([
      "sent to unit 999, which your report does not show",
      "sent to unit 5120, which may not accept it"
    ]);
  });

  it("the not counted line sits after the counted lines and before upkeep, month end unchanged", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true, transportTargetIssues: [issue()] }),
        facts({
          countUpkeep: true,
          silver: aUnitSilver({
            held: 500,
            atMonthEnd: 480,
            upkeep: 10,
            changes: [{ amount: -10, cause: "gave-away", line: 2, other: "unit 8451" }]
          })
        })
      )
    );
    expect(popup.lines.map((line) => line.label)).toEqual(["silver", "gave away", "not counted", "upkeep"]);
    expect(popup.lines[0]).toEqual(
      columnPopup(
        popupForCell(
          "silver",
          unit({ own: true }),
          facts({
            countUpkeep: true,
            silver: aUnitSilver({
              held: 500,
              atMonthEnd: 480,
              upkeep: 10,
              changes: [{ amount: -10, cause: "gave-away", line: 2, other: "unit 8451" }]
            })
          })
        )
      ).lines[0]
    );
    expect(popupAsText(popup)).toContain(
      "not counted (\u2212200), sent to unit 999, which your report does not show."
    );
  });

  // ah-kjjv: a refusal the report proves keeps the silver with the sender, and the Silver hover
  // says why in the sentence the unit's own explanation uses - before, only the Items hover did.
  it("a silver TRANSPORT the target refuses says why the silver stays", () => {
    const popup = silverPopup(
      unit({
        own: true,
        transportTargetIssues: [
          issue({
            to: "1162",
            amount: 100,
            reason: "notQuartermaster",
            toUnshown: false,
            silverWorking: "refused",
            sentence: "Unit 1162 is not a quartermaster, so 100 SILV stay with this unit."
          }),
          issue({
            to: "1163",
            amount: 5,
            reason: "notCaravanseraiOwner",
            toUnshown: false,
            orderIndex: 1,
            silverWorking: "refused",
            sentence: "Unit 1163 does not own a Caravanserai, so 5 SILV stay with this unit."
          })
        ]
      }),
      { held: 500, atMonthEnd: 500 }
    );
    expect(popup.notes).toContain("Unit 1162 is not a quartermaster, so 100 SILV stay with this unit.");
    expect(popup.notes).toContain("Unit 1163 does not own a Caravanserai, so 5 SILV stay with this unit.");
    expect(popupAsText(popup)).toContain("Unit 1162 is not a quartermaster, so 100 SILV stay with this unit.");
  });

  // ah-o9t1: a GIVE of all the silver runs before TRANSPORT (rules/sequenceofevents), so a refused
  // TRANSPORT/DISTRIBUTE of ALL SILV finds none left and is recorded with amount 0. The Silver
  // hover reads the same moves-nothing sentence the Items hover and Problems do.
  it("a refused silver TRANSPORT of ALL that finds none left says it moves nothing", () => {
    const popup = silverPopup(
      unit({
        own: true,
        transportTargetIssues: [
          issue({
            to: "1162",
            amount: 0,
            all: true,
            reason: "notQuartermaster",
            toUnshown: false,
            silverWorking: "refused",
            sentence: "Unit 1162 is not a quartermaster, so this TRANSPORT moves nothing."
          }),
          issue({
            to: "1163",
            amount: 0,
            all: true,
            distribute: true,
            reason: "notQuartermaster",
            toUnshown: false,
            orderIndex: 1,
            silverWorking: "refused",
            sentence: "Unit 1163 is not a quartermaster, so this DISTRIBUTE moves nothing."
          })
        ]
      }),
      { held: 500, atMonthEnd: 0, expense: 500, changes: [{ amount: -500, cause: "gave-away", line: 2, other: "unit 1162" }] }
    );
    expect(popup.notes).toEqual([
      "Unit 1162 is not a quartermaster, so this TRANSPORT moves nothing.",
      "Unit 1163 is not a quartermaster, so this DISTRIBUTE moves nothing."
    ]);
    expect(popupAsText(popup)).toContain("Unit 1162 is not a quartermaster, so this TRANSPORT moves nothing.");
  });

  it("an ALL SILV refusal the month may undo still says nothing when none is left", () => {
    const popup = silverPopup(
      unit({
        own: true,
        transportTargetIssues: [
          issue({
            to: "1162",
            amount: 0,
            all: true,
            reason: "notQuartermaster",
            toUnshown: false,
            unsettled: true,
            silverWorking: undefined,
            sentence: "Unit 1162 is not a quartermaster, so this TRANSPORT moves nothing."
          })
        ]
      }),
      { held: 500, atMonthEnd: 0, expense: 500, changes: [{ amount: -500, cause: "gave-away", line: 2, other: "unit 1162" }] }
    );
    expect(popupAsText(popup)).not.toContain("moves nothing");
  });

  it("a silver TRANSPORT the map proves out of reach says why the silver stays too", () => {
    const popup = silverPopup(
      unit({
        own: true,
        transportTargetIssues: [
          issue({
            to: "901",
            amount: 100,
            reason: "tooFarToAccept",
            toUnshown: false,
            reach: { away: 3, limit: 2, fromLevel: null, toLevel: null },
            silverWorking: "refused",
            sentence: "Unit 901 is 3 hexes away and takes goods from 2 hexes, so 100 SILV stay with this unit."
          })
        ]
      }),
      { held: 500, atMonthEnd: 500 }
    );
    expect(popup.notes).toContain(
      "Unit 901 is 3 hexes away and takes goods from 2 hexes, so 100 SILV stay with this unit."
    );
  });

  it("an issue the core does not mark refused adds no silver sentence", () => {
    const sentence = (to: string) => `Unit ${to} says something.`;
    const popup = silverPopup(
      unit({
        own: true,
        transportTargetIssues: [
          issue({ to: "1162", tag: "STON", reason: "notQuartermaster", toUnshown: false, silverWorking: undefined, sentence: sentence("1162") }),
          issue({ to: "5120", reason: "acceptanceUnknown", toUnshown: false, sentence: sentence("5120") }),
          issue({ to: "5121", reason: "distanceUnmeasured", toUnshown: false, silverWorking: undefined, sentence: sentence("5121") }),
          issue({ to: "5122", reason: "notQuartermaster", toUnshown: false, unsettled: true, silverWorking: undefined, sentence: sentence("5122") })
        ]
      }),
      { held: 500, atMonthEnd: 500 }
    );
    expect(popup.notes.join(" ")).not.toContain("1162");
    expect(popup.notes.join(" ")).not.toContain("5120");
    expect(popup.notes.join(" ")).not.toContain("5121");
    expect(popup.notes.join(" ")).not.toContain("5122");
  });

  // ah-kjy47: the Silver hover renders the core's mark and selects nothing again. Fields the old
  // TypeScript filter would have read the other way round prove it no longer reads them.
  it("states what the core marks refused and draws what it marks not counted, and nothing else", () => {
    const popup = silverPopup(
      unit({
        own: true,
        transportTargetIssues: [
          issue({
            to: "1170",
            amount: 0,
            unsettled: true,
            reason: "acceptanceUnknown",
            silverWorking: "refused",
            sentence: "Unit 1170 is refused by the core."
          }),
          issue({
            to: "1171",
            reason: "notQuartermaster",
            toUnshown: false,
            silverWorking: undefined,
            sentence: "Unit 1171 is not stated."
          }),
          issue({ to: "1172", tag: "STON", reason: "notQuartermaster", silverWorking: "uncounted" })
        ]
      }),
      { held: 500, atMonthEnd: 500 }
    );
    expect(popup.notes).toContain("Unit 1170 is refused by the core.");
    expect(popup.notes.join(" ")).not.toContain("1171");
    expect(popup.lines.filter((line) => line.uncounted).map((line) => line.why)).toEqual([
      "sent to unit 1172, which your report does not show"
    ]);
  });

  it("a dissolving unit draws no not counted line", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true, transportTargetIssues: [issue()] }),
        facts({ dissolving: true, silver: aUnitSilver({ held: 500, atMonthEnd: 500 }) })
      )
    );
    expect(popup.lines).toEqual([]);
  });

  it("a month that cannot be added up draws no not counted line", () => {
    const popup = columnPopup(
      popupForCell(
        "silver",
        unit({ own: true, transportTargetIssues: [issue()] }),
        facts({ silver: aUnitSilver({ held: 500, atMonthEnd: null, doubt: "unknown-tax-base" }) })
      )
    );
    expect(popup.lines.map((line) => line.label)).not.toContain("not counted");
  });

  it("a not counted line is drawn dim and italic on both sides", () => {
    const [line] = uncountedSilverShipments(unit({ transportTargetIssues: [issue()] }));
    expect(popupLabelInk(line!)).toBe("text-ink-dim italic");
    expect(popupValueInk(line!)).toBe("text-ink-dim italic");
    expect(popupValueInk({ label: "sent", value: "-5", tone: "down" })).toBe("text-ink-soft");
    expect(popupValueInk({ label: "x", value: "1", struck: true })).toBe("text-ink-dim line-through");
    expect(popupValueInk({ label: "x", value: "1", stress: "aside" })).toBe("text-ink-dim");
  });
});

// ah-v3ro: every column's popup states whether this month changes its cell, from the data it was
// built from - never inferred from what the popup happened to draw - and the shared sentence follows
// that fact alone. Two shipped false sentences (ah-ymms, ah-30y0) came from drawn shapes the old
// inference had not been taught.
describe("the month each column popup states", () => {
  const NOTHING = ["Nothing this month changes this.", "Nothing this month changes these."];
  const netZeroIron = [
    { tag: "IRON", name: "iron", delta: 10, cause: "was-given", line: null, unitPrice: null, other: { unitId: "4686", name: "Unit" }, isMan: false },
    { tag: "IRON", name: "iron", delta: -10, cause: "production-spent", line: null, unitPrice: null, other: { unitId: "4686", name: "Unit" }, isMan: false }
  ] as NonNullable<PreviewedUnit["itemChanges"]>;
  const mani = { name: "manipulation", tag: "MANI", level: 2, points: 90 };
  const studyMani: StudyForecast = {
    tag: "MANI",
    name: "manipulation",
    levelBefore: 2,
    pointsBefore: 90,
    monthsNumerator: 1,
    monthsDenominator: 1,
    teachers: [],
    halvedOutsideABuilding: false,
    pointsAfter: 120,
    levelAfter: 2,
    ceilingLevel: 5,
    limitingRaces: [],
    cannotRaiseTheLevel: false,
    doubts: []
  };
  const movement = { status: "walk", load: 10, fly: 0, ride: 0, walk: 20, capacityMode: "walk", swim: { kind: "absent" } } as PreviewedUnit["movement"];

  type Case = { unit: PreviewedUnit; facts: PopupFacts };
  const changing: Partial<Record<(typeof UNIT_COLUMNS)[number], Case>> = {
    men: { unit: unit({ men: 3, previewChanges: [{ field: "men", original: "2" }] }), facts: facts() },
    movement: { unit: unit({ movement, items: [], itemChanges: netZeroIron }), facts: facts() },
    flags: {
      unit: unit({ flags: ["guarding"], previewChanges: [{ field: "flags", original: "" }] }),
      facts: facts()
    },
    // Hangaround (8446) in neworigins-3.0.0-g3-f42-t42.rep (ah-30y0): a STUDY and no report change.
    skills: {
      unit: unit({ own: true, previewChanges: [], reportedSkills: [mani], skills: [mani], study: studyMani }),
      facts: facts()
    },
    items: { unit: unit({ items: [], itemChanges: netZeroIron }), facts: facts() },
    structure: {
      unit: unit({ structureId: "11" }),
      facts: facts({ structureLabel: "Stockade [11]", structureFinish: "finishing" })
    },
    longOrder: {
      unit: unit({ own: true }),
      facts: facts({ longOrder: "WORK", reportedLongOrder: reported("TAX") })
    },
    silver: {
      unit: unit({ own: true }),
      facts: facts({
        silver: aUnitSilver({ held: 340, atMonthEnd: 320, changes: [{ amount: -20, cause: "studied", line: 3, other: null }] })
      })
    }
  };

  const ownPopups = UNIT_COLUMNS.filter((column) => popupForCell(column, unit(), facts()).kind === "column");

  it("covers every column that opens a popup of its own", () => {
    expect(Object.keys(changing).sort()).toEqual([...ownPopups].sort());
  });

  for (const column of ownPopups) {
    it(`a ${column} cell this month changes is stated as changing, and never says nothing changes`, () => {
      const c = changing[column]!;
      const popup = columnPopup(popupForCell(column, c.unit, c.facts));
      expect(popup.month).toBe("changes");
      for (const sentence of NOTHING) {
        expect(popup.notes).not.toContain(sentence);
      }
    });
  }

  const unmoved: readonly { column: (typeof UNIT_COLUMNS)[number]; said: string | null; case: Case }[] = [
    { column: "men", said: "Nothing this month changes this.", case: { unit: unit(), facts: facts() } },
    { column: "movement", said: "Nothing this month changes this.", case: { unit: unit({ movement, items: [] }), facts: facts() } },
    {
      column: "skills",
      said: "Nothing this month changes these.",
      case: { unit: unit({ own: true, previewChanges: [], reportedSkills: [mani], skills: [mani] }), facts: facts() }
    },
    { column: "items", said: "Nothing this month changes these.", case: { unit: unit({ items: [{ name: "grain", tag: "GRAI", amount: 8 }] }), facts: facts() } },
    { column: "structure", said: "Nothing this month changes this.", case: { unit: unit({ structureId: "11" }), facts: facts({ structureLabel: "Stockade [11]" }) } },
    {
      column: "longOrder",
      said: "Nothing this month changes this.",
      case: { unit: unit({ own: true }), facts: facts({ longOrder: "WORK", reportedLongOrder: reported("WORK") }) }
    },
    // Both of these word the month line by line, so the shared sentence would only repeat them.
    { column: "flags", said: null, case: { unit: unit({ flags: ["guarding"] }), facts: facts() } },
    {
      column: "silver",
      said: null,
      case: { unit: unit({ own: true }), facts: facts({ silver: aUnitSilver({ held: 340, atMonthEnd: 340 }) }) }
    },
    // Already says so in its own words: "Your report arrived with none either."
    {
      column: "longOrder",
      said: null,
      case: { unit: unit({ own: true }), facts: facts({ longOrder: null, reportedLongOrder: reported(null) }) }
    }
  ];

  for (const { column, said, case: c } of unmoved) {
    it(`an unmoved ${column} cell is stated as unchanged${said ? " and says so" : ""}`, () => {
      const popup = columnPopup(popupForCell(column, c.unit, c.facts));
      expect(popup.month).toBe("unchanged");
      if (said) {
        expect(popup.notes).toContain(said);
      } else {
        for (const sentence of NOTHING) {
          expect(popup.notes).not.toContain(sentence);
        }
      }
    });
  }

  // A row with no skills preview draws no chain, so the old inference saw nothing move and wrote
  // the sentence beside a study; the month is the study's, chain or not.
  it("a study on a row with no skills preview still states that the month changes it", () => {
    const popup = columnPopup(
      popupForCell("skills", unit({ own: true, previewChanges: [], skills: [mani], study: studyMani }), facts())
    );
    expect(popup.month).toBe("changes");
    for (const sentence of NOTHING) {
      expect(popup.notes).not.toContain(sentence);
    }
  });

  // ah-o1co: Trader (6857) in neworigins-3.0.0-g3-f42-t42 - DISTRIBUTE 1162 500 SILV plus LEAVE.
  // The refusal sentence is this month's orders deciding what the goods do, so following it with
  // "Nothing this month changes these." contradicts it.
  it("an items cell explaining a refused shipment never also says nothing changes", () => {
    const trader = unit({
      own: true,
      unitId: "6857",
      name: "Trader",
      items: [{ name: "leader", tag: "LEAD", amount: 1 }],
      transportTargetIssues: [
        {
          to: "1162",
          amount: 500,
          tag: "SILV",
          reason: "senderOwnsNoCaravanserai",
          orderIndex: 0,
          reach: null,
          toUnshown: false,
          unsettled: false,
          distribute: true,
          sentence: "This unit owns no Caravanserai when the shipments run, so 500 SILV stay with this unit."
        }
      ]
    });
    const popup = columnPopup(popupForCell("items", trader, facts()));
    expect(popup.notes).toContain(
      "This unit owns no Caravanserai when the shipments run, so 500 SILV stay with this unit."
    );
    for (const sentence of NOTHING) {
      expect(popup.notes).not.toContain(sentence);
    }
  });

  it("an items cell explaining a shipment it could not count never also says nothing changes", () => {
    const sender = unit({
      own: true,
      items: [{ name: "leader", tag: "LEAD", amount: 1 }],
      transportTargetIssues: [
        {
          to: "1162",
          amount: 500,
          tag: "SILV",
          reason: "senderOwnsNoCaravanserai",
          orderIndex: 0,
          reach: null,
          toUnshown: false,
          unsettled: true,
          distribute: true,
          sentence:
            "Could not count 500 SILV for unit 1162 because this unit owns no Caravanserai now, but this month's orders may change that before the shipments run."
        }
      ]
    });
    const popup = columnPopup(popupForCell("items", sender, facts()));
    expect(popup.notes.some((note) => note.startsWith("Could not count 500 SILV for unit 1162"))).toBe(true);
    for (const sentence of NOTHING) {
      expect(popup.notes).not.toContain(sentence);
    }
  });

  it("an items cell explaining goods the game will not transport never also says nothing changes", () => {
    const sender = unit({
      own: true,
      items: [{ name: "horse", tag: "HORS", amount: 2 }],
      transportSent: [{ amount: 0, tag: "HORS", to: "", toUnshown: false, refused: true, orderIndex: 0 }]
    });
    const popup = columnPopup(popupForCell("items", sender, facts()));
    expect(popup.notes).toContain("The game will not transport HORS, so they stay with this unit.");
    for (const sentence of NOTHING) {
      expect(popup.notes).not.toContain(sentence);
    }
  });

  it("a month nothing was compared against states no answer and says nothing", () => {
    const cases: readonly [(typeof UNIT_COLUMNS)[number], Case][] = [
      ["longOrder", { unit: unit({ own: true }), facts: facts({ longOrder: "WORK" }) }],
      ["longOrder", { unit: unit({ own: false }), facts: facts() }],
      ["silver", { unit: unit({ own: false }), facts: facts() }]
    ];
    for (const [column, c] of cases) {
      const popup = columnPopup(popupForCell(column, c.unit, c.facts));
      expect(popup.month).toBeNull();
      for (const sentence of NOTHING) {
        expect(popup.notes).not.toContain(sentence);
      }
    }
  });
});

// `ah-rjz2`: an order the game refuses for want of silver takes nothing, so the core leaves its
// cost out of every figure and lists it in `refused`; the popup strikes it through and says why.
describe("a refused order in the silver popup", () => {
  const drone = (overrides: Partial<UnitSilver> = {}): UnitSilver =>
    aUnitSilver({
      held: 24,
      income: 0,
      lateIncome: 0,
      expense: 0,
      wantedForOrders: 0,
      atMonthEnd: 24,
      shortForOrders: 0,
      upkeep: 10,
      refused: [{ cause: "studied", line: 3, cost: 50, available: 24, afterSpending: false }],
      ...overrides
    });
  const silverPopup = (silver: UnitSilver, silverWarned = true) =>
    columnPopup(
      popupForCell(
        "silver",
        unit({ own: true }),
        facts({ silver, silverWarned, countUpkeep: true })
      )
    );
  const WARNED =
    "⚠ in the cell: a check warns about this unit's money. Select the unit to read it in the Problems panel.";

  it("ends at what the game leaves, with the fee struck through and the reason under it", () => {
    const popup = silverPopup(drone());
    expect(popup.lines).toEqual([
      { label: "silver", value: "14", change: { direction: "down", from: "24" } },
      { label: "studied", value: "-50", struck: true },
      { label: "upkeep", value: "-10", tone: "down" }
    ]);
    expect(popup.notes).toContain(
      "studied: not paid — the STUDY is refused, as it costs 50 and this unit can draw on only 24. It does not work this month either."
    );
    expect(popup.warning).toBe(WARNED);
    expect(popup.alert).toBeNull();
  });

  it("strikes the study after a purchase the month paid for", () => {
    const popup = silverPopup(
      drone({
        held: 8,
        expense: 5,
        wantedForOrders: 5,
        atMonthEnd: 3,
        upkeep: 0,
        changes: [{ amount: -5, cause: "bought", line: 2, other: null }],
        refused: [{ cause: "studied", line: 3, cost: 10, available: 3, afterSpending: true }]
      })
    );
    expect(popup.lines.map((line) => [line.label, line.value, line.struck ?? false])).toEqual([
      ["silver", "3", false],
      ["bought", "-5", false],
      ["studied", "-10", true]
    ]);
    expect(popup.notes).toContain(
      "studied: not paid — the STUDY is refused, as it costs 10 and only 3 is left to pay it then. It does not work this month either."
    );
  });

  it("strikes a cast's silver through as 'paid to cast'", () => {
    const popup = silverPopup(
      drone({
        held: 50,
        atMonthEnd: 50,
        upkeep: 0,
        refused: [{ cause: "cast-spent", line: 2, cost: 200, available: 50, afterSpending: false }]
      })
    );
    expect(popup.lines).toContainEqual({ label: "paid to cast", value: "-200", struck: true });
    expect(popup.notes).toContain(
      "paid to cast: not paid — the CAST is refused, as it costs 200 and this unit can draw on only 50."
    );
  });

  it("names nothing struck for a month that cannot be added up", () => {
    const popup = silverPopup(drone({ doubt: "unpriced-skill", atMonthEnd: null, income: null }));
    expect(popup.lines.some((line) => line.struck)).toBe(false);
  });

  it("strikes nothing for a study that goes ahead", () => {
    const popup = silverPopup(
      drone({
        expense: 50,
        atMonthEnd: -26,
        refused: [],
        changes: [{ amount: -50, cause: "studied", line: 3, other: null }]
      }),
      false
    );
    expect(popup.lines.some((line) => line.struck)).toBe(false);
  });
});
