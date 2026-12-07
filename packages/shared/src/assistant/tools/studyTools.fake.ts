/** The study tools' slice of a fake host: what the study planner is drawn from (ah-i9yiz). */

import type { StudyPlannerInputs } from "../assistantStudyPlans";

export interface StudyFakeOptions {
  readonly studyPlanner?: StudyPlannerInputs | "loading" | "failed";
}

export function studyFake(options: StudyFakeOptions) {
  const host = { studyPlanner: () => options.studyPlanner ?? "loading" };
  return { host, records: {} };
}
