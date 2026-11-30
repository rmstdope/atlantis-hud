import type {
  AlliedMageRecord,
  CaretCompletions,
  ArmyRecord,
  CoreClient,
  GameManifest,
  ImportedTurnSummary,
  ManifestEdit,
  MapExportContent,
  MergedReportRecord,
  OpenedGame,
  ParsedReport,
  MoveOrderTraceResponse,
  OrdersPreviewResponse,
  RegionPreview,
  RoutePlanResponse,
  ShelterSeat,
  TradeRoute
} from "@atlantis/core-client";
import { validationMarker, type ValidationInputs } from "./validationInputs";
import { splitTurnMessages, turnMessagesForUnit } from "../turnMessages";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  buildHexMapModel,
  latestTurnUnitsById,
  levelClause,
  levelToFollow,
  parseRegionId,
  levelFieldOf,
  SURFACE_LEVEL,
  unitsForHex,
  type HexMapModel
} from "../hexMapModel";
import { type TextFileSaver } from "../downloadFile";
import type { OrdersUploader } from "./ordersUpload";
import {
  regionBannerLine,
  reportedLongOrderFor,
  type ReportedLongOrder
} from "../ordersDocument";
import { isOrdersFile, routeFileImport, routeOrdersImport } from "../ordersImport";
import { ordersFileFaction } from "../ordersImport";
import { RULESETS, rulesetById } from "../rulesets";
import type { RulesetGaps } from "../rulesetGaps";
import { orderProcessingFor, type OrderProcessing } from "../orderProcessing";
import { bySetOutHex, rowKeyOf, unitRowKey } from "../unitTable";
import { previewAtCursor, unitAtCursor } from "./unitCursor";
import { formationRegionUnitIds } from "./ordersLock";
import type { MapSizes, UnitRef } from "@atlantis/core-client";
import { gameMapOf, mapShapeJson } from "../mapShape";
import {
  deliverArmyExport,
  deliverAttackExport,
  deliverGameBackupExport,
  deliverMageSheetExport,
  deliverStudyOrdersExport,
  deliverMapExport
} from "./exportActions";
import { exportedStatus } from "../armyExport";
import { attackExportOf, attackExportReadiness, type AttackExport } from "../attackExport";
import {
  EMPTY_MEMORY,
  mergeTurn,
  readMemory,
  restoreLatestTurn,
  type KnownMemory,
  type MemoryOutcome
} from "../gameMemory";
import { isOlderTurn, judgeReportUsable } from "../reportLoadDecision";
import { classifyReportImport, type ReportImportSource } from "../mapExportImport";
import {
  factionLabelOf,
  firstUnitIn,
  historyOnlyRoute,
  loadTurn,
  openingSelection,
  reportParser,
  routeReport,
  storeOlderTurnAndRefresh,
  type LoadedTurn,
  type PendingMageSheet,
  type ReportLoadOutcome,
} from "../reportLoad";
import { earlierTurnSource } from "../assistant/earlierTurns";
import { rulesReferenceLoader } from "../assistant/rulesReference";
import { chooseViewerFaction } from "../reportBatch";
import {
  batchFinish,
  batchSummary,
  batchTouchedMageSheets,
  prepareBatch,
  viewerFactionOptions,
  walkBatch,
  type PreparedBatch
} from "../batchImport";
import type { ImportSummary } from "../importSummary";
import { describeMerge } from "../foreignReport";
import { mapExportRefusal } from "../mapExport";
import { describeMapExportAdded } from "../mapExportPrompt";
import { reduce as reduceFileQuestion, type FileQuestionState } from "./fileQuestionState";
import {
  AUTOSAVE_CEILING_MS,
  AUTOSAVE_IDLE_MS,
  createDraftWriter,
  draftKeyFor,
  savedStateFor,
  type DraftWriter,
  type SaveState
} from "../orderDraft";
import {
  findingsByHex,
  findingsForHex,
  shouldTriggerAutosave,
  summarizeOrderValidation,
  unitsWarnedAboutSilver,
  hexesShortOfSilver,
  type OrdersOrigin,
  NO_PRODUCTION,
  NO_STUDENTS,
  NO_FACTION_ORDERS,
  type ValidatedOrders
} from "../orderEditor";
import { openStartupGame, rulesetUrlFor } from "../gameSession";
import {
  isStorageHeldElsewhere,
  type StorageStopCause,
  type StorageStopSource
} from "@atlantis/core-client";
import {
  heldNoticeReducer,
  heldNoticeWords,
  rememberReopenGame,
  stoppedNoticeWords,
  takeReopenGame
} from "./storageNotices";
import { StorageHeldNotice } from "./StorageHeldNotice";
import { StorageStoppedNotice } from "./StorageStoppedNotice";
import {
  changeRuleset as changeRulesetAction,
  checkRulesetChange as checkRulesetChangeAction,
  createGame as createGameAction,
  deleteGame as deleteGameAction,
  resetGame as resetGameAction,
  importGameBackup as importGameBackupAction,
  importGameBackupAsCopy,
  openGame as openGameAction,
  renameGame as renameGameAction,
  replaceGameWithBackup,
  type GameActionOutcome
} from "../gameActions";
import type { BackupImportMode } from "../gameBackup";
import { DEFAULT_LEVEL, useWorkspaceStore, workspaceGameOf } from "../workspaceStore";
import { useHexNotesStore } from "../hexNotesStore";
import { useArmiesStore } from "../armiesStore";
import { useAlliedMagesStore } from "../alliedMagesStore";
import { useStudyPlansStore } from "../studyPlansStore";
import { plannedCasts, plannedGoals, type PlanChange, type ScheduleChange } from "../studyPlans";
import {
  forgetFailedText,
  forgottenStatusText,
  keysForFaction,
  mageSheetChip,
  // `mageSheetImport` already exports a `mageSheetRows` - a pending sheet's storage rows, which
  // is a different thing from the popover's one-row-per-faction list.
  mageSheetRows as heldMageSheetRows
} from "../alliedMageChip";
import { MageSheetsPanel } from "./MageSheetsPanel";
import {
  heldTurnsByFaction,
  keyOf,
  mageSheetRows,
  missingFromSheet
} from "../mageSheetImport";
import { mageSheetStatus, sharedSheetTurn } from "../mageSheetPrompt";
import { useBattleSkillsStore } from "../battleSkillsStore";
import { rememberedFor } from "../resourceMemory";
import { useResourceMemoryStore } from "../resourceMemoryStore";
import { usePassageMemoryStore } from "../passageMemoryStore";
import { knownPassagesOf } from "../passageMemory";
import { derivedSkillsFor, mergedDerived } from "../battleSkills";
import { carriedMergedSkills, foreignRowsWithMerged, knownMapWithMerged } from "../mergedUnits";
import { useMergedHistory } from "./mergedHistory";
import { disabledAdvisoryCodes, useSettingsStore } from "../settingsStore";
import { previewOrdersRequest } from "../previewRequest";
import { useAssistant, type AssistantTransport } from "../assistant/assistantTransport";
import { readyArmies } from "../assistant/assistantTools";
import { readyStudyPlans } from "../assistant/assistantStudyPlans";
import { revertAssistantChanges } from "../assistant/assistantChanges";
import { armyRevert } from "../assistant/assistantArmyChanges";
import {
  ASSISTANT_SEND_WAIT_MS,
  assistantSendRefusal,
  sendInFlight,
  sendReminders,
  settledNewAgeSend,
  settledOriginsSend,
  type AssistantPrompt,
  type AssistantSendOutcome
} from "../assistant/assistantSend";
import {
  ASSISTANT_FETCH_DECLINED,
  assistantFetchRefusal,
  fetchBroughtReport,
  heldCancelOutcome,
  keptOutcome,
  landedOutcome,
  newAgeRunOutcome,
  type AssistantFetchOutcome,
  type AssistantFetchPrompt
} from "../assistant/assistantFetch";
import { AssistantChangesPanel, type RevertTargets } from "./AssistantChangesPanel";
import { useAssistantChanges } from "./useAssistantChanges";
import { AppHeader, type HeaderPopoverId } from "./AppHeader";
import { TurnPicker } from "./TurnPicker";
import { comparisonChipLabel, type ComparisonTurn } from "../turnCompare";
import { comparisonContextFor, listComparableTurns, pickComparisonTurn } from "../comparisonActions";
import { GameGate } from "./GameGate";
import { SettingsDialog } from "./SettingsDialog";
import type { AppUpdateControl } from "./appUpdate";
import { UNSUPPORTED_UPDATES, updateMarkFor } from "./appUpdate";
import type { OpenExternal } from "./openExternal";
import { OPEN_EXTERNAL_IN_NEW_TAB } from "./openExternal";
import { ForeignReportPrompt } from "./ForeignReportPrompt";
import { MapExportPrompt } from "./MapExportPrompt";
import { MissingMagesPrompt } from "./MissingMagesPrompt";
import { ImportSummaryDialog } from "./ImportSummaryDialog";
import { OrdersImportPrompt } from "./OrdersImportPrompt";
import { OrdersImportSummaryDialog, type OrdersImportSummary } from "./OrdersImportSummaryDialog";
import { ViewerFactionPrompt, type ViewerFactionOption } from "./ViewerFactionPrompt";
import { GamePicker } from "./GamePicker";
import { FactionPanel } from "./FactionPanel";
import { MergedFactionsPanel } from "./MergedFactionsPanel";
import { MapViewControls } from "./MapViewControls";
import { MapCanvas, type MapCanvasHandle } from "./MapCanvas";
import { ArmyExportDialog } from "./ArmyExportDialog";
import { MapExportDialog } from "./MapExportDialog";
import { SendOrdersDialog } from "./SendOrdersDialog";
import { NewAgeFetchDialog } from "./NewAgeFetchDialog";
import { NewAgeSendDialog } from "./NewAgeSendDialog";
import { OrdersExportWarningDialog } from "./OrdersExportWarningDialog";
import {
  firstErrorStop,
  ordersExportStep,
  parkedExportLapsed,
  type OrdersExportKind,
  type ParkedOrdersExport
} from "./ordersExportGuard";
import type { HttpTransport } from "./httpTransport";
import { newAgeClient } from "./newAgeApi";
import { ownDeclarations, teachingDeclarerFor } from "../teachingPermission";
import { movementPointsOf } from "../attackMuster";
import { newAgeWorldFor } from "./newAgeWorlds";
import {
  FETCH_CONTROL_LABEL,
  FETCH_REFUSED_MID_RUN,
  fetchedReportName,
  newAgeKeepStatus,
  newAgeOpenStatus,
  type NewAgeAskPhase,
  type NewAgeFetchPhase,
  type NewAgeFetchScope
} from "./newAgeFetchView";
import {
  newAgeFetchAftermath,
  newAgeListingStillCurrent
} from "./newAgeFetchAftermath";
import { runNewAgeFetch } from "./newAgeFetchRun";
import { fetchedTurnName } from "./newAgeHistoryView";
import { performNewAgeSend } from "./newAgeSend";
import { timed, timedAsync, timedCore } from "../perf";
import { sharedReads } from "../sharedReads";
import { afterPaint } from "../afterPaint";
import { PerformancePanel } from "./PerformancePanel";
import { waterMoves } from "../waterAnimation";
import type { NewAgeSendPhase } from "./newAgeSendView";
import { NEW_AGE_HOST, signInFailure } from "./newAgeSignInView";
import { downloadNewOriginsReport, NEW_ORIGINS_HOST } from "./newOriginsApi";
import { NewOriginsFetchDialog } from "./NewOriginsFetchDialog";
import { runNewOriginsFetch } from "./newOriginsFetchRun";
import {
  FETCHED_REPORT_NAME,
  decideArrival,
  loadedStatus,
  stillShowing,
  UNREACHABLE,
  UNREADABLE,
  type NewOriginsFetchPhase
} from "./newOriginsFetchView";
import type { SendOrdersPhase } from "./sendOrdersView";
import { sendDisabledReason } from "./sendOrdersView";
import { performOrdersSend } from "./sendOrders";
import { BattlesDialog } from "./BattlesDialog";
import { AttacksDialog } from "./AttacksDialog";
import { AttackExportDialog } from "./AttackExportDialog";
import { ProductionDialog } from "./ProductionDialog";
import { productionView, statesRegionLimit } from "./productionView";
import { battleHexes } from "./battles";
import { blockedHexes } from "./blockedHexes";
import { ChangesDialog } from "./ChangesDialog";
import {
  changesTabs,
  comparedOrdersFor,
  comparedOrdersLoading,
  comparedOrdersReady,
  orderRows,
  ordersEmptyText,
  regionRows,
  regionsEmptyText,
  unitRows,
  unitsEmptyText,
  type ChangesTabKey,
  type ComparedOrders
} from "./changesView";
import { diffTurns, orientByTurn } from "../turnDiff";
import { type MapRect } from "./mapMarquee";
import { loadSavedView, saveMapView } from "./mapViewportStorage";
import { unitForHex } from "./hexUnitMemory";
import type { MapViewState } from "./mapViewState";
import { getMapTheme, type TextureStyle } from "./mapThemes";
import { textureSetOf } from "./textureSets";
import { useShownTextureSet } from "./textureSetPreload";
import { waterTerrainsOf } from "./mapThemes/terrain";
import { OrdersPanel } from "./OrdersPanel";
import type { OrdersEditorHandle } from "./OrdersEditor";
import { CommandPalette } from "./CommandPalette";
import { GameDataDialog } from "./GameDataDialog";
import { MagicTreeDialog } from "./MagicTreeDialog";
import { StudyPlannerDialog } from "./StudyPlannerDialog";
import type { MagicTreeView } from "./magicGraphLayout";
import type { Viewport } from "./mapViewport";
import { parseGameData } from "../gameData";
import { shelterNames, shelterSeats } from "../studyShelter";
import { standingAfterOrders } from "../studyStanding";
import { buildMagicTree, studyPlannerTree } from "../magicTree";
import { isApprentice, magesOf, openingMage } from "../magicStanding";
import { plannerEmptyCopy, plannerGroups, plannerSummaryLine } from "../studyPlanner";
import { ShortcutHelp } from "./ShortcutHelp";
import type { PaletteInput } from "../commandPalette";
import { assemblePaletteInput, paletteEntriesFor } from "./paletteInput";
import { paletteTurnActions, type TurnActionId } from "./paletteTurnActions";
import { structuresForUnitDock } from "../structureLabel";
import type { Resume, StopKey } from "../diagnosticNav";
import { resumeWalk, stepDiagnostic, stopKeys } from "../diagnosticNav";
import { hasOpenDismissLayers, subscribeDismissLayers } from "../dismissStack";
import {
  firesInContext,
  isKeyDialog,
  isMacPlatform,
  keyDialogAction,
  matchShortcut,
  type KeyDialogId
} from "../shortcuts";
import type { CaretLookup } from "../orderCompletion";
import { nextOwnUnit } from "../unitCycle";
import {
  dragOrdersHeight,
  dragUnitsHeight,
  ordersSlotClass,
  ordersSlotStyle,
  ORDERS_DEFAULT_REM,
  ORDERS_MAX_REM,
  ORDERS_MIN_REM,
  RAIL_LEFT_DEFAULT_REM,
  RAIL_RIGHT_DEFAULT_REM,
  railRowReserveRem,
  railRowStyle,
  railWidthStyle,
  slotClass,
  unitsSlotClass,
  unitsSlotStyle,
  UNITS_DEFAULT_REM,
  UNITS_MAX_REM,
  UNITS_MIN_REM
} from "./panelLayout";
import { PanelSplitter } from "./PanelSplitter";
import { RailSplitter } from "./RailSplitter";
import { chooseRouteOverlay } from "./routeOverlay";
import { RegionPanel } from "./RegionPanel";
import { ProblemsList } from "./ProblemsList";
import { UnreadableCopyButton, UnreadableLinesList } from "./UnreadableLinesList";
import { unreadableFactionLabel } from "../unreadableLines";
import type { UnreadableLine } from "@atlantis/core-client";
import { TradePanel } from "./TradePanel";
import { arrowFor } from "./tradeArrow";
import { TurnMessagesList } from "./TurnMessagesList";
import { TurnReportPanel } from "./TurnReportPanel";
import {
  type TurnReportCounts,
  type TurnReportTab,
  turnReportOpeningTab
} from "../turnReport";
import { UnitMovementSlot } from "./UnitMovementSlot";
import { UnitTableDock, type UnitTableDockHandle } from "./UnitTableDock";
import { dossierFor } from "../factionDossier";
import { FloatingFactionDossier, MeasuredFactionDossier } from "./FactionDossierPanel";
import type { KeepClear, PeekMode } from "./dossierPeek";
import type { Point } from "../unitTooltip";
import { describeError, runReported } from "./shellAction";
import { APP_VERSION } from "../appVersion";
import { copyText } from "../copyText";
import { readShippedRulesets } from "../gameActions";
import type { GameDataIndex } from "../gameData";
import {
  checkOpenedReports,
  discordFor,
  issueBody,
  issueTitle,
  issueUrl,
  openedReportKey,
  type OpenedReport,
  type ReportCheck
} from "../reportRulesetCheck";
import { checkedKeys, markChecked, optionalMarkStorage, unmarkChecked } from "./reportCheckMarks";
import { ReportCheckDialog } from "./ReportCheckDialog";
import { rulesetLabelOf } from "./RulesetChanger";
import {
  failedStatus,
  formedBlockRepairStatus,
  noticeStatus,
  routineStatus,
  statusForLoadedTurn,
  warningStatus,
  type StatusLine
} from "./shellStatus";

/**
 * Re-exported rather than defined here since issue #53 moved the rule into `reportLoadDecision`.
 *
 * It is now one branch of a larger decision, and it sits beside the others in a plain module that
 * can be tested without rendering anything.
 */
export { isOlderTurn };

/** How long a load waits for the ruleset before giving up on it and parsing unclassified. */
export const RULESET_WAIT_MS = 5000;

/**
 * The parse every load goes through: waits for the ruleset to settle, then classifies if it can.
 *
 * Without the wait, a report imported in the moment between opening a game and its ruleset arriving
 * is parsed unclassified - and nothing parses it again, so every unit reads as an estimate for as
 * long as that turn is on screen (ah-6yj2). The restore path has always waited; this is import
 * catching up with it.
 *
 * The ruleset and the promise are read through callbacks rather than captured, because the value
 * that matters is the one after the wait: a closure would hold the state as it was when the loader
 * was built, which is exactly the stale "loading" causing this.
 *
 * The ceiling is not about the network - the ruleset is a bundled asset - but about never letting a
 * load hang on something that has already failed in a way the promise did not report.
 */
export async function rulesetForLoad(
  settled: () => Promise<RulesetState>,
  rulesetNow: () => RulesetState,
  waitMs: number = RULESET_WAIT_MS
): Promise<RulesetState> {
  // The settled state travels with the promise rather than being read back off the shell, because
  // the shell's copy is React state: it is still "loading" for the moment between the fetch
  // resolving and the render that records it, which is exactly the moment this resolves in.
  let ceiling: ReturnType<typeof setTimeout> | undefined;
  try {
    const arrived = await Promise.race([
      settled(),
      new Promise<null>((resolve) => {
        ceiling = setTimeout(() => resolve(null), waitMs);
      })
    ]);
    return arrived ?? rulesetNow();
  } finally {
    // Cleared on the ordinary path too, where the ruleset won the race: an uncleared ceiling is a
    // no-op in a browser but keeps the event loop alive for five seconds in a test run.
    clearTimeout(ceiling);
  }
}

export function parserWaitingForRuleset(
  client: Pick<CoreClient, "parseReportClassified" | "parseReportFull">,
  settled: () => Promise<RulesetState>,
  rulesetNow: () => RulesetState,
  waitMs: number = RULESET_WAIT_MS
): (text: string) => Promise<ParsedReport> {
  return async (text: string) =>
    reportParser(client, await rulesetForLoad(settled, rulesetNow, waitMs))(text);
}

/** The ruleset's own text, for the calls that take it that way, or null when there is none. */
export function rulesetTextOf(ruleset: RulesetState): string | null {
  return ruleset.status === "ready" ? ruleset.text : null;
}

const EMPTY: HexMapModel = {
  hexes: [],
  levels: [SURFACE_LEVEL],
  currentTurn: null,
  walls: []
};

/**
 * Where the open game's ruleset has got to.
 *
 * "Still arriving" and "not coming" have to be told apart. A report parsed while the fetch is in
 * flight is parsed unclassified, which turns every unit's man-count into an estimate; a single
 * nullable string cannot say which of the two is happening, so the restore below cannot know
 * whether waiting would help.
 */
type RulesetState =
  | { status: "loading" }
  | { status: "ready"; text: string }
  | { status: "unavailable" };

/**
 * The whole workspace, shared by both platforms.
 *
 * Both shells render this and differ only in which `CoreClient` they hand it, which is what makes
 * the desktop and the web builds identical rather than merely similar. Previously each shell had
 * its own copy of the layout.
 */
/**
 * Somewhere to hang a handler that runs before the application closes.
 *
 * The web needs nothing here: `pagehide` covers a tab closing, a reload and a navigation away, and
 * this shell registers it itself. A native window close is not a page event and Tauri does not
 * promise to fire one, so the desktop shell passes an implementation that intercepts the close,
 * lets the handler finish and then destroys the window.
 *
 * A prop rather than a Tauri import in here, because `packages/shared` is what makes the two builds
 * identical: reaching for `@tauri-apps/api` from shared code would put half a desktop in the web
 * bundle. Returns whatever undoes the registration.
 */
export type RegisterBeforeQuit = (handler: () => Promise<void>) => () => void;

/** The tab's sessionStorage, or null where a private window refuses it. */
function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}


/** A shipped ruleset's file, as text; rejects naming the ruleset when it cannot be fetched. */
async function fetchRulesetText(rulesetId: string): Promise<string> {
  const response = await fetch(rulesetUrlFor(rulesetId));
  if (!response.ok) {
    throw new Error(`the ${rulesetById(rulesetId)?.label ?? rulesetId} ruleset could not be fetched`);
  }
  return response.text();
}

/**
 * Each world's rules snapshot, for an assistant reading the open game's own rules (ah-a97xg.8).
 * Fetched only when an assistant asks, so a shell with no assistant never downloads one.
 */
const loadRulesReference = rulesReferenceLoader((url) => fetch(url));

/** The order list before the core has answered for the open ruleset; one value, so memos hold. */
const NO_ORDER_COMMANDS: readonly string[] = [];

