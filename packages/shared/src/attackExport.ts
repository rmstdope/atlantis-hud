/**
 * One forecast attack from the Attacks window as a battle file (ah-7iyy0, GitHub issue #2047).
 *
 * The file is the Army export's own (`armyExport.ts`): this decides only who goes on each side and
 * every word the box says about it, then hands two lists of members to `battleFileOfMembers`, so
 * the format, and the foreign skills recovered from battle reports (ah-1mpx.6), are filled exactly
 * as an Army's are.
 *
 * - **Attackers** are the forecast's Frontline and Backline (`attackMuster.ts`); Will not fight
 *   stays out. The line a unit stands in is the forecast's, which already reads this month's BEHIND
 *   orders, so it - not the report's flag - decides whether the unit goes out standing behind.
 * - **Defenders** are every unit of each attacked faction the report shows in the hex:
 *   rules/com_muster, "On the defending side are all identifiable units belonging to the defending
 *   faction." An attacked unit whose faction is hidden cannot be grouped and goes in alone; one not
 *   in the hex in this report is unknown and stays out. The defenders' allies are never added.
 *
 * Pure, like `armyExport.ts`: no React, no store, no clock.
 */

import type { ArmyMemberRecord, ReportRegion, ReportUnit } from "@atlantis/core-client";

import { snapshotOf } from "./armies";
import { caveatNotices, countText, fileSlug, type ExportNotice } from "./armyExport";
import { attackTitleText, type AttackView, type MusterUnit } from "./attackMuster";
import type { DerivedSkills } from "./battleSkills";
import { count } from "./plural";

/** The button on an attack's detail. */
export const ATTACK_EXPORT_BUTTON_TEXT = "Export to battle simulator…";

/** The grey line that always closes the caveats: who a forecast cannot put in the file. */
export const UNSEEN_FACTIONS_TEXT =
  "Units whose faction you cannot see, and the defenders' allies, are not in the file.";

/** One side as the box writes it: its line, and the dim lines under it. */
export type AttackExportSide = { line: string; notes: string[] };

export type AttackExport = {
  /** `Raiders (812) attacks Bandits (1203) in Plain (12,4)`. */
  attackText: string;
  attackers: AttackExportSide;
  defenders: AttackExportSide;
  /** Frontline then Backline, in the window's order. */
  attackerMembers: ArmyMemberRecord[];
  defenderMembers: ArmyMemberRecord[];
  /** `raiders-812-vs-bandit-clan-77.json`. */
  fileName: string;
  /** The line at the top of the app once the file is written. */
  status: string;
};

/** An attack against an ally has no battle to simulate, and the window draws no groups for it. */
export function canExportAttack(view: Pick<AttackView, "withdraws">): boolean {
  return !view.withdraws;
}

const BEHIND = "behind";

/** `4 units · 45 men`. */
function sizeOf(members: readonly ArmyMemberRecord[]): string {
  const men = members.reduce((sum, member) => sum + member.men, 0);
  return `${count(members.length, "unit")} · ${count(men, "man", "men")}`;
}

/** Everything the box and the file need for one attack, built fresh from the forecast and the report. */
export function attackExportOf(
  view: AttackView,
  regions: readonly ReportRegion[],
  turn: number
): AttackExport {
  const unitAt = new Map<string, ReportUnit>();
  for (const region of regions) {
    for (const unit of region.units) {
      unitAt.set(`${region.regionId}/${unit.unitId}`, unit);
    }
  }

  // A snapshot rather than a new shape, so `battleUnitOf` reads it exactly as it reads an Army's
  // member. No clock: `seenAt` is never written to the file.
  const memberOf = (muster: MusterUnit, behind: boolean): ArmyMemberRecord[] => {
    const unit = unitAt.get(`${muster.regionId}/${muster.unitId}`);
    if (unit === undefined) {
      return [];
    }
    const member = snapshotOf(unit, turn, "");
    const flags = member.flags.filter((flag) => flag !== BEHIND);
    return [{ ...member, flags: behind ? [...flags, BEHIND] : flags }];
  };
  const attackerMembers = [
    ...view.frontline.flatMap((unit) => memberOf(unit, false)),
    ...view.backline.flatMap((unit) => memberOf(unit, true))
  ];

  const attackers = attackersSide(view, attackerMembers);
  const { members: defenderMembers, labels, side: defenders } = defendersSide(view, regions, turn);

  // With nobody defending, the attacked units stand in the factions' place, as the window writes them.
  const opponents = labels.length > 0 ? labels : view.targets;
  const attacker = `${view.attackerName} (${view.attackerId})`;
  return {
    attackText: `${attackTitleText(view)} in ${view.hex}`,
    attackers,
    defenders,
    attackerMembers,
    defenderMembers,
    fileName: `${fileSlug(attacker)}-vs-${opponents.map(fileSlug).join("-")}.json`,
    status: `exported ${attacker} vs ${opponents.join(", ")}`
  };
}

