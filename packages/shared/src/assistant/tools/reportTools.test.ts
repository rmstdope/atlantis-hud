import { describe, expect, it } from "vitest";
import { aKnownMapHex, aReportRegion } from "@atlantis/core-client";
import { aHost } from "./testHost";
import { aMap, aTurn, call, DOCUMENT, EARLIER_ORDERS, json, REMEMBERED, TEMPLATE_ORDERS } from "./testTurn";

describe("the report's own text", () => {
  it("searches the report's own text, numbering each line it finds", async () => {
    const { host } = aHost(aTurn());

    const found = (await call(host, "search_report", { query: "silver" })).text;

    expect(found).toBe("2: line two about silver");
  });

  it("reads a stretch of the report's own text", async () => {
    const { host } = aHost(aTurn());

    const read = (await call(host, "read_report", { fromLine: 2, lineCount: 2 })).text;

    expect(read).toBe("2: line two about silver\n3: line three");
  });
});

describe("regions the HUD remembers from earlier reports", () => {
  it("answers a region this report does not show from the map, with the turn it was last seen", async () => {
    const { host } = aHost(aTurn());

    for (const args of [{ x: 19, y: 5 }, { x: 19, y: 5, z: 1 }, { regionId: "1:19,5" }]) {
      const answer = await call(host, "get_region", args);
      const region = json(answer.text);

      expect(answer.isError).toBe(false);
      expect(region.remembered).toBe(true);
      expect(region.knowledge).toBe("stale");
      expect(region.lastSeenTurn).toBe(9);
      expect(region.currentTurn).toBe(12);
      expect(region.terrain).toBe("plain");
      expect(region.exits).toEqual(REMEMBERED.exits);
      expect(region.structures.map((structure: { name: string }) => structure.name)).toEqual(["Shaft"]);
      expect(region.settlement).toEqual({ name: "Ibiz", size: "village" });
      expect(region.unitsLastSeen).toEqual([{ unitId: "777", name: "Guards", faction: "Borgs", men: 20, lastSeenTurn: 9 }]);
    }
  });

  it("still answers a region in this report as the report shows it", async () => {
    const { host } = aHost(aTurn());

    const region = json((await call(host, "get_region", { x: 2, y: 1, z: 1 })).text);

    expect(region.remembered).toBeUndefined();
    expect(region.province).toBe("Woods");
  });

  it("says when a hex is only named by an exit, never described", async () => {
    const { host } = aHost(aTurn());

    const region = json((await call(host, "get_region", { x: 19, y: 3 })).text);

    expect(region.knowledge).toBe("named");
    expect(region.terrain).toBe("forest");
    expect(region.lastSeenTurn).toBe(9);
    expect(region.exits).toBeUndefined();
    expect(region.note).toContain("exit");
  });

  it("refuses a region neither the report nor the map knows", async () => {
    const { host } = aHost(aTurn());

    const answer = await call(host, "get_region", { x: 40, y: 40 });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("list_known_regions");
  });

  it("asks for the level when the report and the map hold the coordinates on different levels", async () => {
    const turn = aTurn();
    const map = aMap();
    const below = aKnownMapHex({ coordinate: { x: 2, y: 1, z: 2 }, terrain: "tunnels", province: "Deep", knowledge: "named" });
    const { host } = aHost({ ...turn, knownMap: { ...map, hexes: [...map.hexes, below] } });

    const ambiguous = await call(host, "get_region", { x: 2, y: 1 });

    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).toContain("1, 2");
  });

  it("does not call a hex seen this very turn remembered", async () => {
    const turn = aTurn();
    const map = aMap();
    const allySighting = aKnownMapHex({
      coordinate: { x: 30, y: 2, z: 1 },
      terrain: "hill",
      province: "Ally",
      knowledge: "current",
      lastSeenTurn: 12,
      region: aReportRegion({ regionId: "1:30,2", coordinate: { x: 30, y: 2, z: 1 }, terrain: "hill", units: [] })
    });
    const { host } = aHost({ ...turn, knownMap: { ...map, hexes: [...map.hexes, allySighting] } });

    const region = json((await call(host, "get_region", { regionId: "1:30,2" })).text);

    expect(region.remembered).toBe(false);
    expect(region.knowledge).toBe("current");
  });
});

