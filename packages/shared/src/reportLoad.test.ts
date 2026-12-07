import { readAtlaClientMap } from "@atlantis/fixtures";
import type {
  CoreClient,
  KnownMap,
  MergedReportRecord,
  OpenedGame,
  ParsedReport,
  RememberedRegion,
  ReportHeaderInfo,
  ReportRegion
} from "@atlantis/core-client";
import { aKnownMap, aParsedReport, aReportHeaderInfo, aReportRegion, aReportUnit } from "@atlantis/core-client";
import { describe, expect, it, vi } from "vitest";
import {
  REPORT_HAS_NOTHING_IN_IT,
  REPORT_NAMES_NO_FACTION,
  REPORT_NAMES_NO_TURN
} from "./reportLoadDecision";
import {
  MAP_EXPORT_HAS_NO_HEXES,
  MAP_EXPORT_MARKER,
  MAP_EXPORT_NAMES_NO_FACTION,
  MAP_EXPORT_NAMES_NO_TURN,
  ATLACLIENT_MAP_HAS_NO_HEXES,
  MAP_EXPORT_NEEDS_A_MAP,
  classifyReportImport
} from "./mapExportImport";
import {
  MAGE_SHEET_IS_YOUR_OWN,
  MAGE_SHEET_MARKER,
  MAGE_SHEET_NEEDS_A_GAME,
  mageSheetIsOlder
} from "./mageSheetImport";
import {
  factionLabelOf,
  firstUnitIn,
  historyOnlyRoute,
  loadTurn,
  openingSelection,
  reportParser,
  routeReport,
  storeOlderTurn,
  storeOlderTurnAndRefresh
} from "./reportLoad";

function region(regionId: string, x: number, y: number, own: boolean, unitId = `${regionId}-u`): ReportRegion {
  return aReportRegion({
    ...regionNoUnits(regionId, x, y),
    units: [
      aReportUnit({
        unitId,
        name: "Scout",
        regionId,
        factionId: own ? "95" : null,
        factionName: own ? "Borg TNG" : null,
        own
      })
    ]
  });
}

function regionNoUnits(regionId: string, x: number, y: number): ReportRegion {
  return aReportRegion({ regionId, coordinate: { x, y, z: 1 }, terrain: "plain", province: "Nowhere" });
}

// One region by default: a report with nothing in it is refused outright (ah-sgn.1), so an empty
// one is a deliberate fixture rather than the baseline.
function report(
  overrides: Partial<ReportHeaderInfo> = {},
  regions: ReportRegion[] = [aReportRegion()]
): ParsedReport {
  return aParsedReport({ header: aReportHeaderInfo({ month: "January", ...overrides }), regions });
}

const KNOWN_MAP: KnownMap = aKnownMap();

function client(overrides: Partial<CoreClient> = {}): CoreClient {
  return {
    commitReportImport: vi.fn().mockResolvedValue({}),
    loadRegionSightings: vi.fn().mockResolvedValue([]),
    loadMergedReports: vi.fn().mockResolvedValue([]),
    loadOrderDraft: vi.fn().mockResolvedValue(null),
    editGameManifest: vi.fn().mockImplementation(async () => REWRITTEN_MANIFEST),
    parseReportClassified: vi.fn().mockResolvedValue(report()),
    parseReportFull: vi.fn().mockResolvedValue(report()),
    knownMap: vi.fn().mockResolvedValue(KNOWN_MAP),
    ...overrides
  } as unknown as CoreClient;
}

const OPEN_GAME = {
  gameFilePath: "p.json",
  databasePath: "p.sqlite",
  schemaVersion: 5,
  manifest: {
    manifestVersion: 1,
    metadata: { gameId: "aug-2026", gameName: "Borg TNG", rulesetId: "neworigins" },
    reportSources: [],
    createdAt: "2026-08-01T09:00:00Z",
    lastOpenedAt: "2026-08-09T18:00:00Z"
  }
} as OpenedGame;

const REWRITTEN_MANIFEST = {
  ...OPEN_GAME.manifest,
  metadata: { ...OPEN_GAME.manifest.metadata, activeFactionId: "95" }
};

const NOW = "2026-08-15T18:30:00Z";
const RULESET = '{"items":{}}';

