// The report model and the parse family are generated from the Rust core by ts-rs
// (crates/core, `cargo test`); see docs/implementation-plan.md §Generated bindings.
import type { ReportUnit } from "./generated/ReportUnit";

export type * from "./generated";

export {
  aBattle,
  aBlockedMove,
  aBattleUnit,
  aKnownMap,
  aKnownMapHex,
  aParsedReport,
  aReportHeaderInfo,
  aReportRegion,
  aReportUnit,
  aStructure,
  aTradeRoute,
  aTradedGood,
  aUnitSilver,
  aWorkedRegion,
  aProductionOverview
} from "./builders";

import type { Coordinate } from "./generated/Coordinate";
import type { ReportRegion } from "./generated/ReportRegion";
import type { SettlementInfo } from "./generated/SettlementInfo";
import type { ReportParseResult } from "./generated/ReportParseResult";
import type { GameManifest } from "./generated/GameManifest";
import type { ParsedReport } from "./generated/ParsedReport";
import type { AlliedMageRecord } from "./generated/AlliedMageRecord";
import type { AlliedMageKey } from "./generated/AlliedMageKey";
import type { StudyPlanRecord } from "./generated/StudyPlanRecord";
import type { StudyPlanKey } from "./generated/StudyPlanKey";
import type { HexNoteRecord } from "./generated/HexNoteRecord";
import type { ArmyRecord } from "./generated/ArmyRecord";
import type { TraceMoveOrdersRequest } from "./generated/TraceMoveOrdersRequest";
import type { ManifestEdit } from "./generated/ManifestEdit";
import type { CoreQueries } from "./generated/CoreQueries";
import type { Direction } from "./generated/Direction";
import type { RouteStep } from "./generated/RouteStep";
import type { MonthLeg } from "./generated/MonthLeg";
import type { KnownMap } from "./generated/KnownMap";
import type { RoutePlanResponse } from "./generated/RoutePlanResponse";
import type { TradeRoute } from "./generated/TradeRoute";

export type OpenedGame = {
  gameFilePath: string;
  databasePath: string;
  schemaVersion: number;
  manifest: GameManifest;
};

/**
 * One region the faction saw in an earlier turn.
 *
 * `region` is a `ReportRegion` with its exits intact, which is what lets an accumulated map join up
 * into a graph a route can cross. A single report describes its neighbours but not theirs.
 */
export type RememberedRegion = { region: ReportRegion; lastSeenTurn: number };

/**
 * What a map export puts in the file, beyond the region economy every export carries.
 *
 * Three levers rather than a detail level, because the reasons for holding something back differ:
 * units say where your army is, structures say what you have built, and advanced resources say
 * where the mithril is. A player trading a map usually wants to give away only some of that.
 */
export type MapExportContent = {
  structures: boolean;
  units: boolean;
  advancedResources: boolean;
};

/**
 * One rectangle of one level, and what to write about it.
 *
 * The corners are inclusive and may arrive in either order: they come from a drag on the map,
 * which says nothing about which corner the player started from.
 */
export type MapExportRequest = {
  level: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  content: MapExportContent;
};

/**
 * One allied report folded into a faction's map for one turn.
 *
 * Merging writes the ally's regions under the viewer's own faction id and stores no turn of the
 * ally's, so afterwards nothing else in the game says where the extra hexes came from. `factionId`
 * is the map that grew; `mergedFactionId` is whose report grew it.
 */
export type MergedReportRecord = {
  gameId: string;
  factionId: string;
  turnNumber: number;
  mergedFactionId: string;
  mergedFactionName: string;
  mergedAt: string;
  /**
   * Every unit the merged report lists, in report order and exactly as it wrote them (`ah-oqxn`):
   * `own` is relative to the *merged* faction, so it marks that faction's own units. Empty for a
   * map export and for a merge recorded before units were kept.
   */
  units: ReportUnit[];
};

/** What merging one allied report did to a faction's map. */
export type ReportMergeResult = {
  turnNumber: number;
  mergedFactionId: string;
  mergedFactionName: string;
  /** Regions the allied report contributed. */
  mergedRegionCount: number;
  /** Of those, the hexes that were new to the map. */
  newRegionCount: number;
};

