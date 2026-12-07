/**
 * Assistant tools: the map the HUD remembers: its known regions, the route planner, and the trade routes over it.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import type { Coordinate, ReportRegion, RoutePlanResponse, TradedGood, TradeRoute } from "@atlantis/core-client";
import { regionIdOf } from "../../hexMapModel";
import { describeEstimate, describeLoadCheck, describeProblem } from "../../workspace/PlannerPanel";
import { type AssistantHostBase, type AssistantToolDefinition, type AssistantToolFamily, type AssistantTurn, findUnit, hexIdOf, numberArg, ok, present, refuse, regionLabel, requiredString, stringArg, UNIT_ID } from "./toolKit";

/** What this family needs of the host. */
export interface MapHost extends AssistantHostBase {
  /**
   * The HUD's own route planner - the one the Movement panel asks - for `unitId` to `destination`
   * (`z:x,y`), over the map the HUD remembers. `carryingJson` is empty, or a JSON object of item
   * tag to how many the unit will hold when it moves. Rejects while the game data has not loaded.
   */
  planRoute(unitId: string, destination: string, carryingJson: string): Promise<RoutePlanResponse>;
  /**
   * The trade routes the HUD's Trade panel lists, best first, over the same remembered map and map
   * shape. Rejects while the game data has not loaded.
   */
  tradeRoutes(): Promise<TradeRoute[]>;
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "list_known_regions",
    description:
      "Every region the HUD's map knows - this report's and those remembered from earlier reports - one line each: id, terrain, coordinates, province, how it is known (current: this turn; stale: an earlier report; named: only an exit has named it), the turn it was last seen, settlement, structures and how many units were seen there. Narrow it to an area with z and xMin/xMax/yMin/yMax, or to one terrain. At most 500 lines; leftOut says how many more matched, so narrow the area. get_region gives one in full.",
    inputSchema: {
      type: "object",
      properties: {
        z: { type: "number", description: "Only this level." },
        xMin: { type: "number" },
        xMax: { type: "number" },
        yMin: { type: "number" },
        yMax: { type: "number" },
        terrain: { type: "string", description: "Only this terrain, e.g. \"plain\"." }
      }
    }
  },
  {
    name: "plan_route",
    description:
      "The route the HUD's route planner - the one its Movement panel uses - finds for an own unit to a hex, over the map the HUD remembers: the order it becomes (MOVE ..., or SAIL ... for a fleet), exactly as the panel would write it; whether it walks, rides, flies or sails; movementPoints, the total cost; months, how many months it takes, with where each month ends; each step's terrain and cost, a road, an unexplored (estimated) hex; and the risk along it. When there is no route, problem and reason say why - not an error, a fact to plan around. Name the destination by regionId or x, y and z (z left out is the unit's own level). Pass carrying to plan for the unit as it will be loaded when it moves, after this month's GIVE and TAKE: item tag to how many it will hold, e.g. {\"HORS\": 4, \"LIVE\": 2}; each tag named replaces what the report shows, 0 drops it, the rest stay as reported. Writes nothing: give the order with write_orders.",
    inputSchema: {
      type: "object",
      properties: {
        unitId: UNIT_ID,
        regionId: { type: "string", description: "The destination, as list_known_regions names it, e.g. \"1:12,4\"." },
        x: { type: "number" },
        y: { type: "number" },
        z: { type: "number", description: "The level. The unit's own when left out." },
        carrying: {
          type: "object",
          description: "Item tag to how many the unit will hold when it moves, e.g. {\"HORS\": 4}.",
          additionalProperties: { type: "number" }
        }
      },
      required: ["unitId"]
    }
  },
  {
    name: "list_trade_routes",
    description:
      "The trade routes the HUD's Trade panel lists, found over every market the HUD's map knows - this report's and those remembered from earlier reports - best first: from and to (the hex to buy in and the hex to sell in, as list_known_regions names them) with fromRegion and toRegion (how each reads, null where neither the report nor the map describes it), circuit (true when the way back pays too), worth (silver earned running it once, every good on both legs, quantity times margin), months (how many months the journey takes on foot, riding and flying; null where the known map offers that way no route), and the goods each way: outbound (bought at from, sold at to) and inbound (bought at to, sold at from), each with tag, name, buyPrice, sellPrice, quantity (the smaller of what is for sale and what is wanted), margin per item and the turn each price was last seen (buySeenTurn, sellSeenTurn; compare currentTurn). note says what the figures assume. Pass regionId, or x, y and z, for only the routes that start or end there. At most limit routes (20 when left out, 100 at most); leftOut says how many more there are. Writes nothing.",
    inputSchema: {
      type: "object",
      properties: {
        regionId: { type: "string", description: "Only routes to or from this hex, as list_known_regions names it, e.g. \"1:12,4\"." },
        x: { type: "number" },
        y: { type: "number" },
        z: { type: "number", description: "The level. Needed when x and y exist on more than one." },
        limit: { type: "number", description: "How many routes at most; 20 when left out, 100 at most." }
      }
    }
  }
];