describe("loadTurn", () => {
  it("commits the turn and reads the saved draft, when there is a game", async () => {
    const remembered: RememberedRegion[] = [{ region: region("1:1,1", 1, 1, false), lastSeenTurn: 71 }];
    const core = client({
      loadRegionSightings: vi.fn().mockResolvedValue(remembered),
      loadOrderDraft: vi
        .fn()
        .mockResolvedValue({ key: {}, orderText: "@work", updatedAt: NOW })
    });

    const loaded = await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW);

    expect(core.commitReportImport).toHaveBeenCalledWith(
      "p.sqlite",
      "aug-2026",
      "95",
      "raw text",
      RULESET,
      true,
      NOW
    );
    expect(loaded.remembered).toEqual(remembered);
    expect(loaded.orders).toBe("@work");
    expect(loaded.knownMap).toBe(KNOWN_MAP);
  });

  it("counts regions and units, and carries no warning when nothing went wrong", async () => {
    const core = client();
    const withRegions = report({}, [region("1:1,1", 1, 1, true), region("1:2,2", 2, 2, false)]);

    const loaded = await loadTurn(core, OPEN_GAME, withRegions, "raw text", RULESET, NOW);

    expect(loaded.status).toEqual({ text: "2 regions · 2 units", tone: "routine" });
  });

  it("prefers the remember warning over the draft warning as the status message", async () => {
    const core = client({
      commitReportImport: vi.fn().mockRejectedValue(new Error("disk is full")),
      loadOrderDraft: vi.fn().mockRejectedValue(new Error("draft is locked"))
    });

    const loaded = await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW);

    expect(loaded.status.text).toContain("disk is full");
    expect(loaded.status.tone).toBe("warning");
  });

  it("falls back to the draft warning when only the draft failed", async () => {
    const core = client({
      loadOrderDraft: vi.fn().mockRejectedValue(new Error("draft is locked"))
    });

    const loaded = await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW);

    expect(loaded.status.text).toContain("draft is locked");
  });

  it("uses the report's own template when there is no saved draft", async () => {
    const core = client();
    const withTemplate = report();
    (withTemplate as { ordersTemplate: unknown }).ordersTemplate = {
      text: "#atlantis 95 pass",
      factionId: "95",
      units: []
    };

    const loaded = await loadTurn(core, OPEN_GAME, withTemplate, "raw text", RULESET, NOW);

    expect(loaded.orders).toBe("#atlantis 95 pass");
    expect(loaded.ordersSavedAt).toBeNull();
  });

  it("a report with no orders template still opens on a document that can be ordered", async () => {
    const core = client();
    const noTemplate = report({ factionId: "62" });
    (noTemplate as { ordersTemplate: unknown }).ordersTemplate = null;

    const loaded = await loadTurn(core, OPEN_GAME, noTemplate, "raw text", RULESET, NOW);

    expect(loaded.orders).toContain("#atlantis 62");
    expect(loaded.orders).toContain("#end");
  });

  it("does not remember again when the caller already committed the turn", async () => {
    const core = client();

    await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW, {
      remembered: [],
      knownMap: null,
      merged: [],
      warning: null
    });

    expect(core.commitReportImport).not.toHaveBeenCalled();
    expect(core.loadRegionSightings).not.toHaveBeenCalled();
  });

  it("remembers nothing and uses the template when there is no open game", async () => {
    const core = client();

    const loaded = await loadTurn(core, null, report(), "raw text", RULESET, NOW);

    expect(loaded.remembered).toEqual([]);
    expect(loaded.merged).toEqual([]);
    // No game to hold a draft, and a report with no template of its own: the document is seeded so
    // the turn is still orderable (ah-0gs8), rather than left empty as it was before.
    expect(loaded.orders).toContain("#atlantis 95");
    expect(loaded.status.tone).toBe("routine");
    expect(core.commitReportImport).not.toHaveBeenCalled();
  });

  it("resolves rather than rejects when only the remember failed - the report is still usable", async () => {
    const core = client({
      commitReportImport: vi.fn().mockRejectedValue(new Error("disk is full"))
    });

    await expect(loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW)).resolves.toBeDefined();
  });

  it("remembers the faction whose report became the working turn", async () => {
    const core = client();

    const loaded = await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW);

    expect(core.editGameManifest).toHaveBeenCalledTimes(1);
    expect(core.editGameManifest).toHaveBeenCalledWith("aug-2026", {
      kind: "activeFaction",
      value: "95"
    });
    expect(loaded.manifest).toBe(REWRITTEN_MANIFEST);
    expect(loaded.status.tone).toBe("routine");
  });

  it("does not rewrite the remembered faction when it is already this one", async () => {
    const core = client();
    const settled = {
      ...OPEN_GAME,
      manifest: REWRITTEN_MANIFEST
    } as OpenedGame;

    const loaded = await loadTurn(core, settled, report(), "raw text", RULESET, NOW);

    expect(core.editGameManifest).not.toHaveBeenCalled();
    expect(loaded.manifest).toBeNull();
  });

  it("remembers the faction on the batch path too, where the turn was already committed", async () => {
    const core = client();

    const loaded = await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW, {
      remembered: [],
      knownMap: null,
      merged: [],
      warning: null
    });

    expect(core.editGameManifest).toHaveBeenCalledWith("aug-2026", {
      kind: "activeFaction",
      value: "95"
    });
    expect(loaded.manifest).toBe(REWRITTEN_MANIFEST);
  });

  it("turns a manifest that will not write into a warning, not a failed load", async () => {
    const core = client({
      editGameManifest: vi.fn().mockRejectedValue(new Error("the manifest is read-only"))
    });

    const loaded = await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW);

    expect(loaded.parsed).toBeDefined();
    expect(loaded.manifest).toBeNull();
    expect(loaded.status.text).toContain("the manifest is read-only");
    expect(loaded.status.tone).toBe("warning");
  });

  it("lets the draft warning win over the remembering one", async () => {
    const core = client({
      loadOrderDraft: vi.fn().mockRejectedValue(new Error("draft is locked")),
      editGameManifest: vi.fn().mockRejectedValue(new Error("the manifest is read-only"))
    });

    const loaded = await loadTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW);

    expect(loaded.status.text).toContain("draft is locked");
  });

  it("remembers nothing when there is no open game", async () => {
    const core = client();

    const loaded = await loadTurn(core, null, report(), "raw text", RULESET, NOW);

    expect(core.editGameManifest).not.toHaveBeenCalled();
    expect(loaded.manifest).toBeNull();
  });
});

