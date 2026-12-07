/**
 * Assistant tools: the game server, through the HUD's own Send and Fetch dialogs. The faction
 * password is typed into the dialog by the player and never comes near these tools.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import { assistantFetchAnswer, type AssistantFetchOutcome } from "../assistantFetch";
import { assistantSendAnswer, type AssistantSendOutcome } from "../assistantSend";
import type { AssistantHostBase, AssistantToolDefinition, AssistantToolFamily } from "./toolKit";

/** What this family needs of the host. */
export interface ServerHost extends AssistantHostBase {
  /**
   * Opens the HUD's own Send dialog for the player, with the assistant's line and reminders, and
   * resolves with how the request ended (ah-9vmbx.2). The faction password is typed into the dialog
   * and never comes near this interface. `signal` aborts when the assistant stops waiting.
   */
  sendOrders(signal: AbortSignal): Promise<AssistantSendOutcome>;
  /**
   * Opens the HUD's own Fetch dialog for the player, with the assistant's line on top, and resolves
   * with how the fetch ended (ah-9vmbx.3). The faction password is typed into the dialog and never
   * comes near this interface. `signal` aborts when the assistant stops waiting.
   */
  fetchReport(signal: AbortSignal): Promise<AssistantFetchOutcome>;
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "send_orders",
    description:
      "Ask the player to send the open game's orders to the game server, exactly as they stand in the HUD. The HUD's own Send dialog opens for the player, who types the faction password there - you never supply or see it - or refuses. It shows them how many of your changes they have not kept or reverted and how many problems the HUD's checks find; sending does not keep your changes. The call waits up to 5 minutes for the player. Answers whether the orders were accepted or saved, with every error, warning and report line the server returned, so you can fix the orders and ask again; or that the player declined, nobody answered, or why nothing could be asked. Each call is a new prompt.",
    inputSchema: { type: "object", properties: {} },
    relayWait: "player"
  },
  {
    name: "fetch_report",
    description:
      "Ask the player to fetch this turn's report from the game server into the open game. The HUD's own Fetch dialog opens for the player, who types the faction password there - you never supply or see it - or declines. Works with no report loaded yet. The call waits, with no time limit, until the player answers; if a dialog is already open in the HUD, the request waits until it closes. Answers which turn is on screen now - and whether a newer turn was only stored for history because the player kept the one they had - or why nothing was fetched. Read the new turn afterwards with the usual tools.",
    inputSchema: { type: "object", properties: {} },
    relayWait: "unlimited"
  }
];

export const serverTools: AssistantToolFamily<ServerHost> = {
  tools: TOOLS,
  async answer({ host, name, signal }) {
    return name === "send_orders" ? assistantSendAnswer(await host.sendOrders(signal)) : null;
  },
  withoutTurn: {
    // Before any turn is open: a game with no report yet is exactly where a fetch is wanted.
    fetch_report: async (host, signal) => assistantFetchAnswer(await host.fetchReport(signal))
  }
};
