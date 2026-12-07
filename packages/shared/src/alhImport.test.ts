import { aParsedReport, aReportHeaderInfo, aReportRegion } from "@atlantis/core-client";
import { describe, expect, it } from "vitest";
import { ALH_SOURCE_ID, isAlhMap } from "./alhImport";

/** A parse with the header fields given and one hex unless told otherwise. */
function parsed(
  header: {
    factionId?: string | null;
    factionName?: string | null;
    turnNumber?: number | null;
    month?: string | null;
  },
  regions = [aReportRegion()]
) {
  return aParsedReport({ header: aReportHeaderInfo({ ...header }), regions });
}

describe("isAlhMap", () => {
  it("is a file of hexes that names neither a faction nor a turn (gh-2064)", () => {
    expect(isAlhMap(parsed({ factionId: null, turnNumber: null }))).toBe(true);
  });

  it("is not a report, which names its faction", () => {
    expect(isAlhMap(parsed({ factionId: "95", turnNumber: null }))).toBe(false);
  });

  it("is not a file that names a turn, which is a report missing its faction", () => {
    expect(isAlhMap(parsed({ factionId: null, turnNumber: 71 }))).toBe(false);
  });

  // The core's `summarize` reports a faction only with its id and name, and a turn only with its
  // number and month; the shell must draw the same line, or the two would route one file apart.
  it("asks for both halves of the faction and of the turn, as the core does", () => {
    expect(isAlhMap(parsed({ factionId: "95", factionName: null, turnNumber: null }))).toBe(true);
    expect(isAlhMap(parsed({ factionId: null, turnNumber: 71, month: null }))).toBe(true);
  });

  it("is not a file with no hexes, which is not a map of anything", () => {
    expect(isAlhMap(parsed({ factionId: null, turnNumber: null }, []))).toBe(false);
  });
});

describe("ALH_SOURCE_ID", () => {
  it("equals the core's reserved id, crates/core/src/report/alh.rs", () => {
    expect(ALH_SOURCE_ID).toBe("alh");
  });
});
