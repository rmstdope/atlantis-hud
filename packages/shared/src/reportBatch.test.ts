import { readAtlaClientMap } from "@atlantis/fixtures";
import { describe, expect, it } from "vitest";
import {
  aParsedReport,
  aReportHeaderInfo,
  aReportRegion,
  aReportUnit,
  type ReportUnit
} from "@atlantis/core-client";
import { chooseViewerFaction, planReportBatch, type BatchCandidate } from "./reportBatch";
import {
  REPORT_HAS_NOTHING_IN_IT,
  judgeReportUsable,
  type ReportUsability
} from "./reportLoadDecision";
import {
  MAP_EXPORT_HAS_NO_HEXES,
  MAP_EXPORT_NAMES_NO_FACTION,
  MAP_EXPORT_NAMES_NO_TURN,
  ATLACLIENT_MAP_HAS_NO_HEXES,
  MAP_EXPORT_NEEDS_A_MAP,
  type ReportImportSource
} from "./mapExportImport";
import {
  MAGE_SHEET_IS_YOUR_OWN,
  MAGE_SHEET_MARKER,
  MAGE_SHEET_NAMES_NO_FACTION,
  MAGE_SHEET_NAMES_NO_TURN,
  MAGE_SHEET_NEEDS_A_GAME,
  mageSheetIsOlder
} from "./mageSheetImport";

/** The classified source behind a candidate, built the way `classifyReportImport` would. */
function reportSource(
  kind: "report" | "mapExport" | "mageSheet",
  factionId: string | null,
  turnNumber: number | null,
  hasRegions = true,
  units: ReportUnit[] = []
): ReportImportSource {
  return {
    kind,
    report: aParsedReport({
      header: aReportHeaderInfo({ month: "January", factionId, turnNumber }),
      regions: hasRegions ? [aReportRegion({ units })] : []
    }),
    text:
      kind === "mapExport"
        ? "; Map export from Atlantis HUD"
        : kind === "mageSheet"
          ? MAGE_SHEET_MARKER
          : "Atlantis Report For:"
  };
}

/**
 * A candidate, named the way the summary will name it. `usable` is what `judgeReportUsable` would
 * have said about a report with this identity - `prepareBatch` computes it unconditionally, map
 * export or not, so both fixtures below share it.
 */
const file = (
  fileName: string,
  factionId: string | null,
  turnNumber: number | null,
  usable?: ReportUsability
): BatchCandidate => {
  const source = reportSource("report", factionId, turnNumber);
  return {
    fileName,
    source,
    usable: usable ?? judgeReportUsable(source.report),
    unreadableCount: 0
  };
};

/**
 * A map exported by AtlaClient, as `prepareBatch` would have marked it: no faction, no turn
 * header, and its turn read from the stamps in the text instead.
 */
const atlaClientMap = (fileName: string, over: { hasRegions?: boolean } = {}): BatchCandidate => {
  const built = reportSource("mapExport", null, null, over.hasRegions ?? true);
  const source = {
    kind: "atlaClientMap" as const,
    report: built.report,
    text: readAtlaClientMap("t16")
  };
  return {
    fileName,
    source,
    usable: judgeReportUsable(source.report),
    unreadableCount: 0
  };
};

/** One of our own map exports, as `prepareBatch` would have marked it. */
const mapExport = (
  fileName: string,
  factionId: string | null,
  turnNumber: number | null,
  over: { hasRegions?: boolean } = {}
): BatchCandidate => {
  const source = reportSource("mapExport", factionId, turnNumber, over.hasRegions ?? true);
  return {
    fileName,
    source,
    usable: judgeReportUsable(source.report),
    unreadableCount: 0
  };
};

/** An ally's mage sheet, as `prepareBatch` would have marked it. */
const mageSheet = (
  fileName: string,
  factionId: string | null,
  turnNumber: number | null,
  units: ReportUnit[] = [aReportUnit({ unitId: "1204", name: "Alrik", own: false })]
): BatchCandidate => {
  const source = reportSource("mageSheet", factionId, turnNumber, true, units);
  return {
    fileName,
    source,
    usable: judgeReportUsable(source.report),
    unreadableCount: 0
  };
};

const borg = (turnNumber: number | null, name = `f95-t${turnNumber}.rep`) =>
  file(name, "95", turnNumber);