/**
 * Where a traced route met a wall a report proves, and so where the drawing ends.
 *
 * Mirrors `TracedWall` in crates/core/src/movement/trace.rs by hand - this type is not a ts-rs
 * export, so a field added in Rust has to be added here too.
 */
export type TracedWall = {
  /** The hex the blocked step would have left: the route's last hex, or its origin. */
  coordinate: Coordinate;
  /** The side of that hex the step would have crossed. */
  direction: Direction;
};

/**
 * Where a unit's written MOVE order takes it, hex by hex and month by month.
 *
 * Terrain is a guess wherever the map could not say, and the trace never refuses: an order into
 * unexplored country is extrapolated to its end, because it is still the player's stated intent.
 */
export type TracedPath = {
  from: Coordinate;
  steps: RouteStep[];
  /** Empty when `mode` is null - the timing cannot be split without knowing the unit's speed. */
  months: MonthLeg[];
  /** How the unit travels, or null when it is overloaded or the report never said. */
  mode: "fly" | "ride" | "sail" | "walk" | null;
  /**
   * Index of the first step the game would refuse - a walker entering the sea - or null when the
   * whole path is passable or there is no mode to rule with. Everything from this step onward is
   * doubt rather than plan, whatever month it falls in.
   */
  blockedFrom: number | null;
  /**
   * The inner passage the route ran into, or null. `steps` ends where it begins: no report says
   * where a passage comes out, so nothing beyond it can be placed on the map.
   */
  passage: TracedPassage | null;
  /**
   * The first wall a report proves on the whole journey, or null. `steps` - or, past a followed
   * passage, `passage.exit.steps` - ends at the hex before it, and nothing after it is placed.
   */
  wall: TracedWall | null;
};

/**
 * Where a drawn route ran into an inner passage.
 *
 * Mirrors `TracedPassage` in crates/core/src/movement/trace.rs by hand - this type is not a ts-rs
 * export, so a field added in Rust has to be added here too.
 */
export type TracedPassage = {
  /** The hex the passage was entered from. */
  coordinate: Coordinate;
  /** The structure as the report writes it: `Shaft [3]`. */
  structure: string;
  /** Ordered steps after the passage that could not be placed. */
  stepsAfter: number;
  /** The entry hex's own terrain. */
  terrain: string;
  /** Where the passage comes out, or null when no report has proved it. */
  exit: TracedPassageExit | null;
};

/**
 * The far side of a passage the faction has crossed, and the journey that carries on there.
 *
 * Mirrors `TracedPassageExit` in crates/core/src/movement/trace.rs by hand, as `TracedPassage`
 * does and for the same reason.
 */
export type TracedPassageExit = {
  /** The hex the unit comes out in. */
  coordinate: Coordinate;
  /** That hex's terrain. */
  terrain: string;
  /** What the crossing cost: the cost of entering that region. */
  cost: number;
  /** The journey beyond, drawn on the destination's own level. */
  steps: RouteStep[];
};

/** The traced order, or nothing when the unit has no readable movement order to draw. */
export type MoveOrderTraceResponse = {
  path: TracedPath | null;
};

/** One entry in the orders editor's completion popup, mirroring the core's `OrderCompletion`. */
export type OrderCompletion = {
  /** What is written into the line when the entry is accepted, and the first thing the typed word
   * is matched against. Always the canonical spelling: a keyword, an item or skill tag, or a
   * structure's name - quoted when it contains a space, `"Timber Yard"`. */
  value: string;
  /** The other thing the typed word may match: an item's, skill's or structure's name. Empty for a
   * keyword. */
  name: string;
  /** What the popup shows for the entry. Empty for everything but a building or ship name, which is
   * shown as the game spells it while `value` is what the order needs (`"Timber Yard"`). */
  label: string;
  /** What the entry shows beside its value. Empty for a keyword, which is its own explanation. */
  detail: string;
  /** Whether the order takes no further word once this one is written, so accepting it with Enter
   * ends the line instead of leaving a space (ah-07tn). The core's grammar decides. */
  endsOrder: boolean;
};

