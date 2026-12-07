import { describe, expect, it } from "vitest";
import type { ArmyMemberRecord, ArmyRecord } from "@atlantis/core-client";
import { battleFileOf, battleFileText } from "../../armyExport";
import { type DerivedSkills, NO_DERIVED_SKILLS } from "../../battleSkills";
import { readyArmies } from "../assistantTools";
import { aHost } from "./testHost";
import { aTurn, call, json } from "./testTurn";

function aMember(overrides: Partial<ArmyMemberRecord> = {}): ArmyMemberRecord {
  return {
    unitId: "100",
    name: "Farmers",
    factionId: "3",
    factionName: "Testers",
    own: true,
    regionId: "1,1,1",
    flags: [],
    items: [{ amount: 10, name: "humans", tag: "HUMN" }],
    skills: [],
    combatSpell: null,
    men: 10,
    seenTurn: 12,
    seenAt: "2026-11-10T12:00:00Z",
    ...overrides
  } as ArmyMemberRecord;
}

function anArmy(id: string, name: string, members: ArmyMemberRecord[]): ArmyRecord {
  return { id, gameId: "game-1", name, members, createdAt: "2026-11-10T12:00:00Z", updatedAt: "2026-11-10T12:00:00Z" };
}

const GUARDS = aMember({
  unitId: "900",
  name: "City Guard",
  factionId: "1",
  factionName: "The Guardsmen",
  own: false,
  flags: ["behind"],
  items: [{ amount: 20, name: "swords", tag: "SWOR" }],
  seenTurn: 10
});
const HOST_ARMY = anArmy("army-1", "Northern Host", [
  aMember({
    skills: [{ name: "combat", tag: "COMB", level: 2, points: 90 }],
    combatSpell: { name: "fireball", tag: "FIRE" }
  } as Partial<ArmyMemberRecord>)
]);
const WATCH_ARMY = anArmy("army-2", "Coastal Watch", [GUARDS]);


describe("readyArmies", () => {
  it("answers the open game's Armies once they have loaded", () => {
    expect(readyArmies({ gameId: "game-1", status: "ready", armies: [HOST_ARMY] }, "game-1")).toEqual([HOST_ARMY]);
  });

  it("answers loading while they load and while the list is still another game's", () => {
    expect(readyArmies({ gameId: "game-1", status: "loading", armies: [] }, "game-1")).toBe("loading");
    expect(readyArmies({ gameId: "game-2", status: "ready", armies: [HOST_ARMY] }, "game-1")).toBe("loading");
  });

  it("answers failed when the open game's Armies could not be read", () => {
    expect(readyArmies({ gameId: "game-1", status: "error", armies: [] }, "game-1")).toBe("failed");
  });
});

describe("list_armies", () => {
  it("lists each saved Army with its members as last seen", async () => {
    const { host } = aHost(aTurn(), { armies: [HOST_ARMY, WATCH_ARMY] });

    const listed = json((await call(host, "list_armies")).text);

    expect(listed).toEqual([
      {
        armyId: "army-1",
        name: "Northern Host",
        madeByAssistant: false,
        members: [
          {
            unitId: "100",
            name: "Farmers",
            faction: "own",
            men: 10,
            regionId: "1,1,1",
            seenTurn: 12,
            notInThisTurn: false,
            items: "10 HUMN",
            skills: "COMB 2",
            behind: false,
            combatSpell: "FIRE"
          }
        ]
      },
      {
        armyId: "army-2",
        name: "Coastal Watch",
        madeByAssistant: false,
        members: [
          {
            unitId: "900",
            name: "City Guard",
            faction: "The Guardsmen (1)",
            men: 10,
            regionId: "1,1,1",
            seenTurn: 10,
            notInThisTurn: true,
            items: "20 SWOR",
            skills: "",
            behind: true,
            combatSpell: null
          }
        ]
      }
    ]);
  });

  it("refuses while the game's Armies are still loading", async () => {
    const { host } = aHost(aTurn(), { armies: "loading" });

    const answer = await call(host, "list_armies");

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("still loading");
  });

  it("says the Armies could not be read, rather than to wait, when their load failed", async () => {
    const { host } = aHost(aTurn(), { armies: "failed" });

    const answer = await call(host, "list_armies");

    expect(answer).toEqual({
      text: "The HUD could not read this game's Armies. Ask the player to open the game again.",
      isError: true
    });
  });
});

