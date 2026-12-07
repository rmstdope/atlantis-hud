/**
 * A fake host over one turn for the assistant tools' tests: the base fake and every family's own
 * fake, spread together. A new family adds its fake here, one line each (ah-i9yiz).
 */

import type { AssistantHost } from "../assistantTools";
import { armyFake, type ArmyFakeOptions } from "./armyTools.fake";
import { forecastFake, type ForecastFakeOptions } from "./forecastTools.fake";
import { mapFake, type MapFakeOptions } from "./mapTools.fake";
import { orderFake } from "./orderTools.fake";
import { rulesFake } from "./rulesTools.fake";
import { serverFake, type ServerFakeOptions } from "./serverTools.fake";
import { studyFake, type StudyFakeOptions } from "./studyTools.fake";
import type { AssistantTurn } from "./toolKit";
import { baseFake, type BaseFakeOptions } from "./toolKit.fake";

export type HostOptions = BaseFakeOptions &
  ArmyFakeOptions &
  ForecastFakeOptions &
  MapFakeOptions &
  ServerFakeOptions &
  StudyFakeOptions;

/** A host over one turn, recording what it was asked to write and answering as `options` say. */
export function aHost(turn: AssistantTurn | null, options: HostOptions = {}) {
  const base = baseFake(turn, options);
  const army = armyFake(options);
  const forecast = forecastFake(options);
  const map = mapFake(options);
  const order = orderFake(base.state);
  const rules = rulesFake();
  const server = serverFake(options);
  const study = studyFake(options);
  const host: AssistantHost & { typeByHand(document: string): void } = {
    ...base.host,
    ...army.host,
    ...forecast.host,
    ...map.host,
    ...order.host,
    ...rules.host,
    ...server.host,
    ...study.host
  };
  return {
    host,
    ...army.records,
    ...forecast.records,
    ...map.records,
    ...order.records,
    ...rules.records,
    ...server.records,
    ...study.records
  };
}
