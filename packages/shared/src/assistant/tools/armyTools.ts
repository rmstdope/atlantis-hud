/**
 * Assistant tools: the player's Armies: listing them, the assistant's own Armies, and the battle file the Export button writes.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import type { ArmyMemberRecord, ArmyRecord } from "@atlantis/core-client";
import { memberIsStale, unitsByIdIn } from "../../armies";
import type { ArmiesState } from "../../armiesStore";
import { changeAssistantArmy, createAssistantArmy } from "../assistantArmies";
import { battleFileOf, battleFileText, exportReadiness } from "../../armyExport";
import type { DerivedSkills } from "../../battleSkills";
import { type AssistantHostBase, type AssistantToolDefinition, type AssistantToolFamily, ok, refuse, requiredString, stringArg } from "./toolKit";

/** What this family needs of the host. */
export interface ArmyHost extends AssistantHostBase {
  /** The open game's Armies; `loading` until they are read, `failed` when they could not be. */
  armies(): readonly ArmyRecord[] | "loading" | "failed";
  /**
   * Saves an Army the assistant made or changed (ah-mjiv1) - `previous` is the Army as it stood,
   * `null` for a new one - and lists the change for the player. Rejects when it could not be saved.
   */
  writeArmy(next: ArmyRecord, previous: ArmyRecord | null): Promise<void>;
  /** What the battle-roster scan has recovered so far, as the Army export dialog reads it. */
  battleSkills(): { readonly skills: DerivedSkills; readonly scanning: boolean; readonly unreadTurns: number };
  /**
   * Writes `text` to `path`, replacing a battle file already there but no other file; rejects with
   * a sentence saying why it could not.
   */
  writeFile(path: string, text: string): Promise<void>;
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "list_armies",
    description:
      "The Armies saved in the HUD, each with its members as last seen: unit, faction, men, items, skills, whether it fights from behind, its combat spell, and whether it was missing from this turn's report; madeByAssistant marks the ones you made with create_army, the only ones change_army can change. An Army is what export_battle_file writes out for a battle simulator.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "create_army",
    description:
      "Make a new Army from units this turn's report shows - the faction's own, and other factions' units for a defending or enemy side - ready for export_battle_file. The name must not be one another Army in the game already has. The player sees the new Army in their Armies at once, marked as yours, and can keep or revert it. Answers the Army as list_armies shows it.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The new Army's name; not one another Army already has." },
        units: { type: "array", items: { type: "string" }, description: "The unit numbers to put in it, e.g. [\"7076\", \"2101\"]." }
      },
      required: ["name", "units"]
    }
  },
  {
    name: "change_army",
    description:
      "Add units to or remove units from an Army you made (list_armies marks those madeByAssistant); an Army the player built cannot be changed - make your own with create_army. Units added must be in this turn's report; units removed must be in the Army. Nothing changes if any of it is refused. The player sees the change at once. Answers the Army as list_armies shows it.",
    inputSchema: {
      type: "object",
      properties: {
        army: { type: "string", description: "The Army's id or name." },
        add: { type: "array", items: { type: "string" }, description: "Unit numbers to add." },
        remove: { type: "array", items: { type: "string" }, description: "Unit numbers to take out." }
      },
      required: ["army"]
    }
  },
  {
    name: "export_battle_file",
    description:
      "Write the battle file the HUD's Export button writes for an Army - one JSON file that both the atlantis.pekle.lv and the New Age battle simulators load - to a path you choose. Name the attacking and the defending Army by id or by name (from list_armies); one side may be left out. Answers with the path written, the number of units, and the caveats the Export dialog would show (units not seen this turn, foreign units without known skills, an empty side).",
    inputSchema: {
      type: "object",
      properties: {
        attackers: { type: "string", description: "The attacking Army's id or name." },
        defenders: { type: "string", description: "The defending Army's id or name." },
        path: {
          type: "string",
          description: "Where to write the file: an absolute path ending in .json, in a folder that exists. A battle file already there is replaced; any other file there is kept and the write refused."
        }
      },
      required: ["path"]
    }
  }
];

/**
 * The Armies the tools may answer from: the store's list once it has loaded for the open game.
 * A list still loading, or one left over from another game, is `loading` - the open game's load is
 * on its way - and only a failed load of the open game's own is `failed`, since retrying will not help.
 */
export function readyArmies(
  state: Pick<ArmiesState, "gameId" | "status" | "armies">,
  gameId: string
): readonly ArmyRecord[] | "loading" | "failed" {
  if (state.gameId !== gameId) {
    return "loading";
  }
  if (state.status === "error") {
    return "failed";
  }
  return state.status === "ready" ? state.armies : "loading";
}

/** Whose a member is, as a model reads it: `own`, `Name (id)`, or `unknown` for a hidden faction. */
function factionOf(member: ArmyMemberRecord): string {
  if (member.own) {
    return "own";
  }
  if (member.factionName !== null && member.factionId !== null) {
    return `${member.factionName} (${member.factionId})`;
  }
  return member.factionName ?? member.factionId ?? "unknown";
}

function armyMemberRow(member: ArmyMemberRecord, currentTurn: number | null) {
  return {
    unitId: member.unitId,
    name: member.name,
    faction: factionOf(member),
    men: member.men,
    regionId: member.regionId,
    seenTurn: member.seenTurn,
    notInThisTurn: currentTurn !== null && memberIsStale(member, currentTurn),
    items: member.items.map((item) => `${item.amount} ${item.tag}`).join(", "),
    skills: member.skills.map((skill) => `${skill.tag} ${skill.level}`).join(", "),
    behind: member.flags.includes("behind"),
    combatSpell: member.combatSpell?.tag ?? null
  };
}

