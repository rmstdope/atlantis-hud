/**
 * What the Army export dialog decides, kept apart from how it looks.
 *
 * Third of the ah-1mpx family and the one the whole family exists for: an Army leaves the
 * application as one JSON battle file that two simulators load, <https://atlantis.pekle.lv> and the
 * New Age one at <https://atlantis-newage.com/simulator>. Each reads its own top-level keys and
 * ignores the other's (ah-mkwyo), so the player never says which simulator the file is for.
 *
 * Both formats were established by reading each simulator's own bundle rather than a published
 * example. Three facts about atlantis.pekle.lv's are bound into the functions below and are the
 * reason each is shaped as it is:
 *
 * 1. The loader **requires both `attackers` and `defenders` keys**. Missing either and it refuses
 *    the whole file with `Failed to parse the json, check json formatting!`.
 * 2. It accepts two shapes and sniffs which it was handed. We emit the simulator-native one, and
 *    **`skills` is always an array, even when empty** - on its own that guarantees the sniff picks
 *    the native branch.
 * 3. **Unrecognised skill and item abbreviations are dropped silently.** Nothing here tries to
 *    predict that; a file that loads is not a file that carried everything.
 *
 * And one about the New Age simulator's: it **refuses a side with no unit on it**, which is why that
 * half of the file alone holds a stand-in where a side is empty.
 *
 * Pure, like `mapExport.ts` beside it: no React, no store, no clock.
 */

import type { ArmyMemberRecord, ArmyRecord } from "@atlantis/core-client";

import { memberIsStale } from "./armies";
import { derivedSkillsFor, type DerivedSkills } from "./battleSkills";

/** One unit as atlantis.pekle.lv's own format wants it; `NewAgeUnit` is the other simulator's. */
export type BattleUnit = {
  /** `Name (number)` - what makes two units called "Scouts" tellable apart in the simulator. */
  name: string;
  /** Always present, even when empty: it is one of the keys the loader sniffs the format by. */
  skills: { abbr: string; level: number }[];
  items: { abbr: string; amount: number }[];
  /** Omitted entirely when the unit is not behind; `behind` is the only flag the simulator reads. */
  flags?: string[];
  /** Omitted entirely when the unit has no combat spell. */
  combatSpell?: string;
};

/** One side of the battle, as atlantis.pekle.lv reads it. */
export type BattleSide = { units: BattleUnit[] };

/** One unit as the New Age simulator's import reads it. */
export type NewAgeUnit = {
  /** The same `Name (number)` as `BattleUnit.name`, which is also how its report picker names one. */
  name: string;
  behind: boolean;
  mage: boolean;
  items: { abbr: string; count: number }[];
  skills: { abbr: string; level: number }[];
  /** Omitted entirely when the unit has no combat spell. */
  combat_spell?: string;
};

/** One side of the battle as the New Age simulator reads it. */
export type NewAgeSide = { units: NewAgeUnit[] };

/**
 * The whole file, one half per simulator. All four keys are always present: `attackers` and
 * `defenders` are atlantis.pekle.lv's, `attacker` and `defender` the New Age simulator's, and each
 * loader refuses the file without its own pair.
 */
export type BattleFile = {
  attackers: BattleSide;
  defenders: BattleSide;
  attacker: NewAgeSide;
  defender: NewAgeSide;
};

/** The line under the dialog's title, always there. */
export const BOTH_SIMULATORS_TEXT =
  "This file opens in both atlantis.pekle.lv and the New Age simulator.";

/** What the blank unit on an empty New Age side is called, so the player replaces it there. */
export const STAND_IN_NAME = "Stand-in — replace me";

/**
 * Skills that make a unit a mage to the New Age simulator: the list its own report picker tests,
 * alongside a set combat spell, when it fills in the same `mage` flag.
 */
const NEW_AGE_MAGE_SKILLS: ReadonlySet<string> = new Set(["MANI", "PATT", "FORC", "SPIR"]);

/** Silver is money rather than equipment, and the simulator has nothing to do with it. */
const SILVER_TAG = "SILV";

/** The one flag the simulator reads, as the parser writes it (`crates/core/src/report/unit.rs`). */
const BEHIND_FLAG = "behind";

/**
 * One remembered member as the simulator wants it.
 *
 * `derived` is required rather than optional on purpose: an optional one is a way for a caller to
 * silently export the old, empty-skilled file, which is the bug `ah-1mpx.6.2` exists to fix. A
 * caller with nothing to pass passes `NO_DERIVED_SKILLS`.
 */