describe("openingSelection", () => {
  it("picks the hex the player has units in, and its first unit", () => {
    const withRegions = report({}, [
      region("1:1,1", 1, 1, false),
      region("1:2,2", 2, 2, true, "own-unit")
    ]);

    expect(openingSelection(withRegions)).toEqual({ regionId: "1:2,2", unitId: "own-unit" });
  });

  it("falls back to the initial visited region with no unit when it has none", () => {
    const withRegions = report({}, [regionNoUnits("1:1,1", 1, 1)]);

    expect(openingSelection(withRegions)).toEqual({ regionId: "1:1,1", unitId: null });
  });

  it("is null when the report visits nowhere at all", () => {
    expect(openingSelection(report({}, []))).toBeNull();
  });
});

describe("firstUnitIn", () => {
  it("picks the first unit of a visited hex with units", () => {
    const withRegions = report({}, [region("1:2,2", 2, 2, true, "own-unit")]);

    expect(firstUnitIn(withRegions, "1:2,2")).toBe("own-unit");
  });

  it("is null for a visited hex with nobody in it", () => {
    const withRegions = report({}, [regionNoUnits("1:1,1", 1, 1)]);

    expect(firstUnitIn(withRegions, "1:1,1")).toBeNull();
  });

  it("is null for a hex the report does not visit", () => {
    const withRegions = report({}, [region("1:2,2", 2, 2, true)]);

    expect(firstUnitIn(withRegions, "1:9,9")).toBeNull();
  });
});

