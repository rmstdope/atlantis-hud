/**
 * Assistant tools: the player's magic study plans, as the study planner's Schedule draws them.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import { type StudyPlannerInputs, studyPlansAnswer } from "../assistantStudyPlans";
import { type AssistantHostBase, type AssistantToolDefinition, type AssistantToolFamily, ok, refuse, stringArg, UNIT_ID } from "./toolKit";

/** What this family needs of the host. */
export interface StudyHost extends AssistantHostBase {
  /**
   * What the study planner is drawn from as it stands now - `loading` until the game data and the
   * game's stored plans are in, `failed` when the plans could not be read.
   */
  studyPlanner(): StudyPlannerInputs | "loading" | "failed";
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "get_study_plans",
    description:
      "The player's magic study plans from the HUD's study planner, as its Schedule draws them for the next six turns: each mage with something planned (own and allies'), his magic skills now and at the end, and each planned turn - the skill studied with the level, points and what the month is worth (2 taught, 0.5 studying above level 2 without a building seat), who teaches him, why a month buys nothing (blocked), whom he teaches and who is actually taught, and a planned cast. Then the planner's warnings, word for word: teaching that cannot happen, too many students, mages studying outside a building or without a free mage seat, and shelters it cannot judge. forecastAllSheltered says the player told the planner to assume every mage sheltered. Mages with nothing planned are only named. Pass unitId for one mage (one per faction, should two factions use that number): his own warnings, and the teaching warnings about him on his teachers' rows.",
    inputSchema: { type: "object", properties: { unitId: UNIT_ID } }
  }
];



export const studyTools: AssistantToolFamily<StudyHost> = {
  tools: TOOLS,
  async answer({ host, name, args }) {
    switch (name) {
      case "get_study_plans": {
        const planner = host.studyPlanner();
        if (planner === "loading") {
          refuse("The study plans have not loaded yet; try again in a moment.");
        }
        if (planner === "failed") {
          refuse("This game's study plans could not be read.");
        }
        if (planner.viewedTurn === null) {
          refuse("This turn's report has no turn number, so the study planner has no turns to plan.");
        }
        const unitId = stringArg(args, "unitId");
        return ok(
          studyPlansAnswer(planner, unitId) ??
            refuse(`The study planner shows no mage ${unitId}: it lists only mages, yours and your allies'.`)
        );
      }

      default:
        return null;
    }
  }
};
