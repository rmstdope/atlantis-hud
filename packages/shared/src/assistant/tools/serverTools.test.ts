import { describe, expect, it } from "vitest";
import { ASSISTANT_TOOLS } from "../assistantTools";
import { aHost } from "./testHost";
import { aTurn, call } from "./testTurn";

describe("send_orders", () => {
  it("takes no arguments", () => {
    const tool = ASSISTANT_TOOLS.find((one) => one.name === "send_orders");
    expect(tool?.inputSchema).toEqual({ type: "object", properties: {} });
    expect(tool?.description).toMatch(/password/);
  });

  it("asks the desktop relay to wait on the player", () => {
    expect(ASSISTANT_TOOLS.find((one) => one.name === "send_orders")?.relayWait).toBe("player");
  });

  it("answers what the host's send came to", async () => {
    const { host } = aHost(aTurn(), { sendOutcome: { kind: "accepted", turnNumber: 84, serverReport: "unit 12: MOVE: no exit." } });

    const answer = await call(host, "send_orders");

    expect(answer).toEqual({
      text: "Orders for turn 84 were accepted by the server.\nThe server reported:\nunit 12: MOVE: no exit.",
      isError: false
    });
  });

  it("says the player declined as an error", async () => {
    const { host } = aHost(aTurn());

    expect(await call(host, "send_orders")).toEqual({
      text: "The player declined to send the orders. Nothing was sent.",
      isError: true
    });
  });

  it("hands the call's signal to the host, so the prompt stops when the assistant does", async () => {
    const { host, sendSignals } = aHost(aTurn());
    const controller = new AbortController();

    await call(host, "send_orders", {}, controller.signal);
    controller.abort();

    expect(sendSignals).toHaveLength(1);
    expect(sendSignals[0]?.aborted).toBe(true);
  });
});

describe("fetch_report", () => {
  it("takes no arguments and says the player types the password", () => {
    const tool = ASSISTANT_TOOLS.find((one) => one.name === "fetch_report");
    expect(tool?.inputSchema).toEqual({ type: "object", properties: {} });
    expect(tool?.description).toMatch(/password/);
  });

  it("asks the desktop relay to wait with no time limit", () => {
    expect(ASSISTANT_TOOLS.find((one) => one.name === "fetch_report")?.relayWait).toBe("unlimited");
  });

  it("is, with send_orders, the only tool that waits longer than the relay's own timeout", () => {
    const waiting = ASSISTANT_TOOLS.filter((one) => one.relayWait !== undefined).map((one) => one.name);
    expect(waiting.sort()).toEqual(["fetch_report", "send_orders"]);
  });

  it("answers what the host's fetch came to", async () => {
    const { host } = aHost(aTurn(), { fetchOutcome: { kind: "loaded", turnNumber: 84 } });

    expect(await call(host, "fetch_report")).toEqual({
      text: "Turn 84's report was fetched and is on screen in Atlantis HUD now. Read it with the usual tools.",
      isError: false
    });
  });

  it("asks even when no report is on screen yet, since fetching one is the point", async () => {
    const { host } = aHost(null, { fetchOutcome: { kind: "loaded", turnNumber: 1 } });

    expect((await call(host, "fetch_report")).isError).toBe(false);
  });

  it("hands the call's signal to the host, so the dialog knows when the assistant stops waiting", async () => {
    const { host, fetchSignals } = aHost(aTurn());
    const controller = new AbortController();

    await call(host, "fetch_report", {}, controller.signal);
    controller.abort();

    expect(fetchSignals).toHaveLength(1);
    expect(fetchSignals[0]?.aborted).toBe(true);
  });
});
