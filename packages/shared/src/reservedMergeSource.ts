/**
 * The `merged_faction_id`s that name another client rather than a faction.
 *
 * A map imported from AtlaClient or from Atlantis Little Helper names no faction, so its
 * provenance row is filed under a reserved id. Everything that reads merged records as factions -
 * the command palette, the merged-reports panel's label - asks this one question, so a third
 * client cannot be special-cased in one place and missed in another (gh-2064 did exactly that).
 */

import { ALH_SOURCE_ID } from "./alhImport";
import { ATLACLIENT_SOURCE_ID } from "./atlaClientImport";

/** Whether this merged record's id names another client rather than a faction. */
export function isReservedMergeSource(mergedFactionId: string): boolean {
  return mergedFactionId === ATLACLIENT_SOURCE_ID || mergedFactionId === ALH_SOURCE_ID;
}