describe("reading an earlier turn", () => {
  it("lists the stored turns and marks the open one", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "list_turns")).text);

    expect(answer).toEqual({
      openTurn: 12,
      turns: [
        { turn: 8, season: null, importedAt: "2026-01-08", open: false },
        { turn: 9, season: null, importedAt: "2026-01-09", open: false },
        { turn: 10, season: null, importedAt: "2026-01-10", open: false },
        { turn: 11, season: null, importedAt: "2026-01-11", open: false },
        { turn: 12, season: null, importedAt: "2026-01-12", open: true }
      ]
    });
  });

  it("reads the events of a named earlier turn", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "get_turn_events", { turn: 11 })).text);

    expect(answer).toMatchObject({ turn: 11, earlier: true, events: ["Farmers (100) collects 40 silver."] });
  });

  it("reads the open turn as before when the turn named is the open one", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "get_turn_events", { turn: 12 })).text);

    expect(answer.events).toEqual(["Farmers (100) earns 50 silver."]);
    expect(answer.earlier).toBeUndefined();
  });

  it("reads a region and a unit as an earlier turn's report showed them", async () => {
    const { host } = aHost(aTurn());

    const region = json((await call(host, "get_region", { regionId: "1,1,1", turn: 11 })).text);
    const unit = json((await call(host, "get_unit", { unitId: "100", turn: 11 })).text);

    expect(region).toMatchObject({ turn: 11, earlier: true, regionId: "1,1,1", population: 900 });
    expect(unit).toMatchObject({ turn: 11, earlier: true, unit: { unitId: "100", men: 8 }, orders: "tax" });
  });

  it("refuses a region or unit the earlier report did not show", async () => {
    const { host } = aHost(aTurn());

    const region = await call(host, "get_region", { regionId: "2,1,1", turn: 11 });
    const unit = await call(host, "get_unit", { unitId: "101", turn: 11 });

    expect(region.isError).toBe(true);
    expect(region.text).toBe("Turn 11's report shows no such region.");
    expect(unit.isError).toBe(true);
    expect(unit.text).toContain("Turn 11's report shows no unit 101");
  });

  it("reads the orders written for an earlier turn, whole or for one unit", async () => {
    const { host } = aHost(aTurn());

    const whole = json((await call(host, "get_orders", { turn: 11 })).text);
    const one = json((await call(host, "get_orders", { turn: 11, unitId: "100" })).text);

    expect(whole).toEqual({ turn: 11, earlier: true, orders: EARLIER_ORDERS });
    expect(one).toEqual({ turn: 11, earlier: true, unitId: "100", orders: "tax" });
  });

  it("keeps saying the HUD kept no orders when the earlier report carried no template", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "get_orders", { turn: 10 })).text);

    expect(answer).toEqual({ turn: 10, earlier: true, orders: null, note: "The HUD kept no orders for turn 10." });
  });

  it("answers an earlier turn's report orders template, marked as such, when the HUD kept no orders", async () => {
    const { host } = aHost(aTurn());

    const whole = json((await call(host, "get_orders", { turn: 9 })).text);
    const one = json((await call(host, "get_orders", { turn: 9, unitId: "100" })).text);

    const note = "The HUD kept no orders for turn 9; these are the orders template from that turn's report, not orders the player saved.";
    expect(whole).toEqual({ turn: 9, earlier: true, orders: TEMPLATE_ORDERS, fromTemplate: true, note });
    expect(one).toEqual({ turn: 9, earlier: true, unitId: "100", orders: "work", fromTemplate: true, note });
  });

  it("answers no orders for a unit the earlier report showed but its template has no block for", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "get_orders", { turn: 9, unitId: "102" })).text);

    expect(answer).toMatchObject({ turn: 9, earlier: true, unitId: "102", orders: "", fromTemplate: true });
  });

  it("counts a blank orders template as none", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "get_orders", { turn: 8 })).text);

    expect(answer).toEqual({ turn: 8, earlier: true, orders: null, note: "The HUD kept no orders for turn 8." });
  });

  it("get_unit answers an earlier turn's report orders template, marked as such, when the HUD kept no orders", async () => {
    const { host } = aHost(aTurn());

    const farmers = json((await call(host, "get_unit", { unitId: "100", turn: 9 })).text);
    const scouts = json((await call(host, "get_unit", { unitId: "102", turn: 9 })).text);

    const note = "The HUD kept no orders for turn 9; these are the orders template from that turn's report, not orders the player saved.";
    expect(farmers).toMatchObject({ turn: 9, earlier: true, unit: { unitId: "100" }, orders: "work", fromTemplate: true, note });
    expect(scouts).toMatchObject({ turn: 9, earlier: true, unit: { unitId: "102" }, orders: "", fromTemplate: true, note });
  });

  it("get_unit keeps a foreign unit's orders null on an earlier turn answered from the template", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "get_unit", { unitId: "900", turn: 9 })).text);

    expect(answer).toMatchObject({ turn: 9, earlier: true, unit: { unitId: "900" }, orders: null });
    expect(answer).not.toHaveProperty("fromTemplate");
    expect(answer).not.toHaveProperty("note");
  });

  it("get_unit keeps orders null for an earlier turn whose report carried no template", async () => {
    const { host } = aHost(aTurn());

    const answer = json((await call(host, "get_unit", { unitId: "102", turn: 10 })).text);

    expect(answer).toMatchObject({ turn: 10, earlier: true, unit: { unitId: "102" }, orders: null });
    expect(answer).not.toHaveProperty("fromTemplate");
    expect(answer).not.toHaveProperty("note");
  });

  it("refuses a unit's earlier orders when that turn's report did not show the unit", async () => {
    const { host } = aHost(aTurn());

    const answer = await call(host, "get_orders", { turn: 10, unitId: "100" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("Turn 10's report shows no unit 100");
  });

  it("does not count an earlier turn's orders as read for the open turn", async () => {
    const { host } = aHost(aTurn());
    await call(host, "get_unit", { unitId: "100", turn: 11 });
    host.typeByHand(DOCUMENT.replace("work", "study FARM"));

    const edits = json((await call(host, "list_order_edits")).text);

    expect(edits.edits).toEqual([]);
  });

  it("refuses a turn that is later than the open one, or not stored", async () => {
    const { host } = aHost(aTurn());

    const later = await call(host, "get_turn_events", { turn: 13 });
    const missing = await call(host, "get_turn_events", { turn: 4 });

    expect(later.isError).toBe(true);
    expect(later.text).toContain("Turn 13 is after the open turn 12");
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("list_turns");
  });

  it("refuses an earlier turn while the HUD cannot read stored turns", async () => {
    const { host } = aHost(aTurn());
    const without = { ...host, earlierTurns: null };

    const answer = await call(without, "get_region", { regionId: "1,1,1", turn: 11 });
    const list = await call(without, "list_turns");

    expect(answer.isError).toBe(true);
    expect(list.isError).toBe(true);
  });
});