describe("storeOlderTurn", () => {
  it("says a turn was stored for history when the commit had no warning", async () => {
    const core = client();

    const status = await storeOlderTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW, 71);

    expect(status).toEqual({
      text: "turn 71 stored for history; still showing turn 71.",
      tone: "notice"
    });
  });

  it("carries the commit's own warning when it has one", async () => {
    const core = client({
      commitReportImport: vi.fn().mockRejectedValue(new Error("disk is full"))
    });

    const status = await storeOlderTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW, 71);

    expect(status.text).toContain("disk is full");
    expect(status.tone).toBe("warning");
  });

  it("does not change which faction the game reopens as", async () => {
    const core = client();

    await storeOlderTurn(core, OPEN_GAME, report(), "raw text", RULESET, NOW, 71);

    expect(core.editGameManifest).not.toHaveBeenCalled();
  });
});

describe("storeOlderTurnAndRefresh", () => {
  // Only identity matters to these tests: the function hands back what it read, untouched.
  const SIGHTING = { regionId: "r-history" } as unknown as RememberedRegion;
  const MERGED = { mergedFactionId: "12" } as unknown as MergedReportRecord;
  const SHOWING = { factionId: "95", rawReport: "turn 72 on screen" };

  function older(): ParsedReport {
    return report({ factionId: "33", turnNumber: 70 });
  }

  it("re-reads the remembered map after storing the older turn", async () => {
    const core = client({ loadRegionSightings: vi.fn().mockResolvedValue([SIGHTING]) });

    const outcome = await storeOlderTurnAndRefresh(core, OPEN_GAME, older(), "raw text", RULESET, NOW, 72, SHOWING);

    expect(outcome.remembered).toEqual([SIGHTING]);
    expect(outcome.knownMap).toBe(KNOWN_MAP);
    const committed = vi.mocked(core.commitReportImport).mock.invocationCallOrder[0];
    const reread = vi.mocked(core.loadRegionSightings).mock.invocationCallOrder[0];
    expect(committed).toBeLessThan(reread);
  });

  it("reads the memory of the faction on screen, at the current turn, against the report on screen", async () => {
    const core = client();

    await storeOlderTurnAndRefresh(core, OPEN_GAME, older(), "raw text", RULESET, NOW, 72, SHOWING);

    expect(core.loadRegionSightings).toHaveBeenCalledWith("p.sqlite", "aug-2026", "95");
    expect(core.loadMergedReports).toHaveBeenCalledWith("p.sqlite", "aug-2026", "95", 72);
    expect(core.knownMap).toHaveBeenCalledWith("turn 72 on screen", RULESET, []);
  });

  it("falls back to the older report's faction when no faction is on screen", async () => {
    const core = client();

    await storeOlderTurnAndRefresh(core, OPEN_GAME, older(), "raw text", RULESET, NOW, 72, {
      factionId: null,
      rawReport: ""
    });

    expect(core.loadRegionSightings).toHaveBeenCalledWith("p.sqlite", "aug-2026", "33");
  });

  it("returns the merged reports read back", async () => {
    const core = client({ loadMergedReports: vi.fn().mockResolvedValue([MERGED]) });

    const outcome = await storeOlderTurnAndRefresh(core, OPEN_GAME, older(), "raw text", RULESET, NOW, 72, SHOWING);

    expect(outcome.merged).toEqual([MERGED]);
  });

  it("says the turn was stored for history when memory reads cleanly", async () => {
    const outcome = await storeOlderTurnAndRefresh(client(), OPEN_GAME, older(), "raw text", RULESET, NOW, 72, SHOWING);

    expect(outcome.status).toEqual({
      text: "turn 70 stored for history; still showing turn 72.",
      tone: "notice"
    });
  });

  it("keeps the commit's warning when memory reads cleanly", async () => {
    const core = client({ commitReportImport: vi.fn().mockRejectedValue(new Error("disk is full")) });

    const outcome = await storeOlderTurnAndRefresh(core, OPEN_GAME, older(), "raw text", RULESET, NOW, 72, SHOWING);

    expect(outcome.status.tone).toBe("warning");
    expect(outcome.status.text).toContain("disk is full");
  });

  it("puts a memory warning in place of the stored notice", async () => {
    const core = client({ loadRegionSightings: vi.fn().mockRejectedValue(new Error("locked")) });

    const outcome = await storeOlderTurnAndRefresh(core, OPEN_GAME, older(), "raw text", RULESET, NOW, 72, SHOWING);

    expect(outcome.status.tone).toBe("warning");
    expect(outcome.status.text).toContain("locked");
    expect(outcome.remembered).toEqual([]);
  });
});