const ally = (turnNumber: number | null, name = `f73-t${turnNumber}.rep`) =>
  file(name, "73", turnNumber);

describe("choosing whose faction a batch belongs to", () => {
  const decided = (factionId: string | null) => ({ kind: "decided", factionId });

  it("keeps the faction already on screen, however the batch is made up", () => {
    expect(chooseViewerFaction("95", [ally(71), ally(70), ally(69)])).toEqual(decided("95"));
  });

  /**
   * With nothing on screen there is no faction to keep, so the batch has to say. The player's own
   * run of turns is the bulk of any real selection; an ally contributes a report or two.
   */
  it("takes the faction with the most reports when nothing is on screen", () => {
    expect(chooseViewerFaction(null, [ally(71), borg(69), borg(70), borg(71)])).toEqual(
      decided("95")
    );
  });

  it("breaks a tie on the highest turn", () => {
    expect(chooseViewerFaction(null, [ally(70), borg(71)])).toEqual(decided("95"));
    expect(chooseViewerFaction(null, [ally(72), borg(71)])).toEqual(decided("73"));
  });

  it("ignores reports that name no faction", () => {
    expect(chooseViewerFaction(null, [file("notes.txt", null, null), ally(70)])).toEqual(
      decided("73")
    );
  });

  it("answers nothing when no report names a faction", () => {
    expect(chooseViewerFaction(null, [file("notes.txt", null, null)])).toEqual(decided(null));
    expect(chooseViewerFaction(null, [])).toEqual(decided(null));
  });

  /**
   * Two of your turns and two of an ally's: an ordinary selection, and one that ties on both the
   * count and the newest turn. Guessing here is expensive - picked wrongly, the ally's turns import
   * as yours and your own units stop being commandable - so the batch asks instead.
   */
  it("asks when two factions describe the batch equally well", () => {
    expect(chooseViewerFaction(null, [ally(71), borg(71), ally(2), borg(70)])).toEqual({
      kind: "ask",
      factionIds: ["73", "95"]
    });
  });

  /**
   * A report whose turn cannot be read is one the plan will throw away, so counting it decides the
   * viewer on the strength of files that never land. Three undated reports from an ally would
   * otherwise outvote two good turns of your own - and then be skipped, leaving your own reports
   * merged into the ally's map as though they were the visitor.
   */
  it("does not count reports whose turn cannot be read", () => {
    expect(
      chooseViewerFaction(null, [
        ally(null, "a.rep"),
        ally(null, "b.rep"),
        ally(null, "c.rep"),
        borg(70),
        borg(71)
      ])
    ).toEqual(decided("95"));
  });

  /** The question is only ever raised with nothing on screen: what is open already answers it. */
  it("does not ask when a faction is already on screen", () => {
    expect(chooseViewerFaction("95", [ally(71), borg(71), ally(2), borg(70)])).toEqual(
      decided("95")
    );
  });

  /**
   * A usable map export still names a faction and a turn, so it counts exactly as an ordinary
   * report would - the classification into a distinct `source.kind` must not change who this batch
   * is deemed to belong to.
   */
  it("counts map exports when choosing a viewer faction", () => {
    expect(
      chooseViewerFaction(null, [mapExport("map1.txt", "95", 70), mapExport("map2.txt", "95", 71)])
    ).toEqual(decided("95"));
  });
});

