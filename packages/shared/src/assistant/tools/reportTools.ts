/**
 * Assistant tools: the turn as the report shows it: the overview, units, regions, events, stored turns and the report's own text.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import type { Coordinate, KnownMapHex, OrderValidationResult } from "@atlantis/core-client";
import { withoutFactionPassword } from "../../ordersDocument";
import type { EarlierTurn } from "../earlierTurns";
import { ordersVersion } from "../assistantWrites";
import { type AssistantHostBase, type AssistantToolDefinition, type AssistantToolFamily, earlierTemplate, earlierTurnOf, findRegion, findUnit, hexIdOf, itemsLine, noteShown, numberArg, ok, problemLine, refuse, regionLabel, requiredString, skillsLine, stringArg, TURN, turnKeyOf, UNIT_ID, unitIdsOf, unitOrders, versioned } from "./toolKit";

/** What this family needs of the host. */
export interface ReportHost extends AssistantHostBase {
  /** The HUD's own validation of `document`, against everything else on screen. */
  validate(document: string): Promise<OrderValidationResult>;
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "get_turn_overview",
    description:
      "Start here. The open game, the faction, the turn number and month, the faction's status (points used per category), declared attitudes, unclaimed silver, and how many units, regions, events and problems there are.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "list_units",
    description:
      "The faction's own units this turn, one line each: id, name, region, men, items, skills (tag level (days)), the orders currently written for it and their version (hand it to write_orders). Pass regionId to see one region only, includeForeign to include other factions' units.",
    inputSchema: {
      type: "object",
      properties: {
        regionId: { type: "string", description: "Only units in this region, as list_regions names it, e.g. \"1:12,4\"." },
        includeForeign: { type: "boolean", description: "Include units of other factions." }
      }
    }
  },
  {
    name: "get_unit",
    description:
      "One unit in full as the report shows it (flags, items, skills, movement, capacity, structure, description), with the orders currently written for it, their version (hand it to write_orders) and every problem the HUD's validator finds in them. With turn, as that earlier turn's report showed it, with the orders the HUD kept for that turn and no problems (marked earlier: true); when it kept none, the unit's block from that turn's report orders template instead, marked fromTemplate: true - what was most likely sent, not what the player wrote.",
    inputSchema: { type: "object", properties: { unitId: UNIT_ID, turn: TURN }, required: ["unitId"] }
  },
  {
    name: "list_regions",
    description:
      "Every region in this turn's report, one line each: id, terrain, coordinates, province, settlement, population, tax base, wages, which own units stand there and how many foreign ones.",
    inputSchema: {
      type: "object",
      properties: { onlyWithOwnUnits: { type: "boolean", description: "Only regions where the faction has units." } }
    }
  },
  {
    name: "get_region",
    description:
      "One region in full: products, market (wanted and for sale), exits, structures, gate, and every unit in it. Name it by regionId or by x, y and z coordinates. With turn, as that earlier turn's report showed it (marked earlier: true; no map fallback). A region this report does not show is answered from the HUD's map of earlier reports, marked remembered: true (false only for a hex seen this turn by someone else, e.g. an ally), with how it is known (knowledge), the turn it was last seen (lastSeenTurn), what it held then, and the units last seen there - who may since have moved.",
    inputSchema: {
      type: "object",
      properties: {
        regionId: { type: "string", description: "As list_regions names it, e.g. \"1:12,4\"." },
        x: { type: "number" },
        y: { type: "number" },
        z: { type: "number", description: "The level. Needed when x and y exist on more than one." },
        turn: TURN
      }
    }
  },
  {
    name: "get_turn_events",
    description:
      "What happened last month: the faction's events and errors as the report lists them, the battles fought, and moves the report says were blocked. With turn, what that earlier turn's report listed (marked earlier: true) - e.g. what last turn's orders achieved is in the open turn's events, and the orders that caused them are get_orders with the turn before.",
    inputSchema: { type: "object", properties: { turn: TURN } }
  },
  {
    name: "list_turns",
    description:
      "The faction's turns the HUD has stored for this game, oldest first: turn number, season, when it was imported, and which one is open. Any of them can be named as turn to get_region, get_unit, get_turn_events and get_orders, to compare turns.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "search_report",
    description:
      "Search the report's own text, case-insensitively, for anything the other tools do not cover. Answers with matching lines, numbered for read_report.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"]
    }
  },
  {
    name: "read_report",
    description: "Read a stretch of the report's own text, with line numbers. At most 1000 lines per call.",
    inputSchema: {
      type: "object",
      properties: {
        fromLine: { type: "number", description: "The first line, counted from 1." },
        lineCount: { type: "number", description: "How many lines; 200 when left out." }
      }
    }
  }
];

/** The tools of this family that can read an earlier turn instead of the open one. */
const EARLIER_READS = new Set(["get_region", "get_unit", "get_turn_events"]);