export function battleUnitOf(member: ArmyMemberRecord, derived: DerivedSkills): BattleUnit {
  // A member's own skills when it has them; otherwise whatever a battle roster disclosed, which is
  // non-empty only for a foreign unit (`derivedSkillsFor`). Still always an array - it is the key
  // the simulator sniffs the file's format by.
  const recovered = derivedSkillsFor(derived, member);
  const unit: BattleUnit = {
    name: `${member.name} (${member.unitId})`,
    skills:
      member.skills.length > 0
        ? member.skills.map((skill) => ({ abbr: skill.tag, level: skill.level }))
        : recovered.map((skill) => ({ abbr: skill.tag, level: skill.level })),
    items: member.items
      .filter((item) => item.tag !== SILVER_TAG)
      .map((item) => ({ abbr: item.tag, amount: item.amount }))
  };

  // Written as omissions rather than empty values: the simulator reads what is there, and an
  // empty `flags` or a null `combatSpell` says something neither of us means.
  if (member.flags.includes(BEHIND_FLAG)) {
    unit.flags = [BEHIND_FLAG];
  }
  if (member.combatSpell !== null) {
    unit.combatSpell = member.combatSpell.tag;
  }

  return unit;
}

/** An Army's members in the order it holds them; `{ units: [] }` for a side nobody is on. */
export function battleSideOf(army: ArmyRecord | null, derived: DerivedSkills): BattleSide {
  return {
    units: army === null ? [] : army.members.map((member) => battleUnitOf(member, derived))
  };
}

function newAgeUnitOf(unit: BattleUnit): NewAgeUnit {
  const newAge: NewAgeUnit = {
    name: unit.name,
    behind: unit.flags?.includes(BEHIND_FLAG) ?? false,
    mage:
      unit.combatSpell !== undefined ||
      unit.skills.some((skill) => NEW_AGE_MAGE_SKILLS.has(skill.abbr)),
    items: unit.items.map((item) => ({ abbr: item.abbr, count: item.amount })),
    skills: unit.skills
  };
  if (unit.combatSpell !== undefined) {
    newAge.combat_spell = unit.combatSpell;
  }
  return newAge;
}

/**
 * The same side for the New Age simulator, built from the finished one so the two halves of the
 * file cannot disagree about who went out. A side with nobody on it holds one blank unit, because
 * that simulator refuses the file otherwise.
 */
export function newAgeSideOf(side: BattleSide): NewAgeSide {
  return {
    units:
      side.units.length === 0
        ? [{ name: STAND_IN_NAME, behind: false, mage: false, items: [], skills: [] }]
        : side.units.map(newAgeUnitOf)
  };
}

/** Both sides, for both simulators. Every key is always present - see `BattleFile`. */
export function battleFileOf(
  attackers: ArmyRecord | null,
  defenders: ArmyRecord | null,
  derived: DerivedSkills
): BattleFile {
  return battleFileOfMembers(attackers?.members ?? [], defenders?.members ?? [], derived);
}

/**
 * The same file from two lists of members rather than two Armies - what the Attacks window's export
 * (`attackExport.ts`, ah-7iyy0) hands over, since a forecast attack is no saved Army.
 */
export function battleFileOfMembers(
  attackers: readonly ArmyMemberRecord[],
  defenders: readonly ArmyMemberRecord[],
  derived: DerivedSkills
): BattleFile {
  const attackerSide: BattleSide = { units: attackers.map((member) => battleUnitOf(member, derived)) };
  const defenderSide: BattleSide = { units: defenders.map((member) => battleUnitOf(member, derived)) };
  return {
    attackers: attackerSide,
    defenders: defenderSide,
    attacker: newAgeSideOf(attackerSide),
    defender: newAgeSideOf(defenderSide)
  };
}

/** The file's text, indented as `gameBackup.ts` writes its own. */
export function battleFileText(file: BattleFile): string {
  return JSON.stringify(file, null, 2);
}

/**
 * A name as a file-name fragment: lower case, every run of anything else one `-`.
 *
 * `gameBackup.ts`'s `backupFileName` has the same intent and is deliberately not reused: it
 * preserves case and spaces, is welded to its own `.atlantis-hud-game.json` suffix, and its
 * character class is not exported. This is the intent, not the code.
 */
export function fileSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return slug === "" ? "army" : slug;
}

