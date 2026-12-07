/**
 * The turn the assistant tools' tests read - two regions, a remembered map and stored earlier turns -
 * and the helpers that call a tool and read its JSON (ah-i9yiz).
 */

import { aKnownMap, aKnownMapHex, aParsedReport, aReportHeaderInfo, aReportRegion, aReportUnit, type OrderDiagnostic } from "@atlantis/core-client";
import { answerToolCall, type AssistantHost } from "../assistantTools";
import type { EarlierTurnSource } from "../earlierTurns";
import type { AssistantTurn } from "./toolKit";

export const DOCUMENT = [
  "#atlantis 3",
  "",
  ";*** plain (1,1) in Coast ***",
  "",
  "unit 100",
  "work",
  "",
  "unit 101",
  "",
  "#end",
  ""
].join("\n");

/** A plains hex last seen on turn 9, with a shaft and a foreign unit standing there then. */
export const REMEMBERED = aReportRegion({
  regionId: "1:19,5",
  coordinate: { x: 19, y: 5, z: 1 },
  terrain: "plain",
  province: "Borg",
  settlement: { name: "Ibiz", size: "village" },
  exits: [
    {
      direction: "North",
      terrain: "forest",
      coordinate: { x: 19, y: 3, z: 1 },
      province: "Borg",
      settlement: null
    }
  ],
  structures: [
    {
      structureId: "4",
      name: "Shaft",
      kind: "Shaft",
      baseKind: "Shaft",
      qualifiers: [],
      vessels: [],
      description: null,
      needs: null
    }
  ],
  units: []
});

/** The map the HUD draws for `aTurn`: the report's two regions, one remembered, one only named. */
export function aMap() {
  return aKnownMap({
    currentTurn: 12,
    hexes: [
      aKnownMapHex({ coordinate: { x: 1, y: 1, z: 1 }, terrain: "plain", province: "Coast", lastSeenTurn: 12 }),
      aKnownMapHex({ coordinate: { x: 2, y: 1, z: 1 }, terrain: "forest", province: "Woods", lastSeenTurn: 12 }),
      aKnownMapHex({ coordinate: { x: 19, y: 3, z: 1 }, terrain: "forest", province: "Borg", knowledge: "named", lastSeenTurn: 9 }),
      aKnownMapHex({
        coordinate: { x: 19, y: 5, z: 1 },
        terrain: "plain",
        province: "Borg",
        knowledge: "stale",
        lastSeenTurn: 9,
        region: REMEMBERED,
        settlement: { name: "Ibiz", size: "village" },
        rememberedUnits: [
          {
            unit: aReportUnit({ unitId: "777", name: "Guards", own: false, factionId: "5", factionName: "Borgs", men: 20 }),
            lastSeenTurn: 9
          }
        ]
      })
    ]
  });
}

/** What `get_turn_overview` names the turn `aTurn` builds: game, faction and turn number. */
export const KEY = "game-1/3/12";

export function aTurn(overrides: Partial<AssistantTurn> = {}): AssistantTurn {
  const home = aReportRegion({
    regionId: "1,1,1",
    coordinate: { x: 1, y: 1, z: 1 },
    terrain: "plain",
    province: "Coast",
    units: [
      aReportUnit({
        unitId: "100",
        name: "Farmers",
        regionId: "1,1,1",
        own: true,
        factionId: "3",
        men: 10,
        items: [{ amount: 10, name: "humans", tag: "HUMN" }],
        skills: [{ name: "farming", tag: "FARM", level: 1, points: 30 }]
      }),
      aReportUnit({ unitId: "101", name: "Scout", regionId: "1,1,1", own: true, factionId: "3", men: 1 }),
      aReportUnit({ unitId: "900", name: "Stranger", regionId: "1,1,1", own: false, factionId: "9" })
    ]
  });
  const away = aReportRegion({
    regionId: "2,1,1",
    coordinate: { x: 2, y: 1, z: 1 },
    terrain: "forest",
    province: "Woods",
    units: []
  });
  return {
    gameId: "game-1",
    gameName: "Test game",
    rulesetId: null,
    rulesetText: JSON.stringify({
      items: { HUMN: { name: "human", kind: "man" } },
      skills: { FARM: { name: "farming", cost: 10 } },
      buildings: {}
    }),
    parsed: aParsedReport({
      header: aReportHeaderInfo({
        factionId: "3",
        factionName: "Testers",
        turnNumber: 12,
        month: "March",
        year: 2,
        events: ["Farmers (100) earns 50 silver."]
      }),
      regions: [home, away]
    }),
    rawReport: "Testers (3) Report\nline two about silver\nline three\n",
    ordersDocument: DOCUMENT,
    knownMap: aMap(),
    ...overrides
  };
}

