import { describe, expect, it } from "vitest";
import { aKnownMap, aKnownMapHex, aTradedGood, aTradeRoute, type RoutePlanResponse } from "@atlantis/core-client";
import { aHost } from "./testHost";
import { aMap, aTurn, call, json } from "./testTurn";

describe("hexes the HUD's map knows", () => {
  it("lists every hex on the map, in the map's order, each with when it was last seen", async () => {
    const { host } = aHost(aTurn());

    const rows = json((await call(host, "list_known_regions")).text).regions;

    expect(rows.map((row: { regionId: string }) => row.regionId)).toEqual(["1:1,1", "1:2,1", "1:19,3", "1:19,5"]);
    expect(rows[3]).toEqual({
      regionId: "1:19,5",
      region: "plain (19,5,1) in Borg",
      knowledge: "stale",
      lastSeenTurn: 9,
      settlement: "Ibiz (village)",
      structures: ["Shaft: Shaft"],
      unitsLastSeen: 1
    });
  });

  it("lists the hexes in an area, or of one terrain", async () => {
    const { host } = aHost(aTurn());
    const ids = async (args: Record<string, unknown>) =>
      json((await call(host, "list_known_regions", args)).text).regions.map((row: { regionId: string }) => row.regionId);

    expect(await ids({ xMin: 10, xMax: 20, yMin: 4, yMax: 9 })).toEqual(["1:19,5"]);
    expect(await ids({ terrain: "Forest" })).toEqual(["1:2,1", "1:19,3"]);
    expect(await ids({ terrain: "forest", xMin: 10 })).toEqual(["1:19,3"]);
    expect(await ids({ z: 2 })).toEqual([]);
  });

  it("stops a long list and says how many it left out", async () => {
    const hexes = Array.from({ length: 503 }, (_, index) =>
      aKnownMapHex({ coordinate: { x: index, y: 0, z: 1 }, terrain: "ocean", province: "Sea", knowledge: "named" })
    );
    const { host } = aHost(aTurn({ knownMap: aKnownMap({ hexes }) }));

    const answer = json((await call(host, "list_known_regions")).text);

    expect(answer.regions).toHaveLength(500);
    expect(answer.leftOut).toBe(3);
  });

  it("says so while the HUD has no map", async () => {
    const { host } = aHost(aTurn({ knownMap: null }));

    const listed = await call(host, "list_known_regions");
    const region = await call(host, "get_region", { x: 19, y: 5 });

    expect(listed.isError).toBe(true);
    expect(listed.text).toContain("no map");
    expect(region.isError).toBe(true);
    expect(region.text).toContain("no map");
  });
});