/** A read of an earlier turn: its report and the orders kept for it, never the open turn's. */
function answerEarlier(host: ReportHost, earlier: EarlierTurn, name: string, args: Record<string, unknown>) {
  const { parsed, turnNumber } = earlier;
  const mark = { turn: turnNumber, earlier: true };
  switch (name) {
    case "get_region":
      return ok({
        ...mark,
        ...findRegion(parsed, args, `Turn ${turnNumber}'s report shows no such region.`)
      });
    case "get_unit": {
      const unitId = requiredString(args, "unitId");
      const found = findUnit(parsed, unitId) ?? refuse(`Turn ${turnNumber}'s report shows no unit ${unitId}.`);
      const answered = { ...mark, unit: found.unit, region: regionLabel(found.region) };
      const kept = found.unit.own ? earlierTemplate(earlier) : null;
      if (kept !== null) {
        const block = host.orders.readUnitOrders(kept.template, found.unit.unitId, unitIdsOf(found.region));
        return ok({ ...answered, orders: block ?? "", ...kept.marking });
      }
      const orders =
        earlier.ordersDocument === null ? null : host.orders.readUnitOrders(earlier.ordersDocument, found.unit.unitId, unitIdsOf(found.region));
      return ok({ ...answered, orders: found.unit.own ? orders : null });
    }
    case "get_turn_events":
      return ok({
        ...mark,
        events: parsed.header.events,
        errors: parsed.header.errors,
        battles: parsed.battles,
        blockedMoves: parsed.blockedMoves
      });
    default:
      return null;
  }
}

const MAX_SEARCH_HITS = 200;
const MAX_READ_LINES = 1000;

/** A hex the report does not describe, as the map remembers it. */
function rememberedRegion(hex: KnownMapHex, currentTurn: number | null) {
  const known = {
    remembered: hex.knowledge !== "current",
    knowledge: hex.knowledge,
    lastSeenTurn: hex.lastSeenTurn,
    currentTurn,
    regionId: hexIdOf(hex),
    region: regionLabel(hex),
    terrain: hex.terrain,
    province: hex.province,
    settlement: hex.settlement
  };
  const { region } = hex;
  if (region === null) {
    return { ...known, note: "No report has described this hex; only an exit of a neighbouring region has named it." };
  }
  return {
    ...known,
    exits: region.exits,
    structures: region.structures,
    gate: region.gate,
    population: region.population,
    race: region.race,
    taxBase: region.taxBase,
    wages: region.wages,
    products: region.products,
    wanted: region.wanted,
    forSale: region.forSale,
    unitsLastSeen: [
      ...region.units.map((unit) => ({ unit, lastSeenTurn: hex.lastSeenTurn })),
      ...hex.rememberedUnits
    ].map(({ unit, lastSeenTurn }) => ({
      unitId: unit.unitId,
      name: unit.name,
      faction: unit.factionName ?? unit.factionId ?? "unknown",
      men: unit.men,
      lastSeenTurn
    }))
  };
}

function numberedLines(lines: readonly string[], from: number): string {
  return lines.map((line, index) => `${from + index}: ${line}`).join("\n");
}

