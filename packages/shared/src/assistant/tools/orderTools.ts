/**
 * Assistant tools: the orders document: reading it, writing units' orders, what the player changed since, and the validator's problems.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import type { OrderValidationResult, ReportRegion } from "@atlantis/core-client";
import { editsSinceSeen } from "../assistantSeen";
import type { EarlierTurn } from "../earlierTurns";
import { editedOrders, ordersVersion, parseUnitWrites, type UnitWrite } from "../assistantWrites";
import { type AssistantAnswer, type AssistantHostBase, type AssistantToolDefinition, type AssistantToolFamily, type AssistantTurn, earlierTemplate, earlierTurnOf, findUnit, noteShown, ok, ownUnitOrders, passwordlessJson, problemLine, refuse, refuseMasked, requiredString, stringArg, TURN, turnKeyOf, UNIT_ID, unitIdsOf, unitOrders, versioned } from "./toolKit";

/** What this family needs of the host. */
export interface OrderHost extends AssistantHostBase {
  /** The banner a new block for a unit in this region goes under, or `null` when it cannot say. */
  bannerFor(regionId: string): string | null;
  /** The HUD's own validation of `document`, against everything else on screen. */
  validate(document: string): Promise<OrderValidationResult>;
  /**
   * Applies `update`, which rewrites `unitId`'s block, to the document as it stands when the write
   * lands - which may hold something typed since the tool read it - and saves the result.
   */
  writeOrders(update: (document: string) => string, unitId: string): void;
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "get_orders",
    description:
      "The orders document as it stands in the player's editor, with the version of every own unit's orders (hand it to write_orders); or with unitId just that unit's block (the lines below its 'unit' line) and its version. With turn, the orders the HUD kept for that earlier turn's report, as last saved - what the player wrote, which is usually what was sent - as JSON marked earlier: true; when it kept none, that turn's report orders template instead, marked fromTemplate: true - what was most likely sent, not what the player wrote - and orders null only when the report carried no template either.",
    inputSchema: { type: "object", properties: { unitId: UNIT_ID, turn: TURN } }
  },
  {
    name: "write_orders",
    description:
      "Write the orders of one or more own units. Each unit names the version its orders were read with (from get_orders, get_unit, list_units or list_order_edits) and gives either orders - its complete block, everything below its 'unit' line, FORM ... END blocks for new units included - or single lines: remove (each the first line equal to it) and add (appended at the end of the block). When the player has changed a unit since that version, nothing at all is written and the refusal shows the orders as they now stand with their version: rethink against them before writing again. The player sees the change in their editor at once and it is saved. Answers each unit's new version and the problems the HUD's validator finds in its orders afterwards - fix them before moving on.",
    inputSchema: {
      type: "object",
      properties: {
        turnKey: {
          type: "string",
          description: "The turnKey from get_turn_overview. A write for any other turn is refused."
        },
        units: {
          type: "array",
          description: "The units to write; all of them are written, or none.",
          items: {
            type: "object",
            properties: {
              unitId: UNIT_ID,
              version: { type: "string", description: "The version the unit's orders were read with." },
              orders: {
                type: "string",
                description: "The unit's complete orders, one order per line, without its 'unit' line. Leave out to edit single lines."
              },
              add: { type: "array", items: { type: "string" }, description: "Order lines to append at the end of the block." },
              remove: { type: "array", items: { type: "string" }, description: "Order lines to take out, each as it reads now." }
            },
            required: ["unitId", "version"]
          }
        }
      },
      required: ["turnKey", "units"]
    }
  },
  {
    name: "list_order_edits",
    description:
      "The own units whose orders changed since you last read them (get_orders, get_unit, list_units) or wrote them (write_orders) - usually the player editing them - each with the orders as you last saw them (before), as they stand now and their version now. Call it before advising on or writing orders you read earlier. Units you have not read this turn are not listed. This answer counts as reading the units it lists.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "validate_orders",
    description:
      "Every problem the HUD's validator finds in the whole orders document - errors the game would reject, and warnings about orders that will not do what they look like - each with its unit and line.",
    inputSchema: { type: "object", properties: {} }
  }
];

