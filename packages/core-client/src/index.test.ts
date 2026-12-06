import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { aParsedReport, aReportRegion } from "./builders";
import {
  createCoreClient,
  createTauriAdapter,
  sortArmies,
  type AlliedMageRecord,
  type ArmyRecord,
  sortAlliedMages,
  sortStudyPlans,
  type StudyPlanRecord,
  type CoreAdapter,
  type GameManifest,
  type HexNoteRecord,
  type ImportedTurnRecord,
  type ImportedTurnSummary,
  type MapExportRequest,
  type RememberedRegion,
  type TauriInvoke,
  type ValidateOrdersRequest,
  type CoreQueries,
  CORE_QUERIES
} from "./index";

/** A validation with nothing but the orders: no ruleset, no report, the core's own defaults. */
const bareValidation = (rawOrders: string): ValidateOrdersRequest => ({
  rawOrders,
  rulesetJson: null,
  rawReport: null,
  disabledCodes: null,
  mapJson: null,
  knownPassagesJson: null,
  rememberedJson: null
});

// `CoreAdapter` is the one typed declaration of the boundary: checked here at compile time, not by
// a runtime normalizer. `vitest run` cannot fail these - they are caught only by `tsc --noEmit`
// (the `typecheck` script), which is why they are pinned separately from any runtime assertion.
expectTypeOf<Awaited<ReturnType<CoreAdapter["listGames"]>>>().toEqualTypeOf<GameManifest[]>();
expectTypeOf<Awaited<ReturnType<CoreAdapter["loadImportedTurn"]>>>().toEqualTypeOf<
  ImportedTurnRecord | null
>();
expectTypeOf<Awaited<ReturnType<CoreAdapter["deleteHexNote"]>>>().toEqualTypeOf<void>();

/**
 * One `vi.fn()` per query the core declares, derived from `CORE_QUERIES` so a query added in
 * `crates/core/src/queries.rs` needs no line here (ah-w83n). Each resolves with nothing; a test that
 * cares what one answers overrides it.
 */
function queryFakes(): CoreQueries {
  return Object.fromEntries(
    Object.keys(CORE_QUERIES).map((method) => [method, vi.fn().mockResolvedValue(undefined)])
  ) as unknown as CoreQueries;
}

/**
 * One value per `CoreAdapter` method, typed against it - the compiler checks this helper is
 * complete whenever a method is added or removed. Every entry is a `vi.fn()` so a test can assert
 * on how `createCoreClient` called it, or override an entry to control what it resolves with.
 */
