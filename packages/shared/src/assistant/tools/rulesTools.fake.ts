import type { RulesReference } from "../rulesReference";

/** A Trident rules snapshot as the shell serves it, small enough to read in a test. */
export const TRIDENT_REFERENCE: RulesReference = {
  worldId: "newage-trident",
  label: "New Age: Trident",
  rulesUrl: "https://example.test/trident/rules",
  catalogueUrl: "https://example.test/trident/database",
  fetchedAt: "2026-09-29T00:17:16.414Z",
  edition: "NewAge 1.1 Rules — Trident",
  lastChange: "September 28, 2026",
  sections: [
    { anchor: "give", title: "GIVE", text: "GIVE\n\nGIVE [unit] [quantity] [item]\nA unit may give silver." },
    { anchor: "giveall", title: "GIVE ALL", text: "GIVE ALL\n\nGives everything." }
  ],
  data: [
    {
      section: "skills",
      name: "weaponsmith",
      tag: "WEAP",
      text: "weaponsmith [WEAP] 2: A unit with this skill may PRODUCE swords [SWOR]\n  from 2 iron [IRON] at a rate of 1 per 2 man-months."
    },
    { section: "items", name: "sword", tag: "SWOR", text: "sword [SWOR], weight 1." },
    { section: "items", name: "mithril sword", tag: "MSWO", text: "mithril sword [MSWO], weight 1." }
  ]
};

/** The fake shell's rules snapshots, by ruleset id; any other id is refused as the shell would. */
export async function servedReference(rulesetId: string): Promise<string> {
  if (rulesetId === "newage-trident") {
    return JSON.stringify(TRIDENT_REFERENCE);
  }
  throw new Error(`This build carries no rules snapshot for ${rulesetId}.`);
}

/** The rules tools' slice of a fake host: the shell's rules snapshots (ah-i9yiz). */
export function rulesFake() {
  return { host: { rulesReference: servedReference }, records: {} };
}
