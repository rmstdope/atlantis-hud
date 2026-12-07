/**
 * The tools an assistant such as Claude Code is given over the turn on screen.
 *
 * The desktop shell serves these over MCP (`crates/assistant-mcp`) and hands every call here: this
 * module is where the answers are made, from the same report, orders document and validator the
 * player sees. Plain functions of an {@link AssistantHost}, so every tool is testable without a
 * window, a server or a running core.
 *
 * Answers are compact JSON, or plain numbered lines for report text. They are read by a model, not
 * a person, so they say exactly what the HUD knows and nothing it would have to guess.
 *
 * The tools come in families, one module each under `tools/`: its definitions, its answers and the
 * slice of the host it needs (ah-i9yiz). The list, the host and the dispatch below are built from
 * the registered families, so a new family is a new module and one line in the registry.
 */

import { withoutFactionPassword } from "../ordersDocument";
import { armyTools } from "./tools/armyTools";
import { forecastTools } from "./tools/forecastTools";
import { mapTools } from "./tools/mapTools";
import { orderTools } from "./tools/orderTools";
import { reportTools } from "./tools/reportTools";
import { rulesTools } from "./tools/rulesTools";
import { serverTools } from "./tools/serverTools";
import { studyTools } from "./tools/studyTools";
import { Refusal, type AssistantAnswer, type AssistantToolDefinition, type AssistantToolFamily } from "./tools/toolKit";

export type { AssistantAnswer, AssistantToolDefinition, AssistantToolFamily, AssistantTurn } from "./tools/toolKit";
export { readyArmies } from "./tools/armyTools";

/**
 * Every family of tools, in the order MCP lists them: the report's first, since its overview is
 * where an assistant starts, then the rest by name. One line per family.
 */
export const ASSISTANT_TOOL_FAMILIES = [
  reportTools,
  armyTools,
  forecastTools,
  mapTools,
  orderTools,
  rulesTools,
  serverTools,
  studyTools
] as const;

type HostOf<F> = F extends AssistantToolFamily<infer H> ? H : never;
type Intersection<U> = (U extends unknown ? (part: U) => void : never) extends (whole: infer I) => void ? I : never;

/** What the shell lends the tools: every registered family's slice of the host, together. */
export type AssistantHost = Intersection<HostOf<(typeof ASSISTANT_TOOL_FAMILIES)[number]>>;

type AnyFamily = AssistantToolFamily<AssistantHost>;

const FAMILIES: readonly AnyFamily[] = ASSISTANT_TOOL_FAMILIES;

export const ASSISTANT_TOOLS: readonly AssistantToolDefinition[] = FAMILIES.flatMap((family) => family.tools);

const FAMILY_OF = new Map<string, AnyFamily>(
  FAMILIES.flatMap((family) => family.tools.map((tool) => [tool.name, family] as const))
);

/** Answers one call. Never throws: a refusal is an answer the model reads and acts on. */
export async function answerToolCall(
  host: AssistantHost,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal = new AbortController().signal
): Promise<AssistantAnswer> {
  const family = FAMILY_OF.get(name);
  if (family === undefined) {
    return { text: `Atlantis HUD has no tool called "${name}".`, isError: true };
  }
  try {
    const withoutTurn = family.withoutTurn?.[name];
    if (withoutTurn !== undefined) {
      return await withoutTurn(host, signal);
    }
    const turn = host.turn();
    if (turn === null) {
      return { text: "No turn is open in Atlantis HUD. Ask the player to open a game and load a report.", isError: true };
    }
    const answered = await family.answer({ host, turn, name, args, signal });
    return answered ?? { text: `Atlantis HUD has no tool called "${name}".`, isError: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { text: error instanceof Refusal ? message : `The HUD failed to answer: ${withoutFactionPassword(message)}`, isError: true };
  }
}
