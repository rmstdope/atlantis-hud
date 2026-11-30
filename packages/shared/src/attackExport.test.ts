import { aReportRegion, aReportUnit, type ReportUnit } from "@atlantis/core-client";
import { describe, expect, it } from "vitest";

import { battleFileOfMembers } from "./armyExport";
import {
  attackExportOf,
  attackExportReadiness,
  canExportAttack,
  UNSEEN_FACTIONS_TEXT
} from "./attackExport";
import type { AttackView, MusterUnit } from "./attackMuster";
import { NO_DERIVED_SKILLS, type DerivedSkills } from "./battleSkills";

const HEX = "Plain (12,4)";
const REGION = aReportRegion({ terrain: "plain" }).regionId;

const ours = (unitId: string, name: string, men: number, more: Partial<ReportUnit> = {}) =>
  aReportUnit({ unitId, name, men, regionId: REGION, ...more });
const theirs = (unitId: string, name: string, men: number, faction: [string, string] | null) =>
  aReportUnit({
    unitId,
    name,
    men,
    regionId: REGION,
    own: false,
    factionId: faction?.[0] ?? null,
    factionName: faction?.[1] ?? null
  });

const CLAN: [string, string] = ["77", "Bandit Clan"];
const HORDE: [string, string] = ["90", "Orc Horde"];

const RAIDERS = ours("812", "Raiders", 20);
const ARCHERS = ours("813", "Archers", 10, { flags: ["behind"] });
const PIKES = ours("814", "Pikes", 10, { flags: ["behind"] });
const MAGE = ours("815", "Mage", 5);
const IDLERS = ours("816", "Idlers", 3, { flags: ["avoiding"] });
const BANDITS = theirs("1203", "Bandits", 10, CLAN);
const BANDITS_2 = theirs("1204", "Bandit Archers", 10, CLAN);
const BANDITS_3 = theirs("1205", "Bandit Guards", 10, CLAN);
const ORCS = theirs("1310", "Orc Band", 12, HORDE);
const ORCS_2 = theirs("1311", "Orc Riders", 10, HORDE);
const HIDDEN = theirs("1250", "Bandits", 10, null);
const STRANGER = theirs("1400", "Merchants", 4, ["60", "Traders"]);

const REGIONS = [
  aReportRegion({
    terrain: "plain",
    units: [RAIDERS, ARCHERS, PIKES, MAGE, IDLERS, BANDITS, BANDITS_2, ORCS, BANDITS_3, ORCS_2, HIDDEN, STRANGER]
  })
];

const muster = (unit: ReportUnit): MusterUnit => ({
  unitId: unit.unitId,
  regionId: REGION,
  name: unit.name,
  men: unit.men,
  role: "melee",
  reasons: [],
  warning: null
});

function anAttack(overrides: Partial<AttackView> = {}): AttackView {
  const targets = overrides.targets ?? ["Bandits (1203)"];
  return {
    targetIds: targets.map((label) => /(\d+)\)?$/u.exec(label)?.[1] ?? label),
    key: "812",
    attackerId: "812",
    attackerName: "Raiders",
    regionId: REGION,
    hex: HEX,
    targets: ["Bandits (1203)"],
    missingTargets: [],
    allies: [],
    withdraws: false,
    // Pikes stand in the frontline although the report says behind: a BEHIND 0 this month.
    frontline: [muster(RAIDERS), muster(MAGE), muster(PIKES)],
    backline: [muster(ARCHERS)],
    out: [muster(IDLERS)],
    ...overrides
  };
}

const ids = (members: readonly { unitId: string }[]) => members.map((member) => member.unitId);

describe("the attacking side (ah-7iyy0)", () => {
  it("is the Frontline and Backline, Will not fight left out, the backline standing behind", () => {
    const exp = attackExportOf(anAttack(), REGIONS, 71);
    expect(ids(exp.attackerMembers)).toEqual(["812", "815", "814", "813"]);
    const behind = exp.attackerMembers.filter((member) => member.flags.includes("behind"));
    expect(ids(behind)).toEqual(["813"]);
    expect(exp.attackers).toEqual({
      line: "4 units · 45 men — the Frontline and Backline",
      notes: ["Will not fight stays out of the file."]
    });
  });

  it("names only the lines that have someone, in the singular for one", () => {
    expect(attackExportOf(anAttack({ backline: [], out: [] }), REGIONS, 71).attackers).toEqual({
      line: "3 units · 35 men — the Frontline",
      notes: []
    });
    const one = ours("817", "Lone", 1);
    const lone = attackExportOf(
      anAttack({ frontline: [], backline: [muster(one)], out: [] }),
      [aReportRegion({ terrain: "plain", units: [one, BANDITS] })],
      71
    );
    expect(lone.attackers.line).toBe("1 unit · 1 man — the Backline");
  });

  it("reads none when every unit of ours is under Will not fight", () => {
    const exp = attackExportOf(anAttack({ frontline: [], backline: [] }), REGIONS, 71);
    expect(exp.attackerMembers).toEqual([]);
    expect(exp.attackers).toEqual({ line: "none", notes: ["Every unit of yours is under Will not fight."] });
  });

  it("carries the report's men, items and skills", () => {
    const armed = ours("812", "Raiders", 20, {
      items: [{ tag: "SWOR", name: "sword", amount: 20 }],
      skills: [{ tag: "COMB", name: "combat", level: 2, points: 90 }]
    });
    const exp = attackExportOf(
      anAttack({ frontline: [muster(armed)], backline: [], out: [] }),
      [aReportRegion({ terrain: "plain", units: [armed, BANDITS] })],
      71
    );
    expect(exp.attackerMembers[0]).toMatchObject({ men: 20, items: armed.items, skills: armed.skills, seenTurn: 71 });
  });
});

