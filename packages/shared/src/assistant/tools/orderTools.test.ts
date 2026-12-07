import { describe, expect, it } from "vitest";
import type { AssistantHost } from "../assistantTools";
import { ordersVersion as V } from "../assistantWrites";
import { aHost } from "./testHost";
import { aDiagnostic, aTurn, call, DOCUMENT, json, KEY } from "./testTurn";

describe("write_orders", () => {
  /** Writes `units` for the open turn. */
  async function write(host: AssistantHost, ...units: Record<string, unknown>[]) {
    return call(host, "write_orders", { turnKey: KEY, units });
  }

  it("writes one unit's orders into the document, leaving the rest as it was", async () => {
    const { host, written } = aHost(aTurn());

    const answer = await write(host, { unitId: "101", version: V(""), orders: "study FARM\n" });

    expect(answer.isError, answer.text).toBe(false);
    expect(written).toHaveLength(1);
    expect(written[0]).toBe(DOCUMENT.replace("unit 101\n", "unit 101\nstudy FARM\n"));
    expect(json((await call(host, "get_orders", { unitId: "101" })).text).orders).toBe("study FARM");
  });

  it("answers each unit's new version and what the validator makes of its orders", async () => {
    const { host } = aHost(aTurn(), { diagnostics: [aDiagnostic({ lineStart: 9, lineEnd: 9, unitId: "101" })] });

    const answer = json((await write(host, { unitId: "101", version: V(""), orders: "fly" })).text);

    expect(answer).toEqual({
      written: [{ unitId: "101", version: V("fly"), problems: ["its line 1 error unknown-order: Unknown order FLY."] }]
    });
  });

  it("refuses a write once the player has changed the unit, writing nothing and showing the orders as they now stand", async () => {
    const { host, written } = aHost(aTurn());
    const read = json((await call(host, "get_orders", { unitId: "100" })).text);
    host.typeByHand(DOCUMENT.replace("unit 100\nwork", "unit 100\ntax\nclaim 10"));

    const answer = await write(host, { unitId: "100", version: read.version, orders: "work\nbuy 1 HORS" });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
    expect(answer.text).toContain("Nothing was written");
    const shown = json(answer.text.slice(answer.text.indexOf("{")));
    expect(shown).toEqual({
      changed: [{ unitId: "100", name: "Farmers", orders: "tax\nclaim 10", version: V("tax\nclaim 10") }]
    });
  });

  it("writes once the refusal's version is handed back", async () => {
    const { host, written } = aHost(aTurn());
    host.typeByHand(DOCUMENT.replace("unit 100\nwork", "unit 100\ntax"));
    await write(host, { unitId: "100", version: V("work"), orders: "work" });

    const answer = await write(host, { unitId: "100", version: V("tax"), orders: "tax\nbuy 1 HORS" });

    expect(answer.isError, answer.text).toBe(false);
    expect(written[0]).toContain("unit 100\ntax\nbuy 1 HORS");
  });

  it("does not list a refused unit again as an edit, since the refusal showed it", async () => {
    const { host } = aHost(aTurn());
    await call(host, "get_orders", { unitId: "100" });
    host.typeByHand(DOCUMENT.replace("unit 100\nwork", "unit 100\ntax"));

    await write(host, { unitId: "100", version: V("work"), orders: "work" });

    expect(json((await call(host, "list_order_edits")).text).edits).toEqual([]);
  });

  it("adds and removes single lines without the rest of the block", async () => {
    const turn = aTurn({ ordersDocument: DOCUMENT.replace("unit 100\nwork", "unit 100\nwork\nclaim 10") });
    const { host, written } = aHost(turn);

    const answer = await write(host, { unitId: "100", version: V("work\nclaim 10"), remove: ["claim 10"], add: ["buy 1 HORS"] });

    expect(answer.isError, answer.text).toBe(false);
    expect(written[0]).toContain("unit 100\nwork\nbuy 1 HORS\n\nunit 101");
  });

  it("refuses a line to remove that the unit's orders do not hold", async () => {
    const { host, written } = aHost(aTurn());

    const answer = await write(host, { unitId: "100", version: V("work"), remove: ["tax"] });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("tax");
    expect(written).toEqual([]);
  });

  it("writes several units in one call", async () => {
    const { host, written } = aHost(aTurn());

    const answer = json(
      (await write(host, { unitId: "100", version: V("work"), orders: "tax" }, { unitId: "101", version: V(""), add: ["study FARM"] })).text
    );

    expect(answer.written.map((unit: { unitId: string }) => unit.unitId)).toEqual(["100", "101"]);
    expect(written.at(-1)).toBe(DOCUMENT.replace("unit 100\nwork", "unit 100\ntax").replace("unit 101\n", "unit 101\nstudy FARM\n"));
  });

  it("writes none of several units when one of them has changed", async () => {
    const { host, written } = aHost(aTurn());
    host.typeByHand(DOCUMENT.replace("unit 101\n", "unit 101\nstudy COMB\n"));

    const answer = await write(host, { unitId: "100", version: V("work"), orders: "tax" }, { unitId: "101", version: V(""), orders: "study FARM" });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
    expect(json(answer.text.slice(answer.text.indexOf("{"))).changed.map((unit: { unitId: string }) => unit.unitId)).toEqual(["101"]);
  });

  it("refuses a write without the version the orders were read with", async () => {
    const { host, written } = aHost(aTurn());

    const answer = await write(host, { unitId: "100", orders: "tax" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("version");
    expect(written).toEqual([]);
  });

  it("creates the block of an own unit the document has none for, under its region's banner", async () => {
    const turn = aTurn({ ordersDocument: "#atlantis 3\n\n;*** plain (1,1) in Coast ***\n\n#end\n" });
    const { host, written } = aHost(turn);

    await write(host, { unitId: "100", version: V(""), orders: "work" });

    expect(written[0]).toContain("unit 100\nwork");
  });

  it("refuses to write orders for a unit that is not the faction's own", async () => {
    const { host, written } = aHost(aTurn());

    const answer = await write(host, { unitId: "900", version: V(""), orders: "work" });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
  });

  it("hands out a key for the open turn, and refuses a write made for any other turn", async () => {
    const { host, written } = aHost(aTurn());

    const overview = json((await call(host, "get_turn_overview")).text);
    const stale = await call(host, "write_orders", { turnKey: "game-1/3/11", units: [{ unitId: "101", version: V(""), orders: "work" }] });

    expect(overview.turnKey).toBe(KEY);
    expect(stale.isError).toBe(true);
    expect(stale.text).toContain("get_turn_overview");
    expect(written).toEqual([]);
  });

  it("makes its write on the document as it then stands, keeping what the player typed since", async () => {
    const { host } = aHost(aTurn());
    let landed = "";
    let touched = "";
    host.writeOrders = (update, unitId) => {
      landed = update(DOCUMENT.replace("unit 100\nwork", "unit 100\ntax"));
      touched = unitId;
    };

    await write(host, { unitId: "101", version: V(""), orders: "study FARM" });

    expect(landed).toContain("unit 100\ntax");
    expect(landed).toContain("unit 101\nstudy FARM");
    expect(touched).toBe("101");
  });

  it.each([
    ["the unit's own header", "unit 101\nstudy FARM"],
    ["another unit's block", "work\nunit 100\nmove N"],
    ["a header in another case, indented", "work\n  UNIT 100\nmove N"],
    ["the end of the file", "work\n#end"],
    ["the start of the file", "#atlantis 3\nwork"]
  ])("refuses orders that carry %s, which would reshape the document", async (_what, orders) => {
    const { host, written } = aHost(aTurn());

    const replaced = await write(host, { unitId: "101", version: V(""), orders });
    const added = await write(host, { unitId: "101", version: V(""), add: orders.split("\n") });

    expect(replaced.isError).toBe(true);
    expect(added.isError).toBe(true);
    expect(written).toEqual([]);
  });

  it.each([
    ["a unit header", "study FARM\nunit 100"],
    ["the end of the file", "study FARM\r\n#end"]
  ])("refuses a line to add that carries %s after a line break", async (_what, line) => {
    const { host, written } = aHost(aTurn());

    const answer = await write(host, { unitId: "101", version: V(""), add: [line] });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
  });

  it("refuses a line edit once the player has changed the unit", async () => {
    const { host, written } = aHost(aTurn());
    host.typeByHand(DOCUMENT.replace("unit 100\nwork", "unit 100\nwork\ntax"));

    const answer = await write(host, { unitId: "100", version: V("work"), remove: ["work"], add: ["claim 10"] });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
    expect(json(answer.text.slice(answer.text.indexOf("{"))).changed[0]).toMatchObject({ unitId: "100", orders: "work\ntax" });
  });

  it("shows the units the player changed even when another unit's line edit is refused too", async () => {
    const { host, written } = aHost(aTurn());
    host.typeByHand(DOCUMENT.replace("unit 100\nwork", "unit 100\ntax"));

    const answer = await write(host, { unitId: "100", version: V("work"), orders: "work" }, { unitId: "101", version: V(""), remove: ["tax"] });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
    expect(json(answer.text.slice(answer.text.indexOf("{"))).changed.map((unit: { unitId: string }) => unit.unitId)).toEqual(["100"]);
  });

  it("refuses empty orders for a unit with no block and no banner to make one under", async () => {
    const turn = aTurn({ ordersDocument: "#atlantis 3\n\n#end\n" });
    const { host, written } = aHost(turn);

    const answer = await write(host, { unitId: "100", version: V(""), orders: "" });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
  });

  it("refuses orders that are not text", async () => {
    const { host, written } = aHost(aTurn());

    const answer = await write(host, { unitId: "101", version: V(""), orders: { order: "work" } });

    expect(answer.isError).toBe(true);
    expect(written).toEqual([]);
  });
});

describe("validate_orders", () => {
  it("lists every problem in the document with the unit it belongs to", async () => {
    const { host } = aHost(aTurn(), { diagnostics: [
      aDiagnostic(),
      aDiagnostic({ severity: "warning", code: "idle", message: "No long order.", unitId: "100", lineStart: 5 })
    ] });

    const problems = json((await call(host, "validate_orders")).text);

    expect(problems).toEqual({
      errors: 1,
      warnings: 1,
      problems: [
        "unit 101 line 9 error unknown-order: Unknown order FLY.",
        "unit 100 line 5 warning idle: No long order."
      ]
    });
  });
});

describe("list_order_edits", () => {
  const EDITED = DOCUMENT.replace("unit 100\nwork", "unit 100\ntax");

  async function edits(host: AssistantHost) {
    const answer = await call(host, "list_order_edits");
    expect(answer.isError, answer.text).toBe(false);
    return json(answer.text).edits;
  }

  it("lists a unit the player edited after the assistant read it, with its orders before and now", async () => {
    const { host } = aHost(aTurn());
    await call(host, "get_orders", { unitId: "100" });

    host.typeByHand(EDITED);

    expect(await edits(host)).toEqual([
      { unitId: "100", name: "Farmers", regionId: "1,1,1", before: "work", now: "tax", version: V("tax") }
    ]);
  });

  it("lists nothing the assistant has not read", async () => {
    const { host } = aHost(aTurn());

    host.typeByHand(EDITED);

    expect(await edits(host)).toEqual([]);
  });

  it.each([
    ["get_orders for the whole document", "get_orders", {}],
    ["get_unit", "get_unit", { unitId: "100" }],
    ["list_units", "list_units", {}]
  ])("counts %s as reading the unit", async (_label, tool, args) => {
    const { host } = aHost(aTurn());
    await call(host, tool, args);

    host.typeByHand(EDITED);

    expect((await edits(host)).map((edit: { unitId: string }) => edit.unitId)).toEqual(["100"]);
  });

  it("does not count a unit list_units left out as read", async () => {
    const { host } = aHost(aTurn());
    await call(host, "list_units", { regionId: "2,1,1" });

    host.typeByHand(EDITED);

    expect(await edits(host)).toEqual([]);
  });

  it("does not list the assistant's own write, but lists the player's edit after it", async () => {
    const { host, written } = aHost(aTurn());
    await call(host, "write_orders", { turnKey: KEY, units: [{ unitId: "101", version: V(""), orders: "study FARM" }] });

    expect(await edits(host)).toEqual([]);

    host.typeByHand((written[0] as string).replace("study FARM", "study COMB"));
    expect(await edits(host)).toEqual([
      { unitId: "101", name: "Scout", regionId: "1,1,1", before: "study FARM", now: "study COMB", version: V("study COMB") }
    ]);
  });

  it("is refused while no turn is open", async () => {
    const answer = await call(aHost(null).host, "list_order_edits");

    expect(answer.isError).toBe(true);
  });

  it("counts its own answer as a look, so an edit is listed once", async () => {
    const { host } = aHost(aTurn());
    await call(host, "get_orders", { unitId: "100" });
    host.typeByHand(EDITED);
    await edits(host);

    expect(await edits(host)).toEqual([]);
  });
});
