/**
 * Assistant tools: this game's own data and rules: the game data by tag, and the world's rules and data pages as the HUD's snapshot has them.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import { rulesetById } from "../../rulesets";
import { dataEntriesFor, parseRulesReference, producersOf, provenance, type RulesReference, rulesSections, rulesSectionText, searchRulesText } from "../rulesReference";
import { type AssistantHostBase, type AssistantToolDefinition, type AssistantToolFamily, type AssistantTurn, ok, refuse, requiredString } from "./toolKit";

/** What this family needs of the host. */
export interface RulesHost extends AssistantHostBase {
  /**
   * The rules snapshot of the world `rulesetId` names, as the file's text (`rulesReference.ts`);
   * rejects with a sentence the assistant can read when this build has none or cannot read it.
   */
  rulesReference(rulesetId: string): Promise<string>;
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "get_game_data",
    description:
      "Look an item, skill or building up in this game's data by tag (e.g. \"SWOR\", \"COMB\") or by name: what it needs, what it costs, what it gives.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "A tag or a name." } },
      required: ["query"]
    }
  },
  {
    name: "list_rules_sections",
    description:
      "Every section of this game's own rules - the rules of the world the open game is played in, as this HUD's snapshot of them has it - by anchor and title, in page order. Read one with read_rules_section. Use these rules tools rather than fetching rules from the web, which may be another world's. Every answer names the world and the snapshot's date.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "read_rules_section",
    description:
      "Read one section of this game's own rules, whole, by its anchor (from list_rules_sections or search_rules, e.g. \"give\"). Names the world and the snapshot's date.",
    inputSchema: {
      type: "object",
      properties: { anchor: { type: "string", description: "The section's anchor." } },
      required: ["anchor"]
    }
  },
  {
    name: "search_rules",
    description:
      "Search this game's own rules, case-insensitively, for a word or phrase. Answers with each section that contains it - anchor, title and up to three matching lines - for read_rules_section. Names the world and the snapshot's date.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"]
    }
  },
  {
    name: "read_data_entry",
    description:
      "Read this game's own data page - the world's skill, item and object descriptions, every level of a skill - by tag (e.g. \"SWOR\") or name, as the page writes it: the full text, which can say more than get_game_data does. An item also carries producedBy when a skill on the page may PRODUCE it: the skill, its tag and level, the inputs as the page writes them (from), the rate, and how many one production makes as the page writes it (yield, e.g. \"equal to their skill level\"; null when the page says nothing). A query that fits several names answers with the names. Names the world and the snapshot's date.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", description: "A tag or a name." } },
      required: ["query"]
    }
  }
];

const MAX_RULES_MATCHES = 50;

function lookupGameData(rulesetText: string, query: string): { kind: string; tag: string; data: unknown }[] {
  const data = JSON.parse(rulesetText) as Record<string, unknown>;
  const entries: { kind: string; tag: string; data: unknown }[] = [];
  for (const kind of ["items", "skills", "buildings"]) {
    const section = data[kind];
    if (section && typeof section === "object") {
      for (const [tag, entry] of Object.entries(section as Record<string, unknown>)) {
        entries.push({ kind, tag, data: entry });
      }
    }
  }
  const wanted = query.trim().toLowerCase();
  const nameOf = (entry: { data: unknown }): string => {
    const name = (entry.data as { name?: unknown } | null)?.name;
    return typeof name === "string" ? name.toLowerCase() : "";
  };
  const exact = entries.filter((entry) => entry.tag.toLowerCase() === wanted || nameOf(entry) === wanted);
  if (exact.length > 0) {
    return exact;
  }
  return entries.filter((entry) => entry.tag.toLowerCase().includes(wanted) || nameOf(entry).includes(wanted));
}

/** The open world's rules snapshot, or a refusal naming why it cannot be read. */
async function openReference(host: RulesHost, turn: AssistantTurn): Promise<RulesReference> {
  const rulesetId =
    turn.rulesetId ?? refuse("This game records no ruleset, so the HUD cannot say which world's rules apply.");
  let text: string;
  try {
    text = await host.rulesReference(rulesetId);
  } catch (error: unknown) {
    refuse(error instanceof Error ? error.message : String(error));
  }
  try {
    return parseRulesReference(text);
  } catch (error: unknown) {
    const world = rulesetById(rulesetId)?.label ?? rulesetId;
    refuse(`The rules snapshot for ${world} could not be read: ${error instanceof Error ? error.message : String(error)}.`);
  }
}

export const rulesTools: AssistantToolFamily<RulesHost> = {
  tools: TOOLS,
  async answer({ host, turn, name, args }) {
    switch (name) {
      case "get_game_data": {
        const query = requiredString(args, "query");
        const rulesetText = turn.rulesetText ?? refuse("The game data has not loaded yet; try again in a moment.");
        const found = lookupGameData(rulesetText, query);
        return ok(found.length > 0 ? found : refuse(`Nothing in the game data is called "${query}".`));
      }

      case "list_rules_sections": {
        const reference = await openReference(host, turn);
        return ok({ ...provenance(reference), sections: rulesSections(reference) });
      }

      case "read_rules_section": {
        const anchor = requiredString(args, "anchor");
        const reference = await openReference(host, turn);
        const found = rulesSectionText(reference, anchor);
        if ("closest" in found) {
          const closest = found.closest.length > 0 ? ` Closest: ${found.closest.join(", ")}.` : " list_rules_sections names them all.";
          refuse(`The ${reference.label} rules have no section called "${anchor}".${closest}`);
        }
        return ok({ ...provenance(reference), source: reference.rulesUrl, ...found });
      }

      case "search_rules": {
        const query = requiredString(args, "query");
        const reference = await openReference(host, turn);
        const matches = searchRulesText(reference, query);
        const more = matches.length - MAX_RULES_MATCHES;
        return ok({
          ...provenance(reference),
          matches: matches.slice(0, MAX_RULES_MATCHES),
          ...(more > 0 ? { moreSections: more } : {})
        });
      }

      case "read_data_entry": {
        const query = requiredString(args, "query");
        const reference = await openReference(host, turn);
        const found = dataEntriesFor(reference, query);
        if ("entries" in found && found.entries.length === 0) {
          refuse(`Nothing on the ${reference.label} data page is called "${query}".`);
        }
        // The page carries no recipe on an item; it is in the skill level that PRODUCEs it.
        const withProducers =
          "entries" in found
            ? {
                entries: found.entries.map((entry) => {
                  const producedBy = entry.section === "items" && entry.tag !== null ? producersOf(reference, entry.tag) : [];
                  return producedBy.length > 0 ? { ...entry, producedBy } : entry;
                })
              }
            : found;
        return ok({ ...provenance(reference), source: reference.catalogueUrl, ...withProducers });
      }

      default:
        return null;
    }
  }
};