describe("planning a route", () => {
  /** Scout (101) walks from the plain at (1,1) east into the forest at (2,1), then on to (3,1). */
  const WALK: RoutePlanResponse = {
    plan: {
      from: { x: 1, y: 1, z: 1 },
      to: { x: 3, y: 1, z: 1 },
      mode: "walk",
      steps: [
        { direction: "southeast", to: { x: 2, y: 1, z: 1 }, terrain: "forest", cost: 2, road: false, estimated: false, overWater: false, canal: null },
        { direction: "southeast", to: { x: 3, y: 1, z: 1 }, terrain: "plain", cost: 1, road: true, estimated: true, overWater: false, canal: null }
      ],
      totalCost: 3,
      months: [
        { month: 1, steps: 1, endsAt: { x: 2, y: 1, z: 1 } },
        { month: 2, steps: 1, endsAt: { x: 3, y: 1, z: 1 } }
      ],
      order: "MOVE SE SE",
      loadUnchecked: false
    },
    problem: null,
    risk: { level: "low", worst: null, hexes: [] },
    fullyModelled: false
  } as unknown as RoutePlanResponse;

  it("answers the order, the movement points, the months and the steps the planner draws", async () => {
    const { host, planned } = aHost(aTurn(), { route: WALK });

    const answer = await call(host, "plan_route", { unitId: "101", x: 3, y: 1 });
    const route = json(answer.text);

    expect(answer.isError).toBe(false);
    expect(planned).toEqual([{ unitId: "101", destination: "1:3,1", carryingJson: "" }]);
    expect(route).toMatchObject({
      unitId: "101",
      from: "1:1,1",
      to: "1:3,1",
      mode: "walk",
      order: "MOVE SE SE",
      movementPoints: 3,
      months: 2,
      monthLegs: [
        { month: 1, steps: 1, endsAt: "1:2,1" },
        { month: 2, steps: 1, endsAt: "1:3,1" }
      ],
      risk: { level: "low", worst: null }
    });
    expect(route.steps[0]).toEqual({ direction: "southeast", regionId: "1:2,1", terrain: "forest", cost: 2 });
    expect(route.steps[1]).toMatchObject({ road: true, estimated: true });
    expect(route.notes.join(" ")).toContain("1 of these hexes is unexplored");
    expect(route.notes.join(" ")).toContain("lower bound");
  });

  it("answers why there is no route in the words the Movement panel uses, as an answer rather than an error", async () => {
    const { host } = aHost(aTurn(), { route: { plan: null, problem: { kind: "noKnownRoute" }, risk: null, fullyModelled: true } as RoutePlanResponse });

    const answer = await call(host, "plan_route", { unitId: "101", regionId: "1:19,5" });

    expect(answer.isError).toBe(false);
    expect(json(answer.text)).toEqual({
      unitId: "101",
      to: "1:19,5",
      problem: { kind: "noKnownRoute" },
      reason: "Nothing the faction has seen joins those two hexes up."
    });
  });

  it("names a destination by a region this report shows, or one the map remembers", async () => {
    const { host, planned } = aHost(aTurn(), { route: WALK });

    await call(host, "plan_route", { unitId: "101", regionId: "2,1,1" });
    await call(host, "plan_route", { unitId: "101", x: 19, y: 5, z: 1 });

    expect(planned.map((ask) => ask.destination)).toEqual(["1:2,1", "1:19,5"]);
  });

  it("plans for the unit as loaded by the items it will carry, tags upper-cased", async () => {
    const turn = aTurn({
      rulesetText: JSON.stringify({ items: { HUMN: { name: "human" }, HORS: { name: "horse" } }, skills: {}, buildings: {} })
    });
    const { host, planned } = aHost(turn, { route: WALK });

    await call(host, "plan_route", { unitId: "101", x: 3, y: 1, carrying: { hors: 4, HUMN: 1 } });

    expect(JSON.parse(planned[0].carryingJson)).toEqual({ HORS: 4, HUMN: 1 });
  });

  it("says a fleet is weighed as the report shows it when items are carried", async () => {
    const sail = { ...WALK, plan: { ...WALK.plan!, mode: "sail", order: "SAIL SE SE" } } as RoutePlanResponse;
    const { host } = aHost(aTurn(), { route: sail });

    const route = json((await call(host, "plan_route", { unitId: "101", x: 3, y: 1, carrying: { HUMN: 1 } })).text);

    expect(route.notes.join(" ")).toContain("fleet");
  });

  it.each([
    [{ x: 3, y: 1 }, '"unitId" is required.'],
    [{ unitId: "101" }, "Name the destination"],
    [{ unitId: "555", x: 3, y: 1 }, "no unit 555"],
    [{ unitId: "900", x: 3, y: 1 }, "not the faction's own"],
    [{ unitId: "101", regionId: "nowhere" }, "No region nowhere is known"],
    [{ unitId: "101", x: 3, y: 1, carrying: { ZZZZ: 1 } }, "ZZZZ"],
    [{ unitId: "101", x: 3, y: 1, carrying: { HUMN: -1 } }, "HUMN"],
    [{ unitId: "101", x: 3, y: 1, carrying: ["HUMN"] }, "carrying"]
  ])("refuses %j", async (args, message) => {
    const { host, planned } = aHost(aTurn(), { route: WALK });

    const answer = await call(host, "plan_route", args);

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain(message);
    expect(planned).toEqual([]);
  });

  it("refuses while the game data has not loaded", async () => {
    const { host } = aHost(aTurn({ rulesetText: null }), { route: WALK });

    const answer = await call(host, "plan_route", { unitId: "101", x: 3, y: 1 });

    expect(answer).toEqual({ isError: true, text: "The game data has not loaded yet; try again in a moment." });
  });
});

