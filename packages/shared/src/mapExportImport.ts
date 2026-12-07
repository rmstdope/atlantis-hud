/**
 * Recognising one of our own files on the way in - a map export, or an ally's mage sheet - and
 * saying what a map export is worth adding.
 *
 * A map export is written in the game's own syntax, so it parses as a report and would otherwise
 * take the report path - which replaces the turn on screen with a file that has no orders template,
 * no faction status and no events. The marker on its first line is the whole test, and it is the
 * one string this module shares with the exporter that writes it.
 */

import type { ParsedReport, ReportRegion } from "@atlantis/core-client";
import { isAlhMap } from "./alhImport";
import { isAtlaClientMap } from "./atlaClientImport";
import { isMageSheet } from "./mageSheetImport";
import { firstLineOf } from "./firstLine";

/**
 * The first line every map export carries.
 *
 * Must equal `MAP_EXPORT_MARKER` in `crates/core/src/report/export.rs` byte for byte. Nothing
 * compiles a check between the two languages; the smoke suite's export-then-import round trip is
 * what actually catches a divergence, because a marker the shell does not recognise sends the file
 * down the report path.
 */
export const MAP_EXPORT_MARKER = "; Map export from Atlantis HUD";

/** Whether this file is one of our own map exports, judged on its first non-blank line. */
export function isMapExport(text: string): boolean {
  return firstLineOf(text) === MAP_EXPORT_MARKER;
}

/** A map export adds to a map; there has to be one to add to. */
export const MAP_EXPORT_NEEDS_A_MAP =
  "a map export adds to a map you already have — load a turn report first";
export const MAP_EXPORT_NAMES_NO_FACTION = "the map export does not say which faction wrote it";
export const MAP_EXPORT_NAMES_NO_TURN = "the map export does not say which turn it was written on";
export const MAP_EXPORT_HAS_NO_HEXES = "the map export has no hexes in it";
/**
 * The only refusal an AtlaClient map has of its own.
 *
 * It names no faction and no turn header, and that is normal rather than a fault - recognition
 * itself requires a stamp, which always carries the turn - so the other three cannot apply.
 */
export const ATLACLIENT_MAP_HAS_NO_HEXES = "the AtlaClient map has no hexes in it";
/** What the prompt calls a file that names no faction. */
export const ATLACLIENT_LABEL = "AtlaClient";

/**
 * A parsed file, classified once, that both the single-file and batch import routes consume.
 *
 * `report` and `text` are carried on both arms so downstream code keeps the parsed model and the
 * raw merge input without a parallel array or a cast back onto the other kind - `text` is what a
 * map export is merged with, and `report` is what a report either is loaded from or is judged for
 * usability.
 */
export type ReportImportSource =
  | { kind: "report"; report: ParsedReport; text: string }
  | { kind: "mapExport"; report: ParsedReport; text: string }
  | { kind: "atlaClientMap"; report: ParsedReport; text: string }
  | { kind: "alhMap"; report: ParsedReport; text: string }
  | { kind: "mageSheet"; report: ParsedReport; text: string };

/** The narrowed half of {@link ReportImportSource} that only a map export can be. */
export type MapExportImportSource = Extract<ReportImportSource, { kind: "mapExport" }>;

/** The narrowed half of {@link ReportImportSource} that only an AtlaClient map can be. */
export type AtlaClientMapImportSource = Extract<ReportImportSource, { kind: "atlaClientMap" }>;

/** The narrowed half of {@link ReportImportSource} that only an Atlantis Little Helper map can be. */
export type AlhMapImportSource = Extract<ReportImportSource, { kind: "alhMap" }>;

/** A map export whose three intrinsic questions - faction, turn, hexes - are all answered. */
export type UsableMapExport = {
  source: MapExportImportSource;
  factionId: string;
  turnNumber: number;
  firstRegion: ReportRegion;
};

export type MapExportUsability =
  | { ok: true; value: UsableMapExport }
  | { ok: false; reason: string };

/**
 * Classifies a parsed file as one of our own map exports or an ordinary report.
 *
 * The only production caller of {@link isMapExport}: everywhere else asks this function, or the
 * classified source it returns, rather than re-reading the marker.
 */
export function classifyReportImport(report: ParsedReport, text: string): ReportImportSource {
  // The mage-sheet marker first: both markers are `;` lines on the first line, and only one of
  // them can match, so the order is about reading rather than about correctness.
  if (isMageSheet(text)) {
    return { kind: "mageSheet", report, text };
  }
  if (isMapExport(text)) {
    return { kind: "mapExport", report, text };
  }
  // After our own marker, so a file carrying both is ours - the same order `plan_merge` uses.
  if (isAtlaClientMap(text)) {
    return { kind: "atlaClientMap", report, text };
  }
  // Last of the maps: it has no marker of its own, only the header it lacks (gh-2064) - the same
  // order `plan_merge` uses.
  if (isAlhMap(report)) {
    return { kind: "alhMap", report, text };
  }
  return { kind: "report", report, text };
}

/**
 * Whether a map export names a faction, names a turn, and has at least one hex - in that order,
 * the order a player reads a refusal in.
 *
 * Deliberately blind to map availability: a single-file load and a batch load each decide whether
 * there is a map to add to in their own way and at their own point in the routing, because that
 * precedence is deliberately not the same between the two (see `routeReport` and
 * `planReportBatch`).
 */
export function judgeMapExportUsable(source: MapExportImportSource): MapExportUsability {
  const { report } = source;
  if (report.header.factionId === null) {
    return { ok: false, reason: MAP_EXPORT_NAMES_NO_FACTION };
  }
  if (report.header.turnNumber === null) {
    return { ok: false, reason: MAP_EXPORT_NAMES_NO_TURN };
  }
  const firstRegion = report.regions[0];
  if (firstRegion === undefined) {
    return { ok: false, reason: MAP_EXPORT_HAS_NO_HEXES };
  }
  return {
    ok: true,
    value: {
      source,
      factionId: report.header.factionId,
      turnNumber: report.header.turnNumber,
      firstRegion
    }
  };
}

/**
 * How many of the file's hexes the player has never seen at all.
 *
 * Answered from the shell's own map model rather than by a second call into the core: "new to your
 * map" means "not in the map at all", which is exactly what the region ids the shell already holds
 * can say. The status line after the merge reports the core's own `newRegionCount`, so the two
 * numbers come from one definition of new.
 */
export function hexesNewToMap(report: ParsedReport, known: ReadonlySet<string>): number {
  return report.regions.filter((region) => !known.has(region.regionId)).length;
}