const MAX_KNOWN_REGIONS = 500;
const TRADE_ROUTES_SHOWN = 20;
const MAX_TRADE_ROUTES = 100;

/**
 * The hex `args` names as a route's destination, `z:x,y` as the planner reads it: a region this
 * report shows or the map remembers by `regionId`, an identifier already in that form, or `x`, `y`
 * and `z` - `z` the unit's own level when left out.
 */
function routeDestination(turn: AssistantTurn, args: Record<string, unknown>, unitRegion: ReportRegion): string {
  const regionId = stringArg(args, "regionId");
  if (regionId !== undefined) {
    const shown = turn.parsed.regions.find((region) => region.regionId === regionId);
    const remembered = turn.knownMap?.hexes.find((hex) => hexIdOf(hex) === regionId);
    const coordinate = shown?.coordinate ?? remembered?.coordinate;
    if (coordinate) {
      return regionIdOf(coordinate);
    }
    if (/^-?\d+:-?\d+,-?\d+$/u.test(regionId.trim())) {
      return regionId.trim();
    }
    refuse(`No region ${regionId} is known to this turn's report or the HUD's map. list_known_regions names every one the map knows.`);
  }
  const x = numberArg(args, "x");
  const y = numberArg(args, "y");
  if (x === undefined || y === undefined) {
    refuse("Name the destination by regionId, or by x and y (and z).");
  }
  return regionIdOf({ x, y, z: numberArg(args, "z") ?? unitRegion.coordinate.z });
}

/** `carrying` as the planner reads it, every tag checked against the game data, or a refusal. */
function carryingJsonOf(rulesetText: string, carrying: unknown): string {
  if (carrying === undefined || carrying === null) {
    return "";
  }
  if (typeof carrying !== "object" || Array.isArray(carrying)) {
    refuse('"carrying" must be an object of item tag to amount, e.g. {"HORS": 4}.');
  }
  const items = (JSON.parse(rulesetText) as { items?: Record<string, unknown> }).items ?? {};
  const known = new Set(Object.keys(items).map((tag) => tag.toUpperCase()));
  const held: Record<string, number> = {};
  for (const [tag, amount] of Object.entries(carrying as Record<string, unknown>)) {
    const upper = tag.trim().toUpperCase();
    if (!known.has(upper)) {
      refuse(`The game data has no item tagged ${tag}; get_game_data looks one up by name.`);
    }
    if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) {
      refuse(`How many ${upper} the unit will hold must be a whole number, 0 or more.`);
    }
    held[upper] = amount;
  }
  return JSON.stringify(held);
}