/** `get_orders` for an earlier turn: the orders the HUD kept for it, or its report's template. */
function earlierOrders(host: OrderHost, earlier: EarlierTurn, args: Record<string, unknown>) {
  const { parsed, turnNumber } = earlier;
  const mark = { turn: turnNumber, earlier: true };
  const unitId = stringArg(args, "unitId");
  const found =
    unitId === undefined ? null : (findUnit(parsed, unitId) ?? refuse(`Turn ${turnNumber}'s report shows no unit ${unitId}.`));
  if (earlier.ordersDocument === null) {
    const kept = earlierTemplate(earlier);
    if (kept === null) {
      return ok({ ...mark, ...(unitId === undefined ? {} : { unitId }), orders: null, note: `The HUD kept no orders for turn ${turnNumber}.` });
    }
    if (unitId === undefined) {
      return ok({ ...mark, orders: kept.template, ...kept.marking });
    }
    const block = found ? host.orders.readUnitOrders(kept.template, unitId, unitIdsOf(found.region)) : null;
    return ok({ ...mark, unitId, orders: block ?? "", ...kept.marking });
  }
  if (unitId === undefined) {
    return ok({ ...mark, orders: earlier.ordersDocument });
  }
  return ok({ ...mark, unitId, orders: (found && host.orders.readUnitOrders(earlier.ordersDocument, unitId, unitIdsOf(found.region))) ?? "" });
}

/** One unit of a write, checked: the block text it will hold, and how to put it in a document. */
interface CheckedWrite {
  readonly unitId: string;
  readonly ids: ReadonlySet<string>;
  readonly apply: (document: string) => string;
}

/**
 * Writes every unit of a `write_orders` call, or none of them.
 *
 * Each unit is checked against the document as it stands now - which holds whatever the player has
 * typed - before anything is written: one stale version, unknown line or foreign unit refuses the
 * whole call, since a batch is usually one plan and half of it is worse than none. Then each unit
 * is written through the host on its own, so the Assistant changes panel records each (ah-bcdri).
 */