/** `northern-host-vs-coastal-watch.json`, or `northern-host.json` when one side is empty. */
export function battleFileName(
  attackers: ArmyRecord | null,
  defenders: ArmyRecord | null
): string {
  const names = [attackers, defenders].filter((army): army is ArmyRecord => army !== null);
  return `${names.map((army) => fileSlug(army.name)).join("-vs-") || "army"}.json`;
}

/** The header line after a written file. `exported Northern Host vs Coastal Watch`. */
export function exportedStatus(
  attackers: ArmyRecord | null,
  defenders: ArmyRecord | null
): string {
  const names = [attackers, defenders]
    .filter((army): army is ArmyRecord => army !== null)
    .map((army) => army.name);
  return `exported ${names.join(" vs ")}`;
}

/**
 * Which caveat a notice is; it chooses the marker's colour and nothing else.
 *
 * The order of the union is the order the notices appear (decision L1 of `ah-1mpx.6.2`).
 */
export type NoticeKind =
  | "remembered"
  | "scanning"
  | "foreign"
  | "unread-turns"
  | "empty-side"
  /** The Attacks window's export alone: who a forecast cannot put in the file (ah-7iyy0). */
  | "left-out";

/** One line under the count. */
export type ExportNotice = { kind: NoticeKind; text: string };

export type ExportReadiness = {
  /** Units the file would hold, across both sides. Zero whenever `refusal` is set. */
  count: number;
  /** The sentence above the notices, or null when `refusal` is set and there is no count to give. */
  countText: string | null;
  /** The one thing standing in the way, or null. `Export…` is disabled whenever this is set. */
  refusal: string | null;
  /**
   * True while the file would be missing something the scan is about to recover - decision V1 of
   * `ah-1mpx.6.2`. `Export…` is disabled whenever this is set, exactly as it is for `refusal`.
   */
  waiting: boolean;
  /** The caveats, in order. Empty when there is nothing to say. */
  notices: ExportNotice[];
};

const NOTHING_TO_EXPORT: ExportReadiness = {
  count: 0,
  countText: null,
  refusal: null,
  waiting: false,
  notices: []
};

/**
 * Everything the dialog says below its two pickers, decided in one place.
 *
 * An Army chosen on **both** sides is not special-cased anywhere: the file carries it twice, so it
 * is counted twice, and its remembered and foreign members are counted twice too.
 */
export function exportReadiness(args: {
  armies: readonly ArmyRecord[];
  attackers: ArmyRecord | null;
  defenders: ArmyRecord | null;
  /** `parsed.header.turnNumber`. The dialog is not reachable while this is null - see the strip. */
  currentTurn: number;
  /** What the scan has recovered so far. */
  derived: DerivedSkills;
  /** `useBattleSkillsStore`'s status is `"scanning"`. */
  scanning: boolean;
  /** `useBattleSkillsStore`'s `unreadTurns`. */
  unreadTurns: number;
}): ExportReadiness {
  const { armies, attackers, defenders, currentTurn, derived, scanning, unreadTurns } = args;

  const refusal = refusalFor(armies, attackers, defenders);
  if (refusal !== null) {
    return { ...NOTHING_TO_EXPORT, refusal };
  }

  // Both sides' members, in the order the file writes them. An Army on both sides appears twice,
  // which is why this is a list rather than a set.
  const members = [attackers, defenders].flatMap((army) => (army === null ? [] : army.members));
  const count = members.length;

  const remembered = members.filter((member) => memberIsStale(member, currentTurn)).length;

  const notices: ExportNotice[] = [];
  if (remembered > 0) {
    notices.push({ kind: "remembered", text: rememberedText(remembered, count) });
  }

  const caveats = caveatNotices({
    members,
    derived,
    scanning,
    unreadTurns,
    attackersEmpty: attackers === null,
    defendersEmpty: defenders === null
  });
  notices.push(...caveats.notices);

  return {
    count,
    countText: countText(count),
    refusal: null,
    waiting: caveats.waiting,
    notices
  };
}

/** The sentence above the caveats: `7 units will be exported.` */
export function countText(count: number): string {
  return `${count} unit${count === 1 ? "" : "s"} will be exported.`;
}

/**
 * The caveats about foreign skills, the scan and empty sides, in their order (L1) - every line
 * after "remembered", shared with the Attacks window's export (ah-7iyy0) so the two boxes cannot
 * word or order them differently.
 *
 * The empty-side lines are independent, attacking first. The Army export never has both, since it
 * refuses an export with no Army on either side before it gets here.
 */