export const reportTools: AssistantToolFamily<ReportHost> = {
  tools: TOOLS,
  async answer({ host, turn, name, args }) {
    if (EARLIER_READS.has(name)) {
      const earlier = await earlierTurnOf(host, turn, args);
      if (earlier !== null) {
        return answerEarlier(host, earlier, name, args);
      }
    }
    const { parsed } = turn;
    const ownUnits = parsed.regions.flatMap((region) => region.units.filter((unit) => unit.own));
    switch (name) {
      case "get_turn_overview": {
        const validation = await host.validate(turn.ordersDocument);
        const errors = validation.diagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
        return ok({
          turnKey: turnKeyOf(turn),
          game: turn.gameName,
          ruleset: turn.rulesetId,
          faction: { id: parsed.header.factionId, name: parsed.header.factionName, types: parsed.header.factionTypes },
          turn: parsed.header.turnNumber,
          month: parsed.header.month,
          year: parsed.header.year,
          unclaimedSilver: parsed.header.unclaimedSilver,
          factionStatus: parsed.header.factionStatus,
          attitudes: parsed.header.attitudes,
          ownUnits: ownUnits.length,
          regionsInReport: parsed.regions.length,
          regionsWithOwnUnits: parsed.regions.filter((region) => region.units.some((unit) => unit.own)).length,
          events: parsed.header.events.length,
          reportErrors: parsed.header.errors.length,
          battles: parsed.battles.length,
          orderProblems: { errors, warnings: validation.diagnostics.length - errors }
        });
      }

      case "list_units": {
        const regionId = stringArg(args, "regionId");
        const includeForeign = args.includeForeign === true;
        if (regionId !== undefined && !parsed.regions.some((region) => region.regionId === regionId)) {
          refuse(`This turn's report shows no region ${regionId}. list_regions names every one it does.`);
        }
        const rows = parsed.regions
          .filter((region) => regionId === undefined || region.regionId === regionId)
          .flatMap((region) =>
            region.units
              .filter((unit) => includeForeign || unit.own)
              .map((unit) => ({
                unitId: unit.unitId,
                name: unit.name,
                ...(unit.own ? {} : { faction: unit.factionName ?? unit.factionId ?? "unknown" }),
                regionId: region.regionId,
                region: regionLabel(region),
                men: unit.men,
                items: itemsLine(unit),
                skills: skillsLine(unit),
                ...(unit.own ? versioned(unitOrders(host, turn, unit.unitId, region) ?? "") : {})
              }))
          );
        noteShown(host, turn, rows.flatMap((row) => (row.orders === undefined ? [] : [[row.unitId, row.orders] as const])));
        return ok(rows);
      }

      case "get_unit": {
        const unitId = requiredString(args, "unitId");
        const found = findUnit(parsed, unitId) ?? refuse(`This turn's report shows no unit ${unitId}.`);
        const orders = found.unit.own ? unitOrders(host, turn, unitId, found.region) : null;
        const validation = found.unit.own ? await host.validate(turn.ordersDocument) : null;
        const problems = validation
          ? host.orders
              .diagnosticsForUnit(turn.ordersDocument, unitId, validation.diagnostics, unitIdsOf(found.region))
              .map((diagnostic) => problemLine(diagnostic, "unit"))
          : [];
        if (found.unit.own) {
          noteShown(host, turn, [[unitId, orders ?? ""]]);
        }
        return ok({
          unit: found.unit,
          region: regionLabel(found.region),
          orders,
          ...(found.unit.own ? { version: ordersVersion(orders ?? "") } : {}),
          problems
        });
      }

      case "list_regions": {
        const onlyOwn = args.onlyWithOwnUnits === true;
        return ok(
          parsed.regions
            .filter((region) => !onlyOwn || region.units.some((unit) => unit.own))
            .map((region) => ({
              regionId: region.regionId,
              region: regionLabel(region),
              settlement: region.settlement,
              population: region.population,
              race: region.race,
              taxBase: region.taxBase,
              wages: region.wages,
              ownUnits: region.units.filter((unit) => unit.own).map((unit) => unit.unitId),
              foreignUnits: region.units.filter((unit) => !unit.own).length
            }))
        );
      }

      case "get_region": {
        const regionId = stringArg(args, "regionId");
        const x = numberArg(args, "x");
        const y = numberArg(args, "y");
        const z = numberArg(args, "z");
        const hexes = turn.knownMap?.hexes ?? [];
        const at = (coordinate: Coordinate) =>
          coordinate.x === x && coordinate.y === y && (z === undefined || coordinate.z === z);
        if (regionId === undefined && z === undefined) {
          const levels = new Set([
            ...parsed.regions.filter((candidate) => at(candidate.coordinate)).map((candidate) => candidate.coordinate.z),
            ...hexes.filter((hex) => at(hex.coordinate)).map((hex) => hex.coordinate.z)
          ]);
          if (levels.size > 1) {
            refuse(`(${x},${y}) is on several levels; say which with z: ${[...levels].sort((a, b) => a - b).join(", ")}.`);
          }
        }
        const region = parsed.regions.find((candidate) =>
          regionId !== undefined ? candidate.regionId === regionId : at(candidate.coordinate)
        );
        if (region) {
          return ok(region);
        }
        const hex = hexes.find((candidate) => (regionId !== undefined ? hexIdOf(candidate) === regionId : at(candidate.coordinate)));
        if (hex) {
          return ok(rememberedRegion(hex, turn.knownMap?.currentTurn ?? null));
        }
        return turn.knownMap === null
          ? refuse("This turn's report shows no such region, and the HUD has no map of this game yet to remember it from; try again in a moment.")
          : refuse("Neither this turn's report nor the HUD's map knows such a region. list_known_regions names every one the map knows.");
      }

      case "get_turn_events":
        return ok({
          events: parsed.header.events,
          errors: parsed.header.errors,
          battles: parsed.battles,
          blockedMoves: parsed.blockedMoves
        });

      case "list_turns": {
        const source = host.earlierTurns ?? refuse("The HUD cannot read this game's stored turns yet; try again in a moment.");
        const open = parsed.header.turnNumber;
        return ok({
          openTurn: open,
          turns: (await source.list()).map((stored) => ({
            turn: stored.turnNumber,
            season: stored.season,
            importedAt: stored.importedAt,
            open: stored.turnNumber === open
          }))
        });
      }

      case "search_report": {
        const query = requiredString(args, "query").toLowerCase();
        const hits: string[] = [];
        // Searched masked, so whether a query hits never depends on the password itself.
        withoutFactionPassword(turn.rawReport).split("\n").forEach((line, index) => {
          if (hits.length < MAX_SEARCH_HITS && line.toLowerCase().includes(query)) {
            hits.push(`${index + 1}: ${line}`);
          }
        });
        return ok(hits.length > 0 ? hits.join("\n") : `No line of the report contains "${query}".`);
      }

      case "read_report": {
        const lines = turn.rawReport.split("\n");
        const from = Math.max(1, Math.floor(numberArg(args, "fromLine") ?? 1));
        const count = Math.min(MAX_READ_LINES, Math.max(1, Math.floor(numberArg(args, "lineCount") ?? 200)));
        return ok(numberedLines(lines.slice(from - 1, from - 1 + count), from));
      }

      default:
        return null;
    }
  }
};