/** An Army as `list_armies` and the Army writes answer it. */
function armyRow(army: ArmyRecord, currentTurn: number | null) {
  return {
    armyId: army.id,
    name: army.name,
    madeByAssistant: army.madeByAssistant === true,
    members: army.members.map((member) => armyMemberRow(member, currentTurn))
  };
}

/** A list of unit numbers an Army write names; empty when it is left out. */
function unitIdList(args: Record<string, unknown>, name: string): string[] {
  const value = args[name];
  if (value === undefined || value === null) {
    return [];
  }
  const ids = Array.isArray(value) ? value.map((entry: unknown) => textOfId(entry)) : null;
  if (ids === null || ids.some((id) => id === undefined)) {
    refuse(`"${name}" must be a list of unit numbers, e.g. ["7076", "2101"].`);
  }
  return ids as string[];
}

function textOfId(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim() !== "") {
    return value.trim();
  }
  return typeof value === "number" && Number.isInteger(value) ? String(value) : undefined;
}

/** Runs one Army rule, turning the sentence it throws into a refusal. */
function ruled<T>(rule: () => T): T {
  try {
    return rule();
  } catch (error: unknown) {
    refuse(error instanceof Error ? error.message : String(error));
  }
}

/** Saves an Army write through the host, answering it as `list_armies` would. */
async function savedArmyAnswer(host: ArmyHost, next: ArmyRecord, previous: ArmyRecord | null, turn: number) {
  try {
    await host.writeArmy(next, previous);
  } catch (error: unknown) {
    refuse(`The Army was not saved: ${error instanceof Error ? error.message : String(error)}`);
  }
  return ok(armyRow(next, turn));
}

function savedArmies(host: ArmyHost): readonly ArmyRecord[] {
  const armies = host.armies();
  if (armies === "loading") {
    refuse("The HUD is still loading this game's Armies; try again in a moment.");
  }
  if (armies === "failed") {
    refuse("The HUD could not read this game's Armies. Ask the player to open the game again.");
  }
  return armies;
}

/** The Army an argument names, by id or else by name ignoring case; `null` when it names none. */
function namedArmy(armies: readonly ArmyRecord[], args: Record<string, unknown>, side: string): ArmyRecord | null {
  const wanted = stringArg(args, side)?.trim();
  if (wanted === undefined || wanted === "") {
    return null;
  }
  const byId = armies.find((army) => army.id === wanted);
  if (byId) {
    return byId;
  }
  const byName = armies.filter((army) => army.name.toLowerCase() === wanted.toLowerCase());
  if (byName.length > 1) {
    refuse(`Several Armies are called "${wanted}"; name one by id: ${byName.map((army) => army.id).join(", ")}.`);
  }
  return byName[0] ?? refuse(`No Army is called "${wanted}". list_armies names every one the player has saved.`);
}

export const armyTools: AssistantToolFamily<ArmyHost> = {
  tools: TOOLS,
  async answer({ host, turn, name, args }) {
    const { parsed } = turn;
    switch (name) {
      case "list_armies": {
        const currentTurn = parsed.header.turnNumber;
        return ok(savedArmies(host).map((army) => armyRow(army, currentTurn)));
      }

      case "create_army": {
        const armies = savedArmies(host);
        const name = stringArg(args, "name") ?? "";
        const unitIds = unitIdList(args, "units");
        const currentTurn = parsed.header.turnNumber ?? refuse("This turn's report has no turn number, so no Army can be made from it.");
        const now = new Date().toISOString();
        const next = ruled(() =>
          createAssistantArmy({ armies, gameId: turn.gameId, name, unitIds, units: unitsByIdIn(parsed), turn: currentTurn, now })
        );
        return savedArmyAnswer(host, next, null, currentTurn);
      }

      case "change_army": {
        const armies = savedArmies(host);
        const army = namedArmy(armies, args, "army") ?? refuse("Name the Army to change, by id or by name (from list_armies).");
        const add = unitIdList(args, "add");
        const remove = unitIdList(args, "remove");
        const currentTurn = parsed.header.turnNumber ?? refuse("This turn's report has no turn number, so no Army can be changed from it.");
        const now = new Date().toISOString();
        const next = ruled(() => changeAssistantArmy({ army, add, remove, units: unitsByIdIn(parsed), turn: currentTurn, now }));
        return savedArmyAnswer(host, next, army, currentTurn);
      }

      case "export_battle_file": {
        const path = requiredString(args, "path");
        const armies = savedArmies(host);
        // With nothing saved, the dialog's own refusal says so better than "no Army is called ...".
        const attackers = armies.length === 0 ? null : namedArmy(armies, args, "attackers");
        const defenders = armies.length === 0 ? null : namedArmy(armies, args, "defenders");
        const currentTurn =
          parsed.header.turnNumber ?? refuse("This turn's report has no turn number, so its Armies cannot be exported.");
        const { skills, scanning, unreadTurns } = host.battleSkills();
        // The Export dialog's own decision, so the assistant is refused exactly when the player would be.
        const readiness = exportReadiness({ armies, attackers, defenders, currentTurn, derived: skills, scanning, unreadTurns });
        if (readiness.refusal !== null) {
          refuse(readiness.refusal);
        }
        if (readiness.waiting) {
          const scan = readiness.notices.find((notice) => notice.kind === "scanning");
          refuse(`${scan?.text ?? "Still reading this game's battle reports."} Try again in a moment.`);
        }
        try {
          await host.writeFile(path, battleFileText(battleFileOf(attackers, defenders, skills)));
        } catch (error: unknown) {
          refuse(`The file was not written: ${error instanceof Error ? error.message : String(error)}`);
        }
        return ok({ written: path, units: readiness.count, notices: readiness.notices.map((notice) => notice.text) });
      }

      default:
        return null;
    }
  }
};
