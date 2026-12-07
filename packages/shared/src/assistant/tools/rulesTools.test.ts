import { describe, expect, it } from "vitest";
import { ASSISTANT_TOOLS } from "../assistantTools";
import type { RulesReference } from "../rulesReference";
import { servedReference, TRIDENT_REFERENCE } from "./rulesTools.fake";
import { aHost } from "./testHost";
import { aTurn, call, json } from "./testTurn";

describe("get_game_data", () => {
  it("looks an item or skill up in the game data by tag or by name", async () => {
    const { host } = aHost(aTurn());

    const byTag = json((await call(host, "get_game_data", { query: "FARM" })).text);
    const byName = json((await call(host, "get_game_data", { query: "human" })).text);

    expect(byTag).toEqual([{ kind: "skills", tag: "FARM", data: { name: "farming", cost: 10 } }]);
    expect(byName).toEqual([{ kind: "items", tag: "HUMN", data: { name: "human", kind: "man" } }]);
  });
});

describe("reading the open world's rules and data", () => {
  const trident = () => aHost({ ...aTurn(), rulesetId: "newage-trident" }).host;
  const SAYS_WHERE = { world: "New Age: Trident", snapshot: "2026-09-29", edition: "NewAge 1.1 Rules — Trident", lastChange: "September 28, 2026" };

  it("lists the open world's rules sections, naming the world and the snapshot", async () => {
    const answer = await call(trident(), "list_rules_sections");

    expect(answer.isError).toBe(false);
    expect(json(answer.text)).toEqual({
      ...SAYS_WHERE,
      sections: [
        { anchor: "give", title: "GIVE" },
        { anchor: "giveall", title: "GIVE ALL" }
      ]
    });
  });

  it("reads one section by its anchor", async () => {
    const answer = json((await call(trident(), "read_rules_section", { anchor: "give" })).text);

    expect(answer).toEqual({ ...SAYS_WHERE, source: "https://example.test/trident/rules", anchor: "give", title: "GIVE", text: TRIDENT_REFERENCE.sections[0]?.text });
  });

  it("refuses an anchor the world's rules do not have, offering the closest", async () => {
    const answer = await call(trident(), "read_rules_section", { anchor: "giv" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toBe('The New Age: Trident rules have no section called "giv". Closest: give, giveall.');
  });

  it("refuses an anchor with nothing close, pointing at the list", async () => {
    const answer = await call(trident(), "read_rules_section", { anchor: "zzzzzz" });

    expect(answer.text).toBe('The New Age: Trident rules have no section called "zzzzzz". list_rules_sections names them all.');
  });

  it("names the world when the snapshot served is not one", async () => {
    const { host } = aHost({ ...aTurn(), rulesetId: "newage-trident" });
    const broken = { ...host, rulesReference: async () => "<html>" };

    const answer = await call(broken, "list_rules_sections");

    expect(answer.isError).toBe(true);
    expect(answer.text).toBe("The rules snapshot for New Age: Trident could not be read: the file served is not a rules snapshot.");
  });

  it("quotes fifty sections at most, saying how many more match", async () => {
    const many: RulesReference = {
      ...TRIDENT_REFERENCE,
      sections: Array.from({ length: 53 }, (_, index) => ({ anchor: `s${index}`, title: `S${index}`, text: "silver" }))
    };
    const { host } = aHost({ ...aTurn(), rulesetId: "newage-trident" });
    const busy = { ...host, rulesReference: async () => JSON.stringify(many) };

    const answer = json((await call(busy, "search_rules", { query: "silver" })).text);

    expect(answer.matches).toHaveLength(50);
    expect(answer.moreSections).toBe(3);
  });

  it("searches the rules, quoting the lines that match", async () => {
    const answer = json((await call(trident(), "search_rules", { query: "silver" })).text);

    expect(answer).toEqual({ ...SAYS_WHERE, matches: [{ anchor: "give", title: "GIVE", lines: ["A unit may give silver."] }] });
  });

  it("says so when no section mentions the query", async () => {
    const answer = json((await call(trident(), "search_rules", { query: "gold" })).text);

    expect(answer.matches).toEqual([]);
  });

  it("reads the data page's whole entry for a tag", async () => {
    const answer = json((await call(trident(), "read_data_entry", { query: "SWOR" })).text);

    expect(answer).toEqual({
      ...SAYS_WHERE,
      source: "https://example.test/trident/database",
      entries: [
        {
          section: "items",
          name: "sword",
          tag: "SWOR",
          text: "sword [SWOR], weight 1.",
          producedBy: [{ skill: "weaponsmith", tag: "WEAP", level: 2, from: "2 iron [IRON]", rate: "1 per 2 man-months", yield: null }]
        }
      ]
    });
  });

  it("tells the model a producer says how many one production makes", () => {
    const readDataEntry = ASSISTANT_TOOLS.find((tool) => tool.name === "read_data_entry");

    expect(readDataEntry?.description).toContain("(yield");
  });

  it("says nothing of producers for an item no skill on the page produces", async () => {
    const answer = json((await call(trident(), "read_data_entry", { query: "MSWO" })).text);

    expect(answer.entries).toEqual([{ section: "items", name: "mithril sword", tag: "MSWO", text: "mithril sword [MSWO], weight 1." }]);
  });

  it("lists the names when a query fits several entries", async () => {
    const answer = json((await call(trident(), "read_data_entry", { query: "wor" })).text);

    expect(answer.names).toEqual([
      { section: "items", name: "sword", tag: "SWOR" },
      { section: "items", name: "mithril sword", tag: "MSWO" }
    ]);
  });

  it("refuses a data query nothing on the page fits", async () => {
    const answer = await call(trident(), "read_data_entry", { query: "laser" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toBe('Nothing on the New Age: Trident data page is called "laser".');
  });

  it("refuses while the game records no ruleset", async () => {
    const answer = await call(aHost(aTurn()).host, "list_rules_sections");

    expect(answer.isError).toBe(true);
    expect(answer.text).toBe("This game records no ruleset, so the HUD cannot say which world's rules apply.");
  });

  it("refuses with the shell's own sentence when it cannot serve the snapshot", async () => {
    const answer = await call(aHost({ ...aTurn(), rulesetId: "atlantis-classic" }).host, "read_rules_section", { anchor: "give" });

    expect(answer.isError).toBe(true);
    expect(answer.text).toBe("This build carries no rules snapshot for atlantis-classic.");
  });

  it("asks the shell for the open turn's own world", async () => {
    const asked: string[] = [];
    const { host } = aHost({ ...aTurn(), rulesetId: "newage-trident" });
    const recording = { ...host, rulesReference: (id: string) => (asked.push(id), servedReference(id)) };

    await call(recording, "search_rules", { query: "give" });

    expect(asked).toEqual(["newage-trident"]);
  });
});