describe("trade routes", () => {
  /** Grain from the coast to the woods and iron back: a circuit, and the best route. */
  const circuit = aTradeRoute({
    from: { x: 1, y: 1, z: 1 },
    to: { x: 2, y: 1, z: 1 },
    outbound: [aTradedGood({ tag: "GRAI", name: "grain", buyPrice: 20, sellPrice: 35, quantity: 40, margin: 15, buySeenTurn: 12, sellSeenTurn: 12 })],
    inbound: [aTradedGood({ tag: "IRON", name: "iron", buyPrice: 60, sellPrice: 80, quantity: 10, margin: 20, buySeenTurn: 12, sellSeenTurn: 12 })],
    worth: 800,
    turns: { walk: 1, ride: 1, fly: 1 }
  });
  /** Livestock from the remembered plain to the coast, one way, priced on turn 9. */
  const oneWay = aTradeRoute({
    from: { x: 19, y: 5, z: 1 },
    to: { x: 1, y: 1, z: 1 },
    outbound: [aTradedGood({ tag: "LIVE", name: "livestock", buyPrice: 40, sellPrice: 50, quantity: 30, margin: 10, buySeenTurn: 9, sellSeenTurn: 12 })],
    inbound: [],
    worth: 300,
    turns: { walk: 6, ride: 3, fly: null }
  });

  it("lists the routes the HUD finds, best first, with goods, ends, months and margin", async () => {
    const { host } = aHost(aTurn(), { trade: [circuit, oneWay] });
    const answer = await call(host, "list_trade_routes");
    expect(answer.isError).toBe(false);
    const listed = json(answer.text);
    expect(listed.currentTurn).toBe(12);
    expect(listed.routes).toHaveLength(2);
    expect(listed.routes[0]).toEqual({
      from: "1,1,1",
      fromRegion: "plain (1,1,1) in Coast",
      to: "2,1,1",
      toRegion: "forest (2,1,1) in Woods",
      circuit: true,
      worth: 800,
      months: { walk: 1, ride: 1, fly: 1 },
      outbound: [{ tag: "GRAI", name: "grain", buyPrice: 20, sellPrice: 35, quantity: 40, margin: 15, buySeenTurn: 12, sellSeenTurn: 12 }],
      inbound: [{ tag: "IRON", name: "iron", buyPrice: 60, sellPrice: 80, quantity: 10, margin: 20, buySeenTurn: 12, sellSeenTurn: 12 }]
    });
    expect(listed.routes[1]).toMatchObject({ from: "1:19,5", fromRegion: "plain (19,5,1) in Borg", to: "1,1,1", circuit: false, months: { fly: null } });
    expect(listed.note).toMatch(/as last seen/u);
  });

  it("lists only the routes that start or end in a region, named by id or by coordinates", async () => {
    const { host } = aHost(aTurn(), { trade: [circuit, oneWay] });
    const byId = json((await call(host, "list_trade_routes", { regionId: "2,1,1" })).text);
    expect(byId.routes.map((route: { from: string }) => route.from)).toEqual(["1,1,1"]);
    const remembered = json((await call(host, "list_trade_routes", { regionId: "1:19,5" })).text);
    expect(remembered.routes.map((route: { to: string }) => route.to)).toEqual(["1,1,1"]);
    const byCoordinates = json((await call(host, "list_trade_routes", { x: 1, y: 1 })).text);
    expect(byCoordinates.routes).toHaveLength(2);
    const bare = json((await call(host, "list_trade_routes", { regionId: "1:2,1" })).text);
    expect(bare.routes).toHaveLength(1);
  });

  it("refuses a region neither the report nor the map knows", async () => {
    const { host } = aHost(aTurn(), { trade: [circuit] });
    for (const args of [{ regionId: "nowhere" }, { regionId: "1:99,99" }, { x: 99, y: 99 }, { x: 99, y: 99, z: 1 }]) {
      const answer = await call(host, "list_trade_routes", args);
      expect(answer.isError, JSON.stringify(args)).toBe(true);
      expect(answer.text, JSON.stringify(args)).toMatch(/list_known_regions/u);
    }
  });

  it("asks for the level when the coordinates are on more than one", async () => {
    const turn = aTurn();
    const map = aMap();
    const { host } = aHost({ ...turn, knownMap: { ...map, hexes: [...map.hexes, aKnownMapHex({ coordinate: { x: 1, y: 1, z: 2 }, terrain: "tunnels", province: "Deep" })] } }, { trade: [circuit] });
    const answer = await call(host, "list_trade_routes", { x: 1, y: 1 });
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/z: 1, 2/u);
  });

  it("stops a long list at the limit and says how many it left out", async () => {
    const many = Array.from({ length: 25 }, (_, index) => aTradeRoute({ from: { x: index, y: 40, z: 1 }, worth: 1000 - index }));
    const { host } = aHost(aTurn(), { trade: many });
    const shown = json((await call(host, "list_trade_routes")).text);
    expect(shown.routes).toHaveLength(20);
    expect(shown.leftOut).toBe(5);
    const fewer = json((await call(host, "list_trade_routes", { limit: 3 })).text);
    expect(fewer.routes.map((route: { worth: number }) => route.worth)).toEqual([1000, 999, 998]);
    expect(fewer.leftOut).toBe(22);
    const all = json((await call(host, "list_trade_routes", { limit: 500 })).text);
    expect(all.routes).toHaveLength(25);
    expect(all.leftOut).toBeUndefined();
  });

  it("refuses while the game data is still loading, rather than finding nothing to trade", async () => {
    const { host } = aHost(aTurn({ rulesetText: null }), { trade: [circuit] });
    const answer = await call(host, "list_trade_routes");
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(/not loaded/u);
  });
});