function fakeAdapter(overrides: Partial<CoreAdapter> = {}): CoreAdapter {
  const gameManifest: GameManifest = {
    manifestVersion: 1,
    metadata: { gameId: "faction-12", gameName: "Faction 12", rulesetId: "neworigins" },
    reportSources: [],
    createdAt: "2026-08-01T09:00:00Z",
    lastOpenedAt: "2026-08-09T18:00:00Z"
  };
  const openedGame = {
    gameFilePath: "/tmp/campaign.atlantis-game.json",
    databasePath: "/tmp/campaign.atlantis-game.sqlite",
    schemaVersion: 2,
    manifest: gameManifest
  };
  const reportParseResult = {
    meetsMinimumImportThreshold: true,
    turnHeader: null,
    detectedFactions: [],
    regions: [],
    units: [],
    inventories: [],
    messageSummaries: [],
    warnings: []
  };
  const hexNote: HexNoteRecord = {
    id: "note-1",
    gameId: "faction-12",
    regionId: "1:7,53",
    text: "Mustn't forget the mountain pass",
    onMap: true,
    turn: 12,
    createdAt: "2026-08-07T12:00:00Z",
    updatedAt: "2026-08-07T12:00:00Z"
  };
  const army: ArmyRecord = {
    id: "army-1",
    gameId: "faction-12",
    name: "Northern escort",
    members: [],
    createdAt: "2026-08-07T12:00:00Z",
    updatedAt: "2026-08-07T12:00:00Z"
  };
  const orderDraft = {
    key: { gameId: "faction-12", factionId: "17", turnNumber: 12 },
    orderText: "MOVE U100 R2",
    updatedAt: "2026-08-07T12:00:00Z"
  };

  return {
    ...queryFakes(),
    listGames: vi.fn().mockResolvedValue([gameManifest]),
    createGame: vi.fn().mockResolvedValue(openedGame),
    openGame: vi.fn().mockResolvedValue(openedGame),
    deleteGame: vi.fn().mockResolvedValue(undefined),
    resetGame: vi.fn().mockResolvedValue(openedGame),
    exportGame: vi.fn().mockResolvedValue("{}"),
    importGame: vi.fn().mockResolvedValue(openedGame),
    editGameManifest: vi.fn().mockResolvedValue(gameManifest),
    parseReport: vi.fn().mockResolvedValue(reportParseResult),
    // `parseReportFull` resolves with a `ParsedReport`, not a `ReportParseResult` - a different
    // shape, caught by Copilot review on PR #331.
    parseReportFull: vi.fn().mockResolvedValue(aParsedReport()),
    previewReportImport: vi.fn().mockResolvedValue({
      parseResult: reportParseResult,
      duplicatePreview: {
        exists: false,
        rawChanged: false,
        parsedChanged: false,
        warningsChanged: false
      },
      turnNumber: 12
    }),
    commitReportImport: vi.fn().mockResolvedValue({
      exists: false,
      rawChanged: false,
      parsedChanged: false,
      warningsChanged: false
    }),
    orderArgumentCompletions: vi.fn().mockResolvedValue([]),
    completionsAtCaret: vi
      .fn()
      .mockResolvedValue({ position: "nowhere", wordStart: 0, word: "", options: [] }),
    planRoute: vi.fn().mockResolvedValue({ plan: null, problem: null, risk: null, fullyModelled: true }),
    traceMoveOrders: vi.fn().mockResolvedValue({ path: null }),
    knownMap: vi.fn().mockResolvedValue({ hexes: [], levels: [], currentTurn: null }),
    tradeRoutes: vi.fn().mockResolvedValue([]),
    loadRegionSightings: vi.fn().mockResolvedValue([]),
    mergeReport: vi.fn().mockResolvedValue({
      turnNumber: 71,
      mergedFactionId: "73",
      mergedFactionName: "Borg",
      mergedRegionCount: 3,
      newRegionCount: 2
    }),
    loadMergedReports: vi.fn().mockResolvedValue([]),
    loadMergedReportHistory: vi.fn().mockResolvedValue([]),
    loadImportedTurn: vi.fn().mockResolvedValue(null),
    loadLatestImportedTurn: vi.fn().mockResolvedValue(null),
    listImportedTurns: vi.fn().mockResolvedValue([]),
    loadOrderDraft: vi.fn().mockResolvedValue(null),
    saveOrderDraft: vi.fn().mockResolvedValue(orderDraft),
    listHexNotes: vi.fn().mockResolvedValue([hexNote]),
    saveHexNote: vi.fn().mockResolvedValue(hexNote),
    deleteHexNote: vi.fn().mockResolvedValue(undefined),
    listArmies: vi.fn().mockResolvedValue([army]),
    saveArmy: vi.fn().mockResolvedValue(army),
    deleteArmy: vi.fn().mockResolvedValue(undefined),
    listAlliedMages: vi.fn().mockResolvedValue([]),
    saveAlliedMages: vi.fn().mockResolvedValue(undefined),
    listStudyPlans: vi.fn().mockResolvedValue([]),
    saveStudyPlans: vi.fn().mockResolvedValue(undefined),
    ...overrides
  };
}

// The browser transport is createWebCoreAdapter in @atlantis/browser-core, over IndexedDB, with
// its own tests there; this file pins only the tauri adapter's contract, which is what desktop
// speaks to core-tauri.
describe("core client tauri adapter contract", () => {
  it("carries a sail plan and a crew refusal", async () => {
    const sailPlanPayload = {
      plan: {
        from: { x: 49, y: 3, z: 1 },
        to: { x: 49, y: 5, z: 1 },
        mode: "sail",
        steps: [
          {
            direction: "south",
            to: { x: 49, y: 5, z: 1 },
            terrain: "ocean",
            cost: 1,
            road: false
          }
        ],
        totalCost: 1,
        months: [{ month: 1, steps: 1, endsAt: { x: 49, y: 5, z: 1 } }],
        order: "SAIL S"
      },
      problem: null,
      risk: { level: "low", worst: null, hexes: [] },
      fullyModelled: false
    };
    const crewRefusalPayload = {
      plan: null,
      problem: { kind: "crewCannotSail", required: 4, available: 1 },
      risk: null,
      fullyModelled: false
    };

    const invoke: TauriInvoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      // A declared query (ah-9j8ss): the one `query` command, the arguments positional.
      const positional = (args?.args ?? []) as string[];
      if (command === "query" && args?.name === "plan_route") {
        const [, , , unitId, , , carryingJson] = positional;
        expect(carryingJson).toBe(unitId === "crewed" ? '{"HORS":4}' : "");
        return Promise.resolve((unitId === "crewed" ? sailPlanPayload : crewRefusalPayload) as T);
      }
      throw new Error(`unexpected command ${command}`);
    };

    const tauriClient = createCoreClient(createTauriAdapter(invoke));

    const tauriSail = await tauriClient.planRoute("{}", "report", "[]", "crewed", "1:49,5", "", '{"HORS":4}');
    expect(tauriSail).toEqual(sailPlanPayload);
    expect(tauriSail.plan?.mode).toBe("sail");
    expect(tauriSail.problem).toBeNull();

    const tauriRefusal = await tauriClient.planRoute("{}", "report", "[]", "undercrewed", "1:49,5", "", "");
    expect(tauriRefusal).toEqual(crewRefusalPayload);
    expect(tauriRefusal.plan).toBeNull();
    expect(tauriRefusal.problem).toEqual({ kind: "crewCannotSail", required: 4, available: 1 });
  });
});