async function writeOrders(host: OrderHost, turn: AssistantTurn, args: Record<string, unknown>): Promise<AssistantAnswer> {
  if (requiredString(args, "turnKey") !== turnKeyOf(turn)) {
    refuse("The open turn has changed since this was worked out. Call get_turn_overview and read the turn again.");
  }
  let writes: UnitWrite[];
  try {
    writes = parseUnitWrites(args.units);
  } catch (error: unknown) {
    refuse(error instanceof Error ? error.message : String(error));
  }
  const document = turn.ordersDocument;
  // First every unit is found and its version compared, so the refusal names every unit the player
  // changed - not only the first problem met - and a stale unit is never edited against old lines.
  const changed: { unitId: string; name: string; orders: string; version: string }[] = [];
  const current: { write: UnitWrite; region: ReportRegion; ids: ReadonlySet<string>; orders: string }[] = [];
  for (const write of writes) {
    const { unitId } = write;
    const lines = write.orders !== undefined ? write.orders.split(/\r?\n/u) : [...(write.add ?? [])];
    if (lines.some((line) => host.orders.isDocumentStructure(line))) {
      refuse(`Unit ${unitId}: send only the unit's own orders: no 'unit' line, region banner, #atlantis or #end.`);
    }
    const found = findUnit(turn.parsed, unitId) ?? refuse(`This turn's report shows no unit ${unitId}.`);
    if (!found.unit.own) {
      refuse(`Unit ${unitId} is not the faction's own; only own units can be given orders.`);
    }
    const ids = unitIdsOf(found.region);
    const orders = host.orders.readUnitOrders(document, unitId, ids) ?? "";
    if (ordersVersion(orders) === write.version) {
      current.push({ write, region: found.region, ids, orders });
    } else {
      changed.push({ unitId, name: found.unit.name, ...versioned(orders) });
    }
  }
  if (changed.length > 0) {
    noteShown(host, turn, changed.map((unit) => [unit.unitId, unit.orders] as const));
    refuseMasked(
      "Nothing was written: the player changed these units' orders since you read them. Here they are as they now stand; rethink against them, and write again with these versions.\n" +
        passwordlessJson({ changed })
    );
  }
  const checked: CheckedWrite[] = current.map(({ write, region, ids, orders: now }) => {
    const { unitId } = write;
    let orders: string;
    if (write.orders !== undefined) {
      orders = write.orders;
    } else {
      const edited = editedOrders(now, write);
      if (typeof edited !== "string") {
        refuse(`Nothing was written: unit ${unitId}'s orders hold no line ${edited.missing.map((line) => JSON.stringify(line)).join(", ")} to remove.`);
      }
      orders = edited;
    }
    const banner = host.bannerFor(region.regionId);
    const apply = (text: string) => host.orders.applyUnitOrders(text, unitId, orders, banner, ids);
    const next = apply(document);
    if (next === document && host.orders.readUnitOrders(next, unitId, ids) === null) {
      refuse(`Unit ${unitId} has no block in the orders document and none could be made for it.`);
    }
    return { unitId, ids, apply };
  });
  let next = document;
  for (const write of checked) {
    host.writeOrders(write.apply, write.unitId);
    next = write.apply(next);
  }
  const results = checked.map((write) => [write.unitId, host.orders.readUnitOrders(next, write.unitId, write.ids) ?? ""] as const);
  noteShown(host, turn, results);
  const validation = await host.validate(next);
  return ok({
    written: checked.map((write, index) => ({
      unitId: write.unitId,
      version: ordersVersion(results[index]?.[1] ?? ""),
      problems: host.orders
        .diagnosticsForUnit(next, write.unitId, validation.diagnostics, write.ids)
        .map((diagnostic) => problemLine(diagnostic, "unit"))
    }))
  });
}

export const orderTools: AssistantToolFamily<OrderHost> = {
  tools: TOOLS,
  async answer({ host, turn, name, args }) {
    if (name === "get_orders") {
      const earlier = await earlierTurnOf(host, turn, args);
      if (earlier !== null) {
        return earlierOrders(host, earlier, args);
      }
    }
    const { parsed } = turn;
    switch (name) {
      case "get_orders": {
        const unitId = stringArg(args, "unitId");
        if (unitId === undefined) {
          const own = ownUnitOrders(host, turn);
          noteShown(host, turn, own);
          const versions = Object.fromEntries([...own].map(([id, orders]) => [id, ordersVersion(orders)]));
          return ok({ document: turn.ordersDocument, versions });
        }
        const found = findUnit(parsed, unitId) ?? refuse(`This turn's report shows no unit ${unitId}.`);
        const orders = unitOrders(host, turn, unitId, found.region) ?? "";
        if (found.unit.own) {
          noteShown(host, turn, [[unitId, orders]]);
          return ok(versioned(orders));
        }
        return ok({ orders });
      }

      case "write_orders":
        return writeOrders(host, turn, args);

      case "list_order_edits": {
        const edits = editsSinceSeen(host.seen, turnKeyOf(turn), ownUnitOrders(host, turn));
        noteShown(host, turn, edits.map((edit) => [edit.unitId, edit.now] as const));
        return ok({
          edits: edits.map((edit) => {
            const found = findUnit(parsed, edit.unitId);
            return {
              unitId: edit.unitId,
              name: found?.unit.name ?? "",
              regionId: found?.region.regionId ?? "",
              before: edit.before,
              now: edit.now,
              version: ordersVersion(edit.now)
            };
          })
        });
      }

      case "validate_orders": {
        const validation = await host.validate(turn.ordersDocument);
        const errors = validation.diagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
        return ok({
          errors,
          warnings: validation.diagnostics.length - errors,
          problems: validation.diagnostics.map((diagnostic) => problemLine(diagnostic, "document"))
        });
      }

      default:
        return null;
    }
  }
};