/** A planner's answer for the model: the route, or why there is none. */
function routeAnswer(unitId: string, destination: string, response: RoutePlanResponse, carried: boolean) {
  const { plan } = response;
  if (plan === null) {
    return {
      unitId,
      to: destination,
      problem: response.problem,
      reason: response.problem ? describeProblem(response.problem) : "The planner found no route and gave no reason."
    };
  }
  const notes = [
    describeEstimate(plan.steps),
    describeLoadCheck(plan),
    response.fullyModelled ? null : "Not everything about movement is modelled (weather, today), so the cost is a lower bound.",
    carried && plan.mode === "sail"
      ? "A fleet is weighed as the report shows the units aboard; what this unit was given to carry does not change it."
      : null
  ].filter((note): note is string => note !== null);
  return {
    unitId,
    from: regionIdOf(plan.from),
    to: regionIdOf(plan.to),
    mode: plan.mode,
    order: plan.order,
    movementPoints: plan.totalCost,
    months: plan.months.length,
    monthLegs: plan.months.map((leg) => ({ month: leg.month, steps: leg.steps, endsAt: regionIdOf(leg.endsAt) })),
    steps: plan.steps.map((step) => ({
      direction: step.direction,
      regionId: regionIdOf(step.to),
      terrain: step.terrain,
      cost: step.cost,
      ...present({ road: step.road, canal: step.canal ?? null, estimated: step.estimated, overWater: step.overWater })
    })),
    ...(response.risk ? { risk: { level: response.risk.level, worst: response.risk.worst } } : {}),
    ...(notes.length > 0 ? { notes } : {})
  };
}

/** A hex as the tools name it: the report's region, else the map's, else just its coordinates. */
function namedHex(turn: AssistantTurn, coordinate: Coordinate): { id: string; label: string | null } {
  const same = (other: Coordinate) => other.x === coordinate.x && other.y === coordinate.y && other.z === coordinate.z;
  const region = turn.parsed.regions.find((candidate) => same(candidate.coordinate));
  if (region) {
    return { id: region.regionId, label: regionLabel(region) };
  }
  const hex = turn.knownMap?.hexes.find((candidate) => same(candidate.coordinate));
  return hex ? { id: hexIdOf(hex), label: regionLabel(hex) } : { id: regionIdOf(coordinate), label: null };
}

/**
 * The hex `args` names, by `regionId` (this report's, the map's, or a bare `z:x,y`) or by `x`, `y`
 * and `z`; `undefined` when it names none. Only a hex the report or the map knows is answered - a
 * trade route only ever ends in one - and with no unit to lend a level, `z` may be left out only
 * where the coordinates are on one level.
 */
function namedCoordinate(turn: AssistantTurn, args: Record<string, unknown>): Coordinate | undefined {
  const known = [
    ...turn.parsed.regions.map((region) => ({ id: region.regionId, coordinate: region.coordinate })),
    ...(turn.knownMap?.hexes ?? []).map((hex) => ({ id: hexIdOf(hex), coordinate: hex.coordinate }))
  ];
  const unknown = (what: string): never =>
    refuse(`Neither this turn's report nor the HUD's map knows ${what}, so no trade route ends there. list_known_regions names every one the map knows.`);
  const regionId = stringArg(args, "regionId")?.trim();
  if (regionId !== undefined) {
    return (
      known.find((hex) => hex.id === regionId || regionIdOf(hex.coordinate) === regionId)?.coordinate ??
      unknown(`region ${regionId}`)
    );
  }
  const x = numberArg(args, "x");
  const y = numberArg(args, "y");
  if (x === undefined && y === undefined) {
    return undefined;
  }
  if (x === undefined || y === undefined) {
    refuse("Name the region by regionId, or by x and y (and z).");
  }
  const z = numberArg(args, "z");
  const matches = known.filter(
    ({ coordinate }) => coordinate.x === x && coordinate.y === y && (z === undefined || coordinate.z === z)
  );
  const levels = [...new Set(matches.map(({ coordinate }) => coordinate.z))].sort((a, b) => a - b);
  if (levels.length > 1) {
    refuse(`(${x},${y}) is on several levels; say which with z: ${levels.join(", ")}.`);
  }
  return levels.length === 1 ? { x, y, z: levels[0] } : unknown(z === undefined ? `(${x},${y})` : `(${x},${y},${z})`);
}

function tradedGood(good: TradedGood) {
  return {
    tag: good.tag,
    name: good.name,
    buyPrice: good.buyPrice,
    sellPrice: good.sellPrice,
    quantity: good.quantity,
    margin: good.margin,
    buySeenTurn: good.buySeenTurn,
    sellSeenTurn: good.sellSeenTurn
  };
}

