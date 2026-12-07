import { describe, expect, it } from "vitest";
import { readRuleset } from "@atlantis/fixtures";
import { type GameDataIndex, parseGameData } from "../../gameData";
import { buildMagicTree, studyPlannerTree } from "../../magicTree";
import { NO_TEACHING_RULE } from "../../teachingPermission";
import type { StudyPlannerInputs } from "../assistantStudyPlans";
import { aHost } from "./testHost";
import { aTurn, call, json } from "./testTurn";

describe("get_study_plans", () => {
  const tree = studyPlannerTree(buildMagicTree(parseGameData(readRuleset()) as GameDataIndex));
  /** Ereb, your mage, planned to study force on turn 13 - the first turn after this report's 12. */
  const PLANNER: StudyPlannerInputs = {
    groups: [
      {
        factionId: "3",
        factionLabel: "Testers (3)",
        source: "own",
        heading: "Testers (3) — your faction, turn 12",
        stale: false,
        mages: [
          {
            key: "3/101",
            factionId: "3",
            factionLabel: "Testers (3)",
            unitId: "101",
            name: "Ereb",
            regionId: "1,1,1",
            structureId: null,
            sheetTurn: null,
            monthsUnreported: 0,
            skills: [{ tag: "FORC", level: 1, points: 30 }]
          }
        ]
      }
    ] as unknown as StudyPlannerInputs["groups"],
    plans: [
      {
        factionId: "3",
        unitId: "101",
        goals: [{ kind: "study", turn: 13, skill: "FORC" }],
        casts: [],
        comment: "",
        updatedAt: "2026-01-01T00:00:00.000Z"
      }
    ],
    tree,
    viewedTurn: 12,
    seats: new Map(),
    structureNames: new Map(),
    after: new Map(),
    rule: NO_TEACHING_RULE,
    assumeSheltered: false,
    label: () => "plain (1,1)"
  };

  it("answers with the planner's mages, turns and warnings", async () => {
    const { host } = aHost(aTurn(), { studyPlanner: PLANNER });

    const answer = await call(host, "get_study_plans");

    expect(answer.isError).toBe(false);
    const read = json(answer.text);
    expect(read.turns[0]).toBe(13);
    expect(read.mages).toHaveLength(1);
    expect(read.mages[0]).toMatchObject({ unitId: "101", name: "Ereb", region: "plain (1,1)" });
    expect(read.mages[0].turns[0]).toMatchObject({ turn: 13, study: "FORC" });
    expect(read.summary).toBe("Nothing to warn about in this plan.");
  });

  it("answers one mage when a unit is named", async () => {
    const { host } = aHost(aTurn(), { studyPlanner: PLANNER });

    const read = json((await call(host, "get_study_plans", { unitId: "101" })).text);

    expect(read.mages.map((mage: { unitId: string }) => mage.unitId)).toEqual(["101"]);
  });

  it("refuses a unit the planner does not show", async () => {
    const { host } = aHost(aTurn(), { studyPlanner: PLANNER });

    const answer = await call(host, "get_study_plans", { unitId: "100" });

    expect(answer).toEqual({ text: "The study planner shows no mage 100: it lists only mages, yours and your allies'.", isError: true });
  });

  it("asks for a moment while the plans or the game data load", async () => {
    const { host } = aHost(aTurn());

    expect(await call(host, "get_study_plans")).toEqual({
      text: "The study plans have not loaded yet; try again in a moment.",
      isError: true
    });
  });

  it("says so when the plans could not be read", async () => {
    const { host } = aHost(aTurn(), { studyPlanner: "failed" });

    expect(await call(host, "get_study_plans")).toEqual({
      text: "This game's study plans could not be read.",
      isError: true
    });
  });

  it("refuses a report with no turn number, which leaves the planner no turns", async () => {
    const { host } = aHost(aTurn(), { studyPlanner: { ...PLANNER, viewedTurn: null } });

    expect(await call(host, "get_study_plans")).toEqual({
      text: "This turn's report has no turn number, so the study planner has no turns to plan.",
      isError: true
    });
  });
});
