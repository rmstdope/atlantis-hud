/** The map tools' slice of a fake host: the route planner, recording each question in `planned`, and the trade routes (ah-i9yiz). */

import type { RoutePlanResponse, TradeRoute } from "@atlantis/core-client";

export interface MapFakeOptions {
  /** What the route planner answers. */
  readonly route?: RoutePlanResponse;
  /** The routes the Trade panel lists; none when left out. */
  readonly trade?: TradeRoute[];
}

export function mapFake(options: MapFakeOptions) {
  const planned: { unitId: string; destination: string; carryingJson: string }[] = [];
  const host = {
    planRoute: async (unitId: string, destination: string, carryingJson: string): Promise<RoutePlanResponse> => {
      planned.push({ unitId, destination, carryingJson });
      return options.route ?? { plan: null, problem: { kind: "noKnownRoute" }, risk: null, fullyModelled: true };
    },
    tradeRoutes: async (): Promise<TradeRoute[]> => options.trade ?? []
  };
  return { host, records: { planned } };
}