/** A map export's text: the marker is the whole test, so nothing else about it need be real. */
function mapExportText(): string {
  return `${MAP_EXPORT_MARKER}\n; level 1, hexes (4,50) to (8,54), 1 region\n\nforest (4,50) in Elsewhere.\n`;
}

describe("routeReport, given a map exported by AtlaClient", () => {
  const atlaClientText = readAtlaClientMap("t16");

  it("is never loaded as a turn", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: 71 });

    const route = routeReport(
      viewer,
      classifyReportImport(incoming, atlaClientText),
      "atlaclient-map.16",
      new Set(),
      NO_SHEETS
    );

    expect(route.kind).toBe("mapExport");
  });

  it("names AtlaClient and the file's turn, and carries how old its hexes are", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: 71 }, [
      aReportRegion({ regionId: "1:4,50", coordinate: { x: 4, y: 50, z: 1 } }),
      aReportRegion({ regionId: "1:5,51", coordinate: { x: 5, y: 51, z: 1 } })
    ]);

    const route = routeReport(
      viewer,
      classifyReportImport(incoming, atlaClientText),
      "atlaclient-map.16",
      new Set(["1:4,50"]),
      NO_SHEETS
    );

    if (route.kind !== "mapExport") {
      throw new Error(`expected a map export route, got ${route.kind}`);
    }
    expect(route.pending).toMatchObject({
      fileName: "atlaclient-map.16",
      ownFaction: false,
      incomingFactionLabel: "AtlaClient",
      incomingTurn: 16,
      totalHexes: 2,
      newHexes: 1,
      level: 1
    });
    expect(route.pending.atlaClient).toEqual({
      fileTurn: 16,
      currentHexes: 49,
      olderHexes: 29,
      oldestTurn: 5,
      undatedHexes: 5
    });
  });

  it("names no level when the hexes are not all on one", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: 71 }, [
      aReportRegion({ regionId: "1:4,50", coordinate: { x: 4, y: 50, z: 1 } }),
      aReportRegion({ regionId: "2:5,51", coordinate: { x: 5, y: 51, z: 2 } })
    ]);

    const route = routeReport(
      viewer,
      classifyReportImport(incoming, atlaClientText),
      "atlaclient-map.16",
      new Set(),
      NO_SHEETS
    );

    if (route.kind !== "mapExport") {
      throw new Error(`expected a map export route, got ${route.kind}`);
    }
    expect(route.pending.level).toBeNull();
  });

  it("refuses one when there is no map to add it to", () => {
    const route = routeReport(
      null,
      classifyReportImport(report({ turnNumber: 71 }), atlaClientText),
      "atlaclient-map.16",
      new Set(),
      NO_SHEETS
    );

    expect(route).toEqual({ kind: "reject", reason: MAP_EXPORT_NEEDS_A_MAP });
  });

  it("refuses one with no hexes in it", () => {
    const route = routeReport(
      report({ turnNumber: 71 }),
      classifyReportImport(report({ turnNumber: 71 }, []), atlaClientText),
      "atlaclient-map.16",
      new Set(),
      NO_SHEETS
    );

    expect(route).toEqual({ kind: "reject", reason: ATLACLIENT_MAP_HAS_NO_HEXES });
  });
});