/** One route as the Trade panel shows it, for the model. */
function tradeRouteRow(turn: AssistantTurn, route: TradeRoute) {
  const from = namedHex(turn, route.from);
  const to = namedHex(turn, route.to);
  return {
    from: from.id,
    fromRegion: from.label,
    to: to.id,
    toRegion: to.label,
    circuit: route.inbound.length > 0,
    worth: route.worth,
    months: { walk: route.turns.walk, ride: route.turns.ride, fly: route.turns.fly },
    outbound: route.outbound.map(tradedGood),
    inbound: route.inbound.map(tradedGood)
  };
}

export const mapTools: AssistantToolFamily<MapHost> = {
  tools: TOOLS,
  async answer({ host, turn, name, args }) {
    const { parsed } = turn;
    switch (name) {
      case "list_known_regions": {
        const map = turn.knownMap ?? refuse("The HUD has no map of this game yet; try again in a moment.");
        const z = numberArg(args, "z");
        const xMin = numberArg(args, "xMin") ?? -Infinity;
        const xMax = numberArg(args, "xMax") ?? Infinity;
        const yMin = numberArg(args, "yMin") ?? -Infinity;
        const yMax = numberArg(args, "yMax") ?? Infinity;
        const terrain = stringArg(args, "terrain")?.trim().toLowerCase();
        const rows = map.hexes
          .filter(
            ({ coordinate, terrain: hexTerrain }) =>
              (z === undefined || coordinate.z === z) &&
              coordinate.x >= xMin &&
              coordinate.x <= xMax &&
              coordinate.y >= yMin &&
              coordinate.y <= yMax &&
              (terrain === undefined || hexTerrain.toLowerCase() === terrain)
          )
          .map((hex) => ({
            regionId: hexIdOf(hex),
            region: regionLabel(hex),
            knowledge: hex.knowledge,
            lastSeenTurn: hex.lastSeenTurn,
            settlement: hex.settlement ? `${hex.settlement.name} (${hex.settlement.size})` : null,
            structures: (hex.region?.structures ?? []).map((structure) => `${structure.name}: ${structure.kind}`),
            unitsLastSeen: (hex.region?.units.filter((unit) => !unit.own).length ?? 0) + hex.rememberedUnits.length
          }));
        return ok({
          currentTurn: map.currentTurn,
          regions: rows.slice(0, MAX_KNOWN_REGIONS),
          ...(rows.length > MAX_KNOWN_REGIONS ? { leftOut: rows.length - MAX_KNOWN_REGIONS } : {})
        });
      }

      case "plan_route": {
        const unitId = requiredString(args, "unitId");
        const found = findUnit(parsed, unitId) ?? refuse(`This turn's report shows no unit ${unitId}.`);
        if (!found.unit.own) {
          refuse(`Unit ${unitId} is not the faction's own; only own units can be given orders, so only they are planned for.`);
        }
        const rulesetText = turn.rulesetText ?? refuse("The game data has not loaded yet; try again in a moment.");
        const destination = routeDestination(turn, args, found.region);
        const carryingJson = carryingJsonOf(rulesetText, args.carrying);
        const response = await host.planRoute(unitId, destination, carryingJson);
        return ok(routeAnswer(unitId, destination, response, carryingJson !== ""));
      }

      case "list_trade_routes": {
        if (turn.rulesetText === null) {
          // Without the game data nothing is found, and an empty answer would read as nothing to trade.
          refuse("The game data has not loaded yet; try again in a moment.");
        }
        const where = namedCoordinate(turn, args);
        const touches = (coordinate: Coordinate) =>
          where !== undefined && coordinate.x === where.x && coordinate.y === where.y && coordinate.z === where.z;
        const found = await host.tradeRoutes();
        const routes = where === undefined ? found : found.filter((route) => touches(route.from) || touches(route.to));
        const limit = Math.min(Math.max(Math.floor(numberArg(args, "limit") ?? TRADE_ROUTES_SHOWN), 1), MAX_TRADE_ROUTES);
        return ok({
          currentTurn: turn.knownMap?.currentTurn ?? parsed.header.turnNumber ?? null,
          routes: routes.slice(0, limit).map((route) => tradeRouteRow(turn, route)),
          ...(routes.length > limit ? { leftOut: routes.length - limit } : {}),
          note: "Prices are as last seen, and the journeys assume an unladen unit through hexes the faction has explored."
        });
      }

      default:
        return null;
    }
  }
};
