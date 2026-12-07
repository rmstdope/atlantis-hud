/**
 * What every assistant tool family shares: the turn the tools read, the shape a family registers,
 * and the helpers that read arguments, find units and regions, and refuse.
 *
 * A family (`reportTools`, `orderTools`, ...) is one module holding its tool definitions, its
 * answers and the slice of the host it needs; `assistantTools.ts` builds the tool list, the host
 * and the dispatch from the registered families (ah-i9yiz).
 */

import type { Coordinate, KnownMap, KnownMapHex, OrderDiagnostic, ParsedReport, ReportRegion, ReportUnit } from "@atlantis/core-client";
import { regionIdOf } from "../../hexMapModel";
import { withoutFactionPassword } from "../../ordersDocument";
import type { OrderProcessing } from "../../orderProcessing";
import { noteSeen, type AssistantSeen } from "../assistantSeen";
import type { EarlierTurn, EarlierTurnSource } from "../earlierTurns";
import { ordersVersion } from "../assistantWrites";

/** The turn on screen, as the tools read it. */
export interface AssistantTurn {
  readonly gameId: string;
  readonly gameName: string;
  readonly rulesetId: string | null;
  /** The game data as served, or `null` while it is still loading. */
  readonly rulesetText: string | null;
  readonly parsed: ParsedReport;
  readonly rawReport: string;
  readonly ordersDocument: string;
  /**
   * Everything the HUD knows about the map, as the screen draws it: this report's regions and those
   * remembered from earlier ones. `null` while it is not resolved, or could not be.
   */
  readonly knownMap: KnownMap | null;
}

/** One tool as MCP lists it. */
export interface AssistantToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: { readonly type: "object"; readonly properties: Record<string, unknown>; readonly required?: readonly string[] };
  /**
   * How long the desktop relay lets a call wait for the HUD's answer, for a tool that waits on the
   * player: `player` gives the player's own prompt time (with a backstop past its clock),
   * `unlimited` never gives up. Left out, a call waits the relay's own short timeout. The relay
   * reads it and never lists it to a client (crates/assistant-mcp).
   */
  readonly relayWait?: "player" | "unlimited";
}

/** An answer as the relay hands it back: text for the model, and whether it is a refusal. */
export interface AssistantAnswer {
  readonly text: string;
  readonly isError: boolean;
}

export const UNIT_ID = { type: "string", description: "The unit's number, e.g. \"1234\"." };

export const TURN = {
  type: "number",
  description:
    "Read an earlier stored turn instead of the open one, as list_turns names it. Left out, or the open turn's number, reads the open turn."
};

export class Refusal extends Error {}

/** A refusal, with the `#atlantis` line's password hidden in whatever it quotes (`ah-9vmbx.1`). */
export function refuse(message: string): never {
  throw new Refusal(withoutFactionPassword(message));
}

/**
 * A refusal whose text is already safe: one embedding JSON built by `passwordlessJson`, which must
 * not be masked again as finished text, where a line runs on through an escaped `\n`.
 */
export function refuseMasked(message: string): never {
  throw new Refusal(message);
}

export function ok(value: unknown): AssistantAnswer {
  return { text: typeof value === "string" ? withoutFactionPassword(value) : passwordlessJson(value), isError: false };
}

/**
 * JSON for an answer, with the `#atlantis` line's password hidden in every string it carries
 * (`ah-9vmbx.1`). Masked value by value, before escaping, so a line ends at a real line break and
 * never runs on through an escaped `\n` into the rest of the JSON.
 */
export function passwordlessJson(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) => (typeof field === "string" ? withoutFactionPassword(field) : field));
}

export function stringArg(args: Record<string, unknown>, name: string): string | undefined {
  const value = args[name];
  if (value === undefined || value === null) {
    return undefined;
  }
  return typeof value === "string" ? value : String(value);
}

export function requiredString(args: Record<string, unknown>, name: string): string {
  return stringArg(args, name) ?? refuse(`"${name}" is required.`);
}

export function numberArg(args: Record<string, unknown>, name: string): number | undefined {
  const value = args[name];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function regionLabel(region: { terrain: string; coordinate: Coordinate; province: string }): string {
  const { x, y, z } = region.coordinate;
  return `${region.terrain} (${x},${y},${z}) in ${region.province}`;
}

export function hexIdOf(hex: KnownMapHex): string {
  return hex.region?.regionId ?? regionIdOf(hex.coordinate);
}

export function skillsLine(unit: ReportUnit): string {
  return unit.skills.map((skill) => `${skill.tag} ${skill.level} (${skill.points})`).join(", ");
}

export function itemsLine(unit: ReportUnit): string {
  return unit.items.map((item) => `${item.amount} ${item.tag}`).join(", ");
}

/**
 * One problem as a line of text. `scope` is whose lines the number counts: the whole document's,
 * or - for a problem `diagnosticsForUnit` picked out - the unit's own block's, from 1.
 */
export function problemLine(diagnostic: OrderDiagnostic, scope: "document" | "unit"): string {
  const unit = scope === "document" && diagnostic.unitId ? `unit ${diagnostic.unitId} ` : "";
  const where = scope === "unit" ? "its line" : "line";
  const line = diagnostic.lineStart === null ? "" : `${where} ${diagnostic.lineStart} `;
  return `${unit}${line}${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`;
}

export function findUnit(parsed: ParsedReport, unitId: string): { unit: ReportUnit; region: ReportRegion } | null {
  for (const region of parsed.regions) {
    const unit = region.units.find((candidate) => candidate.unitId === unitId);
    if (unit) {
      return { unit, region };
    }
  }
  return null;
}

export function unitIdsOf(region: ReportRegion): ReadonlySet<string> {
  return new Set(region.units.map((unit) => unit.unitId));
}

export function unitOrders(host: AssistantHostBase, turn: AssistantTurn, unitId: string, region: ReportRegion): string | null {
  return host.orders.readUnitOrders(turn.ordersDocument, unitId, unitIdsOf(region));
}

/**
 * The region `args` names by `regionId` or by `x`, `y` and `z`, or a refusal saying why there is
 * none. `get_region` and `get_forecast` read regions the same way.
 */
export function findRegion(
  parsed: ParsedReport,
  args: Record<string, unknown>,
  missing = "This turn's report shows no such region. list_regions names every one it does."
): ReportRegion {
  const regionId = stringArg(args, "regionId");
  const x = numberArg(args, "x");
  const y = numberArg(args, "y");
  const z = numberArg(args, "z");
  if (regionId === undefined && z === undefined) {
    const levels = parsed.regions.filter((candidate) => candidate.coordinate.x === x && candidate.coordinate.y === y);
    if (levels.length > 1) {
      refuse(`(${x},${y}) is on several levels; say which with z: ${levels.map((level) => level.coordinate.z).join(", ")}.`);
    }
  }
  const region = parsed.regions.find((candidate) =>
    regionId !== undefined
      ? candidate.regionId === regionId
      : candidate.coordinate.x === x &&
        candidate.coordinate.y === y &&
        (z === undefined || candidate.coordinate.z === z)
  );
  return region ?? refuse(missing);
}

/** Whether a value says anything: an empty list, `false` and `null` are left out of an answer. */
export function says(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : value !== false && value !== null && value !== undefined;
}

/** Only the entries of `fields` that say something, so the model is not handed a page of empties. */
export function present(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => says(value)));
}