describe("routeReport, given a map exported by Atlantis Little Helper", () => {
  // What ALH's Export Hexes writes by default: the game's region blocks under no header at all.
  const headerless = (regions: ReportRegion[] = [aReportRegion()]) =>
    report({ factionId: null, factionName: null, turnNumber: null, month: null }, regions);
  const text = "swamp (10,50) in Cebo.\n";

  it("is added to the map rather than refused for naming no faction (gh-2064)", () => {
    const route = routeReport(
      report({ turnNumber: 71 }),
      classifyReportImport(
        headerless([
          aReportRegion({ regionId: "1:10,50", coordinate: { x: 10, y: 50, z: 1 } }),
          aReportRegion({ regionId: "1:26,52", coordinate: { x: 26, y: 52, z: 1 } })
        ]),
        text
      ),
      "map.0612",
      new Set(["1:10,50"]),
      NO_SHEETS
    );

    if (route.kind !== "mapExport") {
      throw new Error(`expected a map export route, got ${JSON.stringify(route)}`);
    }
    expect(route.pending).toMatchObject({
      fileName: "map.0612",
      ownFaction: false,
      incomingFactionLabel: "Atlantis Little Helper",
      incomingTurn: 0,
      totalHexes: 2,
      newHexes: 1,
      level: 1,
      atlaClient: null,
      alh: true
    });
  });

  it("refuses one when there is no map to add it to", () => {
    expect(routeReport(null, classifyReportImport(headerless(), text), "map.0612", new Set(), NO_SHEETS)).toEqual({
      kind: "reject",
      reason: MAP_EXPORT_NEEDS_A_MAP
    });
  });
});

describe("routeReport, given a map export", () => {
  /**
   * The defect this bead exists to stop: a map export of the viewer's own faction and turn would
   * otherwise take the `load` path and replace the turn on screen with a file that has no orders
   * template, no faction status and no events.
   */
  it("is never loaded as a turn", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: 71 });

    const route = routeReport(viewer, classifyReportImport(incoming, mapExportText()), "map.txt", new Set(), NO_SHEETS);

    expect(route.kind).toBe("mapExport");
  });

  it("says what the file is worth adding", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: 40 }, [
      aReportRegion({ regionId: "1:4,50", coordinate: { x: 4, y: 50, z: 1 } }),
      aReportRegion({ regionId: "1:5,51", coordinate: { x: 5, y: 51, z: 1 } })
    ]);

    const route = routeReport(
      viewer,
      classifyReportImport(incoming, mapExportText()),
      "map.txt",
      new Set(["1:4,50"]),
      NO_SHEETS
    );

    if (route.kind !== "mapExport") {
      throw new Error(`expected a map export route, got ${route.kind}`);
    }
    expect(route.pending).toMatchObject({
      fileName: "map.txt",
      ownFaction: true,
      incomingTurn: 40,
      totalHexes: 2,
      newHexes: 1,
      level: 1,
      viewer: { turnNumber: 71 }
    });
  });

  it("knows an ally's map export from your own", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ factionId: "42", factionName: "The Disinherited Knights", turnNumber: 40 });

    const route = routeReport(viewer, classifyReportImport(incoming, mapExportText()), "map.txt", new Set(), NO_SHEETS);

    if (route.kind !== "mapExport") {
      throw new Error(`expected a map export route, got ${route.kind}`);
    }
    expect(route.pending.ownFaction).toBe(false);
    expect(route.pending.incomingFactionLabel).toBe("The Disinherited Knights (42)");
  });

  it("refuses one when there is no map to add it to", () => {
    expect(
      routeReport(null, classifyReportImport(report(), mapExportText()), "map.txt", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: MAP_EXPORT_NEEDS_A_MAP
    });
  });

  /** A viewer that names a faction but has not yet reached any turn is just as incomplete a map. */
  it("refuses one when the viewer has no turn", () => {
    const viewer = report({ factionId: "95", turnNumber: null, month: null, year: null });

    expect(
      routeReport(viewer, classifyReportImport(report(), mapExportText()), "map.txt", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: MAP_EXPORT_NEEDS_A_MAP
    });
  });

  it("refuses one that names no faction", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ factionId: null, factionName: null });

    expect(
      routeReport(viewer, classifyReportImport(incoming, mapExportText()), "map.txt", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: MAP_EXPORT_NAMES_NO_FACTION
    });
  });

  /**
   * A map-export-specific message rather than the generic one: `the report does not name its turn`
   * would send the player looking for the wrong thing.
   */
  it("refuses one that names no turn", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: null, month: null, year: null });

    expect(
      routeReport(viewer, classifyReportImport(incoming, mapExportText()), "map.txt", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: MAP_EXPORT_NAMES_NO_TURN
    });
  });

  it("refuses one with no hexes in it", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: 40 }, []);

    expect(
      routeReport(viewer, classifyReportImport(incoming, mapExportText()), "map.txt", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: MAP_EXPORT_HAS_NO_HEXES
    });
  });
});