/** Which position the caret is in. Mirrors the core's `CaretPosition`. */
export type CaretPosition = "command" | "argument" | "nowhere";

/**
 * Where the caret is in one order line, what word is being typed there, and what may stand there.
 *
 * Mirrors the core's `CaretCompletions`. One call, because the three answers come from one lexing
 * of the line and the editor's three completion sources all need them on the same keystroke.
 */
export type CaretCompletions = {
  position: CaretPosition;
  /** Where the word being typed starts, in UTF-16 code units from the start of the line - the unit
   * CodeMirror's own document offsets are in, so a shell adds it to `line.from` directly. */
  wordStart: number;
  /** The word being typed, verbatim. Empty when none is. */
  word: string;
  /** What may stand here. Empty unless `position` is `"argument"`. */
  options: OrderCompletion[];
  /** At the command position, the commands that take nothing after them (`WORK`, `TAX`), so the
   * shell's own command list can end the line on one of them (ah-07tn). Empty elsewhere. */
  endingCommands: string[];
};

export type ImportedTurnPreview = {
  exists: boolean;
  rawChanged: boolean;
  parsedChanged: boolean;
  warningsChanged: boolean;
};

export type ReportImportPreview = {
  parseResult: ReportParseResult;
  duplicatePreview: ImportedTurnPreview;
  turnNumber: number | null;
};

export {
  ADVISORY_CHECK_CODES,
  MOVEMENT_ORDER_COMMANDS,
  SILVER_TROUBLE_CODES,
  type AdvisoryCheckCode,
  type MovementOrderCommand
} from "./coreVocabulary.generated";

export {
  StorageHeldElsewhereError,
  isStorageHeldElsewhere,
  type StorageHeldScope,
  type StorageStopCause,
  type StorageStopListener,
  type StorageStopSource
} from "./storageContention";

export type OrderDraftKey = {
  gameId: string;
  factionId: string;
  turnNumber: number;
};

export type OrderDraftRecord = {
  key: OrderDraftKey;
  orderText: string;
  updatedAt: string;
};

/**
 * A stored turn: the report's own text. The parse stored beside it stays in storage - every reader
 * parses what it needs from the text, and rebuilding the stored parse cost a reopened game most of a
 * second on a large map.
 */
export type ImportedTurnRecord = {
  key: OrderDraftKey;
  rawReport: string;
};

/** Enough to label an imported turn without loading its full report. */
export type ImportedTurnSummary = {
  key: OrderDraftKey;
  season: string | null;
  importedAt: string;
  updatedAt: string;
};
/**
 * The core, as one platform transport implements it — the desktop over Tauri IPC
 * (`createTauriAdapter`), the browser over WebAssembly and IndexedDB (`createWebCoreAdapter` in
 * `@atlantis/browser-core`). One method per Rust command, positional arguments in the command's
 * order and wire form (JSON strings stay strings here; `createCoreClient` is where an object is
 * accepted instead). Returns are the types the core serializes; nothing re-validates them.
 *
 * The stateless queries the core declares once, in `crates/core/src/queries.rs`, arrive through
 * `CoreQueries`, generated from that declaration (ah-w83n): a query added there needs no line here,
 * in either adapter, or in the desktop shell. What stays below is shell-specific (storage, the
 * games directory) or not yet declared there.
 */
