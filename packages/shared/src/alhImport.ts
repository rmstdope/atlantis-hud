/**
 * Recognising a map exported by **Atlantis Little Helper** (ALH, the "AH" client) on the way in.
 *
 * ALH's *Export Hexes* writes the game's own region blocks with no report header and, by default,
 * no turn stamp, so the file parses as a report that names neither a faction nor a turn - and was
 * refused as one, "the report does not name its faction" (gh-2064). It writes no marker, so the
 * absence itself, with hexes present, is the test. With *Include turn no for ACL* ticked it writes
 * AtlaClient's stamp instead, and is an AtlaClient map (`./atlaClientImport`).
 *
 * Nothing in it says when a hex was seen, so the core adds every hex as turn 0
 * (`crates/core/src/report/alh.rs`).
 */

import type { ParsedReport } from "@atlantis/core-client";

/**
 * The `merged_faction_id` a map imported from ALH is filed under.
 *
 * Must equal `ALH_SOURCE_ID` in `crates/core/src/report/alh.rs`.
 */
export const ALH_SOURCE_ID = "alh";

/** What the prompt and the batch summary call the client. */
export const ALH_LABEL = "Atlantis Little Helper";

/**
 * Whether this parse is a map exported by ALH: hexes, and no header naming a faction or a turn.
 *
 * Must answer as `is_alh_map` in `crates/core/src/lib.rs` does, which decides the merge - so a
 * header names a faction only with both its id and its name, and a turn only with both its number
 * and its month, which is what the core's `summarize` requires before it reports either. Asked
 * after our own marker and AtlaClient's stamp, so a file carrying either is that instead.
 */
export function isAlhMap(report: ParsedReport): boolean {
  const { factionId, factionName, turnNumber, month } = report.header;
  const namesFaction = factionId !== null && factionName !== null;
  const namesTurn = turnNumber !== null && month !== null;
  return !namesFaction && !namesTurn && report.regions.length > 0;
}