/**
 * Every query the core declares (ah-w83n) reaches the desktop through the one `query` command:
 * the method's name is looked up in `CORE_QUERIES`, and its arguments cross in order.
 */
describe("the core's declared queries on the desktop", () => {
  it("invokes every declared query through the one query command, arguments in order", async () => {
    const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
    const invoke: TauriInvoke = <T,>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return Promise.resolve("answered" as T);
    };
    const adapter = createTauriAdapter(invoke) as unknown as Record<
      string,
      (...args: unknown[]) => Promise<unknown>
    >;

    for (const [method, name] of Object.entries(CORE_QUERIES)) {
      calls.length = 0;
      await expect(adapter[method]("first", null, 3)).resolves.toBe("answered");
      expect(calls, method).toEqual([{ command: "query", args: { name, args: ["first", null, 3] } }]);
    }
  });
});

/**
 * Merging an ally's report, across the same boundary as everything else. The argument names
 * themselves are pinned once, generically, in `tauriCommands.test.ts` — these tests are about the
 * behaviour on top of that: absent values, and how a diagnostic's fields carry through.
 */
describe("merging an allied report", () => {
  const DB = "/tmp/campaign.atlantis-game.sqlite";

  /**
   * Before a report is imported there is nothing to check the orders against, and the pane still
   * has to validate what is being typed. The report and the options are therefore optional, and
   * their absence has to reach the core as an absence rather than as a mistyped key. Absent
   * disabled codes reach the core as `null` too - the core's own default applies, rather than a
   * copy of it living here.
   */
  it("validates without a report, which is what the pane does before an import", async () => {
    const calls: Array<Record<string, unknown> | undefined> = [];
    const invoke: TauriInvoke = <T,>(_command: string, args?: Record<string, unknown>) => {
      calls.push(args);
      return Promise.resolve({ diagnostics: [] } as T);
    };

    await createCoreClient(createTauriAdapter(invoke)).validateOrders(bareValidation("@work"));

    expect(calls).toEqual([{ name: "validate_orders", args: [bareValidation("@work")] }]);
  });

  it("carries the column span a diagnostic points at", async () => {
    const camel: TauriInvoke = <T,>() =>
      Promise.resolve({
        diagnostics: [
          {
            code: "bad-argument",
            message: 'expected a number, found "swords"',
            lineStart: 2,
            lineEnd: 2,
            columnStart: 10,
            columnEnd: 16,
            regionId: null,
            unitId: null,
            severity: "error"
          }
        ]
      } as T);

    const result = await createCoreClient(createTauriAdapter(camel)).validateOrders(bareValidation("x"));

    expect(result.diagnostics[0].columnStart).toBe(10);
    expect(result.diagnostics[0].columnEnd).toBe(16);
    expect(result.diagnostics[0].regionId).toBeNull();
    expect(result.diagnostics[0].unitId).toBeNull();
  });

  /**
   * A semantic finding carries the hex and the unit instead of, or as well as, a line. "Nobody is
   * guarding this hex" sits on no line at all, so a normalizer that insisted on one would throw
   * the whole payload away and leave the panel showing nothing.
   */
  it("carries a finding that belongs to a hex rather than to a line", async () => {
    const wire: TauriInvoke = <T,>() =>
      Promise.resolve({
        diagnostics: [
          {
            code: "hex-unguarded",
            message: "you have units here and none of them is guarding this hex",
            lineStart: null,
            lineEnd: null,
            columnStart: null,
            columnEnd: null,
            regionId: "1:7,53",
            unitId: null,
            severity: "warning"
          },
          {
            code: "not-enough-silver",
            message: "short $60",
            lineStart: 4,
            lineEnd: 4,
            columnStart: 0,
            columnEnd: 4,
            regionId: "1:7,53",
            unitId: "18642",
            severity: "warning"
          }
        ]
      } as T);

    const result = await createCoreClient(createTauriAdapter(wire)).validateOrders(bareValidation("x"));

    expect(result.diagnostics[0]).toEqual({
      code: "hex-unguarded",
      message: "you have units here and none of them is guarding this hex",
      lineStart: null,
      lineEnd: null,
      columnStart: null,
      columnEnd: null,
      regionId: "1:7,53",
      unitId: null,
      severity: "warning"
    });
    expect(result.diagnostics[1].lineStart).toBe(4);
    expect(result.diagnostics[1].unitId).toBe("18642");
  });

  it("asks tauri for the order commands rather than keeping one of its own", async () => {
    const calls: string[] = [];
    const invoke: TauriInvoke = <T,>(command: string) => {
      calls.push(command);
      return Promise.resolve(["GIVE", "MOVE", "WORK"] as T);
    };

    await expect(createCoreClient(createTauriAdapter(invoke)).orderCommands(null)).resolves.toEqual([
      "GIVE",
      "MOVE",
      "WORK"
    ]);
    expect(calls).toEqual(["query"]);
  });

  it("asks tauri for every word the rules know, passing the ruleset", async () => {
    const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
    const invoke: TauriInvoke = <T,>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return Promise.resolve(["ALL", "MOVE", "SILV"] as T);
    };

    await expect(
      createCoreClient(createTauriAdapter(invoke)).orderVocabulary("{}")
    ).resolves.toEqual(["ALL", "MOVE", "SILV"]);
    expect(calls.map((call) => call.command)).toEqual(["query"]);
    expect(calls[0].args).toEqual({ name: "order_vocabulary", args: ["{}"] });
  });

  it("asks tauri for merged reports by faction and turn", async () => {
    const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
    const invoke: TauriInvoke = <T,>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return Promise.resolve([] as T);
    };

    await createCoreClient(createTauriAdapter(invoke)).loadMergedReports(DB, "faction-95", "95", 71);

    expect(calls).toEqual([
      {
        command: "load_merged_reports",
        args: {
          database_path: DB,
          game_id: "faction-95",
          faction_id: "95",
          turn_number: 71
        }
      }
    ]);
  });

  it("asks the desktop for one faction's merge history by the command's own argument names", async () => {
    const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
    const invoke = <T,>(command: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push({ command, args });
      return Promise.resolve([] as T);
    };

    await createCoreClient(createTauriAdapter(invoke)).loadMergedReportHistory(DB, "faction-39", "39");

    expect(calls).toEqual([
      {
        command: "load_merged_report_history",
        args: { database_path: DB, game_id: "faction-39", faction_id: "39" }
      }
    ]);
  });

});