export interface CoreAdapter extends CoreQueries {
  listGames(): Promise<GameManifest[]>;
  createGame(manifest: GameManifest): Promise<OpenedGame>;
  openGame(gameId: string, openedAt: string): Promise<OpenedGame>;
  deleteGame(gameId: string): Promise<void>;
  /** Empties a game and keeps it: same id, name and ruleset, nothing else. Resolves the fresh game. */
  resetGame(gameId: string, now: string): Promise<OpenedGame>;
  exportGame(gameId: string, exportedAt: string): Promise<string>;
  importGame(backupJson: string, openedAt: string): Promise<OpenedGame>;
  editGameManifest(gameId: string, edit: ManifestEdit): Promise<GameManifest>;
  parseReport(rawReport: string): Promise<ReportParseResult>;
  parseReportFull(rawReport: string): Promise<ParsedReport>;
  previewReportImport(
    databasePath: string,
    gameId: string,
    confirmedFactionId: string,
    rawReport: string
  ): Promise<ReportImportPreview>;
  commitReportImport(
    databasePath: string,
    gameId: string,
    confirmedFactionId: string,
    rawReport: string,
    rulesetJson: string | null,
    allowOverwrite: boolean,
    importedAt: string
  ): Promise<ImportedTurnPreview>;
  /**
   * What may stand where the caret is, for the orders editor's completion popup: one order line
   * from its first character to the caret, answered with what the ruleset, the catalogue and the
   * hex allow there. Empty wherever the rules leave the position open, which is most of them.
   *
   * `rulesetJson` and `rawReport` are the served ruleset and the imported turn, when there are
   * any - only their presence widens the answer, since an item or a skill position is otherwise
   * closed. `unitId` is whose block is being typed, which is what makes `BUY`, `SELL` and
   * `PRODUCE` narrow to this unit's own hex.
   */
  orderArgumentCompletions(
    linePrefix: string,
    rulesetJson: string | null,
    rawReport: string | null,
    unitId: string | null
  ): Promise<OrderCompletion[]>;
  /**
   * Where the caret is in one order line, and what may stand there: the one reader of the caret's
   * position, so no shell keeps a rule of its own (ah-vfq). Same four arguments, and the same
   * widening from `rulesetJson`, `rawReport` and `unitId`, as `orderArgumentCompletions`.
   */
  completionsAtCaret(
    linePrefix: string,
    rulesetJson: string | null,
    rawReport: string | null,
    unitId: string | null
  ): Promise<CaretCompletions>;
  /**
   * `mapJson` is the game's own map shape - `{"width":..,"height":..,"wrapX":..,"wrapY":..}` - or
   * the empty string for a game that never recorded one. It is what lets a route into unexplored
   * country cross the wrap seam correctly rather than walking off the map; empty leaves the
   * arithmetic exactly as it was, because a guessed width would put a seam where there is none.
   *
   * `carryingJson` is the empty string, or a JSON object of item tag to how many the unit will
   * hold when it moves (`{"HORS":40}`): the route is planned for the unit as this month's GIVE and
   * TAKE leave it. Each tag named replaces the report's amount; the rest stay as reported. The
   * Movement panel passes none; an assistant planning a unit it is about to load passes one
   * (ah-a97xg.3).
   */
  planRoute(
    rulesetJson: string,
    rawReport: string,
    rememberedJson: string,
    unitId: string,
    destination: string,
    mapJson: string,
    carryingJson: string
  ): Promise<RoutePlanResponse>;
  /**
   * Where a unit's written movement order takes it, for the map's route overlay.
   *
   * `ordersDocument` is the **whole** document, not one unit's block: a unit standing aboard a
   * ship writes no order of its own and goes where the hull goes, so the order `unitId` travels by
   * may be another unit's (ah-048). The core settles which, once, for this reader and the
   * units-in-hex preview alike.
   */
  traceMoveOrders(request: TraceMoveOrdersRequest): Promise<MoveOrderTraceResponse>;
  knownMap(rawReport: string, rulesetJson: string | null, rememberedJson: string): Promise<KnownMap>;
  /** Every trade worth making in the map the faction has seen, best first. */
  tradeRoutes(
    rulesetJson: string,
    rawReport: string,
    rememberedJson: string,
    mapJson: string
  ): Promise<TradeRoute[]>;
  loadRegionSightings(
    databasePath: string,
    gameId: string,
    factionId: string
  ): Promise<RememberedRegion[]>;
  mergeReport(
    databasePath: string,
    gameId: string,
    viewerFactionId: string,
    viewerTurnNumber: number,
    rawReport: string,
    rulesetJson: string | null,
    mergedAt: string
  ): Promise<ReportMergeResult>;
  loadMergedReports(
    databasePath: string,
    gameId: string,
    factionId: string,
    turnNumber: number
  ): Promise<MergedReportRecord[]>;
  /**
   * Every allied report folded into one faction's map, over every turn: by turn, then in the order
   * they were merged (`ah-oqxn`). What a later turn carries merged skills forward from.
   */
  loadMergedReportHistory(
    databasePath: string,
    gameId: string,
    factionId: string
  ): Promise<MergedReportRecord[]>;
  loadImportedTurn(
    databasePath: string,
    gameId: string,
    factionId: string,
    turnNumber: number
  ): Promise<ImportedTurnRecord | null>;
  loadLatestImportedTurn(
    databasePath: string,
    gameId: string,
    activeFactionId: string | null
  ): Promise<ImportedTurnRecord | null>;
  listImportedTurns(databasePath: string, gameId: string): Promise<ImportedTurnSummary[]>;
  loadOrderDraft(
    databasePath: string,
    gameId: string,
    factionId: string,
    turnNumber: number
  ): Promise<OrderDraftRecord | null>;
  saveOrderDraft(
    databasePath: string,
    gameId: string,
    factionId: string,
    turnNumber: number,
    orderText: string,
    updatedAt: string
  ): Promise<OrderDraftRecord>;
  listHexNotes(databasePath: string, gameId: string): Promise<HexNoteRecord[]>;
  saveHexNote(databasePath: string, note: HexNoteRecord): Promise<HexNoteRecord>;
  deleteHexNote(databasePath: string, gameId: string, noteId: string): Promise<void>;
  listArmies(databasePath: string, gameId: string): Promise<ArmyRecord[]>;
  saveArmy(databasePath: string, army: ArmyRecord): Promise<ArmyRecord>;
  deleteArmy(databasePath: string, gameId: string, armyId: string): Promise<void>;
  listAlliedMages(databasePath: string, gameId: string): Promise<AlliedMageRecord[]>;
  saveAlliedMages(
    databasePath: string,
    gameId: string,
    mages: readonly AlliedMageRecord[],
    removed: readonly AlliedMageKey[]
  ): Promise<void>;
  listStudyPlans(databasePath: string, gameId: string): Promise<StudyPlanRecord[]>;
  saveStudyPlans(
    databasePath: string,
    gameId: string,
    plans: readonly StudyPlanRecord[],
    removed: readonly StudyPlanKey[]
  ): Promise<void>;
}