export function aDiagnostic(overrides: Partial<OrderDiagnostic> = {}): OrderDiagnostic {
  return {
    code: "unknown-order",
    message: "Unknown order FLY.",
    lineStart: 9,
    lineEnd: 9,
    severity: "error",
    unitId: "101",
    regionId: "1,1,1",
    ...overrides
  } as OrderDiagnostic;
}

/** Turn 11, stored: the home region then had fewer people, and Farmers fewer men. */
export const EARLIER_ORDERS = ["#atlantis 3", "", ";*** plain (1,1) in Coast ***", "", "unit 100", "tax", "", "#end", ""].join("\n");

/** Turn 9, stored but never edited in the HUD: only its report's orders template is there. */
export const TEMPLATE_ORDERS = ["#atlantis 3", "", ";*** plain (1,1) in Coast ***", "", "unit 100", "work", "", "#end", ""].join("\n");

export function anEarlierTurnSource(): EarlierTurnSource {
  const parsed = aParsedReport({
    header: aReportHeaderInfo({ factionId: "3", turnNumber: 11, events: ["Farmers (100) collects 40 silver."] }),
    regions: [
      aReportRegion({
        regionId: "1,1,1",
        coordinate: { x: 1, y: 1, z: 1 },
        terrain: "plain",
        province: "Coast",
        population: 900,
        units: [aReportUnit({ unitId: "100", name: "Farmers", regionId: "1,1,1", own: true, factionId: "3", men: 8 })]
      })
    ]
  });
  const home = parsed.regions[0]!;
  const scouts = aReportUnit({ unitId: "102", name: "Scouts", regionId: "1,1,1", own: true, factionId: "3", men: 1 });
  const templated = aParsedReport({
    header: aReportHeaderInfo({ factionId: "3", turnNumber: 9 }),
    regions: [
      {
        ...home,
        units: [...home.units, scouts, aReportUnit({ unitId: "900", name: "Stranger", regionId: "1,1,1", own: false, factionId: "9" })]
      }
    ],
    ordersTemplate: { text: TEMPLATE_ORDERS, factionId: "3", units: [] }
  });
  return {
    list: async () => [
      { turnNumber: 8, season: null, importedAt: "2026-01-08" },
      { turnNumber: 9, season: null, importedAt: "2026-01-09" },
      { turnNumber: 10, season: null, importedAt: "2026-01-10" },
      { turnNumber: 11, season: null, importedAt: "2026-01-11" },
      { turnNumber: 12, season: null, importedAt: "2026-01-12" }
    ],
    load: async (turnNumber) =>
      turnNumber === 11
        ? { turnNumber, parsed, ordersDocument: EARLIER_ORDERS }
        : turnNumber === 10
          ? {
              turnNumber,
              parsed: aParsedReport({
                header: aReportHeaderInfo({ factionId: "3", turnNumber: 10 }),
                regions: [{ ...home, units: [scouts] }],
                ordersTemplate: null
              }),
              ordersDocument: null
            }
          : turnNumber === 9
            ? { turnNumber, parsed: templated, ordersDocument: null }
            : turnNumber === 8
              ? {
                  turnNumber,
                  parsed: aParsedReport({
                    header: aReportHeaderInfo({ turnNumber: 8 }),
                    ordersTemplate: { text: "  \n", factionId: "3", units: [] }
                  }),
                  ordersDocument: null
                }
              : null
  };
}

export async function call(host: AssistantHost, name: string, args: Record<string, unknown> = {}, signal?: AbortSignal) {
  return answerToolCall(host, name, args, signal);
}

export function json(text: string): any {
  return JSON.parse(text);
}