/**
 * The known map is a declared query (ah-9j8ss), crossing as three positional arguments the same
 * way `export_map` does. What is worth pinning here is that `null` passes through unchanged - a `""` there would be a real ruleset to the Rust side, not
 * "none given".
 */
describe("known map", () => {
  const ANSWER = { hexes: [], currentTurn: 6 };

  it("passes a null ruleset through unchanged, never as an empty string", async () => {
    const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
    const invoke: TauriInvoke = <T,>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      return Promise.resolve(ANSWER as T);
    };

    await createCoreClient(createTauriAdapter(invoke)).knownMap("report", null, []);

    expect(calls[0]).toEqual({ command: "query", args: { name: "known_map", args: ["report", null, "[]"] } });
  });
});


/**
 * `createCoreClient`'s own contract, independent of either transport: it is the adapter, plus the
 * three ergonomic conversions, and it re-validates nothing (ah-wxk.2).
 */
describe("createCoreClient", () => {
  it("is the adapter's methods, plus nothing", () => {
    const fake = fakeAdapter();

    const client = createCoreClient(fake);

    expect(Object.keys(client).sort()).toEqual(Object.keys(fake).sort());
  });

  it("stringifies the map export request", async () => {
    const fake = fakeAdapter();
    const request: MapExportRequest = {
      level: 1,
      fromX: 4,
      fromY: 50,
      toX: 8,
      toY: 54,
      content: { structures: true, units: false, advancedResources: false }
    };

    await createCoreClient(fake).exportMap("raw", "[]", request);

    expect(fake.exportMap).toHaveBeenCalledWith("raw", "[]", JSON.stringify(request));
  });

  it("stringifies the remembered regions for the known map", async () => {
    const fake = fakeAdapter();
    const remembered: RememberedRegion[] = [
      { region: aReportRegion({ coordinate: { x: 2, y: 2, z: 1 } }), lastSeenTurn: 5 }
    ];

    await createCoreClient(fake).knownMap("raw", "{}", remembered);

    expect(fake.knownMap).toHaveBeenCalledWith("raw", "{}", JSON.stringify(remembered));
  });

  it("passes the validation and preview requests to the adapter unchanged", async () => {
    const fake = fakeAdapter();
    const client = createCoreClient(fake);
    const validation = { ...bareValidation("orders"), disabledCodes: ["hex-unguarded"], rememberedJson: "[]" };
    const preview = {
      rulesetJson: "ruleset",
      rawReport: "raw",
      rememberedJson: "[]",
      ordersDocument: "orders",
      mapJson: "",
      passagesJson: "",
      disabledCodes: ["transport-out-of-reach"]
    };

    await client.validateOrders(validation);
    await client.previewOrders(preview);

    expect(fake.validateOrders).toHaveBeenCalledWith(validation);
    expect(fake.previewOrders).toHaveBeenCalledWith(preview);
  });

  it("resolves with exactly what the adapter resolved", async () => {
    const games: GameManifest[] = [];
    const turn: ImportedTurnRecord | null = null;
    const fake = fakeAdapter({
      listGames: vi.fn().mockResolvedValue(games),
      loadImportedTurn: vi.fn().mockResolvedValue(turn)
    });
    const client = createCoreClient(fake);

    await expect(client.listGames()).resolves.toBe(games);
    await expect(client.loadImportedTurn("db", "g", "f", 1)).resolves.toBe(turn);
  });

  it("orders the turns it lists - turn ascending, then faction id as text - whatever order the adapter answered in", async () => {
    const unordered: ImportedTurnSummary[] = [
      { key: { gameId: "g", factionId: "9", turnNumber: 13 }, season: null, importedAt: "t", updatedAt: "t" },
      { key: { gameId: "g", factionId: "9", turnNumber: 12 }, season: null, importedAt: "t", updatedAt: "t" },
      { key: { gameId: "g", factionId: "10", turnNumber: 12 }, season: null, importedAt: "t", updatedAt: "t" }
    ];
    const fake = fakeAdapter({ listImportedTurns: vi.fn().mockResolvedValue(unordered) });
    const client = createCoreClient(fake);

    const listed = await client.listImportedTurns("db", "g");

    expect(listed.map((summary) => [summary.key.turnNumber, summary.key.factionId])).toEqual([
      [12, "10"],
      [12, "9"],
      [13, "9"]
    ]);
  });

  it("orders hex notes newest first, id ascending on a tie, whatever order the adapter answered in", async () => {
    const note = (id: string, createdAt: string): HexNoteRecord => ({
      id,
      gameId: "g",
      regionId: "1:7,53",
      text: "note",
      onMap: true,
      turn: 12,
      createdAt,
      updatedAt: createdAt
    });
    const unordered: HexNoteRecord[] = [
      note("b", "2026-08-01T09:00:00Z"),
      note("z", "2026-08-02T09:00:00Z"),
      note("a", "2026-08-01T09:00:00Z")
    ];
    const fake = fakeAdapter({ listHexNotes: vi.fn().mockResolvedValue(unordered) });
    const client = createCoreClient(fake);

    const listed = await client.listHexNotes("db", "g");

    expect(listed.map((n) => n.id)).toEqual(["z", "a", "b"]);
  });

  it("orders armies by name, whatever order the adapter answered in", async () => {
    const unordered = [anArmy("c", "Escort"), anArmy("a", "Anvil"), anArmy("b", "Vanguard")];
    const fake = fakeAdapter({ listArmies: vi.fn().mockResolvedValue(unordered) });
    const client = createCoreClient(fake);

    const listed = await client.listArmies("db", "g");

    expect(listed.map((one) => one.id)).toEqual(["a", "c", "b"]);
  });

  it("orders allied mages whatever order the adapter answered in", async () => {
    const unordered = [aMage("21", "9"), aMage("21", "10"), aMage("2", "9001")];
    const fake = fakeAdapter({ listAlliedMages: vi.fn().mockResolvedValue(unordered) });
    const client = createCoreClient(fake);

    const listed = await client.listAlliedMages("db", "g");

    expect(listed.map((one) => [one.factionId, one.unit.unitId])).toEqual([
      ["2", "9001"],
      ["21", "10"],
      ["21", "9"]
    ]);
  });

  it("orders study plans whatever order the adapter answered in", async () => {
    const unordered = [aPlan("21", "9"), aPlan("21", "10"), aPlan("2", "9001")];
    const fake = fakeAdapter({ listStudyPlans: vi.fn().mockResolvedValue(unordered) });
    const client = createCoreClient(fake);

    const listed = await client.listStudyPlans("db", "g");

    expect(listed.map((one) => [one.factionId, one.unitId])).toEqual([
      ["2", "9001"],
      ["21", "10"],
      ["21", "9"]
    ]);
  });
});