/**
 * A game's imported turns in the order every list shows them: turn ascending, then faction id
 * ascending as text ("10" before "9" - the collation both stores always used). The one place this
 * order is written; both adapters return their rows in no particular order.
 */
export function sortImportedTurnSummaries(
  summaries: readonly ImportedTurnSummary[]
): ImportedTurnSummary[] {
  return [...summaries].sort((a, b) =>
    a.key.turnNumber !== b.key.turnNumber
      ? a.key.turnNumber - b.key.turnNumber
      : a.key.factionId < b.key.factionId
        ? -1
        : a.key.factionId > b.key.factionId
          ? 1
          : 0
  );
}

/** A game's hex notes, newest first (`createdAt` desc), `id` asc for stability. The one place this order is written. */
export function sortHexNotes(notes: readonly HexNoteRecord[]): HexNoteRecord[] {
  return [...notes].sort((a, b) => {
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? 1 : -1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * A game's Armies by name, then `id` for stability. The one place this order is written.
 *
 * Name first because the source rail lists them by name; `id` second because duplicate names are
 * allowed - an Army is never identified by its name - so name alone is not a total order and two
 * Armies called "Escort" would otherwise swap places between renders. Both comparisons are on code
 * points, as every other sort in this file is.
 */
export function sortArmies(armies: readonly ArmyRecord[]): ArmyRecord[] {
  return [...armies].sort((a, b) => {
    if (a.name !== b.name) {
      return a.name < b.name ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * A game's allied mages by faction id, then unit number, both as text. The one place this order
 * is written; both adapters return their rows in no particular order.
 *
 * As text rather than as numbers, which is the collation every other sort in this file uses -
 * so "10" comes before "9", consistently with `sortImportedTurnSummaries`.
 */
export function sortAlliedMages(mages: readonly AlliedMageRecord[]): AlliedMageRecord[] {
  return [...mages].sort((a, b) => {
    if (a.factionId !== b.factionId) {
      return a.factionId < b.factionId ? -1 : 1;
    }
    const left = a.unit.unitId;
    const right = b.unit.unitId;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

/**
 * A game's study plans by faction id, then unit number, both as text. The one place this order
 * is written; both adapters return their rows in no particular order.
 *
 * As text rather than as numbers, which is the collation every other sort in this file uses -
 * so "10" comes before "9", consistently with `sortAlliedMages`.
 */
export function sortStudyPlans(plans: readonly StudyPlanRecord[]): StudyPlanRecord[] {
  return [...plans].sort((a, b) => {
    if (a.factionId !== b.factionId) {
      return a.factionId < b.factionId ? -1 : 1;
    }
    const left = a.unitId;
    const right = b.unitId;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

/**
 * `CoreAdapter` with two ergonomic signatures, `exportMap` and `knownMap`: an object where the wire
 * takes JSON text. Everything else is the adapter as it is —
 * `createCoreClient` is the whole of the difference.
 */
export type CoreClient = Omit<
  CoreAdapter,
  "exportMap" | "knownMap"
> & {
  /**
   * The known map inside one rectangle, written as report-shaped text for an ally to read.
   *
   * `rememberedJson` is the accumulated map exactly as the planner takes it; the current report
   * wins wherever the two describe the same hex. What comes back is the file's whole content -
   * saving it is the shell's business, because the core touches no filesystem.
   *
   * Rejects when the request or the remembered regions cannot be read. A rectangle covering
   * nothing known resolves with a header and no regions.
   */
  exportMap(rawReport: string, rememberedJson: string, request: MapExportRequest): Promise<string>;
  /**
   * Everything the faction knows about the map, resolved once by the core - the same rules the
   * planner and the risk heuristic already use, so a caller building a display over this cannot
   * disagree with either of them about who is in a hex.
   *
   * `rulesetJson` is optional: pass it when it is to hand so units carry exact men counts (a
   * classified parse), and `null` to fall back to the unclassified parse.
   *
   * Rejects only when the remembered regions cannot be read.
   */
  knownMap(
    rawReport: string,
    rulesetJson: string | null,
    remembered: RememberedRegion[]
  ): Promise<KnownMap>;
};

/**
 * The adapter's methods, spread through unchanged, plus the two ergonomic conversions (`exportMap`,
 * `knownMap`)
 * `CoreClient` adds over `CoreAdapter`. Nothing here re-validates what the adapter returns — the
 * Tauri wire is Rust's own serde output and the web adapter is our own code, so both are typed at
 * compile time instead of re-checked per call (ah-wxk.2).
 */
export function createCoreClient(adapter: CoreAdapter): CoreClient {
  return {
    ...adapter,
    exportMap(rawReport, rememberedJson, request) {
      return adapter.exportMap(rawReport, rememberedJson, JSON.stringify(request));
    },
    knownMap(rawReport, rulesetJson, remembered) {
      return adapter.knownMap(rawReport, rulesetJson, JSON.stringify(remembered));
    },
    async listImportedTurns(databasePath, gameId) {
      return sortImportedTurnSummaries(await adapter.listImportedTurns(databasePath, gameId));
    },
    async listHexNotes(databasePath, gameId) {
      return sortHexNotes(await adapter.listHexNotes(databasePath, gameId));
    },
    async listArmies(databasePath, gameId) {
      return sortArmies(await adapter.listArmies(databasePath, gameId));
    },
    async listAlliedMages(databasePath, gameId) {
      return sortAlliedMages(await adapter.listAlliedMages(databasePath, gameId));
    },
    async listStudyPlans(databasePath, gameId) {
      return sortStudyPlans(await adapter.listStudyPlans(databasePath, gameId));
    }
  };
}

export { createTauriAdapter, TAURI_COMMANDS, type TauriInvoke } from "./tauriCommands";
export { CORE_QUERIES } from "./generated/CoreQueries";
export { createQueryMethods, type QueryCall } from "./queries";