describe("routeReport", () => {
  it("loads when nothing is on screen", () => {
    expect(routeReport(null, classifyReportImport(report(), "text"), "turn.rep", new Set(), NO_SHEETS)).toEqual({
      kind: "load"
    });
  });

  it("rejects a report with no faction and says why", () => {
    const viewer = report({ turnNumber: 71 });
    // No hexes either: junk. Hexes under no header are an Atlantis Little Helper map (gh-2064).
    const incoming = report({ factionId: null, factionName: null, turnNumber: null }, []);

    expect(
      routeReport(viewer, classifyReportImport(incoming, "junk"), "junk.rep", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: REPORT_NAMES_NO_FACTION
    });
    expect(
      routeReport(null, classifyReportImport(incoming, "junk"), "junk.rep", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: REPORT_NAMES_NO_FACTION
    });
  });

  it("refuses an unnumbered report rather than loading it", () => {
    const incoming = report({ turnNumber: null });

    expect(
      routeReport(null, classifyReportImport(incoming, "text"), "turn.rep", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: REPORT_NAMES_NO_TURN
    });
    expect(
      routeReport(report({ turnNumber: 71 }), classifyReportImport(incoming, "text"), "turn.rep", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: REPORT_NAMES_NO_TURN
    });
  });

  it("refuses an empty report rather than replacing what is on screen", () => {
    const incoming = report({ turnNumber: 72 }, []);

    expect(
      routeReport(report({ turnNumber: 71 }), classifyReportImport(incoming, "text"), "turn.rep", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "reject",
      reason: REPORT_HAS_NOTHING_IN_IT
    });
  });

  it("loads a newer turn of the same faction", () => {
    const viewer = report({ turnNumber: 70 });
    const incoming = report({ turnNumber: 71 });

    expect(
      routeReport(viewer, classifyReportImport(incoming, "text"), "turn.rep", new Set(), NO_SHEETS)
    ).toEqual({ kind: "load" });
  });

  it("stores an older report for history without asking", () => {
    const viewer = report({ turnNumber: 71 });
    const incoming = report({ turnNumber: 70 });

    expect(
      routeReport(viewer, classifyReportImport(incoming, "text"), "turn.rep", new Set(), NO_SHEETS)
    ).toEqual({
      kind: "storeOnly",
      currentTurn: 71
    });
  });

  it("asks with merge on offer for another faction's report of the same turn", () => {
    const viewer = report({ factionId: "95", factionName: "Borg TNG", turnNumber: 71 });
    const incoming = report({ factionId: "73", factionName: null, turnNumber: 71 });

    const route = routeReport(viewer, classifyReportImport(incoming, "text"), "ally.rep", new Set(), NO_SHEETS);

    expect(route).toEqual({
      kind: "ask",
      pending: {
        report: incoming,
        text: "text",
        fileName: "ally.rep",
        canMerge: true,
        viewer: { factionId: "95", factionLabel: "Borg TNG (95)", turnNumber: 71 },
        incoming: { factionLabel: "73", turnNumber: 71 }
      }
    });
  });

  it("asks without merge on offer for another faction's report of a different turn", () => {
    const viewer = report({ factionId: "95", turnNumber: 71 });
    const incoming = report({ factionId: "73", turnNumber: 72 });

    const route = routeReport(viewer, classifyReportImport(incoming, "text"), "ally.rep", new Set(), NO_SHEETS);

    expect(route.kind).toBe("ask");
    expect(route.kind === "ask" && route.pending.canMerge).toBe(false);
  });
});

describe("factionLabelOf", () => {
  it("combines the name and the id", () => {
    expect(factionLabelOf(report({ factionId: "95", factionName: "Borg TNG" }))).toBe(
      "Borg TNG (95)"
    );
  });

  it("falls back to whichever half it has", () => {
    expect(factionLabelOf(report({ factionId: "95", factionName: null }))).toBe("95");
    expect(factionLabelOf(report({ factionId: null, factionName: "Borg TNG" }))).toBe("Borg TNG");
  });

  it("is null for no report and for a report with neither", () => {
    expect(factionLabelOf(null)).toBeNull();
    expect(factionLabelOf(report({ factionId: null, factionName: null }))).toBeNull();
  });
});