/** A study plan carrying only what the ordering reads. */
function aPlan(factionId: string, unitId: string): StudyPlanRecord {
  return {
    factionId,
    unitId,
    goals: [{ kind: "study", turn: 24, skill: "FORC" }],
    casts: [],
    comment: "",
    updatedAt: "2026-08-07T12:00:00Z"
  };
}

describe("sortStudyPlans", () => {
  it("orders by faction id, then by unit number, both as text", () => {
    const plans = [aPlan("21", "9"), aPlan("2", "9001"), aPlan("21", "10")];

    expect(sortStudyPlans(plans).map((one) => [one.factionId, one.unitId])).toEqual([
      ["2", "9001"],
      ["21", "10"],
      ["21", "9"]
    ]);
  });

  it("leaves what it was given alone", () => {
    const plans = [aPlan("21", "9"), aPlan("2", "9001")];

    sortStudyPlans(plans);

    expect(plans.map((one) => one.factionId)).toEqual(["21", "2"]);
  });
});

/** An allied mage carrying only what the ordering reads. */
function aMage(factionId: string, unitId: string): AlliedMageRecord {
  return {
    factionId,
    factionName: "Borg",
    unit: {
      unitId,
      name: "Mage",
      regionId: "1:7,53",
      factionId,
      factionName: "Borg",
      own: false,
      onGuard: false,
      flags: [],
      items: [],
      skills: [],
      combatSpell: null,
      men: 1,
      menEstimated: true,
      menByRace: [],
      weight: null,
      capacity: null,
      movement: null,
      structureId: null,
      read: "complete"
    },
    sheetTurn: 23,
    receivedAt: "2026-08-07T12:00:00Z"
  };
}