describe("planning a batch of reports", () => {
  const viewer = (factionId: string | null, turnNumber: number | null = null) => ({
    factionId,
    turnNumber
  });

  it("imports the viewer's own reports oldest turn first, whatever order they were chosen in", () => {
    const plan = planReportBatch(viewer("95"), [borg(71), borg(69), borg(70)]);

    expect(plan.steps).toEqual([
      { kind: "import", index: 1, fileName: "f95-t69.rep", turnNumber: 69, unreadableCount: 0 },
      { kind: "import", index: 2, fileName: "f95-t70.rep", turnNumber: 70, unreadableCount: 0 },
      { kind: "import", index: 0, fileName: "f95-t71.rep", turnNumber: 71, unreadableCount: 0 }
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it("ends on the newest own turn in the batch", () => {
    expect(planReportBatch(viewer("95"), [borg(69), borg(71), borg(70)]).finalTurn).toBe(71);
  });

  /**
   * Even when that turn is older than the one already open. The navigator chose this deliberately:
   * what you selected is what you end up looking at.
   */
  it("ends on the batch's newest own turn even when an older one is open", () => {
    expect(planReportBatch(viewer("95", 71), [borg(68), borg(69)]).finalTurn).toBe(69);
  });

  it("has no turn to end on when the batch holds none of the viewer's own reports", () => {
    expect(planReportBatch(viewer("95", 71), [ally(71)]).finalTurn).toBeNull();
  });

  it("merges another faction's report rather than switching to it", () => {
    const plan = planReportBatch(viewer("95"), [borg(71), ally(71)]);

    expect(plan.steps).toEqual([
      { kind: "import", index: 0, fileName: "f95-t71.rep", turnNumber: 71, unreadableCount: 0 },
      { kind: "merge", index: 1, fileName: "f73-t71.rep", turnNumber: 71, unreadableCount: 0 }
    ]);
  });

  /**
   * The ally's map is only worth anything once the turn it belongs to has been imported, so within
   * one turn the viewer's own report goes first however the files were chosen.
   */
  it("imports the viewer's own report before the allies of the same turn", () => {
    const plan = planReportBatch(viewer("95"), [ally(71), borg(71), ally(71, "f42-t71.rep")]);

    expect(plan.steps.map((step) => step.fileName)).toEqual([
      "f95-t71.rep",
      "f73-t71.rep",
      "f42-t71.rep"
    ]);
  });

  /**
   * An ally's account of a turn the viewer never played still fills in hexes the viewer has never
   * stood in, and the core refuses to overwrite a region seen on a later turn - so it can only add.
   */
  it("merges an ally's report for a turn the viewer has no report of", () => {
    const plan = planReportBatch(viewer("95"), [borg(70), borg(71), ally(69)]);

    expect(plan.steps).toEqual([
      { kind: "merge", index: 2, fileName: "f73-t69.rep", turnNumber: 69, unreadableCount: 0 },
      { kind: "import", index: 0, fileName: "f95-t70.rep", turnNumber: 70, unreadableCount: 0 },
      { kind: "import", index: 1, fileName: "f95-t71.rep", turnNumber: 71, unreadableCount: 0 }
    ]);
  });

  it("refuses an ally's report from a turn newer than the viewer's own newest", () => {
    const plan = planReportBatch(viewer("95"), [borg(71), ally(72)]);

    expect(plan.steps).toEqual([
      { kind: "import", index: 0, fileName: "f95-t71.rep", turnNumber: 71, unreadableCount: 0 }
    ]);
    expect(plan.skipped).toEqual([
      { index: 1, fileName: "f73-t72.rep", reason: "turn 72 is newer than your own turn 71" }
    ]);
  });

  /** With no own report in the batch, the turn on screen is what the ally may not overtake. */
  it("measures an ally against the turn on screen when the batch holds no own report", () => {
    const plan = planReportBatch(viewer("95", 71), [ally(71), ally(72)]);

    expect(plan.steps).toEqual([
      { kind: "merge", index: 0, fileName: "f73-t71.rep", turnNumber: 71, unreadableCount: 0 }
    ]);
    expect(plan.skipped).toEqual([
      { index: 1, fileName: "f73-t72.rep", reason: "turn 72 is newer than your own turn 71" }
    ]);
  });

  /**
   * The turn on screen is your own turn too, so an ally may speak for it whether or not the batch
   * happens to carry your report of it. Measuring only against the batch would throw away the
   * newest file in a selection whose point was to back-fill an old one.
   */
  it("lets an ally speak for the turn on screen while older turns are back-filled", () => {
    const plan = planReportBatch(viewer("95", 71), [borg(60), ally(71)]);

    expect(plan.steps).toEqual([
      { kind: "import", index: 0, fileName: "f95-t60.rep", turnNumber: 60, unreadableCount: 0 },
      { kind: "merge", index: 1, fileName: "f73-t71.rep", turnNumber: 71, unreadableCount: 0 }
    ]);
    expect(plan.skipped).toEqual([]);
    // Still the batch's own newest turn that ends up on screen, not the ally's.
    expect(plan.finalTurn).toBe(60);
  });

  it("skips a report that names no faction", () => {
    const plan = planReportBatch(viewer("95"), [borg(71), file("notes.txt", null, 71)]);

    expect(plan.steps).toHaveLength(1);
    expect(plan.skipped).toEqual([
      { index: 1, fileName: "notes.txt", reason: "the report does not name its faction" }
    ]);
  });

  it("skips a report whose turn cannot be read", () => {
    const plan = planReportBatch(viewer("95"), [borg(71), borg(null, "undated.rep")]);

    expect(plan.steps).toHaveLength(1);
    expect(plan.skipped).toEqual([
      { index: 1, fileName: "undated.rep", reason: "the report does not name its turn" }
    ]);
  });

  it("skips a report the shared judgement refuses, with its reason", () => {
    const empty = file("truncated.rep", "95", 71, {
      ok: false,
      reason: REPORT_HAS_NOTHING_IN_IT
    });
    const plan = planReportBatch(viewer("95"), [borg(71), empty]);

    expect(plan.steps).toHaveLength(1);
    expect(plan.skipped).toEqual([
      { index: 1, fileName: "truncated.rep", reason: REPORT_HAS_NOTHING_IN_IT }
    ]);
  });

  it("still skips a usable report when there is no faction of your own", () => {
    const plan = planReportBatch({ factionId: null, turnNumber: null }, [ally(71)]);

    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toEqual([
      {
        index: 0,
        fileName: "f73-t71.rep",
        reason: "there is no faction of your own to import it into"
      }
    ]);
  });

  it("keeps skipped reports in the order they were chosen", () => {
    const plan = planReportBatch(viewer("95"), [
      file("b.rep", null, 71),
      borg(71),
      file("a.rep", null, 70)
    ]);

    expect(plan.skipped.map((skip) => skip.fileName)).toEqual(["b.rep", "a.rep"]);
  });

  /**
   * Committing overwrites, so the file chosen last is the one that survives. Both are still walked:
   * refusing the earlier one would mean deciding which of two files for one turn is the real report,
   * and there is nothing here that could tell.
   */
  it("keeps both reports of a repeated turn, in the order they were chosen", () => {
    const plan = planReportBatch(viewer("95"), [borg(71, "first.rep"), borg(71, "second.rep")]);

    expect(plan.steps.map((step) => step.fileName)).toEqual(["first.rep", "second.rep"]);
  });

  /**
   * Both reports of a repeated turn are committed, so whichever the plan puts last is the one the
   * database keeps and the one put on screen.
   *
   * Pins that behaviour, not the mechanism behind it. Steps are pushed in the order the files were
   * chosen and `sort` has been stable since ES2019, so the comparator's explicit index tiebreak and
   * a bare reliance on stability are equivalent for every input this function can build - removing
   * the tiebreak leaves this green, which was checked rather than assumed. The tiebreak is there so
   * a reader can see the order being decided; this test is there so the order itself cannot drift.
   */
  it("orders two reports of one turn by the order they were chosen", () => {
    const plan = planReportBatch(viewer("95"), [
      borg(71, "third.rep"),
      borg(70, "first.rep"),
      borg(71, "second.rep")
    ]);

    expect(plan.steps.map((step) => step.fileName)).toEqual([
      "first.rep",
      "third.rep",
      "second.rep"
    ]);
  });

  /**
   * Two folders dragged together can hand over two files of one name, and sorting by turn moves
   * them apart. Every step therefore says which of the chosen files it means, not just what it was
   * called - a name is not an identity, and pairing a step with the wrong report's text would
   * import one turn under another turn's number.
   */
  it("says which of two identically named files each step means", () => {
    const plan = planReportBatch(viewer("95"), [borg(71, "turn.rep"), borg(69, "turn.rep")]);

    expect(plan.steps).toEqual([
      { kind: "import", index: 1, fileName: "turn.rep", turnNumber: 69, unreadableCount: 0 },
      { kind: "import", index: 0, fileName: "turn.rep", turnNumber: 71, unreadableCount: 0 }
    ]);
  });

  it("can do nothing at all with a batch whose faction it cannot tell", () => {
    const plan = planReportBatch(viewer(null), [file("notes.txt", null, 71)]);

    expect(plan.steps).toEqual([]);
    expect(plan.finalTurn).toBeNull();
    expect(plan.skipped).toEqual([
      { index: 0, fileName: "notes.txt", reason: "the report does not name its faction" }
    ]);
  });
});

/**
 * One of our own map exports among the files, which is a third kind of step entirely.
 *
 * A map export parses as a report and, from the viewer's own faction, used to take the batch's
 * `import` step - which replaces the stored report for that turn with a file that has no orders
 * template, no faction status, no events and possibly no units at all. That is the data loss this
 * whole group of tests exists to keep closed.
 */
describe("planning a batch holding a map export", () => {
  const viewer = (factionId: string | null, turnNumber: number | null = null) => ({
    factionId,
    turnNumber
  });

  it("never imports a map export as a turn, even from the viewer's own faction", () => {
    const plan = planReportBatch(viewer("95", 71), [mapExport("map.txt", "95", 71)]);

    expect(plan.steps).toEqual([
      { kind: "mapExport", index: 0, fileName: "map.txt", turnNumber: 71, hexesAdded: null, source: "ours" }
    ]);
    expect(plan.finalTurn).toBeNull();
  });

  /** An ally's report of turn 40 would be a merge; a map export of it is a map export. */
  it("lands a map export from an older turn", () => {
    const plan = planReportBatch(viewer("95", 71), [mapExport("map.txt", "73", 40)]);

    expect(plan.steps).toEqual([
      { kind: "mapExport", index: 0, fileName: "map.txt", turnNumber: 40, hexesAdded: null, source: "ours" }
    ]);
  });

  /**
   * The newer-than-your-own-turn rule is about an ally's account of a turn you have not reached.
   * A map export is not an account of a turn at all - each hex carries the age it was seen at - so
   * one written on a turn ahead of yours still lands.
   */
  it("lands a map export newer than the viewer's own turn, which an ally's report would not", () => {
    const plan = planReportBatch(viewer("95", 71), [mapExport("map.txt", "73", 90), ally(90)]);

    expect(plan.steps).toEqual([
      { kind: "mapExport", index: 0, fileName: "map.txt", turnNumber: 90, hexesAdded: null, source: "ours" }
    ]);
    expect(plan.skipped).toEqual([
      { index: 1, fileName: "f73-t90.rep", reason: "turn 90 is newer than your own turn 71" }
    ]);
  });

  /**
   * The refusals are the single-file path's own constants, so the batch and one file at a time say
   * one thing about the same file. `judgeReportUsable`'s sentences are about reports and would send
   * the player looking for the wrong thing.
   */
  it("skips a map export with nothing to add it to", () => {
    expect(planReportBatch(viewer(null), [mapExport("map.txt", "95", 71)]).skipped).toEqual([
      { index: 0, fileName: "map.txt", reason: MAP_EXPORT_NEEDS_A_MAP }
    ]);
  });

  /** No own turn in the batch and none on screen: there is no map for the hexes to land in. */
  it("skips a map export when there is no turn of the viewer's own anywhere", () => {
    const plan = planReportBatch(viewer("95", null), [mapExport("map.txt", "95", 71)]);

    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toEqual([
      { index: 0, fileName: "map.txt", reason: MAP_EXPORT_NEEDS_A_MAP }
    ]);
  });

  /**
   * The viewer's own missing turn is only ever the reason once the export's own three questions
   * are answered - a defect intrinsic to the file must be named first, or the player is sent
   * looking for a turn report when what is actually wrong is the file they just chose.
   */
  it("keeps an intrinsic map-export refusal ahead of a missing viewer turn", () => {
    const plan = planReportBatch(viewer("95", null), [mapExport("map.txt", null, 71)]);

    expect(plan.skipped).toEqual([
      { index: 0, fileName: "map.txt", reason: MAP_EXPORT_NAMES_NO_FACTION }
    ]);
  });

  it("lands a map export when the batch itself brings the turn to add it to", () => {
    const plan = planReportBatch(viewer("95", null), [mapExport("map.txt", "95", 71), borg(71)]);

    expect(plan.steps.map((step) => step.kind)).toEqual(["import", "mapExport"]);
  });

  it("skips a map export that does not say which faction wrote it", () => {
    expect(planReportBatch(viewer("95", 71), [mapExport("map.txt", null, 71)]).skipped).toEqual([
      { index: 0, fileName: "map.txt", reason: MAP_EXPORT_NAMES_NO_FACTION }
    ]);
  });

  it("skips a map export that does not say which turn it was written on", () => {
    expect(planReportBatch(viewer("95", 71), [mapExport("map.txt", "95", null)]).skipped).toEqual([
      { index: 0, fileName: "map.txt", reason: MAP_EXPORT_NAMES_NO_TURN }
    ]);
  });

  it("skips a map export with no hexes in it", () => {
    expect(
      planReportBatch(viewer("95", 71), [
        mapExport("map.txt", "95", 71, { hasRegions: false })
      ]).skipped
    ).toEqual([{ index: 0, fileName: "map.txt", reason: MAP_EXPORT_HAS_NO_HEXES }]);
  });

  /**
   * Load-bearing rather than cosmetic: `walkBatch` merges a map export under the turn the batch
   * ends on, and a batch that imports its own turn in the same run only has that turn once the
   * import step has run.
   */
  it("plans every map export after every report, in the order the files were chosen", () => {
    const plan = planReportBatch(viewer("95", 71), [
      mapExport("second-map.txt", "73", 90),
      borg(71),
      mapExport("first-map.txt", "73", 40),
      ally(70)
    ]);

    expect(plan.steps.map((step) => [step.kind, step.fileName])).toEqual([
      ["merge", "f73-t70.rep"],
      ["import", "f95-t71.rep"],
      ["mapExport", "second-map.txt"],
      ["mapExport", "first-map.txt"]
    ]);
  });
});

describe("a mage sheet in a batch", () => {
  it("plans a mage sheet as its own step, last, and never as an import", () => {
    const plan = planReportBatch({ factionId: "95", turnNumber: 71 }, [
      mageSheet("mages-Borg-turn-23.txt", "21", 23),
      borg(71),
      ally(71)
    ]);

    expect(plan.steps.map((step) => step.kind)).toEqual(["import", "merge", "mageSheet"]);
    expect(plan.steps[2]).toEqual({
      kind: "mageSheet",
      index: 0,
      fileName: "mages-Borg-turn-23.txt",
      turnNumber: 23,
      factionId: "21",
      factionLabel: "Borg TNG (21)",
      mageCount: 1,
      discarded: null
    });
  });

  it("sorts a run of sheets oldest first, whatever order they were chosen in", () => {
    const plan = planReportBatch({ factionId: "95", turnNumber: 71 }, [
      mageSheet("newer.txt", "42", 23),
      mageSheet("older.txt", "21", 19)
    ]);

    expect(plan.steps.map((step) => step.fileName)).toEqual(["older.txt", "newer.txt"]);
  });

  it("is never held to the newer-than-your-own-turn rule", () => {
    const plan = planReportBatch({ factionId: "95", turnNumber: 20 }, [
      mageSheet("mages.txt", "21", 71)
    ]);

    expect(plan.steps.map((step) => step.kind)).toEqual(["mageSheet"]);
    expect(plan.skipped).toEqual([]);
  });

  it("skips a sheet it cannot file, each in its own words", () => {
    const plan = planReportBatch({ factionId: null, turnNumber: null }, [
      mageSheet("nogame.txt", "21", 23)
    ]);
    expect(plan.skipped[0]?.reason).toBe(MAGE_SHEET_NEEDS_A_GAME);

    const rest = planReportBatch({ factionId: "95", turnNumber: 71 }, [
      mageSheet("nofaction.txt", null, 23),
      mageSheet("noturn.txt", "21", null),
      mageSheet("mine.txt", "95", 23)
    ]);
    expect(rest.steps).toEqual([]);
    expect(rest.skipped.map((skip) => skip.reason)).toEqual([
      MAGE_SHEET_NAMES_NO_FACTION,
      MAGE_SHEET_NAMES_NO_TURN,
      MAGE_SHEET_IS_YOUR_OWN
    ]);
  });

  it("skips a sheet another in the same batch supersedes, and keeps both of one turn", () => {
    const plan = planReportBatch({ factionId: "95", turnNumber: 71 }, [
      mageSheet("mages-Borg-turn-21.txt", "21", 21),
      mageSheet("mages-Borg-turn-23.txt", "21", 23)
    ]);

    expect(plan.steps.map((step) => step.fileName)).toEqual(["mages-Borg-turn-23.txt"]);
    expect(plan.skipped).toEqual([
      {
        index: 0,
        fileName: "mages-Borg-turn-21.txt",
        reason: mageSheetIsOlder("Borg TNG (21)", 23)
      }
    ]);

    const twins = planReportBatch({ factionId: "95", turnNumber: 71 }, [
      mageSheet("first.txt", "21", 23),
      mageSheet("second.txt", "21", 23)
    ]);
    expect(twins.steps.map((step) => step.fileName)).toEqual(["first.txt", "second.txt"]);
    expect(twins.skipped).toEqual([]);
  });

  it("is not counted when the batch decides whose it is", () => {
    // Two sheets and two of the player's own turns: a sheet is always an ally's, so counting them
    // would make the player the visitor in their own map.
    expect(
      chooseViewerFaction(null, [
        mageSheet("a.txt", "21", 23),
        mageSheet("b.txt", "21", 22),
        borg(70),
        borg(71)
      ])
    ).toEqual({ kind: "decided", factionId: "95" });
  });
});

describe("planning a batch holding a map exported by Atlantis Little Helper", () => {
  // As `prepareBatch` would have marked it: hexes under no header at all (gh-2064).
  const alhMap = (fileName: string): BatchCandidate => {
    const built = reportSource("report", null, null);
    const source = { kind: "alhMap" as const, report: built.report, text: "swamp (10,50) in Cebo.\n" };
    return { fileName, source, usable: judgeReportUsable(source.report), unreadableCount: 0 };
  };

  it("lands it as a map export rather than skipping it for naming no faction", () => {
    const plan = planReportBatch({ factionId: "95", turnNumber: 71 }, [alhMap("map.0612")]);

    expect(plan.steps).toEqual([
      { kind: "mapExport", index: 0, fileName: "map.0612", turnNumber: 0, hexesAdded: null, source: "alh" }
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it("is skipped when there is no map to add it to", () => {
    const plan = planReportBatch({ factionId: null, turnNumber: null }, [alhMap("map.0612")]);

    expect(plan.skipped).toEqual([{ index: 0, fileName: "map.0612", reason: MAP_EXPORT_NEEDS_A_MAP }]);
  });
});

describe("planning a batch holding a map exported by AtlaClient", () => {
  const viewer = (factionId: string | null, turnNumber: number | null = null) => ({
    factionId,
    turnNumber
  });

  it("lands it as a map export, naming no faction and taking its turn from the stamps", () => {
    const plan = planReportBatch(viewer("95", 71), [atlaClientMap("atlaclient-map.16")]);

    expect(plan.steps).toEqual([
      {
        kind: "mapExport",
        index: 0,
        fileName: "atlaclient-map.16",
        turnNumber: 16,
        hexesAdded: null,
        source: "atlaClient"
      }
    ]);
    expect(plan.skipped).toEqual([]);
  });

  /**
   * It names no faction at all, which for one of our own exports is a refusal - so a batch that
   * applied the faction rules to it would skip the one file this bead exists to import.
   */
  it("is not skipped for naming no faction", () => {
    const plan = planReportBatch(viewer("95", 71), [atlaClientMap("atlaclient-map.16")]);

    expect(plan.skipped).toEqual([]);
  });

  it("is skipped when it has no hexes in it", () => {
    const plan = planReportBatch(viewer("95", 71), [
      atlaClientMap("atlaclient-map.16", { hasRegions: false })
    ]);

    expect(plan.steps).toEqual([]);
    expect(plan.skipped).toEqual([
      { index: 0, fileName: "atlaclient-map.16", reason: ATLACLIENT_MAP_HAS_NO_HEXES }
    ]);
  });

  it("is skipped when there is no map to add it to", () => {
    const plan = planReportBatch(viewer(null, null), [atlaClientMap("atlaclient-map.16")]);

    expect(plan.skipped).toEqual([
      { index: 0, fileName: "atlaclient-map.16", reason: MAP_EXPORT_NEEDS_A_MAP }
    ]);
  });

  /**
   * An AtlaClient map names no faction, so it can never be a candidate for the viewer - and this
   * pins that the new branch did not start counting it as one.
   */
  it("never contributes to the choice of viewer faction", () => {
    expect(chooseViewerFaction(null, [atlaClientMap("atlaclient-map.16")])).toEqual({
      kind: "decided",
      factionId: null
    });
  });
});