/** Names the turn on screen, so a write can say which turn it was worked out for. */
export function turnKeyOf(turn: AssistantTurn): string {
  return `${turn.gameId}/${turn.parsed.header.factionId}/${turn.parsed.header.turnNumber}`;
}

/** Remembers that the assistant has been shown, or has written, these units' orders. */
export function noteShown(host: AssistantHostBase, turn: AssistantTurn, orders: Iterable<readonly [string, string]>): void {
  noteSeen(host.seen, turnKeyOf(turn), orders);
}

/** Every own unit's orders as they stand, in report order. */
export function ownUnitOrders(host: AssistantHostBase, turn: AssistantTurn): Map<string, string> {
  return new Map(
    turn.parsed.regions.flatMap((region) =>
      region.units
        .filter((unit) => unit.own)
        .map((unit) => [unit.unitId, unitOrders(host, turn, unit.unitId, region) ?? ""] as const)
    )
  );
}

/** A unit's orders with the version a write hands back. */
export function versioned(orders: string): { orders: string; version: string } {
  return { orders, version: ordersVersion(orders) };
}

/** The stored turn `args.turn` names, or `null` when it names none or the open one. */
export async function earlierTurnOf(host: AssistantHostBase, turn: AssistantTurn, args: Record<string, unknown>): Promise<EarlierTurn | null> {
  if (args.turn === undefined) {
    return null;
  }
  const named = numberArg(args, "turn");
  const open = turn.parsed.header.turnNumber;
  if (named === undefined || !Number.isInteger(named)) {
    refuse('"turn" must be a turn number, as list_turns names it.');
  }
  if (named === open) {
    return null;
  }
  if (open !== null && named > open) {
    refuse(`Turn ${named} is after the open turn ${open}; only stored earlier turns can be read.`);
  }
  const source = host.earlierTurns ?? refuse("The HUD cannot read this game's stored turns yet; try again in a moment.");
  return (await source.load(named)) ?? refuse(`The HUD has no stored report for turn ${named}. list_turns names every one it has.`);
}

/** What every family's slice of the host starts from: the turn, the orders, and what was seen. */
export interface AssistantHostBase {
  /** The turn on screen, or `null` while no game or no report is open. Read afresh on each call. */
  turn(): AssistantTurn | null;
  readonly orders: OrderProcessing;
  /** What the assistant last read or wrote of each unit's orders, kept between calls. */
  readonly seen: AssistantSeen;
  /** The open game's stored turns, or `null` while the HUD cannot read them. */
  readonly earlierTurns: EarlierTurnSource | null;
}

/** One call, as a family answers it. */
export interface AssistantCall<H> {
  readonly host: H;
  readonly turn: AssistantTurn;
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** Aborts when the assistant stops waiting. */
  readonly signal: AbortSignal;
}

/**
 * One family of tools: what MCP lists for it, and how its calls are answered. `answer` is only
 * handed a call to one of `tools`, with a turn open; it answers `null` for a name it does not know.
 */
export interface AssistantToolFamily<H extends AssistantHostBase> {
  readonly tools: readonly AssistantToolDefinition[];
  answer(call: AssistantCall<H>): Promise<AssistantAnswer | null>;
  /** Tools answered while no turn is open, by name - a fetch is wanted exactly where there is none. */
  readonly withoutTurn?: Readonly<Record<string, (host: H, signal: AbortSignal) => Promise<AssistantAnswer>>>;
}

/**
 * An earlier turn the HUD kept no orders for: its report's own orders template, the likeliest
 * account of what was sent, with the marking that says so. `null` when orders were kept, or when the
 * report carried no template either.
 */
export function earlierTemplate(earlier: EarlierTurn): { template: string; marking: { fromTemplate: true; note: string } } | null {
  const template = earlier.parsed.ordersTemplate?.text ?? "";
  if (earlier.ordersDocument !== null || template.trim() === "") {
    return null;
  }
  return {
    template,
    marking: {
      fromTemplate: true,
      note: `The HUD kept no orders for turn ${earlier.turnNumber}; these are the orders template from that turn's report, not orders the player saved.`
    }
  };
}