export function caveatNotices(args: {
  members: readonly ArmyMemberRecord[];
  derived: DerivedSkills;
  scanning: boolean;
  unreadTurns: number;
  attackersEmpty: boolean;
  defendersEmpty: boolean;
}): { waiting: boolean; notices: ExportNotice[] } {
  const { members, derived, scanning, unreadTurns, attackersEmpty, defendersEmpty } = args;
  const notices: ExportNotice[] = [];
  const foreign = members.filter((member) => !member.own).length;

  // Everything about the scan is inside `foreign > 0`, which is decision V1: an export with no
  // foreign units in it cannot be changed by the scan, so it is never made to wait for it and never
  // told about it. The recovered count is computed over `members` - the same list the foreign count
  // is - so an Army chosen on both sides counts twice in both, and the two can never disagree.
  const recovered = members.filter((member) => derivedSkillsFor(derived, member).length > 0).length;
  const waiting = foreign > 0 && scanning;
  if (foreign > 0) {
    if (scanning) {
      // Takes the foreign line's slot rather than sitting beside it (L1): the two would otherwise
      // be on screen together, one giving a count and the next saying the count is not ready.
      notices.push({ kind: "scanning", text: SCANNING_TEXT });
    } else {
      notices.push({ kind: "foreign", text: foreignText(foreign, recovered) });
      if (unreadTurns > 0) {
        // Directly under the sentence whose count it qualifies (L1).
        notices.push({ kind: "unread-turns", text: unreadTurnsText(unreadTurns) });
      }
    }
  }

  if (attackersEmpty) {
    notices.push({ kind: "empty-side", text: `The attacking side will be empty.${STAND_IN_WARNING}` });
  }
  if (defendersEmpty) {
    notices.push({ kind: "empty-side", text: `The defending side will be empty.${STAND_IN_WARNING}` });
  }
  return { waiting, notices };
}

/** The three refusals, in their precedence. Only ever one at a time. */
function refusalFor(
  armies: readonly ArmyRecord[],
  attackers: ArmyRecord | null,
  defenders: ArmyRecord | null
): string | null {
  if (armies.length === 0) {
    return "No Armies to export. Make an Army first, then come back.";
  }
  if (attackers === null && defenders === null) {
    return "Choose at least one Army.";
  }

  // The attacker is named first when both are empty: it is the side the dialog opened on.
  const emptyArmy = [attackers, defenders].find(
    (army) => army !== null && army.members.length === 0
  );
  return emptyArmy === undefined || emptyArmy === null
    ? null
    : `${emptyArmy.name} has no units in it.`;
}

function rememberedText(remembered: number, count: number): string {
  if (remembered === 1) {
    return "1 unit was not in this turn's report. It goes out as it was when last seen.";
  }
  const all = remembered === count ? "All " : "";
  return `${all}${remembered} units were not in this turn's report. They go out as they were when last seen.`;
}

const STAND_IN_WARNING =
  " On the New Age simulator it holds one blank stand-in unit; replace it there.";

const SCANNING_TEXT =
  "Still reading this game's battle reports. The foreign units' skills are not counted yet.";

function unreadTurnsText(unread: number): string {
  return unread === 1
    ? "1 stored turn could not be read. Any battle in it was not counted."
    : `${unread} stored turns could not be read. Any battle in them was not counted.`;
}

/**
 * Three shapes - all, some, none - rather than one template with the numbers dropped in
 * (decision W4-B). The plurals agree with their own nouns (P1), which is why the mixed branch says
 * "the other" and not "the other 1".
 */
function foreignText(foreign: number, recovered: number): string {
  const opening =
    foreign === 1
      ? "1 unit belongs to another faction."
      : `${foreign} units belong to another faction.`;

  if (recovered === 0) {
    return foreign === 1
      ? `${opening} It goes out with no skills — no battle we have seen involved it.`
      : `${opening} They go out with no skills — no battle we have seen involved any of them.`;
  }
  if (recovered === foreign) {
    return foreign === 1
      ? `${opening} It goes out with combat skills read from battle reports.`
      : `${opening} All of them go out with combat skills read from battle reports.`;
  }

  // Mixed. `foreign` is at least 2 here, so the opening is always the plural one.
  const rest = foreign - recovered;
  const others = rest === 1 ? "the other goes" : `the other ${rest} go`;
  const theirs = recovered === 1 ? "1 of them goes" : `${recovered} of them go`;
  return `${opening} ${theirs} out with combat skills read from battle reports; ${others} out with none.`;
}
