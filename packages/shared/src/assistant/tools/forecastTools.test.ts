import { describe, expect, it } from "vitest";
import { aReportUnit, aUnitSilver, type ProductionOverview, type ReportUnit, type UnitPreview } from "@atlantis/core-client";
import type { AssistantTurn } from "../assistantTools";
import { aHost } from "./testHost";
import { aTurn, call, json } from "./testTurn";

function aUnitPreview(unit: ReportUnit, overrides: Partial<UnitPreview> = {}): UnitPreview {
  return {
    unit,
    status: "present",
    changes: [],
    arrivingFrom: null,
    departingTo: null,
    aboard: null,
    uncounted: [],
    takenUnshown: [],
    produced: [],
    built: [],
    created: [],
    refusedCasts: [],
    transportSent: [],
    transportReceived: [],
    transportTargetIssues: [],
    shipmentUnmeasured: false,
    itemChanges: [],
    dissolvesInto: null,
    formed: false,
    dissolving: false,
    skillMerges: [],
    reportedSkills: [],
    recruitsUnmerged: false,
    menOfUnknownSkill: [],
    study: null,
    ...overrides
  };
}

/** Farmers (100) as the orders leave them: buying, producing, studying and sent goods. */
function farmersNextMonth(): UnitPreview {
  return aUnitPreview(
    aReportUnit({
      unitId: "100",
      name: "Farmers",
      regionId: "1,1,1",
      own: true,
      factionId: "3",
      men: 12,
      items: [
        { amount: 12, name: "humans", tag: "HUMN" },
        { amount: 5, name: "grain", tag: "GRAI" }
      ],
      skills: [{ name: "farming", tag: "FARM", level: 1, points: 45 }]
    }),
    {
      produced: [{ amount: 5, tag: "GRAI" }],
      transportReceived: [{ amount: 20, tag: "WOOD", from: "Carters (300)" }],
      study: {
        tag: "FARM",
        name: "farming",
        levelBefore: 1,
        pointsBefore: 30,
        monthsNumerator: 1,
        monthsDenominator: 1,
        teachers: [],
        halvedOutsideABuilding: false,
        pointsAfter: 60,
        levelAfter: 2,
        ceilingLevel: 5,
        limitingRaces: [],
        cannotRaiseTheLevel: false,
        doubts: []
      }
    }
  );
}

const FARMERS_SILVER = aUnitSilver({
  unitId: "100",
  regionId: "1,1,1",
  held: 500,
  income: 0,
  lateIncome: 0,
  expense: 120,
  atMonthEnd: 380,
  upkeep: 100,
  upkeepLent: 0,
  shortForOrders: 0
});