export function AppShell({
  client: rawClient,
  platformLabel,
  registerBeforeQuit,
  saveTextFile,
  appUpdate = UNSUPPORTED_UPDATES,
  openExternal = OPEN_EXTERNAL_IN_NEW_TAB,
  uploadOrders,
  newAgeTransport,
  newAgeFromBrowser = false,
  pbemTransport,
  storageStop,
  assistant
}: {
  client: CoreClient;
  platformLabel: string;
  registerBeforeQuit?: RegisterBeforeQuit;
  /**
   * How this shell puts a file where the player asks.
   *
   * Injected for the same reason `registerBeforeQuit` is, and required (ah-150): the fork between
   * "ask with a dialog" and "hand it to the browser" used to be an optional prop each exporter had
   * to remember to route through, and the same defect - a desktop export landing wherever the
   * webview put it, no dialog, no path - was fixed three times before this port stopped being
   * optional. The web shell passes `browserTextFileSaver`; the desktop shell asks and can say where
   * the file went.
   */
  saveTextFile: TextFileSaver;
  /**
   * How this shell answers "is there a newer version". Injected for the same reason
   * `registerBeforeQuit` is: the web answer is a service worker and the desktop answer is Tauri,
   * and neither belongs in a package whose job is to be identical on both.
   *
   * Defaulted rather than optional at the use site, because there is a real third case - the
   * desktop bundle opened in a plain browser - and it needs a control that says so.
   */
  appUpdate?: AppUpdateControl;
  openExternal?: OpenExternal;
  /**
   * How this shell puts orders on the game server, when it can.
   *
   * Injected for the same reason `saveTextFile` is, and **absent on web**: the game server sends no
   * CORS headers, so a browser could send the form and never read the reply - it could not tell the
   * player whether the turn went in. Its absence is what hides the control on web.
   */
  uploadOrders?: OrdersUploader;
  /**
   * How this shell reaches an Atlantis New Age world, or absent when the shell cannot reach one.
   * Both shells pass one today; its absence still hides the Fetch control and the New Age Send.
   */
  newAgeTransport?: HttpTransport;
  /**
   * True when `newAgeTransport` is a browser's `fetch`. A browser cannot tell a world that is down
   * from one that refuses this page's address, so a sign-in that cannot reach the world says both.
   * The web shell passes it; the desktop shell does not.
   */
  newAgeFromBrowser?: boolean;
  /**
   * How this shell reaches atlantis-pbem.com, or absent when it cannot - which is the web build,
   * since the site sends no CORS headers and a browser could post the download form and never read
   * the reply. Its absence is the whole of what hides the Fetch button there on a New Origins game.
   */
  pbemTransport?: HttpTransport;
  /**
   * What tells this tab another tab has asked it to let go of its storage.
   *
   * Injected for the same reason `appUpdate` is: the web shell passes its browser store; the desktop
   * shell passes nothing, since a Tauri store is never asked to let go.
   */
  storageStop?: StorageStopSource;
  /**
   * How an assistant such as Claude Code reaches this turn's tools (`assistant/assistantTools`).
   * Desktop only: the desktop serves them over MCP on a loopback port, and the web build has no
   * process a client could connect to.
   */
  assistant?: AssistantTransport;
}) {
  // Every call into the Rust core, timed for the performance panel - after the reads the stores make
  // together when a game opens are answered once (see `sharedReads`); the same client otherwise.
  const client = useMemo(() => sharedReads(timedCore(rawClient)), [rawClient]);
  const [parsed, setParsed] = useState<ParsedReport | null>(null);
  // The report currently on screen, readable at async resolve time. The restore effect below
  // needs to know whether anything is showing *when its promise lands*, which state in its
  // closure cannot say.
  const displayedTurn = useRef<ParsedReport | null>(null);
  useEffect(() => {
    displayedTurn.current = parsed;
  }, [parsed]);
  // Everywhere the faction has ever been, not just this turn, and the map the core resolved from
  // it. Without the remembered regions the map stops at the fringe of the current report and no
  // route can be longer than one step; the two are always set together, so a render never shows a
  // new report over an old map or the reverse.
  const [memory, setMemory] = useState<KnownMemory>(EMPTY_MEMORY);
  const [ordersDocument, setOrdersDocument] = useState("");

  /**
   * Every unit the report shows in each hex, foreign ones included.
   *
   * This is what scopes a `NEW n` alias: the core keys an alias by the hex the unit writing the
   * `FORM` stands in (`intents.rs`), so resolving `new-1` needs the hex's reported units and not a
   * `unitId -> regionId` map - two hexes can each hold a `new-1` (`ah-9o0c.2`).
   */
  const unitIdsByRegion = useMemo(() => {
    const found = new Map<string, ReadonlySet<string>>();
    for (const region of parsed?.regions ?? []) {
      found.set(region.regionId, new Set(region.units.map((candidate) => candidate.unitId)));
    }
    return found;
  }, [parsed]);

  // Which game is open, and every game there is. Both live here because both change together:
  // creating, switching and deleting all move the open game and the list in one step.
  const [game, setGame] = useState<OpenedGame | null>(null);
  const openRulesetId = game?.manifest.metadata.rulesetId;
  const orders = useMemo(() => orderProcessingFor(openRulesetId), [openRulesetId]);

  /**
   * What a unit will spend the month on, read from the live document so the units table follows an
   * edit in the orders pane without anything having to be reselected. `readUnitOrders` answers null
   * for a unit with no block yet, which is the commonest case there is.
   */
  const getLongOrder = useMemo(
    () =>
      bySetOutHex((unitId, setOutHex) =>
        orders.longOrderOf(
          orders.readUnitOrders(ordersDocument, unitId, unitIdsByRegion.get(setOutHex)) ?? ""
        )
      ),
    [ordersDocument, unitIdsByRegion, orders]
  );
  /**
   * Each unit's long order as the report's own orders template had it - the baseline the Long
   * order popup measures this month's against (`ah-rgkk.5.4`). Rebuilt only when a new report is
   * parsed, never on an edit: the template is the turn's, and editing the document is exactly what
   * the popup is there to show against it.
   */
  const reportedLongOrderIndex = useMemo(
    () => orders.reportedLongOrders(parsed?.ordersTemplate),
    [parsed, orders]
  );
  // Asked by `UnitRef` like every per-unit lookup; the template index itself is keyed by number.
  // Each unit's answer is kept, so a row's memoised explanations see the same object on every
  // render and do not rebuild on a scroll frame (`ah-nwh8`).
  const getReportedLongOrder = useMemo(() => {
    const answered = new Map<string, ReportedLongOrder>();
    return (unit: UnitRef): ReportedLongOrder => {
      let answer = answered.get(unit.unitId);
      if (answer === undefined) {
        answer = reportedLongOrderFor(reportedLongOrderIndex, unit.unitId);
        answered.set(unit.unitId, answer);
      }
      return answer;
    };
  }, [reportedLongOrderIndex]);
  /** How many writes to the document did not come from the editor. See `OrdersOrigin`. */
  const [externalOrdersRevision, setExternalOrdersRevision] = useState(0);
  /**
   * Every write to the orders document says who made it. An external write also moves
   * `externalOrdersRevision`, which is what tells the editor to take the block again; the editor's
   * own writes do not, so it is never handed its own text back.
   */
  const writeOrdersDocument = useCallback(
    (origin: OrdersOrigin, update: string | ((document: string) => string)) => {
      setOrdersDocument(update);
      if (origin === "external") {
        setExternalOrdersRevision((revision) => revision + 1);
      }
    },
    []
  );
  const [status, setStatus] = useState<StatusLine | null>(null);
  const [busy, setBusy] = useState(false);
  // Another tab holding data this one needs (ah-2jb3), and this tab having let go for another.
  const [heldNotice, dispatchHeld] = useReducer(heldNoticeReducer, null);
  const [stopped, setStopped] = useState<StorageStopCause | null>(null);
  const [validated, setValidated] = useState<ValidatedOrders>({
    text: "",
    diagnostics: [],
    silver: [],
    production: NO_PRODUCTION,
    students: NO_STUDENTS,
    faction: NO_FACTION_ORDERS,
    unclaimedSilverUse: null
  });
  // The inputs the answer in `validated` was for (ah-119b); null until the first one lands.
  const [validatedFor, setValidatedFor] = useState<ValidationInputs | null>(null);
  // The inputs of the latest check that finished, whether it answered or failed (ah-koleq). An
  // export waits on this rather than on `validatedFor`, which a failed check never moves: the export
  // must not wait forever on a check that cannot run, and then uses the last answer `validated` has.
  const [checkedFor, setCheckedFor] = useState<ValidationInputs | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "clean" });
  // The planner takes the report as text, which keeps the call stateless: there is no session to
  // invalidate when a new turn arrives. The text is also the key the core remembers its last parse
  // under, so the report shown here is the one the planner searches rather than a fresh parse.
  const [rawReport, setRawReport] = useState("");
  const [ruleset, setRuleset] = useState<RulesetState>({ status: "loading" });
  // The core's order vocabulary, fetched once for the editor's completion popup. Empty until it
  // arrives - or if it never does, which just leaves the popup with nothing to say.
  // Kept with the ruleset text it was answered for (ah-mlls.6 review): read against any other text
  // it is no list at all, so a world switch never shows the previous world's orders, even for the
  // one render before the effect below has run.
  const [orderCommandsFor, setOrderCommandsFor] = useState<{
    rulesetText: string;
    commands: readonly string[];
  } | null>(null);
  // Every word the rules know, uppercase, for the Order OCD setting. Keyed on the ruleset as well
  // as the client, since the item and skill half of it comes from there. Empty until it arrives,
  // which simply makes the uppercasing a no-op.
  const [orderVocabulary, setOrderVocabulary] = useState<readonly string[]>([]);
  // The same ruleset as the storage layer wants it: its text once it arrived, `null` while it has
  // not. What gets stored is classified with exactly what the screen was classified with.
  const rulesetText = ruleset.status === "ready" ? ruleset.text : null;
  const orderCommands =
    orderCommandsFor !== null && orderCommandsFor.rulesetText === rulesetText
      ? orderCommandsFor.commands
      : NO_ORDER_COMMANDS;

  // The latest ruleset state, readable from a callback that was created before it changed - the
  // same pattern MapCanvas uses for its viewport, and for the same reason: a closure would capture
  // the state at the moment the callback was built, which here is the stale value causing ah-6yj2.
  const rulesetRef = useRef(ruleset);
  rulesetRef.current = ruleset;

  /**
   * Settles with the ruleset the fetch found, whichever way it goes. Replaced when the fetch
   * restarts. It carries the state rather than merely signalling, so a load waiting on it is not
   * left reading the render-behind copy in `rulesetRef`.
   */
  const rulesetSettled = useRef<Promise<RulesetState>>(Promise.resolve(ruleset));

  /**
   * The ruleset a load should use: the one that has settled, not the one the last render saw.
   *
   * Everything a load hands the ruleset to goes through this - the parse, and the memory commit
   * that stores what each hex held. Classifying the report while committing it unclassified would
   * fix the marker on screen and leave every remembered hex an estimate, which is the same bug
   * one layer down (ah-6yj2).
   */
  const rulesetForThisLoad = useCallback(
    () => rulesetForLoad(() => rulesetSettled.current, () => rulesetRef.current),
    []
  );

  const parseReport = useMemo(() => {
    const parse = parserWaitingForRuleset(
      client,
      () => rulesetSettled.current,
      () => rulesetRef.current
    );
    // Timed for the performance panel; the wait for the ruleset is part of what a player waits for.
    return (text: string) => timedAsync("parse report", () => parse(text));
  }, [client]);


  // The game data dictionary, parsed once per ruleset load. `rulesetText` is null both while the
  // ruleset is loading and when it could not be fetched, which is exactly the gate wanted here:
  // no game data is offered until there is game data to offer. The orders are the core grammar's
  // list (ah-mlls.6), which arrives a moment after the ruleset and rebuilds the index once.
  const gameData = useMemo(
    () => (rulesetText === null ? null : parseGameData(rulesetText, orderCommands)),
    [rulesetText, orderCommands]
  );
  // Which terrain words are water in this world, for the map's paint. Memoised so the map's view
  // options are not rebuilt on unrelated renders.
  const water = useMemo(() => waterTerrainsOf(rulesetText), [rulesetText]);
  /** Null while the dictionary is closed; `entryId` is where it should land, or null for the top. */
  const [gameDataOpen, setGameDataOpen] = useState<{ entryId: string | null } | null>(null);
  // The magic study tree, derived from the same index and gated the same way: no ruleset, no tree.
  const magicTree = useMemo(() => (gameData === null ? null : buildMagicTree(gameData)), [gameData]);
  // The tree the study planner plans against: manipulation left out, as the ordinary skill the
  // navigator ruled it (ah-xy2g). The magic tree's own dialog keeps the whole of it.
  const studyTree = useMemo(
    () => (magicTree === null ? null : studyPlannerTree(magicTree)),
    [magicTree]
  );
  /**
   * The faction's own mages, and where each stands in every magic skill (ah-67h8).
   *
   * `own` is the report's own marker and is never inferred - `ReportUnit`'s doc-comment says so -
   * which is what keeps a foreign mage out of a list about your own study plans.
   */
  const mages = useMemo(
    () =>
      parsed === null || magicTree === null || gameData === null
        ? []
        : magesOf(
            parsed.regions.flatMap((region) => region.units).filter((unit) => unit.own),
            magicTree,
            gameData
          ),
    [parsed, magicTree, gameData]
  );

  /**
   * Your own apprentices, which the study planner drops. Your own only: an ally's mage sheet is
   * whatever units he chose to export, not a census of his faction.
   */
  const apprentices = useMemo(() => mages.filter(isApprentice).length, [mages]);
  /**
   * Which mage the tree is tinted for, remembered for the app session.
   *
   * A remembered id that is no longer among `mages` - a new turn where he died, or a switch of
   * game - simply fails the `find` and falls through to `openingMage`, which re-derives. That is
   * the whole of the persistence rule, and it is why no cleanup effect is needed.
   */
  const [pickedMage, setPickedMage] = useState<string | null>(null);
  /** Null while the tree is closed; `tag` is the skill to open on, or null for the top. */
  const [magicTreeOpen, setMagicTreeOpen] = useState<{ tag: string | null } | null>(null);
  /**
   * Whether the study planner (ah-lyg6.2.2) is up.
   *
   * A boolean, not an object: unlike the dictionary and the tree there is nowhere to land - the
   * pane picks its own opening mage.
   */
  const [studyPlannerOpen, setStudyPlannerOpen] = useState<boolean>(false);
  /**
   * The mage note the palette chose (ah-mlls.5), which opens the planner on All mages with him
   * picked. `nonce` keys the dialog, so choosing a note while it is open remounts it on that mage.
   * Null for every other way in, which is what keeps an ordinary opening on the Planner.
   */
  const [studyPlannerReveal, setStudyPlannerReveal] = useState<
    { mageKey: string; nonce: number } | null
  >(null);
  // A counter of its own: the reveal itself is reset to null on the way in (`showOnlyKeyDialog`),
  // so a nonce derived from it would be 1 every time and a second reveal would not remount.
  const revealNonce = useRef(0);
  const [assumeMagesSheltered, setAssumeMagesSheltered] = useState(false);
  /**
   * The tree's view choice and the graph's pan and zoom, remembered for the app session.
   *
   * Component state rather than a `workspaceStore` field: both are read by one component tree,
   * both must die with a reload, and adding them to the store would mean remembering to keep them
   * out of `Persisted` and out of `partialize` - two omissions that are invisible when correct and
   * silent when wrong. A `useState` here is already exactly "remembered until the app is reloaded".
   */
  const [magicTreeView, setMagicTreeView] = useState<MagicTreeView>("branches");
  const [magicGraphViewport, setMagicGraphViewport] = useState<Viewport | null>(null);
  const [route, setRoute] = useState<RoutePlanResponse | null>(null);
  const [planning, setPlanning] = useState(false);
  // The selected unit's written MOVE order, traced so the map can draw it. Follows the editor
  // rather than the saved draft, exactly as validation does.
  const [orderTrace, setOrderTrace] = useState<MoveOrderTraceResponse | null>(null);
  // What the whole orders document makes of the faction's units, so the units table and the unit
  // panel show the coming month. Follows the editor exactly as validation does.
  const [ordersPreview, setOrdersPreview] = useState<OrdersPreviewResponse | null>(null);
  // Bumped by `enterGame` alone - open, create and every import mode, replace included. What the
  // ruleset-fetch, turn-restore and hex-notes effects below actually need to know is "did the
  // player just land in a (possibly different) database", not "did `game`'s reference change":
  // `changeRuleset` and `renameGame` both call `setGame` directly, without going through
  // `enterGame`, and only `changeRuleset`'s ruleset id actually moving is a reason for those
  // effects to redo their work - a rename is not. A `replace` import is the case object identity
  // alone cannot distinguish from a rename: it keeps the same game id yet swaps out everything
  // the id points at, which is exactly why this is a counter rather than a derived boolean.
  const [gameEpoch, setGameEpoch] = useState(0);
  const [games, setGames] = useState<GameManifest[]>([]);
  const [gamesLoaded, setGamesLoaded] = useState(false);
  // The map's note pins (ah-o1t.3); the panel reads the same store directly.
  const hexNotes = useHexNotesStore((state) => state.notes);
  // Where the turn on screen's battles were fought, so the map can mark those hexes. Only this
  // report's battles: nothing accumulates them across turns.
  const battleHexIds = useMemo(
    () => battleHexes(parsed?.battles ?? [], parsed?.header.factionId ?? null),
    [parsed]
  );
  // Where guards stopped a move, on the turn on screen only (ah-vq8z): nothing carries forward.
  const blockedHexIds = useMemo(() => blockedHexes(parsed?.blockedMoves ?? []), [parsed]);
  // Subscribed, not read through `getState()`: the refresh effect below depends on it, so the
  // Armies that arrive after an asynchronous load are still refreshed against the turn on screen.
  const armiesStatus = useArmiesStore((state) => state.status);
  /** The same list `UnitTableDock` reads, for the export dialog's two pickers (`ah-1mpx.3`). */
  const armies = useArmiesStore((state) => state.armies);
  const armiesGameId = useArmiesStore((state) => state.gameId);
  /**
   * The mages allies have shared (`ah-lyg6.1.2.2`).
   *
   * Subscribed rather than read through `getState()`: an arriving sheet is routed against what is
   * held *right now*, so `loadReport` closes over this value and depends on it.
   */
  const alliedMages = useAlliedMagesStore((state) => state.mages);
  /** The same store's status, for the study planner's loading and failure lines. */
  const alliedStatus = useAlliedMagesStore((state) => state.status);
  /** Every mage's stored study plan (ah-lyg6.2.1), for the planner's Schedule and its notes. */
  const studyPlans = useStudyPlansStore((state) => state.plans);
  /** `Could not save this plan.` / `... this note.`, shown in the dialog rather than the header. */
  const [studyPlanError, setStudyPlanError] = useState<string | null>(null);
  /**
   * The core's count of every structure's mage seats in the loaded report (ah-29p5): the same rule
   * its magic-study check reads, so the planner keeps no seat rule of its own. Null until it
   * answers, and on failure - every shelter unknown, so nobody's study is halved on a guess.
   */
  const [shelterAnswer, setShelterAnswer] = useState<ShelterSeat[] | null>(null);
  useEffect(() => {
    if (ruleset.status !== "ready" || !rawReport) {
      setShelterAnswer(null);
      return undefined;
    }
    // The last turn's answer must not stand in for this one's while the core thinks: structure
    // ids carry over between turns, so a Fort finished since would be read at its old 0 seats.
    setShelterAnswer(null);
    let cancelled = false;
    // Asked once the map is on screen: the core answers on the main thread, and a game opening
    // should not wait on its seats to show its map (see `afterPaint`).
    const cancelWait = afterPaint(() => {
      client
        .shelterSeats(rawReport, ruleset.text)
        .then((answer) => {
          if (!cancelled) {
            setShelterAnswer(answer);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setShelterAnswer(null);
          }
        });
    });
    return () => {
      cancelled = true;
      cancelWait();
    };
  }, [client, ruleset, rawReport]);
  /** Every structure the report shows and the mages it seats, for the study planner (ah-lyg6.3). */
  const shelter = useMemo(() => shelterSeats(shelterAnswer), [shelterAnswer]);
  const shelterNamesByKey = useMemo(() => shelterNames(parsed), [parsed]);

  /**
   * Every mage the player can see, yours and your allies', for the study planner (ah-lyg6.2.2).
   *
   * Gated on the ruleset exactly as `mages` is: with no tree there are no standings to group.
   */
  const plannerGroupRows = useMemo(
    () =>
      magicTree === null || gameData === null
        ? []
        : plannerGroups({
            report: parsed,
            ownMages: mages,
            alliedMages,
            tree: magicTree,
            index: gameData,
            viewedTurn: parsed?.header.turnNumber ?? null
          }),
    [parsed, mages, alliedMages, magicTree, gameData]
  );

  /**
   * Where each of your own mages stands once this month's orders have run, for the study planner.
   * `ordersPreview` is debounced by 300 ms, so this is briefly the report's own answer after a
   * keystroke and then corrects itself - the same latency the units table already has (ah-zpq3).
   */
  const plannerStanding = useMemo(
    () =>
      standingAfterOrders({
        groups: plannerGroupRows,
        preview: ordersPreview,
        report: parsed,
        names: shelterNamesByKey
      }),
    [plannerGroupRows, ordersPreview, parsed, shelterNamesByKey]
  );

  /**
   * One mage's plan written whole: the row as it stands, with the half being edited replaced.
   *
   * The store writes before it caches and rethrows (`studyPlansStore`), so a failed write never
   * leaves a plan on screen that storage does not hold; the catch is only about telling the
   * player, in the dialog rather than in the header line the dialog covers.
   */
  const saveStudyPlan = useCallback(
    async (
      factionId: string,
      unitId: string,
      // `goals` is an *edit* rather than a list: the store applies it against the row it holds at
      // the moment the write runs, so two choices made in quick succession cannot each be built
      // from the same pre-first-write row (`studyPlansStore.save`).
      change: PlanChange & { comment?: string },
      failure: string
    ) => {
      if (!game) {
        return;
      }
      setStudyPlanError(null);
      try {
        await useStudyPlansStore
          .getState()
          .save(client, game, { factionId, unitId }, (current) => ({
            factionId,
            unitId,
            goals: plannedGoals(
              change.goals ? change.goals(current?.goals ?? []) : (current?.goals ?? []),
              magicTree ?? undefined
            ),
            casts: plannedCasts(
              change.casts ? change.casts(plannedCasts(current?.casts)) : current?.casts
            ),
            comment: change.comment ?? current?.comment ?? "",
            updatedAt: new Date().toISOString()
          }), change.settle);
      } catch {
        setStudyPlanError(failure);
      }
    },
    [client, game, magicTree]
  );

  /** Reshapes the whole schedule: insert an empty turn or remove one, for every mage (ah-j9wn). */
  const reshapeStudySchedule = useCallback(
    async (change: ScheduleChange) => {
      if (!game) {
        return;
      }
      setStudyPlanError(null);
      try {
        await useStudyPlansStore
          .getState()
          .reshapeSchedule(client, game, change, magicTree ?? undefined);
      } catch {
        setStudyPlanError("Could not reshape this schedule.");
      }
    },
    [client, game, magicTree]
  );

  /** The combat skills recovered from this game's battle rosters (`ah-1mpx.6.2`). */
  const derivedSkills = useBattleSkillsStore((state) => state.skills);
  const derivedStatus = useBattleSkillsStore((state) => state.status);
  const unreadTurns = useBattleSkillsStore((state) => state.unreadTurns);
  const resourceMemory = useResourceMemoryStore((state) => state.memory);
  /** Every race the stored turns saw for sale, for the game data dialog's terrain pages. */
  const recruitSightings = useResourceMemoryStore((state) => state.recruits);
  /** The gates earlier stored turns showed, for the Region pane's Gate section (ah-r5fg). */
  const gateMemory = useResourceMemoryStore((state) => state.gates);
  /** Which header popover is open - one at a time, by construction. Dialogs keep their own flags. */
  const [openPopover, setOpenPopover] = useState<HeaderPopoverId | null>(null);
  /** Which faction's Forget is armed in the mage-sheets popover, or null (ah-lyg6.1.3). */
  const [forgettingSheet, setForgettingSheet] = useState<string | null>(null);
  /** Closes the named popover if it is the open one, and touches nothing otherwise. */
  const closePopover = useCallback(
    (id: HeaderPopoverId) => setOpenPopover((open) => (open === id ? null : open)),
    []
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /**
   * The shortcuts overlay, open from the first frame when the player has not turned that off.
   *
   * Read straight into the initial state rather than opened by an effect: the store rehydrates
   * from storage before React mounts, so the answer is already known, and an effect would show the
   * overlay a frame late - a flash of the workspace, then a modal over it. That rests on the
   * rehydration being synchronous, which it is for `localStorage`; a storage backend that answered
   * asynchronously would leave this reading the default and greeting everybody every time.
   *
   * Read once, at mount. Unticking the box inside the overlay must not close the overlay under the
   * hand that ticked it, and turning the preference back on in settings must not reopen it.
   */
  const [helpOpen, setHelpOpen] = useState(
    () => useSettingsStore.getState().showShortcutsAtStartup
  );
  // The Army export: which Army's strip opened the dialog (null while it is shut), and how the
  // last attempt went. The two sides are the dialog's own state, not the shell's, so reopening
  // starts from the strip's Army again - `ah-1mpx.3`, Where state lives.
  const [armyExportId, setArmyExportId] = useState<string | null>(null);
  const [armyExportBusy, setArmyExportBusy] = useState(false);
  const [armyExportError, setArmyExportError] = useState<string | null>(null);
  // The map export: whether its dialog is open, the rectangle a Shift+drag left behind, and how
  // the last attempt went. The rectangle outlives the dialog so re-opening it offers the same
  // area, and a drag while the dialog is closed is remembered rather than wasted.
  const [exportOpen, setExportOpen] = useState(false);
  const [exportRect, setExportRect] = useState<MapRect | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  /**
   * Opens the export dialog on a clean slate.
   *
   * The failure of a previous attempt belongs to that attempt: a message left standing in a
   * freshly opened dialog reads as something already wrong with the export in front of the player.
   *
   * Declared here, beside the state it sets rather than beside the dialog it opens, because the
   * command palette's entries name it and a dependency array is read during render.
   */
  const openExport = useCallback((rect?: MapRect) => {
    if (rect) {
      setExportRect(rect);
    }
    setExportError(null);
    setExportOpen(true);
  }, []);

  /**
   * Writes every mage the faction has out as a report fragment an ally can read back
   * (`ah-lyg6.1.1`).
   *
   * The ruleset is what tells a mage from a woodcutter, so the entry that fires this is off
   * without one; `mages` would otherwise be empty and the sheet a silent lie.
   *
   * Declared up here, beside `openExport`, for the same reason: the command palette's entries
   * name it (ah-mlls.8), and they are built during render.
   */
  const exportMageSheet = useCallback(async () => {
    if (!rawReport) {
      return;
    }
    setExportError(null);
    await runReported(
      async () => {
        // A cancelled save is silent, exactly as the exporters beside it behave.
        await deliverMageSheetExport(
          client,
          saveTextFile,
          rawReport,
          mages.map((mage) => mage.unitId),
          parsed?.header.factionName ?? null,
          parsed?.header.factionId ?? null,
          parsed?.header.turnNumber ?? null
        );
      },
      setExportError,
      { busy: setExportBusy }
    );
  }, [client, mages, parsed, rawReport, saveTextFile]);

  // The F8 walk's stop and its pending cross-unit landing.
  //
  // Refs are what the walk *steps* from - pressing F8 twice must not wait a render between the
  // steps, and the keydown listener is registered from a passive effect, so a second press can
  // still be running against the closure the first one had. `walkStop` is the same position
  // mirrored for rendering (the counter in the orders header); `walkKey` is the document position
  // it is carried across re-validations by, and nothing renders from that at all (ah-9ess).
  const walkIndex = useRef<number | null>(null);
  const walkKey = useRef<StopKey | null>(null);
  const [walkStop, setWalkStop] = useState<Resume>({ index: null, standing: false });
  const [pendingProblem, setPendingProblem] = useState<
    ReturnType<OrderProcessing["diagnosticTargets"]>[number] | null
  >(null);
  const ordersEditor = useRef<OrdersEditorHandle | null>(null);
  // The map's two view actions, driven from the overlay strip's zoom buttons (ah-ljil). They close
  // over the map's own view state, so the actions cross the boundary rather than the state.
  const mapCanvas = useRef<MapCanvasHandle | null>(null);
  // The dossier's "show their units" line reaches the dock through this. The source and the pin
  // stay in the dock; only the action crosses the boundary.
  const unitDock = useRef<UnitTableDockHandle | null>(null);
  const ordersSlotRef = useRef<HTMLDivElement | null>(null);
  const unitsSlotRef = useRef<HTMLDivElement | null>(null);
  const leftRailRef = useRef<HTMLDivElement | null>(null);
  const rightRailRef = useRef<HTMLDivElement | null>(null);
  const [gameError, setGameError] = useState<string | null>(null);
  // Which of the turn report's four sections is being read. Local rather than in the store,
  // exactly as the game picker is: it is a panel that is open for a moment, not a preference, so
  // it is remembered for the session and forgotten on reload (ah-30hg.2, round 5).
  const [battlesOpen, setBattlesOpen] = useState(false);
  // The Attacks window (ah-pbyfh), transient like `battlesOpen`; the selection follows the
  // attacking unit's id, so a deleted row hands it to the first one left.
  const [attacksOpen, setAttacksOpen] = useState(false);
  const [selectedAttackKey, setSelectedAttackKey] = useState<string | null>(null);
  const attacksChipRef = useRef<HTMLButtonElement>(null);
  // ah-7iyy0: which attack's battle-file box is open over the Attacks window, if any. Only the key:
  // the box is rebuilt from the attack on every render, so it never shows a stale line-up.
  const [attackExportKey, setAttackExportKey] = useState<string | null>(null);
  const [attackExportBusy, setAttackExportBusy] = useState(false);
  const [attackExportError, setAttackExportError] = useState<string | null>(null);
  const attackExportButtonRef = useRef<HTMLButtonElement>(null);
  // The Production window (ah-nneu). Transient like `battlesOpen`: every opening reads the orders fresh.
  const [productionOpen, setProductionOpen] = useState(false);
  const [selectedBattleIndex, setSelectedBattleIndex] = useState(0);
  const [reportTab, setReportTab] = useState<TurnReportTab>("problems");
  // A report from another faction, parsed and waiting for the player to say what to do with it,
  // and whose reports have already been folded into the turn on screen.
  const [fileQuestion, dispatchFileQuestion] = useReducer(reduceFileQuestion, null as FileQuestionState);
  const pendingLoad = fileQuestion?.kind === "foreign-report" ? fileQuestion.pending : null;
  const pendingMapExport = fileQuestion?.kind === "map-export" ? fileQuestion.pending : null;
  const pendingOrdersImport = fileQuestion?.kind === "orders-import" ? fileQuestion.pending : null;
  const pendingMissingMages = fileQuestion?.kind === "missing-mages" ? fileQuestion.pending : null;
  const [ordersImportSummary, setOrdersImportSummary] = useState<OrdersImportSummary | null>(null);
  const [mergedReports, setMergedReports] = useState<MergedReportRecord[]>([]);
  /**
   * Every turn's merges for the faction on screen, and the skills they carry into this turn
   * (`ah-oqxn`): what the units table, its hover and the Unit panel show beside the battle-recovered
   * ones, under the same newer-turn-wins rule. The Army export keeps the battle skills alone - its
   * counts are about battles.
   */
  const mergedHistory = useMergedHistory(client, game, parsed?.header.factionId ?? null, mergedReports);
  const shownDerivedSkills = useMemo(() => {
    const carried = carriedMergedSkills(mergedHistory, parsed?.header.turnNumber ?? null);
    return carried.size === 0 ? derivedSkills : mergedDerived(derivedSkills, carried);
  }, [mergedHistory, parsed?.header.turnNumber, derivedSkills]);
  // A second, read-only turn held beside the working one (ah-jg6.3), and the picker that chooses
  // it. Plain `useState`, as the panel-open flags above are: a comparison is transient, never
  // persisted, and is cleared the moment the working turn changes underneath it - or the moment
  // the Changes dialog is dismissed, since that dialog is the whole of what a comparison is for.
  const [comparison, setComparison] = useState<ComparisonTurn | null>(null);
  // The diff dialog (ah-jg6.4), and the tab it is showing. Transient like `battlesOpen`; opened by
  // the picker click that starts a comparison, closed by the effect below whenever the comparison
  // it reads dies out from under it.
  const [changesOpen, setChangesOpen] = useState(false);
  const [changesTab, setChangesTab] = useState<ChangesTabKey>("units");
  // The compared side's orders text, loaded lazily on the dialog's first open for a given
  // compared turn - never eagerly, and never by pointing `parsed`/`ordersDocument` at it (see
  // `comparison`'s own doc comment). `turnNumber` guards against serving a stale load after the
  // comparison has moved on to a different turn.
  const [comparedOrders, setComparedOrders] = useState<ComparedOrders | null>(null);
  const [turnSummaries, setTurnSummaries] = useState<ImportedTurnSummary[]>([]);
  // What a batch of reports did, waiting to be read, and how far it has got while it is running.
  // Both null for a single report: that one still answers for itself through the status line.
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  // The ruleset check a report gets the first time it is opened (ah-fdmb): the check, the reports
  // it covers (checked again after a change), and the batch's Import summary, which waits for it.
  // `opening` counts the dialogs opened, keying a fresh one so its state starts from its own check;
  // reports that join an open one keep its key. `then` holds every batch's Import summary waiting
  // on it, shown in turn once it closes.
  const [reportCheck, setReportCheckState] = useState<{
    check: ReportCheck;
    reports: OpenedReport[];
    then: ImportSummary[];
    opening: number;
  } | null>(null);
  // Import summaries still to show after the one on screen.
  const queuedSummaries = useRef<ImportSummary[]>([]);
  // The summary on screen as of the last render, so a second batch's queues behind it.
  const importSummaryNow = useRef(importSummary);
  importSummaryNow.current = importSummary;
  // The open check as of now, not as of the last render: reports arriving one after another (a
  // history fetch loads them through the single path in turn) are added to it before any render.
  const reportCheckNow = useRef<typeof reportCheck>(null);
  const reportCheckOpenings = useRef(0);
  // The open game's ruleset as of now, kept current by the render and by the change itself.
  const gameRulesetNow = useRef<string | null>(null);
  gameRulesetNow.current = game?.manifest.metadata.rulesetId ?? null;
  const setReportCheck = useCallback((next: typeof reportCheck) => {
    reportCheckNow.current = next;
    setReportCheckState(next);
  }, []);
  // Every shipped ruleset, parsed, read once per session the first time a report is checked.
  const shippedIndexes = useRef<Promise<Map<string, GameDataIndex>> | null>(null);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  // A batch read and parsed, waiting for the player to say which of its factions is theirs. The
  // only question a batch ever asks, and only when the headers tie.
  const [pendingBatch, setPendingBatch] = useState<{
    batch: PreparedBatch;
    options: ViewerFactionOption[];
  } | null>(null);

  const selectedRegionId = useWorkspaceStore((state) => state.selectedRegionId);
  /** The cursor, as the store holds it: selecting the stored object never re-renders for ever (`ah-bubf`). */
  const cursor = useWorkspaceStore((state) => state.selectedUnit);
  const selectedUnitId = cursor?.unitId ?? null;
  const selectionEpoch = useWorkspaceStore((state) => state.selectionEpoch);
  const pickEpoch = useWorkspaceStore((state) => state.pickEpoch);
  const selectRegion = useWorkspaceStore((state) => state.selectRegion);
  const selectUnit = useWorkspaceStore((state) => state.selectUnit);
  const level = useWorkspaceStore((state) => state.level);
  const setLevel = useWorkspaceStore((state) => state.setLevel);
  const layers = useWorkspaceStore((state) => state.layers);
  const badges = useWorkspaceStore((state) => state.badges);
  const biomeSymbols = useWorkspaceStore((state) => state.biomeSymbols);
  const hexCoordinates = useWorkspaceStore((state) => state.hexCoordinates);
  const attacksCompact = useWorkspaceStore((state) => state.attacksCompact);
  const toggleAttacksCompact = useWorkspaceStore((state) => state.toggleAttacksCompact);
  const showTextures = useSettingsStore((state) => state.biomeTextures);
  // The set the map shows lags the chosen one until all its pictures have loaded (ah-d9jb.3).
  const shownTextureSet = useShownTextureSet(useSettingsStore((state) => state.textureSet));
  const rotateTextures = useSettingsStore((state) => state.biomeTextureRotation);
  const waterAnimation = useSettingsStore((state) => state.waterAnimation);
  const animateMovement = useSettingsStore((state) => state.animateMovement);
  const animateMapTheme = useSettingsStore((state) => state.animateMapTheme);
  const showPerformancePanel = useSettingsStore((state) => state.showPerformancePanel);
  const movementAnimationSpeed = useSettingsStore((state) => state.movementAnimationSpeed);
  const mapThemeId = useSettingsStore((state) => state.mapTheme);
  const advisoryChecks = useSettingsStore((state) => state.advisoryChecks);
  const movementPlanner = useSettingsStore((state) => state.movementPlanner);
  const snippets = useSettingsStore((state) => state.snippets);
  const theme = useSettingsStore((state) => state.theme);
  const setTheme = useSettingsStore((state) => state.setTheme);
  // Which panels are folded is a layout question as well as a panel one: a folded panel hands the
  // space it gives up to the panel beside it, and only the shell knows what is beside what.
  const collapsed = useWorkspaceStore((state) => state.collapsed);
  // The player's own split between the unit panel and the orders editor, dragged at the grip
  // between them; null means the default pin from `panelLayout.ts` still applies.
  const ordersHeightRem = useWorkspaceStore((state) => state.ordersHeightRem);
  const setOrdersHeight = useWorkspaceStore((state) => state.setOrdersHeight);
  // The units-in-hex pane's own dragged height, exactly the same preference shape - ah-2r3.
  const unitsHeightRem = useWorkspaceStore((state) => state.unitsHeightRem);
  const setUnitsHeight = useWorkspaceStore((state) => state.setUnitsHeight);
  // The player's own widths for the two rails floating over the map, dragged at the grip on each
  // one's inner edge; null means the default width from `panelLayout.ts` still applies.
  const leftRailWidthRem = useWorkspaceStore((state) => state.leftRailWidthRem);
  const rightRailWidthRem = useWorkspaceStore((state) => state.rightRailWidthRem);
  const setRailWidth = useWorkspaceStore((state) => state.setRailWidth);
  const planner = useWorkspaceStore((state) => state.planner);
  const armPlanner = useWorkspaceStore((state) => state.armPlanner);
  const planTo = useWorkspaceStore((state) => state.planTo);
  const clearPlan = useWorkspaceStore((state) => state.clearPlan);
  const openGameInStore = useWorkspaceStore((state) => state.openGame);

  // Turning the flag off mid-gesture must take the gesture with it. An armed planner would go on
  // swallowing map clicks with no pane to say why, and a planned route would go on shadowing the
  // selected unit's own orders on the movement layer.
  useEffect(() => {
    if (!movementPlanner) {
      clearPlan();
      setRoute(null);
    }
  }, [movementPlanner, clearPlan]);

  const closeGameInStore = useWorkspaceStore((state) => state.closeGame);
  const updateGameNameInStore = useWorkspaceStore((state) => state.updateGameName);
  const updateGameRulesetInStore = useWorkspaceStore((state) => state.updateGameRuleset);
  const updateGameMapSizesInStore = useWorkspaceStore((state) => state.updateGameMapSizes);

  /**
   * What is owed to storage, and one write at a time.
   *
   * The bookkeeping lives in `orderDraft.ts` rather than in refs here, because every interesting
   * case in it is a race - a keystroke landing mid-write, a forced flush arriving while a timed one
   * is in flight - and none of them can be tested while they live inside a component. Held in a ref
   * so it survives re-renders and so the quit handler, which runs outside React's world, can reach
   * the same one.
   */
  const writerRef = useRef<DraftWriter | null>(null);
  writerRef.current ??= createDraftWriter(client, setSave);
  const writer = writerRef.current;

  /** Stable across renders, so the effects below do not re-register on every keystroke. */
  const flush = useCallback(() => writer.flush(), [writer]);

  // Serialized once per imported turn rather than once per route. The memory changes when a turn
  // is imported and at no other time, so doing this inside the planning effect meant serializing
  // every hex the faction has ever seen on the click that picks a destination.
  const rememberedJson = useMemo(() => JSON.stringify(memory.remembered), [memory.remembered]);
  // Converted straight from the core's resolution - no rule lives here any more. A report whose map
  // could not be drawn (`memory.knownMap === null`) shows an empty lattice; the units panel, which
  // reads `parsed` rather than the map, still works.
  // A merged faction's units are laid over the turn they belong to before the model is built, so
  // the map, the region panel and the Unit panel read the same units the table does (`ah-oqxn`).
  // The same map is what an assistant reads (`list_known_regions`, `get_region`), so it knows what
  // the screen shows.
  const shownKnownMap = useMemo(
    () => (memory.knownMap ? knownMapWithMerged(memory.knownMap, mergedReports) : null),
    [memory.knownMap, mergedReports]
  );
  const model = useMemo(
    () => (shownKnownMap ? timed("build map model", () => buildHexMapModel(shownKnownMap)) : EMPTY),
    [shownKnownMap]
  );

  // Every step of moving water repaints the whole map, so by default it moves only on a small map -
  // counted on the level shown, which is what is drawn (see `waterAnimation.ts`).
  const hexesOnLevel = useMemo(
    () => model.hexes.reduce((count, hex) => (hex.coordinate.z === level ? count + 1 : count), 0),
    [model, level]
  );
  const animateWater = waterMoves(waterAnimation, hexesOnLevel);
  // Memoised, so the style keeps its identity across renders and the map's views are not rebuilt
  // every time AppShell renders.
  const textureStyle = useMemo((): TextureStyle => {
    const set = textureSetOf(shownTextureSet.id);
    return {
      rotate: rotateTextures,
      animateWater,
      directory: set.directory,
      rotationStep: set.rotationStep,
      tiles: set.tiles,
      missing: shownTextureSet.missing
    };
  }, [shownTextureSet, rotateTextures, animateWater]);

  const openGameId = game?.manifest.metadata.gameId ?? null;

  /**
   * The map this game is played on, as the core reads it.
   *
   * Derived from the game's one map record, its sizes (ah-8nfe), through the same `gameMapOf`
   * Settings reads. A game that recorded none adopts the ruleset's declared default, and a ruleset
   * that declares none yields the empty string, which is how the core hears "the game never said"
   * and keeps computing neighbours exactly as it always did. Memoised on the recorded objects, so
   * the derived shape keeps its identity until the record changes.
   */
  const recordedMapSizes = game?.manifest.metadata.mapSizes;
  const recordedLegacyMap = game?.manifest.metadata.map;
  const mapShape = useMemo(
    () =>
      openRulesetId === undefined
        ? null
        : gameMapOf({
            rulesetId: openRulesetId,
            ...(recordedMapSizes === undefined ? {} : { mapSizes: recordedMapSizes }),
            ...(recordedLegacyMap === undefined ? {} : { map: recordedLegacyMap })
          }).map,
    [openRulesetId, recordedMapSizes, recordedLegacyMap]
  );

  /**
   * The same shape as the core hears it. One source, two consumers: the map view reads the
   * structured value above rather than parsing this back.
   */
  const mapJson = useMemo(() => mapShapeJson(mapShape), [mapShape]);
  /**
   * What this faction has proved about its passages, as the core takes it. Beside `rememberedJson`
   * and `mapJson`, and for the same reason: four calls take it, and each stringifies once per
   * change rather than once per call (`ah-3u7c.2.2`).
   */
  const passageMemory = usePassageMemoryStore((state) => state.memory);
  const knownPassages = useMemo(() => knownPassagesOf(passageMemory), [passageMemory]);
  const passagesJson = useMemo(() => JSON.stringify(knownPassages), [knownPassages]);

  // Writes the whole map view whenever any part of it changes - level, hex or the map's own pan
  // and zoom, all held in one place by the store's `mapView` slice now (ah-ian). Guarded on a
  // committed viewport: before the map has framed anything for this game there is nothing to
  // write yet, and writing `{level, regionId}` alone would make a reload fit instead of restore.
  //
  // Read via `subscribe` rather than the usual `useWorkspaceStore(state => state.mapView)`
  // selector: `mapView` changes on every pan, zoom and wheel step, and a shell this size
  // re-rendering on each of those would cost far more than the write itself does. `level` and
  // `selectedRegionId` are already subscribed above for the UI they drive, so this effect still
  // sees their latest values through the closure; only the write's own trigger - `mapView`
  // changing - is kept out of the render loop.
  useEffect(() => {
    if (openGameId === null) {
      return undefined;
    }
    const write = (current: MapViewState) => {
      if (current.gameId !== openGameId || current.viewport === null) {
        return;
      }
      saveMapView(openGameId, { viewport: current.viewport, level, regionId: selectedRegionId });
    };
    write(useWorkspaceStore.getState().mapView);
    return useWorkspaceStore.subscribe((state, previous) => {
      if (state.mapView !== previous.mapView) {
        write(state.mapView);
      }
    });
  }, [openGameId, level, selectedRegionId]);

  // A level restored from storage that this game no longer draws. It can happen: the underworld
  // may only have been visible in an older report. Nothing on that level would be drawn and there
  // is nothing there to frame, so the whole saved view is abandoned and the defaults take over.
  useEffect(() => {
    if (openGameId === null || model === EMPTY || model.levels.some((l) => l.z === level)) {
      return;
    }
    setLevel(model.levels[0]?.z ?? DEFAULT_LEVEL);
  }, [openGameId, model, level, setLevel]);

  /**
   * Selects a hex together with the unit the player last chose in it, and otherwise the first unit
   * standing in it (`ah-17t5`).
   *
   * `unitsForHex` sorts the player's own units first, so the fallback lands on one of theirs
   * whenever the hex holds any, and only falls to a foreign unit when it does not. The memory is
   * read with `getState()` rather than a selector: `selectHex` is a dependency of a great many
   * callbacks, and subscribing here would rebuild all of them on every unit pick.
   *
   * Follows the hex to its own level, the way `goToUnit` does: the Changes, Battles and Production
   * dialogs and the palette all name hexes by id, and a hex on another level selected without a
   * level switch left the map where it was with nothing marked. A click on the map itself is
   * always on the level being drawn, so for it this is a no-op. `setLevel` clears the selection,
   * so it has to come first.
   */
  const lookAtHex = useCallback(
    (regionId: string | null, options?: { picked?: boolean }) => {
      if (regionId !== null) {
        const targetLevel = levelToFollow(regionId, level);
        if (targetLevel !== null) {
          setLevel(targetLevel);
        }
      }
      const target = model.hexes.find((candidate) => candidate.regionId === regionId) ?? null;
      selectRegion(
        regionId,
        unitForHex(useWorkspaceStore.getState().hexUnits, regionId, unitsForHex(target)),
        options
      );
    },
    [model, selectRegion, level, setLevel]
  );

  /**
   * A click on the map: `lookAtHex`, unless the planner is armed. Every other way of being taken to
   * a hex - the dossier's rows, `Show problems in <hex>` (`ah-zjcj`) - calls `lookAtHex` itself, so
   * the three cannot drift apart.
   */
  const selectHex = useCallback(
    (regionId: string | null) => {
      // While the planner is armed the map means "where to", not "show me". One click, then it
      // goes back to selecting - a mode you can forget you are in makes every later click a
      // surprise.
      if (planner.armed && regionId) {
        planTo(regionId);
        return;
      }
      lookAtHex(regionId);
    },
    [lookAtHex, planner.armed, planTo]
  );

  /**
   * `Show problems in <hex>` on a sailing passenger's landing-hex marker (`ah-zjcj`): selects the
   * hex it names as a map click would - the unit last chosen there, otherwise the first - with the
   * map following as for any pick, then opens that hex's Problems and asks it to flash its
   * shortfall line.
   *
   * Deliberately not `selectHex`: while the planner is armed that means "move here", and this is
   * somewhere to look, not an order - the faction dossier's hex rows make the same choice.
   */
  const flashRegionProblems = useWorkspaceStore((state) => state.flashRegionProblems);
  const showProblemsIn = useCallback(
    (regionId: string) => {
      lookAtHex(regionId, { picked: true });
      flashRegionProblems(regionId);
    },
    [lookAtHex, flashRegionProblems]
  );

  const hex = useMemo(
    () => model.hexes.find((candidate) => candidate.regionId === selectedRegionId) ?? null,
    [model, selectedRegionId]
  );

  /**
   * The selected hex when no report has ever described it.
   *
   * Clicking empty ground is how a player finds out which hex an ally's coordinates name, and there
   * is no node in the model for such a hex - the map holds only what is known. The id is all there
   * is, and the coordinate it names is all the panel can say.
   */
  const unknownHex = useMemo(
    () => (hex || selectedRegionId === null ? null : parseRegionId(selectedRegionId)),
    [hex, selectedRegionId]
  );

  /**
   * How a hex reads in the problems list. The id `1:7,53` is what the core files a finding under
   * and is no way to tell a player which hex they should go and look at.
   */
  const hexLabel = useCallback(
    (regionId: string) => {
      const found = model.hexes.find((candidate) => candidate.regionId === regionId);
      if (found) {
        return `${found.terrain} (${found.coordinate.x},${found.coordinate.y})`;
      }
      const unexplored = parseRegionId(regionId);
      return unexplored ? `unexplored (${unexplored.x},${unexplored.y})` : regionId;
    },
    [model]
  );

  /** The mage the study tree opens on and stays on, or null when the faction has none. */
  const picked = useMemo(
    () => mages.find((mage) => mage.unitId === pickedMage) ?? openingMage(mages, selectedUnitId),
    [mages, pickedMage, selectedUnitId]
  );

  /** The selected hex's slice of the preview, or nothing when the orders leave it alone. */
  const hexPreview = useMemo<RegionPreview | null>(() => {
    if (!hex || !ordersPreview) {
      return null;
    }
    return ordersPreview.regions.find((region) => region.regionId === hex.regionId) ?? null;
  }, [hex, ordersPreview]);

  /**
   * The selected unit: as the report has it in this hex, or - for a unit that is only arriving here
   * this month - as the preview has it.
   *
   * An arriving unit is in the preview and not in the report, which is why selecting one used to
   * find nothing at all: no trace was asked for and the pane stayed empty, even though the table had
   * just drawn the row that was clicked (ah-0fa). The preview's `unit` is a whole `ReportUnit`, so
   * everything downstream is unchanged - and the report still wins, so a unit that is genuinely
   * standing here resolves to the reported one however the preview describes it.
   *
   * The hex guards it, because a unit number is not unique across a report: a hex-spanning list
   * does not travel, so the cursor can be on another hex's `new-1` and drawing this hex's would be
   * the wrong unit (`ah-bubf`).
   */
  const unit = useMemo(
    () =>
      unitAtCursor(
        cursor,
        hex?.regionId ?? null,
        hex?.region?.units ?? [],
        hexPreview?.units ?? []
      ),
    [cursor, hex, hexPreview]
  );

  /**
   * The selected unit's own combat skills recovered from battle rosters (`ah-1mpx.6.3`), or `[]`
   * for an own unit or one with report-native skills - `derivedSkillsFor`'s guard, not a second
   * copy of it. Threaded into the Unit panel directly rather than letting it subscribe to the
   * store itself, matching how the table already reads this one map.
   */
  const unitDerivedSkills = useMemo(
    () => (unit === null ? [] : derivedSkillsFor(shownDerivedSkills, unit)),
    [unit, shownDerivedSkills]
  );

  /** What the engine said about this turn. Null when there is no turn on screen to say it about. */
  const messages = useMemo(
    () => (parsed ? { errors: parsed.header.errors, events: parsed.header.events } : null),
    [parsed]
  );

  /** The turn's events, split once per report rather than once per selection. */
  const eventMessages = useMemo(
    () => (messages ? splitTurnMessages(messages.events) : []),
    [messages]
  );

  /** The selected unit's own lines out of them. */
  const unitEvents = useMemo(
    () => (unit ? turnMessagesForUnit(eventMessages, unit.unitId) : []),
    [eventMessages, unit]
  );

  /**
   * Opens the turn report on its Events tab.
   *
   * Not `handleOpenPopover("report")`: that lands on `turnReportOpeningTab`'s answer - the
   * remembered tab, or the first with rows - which is the right rule for the header chip and the
   * wrong one for a link that says "events".
   */
  const openTurnReportEvents = useCallback(() => {
    setReportTab("events");
    setOpenPopover("report");
  }, []);

  /**
   * Where every unit the turn describes is standing.
   *
   * Foreign units included: a message can name one - being robbed by someone is an event about
   * their unit as much as yours - and a hex is a hex whoever is standing in it.
   */
  const unitRegions = useMemo(() => {
    const found = new Map<string, string>();
    for (const region of parsed?.regions ?? []) {
      for (const candidate of region.units) {
        found.set(candidate.unitId, region.regionId);
      }
    }
    return found;
  }, [parsed]);

  /** The units this month's `FORM` orders create, wherever they are - the forecast's own list. */
  const formedUnitIds = useMemo(
    () => validated.silver.filter((entry) => entry.formed).map((entry) => entry.unitId),
    [validated.silver]
  );

  /**
   * Which of the units a message names can actually be gone to.
   *
   * A unit formed this month is one of them (decision D1, `ah-ty3s.1`), which is what makes a
   * Problems entry naming it a button. `unitRegions` itself is deliberately left alone: it is
   * `unitId -> regionId` and could not tell two `new-1`s apart.
   */
  const knownUnitIds = useMemo(
    () => new Set([...unitRegions.keys(), ...formedUnitIds]),
    [unitRegions, formedUnitIds]
  );

  /** The reported units that scope the selected unit's document block. */
  const selectedUnitRegionIds = formationRegionUnitIds(
    cursor,
    hex?.regionId ?? "",
    unitIdsByRegion
  );

  /**
   * The selection as a unit this month's `FORM` orders create, when it is one.
   *
   * Resolved from the document rather than from the debounced forecast, and by
   * `formedSelectionFor` rather than here: the shell holds no rule of its own, so the rule can be
   * tested without a jsdom (`ah-nass`, `.cerebro/traps.md`).
   */
  const formedSelection = useMemo(
    () =>
      orders.formedSelectionFor(ordersDocument, selectedUnitId, selectedUnitRegionIds),
    [ordersDocument, selectedUnitId, selectedUnitRegionIds, orders]
  );

  /** Every own unit in the report, for the units dock's `All my units` source. `ah-1mpx.2`. */
  const ownUnits = useMemo(
    () => (parsed ? parsed.regions.flatMap((region) => region.units.filter((one) => one.own)) : []),
    [parsed]
  );
  /**
   * Every known region's structures, for the units dock (`ah-yjhf`).
   *
   * The remembered map and this turn's report both, in that order; `structuresForUnitDock` is
   * where why lives.
   */
  const structuresByRegion = useMemo(
    () =>
      structuresForUnitDock(
        model.hexes.flatMap((node) => (node.region ? [node.region] : [])),
        parsed?.regions ?? []
      ),
    [model, parsed]
  );
  /**
   * Its exact complement, for the dock's `Other factions` source (`ah-1mpx.5`), with a merged
   * faction's own units filled in and the units only its report saw added (`ah-oqxn`).
   */
  const foreignUnits = useMemo(
    () => (parsed ? foreignRowsWithMerged(parsed, mergedReports) : []),
    [parsed, mergedReports]
  );
  /**
   * Every unit on a report of this turn by unit number - own and same-turn allies' - for resolving
   * an Army's members. A member none of them shows is gone from every Army listing and count.
   */
  const unitsById = useMemo(() => latestTurnUnitsById(model), [model]);

  // What the assistant has changed in this turn's orders, for the panel (ah-bcdri).
  // The Armies the panel follows its Army entries against (ah-mjiv1): only once they are the open game's.
  const gameArmies = useMemo(() => {
    if (game === null) {
      return null;
    }
    const ready = readyArmies({ gameId: armiesGameId, status: armiesStatus, armies }, game.manifest.metadata.gameId);
    return typeof ready === "string" ? null : ready;
  }, [game, armiesGameId, armiesStatus, armies]);
  const assistantChanges = useAssistantChanges({
    enabled: assistant !== undefined,
    game,
    parsed,
    document: ordersDocument,
    validated,
    orders,
    armies: gameArmies
  });

  /**
   * Goes to the unit a turn message names.
   *
   * A unit can be standing on a level the player is not looking at, and the map draws one level at
   * a time. `setLevel` clears the selection when the level changes, so it has to come first -
   * selecting and then switching would leave nothing selected at all.
   */
  const goToUnit = useCallback(
    (unitId: string, closing: HeaderPopoverId | null = "report", inRegion?: string) => {
      // The caller's hex wins where it has one: a formed unit's id is meaningless outside the hex
      // it is formed in, and `unitRegions` has no entry for it at all.
      const regionId = inRegion ?? unitRegions.get(unitId);
      if (!regionId) {
        return;
      }
      const target = levelToFollow(regionId, level);
      if (target !== null) {
        setLevel(target);
      }
      // Every caller of `goToUnit` is a list, a panel or the palette - never a click on the map - so
      // the pick is marked here rather than at each of the eight call sites. It is what makes the
      // map travel even when the target is in the hex already selected (ah-lqct).
      selectRegion(regionId, unitId, { picked: true });
      // And the unit itself, because `selectRegion` leaves the selection alone when the hex is
      // already the one on screen - which is exactly the case where a second message names a
      // different unit standing beside the first.
      selectUnit({ regionId, unitId, arrivingFrom: null });
      // Whichever popover asked for the jump, rather than always the turn report: the region pane
      // is not a popover and closes nothing, and the palette closes itself.
      if (closing) {
        closePopover(closing);
      }
    },
    [unitRegions, level, setLevel, selectRegion, selectUnit, closePopover]
  );

  // The player's own units in the report's own order - region by region, units within each -
  // which is the order the Alt+Arrow walk reads them in.
  const orderedOwnUnitIds = useMemo(
    () =>
      parsed
        ? parsed.regions.flatMap((region) =>
            region.units.filter((candidate) => candidate.own).map((candidate) => candidate.unitId)
          )
        : [],
    [parsed]
  );

  // Every problem the F8 walk can visit, in document order, against the text validation saw.
  const problemTargets = useMemo(
    () =>
      orders.diagnosticTargets(validated.text, validated.diagnostics, unitIdsByRegion),
    [validated, unitIdsByRegion, orders]
  );

  // The document position of each stop, for carrying the walk across a re-validation.
  const problemKeys = useMemo(
    () => stopKeys(problemTargets),
    [problemTargets]
  );

  // A fresh validation rebuilds the list, so the old index means nothing - but the player's place
  // in the turn does. Resume by document position: the same problem if it survived, otherwise the
  // first one after where they stood (ah-9ess). Resetting to the top was the old behaviour, and it
  // moved the walk under the player without telling them - three CI failures were about that.
  useEffect(() => {
    const resumed = resumeWalk(problemKeys, walkKey.current);
    walkIndex.current = resumed.index;
    setWalkStop(resumed);
  }, [problemKeys]);

  // A cross-unit F8 landing: the unit's editor mounts on the commit after goToUnit, so the
  // selection is placed from here rather than from the keydown that asked for it.
  useEffect(() => {
    if (!pendingProblem) {
      return;
    }
    // Against the *selection*, not against `unit`: a unit this month's `FORM` orders create is in
    // neither the report nor the forecast's unit list, so `unit` is null for it and the landing
    // would be thrown away every time (`ah-ty3s.1`).
    if (selectedUnitId === pendingProblem.unitId) {
      ordersEditor.current?.selectProblem(pendingProblem.problem, pendingProblem.countedLine);
    }
    // Consumed either way once the selection has moved at all: a landing left waiting would
    // fire on some much later, unrelated visit to that unit.
    setPendingProblem(null);
  }, [pendingProblem, selectedUnitId]);

  // One landing for every way onto a stop - F8, Shift-F8 and a FORM line's tag (`ah-j10j`) - so
  // a click on the tag is the walk standing on that stop, counter and all, not a second jump.
  const landOnStop = useCallback(
    (step: number) => {
      walkIndex.current = step;
      walkKey.current = problemKeys[step] ?? null;
      setWalkStop({ index: step, standing: true });
      const target = problemTargets[step];
      if (selectedUnitId === target.unitId) {
        ordersEditor.current?.selectProblem(target.problem, target.countedLine);
      } else {
        goToUnit(target.unitId, "report", target.regionId ?? undefined);
        setPendingProblem(target);
      }
    },
    [problemTargets, problemKeys, selectedUnitId, goToUnit]
  );

  const walkProblems = useCallback(
    (direction: 1 | -1) => {
      const step = stepDiagnostic(problemTargets.length, walkIndex.current, direction);
      if (step !== null) {
        landOnStop(step);
      }
    },
    [problemTargets, landOnStop]
  );

  // A FORM line's tag hands back one of `problemTargets`' own stops, so its index is identity.
  const openProblem = useCallback(
    (target: (typeof problemTargets)[number]) => {
      const step = problemTargets.indexOf(target);
      if (step !== -1) {
        landOnStop(step);
      }
    },
    [problemTargets, landOnStop]
  );

  // Which of the key-opened dialogs is on screen (ah-gucy): at most one, since their keys only
  // ever open one when none is - see `keyDialogAction`.
  const openKeyDialog: KeyDialogId | null = helpOpen
    ? "help"
    : gameDataOpen !== null && gameData !== null
      ? "gameData"
      : magicTreeOpen !== null && magicTree !== null
        ? "magicTree"
        : studyPlannerOpen && magicTree !== null
          ? "studyPlanner"
          : null;

  // Opens one key dialog and closes the other three, for the doors that are not its key - the
  // palette, and a cross-reference picked in it - so the family never stacks whichever way in.
  const showOnlyKeyDialog = useCallback(
    (
      shown:
        | { id: "help" | "studyPlanner" }
        | { id: "gameData"; entryId: string | null }
        | { id: "magicTree"; tag: string | null }
    ) => {
      setHelpOpen(shown.id === "help");
      setGameDataOpen(shown.id === "gameData" ? { entryId: shown.entryId } : null);
      setMagicTreeOpen(shown.id === "magicTree" ? { tag: shown.tag } : null);
      setStudyPlannerOpen(shown.id === "studyPlanner");
      setStudyPlannerReveal(null);
    },
    []
  );

  const dispatchShortcut = useCallback(
    (id: ReturnType<typeof matchShortcut> & string) => {
      // A key dialog's chord toggles its own dialog and does nothing over another of the family.
      // Closing never re-opens, which would silently throw away a cross-reference the player had
      // followed. Opening is gated on the ruleset, matching the palette, which offers no door onto
      // empty tabs; the tree and the planner are both that ruleset read another way.
      if (isKeyDialog(id)) {
        const action = keyDialogAction(id, openKeyDialog);
        if (action === "ignore") {
          return;
        }
        const show = action === "open";
        switch (id) {
          case "help":
            setHelpOpen(show);
            break;
          case "gameData":
            if (!show || gameData !== null) {
              setGameDataOpen(show ? { entryId: null } : null);
            }
            break;
          case "magicTree":
            if (!show || magicTree !== null) {
              setMagicTreeOpen(show ? { tag: null } : null);
            }
            break;
          case "studyPlanner":
            if (!show || magicTree !== null) {
              setStudyPlannerOpen(show);
              setStudyPlannerReveal(null);
            }
            break;
        }
        return;
      }
      switch (id) {
        case "palette":
          setPaletteOpen((open) => !open);
          break;
        case "nextUnit":
        case "prevUnit": {
          const target = nextOwnUnit(
            orderedOwnUnitIds,
            unit?.unitId ?? null,
            id === "nextUnit" ? 1 : -1
          );
          if (target) {
            goToUnit(target);
          }
          break;
        }
        case "nextDiagnostic":
          walkProblems(1);
          break;
        case "prevDiagnostic":
          walkProblems(-1);
          break;
      }
    },
    [orderedOwnUnitIds, unit, goToUnit, walkProblems, gameData, magicTree, openKeyDialog]
  );

  // The global keyboard layer: one bubble-phase listener, so every widget's own keys - the
  // map's arrows, the table's, Escape everywhere - get first refusal, and only the chords the
  // table claims are taken. preventDefault matters beyond politeness: Mod+K is the browser's
  // own search-the-address-bar chord.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const id = matchShortcut(event, isMacPlatform());
      if (!id) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      const isOrdersEditor = target !== null && target.closest('[data-testid="orders-input"]') !== null;
      const isTextInput =
        isOrdersEditor ||
        (target !== null &&
          target.closest('input, textarea, select, [contenteditable="true"]') !== null);
      if (!firesInContext(id, { isTextInput, isOrdersEditor })) {
        return;
      }
      // Behind an open dialog or palette the cycling chords stand down: walking the selection
      // under an overlay mutates what nobody can see. The palette and the key dialogs stay
      // reachable - pressing their chord again is how they toggle closed.
      if (id !== "palette" && !isKeyDialog(id) && hasOpenDismissLayers()) {
        return;
      }
      event.preventDefault();
      dispatchShortcut(id);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dispatchShortcut]);

  // Everything the palette can reach, rebuilt only when the world it names changes.
  const regionById = useMemo(
    () => new Map((parsed?.regions ?? []).map((region) => [region.regionId, region])),
    [parsed]
  );
  // Production counts against a region limit, so it is offered only where the report prints one.
  const offersProduction = statesRegionLimit(parsed?.header.factionStatus ?? null);

  // Everything the palette lists but the header's Import, Fetch and Send, which are added further
  // down (`paletteEntries`) where the send and fetch state they mirror is declared (ah-mlls.7).
  // Which rows exist is `assemblePaletteInput`'s; this hands it the world and the doors (ah-1xl5).
  const paletteInput = useMemo<PaletteInput>(
    () =>
      assemblePaletteInput(
        {
          gameOpen: game !== null,
          parsed,
          merged: mergedReports,
          hexes: model.hexes,
          currentTurn: model.currentTurn,
          armies,
          unitsById,
          orderedOwnUnitIds,
          hexLabel,
          orderCommands,
          gameDataEntries: gameData?.entries ?? null,
          magicTreeReady: magicTree !== null,
          offersProduction,
          mageCount: mages.length,
          selectedRegionId,
          theme,
          mac: isMacPlatform(),
          hexNotes,
          studyPlans,
          plannerGroups: plannerGroupRows,
          gates: gateMemory,
          assistantChangesListed: assistantChanges.listed
        },
        {
          // The dock's focus effect needs the rows rendered, as the dossier's "show their units"
          // line found (`onShowUnits` below), so the pane is unfolded first.
          showArmy: (armyId) => {
            if (useWorkspaceStore.getState().collapsed.units) {
              useWorkspaceStore.getState().togglePanel("units");
            }
            unitDock.current?.showArmy(armyId);
          },
          goToUnit: (unitId, inRegion) => goToUnit(unitId, "report", inRegion),
          selectHex,
          // The popover's frame takes focus as it mounts, after the palette has unmounted, so
          // focus lands in the details the player asked for.
          openFaction: (factionId) => {
            setDossier(factionId === null ? null : { factionId, from: "attitudes" });
            setOpenPopover("faction");
          },
          openSettings: () => setSettingsOpen(true),
          switchGame: () => setOpenPopover("games"),
          setTheme,
          openDialog: showOnlyKeyDialog,
          openExport: () => openExport(),
          exportMageSheet: () => void exportMageSheet(),
          openBattles: () => {
            setSelectedBattleIndex(0);
            setBattlesOpen(true);
          },
          openProduction: () => setProductionOpen(true),
          showAssistantChanges: assistantChanges.show,
          addHexNote: (regionId) => {
            if (useWorkspaceStore.getState().collapsed.region) {
              useWorkspaceStore.getState().togglePanel("region");
            }
            useHexNotesStore.getState().requestAddFor(regionId);
          },
          revealHexNote: (regionId, noteId) => useHexNotesStore.getState().revealNote(regionId, noteId),
          revealMageNote: (mageKey) => {
            showOnlyKeyDialog({ id: "studyPlanner" });
            revealNonce.current += 1;
            setStudyPlannerReveal({ mageKey, nonce: revealNonce.current });
          }
        }
      ),
    [
      assistantChanges.listed,
      assistantChanges.show,
      hexNotes,
      studyPlans,
      plannerGroupRows,
      gateMemory,
      armies,
      unitsById,
      offersProduction,
      gameData,
      orderedOwnUnitIds,
      parsed,
      mergedReports,
      model,
      goToUnit,
      hexLabel,
      selectHex,
      setTheme,
      theme,
      orderCommands,
      game,
      selectedRegionId,
      magicTree,
      mages,
      exportMageSheet,
      openExport,
      showOnlyKeyDialog
    ]
  );

  /**
   * Puts a loaded turn on screen - the only place a turn is applied, whichever way it arrived.
   *
   * The restore effect below is the one other place a turn reaches the screen, and it is not routed
   * through this: it applies a `RestoredTurn`, which has no `status` counts of its own, and it is an
   * effect with cancellation this function has no business being wired into.
   */
  const applyLoadedTurn = useCallback(
    (loaded: LoadedTurn, loadedUnder: RulesetState = rulesetRef.current) => {
      setParsed(loaded.parsed);
      setRawReport(loaded.rawReport);
      clearPlan();
      setRoute(null);
      // A new working turn redefines the pair: a comparison held against the turn just replaced
      // would go on claiming a relationship to a turn no longer on screen.
      setComparison(null);
      closePopover("turns");
      setMemory({ remembered: loaded.remembered, knownMap: loaded.knownMap });
      // Reset from the turn just loaded, never merely added to: a merge belongs to the turn it
      // was made in, so turn 71's allies must not still be claimed on turn 72's map.
      setMergedReports(loaded.merged);
      writeOrdersDocument("external", loaded.orders);
      setSave(savedStateFor(loaded.ordersSavedAt));
      setStatus(statusForLoadedTurn(loaded.status, loadedUnder.status));

      // The manifest was rewritten because this report changed which faction the game remembers.
      // Putting it back keeps the in-memory copy level with the file, so the next report loaded in
      // this session can tell whether anything actually changed.
      if (loaded.manifest) {
        const manifest = loaded.manifest;
        setGame((current) => (current ? { ...current, manifest } : current));
      }

      // Opening on a hex the player has units in beats opening on whatever came first, and the unit
      // inside it is chosen for the same reason.
      //
      // Only when nothing is selected, which is the same guard the restore path makes: a turn
      // landing in a game already being worked in is not a reason to move the player. It used to
      // move them, and the map travelled to the new selection, so an import threw away whatever
      // corner of the map they had just navigated to.
      if (useWorkspaceStore.getState().selectedRegionId === null) {
        const opening = openingSelection(loaded.parsed);
        if (opening) {
          selectRegion(opening.regionId, opening.unitId);
        }
      }
    },
    [clearPlan, selectRegion, closePopover, writeOrdersDocument]
  );

  /** Every shipped ruleset, parsed; read once, and again only after a failed read. */
  const readShippedIndexes = useCallback(() => {
    shippedIndexes.current ??= readShippedRulesets(
      fetchRulesetText,
      RULESETS.map((ruleset) => ruleset.id)
    ).catch((error: unknown) => {
      shippedIndexes.current = null;
      throw error;
    });
    return shippedIndexes.current;
  }, []);

  /**
   * Checks reports just opened against the game's ruleset (ah-fdmb), and opens the check dialog
   * when any of them names something it does not define. `then` is a batch's Import summary, shown
   * once the check has nothing to say or its dialog closes.
   *
   * Only a report's first opening is checked: each is marked as checked here, whatever the player
   * then does, and a marked report is passed over. The check never fails an import - a ruleset that
   * cannot be fetched, or a game on one this build does not ship, is simply not checked.
   */
  const checkOpened = useCallback(
    async (reports: readonly OpenedReport[], then: ImportSummary | null) => {
      const showThen = () => {
        if (!then) {
          return;
        }
        // While a check is up, a batch's summary waits behind it rather than landing under it.
        const open = reportCheckNow.current;
        if (open) {
          setReportCheck({ ...open, then: [...open.then, then] });
        } else if (importSummaryNow.current) {
          queuedSummaries.current = [...queuedSummaries.current, then];
        } else {
          setImportSummary(then);
        }
      };
      if (!game) {
        showThen();
        return;
      }
      const gameId = game.manifest.metadata.gameId;
      const storage = optionalMarkStorage();
      const seen = checkedKeys(storage, gameId);
      const fresh = reports.filter((opened) => {
        const key = openedReportKey(opened.report);
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
      const freshKeys = fresh.map((opened) => openedReportKey(opened.report));
      // Marked before anything is awaited, so two imports racing each other cannot both warn.
      markChecked(storage, gameId, freshKeys);
      if (fresh.length === 0) {
        showThen();
        return;
      }
      let indexes: Map<string, GameDataIndex>;
      try {
        indexes = await readShippedIndexes();
      } catch {
        // Not checked, so not its first opening yet: the mark comes off, and the import stands.
        unmarkChecked(storage, gameId, freshKeys);
        showThen();
        return;
      }
      // Several reports opened while a check is up are one import, as a batch is: they join it, and
      // a change checks all of them again.
      const open = reportCheckNow.current;
      const together = [...(open?.reports ?? []), ...fresh];
      // The game's ruleset now, not when this callback was built: a history fetch holds on to the
      // `loadReport` of the render where Fetch was pressed, and the dialog may have changed it since.
      const rulesetId = gameRulesetNow.current ?? game.manifest.metadata.rulesetId;
      const check = checkOpenedReports(together, rulesetId, indexes);
      if (check === null) {
        // A game on a ruleset this build does not ship: nothing to check against.
        unmarkChecked(storage, gameId, freshKeys);
        showThen();
        return;
      }
      if (check.affected.length > 0) {
        setReportCheck({
          check,
          reports: together,
          then: [...(open?.then ?? []), ...(then ? [then] : [])],
          opening: open?.opening ?? (reportCheckOpenings.current += 1)
        });
        return;
      }
      showThen();
    },
    [game, readShippedIndexes, setReportCheck]
  );

  /**
   * Puts a parsed report on screen and files it in the game.
   *
   * Split out of `loadReport` so that the direct path and the path through the foreign-report
   * prompt run identical code: a report the player reached by pressing "Switch faction" must land
   * exactly as one they simply opened. Deliberately does not depend on `parsed` - only the routing
   * above needs to know what is already loaded, and putting it here would rebuild this callback
   * every time a report is opened.
   *
   * Nothing is shown until `loadTurn` has read everything - the commit, the remembered map, the
   * saved orders - so a failure here leaves the *previous* turn on screen instead of a report set
   * over an empty map (2026-08-15, ah-k6i.5).
   */
  const applyReport = useCallback(
    (
      report: ParsedReport,
      text: string,
      fileName: string,
      /**
       * The map to show it against, when the caller has already committed this turn.
       *
       * A batch has: it walked the turn in and merged that turn's allies on top of it. Committing
       * again here would undo the second half of that - a commit rewrites the turn's sightings from
       * the own report alone, so every hex the ally contributed to and the viewer also stood in
       * would lose the ally's account of it, while the "+1 merged" chip went on claiming it.
       */
      committed?: MemoryOutcome
    ) =>
      runReported(
        async () => {
          const settledRuleset = await rulesetForThisLoad();
          return {
            settledRuleset,
            loaded: await loadTurn(
              client,
              game,
              report,
              text,
              rulesetTextOf(settledRuleset),
              new Date().toISOString(),
              committed
            )
          };
        },
        (message) => setStatus(failedStatus(message)),
        { prefix: `could not read ${fileName}` }
      ).then((outcome) => {
        if (outcome) {
          applyLoadedTurn(outcome.loaded, outcome.settledRuleset);
        }
        // Whether the turn actually reached the screen. `runReported` catches, so a failure
        // resolves here like a success - and `loadReport`'s `viewerRef` must not advance on one.
        return outcome !== undefined;
      }),
    [client, game, rulesetForThisLoad, applyLoadedTurn]
  );

  /**
   * Commits an older report to the game's stored turn history and refreshes the remembered map.
   *
   * gh-208: an older report - own or foreign - must never become the working turn, but it is still
   * committed so the turn-comparison feature (ah-jg6.3/4) can read it later. Never touches
   * `setParsed`, `setRawReport`, `setOrdersDocument`, `setSave`, `clearPlan`, `setRoute`,
   * `setComparison`, `closePopover` or `selectRegion` - the turn on screen has not changed. It
   * does refresh the remembered map, so historical map entries become reachable without replacing
   * the current report.
   * Its own rejection is reported by the enclosing `loadReport`, with the file name.
   */
  const storeReportOnly = useCallback(
    async (report: ParsedReport, text: string, currentTurn: number) => {
      if (!game) {
        // Should not be reachable - a report cannot be imported at all without an open game - but
        // claiming success here would tell the player a turn is stored when nothing was written.
        setStatus(failedStatus("there is no open game to store it in"));
        return false;
      }
      const settledRuleset = rulesetTextOf(await rulesetForThisLoad());
      const now = new Date().toISOString();
      const stored = await storeOlderTurnAndRefresh(
        client,
        game,
        report,
        text,
        settledRuleset,
        now,
        currentTurn,
        { factionId: parsed?.header.factionId ?? null, rawReport }
      );
      setMemory({ remembered: stored.remembered, knownMap: stored.knownMap });
      setMergedReports(stored.merged);
      setStatus(stored.status);
      return true;
    },
    [client, game, parsed, rawReport, rulesetForThisLoad]
  );

  /**
   * What is stored for this game right now, for a mage sheet about to be judged.
   *
   * Loads the cache first when it is not the game's yet, and refuses outright when it still cannot
   * be read: judging a sheet against rows that failed to load would silently let an older sheet
   * overwrite newer mages.
   */
  const heldMagesFor = useCallback(
    async (source: ReportImportSource): Promise<AlliedMageRecord[]> => {
      if (source.kind !== "mageSheet" || game === null) {
        return alliedMages;
      }
      // The store's own contract is `gameId` as well as `status`: rows for another game are stale
      // and are not read. The mount effect makes a ready-but-wrong-game window hard to reach, but
      // the guard says the invariant rather than relying on effect ordering to keep it.
      const cache = useAlliedMagesStore.getState();
      if (cache.status !== "ready" || cache.gameId !== game.manifest.metadata.gameId) {
        await useAlliedMagesStore.getState().load(client, game);
      }
      const state = useAlliedMagesStore.getState();
      if (state.status !== "ready") {
        throw new Error("the mages you already hold could not be read");
      }
      return state.mages;
    },
    [client, game, alliedMages]
  );

  /**
   * Takes an ally's mage sheet in: its mages are stored, and nothing else on screen moves.
   *
   * Stored *before* any question is asked about the mages it leaves out, which is what the mockup
   * draws: the sheet is already in, and only the mages it left out are still undecided.
   */
  const takeInMageSheet = useCallback(
    async (pending: PendingMageSheet) => {
      // `game` is non-null: `MAGE_SHEET_NEEDS_A_GAME` refused the sheet otherwise.
      const openGame = game as OpenedGame;
      // The store's own rows rather than the subscribed value: `heldMagesFor` has just made sure
      // they are the game's, and this must see exactly what the route was judged against.
      const missing = missingFromSheet(
        useAlliedMagesStore.getState().mages,
        pending.factionId,
        pending.mages
      );
      await useAlliedMagesStore
        .getState()
        .takeIn(client, openGame, mageSheetRows(pending, new Date().toISOString()));

      const outcome = {
        factionLabel: pending.factionLabel,
        turnNumber: pending.turnNumber,
        taken: pending.mages.length,
        // Only a sheet this one is actually newer than: a corrected re-send for the turn already
        // held would otherwise say it replaced turn 23 while being turn 23 itself.
        replacedTurn: pending.heldTurn !== null && pending.heldTurn < pending.turnNumber
          ? pending.heldTurn
          : null
      };
      if (missing.length === 0) {
        setStatus(noticeStatus(mageSheetStatus({ ...outcome, leftovers: { kind: "none" } })));
        return;
      }
      // The one question a sheet ever asks, and it is asked once for the whole group. A player who
      // closes the window instead of answering has kept them, and the next sheet asks again - which
      // is what keeps staleness from accumulating unnoticed.
      dispatchFileQuestion({
        type: "opened",
        question: {
          kind: "missing-mages",
          pending: {
            factionLabel: pending.factionLabel,
            sheetTurn: pending.turnNumber,
            taken: pending.mages.length,
            missing
          }
        }
      });
    },
    [client, game]
  );

  /**
   * Reads a report in, whatever route it takes. Resolves to what it did with it, or `undefined`
   * when `runReported` caught a failure - which is what lets a caller fetching several turns tell
   * a stored turn from a refused one.
   */
  /**
   * What is on screen, as `loadReport` routes against - kept in step with `parsed`, and set the
   * moment a load succeeds rather than waiting for the render that follows it.
   *
   * Several reports are loaded back to back inside one action now: a Fetch that brings this turn's
   * report and then every earlier turn the world holds. `parsed` does not change until React has
   * re-rendered, so routing the second report against it decides against what was on screen
   * *before* the first - and an earlier turn that should have been stored takes the screen instead
   * (caught by `newage-fetch.spec.ts`'s bulk walk, which ended showing turn 71 rather than 72).
   */
  const viewerRef = useRef<ParsedReport | null>(parsed);
  useEffect(() => {
    viewerRef.current = parsed;
  }, [parsed]);

  const loadReport = useCallback(
    (
      text: string,
      fileName: string,
      /**
       * `historyOnly`: a report that would take the screen is stored for history instead - the
       * earlier turns of a New Age run that is holding its newest turn for a question (ah-1y7yi).
       */
      { historyOnly = false }: { historyOnly?: boolean } = {}
    ): Promise<ReportLoadOutcome | undefined> =>
      runReported<ReportLoadOutcome | undefined>(
        async () => {
          // Whatever was being written belongs to the turn that is about to be replaced. Saved
          // before anything else, because the state below is what tells the flush which draft it is.
          await flush();

          // Classified when the ruleset is to hand, so a unit's men are counted rather than guessed.
          // Without it every unit reads as an estimate, including the single-race majority where the
          // leading-group figure is exactly right.
          const report = await parseReport(text);

          // The shell's own map answers "new to your map", so the prompt can say how much of the
          // file is worth adding before the player commits, with no second call into the core.
          const source = classifyReportImport(report, text);

          // A sheet is judged against what is *stored*, so the cache has to be the game's before
          // the question "is this older than one I hold?" can be asked at all. `alliedMages` is
          // empty while the store is idle, loading or in error, and a sheet judged against that
          // empty answer would overwrite newer stored mages by key - the exact case the
          // older-than-you-hold refusal exists to prevent. Only a mage sheet pays for this.
          const held = await heldMagesFor(source);

          const viewer = viewerRef.current;
          const routed = routeReport(
            viewer,
            source,
            fileName,
            new Set(model.hexes.map((hex) => hex.regionId)),
            {
              viewerFactionId: viewer?.header.factionId ?? null,
              hasGame: game !== null,
              heldTurnByFaction: heldTurnsByFaction(held)
            }
          );
          const route = historyOnly
            ? historyOnlyRoute(routed, viewer?.header.turnNumber ?? null)
            : routed;

          if (route.kind === "reject") {
            // Thrown rather than reported here, so `runReported`'s `could not read <file>: …`
            // prefix and red status apply exactly as they do to a file that would not parse.
            throw new Error(route.reason);
          }

          if (route.kind === "mageSheet") {
            // Taken in with no question, which is what the family agreed: nothing on screen moves
            // when a sheet arrives, so there is nothing to be startled by and nothing to undo.
            await takeInMageSheet(route.pending);
            return "mageSheet";
          }

          if (route.kind === "mapExport") {
            // A map is added, never opened, so the load stops here exactly as `ask` does - and it
            // replaces whichever question was already up, because only one is ever on screen.
            dispatchFileQuestion({ type: "opened", question: { kind: "map-export", pending: route.pending } });
            return "mapExport";
          }

          if (route.kind === "ask") {
            // The question is asked and the load stops here. `busy` is released by `runReported`'s
            // `finally`, because it disables the button that opened this file and a prompt the
            // player cannot answer would be worse than no prompt. A second file dropped while this
            // is up simply replaces the question rather than queueing behind it.
            dispatchFileQuestion({ type: "opened", question: { kind: "foreign-report", pending: route.pending } });
            return "asked";
          }

          if (route.kind === "storeOnly") {
            await storeReportOnly(report, text, route.currentTurn);
            void checkOpened([{ fileName, report }], null);
            return "stored";
          }

          const applied = await applyReport(report, text, fileName);
          if (applied) {
            // Only once it is actually on screen, and before the render that follows: a second
            // report loaded in the same action routes against this one rather than against
            // whatever the last render saw. An apply that failed leaves `parsed` alone, so the
            // ref must be left alone too.
            viewerRef.current = report;
            void checkOpened([{ fileName, report }], null);
            return "loaded";
          }
          // `applyReport` said why in red; nothing reached the screen, so a caller must not claim
          // it did - neither the fetch's green line nor the assistant's answer (ah-9vmbx.3).
          return undefined;
        },
        (message) => setStatus(failedStatus(message)),
        { busy: setBusy, prefix: `could not read ${fileName}` }
      ),
    // The ruleset is not a dependency and must not be: `parseReport` waits for it and reads it
    // through refs (`parserWaitingForRuleset`), so the callback never closes over a null ruleset
    // and never has to be rebuilt when one arrives. `client` goes the same way - `parseReport` is
    // memoised on it, so listing it here would be listing it twice.
    // `game` is the one entry here that changes a *decision* rather than a closure: `game !== null`
    // is `hasGame` in the routing call above, so without it a report could be routed against
    // whether a game was open at the render this callback was last built on.
    // What is on screen is read through `viewerRef` rather than closed over, for the reason that
    // ref states. `model` stays a dependency and is read from the closure: it is used only to
    // count how much of a *map export* is new, and a map export arrives one file at a time from a
    // drop or the import button - never inside a multi-turn run, which is the only thing that
    // loads several reports before a render.
    [
      model,
      heldMagesFor,
      applyReport,
      storeReportOnly,
      takeInMageSheet,
      flush,
      game,
      parseReport,
      checkOpened
    ]
  );

  /**
   * Discards the mages the sheet left out - the default, and what Escape does.
   *
   * The sheet itself is already stored, so nothing here is undone by a failure: only the discard
   * can fail, and it is reported with no `could not read` prefix because nothing is being read.
   */
  const discardMissingMages = useCallback(() => {
    const pending = pendingMissingMages;
    if (!pending) {
      return;
    }
    dispatchFileQuestion({ type: "closed" });
    void runReported(
      async () => {
        await useAlliedMagesStore
          .getState()
          .discard(client, game as OpenedGame, pending.missing.map(keyOf));
        setStatus(
          noticeStatus(
            mageSheetStatus({
              factionLabel: pending.factionLabel,
              turnNumber: pending.sheetTurn,
              taken: pending.taken,
              // Not read: `mageSheetStatus` names the sheet it replaced only when the arriving
              // sheet left nothing out, and this line is about what it did leave out.
              replacedTurn: null,
              leftovers: { kind: "discarded", count: pending.missing.length }
            })
          )
        );
      },
      (message) => setStatus(failedStatus(message)),
      { busy: setBusy }
    );
  }, [client, game, pendingMissingMages]);

  /** Keeps them, marked stale. Writes nothing at all: they are already stored. */
  const keepMissingMages = useCallback(() => {
    const pending = pendingMissingMages;
    if (!pending) {
      return;
    }
    dispatchFileQuestion({ type: "closed" });
    setStatus(
      noticeStatus(
        mageSheetStatus({
          factionLabel: pending.factionLabel,
          turnNumber: pending.sheetTurn,
          taken: pending.taken,
          replacedTurn: null,
          leftovers: {
            kind: "kept",
            count: pending.missing.length,
            fromTurn: sharedSheetTurn(pending.missing)
          }
        })
      )
    );
  }, [pendingMissingMages]);

  /** Opens the pending report as its own faction: today's behaviour, chosen rather than assumed. */
  const switchFaction = useCallback(() => {
    const pending = pendingLoad;
    if (!pending) {
      return;
    }
    dispatchFileQuestion({ type: "closed" });
    void runReported(
      () => applyReport(pending.report, pending.text, pending.fileName),
      (message) => setStatus(failedStatus(message)),
      { busy: setBusy }
    ).then((applied) => {
      if (applied) {
        void checkOpened([{ fileName: pending.fileName, report: pending.report }], null);
      }
    });
  }, [pendingLoad, applyReport, checkOpened]);

  /**
   * Folds the pending report into the map and leaves everything else exactly as it is.
   *
   * Deliberately calls none of `setParsed`, `setRawReport`, `setOrdersDocument`, `setSave`,
   * `clearPlan`, `setRoute` or `selectRegion`. The turn on screen has not changed - that is the
   * whole of the difference between merging and switching - so the orders being written, the route
   * being planned and the hex being looked at all stay where the player left them. It will be
   * tempting to make this look more like `applyReport`; that temptation is the bug.
   */
  const mergeReport = useCallback(() => {
    const pending = pendingLoad;
    if (!pending || !pending.canMerge || !game || pending.viewer.turnNumber === null) {
      return;
    }
    dispatchFileQuestion({ type: "closed" });
    void runReported(
      async () => {
        const outcome = await mergeTurn(
          client,
          game,
          pending.viewer.factionId,
          pending.viewer.turnNumber as number,
          pending.text,
          rulesetText,
          new Date().toISOString(),
          rawReport
        );
        setMemory({ remembered: outcome.remembered, knownMap: outcome.knownMap });
        setMergedReports(outcome.merged);
        setStatus(
          outcome.warning !== null ? warningStatus(outcome.warning) : noticeStatus(describeMerge(outcome.result))
        );
        void checkOpened([{ fileName: pending.fileName, report: pending.report }], null);
      },
      (message) => setStatus(failedStatus(message)),
      { busy: setBusy, prefix: `could not merge ${pending.fileName}` }
    );
  }, [pendingLoad, client, game, rulesetText, rawReport, checkOpened]);

  /**
   * Adds the pending map export's hexes to the player's map, and changes nothing else.
   *
   * The same restraint `mergeReport` shows, and for a stronger reason: this file is not a turn at
   * all. None of `setParsed`, `setRawReport`, `setOrdersDocument`, `setSave`, `clearPlan`,
   * `setRoute` or `selectRegion` is called - the turn on screen, the orders being written and the
   * hex being looked at all stay exactly where the player left them. The core recognises the file
   * as a map export and merges each hex at the turn it was actually seen.
   */
  const addMapExport = useCallback(() => {
    const pending = pendingMapExport;
    if (!pending || !game) {
      return;
    }
    dispatchFileQuestion({ type: "closed" });
    void runReported(
      async () => {
        const outcome = await mergeTurn(
          client,
          game,
          pending.viewer.factionId,
          pending.viewer.turnNumber,
          pending.text,
          rulesetText,
          new Date().toISOString(),
          rawReport
        );
        setMemory({ remembered: outcome.remembered, knownMap: outcome.knownMap });
        setMergedReports(outcome.merged);
        // `levelClause` already answers "" on the surface, so the status names a level only when
        // what landed is somewhere the player is not looking.
        // `null` when the file's hexes are not all on one level, which an AtlaClient map need not
        // be: naming the first region's level would name one most of them were not on.
        const levelPhrase =
          pending.level === null
            ? ""
            : levelClause(model.levels, pending.level).replace(/^, /, "");
        setStatus(
          outcome.warning !== null
            ? warningStatus(outcome.warning)
            : noticeStatus(describeMapExportAdded(outcome.result.newRegionCount, levelPhrase))
        );
      },
      (message) => setStatus(failedStatus(message)),
      { busy: setBusy, prefix: `could not add ${pending.fileName} to your map` }
    );
  }, [pendingMapExport, client, game, rulesetText, rawReport, model.levels]);

  /**
   * Decides what an orders file dropped on the Import target should do: refuse it outright, or hold
   * it for the player to confirm.
   *
   * Called before any report parse - `importReports` sniffs the file's first line and routes here
   * instead of `loadReport` the moment it recognises `#atlantis`, so an orders file never reaches
   * `client.parseReportClassified` at all.
   */
  const chooseOrdersImport = useCallback(
    (text: string, fileName: string) => {
      const route = routeOrdersImport({ game, parsed }, text, fileName, ordersDocument);
      if (route.kind === "refuse") {
        setStatus(failedStatus(route.message));
        return;
      }
      // The one question a file drop can raise, whichever kind of file it turns out to be - this
      // one replaces a foreign-report or map-export question left open exactly as a second report
      // replaces it.
      dispatchFileQuestion({ type: "opened", question: { kind: "orders-import", pending: route.pending } });
    },
    [game, parsed, ordersDocument]
  );

  /**
   * Imports everything the player chose, in the order the turns say rather than the order they came.
   *
   * One file is still one file: it goes to `loadReport`, keeps the question that guards a change of
   * faction and the store-only rule that keeps an older turn off the screen, and reports itself
   * through the status line. A selection of two or more is a different act, and gets none of those
   * questions - twenty modals is not a workflow. `reportBatch` decides what happens to each file
   * instead, and the summary dialog is where the player finds out what that was.
   *
   * The map is read back once, at the end. Reading it after every commit is what makes a run of
   * turns slow, and twenty-nine of those reads are of a map nobody ever sees.
   */
  const runBatch = useCallback(
    (batch: PreparedBatch, viewerFactionId: string | null) =>
      runReported(
        async () => {
          if (!game) {
            // Unreachable - a batch cannot be prepared without an open game.
            return;
          }

          const walk = await walkBatch(
            client,
            game,
            batch,
            viewerFactionId,
            parsed?.header.turnNumber ?? null,
            rulesetText,
            () => new Date().toISOString(),
            (done, total) => setImportProgress({ done, total })
          );

          // The walk wrote allied mages straight through the client, so the cache the header
          // renders from is behind storage. Reloaded rather than reconstructed: storage is the
          // truth, and the walk's own in-memory tally was built for its refusals, not the screen.
          if (batchTouchedMageSheets(walk)) {
            await useAlliedMagesStore.getState().load(client, game);
          }

          const finish = batchFinish(walk, viewerFactionId);
          if (finish.kind === "apply-turn") {
            const finishMemory = await readMemory(
              client,
              game,
              finish.factionId,
              finish.step.turnNumber,
              finish.source.text,
              rulesetText
            );
            await applyReport(
              finish.source.report,
              finish.source.text,
              finish.step.fileName,
              finishMemory
            );
          } else if (finish.kind === "grow-map") {
            const grownMemory = await readMemory(
              client,
              game,
              finish.factionId,
              parsed?.header.turnNumber ?? null,
              rawReport,
              rulesetText
            );
            setMemory({ remembered: grownMemory.remembered, knownMap: grownMemory.knownMap });
            setMergedReports(grownMemory.merged);
          }

          // The ruleset check comes first, and the summary follows when it closes (ah-fdmb).
          const opened = walk.landed.flatMap((step): OpenedReport[] => {
            const source = batch.candidates[step.index]?.source;
            return (step.kind === "import" || step.kind === "merge") && source?.kind === "report"
              ? [{ fileName: step.fileName, report: source.report }]
              : [];
          });
          void checkOpened(opened, batchSummary(walk, walk.finish?.source.report ?? parsed));
        },
        (message) => setStatus(failedStatus(message)),
        {
          busy: (busy) => {
            setBusy(busy);
            if (!busy) {
              setImportProgress(null);
            }
          }
        }
      ),
    [client, rulesetText, parsed, game, applyReport, rawReport, checkOpened]
  );

  /**
   * Imports everything the player chose, asking first only when the headers cannot say whose it is.
   *
   * Reading and parsing happen here, before anything is written, because the question below needs
   * every header to ask itself - and because a file that will not parse should cost the batch that
   * file and nothing else.
   */
  const importReports = useCallback(
    // Timed whole for the performance panel: reading, parsing, merging and saving, as a player waits.
    (files: File[]) => timedAsync("import reports", async () => {
      const route = routeFileImport(files);
      if (route.kind === "single") {
        const only = route.file;
        try {
          const text = await only.text();
          // Sniffed before any report parse: an orders file fed to `parseReportClassified` fails in
          // a way that reads nothing like what actually went wrong. Only on the single-file path -
          // a batch is a run of turns, and an orders file among them is not a case this bead covers.
          if (isOrdersFile(text)) {
            chooseOrdersImport(text, only.name);
          } else {
            await loadReport(text, only.name);
          }
        } catch (error) {
          // `loadReport` answers for everything it does; this is the read that happens before it,
          // for a file that has gone away between being chosen and being opened.
          setStatus(failedStatus(`could not read ${only.name}: ${describeError(error)}`));
        }
        return;
      }

      setImportProgress({ done: 0, total: files.length });
      // Whatever was being written belongs to the turn that is about to be replaced. Saved first,
      // exactly as a single report saves it. Reaching the `catch` below means the draft could not
      // be saved, not that a report would not parse - an unreadable file is caught per file inside
      // `prepareBatch`. Nothing has been written then, and the batch is abandoned rather than run:
      // whatever the player was writing is still only in the editor.
      const batch = await runReported(
        async () => {
          await flush();
          return prepareBatch(files, parseReport);
        },
        (message) => setStatus(failedStatus(message)),
        {
          busy: (busy) => {
            setBusy(busy);
            if (!busy) {
              setImportProgress(null);
            }
          },
          prefix: "could not start the import"
        }
      );
      if (!batch) {
        return;
      }

      const choice = chooseViewerFaction(parsed?.header.factionId ?? null, batch.candidates);
      if (choice.kind === "ask") {
        // Held rather than run. Nothing has been written yet, so cancelling costs the player only
        // the reading - and the files are kept parsed so answering does not re-read them.
        setPendingBatch({ batch, options: viewerFactionOptions(batch, choice.factionIds) });
        return;
      }

      await runBatch(batch, choice.factionId);
    }),
    // Neither `client` nor `ruleset` is read here: both are reached through `parseReport`, which
    // is memoised on the client and waits for the ruleset through refs.
    [parsed, loadReport, flush, runBatch, chooseOrdersImport, parseReport]
  );

  // The ruleset is a served file rather than something compiled in, so a movement value can be
  // corrected by editing it and reloading. Which file is the open game's business: a game records
  // the ruleset it is played under, and two games on different servers do not share movement costs.
  // Its absence is not fatal: everything except the planner works without it.
  //
  // Three states rather than a nullable string. "Still arriving" and "not coming" used to look
  // identical, and a report opened during the fetch was quietly parsed unclassified - which makes
  // every unit's man-count an estimate, including the single-race majority where the leading-group
  // figure is exactly right. Nothing said so.
  //
  // Keyed on the game and ruleset ids, plus `gameEpoch`, rather than on `game` itself (ah-lkw): a
  // rename hands the shell a fresh `game` object too, and keying on identity alone would refetch
  // and flash "loading" for a change the ruleset file has nothing to do with. `gameEpoch` is what
  // still catches a `replace` import, which keeps the same game id and may keep the same ruleset
  // id while swapping out everything else - see the epoch's own comment by its `useState`.
  useEffect(() => {
    if (!game) {
      setRuleset({ status: "unavailable" });
      rulesetSettled.current = Promise.resolve({ status: "unavailable" });
      return undefined;
    }
    const rulesetId = game.manifest.metadata.rulesetId;

    let cancelled = false;
    setRuleset({ status: "loading" });
    // Assigned before anything is awaited, so a load starting a millisecond later waits on this
    // fetch rather than on the previous game's already-resolved promise.
    let settle: (state: RulesetState) => void = () => undefined;
    rulesetSettled.current = new Promise<RulesetState>((resolve) => {
      settle = resolve;
    });
    void Promise.resolve()
      .then(() => fetch(rulesetUrlFor(rulesetId)))
      .then((response) => (response.ok ? response.text() : null))
      .then((text) => {
        const state: RulesetState =
          text === null ? { status: "unavailable" } : { status: "ready", text };
        // Settled before the state is set, and with the state itself: a load waiting on this must
        // not be handed the shell's copy, which is one render behind at this instant.
        settle(state);
        if (!cancelled) {
          setRuleset(state);
        }
      })
      .catch(() => {
        settle({ status: "unavailable" });
        if (!cancelled) {
          setRuleset({ status: "unavailable" });
        }
      });
    return () => {
      cancelled = true;
    };
  // Keyed on the ruleset id rather than on `game` on purpose (ah-lkw, see above): a rename would
  // refetch and flash 'loading' for a change the ruleset file has nothing to do with.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openGameId, game?.manifest.metadata.rulesetId, gameEpoch]);

  useEffect(() => {
    let cancelled = false;
    if (rulesetText === null) {
      return () => {
        cancelled = true;
      };
    }
    void Promise.resolve()
      .then(() => client.orderCommands(rulesetText))
      .then((commands) => {
        if (!cancelled) {
          setOrderCommandsFor({ rulesetText, commands });
        }
      })
      .catch(() => {
        // Completion is a convenience; the editor works without it.
      });
    return () => {
      cancelled = true;
    };
  }, [client, rulesetText]);

  useEffect(() => {
    let cancelled = false;
    // Cleared first: the words are the open ruleset's, so holding the previous one's while the
    // new call is in flight would uppercase against a catalogue that is no longer on screen.
    setOrderVocabulary([]);
    if (rulesetText === null) {
      return () => {
        cancelled = true;
      };
    }
    void Promise.resolve()
      .then(() => client.orderVocabulary(rulesetText))
      .then((words) => {
        if (!cancelled) {
          setOrderVocabulary(words);
        }
      })
      .catch(() => {
        // Uppercasing is a convenience; the editor works without it.
      });
    return () => {
      cancelled = true;
    };
  }, [client, rulesetText]);

  /**
   * Where the caret is, asked once per keystroke however many completion sources want to know.
   *
   * The three sources ask about the same caret on the same keystroke, and the core would answer
   * three times identically; one entry is all the cache needs, since the next keystroke changes the
   * prefix and kills the old answer. The key carries the ruleset, the report and the unit as well
   * as the prefix: the same prefix typed in another unit's block, or after the ruleset loads, has a
   * different answer, and a prefix-only key would serve the stale one (ah-vfq). The parts are
   * compared one by one rather than joined into a key: `rawReport` is a whole turn's text, and
   * concatenating it on every keystroke would copy it on every keystroke.
   *
   * A failed core call becomes a `nowhere` answer, which is how the popup stays silent rather than
   * opening empty - the silence `orderCompletion.ts` used to arrange with its own `.catch`.
   */
  const lastCaret = useRef<{
    linePrefix: string;
    rulesetText: string | null;
    rawReport: string | null;
    unitId: string | null;
    answer: Promise<CaretCompletions>;
  } | null>(null);
  const caretCompletions = useCallback<CaretLookup>(
    (linePrefix) => {
      const unitId = unit?.unitId ?? null;
      const report = rawReport || null;
      if (rulesetText === null) {
        return Promise.resolve({
          position: "nowhere",
          wordStart: linePrefix.length,
          word: "",
          options: [],
          endingCommands: []
        });
      }
      const hit = lastCaret.current;
      if (
        hit &&
        hit.linePrefix === linePrefix &&
        hit.rulesetText === rulesetText &&
        hit.rawReport === report &&
        hit.unitId === unitId
      ) {
        return hit.answer;
      }
      const answer = client
        .completionsAtCaret(linePrefix, rulesetText, report, unitId)
        .catch<CaretCompletions>(() => ({
          position: "nowhere",
          wordStart: linePrefix.length,
          word: "",
          options: [],
          endingCommands: []
        }));
      lastCaret.current = { linePrefix, rulesetText, rawReport: report, unitId, answer };
      return answer;
    },
    [client, rulesetText, rawReport, unit]
  );

  /**
   * Keeps the hex notes store in step with the open game (ah-o1t): loads its notes when a game
   * opens, clears them when it closes. Its own effect rather than folded into the restore effect
   * below - notes do not depend on the ruleset.
   *
   * Keyed on `openGameId` and `gameEpoch` rather than on `game` itself (ah-lkw): a rename hands
   * the shell a fresh `game` object too, and the notes for a game do not change just because its
   * name did. `gameEpoch` still catches a `replace` import, which swaps out the notes along with
   * everything else under the same game id.
   */
  useEffect(() => {
    if (game) {
      void useHexNotesStore.getState().load(client, game);
    } else {
      useHexNotesStore.getState().clear();
    }
  // Keyed on openGameId and gameEpoch on purpose (see above): a rename hands the shell a fresh
  // `game` under the same id, and the notes it would reload are the same notes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, gameEpoch]);

  /**
   * The same for the Armies store (ah-1mpx.1), keyed the same way and for the same reasons: an
   * Army is scoped to the game and does not change because the game was renamed.
   */
  useEffect(() => {
    if (game) {
      void useArmiesStore.getState().load(client, game);
    } else {
      useArmiesStore.getState().clear();
    }
  // Keyed on openGameId and gameEpoch on purpose (ah-1mpx.1, see above): a rename hands the shell
  // a fresh `game` under the same id, and the armies it would reload are the same armies.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, gameEpoch]);

  /**
   * The same for an ally's shared mages (ah-lyg6.1.2.2), keyed the same way and for the same
   * reason: a stored mage belongs to the game and does not change because the game was renamed.
   */
  useEffect(() => {
    if (game) {
      void useAlliedMagesStore.getState().load(client, game);
    } else {
      useAlliedMagesStore.getState().clear();
    }
  // Keyed on openGameId and gameEpoch on purpose (ah-lyg6.1.2.2, see above): a rename hands the
  // shell a fresh `game` under the same id, and the allied mages reloaded are the same mages.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, gameEpoch]);

  /** And the study plans themselves, keyed the same way and for the same reason. */
  useEffect(() => {
    if (game) {
      void useStudyPlansStore.getState().load(client, game);
    } else {
      useStudyPlansStore.getState().clear();
    }
  // Keyed on openGameId and gameEpoch on purpose (see above): a rename hands the shell a fresh
  // `game` under the same id, and the study plans it would reload are the same plans.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, gameEpoch]);

  /**
   * The same for the recovered battle skills (ah-1mpx.6.2), keyed the same way: they are scoped to
   * the game and do not change because the game was renamed.
   */
  useEffect(() => {
    if (game) {
      void useBattleSkillsStore.getState().scan(client, game);
    } else {
      useBattleSkillsStore.getState().clear();
    }
  // Keyed on openGameId and gameEpoch on purpose (ah-1mpx.6.2, see above): a rename hands the
  // shell a fresh `game` under the same id, and re-running the whole battle-skills scan for it
  // would cost the same answer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, gameEpoch]);

  /**
   * And the same again for what earlier turns proved about hidden resources (ah-tgtp), with
   * `gameData` in the dependencies as well: the verdicts are judged against the catalogue, so a
   * ruleset that arrives after the game must re-scan.
   */
  useEffect(() => {
    if (game) {
      void useResourceMemoryStore.getState().scan(client, game, gameData);
    } else {
      useResourceMemoryStore.getState().clear();
    }
  // Keyed on openGameId, gameEpoch and gameData on purpose (ah-tgtp, see above): a rename hands
  // the shell a fresh `game` under the same id, and re-running the whole resource-memory scan for
  // it would cost the same answer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, gameEpoch, gameData]);

  /**
   * And the same again for where this faction's own turns proved an inner passage comes out
   * (ah-3u7c.2.1), with the ruleset in the dependencies as well: an orders document is read against
   * a world's own comment syntax (ah-g9sf.3), so a ruleset that arrives after the game must
   * re-scan.
   */
  useEffect(() => {
    if (game) {
      void usePassageMemoryStore.getState().scan(client, game, rulesetText);
    } else {
      usePassageMemoryStore.getState().clear();
    }
  // Keyed on openGameId, gameEpoch and rulesetText on purpose, as the pair above are: a rename
  // hands the shell a fresh `game` under the same id, and re-walking the game for it would cost
  // the same answer.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, gameEpoch, rulesetText]);

  /**
   * The turn on screen answered against the one before it, so an import counts at once without
   * walking the whole game again.
   */
  useEffect(() => {
    const turn = parsed?.header.turnNumber;
    if (!game || openGameId === null || !parsed || turn === null || turn === undefined) {
      return;
    }
    void usePassageMemoryStore
      .getState()
      .learnLatest(client, game, parsed, turn, rulesetText);
  }, [client, game, openGameId, parsed, rulesetText]);

  /**
   * Folds the turn on screen into that memory, so a report imported this minute counts at once.
   *
   * Driven off `parsed` rather than hooked into `applyLoadedTurn`, for the reason the battle-roster
   * fold below gives: the restore effect sets `parsed` directly, and that is how a turn appears
   * every time the application is reopened. Racing the scan is safe in both directions - the merge
   * rule keeps whichever verdict has the greater turn.
   */
  useEffect(() => {
    const turn = parsed?.header.turnNumber;
    if (openGameId === null || !parsed || turn === null || turn === undefined) {
      return;
    }
    useResourceMemoryStore.getState().foldIn(openGameId, parsed, turn, gameData);
  }, [openGameId, parsed, gameData]);

  /**
   * Folds the turn on screen into the recovered skills (ah-1mpx.6.2, N1), so a report imported this
   * minute counts without waiting for the game to be reopened.
   *
   * Driven off `rawReport` rather than hooked into `applyLoadedTurn`, for exactly the reason the
   * Armies refresh below gives: `applyLoadedTurn` is not the only way a turn arrives - the restore
   * effect sets `parsed` and `rawReport` directly, and that is how a turn appears every time the
   * application is reopened.
   *
   * Goes through `client.rosterSkills` rather than reading `parsed.battles[].skills` here. The core
   * already owns the projection - report order, attackers before defenders, entries with no skills
   * omitted - and writing it a second time in TypeScript is how the two come to disagree. The cost
   * is one extra parse of a report that was just parsed, which is milliseconds on a path that has
   * already done far more.
   *
   * Racing the scan is safe in both directions: `withRosterSkills` keeps whichever observation has
   * the greater turn, so a scan finishing later cannot undo this, and this cannot undo a scan.
   */
  useEffect(() => {
    const turn = parsed?.header.turnNumber;
    if (openGameId === null || rawReport === "" || turn === null || turn === undefined) {
      return;
    }
    const gameId = openGameId;
    let cancelled = false;
    void (async () => {
      try {
        const entries = await client.rosterSkills(rawReport);
        if (!cancelled) {
          useBattleSkillsStore.getState().foldIn(gameId, entries, turn);
        }
      } catch (error) {
        // Fire and forget, as the Armies refresh is: a turn that loaded correctly must not be
        // rolled back because its rosters could not be re-read.
        console.warn("could not read the turn's battle rosters", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, openGameId, rawReport, parsed?.header.turnNumber]);

  /**
   * Refreshes every Army's remembered units against the turn on screen (ah-1mpx.1).
   *
   * Driven off `parsed` rather than hooked into `applyLoadedTurn`, which is not in fact the only
   * way a turn arrives: the restore effect below sets `parsed` directly, and that is how a turn
   * appears every time the application is reopened - the commonest case of all. A refresh wired
   * only into `applyLoadedTurn` would silently never run there.
   *
   * `refreshFor` is reached through `getState()`, as the effects above reach `load` and `clear`,
   * so this does not re-run when the Armies themselves change and cannot chase its own writes
   * round in a loop. `armiesStatus` is subscribed and in the dependency list on purpose: the load
   * is asynchronous, so the first run can happen while the list is still empty.
   */
  useEffect(() => {
    if (game === null || parsed === null || armiesStatus !== "ready") {
      return;
    }

    void useArmiesStore.getState().refreshFor(client, game, parsed, new Date().toISOString());
  }, [client, game, parsed, armiesStatus]);

  /**
   * Puts back the turn the player was last working on.
   *
   * Everything here was already on disk and none of it was ever read back: opening a game showed an
   * empty workspace over a database holding the turn, the map it accumulated and its orders. This
   * is the half of issue #34 that is not about saving.
   *
   * It waits for the ruleset to settle rather than running as soon as the game opens. `loading` and
   * `unavailable` used to be the same value, so restoring on the first render would parse the
   * report unclassified whenever the fetch had not landed yet - and every unit's man-count would
   * read as an estimate for no reason but timing. Waiting costs a moment; parsing twice to fix it
   * afterwards costs the redundancy issue #28 exists to remove.
   *
   * Keyed on the game and on the ruleset settling, not on `parsed`: this must not re-run when the
   * player then opens a report of their own. Keyed on `openGameId` and `gameEpoch` rather than on
   * `game` itself (ah-lkw): a rename hands the shell a fresh `game` object too, and neither the id
   * nor the database path `restoreLatestTurn` reads off it change because the name did -
   * re-parsing the turn (and the `busy` flip around it, which blurs whatever control has focus)
   * would be pure churn. `gameEpoch` still catches a `replace` import under the same game id.
   */
  useEffect(() => {
    if (!game || ruleset.status === "loading") {
      return undefined;
    }

    let cancelled = false;
    setBusy(true);

    void restoreLatestTurn(client, game, reportParser(client, ruleset), rulesetText)
      .then((restored) => {
        // Before the empty-game return: a game with no turn in it has still opened.
        if (!cancelled) {
          dispatchHeld({ type: "opened", scope: "game" });
        }
        if (cancelled || !restored) {
          return;
        }
        // Whether a turn is already on screen when this lands, read at resolve time. Opening a
        // game clears `parsed`, so this is false on every plain open - and true when the player
        // imported a report while the restore was still waiting on the ruleset fetch, or when a
        // ruleset change re-runs this to re-parse. In both of those the orders on screen are
        // newer than the stored snapshot: the player has been typing while storage stood still,
        // and re-applying the snapshot wiped their words. The turn itself is still applied - a
        // re-parse is the second case's whole purpose.
        const turnAlreadyShowing = displayedTurn.current !== null;
        setParsed(restored.parsed);
        setRawReport(restored.rawReport);
        setMemory({ remembered: restored.remembered, knownMap: restored.knownMap });
        // Whose reports were folded into this turn. Without it a reopened game shows the merged
        // hexes with nothing to say where they came from, which is the question the chip answers.
        setMergedReports(restored.merged);
        if (!turnAlreadyShowing) {
          writeOrdersDocument("external", restored.orders);
          setSave(savedStateFor(restored.ordersSavedAt));
        }

        setStatus(
          restored.warning !== null
            ? warningStatus(restored.warning)
            : routineStatus(`restored turn ${restored.turnNumber}`)
        );

        // Opening on a hex the player has units in, exactly as loading a report does — unless a
        // hex is already selected. This effect also re-runs after a ruleset change re-parse, and
        // yanking the player to the opening hex would make the settings dialog feel like a reload.
        const selected = useWorkspaceStore.getState().selectedRegionId;
        if (selected === null) {
          const opening = openingSelection(restored.parsed);
          if (opening) {
            selectRegion(opening.regionId, opening.unitId);
          }
          return;
        }
        // A hex restored from storage arrives without a unit, because storage holds no unit: the
        // hex is a place on the map and outlives a turn, while a unit id may not survive to the
        // next one. Filling it in here is what stops a reopened game showing a selected hex over
        // an empty unit panel - and it is only ever filled in, never replaced.
        if (useWorkspaceStore.getState().selectedUnit === null) {
          const firstUnit = firstUnitIn(restored.parsed, selected);
          if (firstUnit !== null) {
            // An opening fill-in is not a choice, so it is not remembered (`ah-17t5`).
            selectUnit({ regionId: selected, unitId: firstUnit, arrivingFrom: null }, { remember: false });
          }
        }
      })
      .catch((error: unknown) => {
        // A game whose stored turn will not come back must say so. Silence here is exactly the
        // empty workspace this issue is about, only now with a reason nobody can see.
        if (cancelled) {
          return;
        }
        if (isStorageHeldElsewhere(error)) {
          dispatchHeld({
            type: "blocked",
            scope: error.scope,
            gameId: game.manifest.metadata.gameId,
            gameName: game.manifest.metadata.gameName
          });
          return;
        }
        // A Try again that failed another way must leave its button usable, not stuck disabled.
        dispatchHeld({ type: "retry-failed" });
        setStatus(failedStatus(`the last turn could not be restored: ${describeError(error)}`));
      })
      .finally(() => {
        if (!cancelled) {
          setBusy(false);
        }
      });

    return () => {
      cancelled = true;
    };
  // `game` and `writeOrdersDocument` are omitted on purpose (ah-lkw, see above): keyed on the id,
  // a rename would redo an entire turn restore, with the busy focus-blur around it, for a change
  // of name.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, openGameId, ruleset, rulesetText, selectRegion, selectUnit, gameEpoch]);

  /**
   * Moves the workspace into a game.
   *
   * Everything the previous game put on screen goes with it. A report belongs to the game it was
   * imported into, and leaving one turn's map and orders standing under another game's name would
   * be worse than showing nothing.
   */
  const enterGame = useCallback(
    (opened: OpenedGame) => {
      setGame(opened);
      setGameEpoch((epoch) => epoch + 1);
      setParsed(null);
      setMemory(EMPTY_MEMORY);
      setRawReport("");
      writeOrdersDocument("external", "");
      setStatus(null);
      dispatchHeld({ type: "game-changed" });
      setSave({ kind: "clean" });
      setRoute(null);
      clearPlan();
      // A question raised in the game being left must not be answered into the game being entered:
      // the prompt holds a faction id and a turn that belong to another database entirely. The
      // batch's question carries a whole selection of parsed reports and would write them into
      // whichever game is open when it is answered; the summary describes a game nobody is in.
      dispatchFileQuestion({ type: "closed" });
      setPendingBatch(null);
      setImportSummary(null);
      setMergedReports([]);
      // A game switch closes whatever header popover is open: today the faction/messages/problems
      // flags survived a switch and could pop back uninvited on the next load; closing all is the
      // rule the merged/turn-picker closes above were reaching for.
      setOpenPopover(null);
      // A new game redefines what there is to compare, and the comparison held so far names a
      // turn in the database being left.
      setComparison(null);
      setTurnSummaries([]);
      // The game, the level, the selected hex and the pending viewport all land in one `set` -
      // `openGame` reads the saved record itself, so no render sees a new game over an old view or
      // the reverse (ah-ian). The level is set whether or not one was saved: it is the only part
      // of the view the store keeps across a game switch, so a game with nothing saved would
      // otherwise open on whichever level the game before it was left on.
      openGameInStore(workspaceGameOf(opened), loadSavedView(opened.manifest.metadata.gameId));
    },
    [clearPlan, openGameInStore, writeOrdersDocument]
  );

  /**
   * Every game action runs through here: clears the last error, holds `busy`, reports a failure.
   * Generic so a caller can learn whether its work finished - `renameGame` below needs that to
   * decide whether to close its own edit field.
   */
  const runGameAction = useCallback(
    <T,>(work: () => Promise<T>, prefix?: string) => {
      setGameError(null);
      return runReported(work, setGameError, { busy: setBusy, prefix });
    },
    []
  );

  /** True, having raised the notice, when `error` is another tab holding the saved-games list. */
  const heldGamesList = (error: unknown) => {
    if (isStorageHeldElsewhere(error) && error.scope === "games-list") {
      dispatchHeld({ type: "blocked", scope: "games-list", gameId: null, gameName: null });
      return true;
    }
    return false;
  };

  /** This tab has been asked to let go: save what is typed, then stop. */
  useEffect(
    () =>
      storageStop?.onStop(async (cause) => {
        await flush();
        setStopped(cause);
      }),
    [storageStop, flush]
  );

  /** Reload names the game first, so the tab comes back on it rather than on the newest game. */
  const reloadStopped = useCallback(() => {
    const gameId = game?.manifest.metadata.gameId;
    if (gameId) {
      rememberReopenGame(sessionStorageOrNull(), gameId);
    }
    window.location.reload();
  }, [game]);

  const openGameById = useCallback(
    (gameId: string) =>
      runGameAction(async () => {
        try {
          // Before the workspace lets go of the old game. `enterGame` wipes the document, and
          // whatever was in it belongs to a game the player is walking away from.
          await flush();
          const outcome = await openGameAction(client, gameId, new Date().toISOString());
          enterGame(outcome.opened);
          setGames(outcome.games);
          closePopover("games");
        } catch (error: unknown) {
          if (heldGamesList(error)) {
            return;
          }
          throw error;
        }
      }),
    [client, closePopover, enterGame, flush, runGameAction]
  );

  /**
   * Saves every level's size, the game's one map record (ah-8nfe); the map view and the core
   * derive their shape from it. Resolves `true` once saved, so the editor keeps the player's draft
   * when it was not.
   */
  const changeMapSizes = useCallback(
    async (mapSizes: MapSizes): Promise<boolean> => {
      if (!game) {
        return false;
      }
      const saved = await runGameAction(async () => {
        const edit: ManifestEdit = { kind: "mapSizes", value: mapSizes };
        const manifest = await client.editGameManifest(game.manifest.metadata.gameId, edit);
        setGame({ ...game, manifest });
        updateGameMapSizesInStore(mapSizes);
        setGames(await client.listGames());
        return true;
      });
      return saved === true;
    },
    [client, game, runGameAction, updateGameMapSizesInStore]
  );

  /**
   * What every imported turn of the open game names that `rulesetId` does not define (ah-gicw),
   * asked by Settings' ruleset control before it changes anything.
   */
  const checkRulesetChange = useCallback(
    async (rulesetId: string): Promise<RulesetGaps> => {
      if (!game) {
        throw new Error("no game is open");
      }
      return checkRulesetChangeAction(
        client,
        game,
        rulesetId,
        fetchRulesetText,
        RULESETS.map((ruleset) => ruleset.id)
      );
    },
    [client, game]
  );

  /**
   * Moves the open game to `rulesetId` (ah-gicw). Rejects with the reason when it could not, which
   * Settings' ruleset control shows itself rather than in `gameError`.
   *
   * The reports are read again by the effects keyed on the manifest's ruleset id - the ruleset
   * fetch, then the turn restore - so nothing here re-parses. The map sizes are left alone: a
   * ruleset edit sets only the id (`apply_manifest_edit`, crates/core/src/backup.rs).
   */
  const changeRuleset = useCallback(
    async (rulesetId: string): Promise<void> => {
      if (!game) {
        throw new Error("no game is open");
      }
      // The edit writes the manifest to the same storage a pending draft write may be headed for.
      await flush();
      const result = await changeRulesetAction(client, game, rulesetId);
      if (result === null) {
        return;
      }
      setGame({ ...game, manifest: result.manifest });
      // Before the render that would: a report landing in between is checked against this one.
      gameRulesetNow.current = result.manifest.metadata.rulesetId;
      updateGameRulesetInStore(result.manifest.metadata.rulesetId);
      setGames(result.games);
    },
    [client, game, flush, updateGameRulesetInStore]
  );

  /**
   * Renames the open game. Resolves `true` when the name was saved, `false` when the core refused
   * (the reason is in `gameError`) - the field's own save button reads this to decide whether to
   * close.
   */
  const renameGame = useCallback(
    async (gameName: string): Promise<boolean> => {
      if (!game) {
        return false;
      }
      const done = await runGameAction(async () => {
        // The rename writes the manifest to the same database a pending draft write may still be
        // headed for; flushing first keeps the two from racing, the same as every other action
        // here that touches the game's storage.
        await flush();
        const result = await renameGameAction(client, game, gameName);
        setGame({ ...game, manifest: result.manifest });
        updateGameNameInStore(result.manifest.metadata.gameName);
        setGames(result.games);
        return true;
      });
      return done === true;
    },
    [client, game, flush, runGameAction, updateGameNameInStore]
  );

  const createGame = useCallback(
    (name: string, rulesetId: string, mapSizes?: MapSizes) =>
      runGameAction(async () => {
        try {
          await flush();
          const now = new Date().toISOString();
          const outcome = await createGameAction(client, name, rulesetId, now, mapSizes);
          enterGame(outcome.opened);
          setGames(outcome.games);
          closePopover("games");
        } catch (error: unknown) {
          if (heldGamesList(error)) {
            return;
          }
          throw error;
        }
      }),
    [client, closePopover, enterGame, flush, runGameAction]
  );


  // On startup, reopen the game the player was last in. No games is the ordinary first run, and
  // the gate below answers it.
  //
  // Through `enterGame` like every other way into a game, so the workspace store learns which game
  // is open here too. Setting the local state alone left the store saying `null` while the app
  // displayed a game, and the next panel to read it would have believed the store.
  //
  // A tab that stopped for another tab names its game before reloading, and that game is preferred
  // over the newest. The same sequence is what Try again re-runs when the saved-games list was held.
  const startup = useCallback(
    async (isCancelled: () => boolean) => {
      try {
        const opened = await openStartupGame(
          client,
          new Date().toISOString(),
          takeReopenGame(sessionStorageOrNull())
        );
        if (!isCancelled() && opened) {
          enterGame(opened);
        }
        if (!isCancelled()) {
          setGames(await client.listGames());
          dispatchHeld({ type: "opened", scope: "games-list" });
        }
      } catch (error: unknown) {
        if (!isCancelled()) {
          if (isStorageHeldElsewhere(error)) {
            dispatchHeld({ type: "blocked", scope: error.scope, gameId: null, gameName: null });
          } else {
            dispatchHeld({ type: "retry-failed" });
            setGameError(describeError(error));
          }
        }
      } finally {
        if (!isCancelled()) {
          setGamesLoaded(true);
        }
      }
    },
    [client, enterGame]
  );

  useEffect(() => {
    let cancelled = false;
    void startup(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [startup]);

  /** Tries the held data once more, the same way a normal open reaches it. */
  const tryAgain = useCallback(() => {
    if (heldNotice === null) {
      return;
    }
    dispatchHeld({ type: "retry-started" });
    if (heldNotice.scope === "game") {
      // Re-runs the restore and every per-game loader keyed on the epoch: exactly a normal open.
      setGameEpoch((epoch) => epoch + 1);
    } else {
      void startup(() => false);
    }
  }, [heldNotice, startup]);

  /**
   * Deletes a game and lands the player somewhere.
   *
   * Deleting the game on screen leaves the workspace describing something that no longer exists,
   * so the next most recently opened game takes its place - or the gate does, when that was the
   * last one.
   *
   * Nothing is flushed on the way out. Deleting the open game destroys the database its orders
   * would be written to, and the `enterGame` below would otherwise try to save into it on the way
   * to the next game. Deleting some other game leaves the open document exactly where it was.
   */
  const deleteGame = useCallback(
    (gameId: string): Promise<string | null> =>
      runGameAction(async (): Promise<string | null> => {
        let result;
        try {
          result = await deleteGameAction(
            client,
            gameId,
            game?.manifest.metadata.gameId ?? null,
            new Date().toISOString(),
            () => writer.discard()
          );
        } catch (error: unknown) {
          // Caught here rather than left to `runGameAction`, which would put it in the picker's
          // shared error line: the remove panel reports both its own failures itself (ah-58n.2).
          // Only the call is wrapped: a failure in the state updates below would be reported as
          // "could not be deleted" for a game that is already gone.
          return describeError(error);
        }
        setGames(result.games);
        if (result.closedOpenGame) {
          if (result.opened) {
            enterGame(result.opened);
          } else {
            setGame(null);
            closeGameInStore();
          }
        }
        closePopover("games");
        return null;
        // `runGameAction` resolves `undefined` only when the work threw; the `?? null` below is the
        // type-level tail of that, not a lost message.
      }).then((failure) => failure ?? null),
    [client, closeGameInStore, closePopover, enterGame, game, runGameAction, writer]
  );

  /**
   * Empties a game and keeps it: same id, name and ruleset, nothing else.
   *
   * Nothing is flushed on the way out, for `deleteGame`'s reason: the database the open game's
   * orders would be written to is about to be replaced. `enterGame` on the emptied game is what
   * clears the workspace - the same call `deleteGame` makes when it falls back to another game - so
   * nothing here clears the report, the document or the memory by hand.
   */
  const resetGame = useCallback(
    (gameId: string): Promise<string | null> =>
      runGameAction(async (): Promise<string | null> => {
        let result;
        try {
          result = await resetGameAction(
            client,
            gameId,
            game?.manifest.metadata.gameId ?? null,
            new Date().toISOString(),
            () => writer.discard()
          );
        } catch (error: unknown) {
          return describeError(error);
        }
        setGames(result.games);
        // Only when it was the open one: emptying some other game must not move the player.
        if (result.wasOpenGame) {
          enterGame(result.opened);
        }
        closePopover("games");
        return null;
      }).then((failure) => failure ?? null),
    [client, closePopover, enterGame, game, runGameAction, writer]
  );

  const exportGameBackup = useCallback(
    (gameId: string) =>
      runGameAction(async () => {
        await flush();
        const backup = await client.exportGame(gameId, new Date().toISOString());
        const gameName = games.find((g) => g.metadata.gameId === gameId)?.metadata.gameName ?? gameId;
        const path = await deliverGameBackupExport(saveTextFile, gameName, backup);
        if (path === null) {
          // The player cancelled the native save. Nothing was written, so the picker stays open
          // rather than claiming an export that never happened.
          return;
        }
        closePopover("games");
      }),
    [client, closePopover, flush, games, runGameAction, saveTextFile]
  );

  const importGameBackup = useCallback(
    (file: File, mode: BackupImportMode = "new") =>
      runGameAction(async () => {
        const backupJson = await file.text();
        const now = new Date().toISOString();
        let outcome: GameActionOutcome & { opened: OpenedGame };
        if (mode === "replace") {
          outcome = await replaceGameWithBackup(client, backupJson, game?.manifest.metadata.gameId ?? null, now, {
            flush,
            discardOpenDraft: () => writer.discard()
          });
        } else {
          // Before the workspace lets go of the old game (see openGameById).
          await flush();
          outcome =
            mode === "copy"
              ? await importGameBackupAsCopy(client, backupJson, now)
              : await importGameBackupAction(client, backupJson, now);
        }
        enterGame(outcome.opened);
        setGames(outcome.games);
        closePopover("games");
        setSettingsOpen(false);
      }, `could not import ${file.name}`),
    [client, closePopover, enterGame, flush, game, runGameAction, writer]
  );

  // A destination and a unit are all the planner needs; the answer carries either a route or the
  // reason there is none.
  //
  // `mapJson` is a dependency because the answer is computed against the map: correcting the game's
  // size in Settings while a route is drawn must re-ask, not leave a route planned across the old
  // wrap. It is a string, so this costs nothing on an ordinary render.
  useEffect(() => {
    const destination = planner.destinationId;
    if (!destination || !unit?.own || ruleset.status !== "ready" || !rawReport) {
      return undefined;
    }

    let cancelled = false;
    setPlanning(true);
    void client
      .planRoute(ruleset.text, rawReport, rememberedJson, unit.unitId, destination, mapJson, "")
      .then((answer) => {
        if (!cancelled) {
          setRoute(answer);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setStatus(failedStatus(`could not plan a route: ${describeError(error)}`));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPlanning(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, planner.destinationId, unit, ruleset, rawReport, rememberedJson, mapJson]);

  // A trace answers a question about one unit, so it must not outlive the selection that asked
  // it: without this, unit A's path stays on the map for the debounce-plus-round-trip it takes
  // unit B's own trace to arrive - or forever, when that trace fails.
  const selectedForTrace = unit?.own && cursor !== null ? rowKeyOf(cursor) : null;
  useEffect(() => {
    setOrderTrace(null);
  }, [selectedForTrace]);

  // The selected unit's written movement order, traced across the remembered map as the player
  // types, on the same debounce rhythm as validation. The overlay is advisory, so a trace that
  // fails leaves the last one standing rather than replacing the line with an error. Skipped
  // entirely while the movement layer is off: the answer could not be drawn, and toggling the
  // layer back on re-runs this and asks again.
  useEffect(() => {
    // The whole document goes to the core, not this unit's block: a unit standing aboard a ship
    // writes no order of its own and goes where the hull goes, so the order it travels by may be
    // another unit's (ah-048). The core settles which, once, for the map and the units pane alike.
    if (
      cursor === null ||
      !layers.movement ||
      !unit?.own ||
      !ordersDocument.trim() ||
      ruleset.status !== "ready" ||
      !rawReport
    ) {
      setOrderTrace(null);
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void client
        .traceMoveOrders({
          rulesetJson: ruleset.text,
          rawReport,
          rememberedJson,
          unit: cursor,
          ordersDocument,
          mapJson,
          passagesJson
        })
        .then((answer) => {
          if (!cancelled) {
            setOrderTrace(answer);
          }
        })
        .catch(() => undefined);
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    client,
    unit,
    cursor,
    ordersDocument,
    ruleset,
    rawReport,
    rememberedJson,
    mapJson,
    passagesJson,
    layers.movement
  ]);

  // Validation follows the document, debounced so it does not run on every keystroke. Kept whole
  // rather than counted here: the orders panel shows one unit, and which of these belong to it is a
  // question only the panel can answer - one it answers by line number, which is why the text that
  // was validated is kept alongside the answer rather than thrown away.
  //
  // Cancelled on the way out as well as debounced. Two validations can be in flight at once and
  // there is no promise that they finish in order, so without this an older reply can land last and
  // leave the panel pointing at lines that moved several keystrokes ago.
  useEffect(() => {
    const askedFor: ValidationInputs = {
      ordersDocument,
      rulesetText,
      rawReport,
      advisoryChecks,
      mapJson,
      passagesJson,
      rememberedJson
    };
    if (!ordersDocument) {
      setValidatedFor(askedFor);
      setCheckedFor(askedFor);
      setValidated({
        text: "",
        diagnostics: [],
        silver: [],
        production: NO_PRODUCTION,
        students: NO_STUDENTS,
        faction: NO_FACTION_ORDERS,
        unclaimedSilverUse: null
      });
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void client
        // The ruleset is what lets an item name be checked against the catalogue. It arrives
        // asynchronously, so this effect re-runs when it lands and the item warnings appear then.
        // The report is what the checks beyond syntax read - who holds what, who guards where.
        // It goes across as text, which is what the core keys its cached parse on, so the
        // whole-map pass this runs costs one walk of the orders and no re-parse of the turn.
        // `mapJson` is what the reach check measures a distance across: without it every distance
        // is an upper bound and nothing is refused (`ah-7ale.2.2.1`).
        .validateOrders({
          rawOrders: ordersDocument,
          rulesetJson: rulesetText,
          rawReport: rawReport || null,
          disabledCodes: disabledAdvisoryCodes(advisoryChecks),
          mapJson,
          knownPassagesJson: passagesJson,
          // Where each unit ends the month, so a shipment is measured after the moves (`ah-b6fz`).
          rememberedJson
        })
        .then((result) => {
          if (!cancelled) {
            setValidatedFor(askedFor);
            setCheckedFor(askedFor);
            setValidated({
              text: ordersDocument,
              diagnostics: result.diagnostics,
              silver: result.silver ?? [],
              production: result.production ?? NO_PRODUCTION,
              students: result.students ?? NO_STUDENTS,
              faction: result.faction ?? NO_FACTION_ORDERS,
              unclaimedSilverUse: result.unclaimed_silver ?? null
            });
          }
        })
        // A validation that will not run leaves the last one standing rather than replacing it with
        // an empty verdict. Saying "0 errors" because the check failed is the one answer worse than
        // an answer a few keystrokes old, and validation is advisory in any case - the server has
        // the last word on every order. Without this the rejection is unhandled and the state stays
        // stale anyway, silently. It still counts as finished, for an export waiting on it.
        .catch(() => {
          if (!cancelled) {
            setCheckedFor(askedFor);
          }
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, ordersDocument, rulesetText, rawReport, advisoryChecks, mapJson, passagesJson, rememberedJson]);

  /**
   * What the checks found, hex by hex, for the header chip and the list it opens.
   *
   * Only the findings that belong to a hex. Syntax diagnostics are already counted by the orders
   * panel, against the unit whose line they sit on, and counting them twice under two different
   * headings would read as two separate problems.
   */
  const problemsByHex = useMemo(() => findingsByHex(validated.diagnostics), [validated]);
  // Read against this render's values, so the render that moves the document or a setting already
  // says "pending" - no effect has to run first for the marker to stop claiming "current".
  const validationNow: ValidationInputs = {
    ordersDocument,
    rulesetText,
    rawReport,
    advisoryChecks,
    mapJson,
    passagesJson,
    rememberedJson
  };
  const validation = validationMarker(validatedFor, validationNow);
  // Whether a check of exactly these inputs has finished, answered or not: what an export waits on.
  const checked = validationMarker(checkedFor, validationNow);
  // Errors in all the orders - the status line's "here" plus "elsewhere" - never warnings.
  const ordersErrorCount = useMemo(() => summarizeOrderValidation(validated).errorCount, [validated]);
  // Derived from the loaded report and nothing else: that is what makes it follow a turn switch,
  // come back after a reload, and have nothing to dismiss permanently.
  const unreadable = useMemo<readonly UnreadableLine[]>(
    () => parsed?.unreadableLines ?? [],
    [parsed]
  );

  /**
   * The four sources the header's one chip folds together (ah-30hg.2).
   *
   * `messages` is non-null exactly when a report is loaded, so this is also the test the chip's
   * presence needs: null hides it entirely rather than showing a count of nothing.
   */
  const reportCounts = useMemo<TurnReportCounts | null>(
    () =>
      messages
        ? {
            problems: problemsByHex.reduce((count, hex) => count + hex.findings.length, 0),
            engine: messages.errors.length,
            unreadable: unreadable.length,
            events: messages.events.length
          }
        : null,
    [messages, problemsByHex, unreadable]
  );

  /**
   * Each own unit's silver forecast, by hex and unit (`ah-1wcw.1`).
   *
   * By hex as well as by id (`unitRowKey`, `ah-jw85`): a unit a `FORM 1` creates this month is
   * unique to its hex, not to the turn, so two hexes each holding a `new-1` need two entries a
   * plain unit-id map would merge into one. Through a `Map` rather than a scan of the list,
   * because the units table asks this once per visible row and again for whichever row the
   * pointer rests on.
   */
  const silverByUnit = useMemo(
    () => new Map(validated.silver.map((entry) => [unitRowKey(entry.regionId, entry.unitId), entry])),
    [validated.silver]
  );
  const getSilver = useMemo(
    () => bySetOutHex((unitId, setOutHex) => silverByUnit.get(unitRowKey(setOutHex, unitId)) ?? null),
    [silverByUnit]
  );

  /**
   * The units the silver checks actually name (`ah-1wcw.1`, `ah-fjty`).
   *
   * A hex whose units share is reported against the hex and names no unit, so nothing here
   * carries a warning - which is deliberate: blaming one of several would be as wrong in the
   * table as it is in the Problems panel.
   */
  const silverWarnings = useMemo(
    () => unitsWarnedAboutSilver(validated.diagnostics),
    [validated.diagnostics]
  );
  /**
   * The hexes that deliberate silence leaves warned against the hex alone (`ah-5znb`), so the Silver
   * popup can tell "the sharing covered it" from "the hex is short and nobody is named".
   */
  const silverShortHexes = useMemo(
    () => hexesShortOfSilver(validated.diagnostics),
    [validated.diagnostics]
  );

  /**
   * Every trade route worth making across the known map, for the header's Trade chip (ah-1j5.2).
   *
   * Not debounced and not on a timer, unlike order validation: `rawReport` and `rememberedJson`
   * change only when a report is imported or a turn is restored, a handful of times a session. A
   * failure empties the list rather than raising a status message - this is advice, and the player
   * has not asked for it at the moment it fails.
   */
  const [tradeRoutes, setTradeRoutes] = useState<TradeRoute[]>([]);
  /**
   * The trade route the reader is hovering (or has tabbed to) in the Trade popover, which the map
   * draws an arrow for.
   *
   * Read through `openPopover` below rather than cleared on every dismissal path: a popover can
   * close under the pointer - Escape, a click elsewhere, a row clicked - and a closed popover must
   * never leave an arrow behind or the map framed somewhere the reader did not choose.
   */
  const [hoveredRoute, setHoveredRoute] = useState<TradeRoute | null>(null);
  /**
   * The foreign faction whose dossier is open, and where it was opened from (ah-bu2c).
   *
   * `from` decides how it is drawn, because the two entry points cannot be drawn the same way:
   * from the units table it floats beside the name clicked, and from the attitudes list it takes
   * the place of the faction popover's contents - that popover's body scrolls, so a panel hung
   * inside it would be clipped. See the PR body; the plan sanctioned this fallback.
   */
  const [dossier, setDossier] = useState<
    { factionId: string; from: "attitudes" } | { factionId: string; from: "units"; at: Point } | null
  >(null);
  /**
   * The dossier row the pointer is on, and the one focus is on - held apart because the reader can
   * do both at once, and a pointer leaving a row it shares with focus must not put the ring out
   * while that row is still focused (Copilot, #486).
   */
  const [hoveredFactionHex, setHoveredFactionHex] = useState<string | null>(null);
  const [focusedFactionHex, setFocusedFactionHex] = useState<string | null>(null);
  /** Where the open dossier is on screen, so a peek never lands underneath it (ah-mwqa). */
  const [dossierRect, setDossierRect] = useState<KeepClear | null>(null);
  // Memoised because the map's framing effect depends on this value's identity: a fresh object on
  // every render would re-frame the route on every render, and each framing commits a viewport,
  // which renders again.
  const tradeArrow = useMemo(
    () => (openPopover === "trade" ? arrowFor(hoveredRoute) : null),
    [openPopover, hoveredRoute]
  );
  // A dismissed popover forgets the row it was on. The gate above is what stops a closed popover
  // drawing anything, but on its own it only hides the route: the popover unmounts without the row
  // ever firing `onPointerLeave` or `onBlur`, so reopening Trade would draw and frame the last
  // route hovered with the pointer nowhere near it (Copilot, #398).
  useEffect(() => {
    if (openPopover !== "trade") {
      setHoveredRoute(null);
    }
  }, [openPopover]);

  const openDossier = useMemo(
    () =>
      dossier === null || parsed === null
        ? null
        : dossierFor(
            parsed,
            parsed.header.attitudes ?? null,
            dossier.factionId,
            model.hexes,
            mergedReports
          ),
    [dossier, parsed, model, mergedReports]
  );

  // Memoised and gated on the dossier being open, exactly as `tradeArrow` is: a closed panel must
  // never leave a ring behind.
  /**
   * One ring, two intents (ah-mwqa): a hover is a peek the map returns from, focus is navigation
   * the map stays with. The pointer wins while it is on a row, because it is the more deliberate of
   * the two - a focused row the reader has since pointed somewhere else is not what they are
   * looking at - and focus is what is left when the pointer leaves.
   *
   * A closed dossier is `settle` with no hex, which is what leaves the map where a peek put it
   * rather than snapping away as the panel disappears.
   */
  const factionPeek = useMemo((): { regionId: string | null; mode: PeekMode } => {
    if (openDossier === null) {
      return { regionId: null, mode: "settle" };
    }
    if (hoveredFactionHex !== null) {
      return { regionId: hoveredFactionHex, mode: "peek" };
    }
    if (focusedFactionHex !== null) {
      return { regionId: focusedFactionHex, mode: "settle" };
    }
    return { regionId: null, mode: "peek" };
  }, [openDossier, hoveredFactionHex, focusedFactionHex]);
  const factionRing = factionPeek.regionId;
  // A dismissed dossier forgets the row it was on. The gate above only hides the ring: the panel
  // unmounts without the row ever firing `onPointerLeave` or `onBlur`, so reopening would ring
  // the last hex hovered with the pointer nowhere near it (Copilot, #398, on TradePanel).
  // Gated and cleared on `openDossier` rather than `dossier`, because the panel can also vanish
  // with the report under it - closing the game leaves `dossier` set and `parsed` null, and the
  // ring would outlive the panel with nothing on screen able to clear it.
  useEffect(() => {
    if (openDossier === null) {
      setHoveredFactionHex(null);
      setFocusedFactionHex(null);
      setDossierRect(null);
    }
  }, [openDossier]);
  // The attitudes route lives inside the faction popover, so closing that popover closes the
  // dossier with it rather than leaving it orphaned behind a chip that now reads "closed".
  useEffect(() => {
    if (openPopover !== "faction") {
      setDossier((open) => (open?.from === "attitudes" ? null : open));
    }
  }, [openPopover]);

  /** What both entry points hand the panel, so the two routes cannot drift apart. */
  const dossierProps = useMemo(
    () => ({
      labelFor: hexLabel,
      onHoverHex: setHoveredFactionHex,
      onFocusHex: setFocusedFactionHex,
      onRect: setDossierRect,
      // Deliberately not `selectHex`: while the planner is armed that means "move here", and a
      // hex row is somewhere to look, not an order. It also follows the hex to its own level, the
      // way `goToUnit` does - a faction's units can be in the underworld, and selecting an
      // off-level hex would otherwise leave the map where it was with nothing marked.
      onSelectHex: (regionId: string) => {
        lookAtHex(regionId);
        setDossier(null);
      },
      // The popover no longer lists their units; this sends the reader to the dock's own list of
      // them, which sorts, filters and can be dragged from (`ah-1mpx.5`, R2).
      onShowUnits: openDossier
        ? () => {
            setDossier(null);
            // The action is meaningless against a collapsed pane, and the handle's focus effect
            // needs the rows rendered. `togglePanel` is a toggle, not a setter
            // (`workspaceStore.ts:494`), so the current state is read before flipping it.
            if (useWorkspaceStore.getState().collapsed.units) {
              useWorkspaceStore.getState().togglePanel("units");
            }
            unitDock.current?.showForeignFaction({
              kind: "faction",
              factionId: openDossier.id,
              factionName: openDossier.name
            });
          }
        : undefined,
      unitCount: openDossier?.units.length ?? 0,
      onDismiss: () => setDossier(null)
    }),
    [hexLabel, lookAtHex, openDossier]
  );

  useEffect(() => {
    if (ruleset.status !== "ready" || !rawReport) {
      setTradeRoutes([]);
      return undefined;
    }
    let cancelled = false;
    // Asked once the map is on screen, like the shelter seats: the routes draw over a map that is
    // already there.
    const cancelWait = afterPaint(() => {
      void client
        .tradeRoutes(ruleset.text, rawReport, rememberedJson, mapJson)
        .then((found) => {
          if (!cancelled) {
            setTradeRoutes(found);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setTradeRoutes([]);
          }
        });
    });
    return () => {
      cancelled = true;
      cancelWait();
    };
    // `mapJson` for the reason the route planner gives.
  }, [client, ruleset, rawReport, rememberedJson, mapJson]);

  // The whole document previewed at once, unlike the per-unit trace, because GIVE crosses units
  // and MOVE crosses hexes: only the full text says what a hex looks like next month. Same
  // debounce, same stale-reply guard, same policy of leaving the last answer standing on failure -
  // the preview is advisory, and the server has the last word on every order.
  useEffect(() => {
    if (!ordersDocument || ruleset.status !== "ready" || !rawReport) {
      setOrdersPreview(null);
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void client
        .previewOrders(
          previewOrdersRequest({
            rulesetText: ruleset.text,
            rawReport,
            rememberedJson,
            ordersDocument,
            mapJson,
            passagesJson,
            advisoryChecks
          })
        )
        .then((answer) => {
          if (!cancelled) {
            setOrdersPreview(answer);
          }
        })
        .catch(() => {
          // The last answer deliberately stands: the preview is advisory, and the diagnostics
          // that carry a refusal travel with the text they were counted in.
        });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `advisoryChecks` is in here because a switch turned off must reach the figures at once: the
    // forecast asks a refusal's question only when its check is on (`ah-7ale.2.2.2`), so without
    // this the goods would not move until the next keystroke.
  }, [client, ordersDocument, ruleset, rawReport, rememberedJson, mapJson, passagesJson, advisoryChecks]);

  /** The selected unit as the orders leave it, for the unit panel. */
  const unitPreview = useMemo(() => {
    if (!unit || !hexPreview) {
      return null;
    }
    return previewAtCursor(cursor, hexPreview.regionId, hexPreview.units);
  }, [unit, cursor, hexPreview]);

  /** The faction and turn the document in front of the player belongs to. */
  const draftKey = useMemo(() => draftKeyFor(parsed), [parsed]);

  /**
   * The banner a block created for the selected unit would go under, or null when we cannot say.
   *
   * Null only for a hex known from memory rather than seen this turn, which the orders lock already
   * refuses as `not-in-turn` - so this is a guard rather than a behaviour.
   *
   * For a unit merely *arriving* in the selected hex this month (ah-0fa, through `hexPreview`) this
   * is the destination's banner rather than the one it stands under this turn. Banners are comments
   * (`rules/orders`), so the file stays valid either way and only reads slightly oddly.
   */
  const newBlockBanner = useMemo(() => {
    const region = hex?.region;
    return region ? regionBannerLine(region, levelFieldOf(region.coordinate.z)) : null;
  }, [hex]);

  /**
   * The banner a new block for a mage in this region would go under, or null when the map has no
   * detail for it. Unlike `newBlockBanner` this is asked per region rather than for the selection:
   * the study planner writes several mages at once, standing in several hexes (`ah-lyg6.4.2`).
   */
  const regionBanner = useCallback(
    (regionId: string) => {
      const region = model.hexes.find((candidate) => candidate.regionId === regionId)?.region;
      return region ? regionBannerLine(region, levelFieldOf(region.coordinate.z)) : null;
    },
    [model]
  );

  /** Puts the study planner's own-faction orders into the document, and puts them back on Undo. */
  const writeStudyOrdersDocument = useCallback(
    (next: string) => {
      // `"external"` bumps `externalOrdersRevision`, which is what tells the open editor to take
      // its block again; `markDirty` goes with it, always (`:3212-3214`).
      writeOrdersDocument("external", next);
      writer.markDirty(game, draftKey, next);
    },
    [game, draftKey, writer, writeOrdersDocument]
  );

  /** The unit whose orders box the assistant just rewrote under the player's cursor. */
  const [assistantRewroteUnit, setAssistantRewroteUnit] = useState<string | null>(null);
  useEffect(() => {
    setAssistantRewroteUnit(null);
  }, [selectedUnitId, draftKey]);

  const onOrdersChange = useCallback(
    (unitId: string, unitOrders: string) => {
      setAssistantRewroteUnit(null);
      writeOrdersDocument("editor", (document) => {
        // The block is created on the first keystroke, not on selection: an edit that arrives with
        // no text in it has typed nothing (ah-0gs8).
        const next = orders.applyUnitOrders(
          document,
          unitId,
          unitOrders,
          newBlockBanner,
          selectedUnitRegionIds
        );
        writer.markDirty(game, draftKey, next);
        return next;
      });
    },
    [
      game,
      draftKey,
      writer,
      writeOrdersDocument,
      newBlockBanner,
      selectedUnitRegionIds,
      orders
    ]
  );

  /**
   * The load-time repair of a stale `unit new-n` block, run once per document that arrives from
   * outside the editor and never while typing.
   *
   * Keyed on `externalOrdersRevision`, which only an external write moves - a loaded turn, a
   * restored turn, an imported orders file, a game switch. The repair's own write is external too,
   * so the document it produced is remembered and recognised when it comes back round; without that
   * the notice below would be said twice for one load.
   *
   * An effect rather than a call inside the load callbacks: those set the save state two lines
   * after writing the document, so a `markDirty` made inside one would be overwritten, and
   * `draftKey` is derived from the `parsed` they are in the middle of setting.
   */
  const repaired = useRef<{ revision: number; document: string }>({ revision: -1, document: "" });
  useEffect(() => {
    if (repaired.current.revision === externalOrdersRevision) {
      return;
    }
    if (repaired.current.document === ordersDocument) {
      repaired.current = { revision: externalOrdersRevision, document: ordersDocument };
      return;
    }
    repaired.current = { revision: externalOrdersRevision, document: ordersDocument };
    const repair = orders.repairFormedUnitBlocks(ordersDocument);
    if (repair.document !== ordersDocument) {
      repaired.current = { revision: externalOrdersRevision, document: repair.document };
      // External, not "editor": the editor may already have taken the stale text, and only an
      // external write tells it to take the block again.
      writeOrdersDocument("external", repair.document);
      // `markDirty` calls `onState({kind:"dirty"})` itself, which the autosave effect picks up; it
      // is a no-op when there is no turn behind the document.
      writer.markDirty(game, draftKey, repair.document);
    }
    const line = formedBlockRepairStatus(repair);
    if (line) {
      setStatus(line);
    }
  }, [
    externalOrdersRevision,
    ordersDocument,
    writeOrdersDocument,
    writer,
    game,
    draftKey,
    orders
  ]);

  /**
   * Applies the confirmed orders import: the file text becomes the document, through the same
   * writer path typing takes, then the whole thing is validated so a dirty import can say what is
   * wrong with it.
   *
   * `setOrdersDocument` and `writer.markDirty` are called together, exactly as `onOrdersChange`
   * calls them - never `setOrdersDocument` alone, which would leave the autosave writing whatever
   * it was last told rather than what is now on screen.
   */
  const replaceOrdersImport = useCallback(() => {
    const pending = pendingOrdersImport;
    if (!pending) {
      return;
    }
    dispatchFileQuestion({ type: "closed" });

    // The game, faction or turn on screen can have moved since the prompt was raised - a report
    // that loaded without asking, a different game or turn picked while this sat open. The counts
    // the player just confirmed described that earlier turn, not necessarily this one, so a
    // mismatch refuses rather than writing the file into whatever draft happens to be open now.
    const stillCurrent =
      game?.manifest.metadata.gameId === pending.gameId &&
      parsed?.header.factionId === pending.factionId &&
      parsed?.header.turnNumber === pending.turnNumber;
    if (!stillCurrent) {
      setStatus(
        failedStatus(
          `could not import ${pending.fileName}: the open turn changed before Replace was pressed`
        )
      );
      return;
    }

    // The file's banners name the hexes its units stood in when it was written; each block is
    // put under the hex this turn's report shows its unit in (ah-ue5gs).
    const imported = orders.importedOrdersDocument(pending.text, parsed?.regions ?? []);

    void runReported(
      async () => {
        writeOrdersDocument("external", imported);
        writer.markDirty(game, draftKey, imported);

        // The import summary counts with the same knowledge the pane shows, so a count that
        // disagreed with the pane is impossible (`ah-3u7c.2.2`).
        const result = await client.validateOrders({
          rawOrders: imported,
          rulesetJson: rulesetText,
          rawReport: rawReport || null,
          disabledCodes: disabledAdvisoryCodes(advisoryChecks),
          mapJson,
          knownPassagesJson: passagesJson,
          rememberedJson
        });

        if (result.diagnostics.length > 0) {
          setOrdersImportSummary({
            unitCount: pending.unitCount,
            diagnostics: result.diagnostics,
            document: imported
          });
        } else {
          setStatus(
            noticeStatus(`orders imported: ${pending.unitCount} unit${pending.unitCount === 1 ? "" : "s"}`)
          );
        }
      },
      (message) => setStatus(failedStatus(message)),
      { busy: setBusy, prefix: `could not import ${pending.fileName}` }
    );
  }, [
    pendingOrdersImport,
    orders,
    client,
    game,
    parsed,
    draftKey,
    writer,
    rulesetText,
    rawReport,
    advisoryChecks,
    mapJson,
    passagesJson,
    rememberedJson,
    writeOrdersDocument
  ]);

  // The document an assistant reads. A ref beside the state, so that a write it makes is what its
  // next call reads even before React has rendered that write. The study planner's Undo reads it
  // for the same reason (ah-n3j1q).
  const assistantDocument = useRef(ordersDocument);
  assistantDocument.current = ordersDocument;
  /**
   * What `send_orders` runs (ah-9vmbx.2). Assigned further down, every render, once the Send
   * dialogs' state is in scope; read through this ref so the assistant's host can be built here.
   */
  const assistantSendRequest = useRef<(signal: AbortSignal) => Promise<AssistantSendOutcome>>(() =>
    Promise.resolve({ kind: "refused", reason: "Atlantis HUD is still starting. Nothing was sent." })
  );
  /** What `fetch_report` runs (ah-9vmbx.3), assigned further down for the same reason. */
  const assistantFetchHandler = useRef<(signal: AbortSignal) => Promise<AssistantFetchOutcome>>(() =>
    Promise.resolve({ kind: "refused", reason: "Atlantis HUD is still starting. Nothing was fetched." })
  );
  // The open game's stored turns, for an assistant comparing turns (ah-a97xg.4). Rebuilt with the
  // game, the faction or the parser, which drops the parsed reports the source keeps.
  const assistantFactionId = parsed?.header.factionId ?? null;
  const earlierTurns = useMemo(
    () =>
      game === null || !assistantFactionId
        ? null
        : earlierTurnSource(
            client,
            {
              databasePath: game.databasePath,
              gameId: game.manifest.metadata.gameId,
              factionId: assistantFactionId
            },
            reportParser(client, ruleset)
          ),
    [client, game, assistantFactionId, ruleset]
  );
  useAssistant(assistant, {
    turn: () =>
      game === null || parsed === null || draftKey === null
        ? null
        : {
            gameId: game.manifest.metadata.gameId,
            gameName: game.manifest.metadata.gameName,
            rulesetId: openRulesetId ?? null,
            rulesetText,
            parsed,
            rawReport,
            ordersDocument: assistantDocument.current,
            knownMap: shownKnownMap
          },
    orders,
    earlierTurns,
    rulesReference: loadRulesReference,
    bannerFor: regionBanner,
    // Read through `getState()` on each call, like the Export button, so a call answers from the
    // Armies and scan as they stand when it arrives (ah-a97xg.11).
    armies: () => (game === null ? "loading" : readyArmies(useArmiesStore.getState(), game.manifest.metadata.gameId)),
    // Exactly what the study planner dialog is handed below, so `get_study_plans` answers with the
    // Schedule and warnings the player would see on opening it now (ah-a97xg.6). The rows are read
    // through `getState()`, like the Armies, so a plan saved a moment ago is already in them.
    studyPlanner: () => {
      if (game === null || studyTree === null) {
        return "loading";
      }
      const plans = readyStudyPlans(useStudyPlansStore.getState(), game.manifest.metadata.gameId);
      return typeof plans === "string"
        ? plans
        : {
            groups: plannerGroupRows,
            plans,
            tree: studyTree,
            viewedTurn: parsed?.header.turnNumber ?? null,
            seats: shelter,
            structureNames: shelterNamesByKey,
            after: plannerStanding,
            rule: teachingRule,
            assumeSheltered: assumeMagesSheltered,
            label: hexLabel
          };
    },
    sendOrders: (signal) => assistantSendRequest.current(signal),
    fetchReport: (signal) => assistantFetchHandler.current(signal),
    battleSkills: () => {
      const { skills, status, unreadTurns } = useBattleSkillsStore.getState();
      return { skills, scanning: status === "scanning", unreadTurns };
    },
    writeFile: (path, text) =>
      assistant ? assistant.writeFile(path, text) : Promise.reject(new Error("this HUD has no assistant connection.")),
    validate: (document) =>
      client.validateOrders({
        rawOrders: document,
        rulesetJson: rulesetText,
        rawReport: rawReport || null,
        disabledCodes: disabledAdvisoryCodes(advisoryChecks),
        mapJson,
        knownPassagesJson: passagesJson,
        rememberedJson
      }),
    // Asked exactly as the map's own preview is, through the one request builder (ah-a97xg.1).
    preview: (document) =>
      rulesetText === null
        ? Promise.reject(new Error("The game data has not loaded yet."))
        : client.previewOrders(
            previewOrdersRequest({
              rulesetText,
              rawReport,
              rememberedJson,
              ordersDocument: document,
              mapJson,
              passagesJson,
              advisoryChecks
            })
          ),
    // The Movement panel's own planner over the same remembered map and map shape (ah-a97xg.3).
    planRoute: (unitId, destination, carryingJson) =>
      rulesetText === null
        ? Promise.reject(new Error("The game data has not loaded yet."))
        : client.planRoute(rulesetText, rawReport, rememberedJson, unitId, destination, mapJson, carryingJson),
    // The Trade panel's own question, with the same inputs, so the assistant reads what it lists (ah-a97xg.7).
    tradeRoutes: () =>
      rulesetText === null
        ? Promise.reject(new Error("The game data has not loaded yet."))
        : client.tradeRoutes(rulesetText, rawReport, rememberedJson, mapJson),
    // Applied as a functional update, like the editor's own writes, so a keystroke still queued is
    // kept. Only the open unit's editor takes its block again: a write to another unit leaves
    // whatever the player is typing alone, and the autosave writes the draft either way.
    // Saved through the Armies store, like the rail's own edits, and listed for the player at once
    // (ah-mjiv1). A save that fails rolls the store back, and the entry is put back as it was before
    // this write, so the list never shows a change that did not happen.
    writeArmy: async (next, previous) => {
      if (game === null) {
        throw new Error("no game is open.");
      }
      const saving = useArmiesStore.getState().put(client, game, next);
      const undo = assistantChanges.recordArmyWrite(next, previous);
      try {
        await saving;
      } catch (error) {
        undo();
        throw error;
      }
    },
    writeOrders: (update, unitId) => {
      const written = update(assistantDocument.current);
      assistantChanges.recordWrite(unitId, assistantDocument.current, written);
      const changed = written !== assistantDocument.current;
      assistantDocument.current = written;
      if (changed && unitId === selectedUnitId && ordersEditor.current?.hasFocus() === true) {
        setAssistantRewroteUnit(unitId);
      }
      writeOrdersDocument(unitId === selectedUnitId ? "external" : "editor", (document) => {
        const next = update(document);
        writer.markDirty(game, draftKey, next);
        return next;
      });
    }
  });

  /**
   * Puts Armies back as Before (ah-mjiv1): a new one deleted, a changed one given its members back.
   * One the player edited since, or deleted, is left alone. A failed save rolls the store back and
   * leaves the entry listed, so the player can try again.
   */
  const revertAssistantArmies = (armyIds: readonly string[]) => {
    if (game === null || armyIds.length === 0) {
      return;
    }
    const current = new Map((gameArmies ?? []).map((army) => [army.id, army]));
    const store = useArmiesStore.getState();
    for (const change of assistantChanges.state.armies.filter((one) => armyIds.includes(one.armyId))) {
      const revert = armyRevert(change, current.get(change.armyId));
      if (revert === null) {
        continue;
      }
      const going = revert.kind === "delete" ? store.remove(client, game, revert.armyId) : store.put(client, game, revert.army);
      assistantChanges.keepArmy(change.armyId);
      going.catch((error: unknown) => {
        console.warn("could not revert the assistant's Army", error);
        assistantChanges.restoreArmy(change);
      });
    }
  };

  const revertAssistant = (targets: RevertTargets) => {
    revertAssistantUnits(targets.units);
    revertAssistantArmies(targets.armies);
  };

  /** Puts Before back for the units that may go back, and leaves a hand-edited one alone (ah-bcdri). */
  const revertAssistantUnits = (unitIds: readonly string[]) => {
    if (unitIds.length === 0) {
      return;
    }
    const listed = assistantChanges.state;
    const result = revertAssistantChanges(assistantDocument.current, listed, unitIds, orders);
    if (result.reverted.length === 0) {
      return;
    }
    assistantChanges.replace(result.state);
    assistantDocument.current = result.document;
    if (assistantRewroteUnit !== null && result.reverted.includes(assistantRewroteUnit)) {
      setAssistantRewroteUnit(null);
    }
    const editorShowsOne = selectedUnitId !== null && result.reverted.includes(selectedUnitId);
    writeOrdersDocument(editorShowsOne ? "external" : "editor", (document) => {
      const next = revertAssistantChanges(document, listed, result.reverted, orders).document;
      writer.markDirty(game, draftKey, next);
      return next;
    });
  };

  /** Writes a planned route into the selected unit's block, replacing any MOVE already there. */
  const applyRoute = useCallback(
    (order: string) => {
      if (!unit) {
        return;
      }
      writeOrdersDocument("external", (document) => {
        const written = orders.writeRouteOrder({
          document,
          unitId: unit.unitId,
          banner: newBlockBanner,
          regionUnitIds: selectedUnitRegionIds,
          order
        });
        writer.markDirty(game, draftKey, written);
        return written;
      });
    },
    [
      unit,
      game,
      draftKey,
      writer,
      writeOrdersDocument,
      newBlockBanner,
      selectedUnitRegionIds,
      orders
    ]
  );

  /**
   * The autosave: five seconds after the last keystroke, and thirty at the outside.
   *
   * The idle timer re-arms on every edit, which is what keeps a sentence from being written a
   * character at a time. On its own it has a hole: someone writing steadily for ten minutes never
   * pauses, so nothing is ever written, and that is exactly the session worth protecting. The
   * ceiling is measured from when the document first went dirty and is not re-armed, so it closes
   * that hole without turning the idle rule back into a ticker.
   *
   * "failed" arms them too. A write that could not land leaves the text owed, and leaving it owed
   * until the player happens to type again would make a passing database hiccup cost the rest of
   * the session. Retrying is one UPSERT; the panel keeps showing the reason until one lands.
   */
  useEffect(() => {
    // A tab that let go has a closed store: retrying it every five seconds would only fail.
    if (stopped !== null) {
      return undefined;
    }
    if (save.kind !== "dirty" && save.kind !== "failed") {
      return undefined;
    }
    const since = writer.dirtySince() ?? Date.now();
    const idle = window.setTimeout(() => void flush(), AUTOSAVE_IDLE_MS);
    const ceiling = window.setTimeout(
      () => {
        // Asked rather than assumed: a timer scheduled against a wall clock can fire early, and a
        // machine that slept can fire it very late. The predicate is the rule; the timer only says
        // when to check it.
        if (shouldTriggerAutosave(since, Date.now(), AUTOSAVE_CEILING_MS)) {
          void flush();
        }
      },
      Math.max(0, since + AUTOSAVE_CEILING_MS - Date.now())
    );
    return () => {
      window.clearTimeout(idle);
      window.clearTimeout(ceiling);
    };
    // `ordersDocument` is what re-arms the idle timer: every edit replaces the document, and
    // `save.kind` alone stays "dirty" across all of them. `save` rather than `save.kind` so a
    // second failure re-arms rather than looking like the same state to the dependency check.
  }, [save, ordersDocument, flush, writer, stopped]);

  /**
   * Saving on the way out.
   *
   * `pagehide` fires when a tab closes, when the page is reloaded and when the player navigates
   * away; `visibilitychange` catches the phone or laptop being put down, which on mobile is often
   * the last event a page ever gets. Neither can be awaited - the browser is leaving - so the write
   * is started and the thirty-second ceiling is what bounds the loss when it does not finish.
   *
   * `beforeunload` is deliberately not used. It is the least reliable of the three on mobile, and
   * its only real power is prompting the player to stay, which is a worse answer than saving.
   */
  useEffect(() => {
    const onHide = () => void flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        void flush();
      }
    };

    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [flush]);

  /**
   * The native close, when the shell offers one.
   *
   * This one can be awaited: the desktop holds the window open until the write finishes, so a quit
   * loses nothing at all rather than nearly nothing.
   */
  useEffect(() => registerBeforeQuit?.(flush), [registerBeforeQuit, flush]);

  /** The report's own long-format template, or null when it carries none to restore from. */
  const ordersTemplateText = parsed?.ordersTemplate?.text ?? null;

  const exportOrders = useCallback(() => {
    void orders.deliverOrdersExport(
      saveTextFile,
      parsed?.header.turnNumber,
      ordersDocument,
      ordersTemplateText,
      false
    );
  }, [ordersDocument, ordersTemplateText, parsed, saveTextFile, orders]);

  /**
   * The same file, with the server's long-format unit descriptions put back in - see issue #52.
   * Same name as the plain export: it is the same orders file, and a second name would suggest a
   * second kind of file.
   */
  const exportOrdersLong = useCallback(() => {
    void orders.deliverOrdersExport(
      saveTextFile,
      parsed?.header.turnNumber,
      ordersDocument,
      ordersTemplateText,
      true
    );
  }, [ordersDocument, ordersTemplateText, parsed, saveTextFile, orders]);

  /**
   * Exporting orders that carry errors asks first, and never refuses (ah-koleq).
   *
   * An export pressed while the checker is still on the latest typing is parked in
   * `pendingOrdersExport` until that check finishes, so the count asked about is always the count
   * of the orders being saved - unless the player switched game or loaded a new report meanwhile,
   * when it is dropped. Nothing here persists: the question is asked every time.
   */
  const [pendingOrdersExport, setPendingOrdersExport] = useState<ParkedOrdersExport | null>(null);
  const [ordersExportWarning, setOrdersExportWarning] = useState<{
    kind: OrdersExportKind;
    errorCount: number;
  } | null>(null);
  const exportButton = useRef<HTMLButtonElement | null>(null);

  const deliverOrdersExport = useCallback(
    (kind: OrdersExportKind) => (kind === "long" ? exportOrdersLong() : exportOrders()),
    [exportOrders, exportOrdersLong]
  );

  const resolveOrdersExport = useCallback(
    (kind: OrdersExportKind) => {
      const step = ordersExportStep(checked, ordersErrorCount);
      switch (step.kind) {
        case "wait":
          setPendingOrdersExport({ kind, gameId: openGameId, report: rawReport });
          return;
        case "save":
          deliverOrdersExport(kind);
          return;
        case "confirm":
          setOrdersExportWarning({ kind, errorCount: step.errorCount });
      }
    },
    [checked, ordersErrorCount, deliverOrdersExport, openGameId, rawReport]
  );

  // The parked export, resolved on the render its check finishes - or dropped silently if the game
  // or the report changed under it. Compared here rather than cleared by an effect of its own, so no
  // ordering of effects can let a lapsed export through in the commit where both change.
  useEffect(() => {
    if (pendingOrdersExport === null) {
      return;
    }
    if (parkedExportLapsed(pendingOrdersExport, openGameId, rawReport)) {
      setPendingOrdersExport(null);
      return;
    }
    if (checked === "current") {
      setPendingOrdersExport(null);
      resolveOrdersExport(pendingOrdersExport.kind);
    }
  }, [pendingOrdersExport, checked, resolveOrdersExport, openGameId, rawReport]);

  // Show errors: the first error on an order line, landed on exactly as an F8 stop is; the to-check
  // panel's Problems tab only when no error sits on one.
  const showOrdersErrors = useCallback(() => {
    setOrdersExportWarning(null);
    const step = firstErrorStop(problemTargets);
    if (step !== null) {
      landOnStop(step);
      return;
    }
    // The Problems tab whatever was open last, as `openTurnReportEvents` does for Events.
    setReportTab("problems");
    setOpenPopover("report");
  }, [problemTargets, landOnStop]);

  const cancelOrdersExport = useCallback(() => {
    setOrdersExportWarning(null);
    exportButton.current?.focus();
  }, []);

  /**
   * Where the send dialog has got to, or null when it is closed.
   *
   * The whole of the interaction's state, and deliberately nothing more: nothing is persisted and a
   * reload closes the dialog, which is correct - a password must not survive one. The password
   * itself never reaches this component; it lives in the dialog and goes with it.
   */
  const [sendPhase, setSendPhase] = useState<SendOrdersPhase | null>(null);
  const sendAbort = useRef<AbortController | null>(null);

  /** Where a New Age send has got to, or null when its dialog is closed. */
  const [newAgeSendPhase, setNewAgeSendPhase] = useState<NewAgeSendPhase | null>(null);
  const newAgeSendAbort = useRef<AbortController | null>(null);

  /**
   * Where the Fetch dialog has got to, or null when it is closed.
   *
   * The dialog is mounted only while this is non-null, which is what makes its scope choice reset
   * on every open by construction. No token is held anywhere here: `runNewAgeFetch` keeps one in a
   * local for the length of one call, which is the whole of what "no session" means.
   */
  const [fetchPhase, setFetchPhase] = useState<NewAgeFetchPhase | null>(null);
  /**
   * The choice the Fetch dialog opens on. The header's button always asks for "Latest report"; the
   * palette's "Fetch all reports not yet fetched/imported" row asks for the history (ah-mlls.7).
   * Set at every opening, so one opening's choice never carries over to the next.
   */
  const [fetchScopeOnOpen, setFetchScopeOnOpen] = useState<NewAgeFetchScope>("thisTurn");
  const fetchAbort = useRef<AbortController | null>(null);
  /** Set when the dialog is dismissed mid-run; the run reads it at each boundary. */
  const fetchAbandoned = useRef(false);
  /**
   * The turn a New Age run held back while the dialog asks Keep / Open (ah-1y7yi), held here rather
   * than on the phase so the view module stays a module about words - `originsPending`'s rule.
   * Cleared by `dismissFetch`, so Escape, the backdrop and a game or world switch all drop it.
   */
  const newAgePending = useRef<{
    report: ParsedReport;
    text: string;
    phase: NewAgeAskPhase;
    worldName: string;
  } | null>(null);

  /** Where the New Origins fetch dialog has got to, or null when it is closed. */
  const [originsPhase, setOriginsPhase] = useState<NewOriginsFetchPhase | null>(null);
  const originsAbort = useRef<AbortController | null>(null);
  /** Set when the dialog is dismissed mid-run; the run reads it at each boundary. */
  const originsAbandoned = useRef(false);
  /**
   * The report a question is about, held here rather than on the phase so the view module stays a
   * module about words. Cleared whenever the phase leaves an `ask` kind.
   */
  const originsPending = useRef<{ report: ParsedReport; text: string } | null>(null);

  /** The faction the orders name, which is what the server is told to file them under. */
  const sendFactionId = ordersFileFaction(ordersDocument);
  const uploadUrl = rulesetById(game?.manifest.metadata.rulesetId ?? "")?.ordersUploadUrl ?? null;
  const newAgeWorld = newAgeWorldFor(game?.manifest.metadata.rulesetId);
  /**
   * The Study planner's cross-faction teaching rule (ah-g9sf.12).
   *
   * Derived, never stored: the open game's ruleset, the parsed report's header and the orders
   * document are all the rule needs, so loading a different report, switching game or the planner
   * writing orders recomputes it, and reopening the dialog re-projects from whatever those say
   * then. That is the whole of the agreed refresh loop - no cache, no update control.
   */
  const teachingRule = useMemo(
    () => ({
      declarer: teachingDeclarerFor(game?.manifest.metadata.rulesetId),
      declarations: ownDeclarations({
        attitudes: parsed?.header.attitudes ?? null,
        ownFactionId: parsed?.header.factionId ?? null,
        ordersDocument
      })
    }),
    [
      game?.manifest.metadata.rulesetId,
      parsed?.header.attitudes,
      parsed?.header.factionId,
      ordersDocument
    ]
  );
  /**
   * The orders' attacks and who of ours each would muster (ah-pbyfh), derived from the orders as
   * they stand on every edit - the window and the chip follow the editor with no refresh, and
   * loading another report or game recomputes them from that turn's orders.
   */
  const movementPoints = useMemo(() => movementPointsOf(rulesetText), [rulesetText]);
  const attacks = useMemo(
    () =>
      parsed
        ? orders.attacksInOrders({
            regions: parsed.regions,
            ordersDocument,
            declarations: teachingRule.declarations,
            gameData,
            movementPoints,
            hexLabel
          })
        : [],
    [parsed, orders, ordersDocument, teachingRule.declarations, gameData, movementPoints, hexLabel]
  );
  // A literal comparison rather than a table: there is one such ruleset (`rulesets.ts`), and a
  // one-row table would be ceremony.
  const isNewOrigins = game?.manifest.metadata.rulesetId === "neworigins";
  // The ruleset's full label where there is room - `New Age: Arcanum` - falling back to the world's
  // one short word, which is what the header control uses in any case.
  const newAgeRulesetLabel =
    rulesetById(game?.manifest.metadata.rulesetId ?? "")?.label ?? newAgeWorld?.worldName ?? "";
  const newAgeApi = useMemo(
    () =>
      newAgeTransport === undefined || newAgeWorld === null
        ? null
        : newAgeClient(newAgeTransport, newAgeWorld.worldId),
    // The whole world rather than its id: `newAgeWorldFor` returns an entry of the module-level
    // `NEW_AGE_WORLDS` table (`newAgeWorlds.ts`), so a given id always yields the same object. A
    // version of it that *built* its answer would rebuild this client every render.
    [newAgeTransport, newAgeWorld]
  );
  // A plain number, because that is all the server's form accepts: `#atlantis foo` names no faction
  // it could file the turn under, so the control stays off rather than failing at the last step.
  //
  // A New Age world takes the other road - the REST API rather than an upload form - so it needs
  // no `ordersUploadUrl`. `newAgeApi` is null - absent when a shell passes no `newAgeTransport`,
  // which leaves this false.
  /** Whether this game could be sent to over the New Age API. */
  const newAgeSendable = newAgeApi !== null && newAgeWorld !== null && openGameId !== null;
  const canSendOrders =
    ordersDocument.length > 0 &&
    sendFactionId !== null &&
    /^\d+$/.test(sendFactionId) &&
    ((uploadOrders !== undefined && uploadUrl !== null) || newAgeSendable);

  const sendOffReason = sendDisabledReason({
    hasUploadAddress: uploadUrl !== null || newAgeSendable
  });

  /**
   * What the header's Send opens, or null where it shows no Send: a game is one road or the other
   * and never both - `newAgeSendable` is true only for a ruleset in `NEW_AGE_WORLDS`, and those
   * declare no `ordersUploadUrl`. Shared with the palette's "Send orders" row (ah-mlls.7).
   */
  const openSend =
    uploadOrders === undefined && !newAgeSendable
      ? null
      : () => {
          if (newAgeSendable) {
            setNewAgeSendPhase({ kind: "ready" });
            return;
          }
          setSendPhase({ kind: "ready" });
        };

  /** Which Fetch dialog the header's button opens, or null when it shows no Fetch. */
  const fetchRoad: "new-age" | "new-origins" | null =
    openGameId === null
      ? null
      : newAgeApi !== null && newAgeWorld !== null
        ? "new-age"
        : isNewOrigins && pbemTransport !== undefined
          ? "new-origins"
          : null;

  /**
   * Opens that dialog; `scope` is only asked by a New Age one, which has the choice to tick.
   * `assistant` is set when the assistant asked for it (ah-9vmbx.3), and every opening sets it, so
   * the player's own Fetch never inherits a line from an earlier one.
   */
  const openFetch = (scope: NewAgeFetchScope, assistant: AssistantFetchPrompt | null = null) => {
    setAssistantFetch(assistant);
    if (fetchRoad === "new-age") {
      setFetchScopeOnOpen(scope);
      setFetchPhase({ kind: "ready", message: null, retype: false });
    } else if (fetchRoad === "new-origins") {
      setOriginsPhase({ kind: "ready", message: null, retype: false });
    }
  };

  /** The hidden file input behind the header's Import, so the palette opens the same picker. */
  const importInput = useRef<HTMLInputElement | null>(null);

  // The palette, with the header's Import, Fetch and Send leading its commands (ah-mlls.7): rows
  // only where the header has the button, greyed with the reason where it greys it. Rebuilt as
  // that state moves, so an open palette shows the current reason - the import count advancing.
  const sendShown = openSend !== null;
  const heldScope = heldNotice?.scope ?? null;
  const turnRows = useMemo(
    () =>
      paletteTurnActions({
        gameOpen: game !== null,
        importBusy: busy,
        importProgress,
        held: heldScope,
        fetch: fetchRoad,
        send: sendShown ? { canSend: canSendOrders, reason: sendOffReason } : null
      }),
    [game, busy, importProgress, heldScope, fetchRoad, sendShown, canSendOrders, sendOffReason]
  );
  // Through a ref, so the rows run today's openers without the memo depending on closures that
  // are rebuilt on every render.
  const runTurnAction = useRef<(id: TurnActionId) => void>(() => {});
  runTurnAction.current = (id) => {
    // The palette can be summoned over an open Fetch or Send window, whose backdrop covers the
    // header; the header's buttons cannot be pressed then, so the rows do nothing either. Otherwise
    // a Fetch row would reset a running fetch to its form, and Send would stack over Fetch. The
    // export warning too (ah-koleq): a report imported under it would leave its count describing
    // orders that are no longer the ones Export anyway saves.
    if (
      fetchPhase !== null ||
      originsPhase !== null ||
      sendPhase !== null ||
      newAgeSendPhase !== null ||
      ordersExportWarning !== null
    ) {
      return;
    }
    switch (id) {
      case "import-reports":
        importInput.current?.click();
        return;
      case "fetch-latest":
        openFetch("thisTurn");
        return;
      case "fetch-all":
        openFetch("thisTurnAndHistory");
        return;
      case "send-orders":
        openSend?.();
        return;
    }
  };
  const paletteEntries = useMemo(
    () =>
      paletteEntriesFor(
        paletteInput,
        turnRows.map((row) => ({ ...row, run: () => runTurnAction.current(row.id) }))
      ),
    [paletteInput, turnRows]
  );

  const sendOrders = useCallback(
    async (password: string) => {
      if (uploadOrders === undefined || uploadUrl === null || sendFactionId === null || !canSendOrders) {
        return;
      }
      const controller = new AbortController();
      sendAbort.current = controller;
      setSendPhase({ kind: "sending" });
      const phase = await performOrdersSend({
        flush,
        upload: uploadOrders,
        url: uploadUrl,
        factionId: sendFactionId,
        password,
        ordersText: orders.ordersExportText(ordersDocument, ordersTemplateText, false),
        boundary: `----atlantis-hud-${crypto.randomUUID()}`,
        signal: controller.signal
      });
      // An aborted send closed the dialog, and an aborted upload may still have reached the server -
      // so nothing is claimed about what happened to it.
      if (sendAbort.current === controller) {
        sendAbort.current = null;
        setSendPhase(phase);
      }
    },
    [
      uploadOrders,
      uploadUrl,
      sendFactionId,
      canSendOrders,
      flush,
      ordersDocument,
      ordersTemplateText,
      orders
    ]
  );

  /**
   * Cancel, Escape and the backdrop. Stops a run at its next boundary; what landed stays landed,
   * because abandoning mid-write would abandon a report half-stored.
   */
  const dismissFetch = useCallback(() => {
    fetchAbandoned.current = true;
    fetchAbort.current?.abort();
    fetchAbort.current = null;
    newAgePending.current = null;
    setFetchPhase(null);
  }, []);

  /**
   * Cancel, Escape and the backdrop on the New Origins dialog. Stops a run at its next boundary,
   * and throws away a report a question was about: nothing was loaded, so nothing is left behind.
   */
  const dismissOriginsFetch = useCallback(() => {
    originsAbandoned.current = true;
    originsAbort.current?.abort();
    originsAbort.current = null;
    originsPending.current = null;
    setOriginsPhase(null);
  }, []);

  /** Cancel, Escape and the backdrop. Aborts a sign-in or a send, whichever is in flight. */
  const dismissNewAgeSend = useCallback(() => {
    newAgeSendAbort.current?.abort();
    newAgeSendAbort.current = null;
    setNewAgeSendPhase(null);
  }, []);

  // A dialog belongs to the game and the world it was opened over. Switching either closes it and
  // aborts anything in flight: without this the phase survives, and coming back would pop the
  // dialog open uninvited - the failure `openPopover` already guards against. The ruleset can
  // change under the same game in Settings, which is why the world is a dependency of its own: a
  // dialog headed `Fetch from New Age: Arcanum` must not sit over a game that is now Trident.
  useEffect(() => {
    dismissFetch();
    dismissOriginsFetch();
    dismissNewAgeSend();
  }, [
    openGameId,
    newAgeWorld?.worldId,
    dismissFetch,
    dismissOriginsFetch,
    dismissNewAgeSend
  ]);

  /**
   * The assistant's request to fetch this turn's report (ah-9vmbx.3), while one waits on the player:
   * how to answer it, and whether its dialog is on screen yet - `shown` is false while it waits its
   * turn behind another dialog. Cleared the moment it is answered, so it is answered exactly once.
   */
  const assistantFetchRequest = useRef<{
    resolve: (outcome: AssistantFetchOutcome) => void;
    signal: AbortSignal;
    onAbort: () => void;
    unsubscribe: () => void;
    shown: boolean;
  } | null>(null);
  /**
   * The New Age run (its controller) putting this turn's report into the game right now. A Cancel
   * then cannot stop it - the report lands - so that run answers the assistant with what landed.
   */
  const newAgeStoringRun = useRef<AbortController | null>(null);
  /** A Cancel held back for that reason: which request, and which run will answer it. */
  const heldDecline = useRef<{ request: object; run: AbortController } | null>(null);
  /** What the open Fetch dialog adds for the assistant, or null for the player's own Fetch. */
  const [assistantFetch, setAssistantFetch] = useState<AssistantFetchPrompt | null>(null);

  const answerAssistantFetch = useCallback((outcome: AssistantFetchOutcome) => {
    const request = assistantFetchRequest.current;
    if (request === null) {
      return;
    }
    assistantFetchRequest.current = null;
    request.signal.removeEventListener("abort", request.onAbort);
    request.unsubscribe();
    request.resolve(outcome);
  }, []);

  /**
   * A fetch reached an outcome - the assistant's, or the player's own. The assistant's dialog
   * answers whatever it came to; a request still waiting its turn is answered only by a report
   * that arrived, since this turn is then in hand and nothing more need open.
   */
  const settleAssistantFetch = useCallback(
    (outcome: AssistantFetchOutcome | null) => {
      const request = assistantFetchRequest.current;
      if (outcome === null || request === null) {
        return;
      }
      if (request.shown || fetchBroughtReport(outcome)) {
        answerAssistantFetch(outcome);
      }
    },
    [answerAssistantFetch]
  );

  /** What the game already holds, in the shape `missingTurns` reads. */
  const storedTurns = useMemo(
    () => turnSummaries.map((summary) => ({
      turnNumber: summary.key.turnNumber,
      season: summary.season
    })),
    [turnSummaries]
  );

  /**
   * What the game already holds, read at call time rather than through the closure: it changes
   * while a run is in flight.
   *
   * The turn *on screen* is not read from here at all - it comes from `viewerRef`, which is set
   * the moment a report is applied rather than on the render that follows. Reading it from a
   * render would make "the turn just fetched is never fetched again" true only by timing, which
   * is the trap `missingTurns` exists to close.
   */
  const storedTurnsRef = useRef(storedTurns);
  storedTurnsRef.current = storedTurns;
  /** Which game is open now, for a run deciding whether its own game is still the one on screen. */
  const openGameIdRef = useRef(openGameId);
  openGameIdRef.current = openGameId;
  /** The turn on screen as the run sees it, without waiting for a render. */
  const currentWorkingTurn = useCallback(
    () => viewerRef.current?.header.turnNumber ?? null,
    []
  );

  /**
   * Puts a fetched report on screen and says so.
   *
   * `loadReport` is the same door a dropped file goes through, and it writes `countsStatus` -
   * `4 regions · 11 units` - on its way. The agreed line for a fetch names the turn as well, so
   * this writes over it once the load has returned. Only for a fetch: a dropped file is unchanged.
   */
  const openFetchedReport = useCallback(
    async (
      report: ParsedReport,
      text: string,
      name: string = FETCHED_REPORT_NAME
    ): Promise<ReportLoadOutcome | undefined> => {
      const outcome = await loadReport(text, name);
      if (outcome !== "loaded" || report.header.turnNumber === null) {
        // `loadReport` refused it and has already said why in red; do not paint over that.
        return outcome;
      }
      // The same expression `loadTurn` uses, so the two lines can never disagree about a unit.
      const unitCount = report.regions.reduce((total, region) => total + region.units.length, 0);
      setStatus(
        noticeStatus(loadedStatus(report.header.turnNumber, report.regions.length, unitCount))
      );
      return outcome;
    },
    [loadReport]
  );

  /** `Open turn 84` and `Load it again`. */
  const openPendingReport = useCallback(async () => {
    const pending = originsPending.current;
    originsPending.current = null;
    setOriginsPhase(null);
    if (pending) {
      settleAssistantFetch(
        landedOutcome(await openFetchedReport(pending.report, pending.text), currentWorkingTurn())
      );
    }
  }, [openFetchedReport, settleAssistantFetch, currentWorkingTurn]);

  /** `Keep turn 83` files the fetched turn; `Keep what I have` files nothing. */
  const keepPendingReport = useCallback(async () => {
    const pending = originsPending.current;
    const phase = originsPhase;
    originsPending.current = null;
    setOriginsPhase(null);
    if (!pending || phase === null) {
      return;
    }
    if (phase.kind === "askSame") {
      // There is nowhere to file a turn you are already looking at.
      setStatus(noticeStatus(stillShowing(phase.turnNumber)));
      settleAssistantFetch(keptOutcome(phase));
      return;
    }
    if (phase.kind === "askNewer") {
      // `storeOlderTurn` never checks age; it names the incoming turn and the current one, which
      // is exactly `turn 84 stored for history; still showing turn 83.`
      // Reported like any other load, so a failed write says why in red rather than rejecting
      // into nothing - and the assistant hears it was not stored rather than waiting for ever.
      const stored = await runReported(
        () => storeReportOnly(pending.report, pending.text, phase.currentTurn),
        (message) => setStatus(failedStatus(message)),
        { prefix: `could not store turn ${phase.incomingTurn}` }
      );
      settleAssistantFetch(stored === true ? keptOutcome(phase) : { kind: "notLoaded" });
    }
  }, [originsPhase, storeReportOnly, settleAssistantFetch]);

  /** `Open turn 84` and `Load it again` on a New Age world (ah-1y7yi). */
  const openNewAgePending = useCallback(async () => {
    const pending = newAgePending.current;
    newAgePending.current = null;
    setFetchPhase(null);
    if (pending === null) {
      return;
    }
    const landed = await openFetchedReport(
      pending.report,
      pending.text,
      fetchedReportName(pending.worldName)
    );
    const line = landed === "loaded" ? newAgeOpenStatus(pending.phase) : null;
    if (line !== null) {
      setStatus(line);
    }
    settleAssistantFetch(landedOutcome(landed, currentWorkingTurn()));
  }, [openFetchedReport, settleAssistantFetch, currentWorkingTurn]);

  /**
   * `Keep turn 83` stores the held turn for history; `Keep what I have` stores nothing. The earlier
   * turns of an "All reports" run were stored before the question, whatever the answer.
   */
  const keepNewAgePending = useCallback(async () => {
    const pending = newAgePending.current;
    newAgePending.current = null;
    setFetchPhase(null);
    if (pending === null) {
      return;
    }
    const { phase } = pending;
    if (phase.kind === "askSame") {
      const line = newAgeKeepStatus(phase);
      if (line !== null) {
        setStatus(line);
      }
      settleAssistantFetch(keptOutcome(phase));
      return;
    }
    // Reported like any other load, so a failed write says why in red - `keepPendingReport`'s rule.
    const stored = await runReported(
      () => storeReportOnly(pending.report, pending.text, phase.currentTurn),
      (message) => setStatus(failedStatus(message)),
      { prefix: `could not store turn ${phase.incomingTurn}` }
    );
    // `storeReportOnly` has written `turn 84 stored for history; still showing turn 83.`; a run of
    // several turns counts them all instead.
    const line = stored === true ? newAgeKeepStatus(phase) : null;
    if (line !== null) {
      setStatus(line);
    }
    settleAssistantFetch(stored === true ? keptOutcome(phase) : { kind: "notLoaded" });
  }, [storeReportOnly, settleAssistantFetch]);

  /**
   * One press of Fetch on a New Origins game: post the site's own download form with what the
   * dialog was given, and put what came back on screen - asking first when it would replace
   * something.
   *
   * The credentials arrive from the dialog for this one call and are kept nowhere, and nothing is
   * logged: a reply from this host can echo an orders document carrying the password in cleartext.
   */
  const fetchFromNewOrigins = useCallback(
    async (factionNumber: string, password: string) => {
      if (pbemTransport === undefined || openGameId === null) {
        return;
      }
      const transport = pbemTransport;
      // The game this run belongs to, captured now: the player may have left it before this lands.
      const runGameId = openGameId;
      const controller = new AbortController();
      originsAbort.current = controller;
      originsAbandoned.current = false;

      const outcome = await runNewOriginsFetch(
        { factionNumber, password },
        {
          download: (id, secret) =>
            downloadNewOriginsReport(transport, id, secret, controller.signal),
          parse: (text) => parseReport(text),
          // From `viewerRef`, not from the render's `parsed`: this closure holds whatever was on
          // screen when Fetch was pressed, and back-to-back fetches must route on what is there now.
          current: () =>
            viewerRef.current === null
              ? null
              : {
                  factionId: viewerRef.current.header.factionId,
                  turnNumber: viewerRef.current.header.turnNumber
                },
          onPhase: (phase) => setOriginsPhase(phase),
          abandoned: () => originsAbandoned.current || originsAbort.current !== controller
        }
      );

      if (originsAbort.current !== controller) {
        // The dialog was dismissed or replaced while this ran, so it is told nothing.
        return;
      }
      originsAbort.current = null;
      if (openGameIdRef.current !== runGameId) {
        // A run headed for one game must not land in another.
        setOriginsPhase(null);
        return;
      }

      if (outcome.kind === "abandoned") {
        return;
      }
      if (outcome.kind === "refused") {
        // A typo is by far the commonest cause, so the password is cleared and refocused.
        setOriginsPhase({ kind: "ready", message: outcome.message, retype: true });
        return;
      }
      if (outcome.kind === "unreachable" || outcome.kind === "unreadable") {
        // Both fields keep what was typed: pressing Fetch again is the whole of the retry.
        setOriginsPhase({
          kind: "ready",
          message: outcome.kind === "unreachable" ? UNREACHABLE : UNREADABLE,
          retype: false
        });
        return;
      }

      if (outcome.arrival.kind === "askNewer" || outcome.arrival.kind === "askSame") {
        originsPending.current = { report: outcome.report, text: outcome.text };
        setOriginsPhase(outcome.arrival);
        return;
      }
      setOriginsPhase(null);
      if (outcome.arrival.kind === "load") {
        settleAssistantFetch(
          landedOutcome(await openFetchedReport(outcome.report, outcome.text), currentWorkingTurn())
        );
        return;
      }
      // `storeOnly` and `foreign`: `loadReport` routes both, and says so itself - the filing line
      // for the first, the strip under the header for the second. No status of our own.
      settleAssistantFetch(
        landedOutcome(await loadReport(outcome.text, FETCHED_REPORT_NAME), currentWorkingTurn())
      );
    },
    [
      pbemTransport,
      openGameId,
      parseReport,
      loadReport,
      openFetchedReport,
      settleAssistantFetch,
      currentWorkingTurn
    ]
  );

  /**
   * One press of Fetch: sign in with what the dialog was given, bring this turn's report, and -
   * when asked - every earlier turn the world holds that this game does not.
   *
   * The credentials arrive from the dialog for this one call and are kept nowhere; the token lives
   * inside `runNewAgeFetch` and dies with it. Nothing is logged.
   */
  const fetchFromNewAge = useCallback(
    async (factionNumber: string, password: string, scope: NewAgeFetchScope) => {
      if (newAgeApi === null || newAgeWorld === null || openGameId === null) {
        return;
      }
      const api = newAgeApi;
      const worldName = newAgeWorld.worldName;
      // The game this run belongs to, captured now: the refresh at the end writes into whatever
      // game is open when it lands, and the player may have left this one meanwhile.
      const runGameId = openGameId;
      const runGame = game;
      const controller = new AbortController();
      fetchAbort.current = controller;
      fetchAbandoned.current = false;
      /** Whether the run ever reached a per-turn fetch, so a refresh could find something new. */
      let reachedTurns = false;
      /** What `loadReport` did with this turn's own report, for the assistant's answer. */
      let landed: ReportLoadOutcome | undefined;
      /** This turn's report, parsed, when the run holds it back for Keep / Open (ah-1y7yi). */
      let incoming: ParsedReport | null = null;

      const outcome = await runNewAgeFetch(scope, { factionNumber, password }, worldName, {
        login: (id, secret) => api.login(id, secret, controller.signal),
        report: (token) => api.report(token, controller.signal),
        // Asks before the screen is replaced, exactly as New Origins does: `decideArrival` is that
        // fetch's own rule. Anything it does not ask about - and a report that will not parse or is
        // unusable - goes through `loadReport`, which routes or refuses it as it always has.
        arrival: async (reportText) => {
          let report: ParsedReport;
          try {
            report = await parseReport(reportText);
          } catch {
            return { kind: "store" };
          }
          if (!judgeReportUsable(report).ok) {
            return { kind: "store" };
          }
          // From `viewerRef`, not the render's `parsed`: the turn on screen now, not at the press.
          const viewer = viewerRef.current;
          const arrival = decideArrival(
            viewer === null
              ? null
              : { factionId: viewer.header.factionId, turnNumber: viewer.header.turnNumber },
            { factionId: report.header.factionId, turnNumber: report.header.turnNumber }
          );
          if (arrival.kind === "askNewer" || arrival.kind === "askSame") {
            incoming = report;
            return arrival;
          }
          return { kind: "store" };
        },
        historyTurns: (token) => api.historyTurns(token, controller.signal),
        historyReport: (token, turnNumber) =>
          api.historyReport(token, turnNumber, controller.signal),
        // `loadReport` is the same door a dropped file goes through, and it reports its own reason
        // on the status line - so a report it would not take is a `false` rather than a rejection.
        store: async (turnNumber, reportText) => {
          const name =
            turnNumber === null ? fetchedReportName(worldName) : fetchedTurnName(worldName, turnNumber);
          if (turnNumber !== null) {
            // Never onto the screen: while this turn is held for a question, a turn between the
            // screen and it is newer than the screen, and must be stored for history (ah-1y7yi).
            return (await loadReport(reportText, name, { historyOnly: true })) !== undefined;
          }
          newAgeStoringRun.current = controller;
          try {
            landed = await loadReport(reportText, name);
          } finally {
            if (newAgeStoringRun.current === controller) {
              newAgeStoringRun.current = null;
            }
          }
          return landed !== undefined;
        },
        heldTurns: () => ({
          stored: storedTurnsRef.current,
          workingTurn: currentWorkingTurn()
        }),
        onPhase: (phase) => {
          if (phase.kind === "fetchingTurn") {
            reachedTurns = true;
          }
          setFetchPhase(phase);
        },
        abandoned: () => fetchAbandoned.current || fetchAbort.current !== controller
      }, { fromBrowser: newAgeFromBrowser });

      let stillOurs = true;
      if (fetchAbort.current !== controller) {
        // The dialog was dismissed or replaced while this ran, so it is told nothing - but a
        // cancelled run still landed whatever it landed, and the picker below is refreshed for it.
        stillOurs = false;
      } else {
        fetchAbort.current = null;
      }
      // Read AFTER the clear above, so a plain cancel is not mistaken for a later run taking over.
      const superseded = fetchAbort.current !== null && fetchAbort.current !== controller;

      const aftermath = newAgeFetchAftermath({
        outcome,
        stillOurs,
        reachedTurns,
        superseded,
        sameGame: openGameIdRef.current === runGameId,
        workingTurn: currentWorkingTurn(),
        worldName
      });

      if (stillOurs) {
        settleAssistantFetch(newAgeRunOutcome(outcome, landed, currentWorkingTurn()));
      } else if (heldDecline.current?.run === controller) {
        // Dismissed while this run was landing this turn's report: the request whose Cancel was
        // held back hears what landed, or that nothing did - never a later request.
        const held = heldCancelOutcome(
          heldDecline.current,
          controller,
          assistantFetchRequest.current,
          landed,
          currentWorkingTurn()
        );
        heldDecline.current = null;
        if (held !== null) {
          answerAssistantFetch(held);
        }
      }
      if (aftermath.dialog.kind === "close") {
        setFetchPhase(null);
      } else if (aftermath.dialog.kind === "reopen") {
        setFetchPhase(aftermath.dialog.phase);
      } else if (aftermath.dialog.kind === "ask") {
        if (incoming !== null && outcome.kind === "held") {
          newAgePending.current = {
            report: incoming,
            text: outcome.reportText,
            phase: aftermath.dialog.phase,
            worldName
          };
        }
        setFetchPhase(aftermath.dialog.phase);
      }
      if (aftermath.status !== null) {
        setStatus(aftermath.status);
      }

      // From `viewerRef`, not from the render's `parsed`: this run is what put a report on screen,
      // and the closure still holds whatever was there when Fetch was pressed - `null`, on the
      // first fetch of a fresh game. Reading that would skip the refresh and leave every turn the
      // run stored out of the picker.
      const factionId = viewerRef.current?.header.factionId ?? null;
      // `runGame` and `factionId` are not decisions: they are the narrowing `listComparableTurns`
      // needs before it can be called at all, so they stay here rather than in the input.
      if (aftermath.relistTurns && runGame && factionId !== null) {
        const summaries = await runReported(
          () =>
            listComparableTurns(
              client,
              runGame.databasePath,
              runGame.manifest.metadata.gameId,
              factionId
            ),
          // Silent unless this dialog is still ours: a run the player cancelled says nothing, and
          // a red line about listing turns they did not ask to list would be exactly that.
          (message) => {
            if (stillOurs) {
              setStatus(failedStatus(message));
            }
          },
          { prefix: "could not list the turns to compare" }
        );
        const stillCurrent = newAgeListingStillCurrent({
          sameGame: openGameIdRef.current === runGameId,
          controllerIsOursOrCleared:
            fetchAbort.current === null || fetchAbort.current === controller
        });
        if (summaries !== undefined && stillCurrent) {
          setTurnSummaries(summaries);
        }
      }
    },
    [
      newAgeApi,
      newAgeWorld,
      openGameId,
      loadReport,
      currentWorkingTurn,
      client,
      game,
      newAgeFromBrowser,
      settleAssistantFetch,
      answerAssistantFetch,
      parseReport
    ]
  );

  /**
   * One send to a New Age world: sign in, then upload, every time.
   *
   * There is no session, so there is no token to reuse: the credentials are asked for at the
   * moment they are used and are kept nowhere, and the token is a local that dies with the call.
   */
  const sendToNewAge = useCallback(
    async (factionNumber: string, password: string) => {
      if (newAgeApi === null || newAgeWorld === null || openGameId === null) {
        return;
      }
      const controller = new AbortController();
      newAgeSendAbort.current = controller;

      setNewAgeSendPhase({ kind: "signingIn" });
      const login = await newAgeApi.login(factionNumber, password, controller.signal);
      if (newAgeSendAbort.current !== controller) {
        return;
      }
      if (login.kind !== "ok") {
        newAgeSendAbort.current = null;
        const { message, retype } = signInFailure(login, NEW_AGE_HOST, { fromBrowser: newAgeFromBrowser });
        setNewAgeSendPhase({ kind: "failed", message, retype });
        return;
      }

      setNewAgeSendPhase({ kind: "sending" });
      const bound = login.value.accessToken;
      const outcome = await performNewAgeSend({
        flush,
        upload: (text, boundary, signal) => newAgeApi.uploadOrders(bound, text, boundary, signal),
        // The unit descriptions are left out, exactly as the New Origins send does: the Export
        // menu's "keep the descriptions" choice is about a file for a person to read.
        ordersText: orders.ordersExportText(ordersDocument, ordersTemplateText, false),
        password,
        boundary: `----atlantis-hud-${crypto.randomUUID()}`,
        signal: controller.signal
      });
      // An aborted send closed the dialog, and an aborted upload may still have reached the world -
      // so nothing is claimed about what happened to it.
      if (newAgeSendAbort.current !== controller) {
        return;
      }
      newAgeSendAbort.current = null;
      if (outcome.kind === "expired") {
        // A 401 on the upload seconds after a successful login: the world changed its mind rather
        // than a session expiring, so the password is asked for again with that said plainly.
        setNewAgeSendPhase({ kind: "failed", message: FETCH_REFUSED_MID_RUN, retype: true });
        return;
      }
      setNewAgeSendPhase(outcome);
    },
    [
      newAgeApi,
      newAgeFromBrowser,
      newAgeWorld,
      openGameId,
      flush,
      ordersDocument,
      ordersTemplateText,
      orders
    ]
  );

  /** Cancel, Escape and the backdrop all mean the same thing: stop, and close. */
  const dismissSend = useCallback(() => {
    sendAbort.current?.abort();
    sendAbort.current = null;
    setSendPhase(null);
  }, []);

  /**
   * The assistant's request to send (ah-9vmbx.2), while one is waiting on the player: how to answer
   * it, its five-minute clock, and whether that clock ran out under a send still on its way. Cleared
   * the moment the request is answered, so it is answered exactly once.
   */
  const assistantRequest = useRef<{
    resolve: (outcome: AssistantSendOutcome) => void;
    timer: ReturnType<typeof setTimeout>;
    signal: AbortSignal;
    onAbort: () => void;
    lapsed: boolean;
  } | null>(null);
  /** What the open Send dialog adds for the assistant, or null for the player's own Send. */
  const [assistantPrompt, setAssistantPrompt] = useState<"asking" | "stopped" | null>(null);
  // The prompt as it stands, for the clock, the signal and the Send handlers, which run outside a
  // render. Set ahead of the render when the prompt stops, so no Send slips through in between.
  const assistantPromptNow = useRef(assistantPrompt);
  assistantPromptNow.current = assistantPrompt;
  // The phases as they stand, for the clock and the signal, which fire outside a render.
  const sendPhaseNow = useRef(sendPhase);
  sendPhaseNow.current = sendPhase;
  const newAgeSendPhaseNow = useRef(newAgeSendPhase);
  newAgeSendPhaseNow.current = newAgeSendPhase;

  const answerAssistantSend = useCallback((outcome: AssistantSendOutcome) => {
    const request = assistantRequest.current;
    if (request === null) {
      return;
    }
    assistantRequest.current = null;
    clearTimeout(request.timer);
    request.signal.removeEventListener("abort", request.onAbort);
    request.resolve(outcome);
  }, []);

  /**
   * The clock ran out, or the assistant gave up: the prompt stops asking. A send already on its way
   * is let finish - it may have reached the server - and the settle effect below decides then.
   */
  const stopAssistantPrompt = useCallback(() => {
    const request = assistantRequest.current;
    if (request === null) {
      return;
    }
    const phase = newAgeSendPhaseNow.current ?? sendPhaseNow.current;
    if (phase !== null && sendInFlight(phase)) {
      request.lapsed = true;
      return;
    }
    answerAssistantSend({ kind: "notAnswered" });
    assistantPromptNow.current = "stopped";
    setAssistantPrompt("stopped");
  }, [answerAssistantSend]);

  // A phase that ends the request answers it; a lapse held off by a send in flight lands once that
  // send comes back without a result.
  useEffect(() => {
    const request = assistantRequest.current;
    if (request === null) {
      return;
    }
    const turnNumber = parsed?.header.turnNumber ?? null;
    const settled =
      newAgeSendPhase !== null
        ? settledNewAgeSend(newAgeSendPhase, turnNumber)
        : sendPhase !== null
          ? settledOriginsSend(sendPhase, turnNumber)
          : null;
    if (settled !== null) {
      answerAssistantSend(settled);
      return;
    }
    const phase = newAgeSendPhase ?? sendPhase;
    if (request.lapsed && phase !== null && !sendInFlight(phase)) {
      answerAssistantSend({ kind: "notAnswered" });
      setAssistantPrompt("stopped");
    }
  }, [sendPhase, newAgeSendPhase, parsed?.header.turnNumber, answerAssistantSend]);

  // A shell going away answers what it was asked rather than leaving the assistant to the relay's
  // backstop.
  useEffect(() => () => answerAssistantSend({ kind: "notAnswered" }), [answerAssistantSend]);

  /** Cancel, Escape, the backdrop or Close: a request still waiting hears the player declined. */
  const dismissOriginsPrompt = useCallback(() => {
    answerAssistantSend({ kind: "declined" });
    setAssistantPrompt(null);
    dismissSend();
  }, [answerAssistantSend, dismissSend]);
  const dismissNewAgePrompt = useCallback(() => {
    answerAssistantSend({ kind: "declined" });
    setAssistantPrompt(null);
    dismissNewAgeSend();
  }, [answerAssistantSend, dismissNewAgeSend]);

  assistantSendRequest.current = (signal) => {
    const refusal = assistantSendRefusal({
      gameOpen: game !== null,
      sendRoad: openSend !== null,
      canSend: canSendOrders,
      offReason: sendOffReason,
      promptOpen: assistantRequest.current !== null,
      dialogOpen: sendPhase !== null || newAgeSendPhase !== null || hasOpenDismissLayers()
    });
    if (refusal !== null) {
      return Promise.resolve({ kind: "refused", reason: refusal });
    }
    if (signal.aborted || openSend === null) {
      return Promise.resolve({ kind: "notAnswered" });
    }
    const open = openSend;
    return new Promise<AssistantSendOutcome>((resolve) => {
      const onAbort = () => stopAssistantPrompt();
      assistantRequest.current = {
        resolve,
        timer: setTimeout(stopAssistantPrompt, ASSISTANT_SEND_WAIT_MS),
        signal,
        onAbort,
        lapsed: false
      };
      signal.addEventListener("abort", onAbort);
      setAssistantPrompt("asking");
      open();
      assistant?.requestAttention?.();
    });
  };

  // Switching game or world closes an assistant's prompt with the dialogs above, and the assistant
  // hears why. The player's own New Origins Send is left as it always was.
  useEffect(() => {
    if (assistantPromptNow.current === null) {
      return;
    }
    answerAssistantSend({ kind: "gameChanged" });
    setAssistantPrompt(null);
    dismissSend();
    dismissNewAgeSend();
  }, [openGameId, newAgeWorld?.worldId, answerAssistantSend, dismissSend, dismissNewAgeSend]);

  /** What the open dialog adds for the assistant: its line and reminders, or the stopped sentence. */
  const assistantPromptView: AssistantPrompt | undefined =
    assistantPrompt === null
      ? undefined
      : assistantPrompt === "stopped"
        ? { kind: "stopped" }
        : {
            kind: "asking",
            reminders: sendReminders(assistantChanges.views.length + assistantChanges.armyViews.length, ordersErrorCount)
          };

  // The phases as they stand, for the dismiss-stack listener, which fires outside a render.
  const fetchPhaseNow = useRef(fetchPhase);
  fetchPhaseNow.current = fetchPhase;
  const originsPhaseNow = useRef(originsPhase);
  originsPhaseNow.current = originsPhase;

  /**
   * Shows the assistant's Fetch dialog once nothing else is over the screen (ah-9vmbx.3). Rebuilt
   * every render, so it opens whichever Fetch this game has now.
   */
  const showQueuedAssistantFetch = useRef<() => void>(() => {});
  showQueuedAssistantFetch.current = () => {
    const request = assistantFetchRequest.current;
    if (request === null || request.shown) {
      return;
    }
    if (
      fetchPhaseNow.current !== null ||
      originsPhaseNow.current !== null ||
      sendPhaseNow.current !== null ||
      newAgeSendPhaseNow.current !== null ||
      hasOpenDismissLayers()
    ) {
      return;
    }
    if (fetchRoad === null) {
      // The game changed under a waiting request to one with no Fetch here.
      answerAssistantFetch({
        kind: "refused",
        reason:
          assistantFetchRefusal({ gameOpen: game !== null, fetchRoad: false, requestWaiting: false }) ?? ""
      });
      return;
    }
    request.shown = true;
    openFetch("thisTurn", "asking");
    assistant?.requestAttention?.();
  };

  assistantFetchHandler.current = (signal) => {
    const refusal = assistantFetchRefusal({
      gameOpen: game !== null,
      fetchRoad: fetchRoad !== null,
      requestWaiting: assistantFetchRequest.current !== null
    });
    if (refusal !== null) {
      return Promise.resolve({ kind: "refused", reason: refusal });
    }
    if (signal.aborted) {
      return Promise.resolve({ kind: "notAnswered" });
    }
    return new Promise<AssistantFetchOutcome>((resolve) => {
      // The assistant stopped waiting: an open dialog stays, with the other line, and fetching
      // still works; a request still waiting its turn is simply dropped.
      const onAbort = () => {
        const shown = assistantFetchRequest.current?.shown ?? false;
        answerAssistantFetch({ kind: "notAnswered" });
        if (shown) {
          setAssistantFetch("stopped");
        }
      };
      assistantFetchRequest.current = {
        resolve,
        signal,
        onAbort,
        unsubscribe: subscribeDismissLayers(() => showQueuedAssistantFetch.current()),
        shown: false
      };
      signal.addEventListener("abort", onAbort);
      showQueuedAssistantFetch.current();
    });
  };

  // A dialog closed: a request waiting its turn may now be shown. The assistant's line needs no
  // clearing here - it is drawn only inside a Fetch dialog, and every opening sets it afresh.
  useEffect(() => {
    showQueuedAssistantFetch.current();
  }, [fetchPhase, originsPhase, sendPhase, newAgeSendPhase]);

  // Switching game or world drops the request - the dialogs close with it above - and the
  // assistant hears the player did not answer. So does the shell going away.
  useEffect(() => {
    answerAssistantFetch({ kind: "notAnswered" });
    setAssistantFetch(null);
  }, [openGameId, newAgeWorld?.worldId, answerAssistantFetch]);
  useEffect(() => () => answerAssistantFetch({ kind: "notAnswered" }), [answerAssistantFetch]);

  /** Cancel, Escape or the backdrop on a Fetch dialog: the assistant's own hears it was declined. */
  const declineAssistantFetch = useCallback(() => {
    const request = assistantFetchRequest.current;
    // This turn's report is already landing and Cancel cannot stop it: the run answers with that.
    const storing = newAgeStoringRun.current;
    if (request?.shown && storing !== null) {
      heldDecline.current = { request, run: storing };
    } else if (request?.shown) {
      answerAssistantFetch({ kind: "declined" });
      setStatus(noticeStatus(ASSISTANT_FETCH_DECLINED));
    }
    setAssistantFetch(null);
  }, [answerAssistantFetch]);
  const dismissNewAgeFetchDialog = useCallback(() => {
    declineAssistantFetch();
    dismissFetch();
  }, [declineAssistantFetch, dismissFetch]);
  const dismissOriginsFetchDialog = useCallback(() => {
    declineAssistantFetch();
    dismissOriginsFetch();
  }, [declineAssistantFetch, dismissOriginsFetch]);

  // A rectangle belongs to the map it was dragged on. Switching game, loading another turn or
  // changing level leaves it describing somewhere else, so it goes and the dialog falls back to
  // the bounds of what is known here.
  useEffect(() => {
    setExportRect(null);
  }, [game?.manifest.metadata.gameId, level, rawReport]);

  /**
   * Writes the chosen rectangle out as a report-shaped file for an ally to read.
   *
   * The core is handed the same pair the planner takes - this turn's report and the remembered
   * map - so what is exported is everything known about the area, not just the hexes described
   * this month.
   */
  const exportMap = useCallback(
    async (rect: MapRect, content: MapExportContent) => {
      if (!rawReport) {
        return;
      }
      setExportError(null);
      await runReported(
        async () => {
          // A shell that can put the file where the player asks does, and the player picked the
          // place, so nothing needs to tell them afterwards where it went. The browser gets the
          // download it is capable of. A cancelled save dialog leaves the export dialog standing:
          // nothing was written, and closing it would look as though something had been.
          const path = await deliverMapExport(
            client,
            saveTextFile,
            rawReport,
            rememberedJson,
            level,
            parsed?.header.turnNumber ?? null,
            rect,
            content
          );
          if (path === null) {
            return;
          }
          setExportOpen(false);
        },
        setExportError,
        { busy: setExportBusy }
      );
    },
    [client, level, parsed, rawReport, rememberedJson, saveTextFile]
  );

  // Its own state rather than the existing `exportError`, which is drawn only inside
  // `MapExportDialog`: an error reported into that one while the planner is open would be shown
  // nowhere at all.
  const [studyOrdersError, setStudyOrdersError] = useState<string | null>(null);

  /** Saves a section of the study planner's Orders tab (`ah-lyg6.4.1`). A cancelled save is silent. */
  const saveStudyOrders = useCallback(
    async (fileName: string, text: string) => {
      setStudyOrdersError(null);
      await runReported(
        async () => {
          await deliverStudyOrdersExport(saveTextFile, fileName, text);
        },
        setStudyOrdersError,
        { busy: setExportBusy }
      );
    },
    [saveTextFile]
  );

  /**
   * Writes one or two Armies out as a battle file the simulator loads (`ah-1mpx.3`).
   *
   * Same contract as the map export above: a cancelled save dialog leaves this one standing,
   * because nothing was written and closing would look as though something had been.
   */
  const exportArmies = useCallback(
    async (attackers: ArmyRecord | null, defenders: ArmyRecord | null) => {
      setArmyExportError(null);
      await runReported(
        async () => {
          // Read through `getState()` rather than the subscribed value, so this callback's
          // dependency list does not churn as the scan lands.
          const path = await deliverArmyExport(
            saveTextFile,
            attackers,
            defenders,
            useBattleSkillsStore.getState().skills
          );
          if (path === null) {
            return;
          }
          setArmyExportId(null);
          // A finished export is worth a glance and nothing went wrong, which is `notice`.
          setStatus(noticeStatus(exportedStatus(attackers, defenders)));
        },
        setArmyExportError,
        { busy: setArmyExportBusy }
      );
    },
    [saveTextFile]
  );

  /**
   * Writes one forecast attack out as a battle file (`ah-7iyy0`). The Army export's contract: a
   * cancelled save dialog leaves the box standing and says nothing; a written file closes it, leaves
   * the Attacks window on the same attack, and says so at the top of the app.
   */
  const exportAttack = useCallback(
    async (exp: AttackExport) => {
      setAttackExportError(null);
      await runReported(
        async () => {
          const path = await deliverAttackExport(saveTextFile, exp, useBattleSkillsStore.getState().skills);
          if (path === null) {
            return;
          }
          setAttackExportKey(null);
          requestAnimationFrame(() => attackExportButtonRef.current?.focus());
          setStatus(noticeStatus(exp.status));
        },
        setAttackExportError,
        { busy: setAttackExportBusy }
      );
    },
    [saveTextFile]
  );
  const closeAttackExport = () => {
    setAttackExportKey(null);
    // As the Attacks window hands focus to its chip: a frame later, after a backdrop press is done.
    requestAnimationFrame(() => attackExportButtonRef.current?.focus());
  };
  const attackOnExport = attackExportKey === null ? undefined : attacks.find((attack) => attack.key === attackExportKey);
  // A box whose window closed, or whose attack an edit removed, is closed for good, rather than
  // coming back when the window reopens or an undo restores the order.
  const attackExportGone = attackExportKey !== null && (!attacksOpen || attackOnExport === undefined);
  useEffect(() => {
    if (attackExportGone) {
      setAttackExportKey(null);
    }
  }, [attackExportGone]);
  // Built once per change to the attack or the report, not on every render while the box is up.
  // The turn only stamps the snapshots' `seenTurn`, which the file never writes, so a report with
  // no turn number still exports rather than leaving the button doing nothing.
  const attackExport = useMemo(
    () =>
      attacksOpen && attackOnExport !== undefined && parsed
        ? attackExportOf(attackOnExport, parsed.regions, parsed.header.turnNumber ?? 0)
        : null,
    [attacksOpen, attackOnExport, parsed]
  );
  const attackExportReadinessNow = useMemo(
    () =>
      attackExport === null
        ? null
        : attackExportReadiness(attackExport, derivedSkills, derivedStatus === "scanning", unreadTurns),
    [attackExport, derivedSkills, derivedStatus, unreadTurns]
  );

  const factionLabel = factionLabelOf(parsed);
  const turnLabel =
    parsed?.header.turnNumber === null || parsed?.header.turnNumber === undefined
      ? null
      : String(parsed.header.turnNumber);

  /**
   * Opens (or closes) a header popover - closing whichever else was open, since only one is ever
   * shown at a time.
   *
   * Two popovers need more than the plain open/close every other one gets: opening the messages
   * panel lands on whichever list has something in it, and opening the turn picker fetches the
   * turns it lists - a list nobody asked to see is a database read this workspace does not need to
   * make on every report load, and closing the picker is not a reason to make it either. A listing
   * that fails closes the picker and warns, because an open picker over a stale list would claim
   * turns that may be gone (ah-k6i.1).
   */
  const handleOpenPopover = useCallback(
    async (id: HeaderPopoverId | null) => {
      if (id === "report" && reportCounts) {
        // Opens on whichever tab was open last, falling to the first one with something in it
        // (ah-30hg.2, round 4).
        setReportTab(turnReportOpeningTab(reportTab, reportCounts));
      }
      setOpenPopover(id);
      if (id !== "turns" || !game || !parsed?.header.factionId) {
        return;
      }
      const gameId = game.manifest.metadata.gameId;
      const factionId = parsed.header.factionId;
      const summaries = await runReported(
        () => listComparableTurns(client, game.databasePath, gameId, factionId),
        (message) => {
          // Nothing to pick from: closes the picker and reports the failure on the status line,
          // same exit as a comparison that would not load.
          setStatus(failedStatus(message));
          closePopover("turns");
        },
        { prefix: "could not list the turns to compare" }
      );
      if (summaries !== undefined) {
        setTurnSummaries(summaries);
      }
    },
    [client, game, parsed, reportTab, reportCounts, closePopover]
  );

  /**
   * Starts, switches or stops comparing against the clicked turn.
   *
   * Loads a turn only via `client.loadImportedTurn` (through `loadComparisonTurn`) and holds it in
   * `comparison` - never `setParsed`. The working turn's draft is keyed off `parsed`, and every
   * keystroke autosaves under that key; pointing `parsed` at the compared turn would make the next
   * autosave silently overwrite *that* turn's stored draft, in an app with no undo.
   *
   * Every exit here either starts/changes/clears the comparison or puts something on the status
   * line - a click that resolved neither used to fail silently on desktop with no dialog and no
   * explanation (ah-6l2).
   */
  const handleSelectComparisonTurn = useCallback(
    async (clickedTurn: number) => {
      const reportComparisonFailure = (message: string) => {
        setStatus(failedStatus(message));
        closePopover("turns");
      };
      const context = comparisonContextFor({
        game,
        workingTurn: parsed?.header.turnNumber ?? null,
        factionId: parsed?.header.factionId,
        currentTurn: comparison?.key.turnNumber ?? null,
        parse: reportParser(client, ruleset)
      });
      if (context === null) {
        reportComparisonFailure(`could not load turn ${clickedTurn} for comparison`);
        return;
      }
      await runReported(
        async () => {
          const pick = await pickComparisonTurn(client, context, clickedTurn);
          if (pick.changed) {
            setComparison(pick.comparison);
          }
          // Picking a turn is asking what changed, so the dialog opens on the same click - for the
          // turn already compared too, since reopening is the only thing left to want from it.
          if (clickedTurn !== context.workingTurn) {
            setChangesOpen(true);
          }
          closePopover("turns");
        },
        reportComparisonFailure,
        { prefix: `could not load turn ${clickedTurn} for comparison` }
      );
    },
    [client, comparison, game, parsed, ruleset, closePopover]
  );

  const comparedTurnChip = comparisonChipLabel(
    parsed?.header.turnNumber ?? 0,
    comparison?.key.turnNumber ?? null
  );

  // An open dialog reading a comparison that just vanished - game switch, a new working turn, or
  // the Turn chip's own ✕ - would show a blank or crash. One effect, keyed on the comparison
  // itself, closes it and forgets the orders it had loaded for the pair that is gone. (The
  // dialog's own dismissal runs the other way: it clears the comparison, and this then follows.)
  useEffect(() => {
    if (!comparison) {
      setChangesOpen(false);
      setComparedOrders(null);
    }
  }, [comparison]);

  // A tab read for one compared pair is not necessarily one the next pair should open on -
  // switching to a different compared turn starts the dialog back on Units, the default.
  useEffect(() => {
    setChangesTab("units");
  }, [comparison?.key.turnNumber]);

  // Loaded on the dialog's first open for a given compared turn, not eagerly: nobody asked to see
  // it and a stored draft read is a database hit this workspace does not need to make on every
  // comparison pick.
  useEffect(() => {
    if (!changesOpen || !comparison || !game) {
      return;
    }
    if (comparedOrdersFor(comparedOrders, comparison.key.turnNumber)) {
      return;
    }
    let cancelled = false;
    void (async () => {
      // A failed read falls back to the template, exactly as `documentFor` (`orderDraft.ts`)
      // does for the working turn's own draft - a database that will not open is not a reason
      // to tell the player their compared turn never had orders.
      let orderText: string | null = null;
      try {
        const draft = await client.loadOrderDraft(
          game.databasePath,
          game.manifest.metadata.gameId,
          comparison.key.factionId,
          comparison.key.turnNumber
        );
        orderText = draft?.orderText ?? null;
      } catch {
        orderText = null;
      }
      if (cancelled) {
        return;
      }
      const text = orderText ?? comparison.parsed.ordersTemplate?.text ?? null;
      setComparedOrders({ turnNumber: comparison.key.turnNumber, text });
    })();
    return () => {
      cancelled = true;
    };
  }, [changesOpen, comparison, game, client, comparedOrders]);

  /**
   * Whose mage sheets are held, and how old each is (ah-lyg6.1.3).
   *
   * Against the *loaded* turn, never the compared one: stepping back to compare turn 21 must not
   * turn every held sheet into news. Derived rather than stored - the rows are the store's.
   */
  const mageSheets = useMemo(
    () => heldMageSheetRows(alliedMages, parsed?.header.turnNumber ?? null),
    [alliedMages, parsed?.header.turnNumber]
  );
  const mageSheetChipLabel = useMemo(() => mageSheetChip(mageSheets), [mageSheets]);

  // An armed Forget belongs to an open popover: closing it any way at all - the chip, Escape, a
  // press outside - disarms. A game switch disarms too, and does not go through the popover: the
  // header popover stays open across one, so an arm against faction 17 in the game being left
  // would otherwise stand against faction 17 of the game being entered.
  useEffect(() => {
    if (openPopover !== "mageSheets") {
      setForgettingSheet(null);
    }
  }, [openPopover]);

  useEffect(() => {
    setForgettingSheet(null);
  }, [openGameId, gameEpoch]);

  /**
   * Forgets one faction's whole sheet, kept-stale mages included: the popover's unit is a faction.
   *
   * The write happens first and the status line is written from its outcome, as `discard` rethrows
   * on a failed write - a sheet that storage still holds must not read as forgotten.
   */
  const handleForgetMageSheet = useCallback(
    async (factionId: string) => {
      const row = mageSheets.find((candidate) => candidate.factionId === factionId);
      if (!game || !row) {
        setForgettingSheet(null);
        return;
      }
      try {
        await useAlliedMagesStore
          .getState()
          .discard(client, game, keysForFaction(alliedMages, factionId));
        setStatus(noticeStatus(forgottenStatusText(row)));
        // The chip is about to disappear from under the open popover.
        if (mageSheets.length === 1) {
          closePopover("mageSheets");
        }
      } catch {
        setStatus(failedStatus(forgetFailedText(row)));
      } finally {
        setForgettingSheet(null);
      }
    },
    [alliedMages, client, closePopover, game, mageSheets]
  );

  /** What changed between the working turn and the compared one; the orientation is `orientByTurn`'s. */
  const turnDiff = useMemo(() => {
    const workingTurn = parsed?.header.turnNumber ?? null;
    if (!parsed || !comparison || workingTurn === null) {
      return null;
    }
    const { older, newer, olderTurn, newerTurn } = orientByTurn<ParsedReport>(
      { turn: workingTurn, value: parsed },
      { turn: comparison.key.turnNumber, value: comparison.parsed }
    );
    return { diff: diffTurns(older, newer), older, newer, olderTurn, newerTurn };
  }, [parsed, comparison]);

  const ordersDiff = useMemo(() => {
    const workingTurn = parsed?.header.turnNumber ?? null;
    if (!turnDiff || !comparison || workingTurn === null) {
      return null;
    }
    if (!comparedOrdersReady(comparedOrders, comparison.key.turnNumber)) {
      return null;
    }
    const { older, newer } = orientByTurn<string>(
      { turn: workingTurn, value: ordersDocument },
      { turn: comparison.key.turnNumber, value: comparedOrders.text }
    );
    return orders.diffOrders(older, newer);
  }, [turnDiff, comparison, comparedOrders, parsed, ordersDocument, orders]);

  const ordersStillLoading = comparedOrdersLoading({
    dialogOpen: changesOpen,
    comparedTurn: comparison?.key.turnNumber ?? null,
    loaded: comparedOrders
  });

  const changesTabsList = useMemo(
    () => (turnDiff ? changesTabs(turnDiff.diff, ordersDiff) : []),
    [turnDiff, ordersDiff]
  );
  const changesUnitRows = useMemo(
    () => (turnDiff ? unitRows(turnDiff.diff.units, turnDiff.older, turnDiff.newer) : []),
    [turnDiff]
  );
  const changesRegionRows = useMemo(
    () => (turnDiff ? regionRows(turnDiff.diff.regions, turnDiff.older, turnDiff.newer) : []),
    [turnDiff]
  );
  const changesOrderRows = useMemo(
    () => (ordersDiff && turnDiff ? orderRows(ordersDiff, turnDiff.older, turnDiff.newer) : []),
    [ordersDiff, turnDiff]
  );

  /**
   * Selecting a changed unit or region is the way back to it: select on the map, close the
   * dialog. The dialog computes nothing else, following `BattlesDialog`'s `onShowOnMap`.
   *
   * The comparison itself stays: a player who jumped to one change is likely to want the next, and
   * the Changes chip reopens the dialog with one click. Only an explicit dismissal - Escape, the
   * backdrop, the close button - ends the comparison (`handleDismissChanges`).
   *
   * The map only ever renders the *working* turn, whichever side of the comparison that is - a
   * row naming a unit or region that exists only on the *other* side (added-only, removed-only,
   * or seen on only one side) carries an id the working map has never heard of. `goToUnit`
   * already answers "is this unit on the map I am showing" via `unitRegions`, so it is tried
   * first and only falls back to the row's own `regionId` - still worth selecting, since a
   * region can exist on the map even when the unit that once stood in it does not - when the
   * unit is not one of the working turn's own.
   */
  const handleSelectChangedUnit = useCallback(
    (unitId: string, regionId: string) => {
      if (unitRegions.has(unitId)) {
        goToUnit(unitId);
      } else {
        selectHex(regionId);
      }
      setChangesOpen(false);
    },
    [unitRegions, goToUnit, selectHex]
  );
  const handleSelectChangedRegion = useCallback(
    (regionId: string) => {
      selectHex(regionId);
      setChangesOpen(false);
    },
    [selectHex]
  );
  /**
   * Dismissing the dialog is done comparing. The comparison exists for this dialog and nothing
   * else reads it, so closing the one ends the other rather than leaving a ⇄ on the Turn chip to
   * be cleared by hand afterwards (the navigator, 2026-09-15). Clearing the comparison also closes
   * the dialog through the effect above; the explicit close here just spares one render of a
   * dialog with no pair.
   */
  const handleDismissChanges = useCallback(() => {
    setChangesOpen(false);
    setComparison(null);
  }, []);

  // Nothing until the games are known: rendering the gate first and the workspace a moment later
  // would flash "no game yet" at a player who has several.
  if (!gamesLoaded) {
    return <div className="h-full bg-ground" />;
  }

  // The same dialog on both screens below, because settings are not part of the workspace: they
  // are part of the application, and the application exists before any game does.
  // ah-sw92: the dot a newer version leaves on the gear, and on the About tab inside the dialog.
  const updateMark = updateMarkFor(appUpdate);
  const settingsPanel = (
    <SettingsDialog
      platformLabel={platformLabel}
      appUpdate={appUpdate}
      openExternal={openExternal}
      game={game ? workspaceGameOf(game) : null}
      busy={busy}
      error={gameError}
      onChangeMapSizes={changeMapSizes}
      onCheckRuleset={checkRulesetChange}
      onChangeRuleset={changeRuleset}
      onDismiss={() => setSettingsOpen(false)}
      assistant={assistant}
    />
  );

  // The keyboard layer's surfaces, mounted beside the settings dialog for the same reason it
  // is: they belong to the application, whichever screen is up.
  const keyboardPanels = (
    <>
      {helpOpen ? <ShortcutHelp isMac={isMacPlatform()} onDismiss={() => setHelpOpen(false)} /> : null}
      {gameDataOpen !== null && gameData !== null ? (
        <GameDataDialog
          index={gameData}
          initialEntryId={gameDataOpen.entryId}
          recruits={recruitSightings}
          onDismiss={() => setGameDataOpen(null)}
        />
      ) : null}
      {studyPlannerOpen && studyTree !== null ? (
        <StudyPlannerDialog
          key={studyPlannerReveal?.nonce ?? 0}
          reveal={studyPlannerReveal}
          groups={plannerGroupRows}
          seats={shelter}
          structureNames={shelterNamesByKey}
          after={plannerStanding}
          summaryLine={plannerSummaryLine(plannerGroupRows, apprentices)}
          emptyCopy={plannerEmptyCopy({ reportLoaded: parsed !== null, apprentices })}
          alliedStatus={alliedStatus}
          selectedUnitId={unit?.unitId ?? null}
          label={hexLabel}
          onSaveText={(fileName, text) => void saveStudyOrders(fileName, text)}
          ordersError={studyOrdersError}
          ordersDocument={ordersDocument}
          orders={orders}
          regionBanner={regionBanner}
          onWriteOrdersDocument={writeStudyOrdersDocument}
          readOrdersDocument={() => assistantDocument.current}
          tree={studyTree}
          plans={studyPlans}
          viewedTurn={parsed?.header.turnNumber ?? null}
          assumeSheltered={assumeMagesSheltered}
          onAssumeShelteredChange={setAssumeMagesSheltered}
          saveError={studyPlanError}
          onSavePlan={(factionId, unitId, change) =>
            void saveStudyPlan(factionId, unitId, change, "Could not save this plan.")
          }
          onSaveNote={(factionId, unitId, comment) =>
            void saveStudyPlan(factionId, unitId, { comment }, "Could not save this note. It is still here — keep typing and it will try again.")
          }
          onScheduleChange={(change) => void reshapeStudySchedule(change)}
          rule={teachingRule}
          onDismiss={() => {
            setStudyPlannerOpen(false);
            setStudyPlannerReveal(null);
          }}
        />
      ) : null}
      {magicTreeOpen !== null && magicTree !== null ? (
        <MagicTreeDialog
          tree={magicTree}
          initialTag={magicTreeOpen.tag}
          view={magicTreeView}
          onView={setMagicTreeView}
          graphViewport={magicGraphViewport}
          onGraphViewport={setMagicGraphViewport}
          // The tree closes as the dictionary opens, so the two reference views never stack.
          onOpenGameData={(entryId) => {
            setMagicTreeOpen(null);
            setGameDataOpen({ entryId });
          }}
          onDismiss={() => setMagicTreeOpen(null)}
          mages={mages}
          picked={picked}
          onPick={setPickedMage}
          label={hexLabel}
          reportLoaded={parsed !== null}
        />
      ) : null}
      {/* Last, so the palette draws over a key dialog it was summoned above (ah-mlls.5): they
          share the z-40 layer, and with the palette first an open study planner covered it -
          its rows could be reached by keyboard but not clicked. */}
      {paletteOpen ? (
        <CommandPalette entries={paletteEntries} onDismiss={() => setPaletteOpen(false)} />
      ) : null}
    </>
  );

  /**
   * The open tab's list, for the one report panel (ah-30hg.2).
   *
   * A function rather than an inline ternary chain because TypeScript will not narrow `messages`
   * from `reportCounts` being truthy - the two are separate values, however tightly related.
   */
  const reportBody = (tab: TurnReportTab): ReactNode => {
    if (!messages) {
      return null;
    }
    switch (tab) {
      case "problems":
        return (
          <ProblemsList
            hexes={problemsByHex}
            labelFor={hexLabel}
            onSelectHex={selectHex}
            onDismiss={() => closePopover("report")}
            known={knownUnitIds}
            onSelectUnit={(unitId, regionId) => goToUnit(unitId, "report", regionId)}
          />
        );
      case "engine":
        return (
          <TurnMessagesList
            kind="errors"
            lines={messages.errors}
            knownUnitIds={knownUnitIds}
            onSelectUnit={(unitId) => goToUnit(unitId)}
          />
        );
      case "unreadable":
        return <UnreadableLinesList entries={unreadable} />;
      case "events":
        return (
          <TurnMessagesList
            kind="events"
            lines={messages.events}
            knownUnitIds={knownUnitIds}
            onSelectUnit={(unitId) => goToUnit(unitId)}
          />
        );
    }
  };

  // No game means there is nowhere to put a report, an order or a remembered map, so the workspace
  // is not rendered at all and creating a game is the only thing on offer.
  if (!game) {
    return (
      <>
      <div className="contents" inert={stopped !== null}>
        <GameGate
          busy={busy}
          unavailable={heldNotice?.scope === "games-list"}
          error={gameError}
          onCreate={(name, rulesetId, mapSizes) => void createGame(name, rulesetId, mapSizes)}
          onImport={(file) => void importGameBackup(file)}
          settingsOpen={settingsOpen}
          onToggleSettings={() => setSettingsOpen((open) => !open)}
          updateMark={updateMark}
          settings={settingsPanel}
        />
        {keyboardPanels}
      </div>
      {heldNotice ? (
        <StorageHeldNotice
          placement="screen"
          words={heldNoticeWords(heldNotice)}
          retrying={heldNotice.retrying}
          onTryAgain={tryAgain}
        />
      ) : null}
      {stopped ? (
        <StorageStoppedNotice words={stoppedNoticeWords(stopped)} onReload={reloadStopped} />
      ) : null}
    </>
    );
  }

  return (
    <>
    <div className="flex h-full flex-col bg-ground text-ink" inert={stopped !== null}>
      <AppHeader
        gameName={game.manifest.metadata.gameName}
        levels={model.levels}
        openPopover={openPopover}
        onOpenPopover={(id) => {
          if (id === "games") {
            setGameError(null);
          }
          void handleOpenPopover(id);
        }}
        picker={
          <GamePicker
            games={games}
            currentGameId={game.manifest.metadata.gameId}
            busy={busy || heldNotice?.scope === "games-list"}
            error={gameError}
            onOpen={(gameId) => void openGameById(gameId)}
            onCreate={(name, rulesetId, mapSizes) => void createGame(name, rulesetId, mapSizes)}
            onDelete={deleteGame}
            onReset={resetGame}
            onExport={(gameId) => void exportGameBackup(gameId)}
            onImport={(file, mode) => void importGameBackup(file, mode)}
            onRename={renameGame}
          />
        }
        factionLabel={factionLabel}
        turnLabel={turnLabel}
        workingTurnNumber={parsed?.header.turnNumber != null ? comparedTurnChip.working : null}
        turnPicker={
          parsed?.header.turnNumber != null ? (
            <TurnPicker
              turns={turnSummaries}
              workingTurn={parsed.header.turnNumber}
              comparedTurn={comparison?.key.turnNumber ?? null}
              onSelect={(turnNumber) => void handleSelectComparisonTurn(turnNumber)}
            />
          ) : null
        }
        comparedTurnLabel={comparedTurnChip.compared}
        onStopComparing={() => {
          setComparison(null);
          closePopover("turns");
        }}
        assistantChip={assistantChanges.chipLabel}
        onShowAssistantChanges={assistantChanges.show}
        assistantChipRef={assistantChanges.chipRef}
        mageSheetChip={mageSheetChipLabel}
        mageSheetsPanel={
          <MageSheetsPanel
            rows={mageSheets}
            armedFactionId={forgettingSheet}
            onArm={setForgettingSheet}
            onCancel={() => setForgettingSheet(null)}
            onForget={(factionId) => void handleForgetMageSheet(factionId)}
            onDismiss={() => {
              setForgettingSheet(null);
              closePopover("mageSheets");
            }}
          />
        }
        mergedCount={mergedReports.length}
        mergedPanel={
          <MergedFactionsPanel
            turnLabel={turnLabel}
            merged={mergedReports}
            onDismiss={() => closePopover("merged")}
          />
        }
        factionPanel={
          dossier?.from === "attitudes" && openDossier ? (
            <MeasuredFactionDossier
              dossier={openDossier}
              {...dossierProps}
              onBack={() => setDossier(null)}
            />
          ) : (
          <FactionPanel
            factionName={parsed?.header.factionName ?? null}
            factionId={parsed?.header.factionId ?? null}
            factionTypes={parsed?.header.factionTypes ?? []}
            unclaimedSilver={parsed?.header.unclaimedSilver ?? null}
            status={parsed?.header.factionStatus ?? null}
            production={validated.production}
            students={validated.students}
            faction={validated.faction}
            unclaimedSilverUse={validated.unclaimedSilverUse}
            attitudes={parsed?.header.attitudes ?? null}
            mergedFactionIds={new Set(mergedReports.map((record) => record.mergedFactionId))}
            renderFactionName={(factionId, label) => (
              <button
                type="button"
                data-testid={`open-faction-dossier-${factionId}`}
                onClick={() => setDossier({ factionId, from: "attitudes" })}
                className="rounded underline decoration-dotted underline-offset-2 hover:text-brass-bright"
              >
                {label}
              </button>
            )}
            onOpenProduction={
              offersProduction
                ? () => {
                    closePopover("faction");
                    setProductionOpen(true);
                  }
                : undefined
            }
            onDismiss={() => closePopover("faction")}
          />
          )
        }
        status={status}
        counts={reportCounts}
        validation={validation}
        reportPanel={
          reportCounts ? (
            <TurnReportPanel
              counts={reportCounts}
              tab={reportTab}
              onTab={setReportTab}
              turnLabel={turnLabel}
              hexCount={problemsByHex.length}
              headerAction={
                reportTab === "unreadable" && unreadable.length > 0 ? (
                  <UnreadableCopyButton
                    entries={unreadable}
                    turnNumber={parsed?.header.turnNumber ?? null}
                    factionLabel={parsed ? unreadableFactionLabel(parsed.header) : null}
                  />
                ) : null
              }
              onDismiss={() => closePopover("report")}
              body={reportBody(reportTab)}
            />
          ) : null
        }
        tradeCount={tradeRoutes.length}
        tradePanel={
          <TradePanel
            routes={tradeRoutes}
            labelFor={hexLabel}
            onSelectHex={selectHex}
            onHoverRoute={setHoveredRoute}
            onDismiss={() => closePopover("trade")}
          />
        }
        battleCount={parsed?.battles.length ?? 0}
        battlesOpen={battlesOpen}
        onToggleBattles={() =>
          setBattlesOpen((open) => {
            // Opening the chip selects the first battle, so the dialog is never empty - candidate
            // B of docs/ui/battles-view.html, chosen with the navigator.
            if (!open) {
              setSelectedBattleIndex(0);
            }
            return !open;
          })
        }
        attackCount={attacks.length}
        attacksOpen={attacksOpen}
        attacksChipRef={attacksChipRef}
        onToggleAttacks={() =>
          setAttacksOpen((open) => {
            // Opening selects the first row, so the window is never empty.
            if (!open) {
              setSelectedAttackKey(attacks[0]?.key ?? null);
            }
            return !open;
          })
        }
        changesOpen={changesOpen}
        onToggleChanges={() => setChangesOpen((open) => !open)}
        busy={busy}
        importDisabled={heldNotice !== null}
        onImportReports={(files) => void importReports(files)}
        progress={importProgress}
        onExportOrders={() => resolveOrdersExport("plain")}
        canExport={ordersDocument.length > 0}
        exportButtonRef={exportButton}
        onSendOrders={openSend ?? undefined}
        canSend={canSendOrders}
        sendDisabledReason={sendOffReason}
        fetchControl={
          fetchRoad === null
            ? undefined
            : { label: FETCH_CONTROL_LABEL, onFetch: () => openFetch("thisTurn") }
        }
        importInputRef={importInput}
        onExportOrdersLong={() => resolveOrdersExport("long")}
        canExportLong={ordersDocument.length > 0 && ordersTemplateText !== null}
        onExportMap={() => openExport()}
        canExportMap={parsed !== null}
        onExportMageSheet={() => void exportMageSheet()}
        canExportMageSheet={parsed !== null && gameData !== null}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((open) => !open)}
        updateMark={updateMark}
        settings={settingsPanel}
      />

      {/*
        In the flow rather than over the map, so the map is pushed down until the question is
        answered. A decision the player has to make should not be dismissible by clicking elsewhere,
        which rules out the popover shape the other header panels use.
      */}
      {pendingLoad ? (
        <ForeignReportPrompt
          fileName={pendingLoad.fileName}
          incomingFactionLabel={pendingLoad.incoming.factionLabel}
          viewerFactionLabel={pendingLoad.viewer.factionLabel}
          incomingTurn={pendingLoad.incoming.turnNumber}
          viewerTurn={pendingLoad.viewer.turnNumber}
          canMerge={pendingLoad.canMerge}
          busy={busy}
          onMerge={mergeReport}
          onSwitch={switchFaction}
          onCancel={() => dispatchFileQuestion({ type: "closed" })}
        />
      ) : null}

      {/*
        The same shape again for one of our own map exports, which is a map and never a turn: two
        buttons, and nothing on screen changes until Add to map is pressed.
      */}
      {pendingMapExport ? (
        <MapExportPrompt
          pending={pendingMapExport}
          busy={busy}
          onAdd={addMapExport}
          onCancel={() => dispatchFileQuestion({ type: "closed" })}
        />
      ) : null}

      {/*
        The mages a new sheet left out, asked about once for the whole group. The sheet itself is
        already in: only these are still undecided.
      */}
      {pendingMissingMages ? (
        <MissingMagesPrompt
          pending={pendingMissingMages}
          busy={busy}
          onDiscard={discardMissingMages}
          onKeep={keepMissingMages}
        />
      ) : null}

      {/*
        The orders-import twin of the prompt above: nothing changes until Replace is pressed, and
        Cancel touches nothing at all.
      */}
      {pendingOrdersImport ? (
        <OrdersImportPrompt
          fileName={pendingOrdersImport.fileName}
          factionLabel={pendingOrdersImport.factionLabel}
          turnNumber={pendingOrdersImport.turnNumber}
          unitCount={pendingOrdersImport.unitCount}
          emptiedCount={pendingOrdersImport.emptiedCount}
          busy={busy}
          onReplace={replaceOrdersImport}
          onCancel={() => dispatchFileQuestion({ type: "closed" })}
        />
      ) : null}

      {/*
        What a batch did, which nothing else on screen can say. A turn that failed to import leaves
        a map indistinguishable from one where the file was never chosen, so this is the only place
        the player finds out - hence a modal rather than the status line the header keeps for the
        single report it was sized for.
      */}
      {/*
        A report that names things the game's ruleset does not define, on its first opening
        (ah-fdmb). Before the Import summary, which waits for it to close.
      */}
      {reportCheck ? (
        <ReportCheckDialog
          key={reportCheck.opening}
          check={reportCheck.check}
          onChangeRuleset={async (rulesetId) => {
            await changeRuleset(rulesetId);
            // Every report the dialog holds by now, those that joined during the change included.
            const reports = reportCheckNow.current?.reports ?? reportCheck.reports;
            const next = checkOpenedReports(reports, rulesetId, await readShippedIndexes());
            if (next === null) {
              throw new Error(`the ${rulesetLabelOf(rulesetId)} ruleset could not be read`);
            }
            return next;
          }}
          onCopy={(check, rulesetId) => copyText(issueBody(check, rulesetLabelOf(rulesetId), APP_VERSION))}
          onGitHub={(check, rulesetId) => {
            const label = rulesetLabelOf(rulesetId);
            openExternal(issueUrl(issueTitle(label), issueBody(check, label, APP_VERSION)));
          }}
          onDiscord={(rulesetId) => {
            const discord = discordFor(rulesetId);
            if (discord !== null) {
              openExternal(discord.url);
            }
          }}
          onClose={() => {
            // From the ref: a summary queued since the last render is in it already.
            const [first, ...rest] = reportCheckNow.current?.then ?? reportCheck.then;
            setReportCheck(null);
            queuedSummaries.current = [...queuedSummaries.current, ...rest];
            if (first) {
              setImportSummary(first);
            }
          }}
        />
      ) : null}

      {importSummary ? (
        <ImportSummaryDialog
          summary={importSummary}
          onDismiss={() => {
            // The next batch's summary, when two met under one ruleset check.
            const [next, ...rest] = queuedSummaries.current;
            queuedSummaries.current = rest;
            setImportSummary(next ?? null);
          }}
        />
      ) : null}

      {/*
        A dirty orders import's diagnostics, listed at once rather than left for the problems chip
        to be opened - the navigator's choice for ah-470, drawn in docs/ui/orders-import.html.
      */}
      {ordersImportSummary ? (
        <OrdersImportSummaryDialog
          orders={orders}
          summary={ordersImportSummary}
          onDismiss={() => setOrdersImportSummary(null)}
        />
      ) : null}

      {/*
        The one question a batch asks. Raised before anything is written, so cancelling costs the
        player nothing but the reading.
      */}
      {pendingBatch ? (
        <ViewerFactionPrompt
          options={pendingBatch.options}
          onChoose={(factionId) => {
            const held = pendingBatch;
            setPendingBatch(null);
            void runBatch(held.batch, factionId);
          }}
          onCancel={() => setPendingBatch(null)}
        />
      ) : null}

      {assistantChanges.listed ? (
        <AssistantChangesPanel
          views={assistantChanges.views}
          armyViews={assistantChanges.armyViews}
          open={assistantChanges.open}
          panelRef={assistantChanges.panelRef}
          onClose={assistantChanges.close}
          onKeepAll={assistantChanges.keepAll}
          onKeep={assistantChanges.keep}
          onKeepArmy={assistantChanges.keepArmy}
          onRevert={revertAssistant}
          onSelectUnit={(unitId, regionId) => goToUnit(unitId, null, regionId === "" ? undefined : regionId)}
          // As picking it in the Armies list does; the cursor stays on the name in the panel.
          onSelectArmy={(armyId) => {
            if (useWorkspaceStore.getState().collapsed.units) {
              useWorkspaceStore.getState().togglePanel("units");
            }
            unitDock.current?.showArmy(armyId, { takeFocus: false });
          }}
        />
      ) : null}

      <div className="relative min-h-0 flex-1">
        <MapCanvas
          ref={mapCanvas}
          gameId={game?.manifest.metadata.gameId ?? null}
          model={model}
          notes={hexNotes}
          battles={battleHexIds}
          blocked={blockedHexIds}
          gates={gateMemory}
          viewedTurn={parsed?.header.turnNumber ?? null}
          theme={getMapTheme(mapThemeId)}
          level={level}
          selectedRegionId={selectedRegionId}
          selectionEpoch={selectionEpoch}
          pickEpoch={pickEpoch}
          onSelectRegion={selectHex}
          showStaleness={layers.staleness}
          showUnvisited={layers.unvisited}
          showTextures={showTextures}
          textureStyle={textureStyle}
          water={water}
          badges={badges}
          biomeSymbols={biomeSymbols}
          hexCoordinates={hexCoordinates}
          route={chooseRouteOverlay({
            movementLayerOn: layers.movement,
            plannerArmed: planner.armed,
            plan: route?.plan ?? null,
            trace: orderTrace?.path ?? null
          })}
          routeAnimationSpeed={animateMovement ? movementAnimationSpeed : null}
          animateTheme={animateMapTheme}
          routeRisk={layers.movement && route?.plan ? (route.risk?.hexes ?? []) : []}
          arrow={tradeArrow}
          highlightedRegionId={factionRing}
          highlightMode={factionPeek.mode}
          keepClear={dossierRect}
          // Gated on a report for the same reason the header button and the palette entry are:
          // there is nothing to export a map of until one is loaded, and a dialog that opened
          // anyway could only refuse.
          onMarquee={parsed ? (rect) => openExport(rect) : undefined}
          // So a map the game says wraps is drawn again either side of itself, and panning across
          // the seam runs into the next copy rather than into emptiness.
          shape={mapShape}
        />

        {/*
          `data-map-overlay` on each pane tells the map which of its edges is covered, so framing
          fits the world into the strip the player can actually see rather than centring it under
          a panel. The chips row is marked rather than the strip that holds it: an unmarked
          full-width wrapper would read as covering the map from left to right.
        */}
        {/*
          `z-20` for the splitters, which claim pointer events across the full width at `z-10` and
          took the controls of any panel long enough to reach one. How far down the row sits
          depends on the header's height, so this is not a fixed distance to design around; it is a
          stacking order.

          `z-30` on top of that, but only while one of the chips' menus is open, so the menu clears
          the panel column as well. That column is a later sibling at `z: auto`, and
          `MapViewControls`
          carries a `backdrop-blur` - a backdrop filter opens a stacking context, so an open menu's
          own `z-20` orders it only within this strip and can never lift it over the panels
          (ah-v09e). Nothing overlapped until the panes grew, at which point the Badges menu's
          lower rows landed on the units dock's title bar and stopped taking clicks.

          Conditional rather than always: lifting the strip to `z-30` unconditionally puts the
          closed chips row over the panels too, and it then swallows clicks meant for whatever sits
          under it - twelve smoke tests' worth, from the orders editor to the region panel. A menu
          is the only thing that needs to be above the panels, and only while it is open.
        */}
        {/*
          Right-aligned rather than centred (ah-ljil): the zoom buttons moved up from the map's own
          top-right corner into this strip, so the cluster sits where the hand already looks for
          them and every control that acts on the map view is in one place.
        */}
        <div className="pointer-events-none absolute inset-x-0 top-2.5 z-20 flex justify-end pr-2.5 has-[[aria-expanded='true']]:z-30">
          <div data-map-overlay="top">
            <MapViewControls
              onZoomBy={(steps) => mapCanvas.current?.zoomBy(steps)}
              onFrameAll={() => mapCanvas.current?.frameAll()}
            />
          </div>
        </div>

        {/*
          Region left, unit and orders right, units along the bottom.

          Laid out as a column rather than by absolute offsets. The units pane stands at its own
          dragged height (default twelve rows), exactly like the orders editor - ah-2r3 - so moving
          between hexes never resizes it; a short list simply leaves blank pane below.

          Nothing here takes clicks. Each panel claims its own (see `CollapsiblePanel`), so the
          gaps between them, and everything a folded panel gives up, stays live map rather than a
          transparent slab that swallows every hex under it.

          A folded panel's slot shrinks to its title bar and the space goes to the panel beside it -
          fold the unit panel and the orders editor takes the column. `panelLayout` decides which
          slot is the flexible one; only this file knows what sits next to what.
        */}
        <div className="pointer-events-none absolute inset-0 flex flex-col gap-2.5 p-2.5 pt-12">
          <div
            className="flex min-h-0 flex-1 justify-between gap-2.5"
            style={railRowStyle(collapsed) ?? undefined}
          >
            <div
              ref={leftRailRef}
              className="relative flex min-h-0 flex-col"
              style={railWidthStyle(leftRailWidthRem ?? RAIL_LEFT_DEFAULT_REM) ?? undefined}
              data-map-overlay="left"
            >
              <RegionPanel
                hex={hex}
                unknown={unknownHex}
                levels={model.levels}
                problems={findingsForHex(validated.diagnostics, hex?.regionId ?? null)}
                blocked={blockedHexIds.get(hex?.regionId ?? "")?.sentences ?? []}
                client={client}
                game={game}
                turn={parsed?.header.turnNumber ?? null}
                known={knownUnitIds}
                onSelectUnit={(unitId, regionId) => goToUnit(unitId, null, regionId)}
                gameData={gameData}
                remembered={rememberedFor(resourceMemory, hex?.regionId ?? "")}
                rememberedGate={gateMemory.get(hex?.regionId ?? "")}
                onOpenGameData={
                  gameData === null ? undefined : (entryId) => setGameDataOpen({ entryId })
                }
              />
              <RailSplitter
                side="left"
                rail={leftRailRef}
                widthRem={leftRailWidthRem}
                defaultRem={RAIL_LEFT_DEFAULT_REM}
                label="Resize region panel"
                onCommit={(rem) => setRailWidth("left", rem)}
              />
            </div>

            <div
              ref={rightRailRef}
              className="relative flex min-h-0 flex-col"
              style={railWidthStyle(rightRailWidthRem ?? RAIL_RIGHT_DEFAULT_REM) ?? undefined}
              data-map-overlay="right"
            >
              {/*
                The column's own scroller (ah-hgyl). In a window too short for both panels' floors,
                even after the units dock has yielded (`railRowStyle`), the column scrolls here
                instead of running on under the dock with the orders splitter. Inside the rail and
                not on it, so the rail's width splitter, which stands just outside its left edge,
                is not clipped away. The `-m-2 p-2` gives the panels' `shadow-lg` room inside the
                clip box, so the column looks the same as the region rail in every window; the
                splitter subtracts the padding when it measures the column.
              */}
              <div className="-m-2 flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-2">
                {/*
                  One slot for the unit and the movement planner, as two tabs. The column had 249px
                  at 1280x720 then (285px now) and two panels is what fits in it; stacking the planner as a third put
                  the orders editor underneath the units pane (ah-zh5i.2). The planner is still
                  behind its feature flag, off by default, and with it off this is the unit panel
                  exactly as it always was.
                */}
                <div className={slotClass(collapsed)}>
                  <UnitMovementSlot
                    unit={unit}
                    hex={hex}
                    preview={unitPreview}
                    gameData={gameData}
                    onOpenGameData={
                      gameData === null ? undefined : (entryId) => setGameDataOpen({ entryId })
                    }
                    magicTree={magicTree}
                    standing={
                      unit === null
                        ? null
                        : (mages.find((mage) => mage.unitId === unit.unitId) ?? null)
                    }
                    onOpenMagicTree={
                      magicTree === null ? undefined : (tag) => setMagicTreeOpen({ tag })
                    }
                    derivedSkills={unitDerivedSkills}
                    events={unitEvents}
                    totalEvents={eventMessages.length}
                    onOpenEvents={openTurnReportEvents}
                    planner={
                      movementPlanner
                        ? {
                            armed: planner.armed,
                            busy: planning,
                            answer: route,
                            onArm: armPlanner,
                            onClear: () => {
                              clearPlan();
                              setRoute(null);
                            },
                            onApply: applyRoute
                          }
                        : null
                    }
                  />
                </div>
                {!collapsed.unit && !collapsed.orders ? (
                  <PanelSplitter
                    slot={ordersSlotRef}
                    heightRem={ordersHeightRem}
                    defaultRem={ORDERS_DEFAULT_REM}
                    minRem={ORDERS_MIN_REM}
                    maxRem={ORDERS_MAX_REM}
                    drag={dragOrdersHeight}
                    label="Resize orders panel"
                    testId="panel-splitter"
                    onCommit={setOrdersHeight}
                  />
                ) : null}
                <div
                  ref={ordersSlotRef}
                  className={ordersSlotClass(collapsed, ordersHeightRem != null)}
                  style={ordersSlotStyle(collapsed, ordersHeightRem) ?? undefined}
                >
                  <OrdersPanel
                    unit={unit}
                    unitId={selectedUnitId}
                    formed={formedSelection}
                    orders={orders}
                    regionUnitIds={selectedUnitRegionIds}
                    hex={hex}
                    document={ordersDocument}
                    externalRevision={externalOrdersRevision}
                    ownFactionName={factionLabel ?? "your faction"}
                    onChange={onOrdersChange}
                    validated={validated}
                    save={save}
                    commands={orderCommands}
                    orderVocabulary={orderVocabulary}
                    snippets={snippets}
                    caretCompletions={caretCompletions}
                    editorRef={ordersEditor}
                    assistantRewrote={assistantRewroteUnit !== null && assistantRewroteUnit === selectedUnitId}
                    onWalkProblems={walkProblems}
                    onShowProblemsIn={showProblemsIn}
                    problemTargets={problemTargets}
                    onOpenProblem={openProblem}
                    walkPosition={
                      walkStop.standing && walkStop.index !== null
                        ? { at: walkStop.index + 1, of: problemTargets.length }
                        : null
                    }
                    walkedProblem={
                      walkStop.standing &&
                      walkStop.index !== null &&
                      problemTargets[walkStop.index]?.unitId === selectedUnitId
                        ? problemTargets[walkStop.index].problem
                        : null
                    }
                  />
                </div>
              </div>
              <RailSplitter
                side="right"
                rail={rightRailRef}
                widthRem={rightRailWidthRem}
                defaultRem={RAIL_RIGHT_DEFAULT_REM}
                label="Resize unit and orders panels"
                onCommit={(rem) => setRailWidth("right", rem)}
              />
            </div>
          </div>

          {!collapsed.units ? (
            <PanelSplitter
              slot={unitsSlotRef}
              heightRem={unitsHeightRem}
              defaultRem={UNITS_DEFAULT_REM}
              minRem={UNITS_MIN_REM}
              maxRem={UNITS_MAX_REM}
              drag={(startRem, deltaRem, hostRem) =>
                dragUnitsHeight(startRem, deltaRem, hostRem, railRowReserveRem(collapsed))
              }
              label="Resize units pane"
              testId="units-splitter"
              onCommit={setUnitsHeight}
            />
          ) : null}
          <div
            ref={unitsSlotRef}
            // `relative z-10`, the splitters' own layer, and later in the document than any of them
            // (ah-9r8k). A guard now rather than a cure: the right column once ran down over the
            // dock's title bar in a short window, and the orders splitter's `z-10` lifted it over
            // the dock, so a click on Add to army resized the orders panel. Since ah-hgyl the dock
            // yields and the column scrolls, so nothing of it reaches the dock; should that come
            // back, the dock still wins. Every popup it opens is portalled, so this caps none.
            className={`relative z-10 ${unitsSlotClass(collapsed, unitsHeightRem != null)}`}
            style={unitsSlotStyle(collapsed, unitsHeightRem) ?? undefined}
            data-map-overlay="bottom"
          >
            <UnitTableDock
              ref={unitDock}
              hex={hex}
              structuresByRegion={structuresByRegion}
              preview={hexPreview}
              ordersPreview={ordersPreview}
              getLongOrder={getLongOrder}
              getReportedLongOrder={getReportedLongOrder}
              getSilver={getSilver}
              silverWarnings={silverWarnings}
              silverShortHexes={silverShortHexes}
              onSelectUnit={(unitId, regionId) => goToUnit(unitId, null, regionId)}
              ownUnits={ownUnits}
              foreignUnits={foreignUnits}
              attitudes={parsed?.header.attitudes ?? null}
              unitsById={unitsById}
              currentTurn={parsed?.header.turnNumber ?? null}
              client={client}
              game={game}
              derivedSkills={shownDerivedSkills}
              // The header status line, which never expires: it stands until the next `setStatus`,
              // which is the existing behaviour and is right for a failure.
              onFailure={(message) => setStatus(failedStatus(message))}
              onExportArmy={(armyId) => setArmyExportId(armyId)}
              renderFactionName={(factionId, label) => (
                <button
                  type="button"
                  data-testid={`open-faction-dossier-${factionId}`}
                  // Not a tab stop, exactly as the in-row unit-id button beside it is not: the
                  // units table is one tab stop per row with a roving tabIndex, and a control
                  // inside a cell would put a second stop in every row of a three-hundred-row
                  // table. The keyboard route to a dossier is the attitudes list, which is
                  // rendered inline and fully tabbable (Copilot, #478).
                  tabIndex={-1}
                  onClick={(event) => {
                    // The row is itself a click target that selects the unit. Opening a dossier is
                    // not selecting a unit, so this click stops here.
                    event.stopPropagation();
                    const rect = event.currentTarget.getBoundingClientRect();
                    setDossier({ factionId, from: "units", at: { x: rect.left, y: rect.bottom } });
                  }}
                  className="rounded underline decoration-dotted underline-offset-2 hover:text-brass-bright"
                >
                  {label}
                </button>
              )}
            />
          </div>
        </div>
        {heldNotice ? (
          <StorageHeldNotice
            placement="workspace"
            words={heldNoticeWords(heldNotice)}
            retrying={heldNotice.retrying}
            onTryAgain={tryAgain}
          />
        ) : null}
      </div>
      {dossier?.from === "units" && openDossier ? (
        <FloatingFactionDossier at={dossier.at} dossier={openDossier} {...dossierProps} />
      ) : null}
      {sendPhase === null ? null : (
        <SendOrdersDialog
          // No report on screen means no faction name to show, but the orders still name an id -
          // and that id is what the server files the turn under, so it is the honest label.
          factionLabel={factionLabel ?? `Faction ${sendFactionId ?? "?"}`}
          turnNumber={parsed?.header.turnNumber ?? null}
          serverHost={uploadUrl === null ? "" : new URL(uploadUrl).host}
          phase={sendPhase}
          assistant={assistantPromptView}
          onSend={(password) => {
            // Once the assistant stopped waiting nothing may go out, whatever the dialog last drew.
            if (assistantPromptNow.current !== "stopped") {
              void sendOrders(password);
            }
          }}
          onDismiss={dismissOriginsPrompt}
        />
      )}
      {ordersExportWarning === null ? null : (
        <OrdersExportWarningDialog
          errorCount={ordersExportWarning.errorCount}
          onExport={() => {
            setOrdersExportWarning(null);
            deliverOrdersExport(ordersExportWarning.kind);
          }}
          onCancel={cancelOrdersExport}
          onShowErrors={showOrdersErrors}
        />
      )}
      {newAgeSendPhase === null || newAgeWorld === null ? null : (
        <NewAgeSendDialog
          worldName={newAgeWorld.worldName}
          // No report on screen means no faction name to show, but the orders still name an id -
          // and that id is what the world files the turn under, so it is the honest label.
          factionLabel={factionLabel ?? `Faction ${sendFactionId ?? "?"}`}
          turnNumber={parsed?.header.turnNumber ?? null}
          host={NEW_AGE_HOST}
          suggestedFactionNumber={
            parsed?.header.factionId && /^\d+$/.test(parsed.header.factionId)
              ? parsed.header.factionId
              : null
          }
          phase={newAgeSendPhase}
          assistant={assistantPromptView}
          onSend={(factionNumber, password) => {
            if (assistantPromptNow.current !== "stopped") {
              void sendToNewAge(factionNumber, password);
            }
          }}
          onDismiss={dismissNewAgePrompt}
        />
      )}
      {fetchPhase === null || newAgeWorld === null ? null : (
        <NewAgeFetchDialog
          rulesetLabel={newAgeRulesetLabel}
          worldName={newAgeWorld.worldName}
          host={NEW_AGE_HOST}
          turnNumber={parsed?.header.turnNumber ?? null}
          // Only when the report's own faction id is digits: prefilling anything else would put a
          // value in the field that the field then refuses.
          suggestedFactionNumber={
            parsed?.header.factionId && /^\d+$/.test(parsed.header.factionId)
              ? parsed.header.factionId
              : null
          }
          phase={fetchPhase}
          initialScope={fetchScopeOnOpen}
          assistant={assistantFetch ?? undefined}
          onFetch={(factionNumber, password, scope) =>
            void fetchFromNewAge(factionNumber, password, scope)
          }
          onKeep={() => void keepNewAgePending()}
          onOpen={() => void openNewAgePending()}
          onDismiss={dismissNewAgeFetchDialog}
        />
      )}
      {originsPhase === null ? null : (
        <NewOriginsFetchDialog
          host={NEW_ORIGINS_HOST}
          factionName={parsed?.header.factionName ?? null}
          factionNumber={parsed?.header.factionId ?? null}
          turnNumber={parsed?.header.turnNumber ?? null}
          // Only when the report's own faction id is digits: prefilling anything else would put a
          // value in the field that the field then refuses.
          suggestedFactionNumber={
            parsed?.header.factionId && /^\d+$/.test(parsed.header.factionId)
              ? parsed.header.factionId
              : null
          }
          phase={originsPhase}
          assistant={assistantFetch ?? undefined}
          onFetch={(factionNumber, password) =>
            void fetchFromNewOrigins(factionNumber, password)
          }
          onKeep={() => void keepPendingReport()}
          onOpen={() => void openPendingReport()}
          onDismiss={dismissOriginsFetchDialog}
        />
      )}
      {exportOpen ? (
        <MapExportDialog
          hexes={model.hexes}
          level={level}
          selection={exportRect}
          busy={exportBusy}
          error={exportError}
          refusal={mapExportRefusal(parsed?.header ?? null)}
          onExport={(rect, content) => void exportMap(rect, content)}
          onDismiss={() => setExportOpen(false)}
        />
      ) : null}
      {armyExportId !== null && parsed?.header.turnNumber != null ? (
        <ArmyExportDialog
          armies={armies}
          initialAttackerId={armyExportId}
          currentTurn={parsed.header.turnNumber}
          derived={derivedSkills}
          scanning={derivedStatus === "scanning"}
          unreadTurns={unreadTurns}
          busy={armyExportBusy}
          error={armyExportError}
          onExport={(attackers, defenders) => void exportArmies(attackers, defenders)}
          onDismiss={() => setArmyExportId(null)}
        />
      ) : null}
      {battlesOpen && parsed && parsed.battles.length > 0 ? (
        <BattlesDialog
          battles={parsed.battles}
          selectedIndex={selectedBattleIndex}
          onSelect={setSelectedBattleIndex}
          hexLabel={hexLabel}
          viewerFactionId={parsed.header.factionId}
          onShowOnMap={(regionId) => {
            selectHex(regionId);
            setBattlesOpen(false);
          }}
          onDismiss={() => setBattlesOpen(false)}
        />
      ) : null}
      {attacksOpen && parsed ? (
        <AttacksDialog
          attacks={attacks}
          selectedKey={selectedAttackKey}
          compact={attacksCompact}
          onToggleCompact={toggleAttacksCompact}
          onSelect={setSelectedAttackKey}
          onShowOnMap={(regionId) => {
            selectHex(regionId);
            setAttacksOpen(false);
          }}
          onGoToUnit={(unitId, regionId) => {
            setAttacksOpen(false);
            goToUnit(unitId, null, regionId);
          }}
          onExport={(key) => {
            setAttackExportError(null);
            setAttackExportKey(key);
          }}
          exportButtonRef={attackExportButtonRef}
          onDismiss={() => {
            // Closing hands focus back to the chip, unless the last attack went with it; going to a
            // unit or the map leaves focus wherever that selection puts it. The backdrop dismisses
            // on pointerdown, and that press's own mousedown would then move focus to the body once
            // the backdrop is gone, so focus is handed back a frame later, after the press.
            setAttacksOpen(false);
            requestAnimationFrame(() => attacksChipRef.current?.focus());
          }}
        />
      ) : null}
      {attackExport !== null && attackExportReadinessNow !== null ? (
        <AttackExportDialog
          exp={attackExport}
          readiness={attackExportReadinessNow}
          busy={attackExportBusy}
          error={attackExportError}
          onExport={() => void exportAttack(attackExport)}
          onDismiss={closeAttackExport}
        />
      ) : null}
      {productionOpen && parsed ? (
        <ProductionDialog
          view={productionView(validated.production, (regionId) => regionById.get(regionId))}
          onSelectHex={(regionId) => {
            selectHex(regionId);
            setProductionOpen(false);
          }}
          onDismiss={() => setProductionOpen(false)}
        />
      ) : null}
      {changesOpen && turnDiff ? (
        <ChangesDialog
          pairLabel={`turn ${turnDiff.olderTurn} → ${turnDiff.newerTurn}`}
          tab={changesTab}
          onTab={setChangesTab}
          tabs={changesTabsList}
          unitRows={changesUnitRows}
          unitsEmptyText={unitsEmptyText()}
          regionRows={changesRegionRows}
          regionsEmptyText={regionsEmptyText()}
          orderRows={changesOrderRows}
          ordersEmptyText={
            ordersStillLoading
              ? "Loading orders…"
              : ordersEmptyText(ordersDiff, comparison?.key.turnNumber ?? turnDiff.newerTurn)
          }
          onSelectUnit={handleSelectChangedUnit}
          onSelectRegion={handleSelectChangedRegion}
          onDismiss={handleDismissChanges}
        />
      ) : null}
      {keyboardPanels}
      {showPerformancePanel ? <PerformancePanel platformLabel={platformLabel} /> : null}
    </div>
    {stopped ? (
      <StorageStoppedNotice words={stoppedNoticeWords(stopped)} onReload={reloadStopped} />
    ) : null}
    </>
  );
}
