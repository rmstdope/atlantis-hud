/**
 * The part of a fake host every family's tests stand on: the turn (which a test can type into by
 * hand), the orders, what the assistant has seen, the stored turns, and the validator three families
 * ask. `testHost.ts` composes it with each family's own fake (ah-i9yiz).
 */

import type { OrderDiagnostic, OrderValidationResult, ProductionOverview, UnitSilver } from "@atlantis/core-client";
import { NO_PRODUCTION } from "../../orderEditor";
import { orderProcessingFor } from "../../orderProcessing";
import { newAssistantSeen } from "../assistantSeen";
import { anEarlierTurnSource } from "./testTurn";
import type { AssistantHostBase, AssistantTurn } from "./toolKit";

/** What the fake validator answers. */
export interface BaseFakeOptions {
  readonly diagnostics?: OrderDiagnostic[];
  readonly silver?: UnitSilver[];
  readonly production?: ProductionOverview;
}

/** The turn the fake host shows; family fakes that write orders change it here. */
export interface FakeTurnState {
  current: AssistantTurn | null;
}

export function baseFake(turn: AssistantTurn | null, options: BaseFakeOptions) {
  const state: FakeTurnState = { current: turn };
  const host: AssistantHostBase & {
    validate(document: string): Promise<OrderValidationResult>;
    /** The player typing `document` into the editor, as the next call will find it. */
    typeByHand(document: string): void;
  } = {
    turn: () => state.current,
    seen: newAssistantSeen(),
    orders: orderProcessingFor(null),
    earlierTurns: anEarlierTurnSource(),
    typeByHand: (document) => {
      if (state.current !== null) {
        state.current = { ...state.current, ordersDocument: document };
      }
    },
    validate: async () =>
      ({
        diagnostics: options.diagnostics ?? [],
        silver: options.silver ?? [],
        production: options.production ?? NO_PRODUCTION
      }) as unknown as OrderValidationResult
  };
  return { state, host };
}