describe("create_army", () => {
  it("makes an Army of own and foreign units, saved through the host and marked as the assistant's", async () => {
    const { host, armyWrites } = aHost(aTurn(), { armies: [HOST_ARMY] });

    const answer = await call(host, "create_army", { name: "Coast assault", units: ["100", 900] });

    expect(answer.isError, answer.text).toBe(false);
    expect(armyWrites).toHaveLength(1);
    expect(armyWrites[0]?.previous).toBeNull();
    expect(armyWrites[0]?.next).toMatchObject({ gameId: "game-1", name: "Coast assault", madeByAssistant: true });
    expect(armyWrites[0]?.next.members.map((member) => member.unitId)).toEqual(["100", "900"]);
    expect(armyWrites[0]?.next.members[0]?.seenTurn).toBe(12);
    const answered = json(answer.text);
    expect(answered).toMatchObject({ armyId: armyWrites[0]?.next.id, name: "Coast assault", madeByAssistant: true });
    expect(answered.members.map((member: { unitId: string }) => member.unitId)).toEqual(["100", "900"]);
  });

  it("refuses a taken name and an unknown unit, writing nothing", async () => {
    const { host, armyWrites } = aHost(aTurn(), { armies: [HOST_ARMY] });

    const taken = await call(host, "create_army", { name: "northern host", units: ["100"] });
    const unknown = await call(host, "create_army", { name: "Raid", units: ["100", "555"] });

    expect(taken).toMatchObject({ isError: true });
    expect(taken.text).toContain('"Northern Host" is already an Army\'s name');
    expect(unknown).toMatchObject({ isError: true });
    expect(unknown.text).toContain("no unit 555");
    expect(armyWrites).toEqual([]);
  });

  it("refuses units that are not a list of unit numbers", async () => {
    const { host } = aHost(aTurn());

    const answer = await call(host, "create_army", { name: "Raid", units: "100" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain('"units" must be a list of unit numbers');
  });
});

describe("change_army", () => {
  const MINE = { ...anArmy("army-9", "Coast assault", [aMember({ unitId: "100" })]), madeByAssistant: true };

  it("adds and removes members of an Army the assistant made, named by name or id", async () => {
    const { host, armyWrites } = aHost(aTurn(), { armies: [HOST_ARMY, MINE] });

    const answer = await call(host, "change_army", { army: "coast ASSAULT", add: ["101"], remove: ["100"] });

    expect(answer.isError, answer.text).toBe(false);
    expect(armyWrites[0]?.previous).toEqual(MINE);
    expect(armyWrites[0]?.next.members.map((member) => member.unitId)).toEqual(["101"]);
    expect(json(answer.text)).toMatchObject({ armyId: "army-9", madeByAssistant: true, members: [{ unitId: "101" }] });
  });

  it("refuses an Army the player built, and one it cannot find, writing nothing", async () => {
    const { host, armyWrites } = aHost(aTurn(), { armies: [HOST_ARMY, MINE] });

    const players = await call(host, "change_army", { army: "army-1", add: ["101"] });
    const nobody = await call(host, "change_army", { army: "Nobody", add: ["101"] });
    const unnamed = await call(host, "change_army", { add: ["101"] });

    expect(players.isError).toBe(true);
    expect(players.text).toContain("the player built");
    expect(nobody.isError).toBe(true);
    expect(nobody.text).toContain('No Army is called "Nobody"');
    expect(unnamed.isError).toBe(true);
    expect(unnamed.text).toContain("Name the Army");
    expect(armyWrites).toEqual([]);
  });
});

describe("list_armies and the assistant's own Armies", () => {
  it("says which Armies the assistant made and may change", async () => {
    const mine = { ...anArmy("army-9", "Coast assault", []), madeByAssistant: true };
    const { host } = aHost(aTurn(), { armies: [HOST_ARMY, mine] });

    const listed = json((await call(host, "list_armies")).text);

    expect(listed.map((army: { madeByAssistant: boolean }) => army.madeByAssistant)).toEqual([false, true]);
  });
});

describe("export_battle_file", () => {
  it("writes exactly the file the Export button would, to the path it was given", async () => {
    const { host, files } = aHost(aTurn(), { armies: [HOST_ARMY, WATCH_ARMY] });

    const answer = await call(host, "export_battle_file", {
      attackers: "army-1",
      defenders: "Coastal Watch",
      path: "/tmp/host-vs-watch.json"
    });

    expect(answer.isError).toBe(false);
    expect(files).toEqual([
      { path: "/tmp/host-vs-watch.json", text: battleFileText(battleFileOf(HOST_ARMY, WATCH_ARMY, NO_DERIVED_SKILLS)) }
    ]);
    expect(json(answer.text)).toEqual({
      written: "/tmp/host-vs-watch.json",
      units: 2,
      notices: [
        "1 unit was not in this turn's report. It goes out as it was when last seen.",
        "1 unit belongs to another faction. It goes out with no skills — no battle we have seen involved it."
      ]
    });
  });

  it("carries the combat skills the battle-roster scan recovered, as the Export button does", async () => {
    const skills: DerivedSkills = new Map([["900", [{ name: "combat", tag: "COMB", level: 3, turn: 11, coordinate: null, terrain: null }]]]);
    const { host, files } = aHost(aTurn(), { armies: [WATCH_ARMY], skills });

    await call(host, "export_battle_file", { defenders: "coastal watch", path: "/tmp/watch.json" });

    expect(files[0]?.text).toBe(battleFileText(battleFileOf(null, WATCH_ARMY, skills)));
  });

  it("refuses with the Export dialog's own sentence when an Army has nobody in it", async () => {
    const { host, files } = aHost(aTurn(), { armies: [anArmy("army-3", "Empty", [])] });

    const answer = await call(host, "export_battle_file", { attackers: "Empty", path: "/tmp/x.json" });

    expect(answer).toEqual({ text: "Empty has no units in it.", isError: true });
    expect(files).toEqual([]);
  });

  it("refuses with the dialog's own sentence when the player has saved no Armies, even with one named", async () => {
    const { host } = aHost(aTurn(), { armies: [] });

    const answer = await call(host, "export_battle_file", { attackers: "Northern Host", path: "/tmp/x.json" });

    expect(answer).toEqual({ text: "No Armies to export. Make an Army first, then come back.", isError: true });
  });

  it("refuses when no Army is named for either side", async () => {
    const { host } = aHost(aTurn(), { armies: [HOST_ARMY] });

    const answer = await call(host, "export_battle_file", { path: "/tmp/x.json" });

    expect(answer).toEqual({ text: "Choose at least one Army.", isError: true });
  });

  it("refuses an Army it cannot find, and a name two Armies share", async () => {
    const twin = anArmy("army-9", "Northern Host", [aMember()]);
    const { host } = aHost(aTurn(), { armies: [HOST_ARMY, twin] });

    const unknown = await call(host, "export_battle_file", { attackers: "Nobody", path: "/tmp/x.json" });
    const shared = await call(host, "export_battle_file", { attackers: "Northern Host", path: "/tmp/x.json" });

    expect(unknown.isError).toBe(true);
    expect(unknown.text).toContain("No Army is called");
    expect(shared.isError).toBe(true);
    expect(shared.text).toContain("army-1, army-9");
  });

  it("waits, as the dialog does, while the scan could still give foreign units their skills", async () => {
    const { host, files } = aHost(aTurn(), { armies: [WATCH_ARMY], scanning: true });

    const answer = await call(host, "export_battle_file", { defenders: "army-2", path: "/tmp/x.json" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("Still reading this game's battle reports");
    expect(files).toEqual([]);
  });

  it("does not wait on the scan when every unit is the faction's own", async () => {
    const { host, files } = aHost(aTurn(), { armies: [HOST_ARMY], scanning: true });

    await call(host, "export_battle_file", { attackers: "army-1", path: "/tmp/x.json" });

    expect(files).toHaveLength(1);
  });

  it("says why when the file could not be written", async () => {
    const { host } = aHost(aTurn(), { armies: [HOST_ARMY], writeFails: "the folder /nowhere does not exist" });

    const answer = await call(host, "export_battle_file", { attackers: "army-1", path: "/nowhere/x.json" });

    expect(answer).toEqual({ text: "The file was not written: the folder /nowhere does not exist", isError: true });
  });

  it("needs a path", async () => {
    const { host } = aHost(aTurn(), { armies: [HOST_ARMY] });

    const answer = await call(host, "export_battle_file", { attackers: "army-1" });

    expect(answer).toEqual({ text: '"path" is required.', isError: true });
  });
});