describe("reportParser", () => {
  it("parses classified when the ruleset is ready", async () => {
    const core = client();

    const parse = reportParser(core, { status: "ready", text: RULESET });
    await parse("raw text");

    expect(core.parseReportClassified).toHaveBeenCalledWith("raw text", RULESET);
    expect(core.parseReportFull).not.toHaveBeenCalled();
  });

  it("parses full whenever the ruleset is not ready", async () => {
    const core = client();

    await reportParser(core, { status: "loading" })("raw text");
    await reportParser(core, { status: "unavailable" })("raw text");

    expect(core.parseReportFull).toHaveBeenCalledTimes(2);
    expect(core.parseReportClassified).not.toHaveBeenCalled();
  });
});

/** No sheet held, a game open, and the viewer is faction 95 - the ordinary case. */
const NO_SHEETS = {
  viewerFactionId: "95",
  hasGame: true,
  heldTurnByFaction: new Map<string, number>()
};

/** A mage sheet's text: the marker is the whole test, so nothing else about it need be real. */
function mageSheetText(): string {
  return `${MAGE_SHEET_MARKER}\n; 1 mage\n\nAtlantis Report For:\n`;
}

describe("routeReport, given a mage sheet", () => {
  const mage = aReportUnit({ unitId: "1204", name: "Alrik", own: false });
  const sheet = () =>
    report({ factionId: "21", factionName: "Borg", turnNumber: 23 }, [
      aReportRegion({ units: [mage] })
    ]);

  it("routes a mage sheet away from the report path", () => {
    const route = routeReport(
      report({ turnNumber: 71 }),
      classifyReportImport(sheet(), mageSheetText()),
      "mages-Borg-turn-23.txt",
      new Set(),
      NO_SHEETS
    );

    expect(route.kind).toBe("mageSheet");
    if (route.kind !== "mageSheet") {
      return;
    }
    expect(route.pending).toEqual(
      expect.objectContaining({
        fileName: "mages-Borg-turn-23.txt",
        factionId: "21",
        factionLabel: "Borg (21)",
        turnNumber: 23,
        heldTurn: null,
        mages: [mage]
      })
    );
  });

  it("refuses your own faction's sheet, an older one, and one with no game", () => {
    const own = routeReport(
      report({ turnNumber: 71 }),
      classifyReportImport(report({ factionId: "95", turnNumber: 23 }), mageSheetText()),
      "mine.txt",
      new Set(),
      NO_SHEETS
    );
    expect(own).toEqual({ kind: "reject", reason: MAGE_SHEET_IS_YOUR_OWN });

    const older = routeReport(
      report({ turnNumber: 71 }),
      classifyReportImport(sheet(), mageSheetText()),
      "old.txt",
      new Set(),
      { ...NO_SHEETS, heldTurnByFaction: new Map([["21", 25]]) }
    );
    expect(older).toEqual({ kind: "reject", reason: mageSheetIsOlder("Borg (21)", 25) });

    const noGame = routeReport(
      null,
      classifyReportImport(sheet(), mageSheetText()),
      "nogame.txt",
      new Set(),
      { ...NO_SHEETS, hasGame: false, viewerFactionId: null }
    );
    expect(noGame).toEqual({ kind: "reject", reason: MAGE_SHEET_NEEDS_A_GAME });
  });
});

describe("historyOnlyRoute (ah-1y7yi)", () => {
  it("stores a report that would take the screen for history instead", () => {
    expect(historyOnlyRoute({ kind: "load" }, 21)).toEqual({ kind: "storeOnly", currentTurn: 21 });
  });

  it("loads as usual when no turn is on screen to keep", () => {
    expect(historyOnlyRoute({ kind: "load" }, null)).toEqual({ kind: "load" });
  });

  it("leaves every other route alone", () => {
    expect(historyOnlyRoute({ kind: "storeOnly", currentTurn: 30 }, 21)).toEqual({
      kind: "storeOnly",
      currentTurn: 30
    });
    expect(historyOnlyRoute({ kind: "reject", reason: "no" }, 21)).toEqual({
      kind: "reject",
      reason: "no"
    });
  });
});