function attackersSide(view: AttackView, members: readonly ArmyMemberRecord[]): AttackExportSide {
  if (members.length === 0) {
    return { line: "none", notes: ["Every unit of yours is under Will not fight."] };
  }
  const lines = [
    view.frontline.length > 0 ? "Frontline" : null,
    view.backline.length > 0 ? "Backline" : null
  ].filter((line): line is string => line !== null);
  return {
    line: `${sizeOf(members)} — the ${lines.join(" and ")}`,
    notes: view.out.length > 0 ? ["Will not fight stays out of the file."] : []
  };
}

function defendersSide(
  view: AttackView,
  regions: readonly ReportRegion[],
  turn: number
): { members: ArmyMemberRecord[]; labels: string[]; side: AttackExportSide } {
  const region = regions.find((candidate) => candidate.regionId === view.regionId);
  const inHex = region?.units ?? [];
  const missing = new Set(view.missingTargets);
  const allied = new Set(view.allies.map((ally) => ally.id));

  const members: ArmyMemberRecord[] = [];
  const taken = new Set<string>();
  const labels: string[] = [];
  const factions = new Set<string>();
  const hiddenNotes: string[] = [];
  const add = (unit: ReportUnit) => {
    if (!taken.has(unit.unitId)) {
      taken.add(unit.unitId);
      members.push(snapshotOf(unit, turn, ""));
    }
  };

  for (const id of view.targetIds) {
    const target = missing.has(id) ? undefined : inHex.find((unit) => unit.unitId === id);
    // Ours would fight on our side; an ally's faction our units withdraw from (the red line).
    if (target === undefined || target.own || (target.factionId !== null && allied.has(target.factionId))) {
      continue;
    }
    if (target.factionId === null) {
      const label = `${target.name} (${target.unitId})`;
      labels.push(label);
      hiddenNotes.push(`${label} shows no faction, so it goes in alone.`);
      add(target);
      continue;
    }
    if (factions.has(target.factionId)) {
      continue;
    }
    const factionId = target.factionId;
    factions.add(factionId);
    labels.push(`${target.factionName ?? "Faction"} (${factionId})`);
    inHex.filter((unit) => unit.factionId === factionId && !unit.own).forEach(add);
  }

  const notes = [
    ...(factions.size > 0 ? [`Every unit of theirs you can see in ${view.hex}, not only the ones you attack.`] : []),
    ...hiddenNotes,
    ...view.missingTargets.map((id) => `Unit ${id} is not in ${view.hex} in this report, so it is not in the file.`)
  ];
  const line = members.length === 0 ? "none" : `${sizeOf(members)} — ${labels.join(", ")}`;
  return { members, labels, side: { line, notes } };
}

/** The count and the caveats - the Army export's own lines - and whether Export… must wait. */
export function attackExportReadiness(
  exp: Pick<AttackExport, "attackerMembers" | "defenderMembers">,
  derived: DerivedSkills,
  scanning: boolean,
  unreadTurns: number
): { countText: string; waiting: boolean; notices: ExportNotice[] } {
  const members = [...exp.attackerMembers, ...exp.defenderMembers];
  const caveats = caveatNotices({
    members,
    derived,
    scanning,
    unreadTurns,
    attackersEmpty: exp.attackerMembers.length === 0,
    defendersEmpty: exp.defenderMembers.length === 0
  });
  return {
    countText: countText(members.length),
    waiting: caveats.waiting,
    notices: [...caveats.notices, { kind: "left-out", text: UNSEEN_FACTIONS_TEXT }]
  };
}