describe("the defending side (rules/com_muster)", () => {
  it("is every unit of the attacked faction in the hex, not only the attacked one", () => {
    const exp = attackExportOf(anAttack(), REGIONS, 71);
    expect(ids(exp.defenderMembers)).toEqual(["1203", "1204", "1205"]);
    expect(exp.defenders).toEqual({
      line: "3 units · 30 men — Bandit Clan (77)",
      notes: [`Every unit of theirs you can see in ${HEX}, not only the ones you attack.`]
    });
  });

  it("holds both whole forces when two factions are attacked, named in the order attacked", () => {
    const exp = attackExportOf(anAttack({ targets: ["Bandits (1203)", "Orc Band (1310)"] }), REGIONS, 71);
    expect(ids(exp.defenderMembers)).toEqual(["1203", "1204", "1205", "1310", "1311"]);
    expect(exp.defenders.line).toBe("5 units · 52 men — Bandit Clan (77), Orc Horde (90)");
  });

  it("puts an attacked unit that shows no faction in alone", () => {
    const exp = attackExportOf(anAttack({ targets: ["Bandits (1250)"] }), REGIONS, 71);
    expect(ids(exp.defenderMembers)).toEqual(["1250"]);
    expect(exp.defenders).toEqual({
      line: "1 unit · 10 men — Bandits (1250)",
      notes: ["Bandits (1250) shows no faction, so it goes in alone."]
    });
  });

  it("leaves out an attacked unit not in the hex, and says so", () => {
    const exp = attackExportOf(anAttack({ targets: ["unit 1300"], missingTargets: ["1300"] }), REGIONS, 71);
    expect(exp.defenderMembers).toEqual([]);
    expect(exp.defenders).toEqual({
      line: "none",
      notes: [`Unit 1300 is not in ${HEX} in this report, so it is not in the file.`]
    });
  });

  it("gives each unseen target its own line, the seen ones' factions defending", () => {
    const exp = attackExportOf(
      anAttack({
        targets: ["unit 1300", "Bandits (1203)", "Bandits (1250)", "unit 1301"],
        missingTargets: ["1300", "1301"]
      }),
      REGIONS,
      71
    );
    expect(ids(exp.defenderMembers)).toEqual(["1203", "1204", "1205", "1250"]);
    expect(exp.defenders).toEqual({
      line: "4 units · 40 men — Bandit Clan (77), Bandits (1250)",
      notes: [
        `Every unit of theirs you can see in ${HEX}, not only the ones you attack.`,
        "Bandits (1250) shows no faction, so it goes in alone.",
        `Unit 1300 is not in ${HEX} in this report, so it is not in the file.`,
        `Unit 1301 is not in ${HEX} in this report, so it is not in the file.`
      ]
    });
  });

  it("leaves out an allied faction among the targets, and a unit of our own", () => {
    const exp = attackExportOf(
      anAttack({
        targets: ["Bandits (1203)", "Orc Band (1310)", "Mage (815)"],
        allies: [{ id: "90", name: "Orc Horde" }]
      }),
      REGIONS,
      71
    );
    expect(ids(exp.defenderMembers)).toEqual(["1203", "1204", "1205"]);
    expect(exp.defenders.line).toBe("3 units · 30 men — Bandit Clan (77)");
  });

  it("writes a faction the report names only by number as Faction", () => {
    const nameless = aReportUnit({ unitId: "1500", name: "Ghosts", regionId: REGION, own: false, factionId: "44", factionName: null, men: 2 });
    const exp = attackExportOf(
      anAttack({ targets: ["Ghosts (1500)"] }),
      [aReportRegion({ terrain: "plain", units: [RAIDERS, nameless] })],
      71
    );
    expect(exp.defenders.line).toBe("1 unit · 2 men — Faction (44)");
  });
});

