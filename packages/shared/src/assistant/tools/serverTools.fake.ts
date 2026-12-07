/** The server tools' slice of a fake host: what a send or a fetch comes to, and the signals each was handed (ah-i9yiz). */

import type { AssistantFetchOutcome } from "../assistantFetch";
import type { AssistantSendOutcome } from "../assistantSend";

export interface ServerFakeOptions {
  /** What a send the assistant asks for comes to. */
  readonly sendOutcome?: AssistantSendOutcome;
  /** What a fetch the assistant asks for comes to. */
  readonly fetchOutcome?: AssistantFetchOutcome;
}

export function serverFake(options: ServerFakeOptions) {
  const sendSignals: AbortSignal[] = [];
  const fetchSignals: AbortSignal[] = [];
  const host = {
    sendOrders: async (signal: AbortSignal): Promise<AssistantSendOutcome> => {
      sendSignals.push(signal);
      return options.sendOutcome ?? { kind: "declined" };
    },
    fetchReport: async (signal: AbortSignal): Promise<AssistantFetchOutcome> => {
      fetchSignals.push(signal);
      return options.fetchOutcome ?? { kind: "declined" };
    }
  };
  return { host, records: { sendSignals, fetchSignals } };
}