describe("sortAlliedMages", () => {
  it("orders by faction id, then by unit number, both as text", () => {
    const mages = [aMage("21", "9"), aMage("2", "9001"), aMage("21", "10")];

    expect(sortAlliedMages(mages).map((one) => [one.factionId, one.unit.unitId])).toEqual([
      ["2", "9001"],
      ["21", "10"],
      ["21", "9"]
    ]);
  });

  it("leaves what it was given alone", () => {
    const mages = [aMage("21", "9"), aMage("2", "9001")];

    sortAlliedMages(mages);

    expect(mages.map((one) => one.factionId)).toEqual(["21", "2"]);
  });
});

/** An Army with no members: this file is about ordering, which never reads one. */
function anArmy(id: string, name: string): ArmyRecord {
  return {
    id,
    gameId: "g",
    name,
    members: [],
    createdAt: "2026-08-07T12:00:00Z",
    updatedAt: "2026-08-07T12:00:00Z"
  };
}

describe("sortArmies", () => {
  it("orders by name, then by id so two Armies with one name keep a stable order", () => {
    const armies = [
      anArmy("z", "Escort"),
      anArmy("m", "Anvil"),
      anArmy("a", "Escort"),
      anArmy("b", "Vanguard")
    ];

    expect(sortArmies(armies).map((one) => [one.name, one.id])).toEqual([
      ["Anvil", "m"],
      ["Escort", "a"],
      ["Escort", "z"],
      ["Vanguard", "b"]
    ]);
  });

  it("leaves what it was given alone", () => {
    const armies = [anArmy("z", "Escort"), anArmy("a", "Anvil")];

    sortArmies(armies);

    expect(armies.map((one) => one.id)).toEqual(["z", "a"]);
  });
});