describe("naming the file and the line at the top of the app", () => {
  it("names the attacker and every defending faction", () => {
    const one = attackExportOf(anAttack(), REGIONS, 71);
    expect(one.fileName).toBe("raiders-812-vs-bandit-clan-77.json");
    expect(one.status).toBe("exported Raiders (812) vs Bandit Clan (77)");
    const two = attackExportOf(anAttack({ targets: ["Bandits (1203)", "Orc Band (1310)"] }), REGIONS, 71);
    expect(two.fileName).toBe("raiders-812-vs-bandit-clan-77-orc-horde-90.json");
    expect(two.status).toBe("exported Raiders (812) vs Bandit Clan (77), Orc Horde (90)");
  });

  it("puts the attacked unit in the faction's place when its faction is hidden or it is not seen", () => {
    const hidden = attackExportOf(anAttack({ targets: ["Bandits (1250)"] }), REGIONS, 71);
    expect(hidden.fileName).toBe("raiders-812-vs-bandits-1250.json");
    expect(hidden.status).toBe("exported Raiders (812) vs Bandits (1250)");
    const unseen = attackExportOf(anAttack({ targets: ["unit 1300"], missingTargets: ["1300"] }), REGIONS, 71);
    expect(unseen.fileName).toBe("raiders-812-vs-unit-1300.json");
    expect(unseen.status).toBe("exported Raiders (812) vs unit 1300");
  });

  it("writes the attack as the Attacks window titles it, with its hex", () => {
    expect(attackExportOf(anAttack({ targets: ["Bandits (1203)", "unit 1300"] }), REGIONS, 71).attackText).toBe(
      `Raiders (812) attacks Bandits (1203), unit 1300 in ${HEX}`
    );
  });
});

describe("what the box says under the sides", () => {
  const derivedFor = (...unitIds: string[]): DerivedSkills =>
    new Map(unitIds.map((id) => [id, [{ tag: "COMB", name: "combat", level: 1, turn: 70, coordinate: null, terrain: null }]]));

  it("counts both sides and carries the Army export's foreign-skills line, the grey line last", () => {
    const exp = attackExportOf(anAttack(), REGIONS, 71);
    const readiness = attackExportReadiness(exp, derivedFor("1203", "1204"), false, 0);
    expect(readiness.countText).toBe("7 units will be exported.");
    expect(readiness.waiting).toBe(false);
    expect(readiness.notices.map((notice) => notice.text)).toEqual([
      "3 units belong to another faction. 2 of them go out with combat skills read from battle reports; the other goes out with none.",
      UNSEEN_FACTIONS_TEXT
    ]);
    expect(readiness.notices.at(-1)?.kind).toBe("left-out");
  });

  it("waits while battle reports are still being read, and says how many turns could not be", () => {
    const exp = attackExportOf(anAttack(), REGIONS, 71);
    const reading = attackExportReadiness(exp, NO_DERIVED_SKILLS, true, 0);
    expect(reading.waiting).toBe(true);
    expect(reading.notices[0]?.text).toBe(
      "Still reading this game's battle reports. The foreign units' skills are not counted yet."
    );
    const unread = attackExportReadiness(exp, NO_DERIVED_SKILLS, false, 2);
    expect(unread.notices.map((notice) => notice.kind)).toEqual(["foreign", "unread-turns", "left-out"]);
  });

  it("says each empty side, attacking first, and never waits for an export with no foreign unit", () => {
    const exp = attackExportOf(
      anAttack({ frontline: [], backline: [], targets: ["unit 1300"], missingTargets: ["1300"] }),
      REGIONS,
      71
    );
    const readiness = attackExportReadiness(exp, NO_DERIVED_SKILLS, true, 0);
    expect(readiness.countText).toBe("0 units will be exported.");
    expect(readiness.waiting).toBe(false);
    expect(readiness.notices.map((notice) => notice.text)).toEqual([
      "The attacking side will be empty. On the New Age simulator it holds one blank stand-in unit; replace it there.",
      "The defending side will be empty. On the New Age simulator it holds one blank stand-in unit; replace it there.",
      UNSEEN_FACTIONS_TEXT
    ]);
  });

  it("writes the Army export's file, a foreign defender's skills from battle reports", () => {
    const exp = attackExportOf(anAttack(), REGIONS, 71);
    const file = battleFileOfMembers(exp.attackerMembers, exp.defenderMembers, derivedFor("1203", "812"));
    expect(file.attackers.units.map((unit) => unit.name)).toEqual([
      "Raiders (812)",
      "Mage (815)",
      "Pikes (814)",
      "Archers (813)"
    ]);
    expect(file.attackers.units[0]?.skills).toEqual([]);
    expect(file.attackers.units[3]?.flags).toEqual(["behind"]);
    expect(file.defenders.units[0]?.skills).toEqual([{ abbr: "COMB", level: 1 }]);
    expect(file.defender.units).toHaveLength(3);
  });
});

describe("where the button shows", () => {
  it("shows on an attack the window draws groups for, and not on one against an ally", () => {
    expect(canExportAttack({ withdraws: false })).toBe(true);
    expect(canExportAttack({ withdraws: true })).toBe(false);
  });
});