describe("the forecast", () => {
  it("answers a unit's month as the preview leaves it", async () => {
    const { host } = aHost(aTurn(), { silver: [FARMERS_SILVER],
      preview: { regions: [{ regionId: "1,1,1", units: [farmersNextMonth()] }] } });

    const forecast = json((await call(host, "get_forecast", { unitId: "100" })).text);

    expect(forecast.units).toHaveLength(1);
    const farmers = forecast.units[0];
    expect(farmers).toMatchObject({
      unitId: "100",
      name: "Farmers",
      status: "present",
      men: 12,
      itemsAtMonthEnd: "12 HUMN, 5 GRAI",
      skillsAtMonthEnd: "FARM 1 (45)",
      produced: [{ amount: 5, tag: "GRAI" }],
      transportReceived: [{ amount: 20, tag: "WOOD", from: "Carters (300)" }],
      study: { tag: "FARM", levelAfter: 2, pointsAfter: 60 },
      silver: { held: 500, expense: 120, atMonthEnd: 380, upkeep: 100, atMonthEndAfterUpkeep: 280, shortForOrders: 0 }
    });
    expect(farmers).not.toHaveProperty("transportSent");
    expect(farmers).not.toHaveProperty("dissolving");
  });

  it("answers every unit in a hex, the ones the orders leave alone included", async () => {
    const arriving = aUnitPreview(
      aReportUnit({ unitId: "200", name: "Walkers", regionId: "2,1,1", own: true, factionId: "3", men: 2 }),
      { status: "arriving", arrivingFrom: "forest (2,1,1)" }
    );
    const { host } = aHost(aTurn(), { silver: [FARMERS_SILVER],
      preview: { regions: [{ regionId: "1,1,1", units: [farmersNextMonth(), arriving] }] } });

    const forecast = json((await call(host, "get_forecast", { regionId: "1,1,1" })).text);

    expect(forecast.region).toBe("plain (1,1,1) in Coast");
    expect(forecast.units.map((unit: { unitId: string; status: string }) => [unit.unitId, unit.status])).toEqual([
      ["100", "present"],
      ["200", "arriving"],
      ["101", "unchanged"]
    ]);
    expect(forecast.units[1].arrivingFrom).toBe("forest (2,1,1)");
    expect(forecast.units[2]).not.toHaveProperty("silver");
  });

  it("finds a hex by its coordinates", async () => {
    const { host } = aHost(aTurn(), { preview: { regions: [] } });

    const forecast = json((await call(host, "get_forecast", { x: 1, y: 1 })).text);

    expect(forecast.units.map((unit: { unitId: string }) => unit.unitId)).toEqual(["100", "101"]);
  });

  it("refuses a unit or a hex the report does not show", async () => {
    const { host } = aHost(aTurn());

    const unit = await call(host, "get_forecast", { unitId: "555" });
    const region = await call(host, "get_forecast", { regionId: "9,9,9" });
    const neither = await call(host, "get_forecast", {});

    expect(unit.isError).toBe(true);
    expect(unit.text).toContain("no unit 555");
    expect(region.isError).toBe(true);
    expect(neither.isError).toBe(true);
  });

  it("refuses while the game data is still loading, for a unit or a hex", async () => {
    const { host } = aHost(aTurn({ rulesetText: null }));

    const unit = await call(host, "get_forecast", { unitId: "100" });
    const hex = await call(host, "get_forecast", { regionId: "1,1,1" });

    expect(unit.isError).toBe(true);
    expect(unit.text).toContain("game data has not loaded");
    expect(hex.isError).toBe(true);
    expect(hex.text).toContain("game data has not loaded");
  });

  it("refuses another faction's unit", async () => {
    const { host } = aHost(aTurn());

    const answer = await call(host, "get_forecast", { unitId: "900" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("only own units are forecast");
  });

  it("says where a departing unit goes and what carries it", async () => {
    const departing = aUnitPreview(
      aReportUnit({ unitId: "101", name: "Scout", regionId: "1,1,1", own: true, factionId: "3", men: 1 }),
      { status: "departing", departingTo: "forest (2,1,1)", aboard: "Swift [5]" }
    );
    const { host } = aHost(aTurn(), { preview: { regions: [{ regionId: "1,1,1", units: [departing] }] } });

    const forecast = json((await call(host, "get_forecast", { regionId: "1,1,1" })).text);

    expect(forecast.units[0]).toMatchObject({
      unitId: "101",
      status: "departing",
      departingTo: "forest (2,1,1)",
      aboard: "Swift [5]"
    });
  });

  it("leaves silver out of the items, since the silver figures say it", async () => {
    const holding = aUnitPreview(
      aReportUnit({
        unitId: "100",
        name: "Farmers",
        regionId: "1,1,1",
        own: true,
        factionId: "3",
        men: 10,
        items: [
          { amount: 10, name: "humans", tag: "HUMN" },
          { amount: 380, name: "silver", tag: "SILV" }
        ]
      })
    );
    const { host } = aHost(aTurn(), { silver: [FARMERS_SILVER],
      preview: { regions: [{ regionId: "1,1,1", units: [holding] }] } });

    const forecast = json((await call(host, "get_forecast", { unitId: "100" })).text);

    expect(forecast.units[0].itemsAtMonthEnd).toBe("10 HUMN");
    expect(forecast.units[0].silver.atMonthEnd).toBe(380);
  });
});

describe("where silver runs short", () => {
  it("lists every unit whose silver runs short, hex by hex", async () => {
    const short = aUnitSilver({ unitId: "100", regionId: "1,1,1", shortForOrders: 300, shortOn: "buy", atMonthEnd: 0, upkeep: 0 });
    const redAfterUpkeep = aUnitSilver({ unitId: "101", regionId: "1,1,1", atMonthEnd: 20, upkeep: 50, upkeepLent: 0, shortForOrders: 0 });
    const healthy = aUnitSilver({ unitId: "102", regionId: "2,1,1", atMonthEnd: 900, upkeep: 10, upkeepLent: 0, shortForOrders: 0 });
    const { host } = aHost(aTurn(), { silver: [short, redAfterUpkeep, healthy] });

    const answer = json((await call(host, "get_silver_shortfalls")).text);

    expect(answer.regions).toHaveLength(1);
    expect(answer.regions[0]).toMatchObject({ regionId: "1,1,1", region: "plain (1,1,1) in Coast" });
    expect(answer.regions[0].units).toEqual([
      expect.objectContaining({ unitId: "100", name: "Farmers", shortForOrders: 300, shortOn: "buy" }),
      expect.objectContaining({ unitId: "101", name: "Scout", atMonthEndAfterUpkeep: -30 })
    ]);
    expect(answer.regions[0].units[0]).not.toHaveProperty("changes");
  });

  it("lists a unit whose month could not be priced, or whose order the game refuses", async () => {
    const doubted = aUnitSilver({ unitId: "100", regionId: "1,1,1", doubt: "unknown-tax-base", atMonthEnd: null, shortForOrders: null });
    const refused = aUnitSilver({
      unitId: "101",
      regionId: "1,1,1",
      atMonthEnd: 10,
      upkeep: 0,
      shortForOrders: 0,
      refused: [{ cause: "studied", line: 8, cost: 50, available: 10, afterSpending: false }]
    });
    const { host } = aHost(aTurn(), { silver: [doubted, refused] });

    const answer = json((await call(host, "get_silver_shortfalls")).text);

    expect(answer.regions[0].units.map((unit: { unitId: string }) => unit.unitId)).toEqual(["100", "101"]);
    expect(answer.regions[0].units[0].doubt).toBe("unknown-tax-base");
    expect(answer.regions[0].units[1].refused).toHaveLength(1);
  });

  it("refuses while the game data is still loading, rather than finding nobody short", async () => {
    const { host } = aHost(aTurn({ rulesetText: null }));

    const answer = await call(host, "get_silver_shortfalls");

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("game data has not loaded");
  });

  it("names a unit this month's orders form by its alias", async () => {
    const formed = aUnitSilver({
      unitId: "new-1",
      regionId: "1,1,1",
      shortForOrders: 40,
      formed: { alias: "new 1", formedBy: "100" }
    });
    const { host } = aHost(aTurn(), { silver: [formed] });

    const answer = json((await call(host, "get_silver_shortfalls")).text);

    expect(answer.regions[0].units[0]).toMatchObject({ unitId: "new-1", name: "new 1" });
  });

  it("is empty when nobody is short", async () => {
    const { host } = aHost(aTurn(), { silver: [aUnitSilver({ unitId: "100", regionId: "1,1,1", atMonthEnd: 5, upkeep: 5, upkeepLent: 0, shortForOrders: 0 })] });

    const answer = json((await call(host, "get_silver_shortfalls")).text);

    expect(answer.regions).toEqual([]);
  });
});

function aProducingTurn(overrides: Partial<AssistantTurn> = {}): AssistantTurn {
  const turn = aTurn(overrides);
  const [home, away] = turn.parsed.regions;
  return {
    ...turn,
    parsed: {
      ...turn.parsed,
      regions: [
        {
          ...home,
          products: [
            { amount: 15, name: "iron", tag: "IRON" },
            { amount: 20, name: "grain", tag: "GRAI" }
          ]
        },
        { ...away, products: [{ amount: 30, name: "wood", tag: "WOOD" }] }
      ]
    }
  };
}

/** The core's overview of `aProducingTurn`: unit 100 mines 15 iron at home, capped by the region. */
const MINING: ProductionOverview = {
  limits: { pooled: 10, tax: null, trade: null },
  used: { pooled: 1, tax: 0, trade: 1 },
  regions: [
    {
      regionId: "1,1,1",
      orders: [{ kind: "produce", crafted: null }],
      usesTaxSlot: false,
      usesTradeSlot: true,
      tax: { base: null, taxed: false, collected: 0, pillaged: null, atMost: false },
      resources: [
        { name: "iron", tag: "IRON", produced: 15, available: 15, producers: [{ unitId: "100", regionId: "1,1,1" }] },
        { name: "grain", tag: "GRAI", produced: 0, available: 20, producers: [] }
      ]
    }
  ]
};

const MINER = aUnitSilver({
  unitId: "100",
  regionId: "1,1,1",
  produced: 15,
  producedName: "iron",
  productionWanted: 24,
  productionRequested: null,
  productionCappedBy: "region"
});


describe("production against each region's cap", () => {
  it("answers one region's products against what it offers, with the units producing them", async () => {
    const { host } = aHost(aProducingTurn(), { silver: [MINER], production: MINING });

    const answer = json((await call(host, "get_production", { regionId: "1,1,1" })).text);

    expect(answer.regions).toHaveLength(1);
    expect(answer.regions[0]).toMatchObject({ regionId: "1,1,1", region: "plain (1,1,1) in Coast", worked: true });
    expect(answer.regions[0].resources).toEqual([
      {
        tag: "IRON",
        name: "iron",
        available: 15,
        produced: 15,
        spare: 0,
        beyondCap: 9,
        producers: [
          { unitId: "100", name: "Farmers", produced: 15, couldMake: 24, asked: null, cappedBy: "region", sharedWithForeign: false }
        ]
      },
      { tag: "GRAI", name: "grain", available: 20, produced: 0, spare: 20, beyondCap: 0, producers: [] }
    ]);
    expect(answer).not.toHaveProperty("totals");
  });

  it("lists every worked region and every idle own region faction-wide, with totals per product", async () => {
    const turn = aProducingTurn();
    const [home, away] = turn.parsed.regions;
    const withOwnInForest = {
      ...turn,
      parsed: {
        ...turn.parsed,
        regions: [home, { ...away, units: [aReportUnit({ unitId: "102", regionId: "2,1,1", own: true, factionId: "3" })] }]
      }
    };
    const { host } = aHost(withOwnInForest, { silver: [MINER], production: MINING });

    const answer = json((await call(host, "get_production")).text);

    expect(answer.regions.map((region: { regionId: string; worked: boolean }) => [region.regionId, region.worked])).toEqual([
      ["1,1,1", true],
      ["2,1,1", false]
    ]);
    expect(answer.regions[1].resources).toEqual([
      { tag: "WOOD", name: "wood", available: 30, produced: 0, spare: 30, beyondCap: 0, producers: [] }
    ]);
    expect(answer.totals).toEqual([
      { tag: "IRON", name: "iron", available: 15, produced: 15, spare: 0, beyondCap: 9 },
      { tag: "GRAI", name: "grain", available: 20, produced: 0, spare: 20, beyondCap: 0 },
      { tag: "WOOD", name: "wood", available: 30, produced: 0, spare: 30, beyondCap: 0 }
    ]);
    expect(answer.regionsUsed).toEqual({ pooled: 1, tax: 0, trade: 1 });
    expect(answer.limits).toEqual({ pooled: 10, tax: null, trade: null });
  });

  it("counts as beyond the cap only what the region's amount stopped, not silver or materials", async () => {
    const broke = aUnitSilver({
      unitId: "101",
      regionId: "1,1,1",
      produced: 4,
      producedName: "grain",
      productionWanted: 10,
      productionCappedBy: "silver"
    });
    const farming: ProductionOverview = {
      ...MINING,
      regions: [
        {
          ...MINING.regions[0],
          resources: [
            MINING.regions[0].resources[0],
            { name: "grain", tag: "GRAI", produced: 4, available: 20, producers: [{ unitId: "101", regionId: "1,1,1" }] }
          ]
        }
      ]
    };
    const { host } = aHost(aProducingTurn(), { silver: [MINER, broke], production: farming });

    const answer = json((await call(host, "get_production", { regionId: "1,1,1" })).text);

    expect(answer.regions[0].resources[1]).toMatchObject({ tag: "GRAI", produced: 4, spare: 16, beyondCap: 0 });
    expect(answer.regions[0].resources[1].producers[0]).toMatchObject({ unitId: "101", couldMake: 10, cappedBy: "silver" });
  });

  it("totals a product's amount as unknown when one region's amount is", async () => {
    const turn = aProducingTurn();
    const [home, away] = turn.parsed.regions;
    const ironBoth = {
      ...turn,
      parsed: {
        ...turn.parsed,
        regions: [home, { ...away, products: [{ amount: 8, name: "iron", tag: "IRON" }] }]
      }
    };
    const unknownAmount: ProductionOverview = {
      ...MINING,
      regions: [
        MINING.regions[0],
        {
          ...MINING.regions[0],
          regionId: "2,1,1",
          resources: [{ name: "iron", tag: "IRON", produced: 3, available: null, producers: [] }]
        }
      ]
    };
    const { host } = aHost(ironBoth, { silver: [MINER], production: unknownAmount });

    const answer = json((await call(host, "get_production")).text);

    expect(answer.totals[0]).toEqual({ tag: "IRON", name: "iron", available: null, produced: 18, spare: null, beyondCap: 9 });
  });

  it("answers a named region nothing is produced in from its products, unworked", async () => {
    const { host } = aHost(aProducingTurn(), { silver: [MINER], production: MINING });

    const answer = json((await call(host, "get_production", { x: 2, y: 1, z: 1 })).text);

    expect(answer.regions).toEqual([
      {
        regionId: "2,1,1",
        region: "forest (2,1,1) in Woods",
        worked: false,
        orders: [],
        resources: [{ tag: "WOOD", name: "wood", available: 30, produced: 0, spare: 30, beyondCap: 0, producers: [] }]
      }
    ]);
  });

  it("refuses while the game data is still loading, rather than finding nothing produced", async () => {
    const { host } = aHost(aProducingTurn({ rulesetText: null }), { production: MINING });

    const answer = await call(host, "get_production");

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("game data has not loaded");
  });

  it("refuses a region this turn's report does not show", async () => {
    const { host } = aHost(aProducingTurn(), { production: MINING });

    const answer = await call(host, "get_production", { regionId: "9,9,1" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("shows no such region");
  });
});
