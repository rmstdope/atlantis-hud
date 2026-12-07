import { describe, expect, it } from "vitest";
import { aParsedReport, aReportHeaderInfo, aReportRegion, aReportUnit } from "@atlantis/core-client";
import { ASSISTANT_TOOL_FAMILIES, ASSISTANT_TOOLS, type AssistantHost } from "./assistantTools";
import { ordersVersion as V } from "./assistantWrites";
import type { EarlierTurnSource } from "./earlierTurns";
import { aHost } from "./tools/testHost";
import { aDiagnostic, aTurn, call, DOCUMENT, json, KEY } from "./tools/testTurn";

describe("the assistant's tool list", () => {
  it("is the registered families' tools, each tool in exactly one family", () => {
    const owners = new Map<string, number>();
    for (const family of ASSISTANT_TOOL_FAMILIES) {
      for (const tool of family.tools) {
        owners.set(tool.name, (owners.get(tool.name) ?? 0) + 1);
      }
    }

    expect(ASSISTANT_TOOLS).toEqual(ASSISTANT_TOOL_FAMILIES.flatMap((family) => family.tools));
    expect([...owners.values()].every((count) => count === 1)).toBe(true);
  });

  it("answers only a family's own no-turn tools while no turn is open", async () => {
    const { host } = aHost(null);
    const withoutTurn = new Set(ASSISTANT_TOOL_FAMILIES.flatMap((family): string[] => Object.keys(family.withoutTurn ?? {})));

    expect([...withoutTurn]).toEqual(["fetch_report"]);
    for (const family of ASSISTANT_TOOL_FAMILIES) {
      const own = family.tools.map((tool) => tool.name);
      expect(own).toEqual(expect.arrayContaining(Object.keys(family.withoutTurn ?? {})));
    }
    for (const tool of ASSISTANT_TOOLS.filter((one) => !withoutTurn.has(one.name))) {
      expect((await call(host, tool.name)).text).toContain("No turn is open");
    }
  });

  it("declares every tool with a description and an object schema", () => {
    const names = ASSISTANT_TOOLS.map((tool) => tool.name);

    expect(new Set(names).size).toBe(names.length);
    for (const tool of ASSISTANT_TOOLS) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("answers every tool it declares", async () => {
    const { host } = aHost(aTurn());

    for (const tool of ASSISTANT_TOOLS) {
      const answer = await call(host, tool.name, {
        turnKey: KEY,
        unitId: "100",
        regionId: "1,1,1",
        orders: "work",
        query: "silver",
        anchor: "give",
        path: "/tmp/battle.json"
      });
      expect(answer.text).not.toContain("no tool called");
    }
  });
});

describe("answering a call", () => {
  it("refuses every call while no turn is open", async () => {
    const { host } = aHost(null);

    const answer = await call(host, "get_turn_overview");

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("No turn is open");
  });

  it("refuses a tool it does not have", async () => {
    const { host } = aHost(aTurn());

    const answer = await call(host, "launch_missiles");

    expect(answer).toEqual({ isError: true, text: 'Atlantis HUD has no tool called "launch_missiles".' });
  });

  it("names the faction, the turn and what the faction has in the overview", async () => {
    const { host } = aHost(aTurn());

    const overview = json((await call(host, "get_turn_overview")).text);

    expect(overview).toMatchObject({
      game: "Test game",
      faction: { id: "3", name: "Testers" },
      turn: 12,
      month: "March",
      year: 2,
      ownUnits: 2,
      regionsWithOwnUnits: 1
    });
  });

  it("lists the faction's own units with where they stand and what they are doing", async () => {
    const { host } = aHost(aTurn());

    const units = json((await call(host, "list_units")).text);

    expect(units.map((unit: { unitId: string }) => unit.unitId)).toEqual(["100", "101"]);
    expect(units[0]).toMatchObject({
      unitId: "100",
      name: "Farmers",
      regionId: "1,1,1",
      region: "plain (1,1,1) in Coast",
      men: 10,
      skills: "FARM 1 (30)",
      orders: "work",
      version: V("work")
    });
  });

  it("lists foreign units too when asked", async () => {
    const { host } = aHost(aTurn());

    const units = json((await call(host, "list_units", { includeForeign: true })).text);

    expect(units.map((unit: { unitId: string }) => unit.unitId)).toEqual(["100", "101", "900"]);
  });

  it("gives one unit whole, with its orders and the problems the validator finds in them", async () => {
    const { host } = aHost(aTurn(), { diagnostics: [aDiagnostic({ lineStart: 6, lineEnd: 6, unitId: "100" })] });

    const unit = json((await call(host, "get_unit", { unitId: "100" })).text);

    expect(unit.unit.name).toBe("Farmers");
    expect(unit.orders).toBe("work");
    expect(unit.version).toBe(V("work"));
    expect(unit.problems).toEqual(["its line 1 error unknown-order: Unknown order FLY."]);
  });

  it("refuses a unit the report does not show", async () => {
    const { host } = aHost(aTurn());

    const answer = await call(host, "get_unit", { unitId: "555" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("555");
  });

  it("finds a region by its id or by its coordinates", async () => {
    const { host } = aHost(aTurn());

    const byId = json((await call(host, "get_region", { regionId: "2,1,1" })).text);
    const byCoordinates = json((await call(host, "get_region", { x: 2, y: 1, z: 1 })).text);

    expect(byId.province).toBe("Woods");
    expect(byCoordinates.province).toBe("Woods");
  });

  it("refuses to list the units of a region the report does not show, rather than answering with none", async () => {
    const { host } = aHost(aTurn());

    const answer = await call(host, "list_units", { regionId: "9,9,9" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("list_regions");
  });

  it("asks for the level when coordinates alone match more than one region", async () => {
    const turn = aTurn();
    const below = aReportRegion({
      regionId: "1,1,2",
      coordinate: { x: 1, y: 1, z: 2 },
      terrain: "tunnels",
      province: "Deep",
      units: []
    });
    const { host } = aHost({ ...turn, parsed: { ...turn.parsed, regions: [...turn.parsed.regions, below] } });

    const ambiguous = await call(host, "get_region", { x: 1, y: 1 });
    const unambiguous = json((await call(host, "get_region", { x: 2, y: 1 })).text);

    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).toContain("z");
    expect(unambiguous.province).toBe("Woods");
  });

  it("lists every region of the turn, saying whose units stand in it", async () => {
    const { host } = aHost(aTurn());

    const regions = json((await call(host, "list_regions")).text);

    expect(regions).toHaveLength(2);
    expect(regions[0]).toMatchObject({ regionId: "1,1,1", ownUnits: ["100", "101"], foreignUnits: 1 });
  });

  it("gives the turn's events", async () => {
    const { host } = aHost(aTurn());

    const events = json((await call(host, "get_turn_events")).text);

    expect(events.events).toEqual(["Farmers (100) earns 50 silver."]);
  });

  it("gives the whole orders document with every own unit's version, or one unit's block and version", async () => {
    const { host } = aHost(aTurn());

    expect(json((await call(host, "get_orders")).text)).toEqual({
      document: DOCUMENT,
      versions: { "100": V("work"), "101": V("") }
    });
    expect(json((await call(host, "get_orders", { unitId: "100" })).text)).toEqual({ orders: "work", version: V("work") });
  });
});

describe("the faction password never reaches the assistant", () => {
  const LOCKED = ['#atlantis 3 "sesame"', "", ";*** plain (1,1) in Coast ***", "", "unit 100", "work", "", "unit 101", "", "#end", ""].join("\n");
  const REPORT = 'Testers (3) Report\nOrders Template (Long Format):\n\n#atlantis 3 "sesame"\n\nunit 100\n#end\n';
  const HIDDEN = '#atlantis 3 "<password hidden>"';
  /** Orders whose unit 100 block carries a pasted header line, so a per-unit answer would show it. */
  const PASTED = LOCKED.replace("work", 'work\n; pasted: #atlantis 3 "sesame"');

  /** Turn 11 kept the player's orders; turn 9 kept none and its report's template holds the line. */
  function lockedEarlierTurns(): EarlierTurnSource {
    const report = (turnNumber: number, template: string | null) =>
      aParsedReport({
        header: aReportHeaderInfo({ factionId: "3", turnNumber }),
        regions: [
          aReportRegion({
            regionId: "1,1,1",
            coordinate: { x: 1, y: 1, z: 1 },
            units: [aReportUnit({ unitId: "100", name: "Farmers", regionId: "1,1,1", own: true, factionId: "3" })]
          })
        ],
        ordersTemplate: template === null ? null : { text: template, factionId: "3", units: [] }
      });
    return {
      list: async () => [],
      load: async (turnNumber) =>
        turnNumber === 11
          ? { turnNumber, parsed: report(11, null), ordersDocument: PASTED }
          : turnNumber === 9
            ? { turnNumber, parsed: report(9, PASTED), ordersDocument: null }
            : null
    };
  }

  function aLockedHost() {
    const made = aHost(aTurn({ ordersDocument: LOCKED, rawReport: REPORT }));
    return { ...made, host: { ...made.host, earlierTurns: lockedEarlierTurns() } };
  }

  it("hides it in the open turn's whole orders document", async () => {
    const { host } = aLockedHost();

    const answer = await call(host, "get_orders");

    expect(answer.text).not.toContain("sesame");
    expect(json(answer.text).document.split("\n")[0]).toBe(HIDDEN);
  });

  it("hides it in an earlier turn's kept orders and in its report's orders template", async () => {
    const { host } = aLockedHost();

    const kept = await call(host, "get_orders", { turn: 11 });
    const template = await call(host, "get_orders", { turn: 9 });

    expect(kept.text).not.toContain("sesame");
    expect(json(kept.text).orders.split("\n")[0]).toBe(HIDDEN);
    expect(template.text).not.toContain("sesame");
    expect(json(template.text).orders.split("\n")[0]).toBe(HIDDEN);
  });

  it("hides it when the report's own text is read or searched", async () => {
    const { host } = aLockedHost();

    const read = (await call(host, "read_report", { fromLine: 1, lineCount: 10 })).text;
    const found = (await call(host, "search_report", { query: "atlantis" })).text;

    expect(read).not.toContain("sesame");
    expect(read).toContain(`4: ${HIDDEN}`);
    expect(found).toBe(`4: ${HIDDEN}`);
  });

  it("does not let a search tell whether the password matches", async () => {
    const { host } = aLockedHost();

    const guessed = (await call(host, "search_report", { query: "sesame" })).text;
    const prefix = (await call(host, "search_report", { query: '3 "s' })).text;

    expect(guessed).toBe('No line of the report contains "sesame".');
    expect(prefix).toBe('No line of the report contains "3 "s".');
  });

  it("hides it in an earlier turn's per-unit orders", async () => {
    const { host } = aLockedHost();

    const kept = await call(host, "get_orders", { turn: 11, unitId: "100" });
    const template = await call(host, "get_orders", { turn: 9, unitId: "100" });

    expect(kept.text).not.toContain("sesame");
    expect(json(kept.text).orders).toBe(`work\n; pasted: ${HIDDEN}`);
    expect(template.text).not.toContain("sesame");
    expect(json(template.text).orders).toBe(`work\n; pasted: ${HIDDEN}`);
  });

  it("hides it in any refusal and in a failure the host reports", async () => {
    const { host } = aLockedHost();
    const failing: AssistantHost = {
      ...host,
      validate: async () => {
        throw new Error('could not read #atlantis 3 "sesame"');
      }
    };

    const refused = await call(host, "get_unit", { unitId: '#atlantis 3 "sesame"' });
    const failed = await call(failing, "get_turn_overview");

    expect(refused.isError).toBe(true);
    expect(refused.text).not.toContain("sesame");
    expect(failed.isError).toBe(true);
    expect(failed.text).toBe('The HUD failed to answer: could not read #atlantis 3 "<password hidden>"');
  });

  it("hides it in a refused write that shows the orders as they now stand", async () => {
    const { host } = aLockedHost();
    host.typeByHand(LOCKED.replace("work", `work\n; pasted: #atlantis 3 "sesame"`));

    const refused = await call(host, "write_orders", { turnKey: KEY, units: [{ unitId: "100", version: V("work"), orders: "tax" }] });

    expect(refused.isError).toBe(true);
    expect(refused.text).not.toContain("sesame");
    expect(refused.text).toContain("<password hidden>");
  });

  it("leaves the password in the stored orders a write saves", async () => {
    const { host, written } = aLockedHost();

    await call(host, "write_orders", { turnKey: KEY, units: [{ unitId: "100", version: V("work"), orders: "tax" }] });

    expect(written).toHaveLength(1);
    expect(written[0]!.split("\n")[0]).toBe('#atlantis 3 "sesame"');
  });
});
