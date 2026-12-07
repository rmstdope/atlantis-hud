/**
 * Assistant tools: what the HUD forecasts this month's orders do: each unit's month, production against the regions' caps, and where silver runs short.
 *
 * One family of `assistantTools.ts`'s registry (ah-i9yiz): its definitions, its answers and the
 * slice of the host it needs.
 */

import type { OrdersPreviewResponse, OrderValidationResult, ParsedReport, ProductionOverview, ReportRegion, ReportUnit, UnitPreview, UnitSilver, WorkedRegion } from "@atlantis/core-client";
import { silverShown } from "../../unitTable";
import { type AssistantHostBase, type AssistantToolDefinition, type AssistantToolFamily, findRegion, findUnit, itemsLine, numberArg, ok, present, refuse, regionLabel, skillsLine, stringArg, UNIT_ID } from "./toolKit";

/** What this family needs of the host. */
export interface ForecastHost extends AssistantHostBase {
  /** The HUD's own validation of `document`, against everything else on screen. */
  validate(document: string): Promise<OrderValidationResult>;
  /**
   * The HUD's own preview of `document` - what the map and the unit table show for the coming
   * month - against everything else on screen. Rejects while the game data has not loaded.
   */
  preview(document: string): Promise<OrdersPreviewResponse>;
}

const TOOLS: readonly AssistantToolDefinition[] = [
  {
    name: "get_forecast",
    description:
      "What the HUD forecasts this month's orders leave a unit, or every own unit in a hex, with: status (present, departing, arriving, or unchanged when its orders change nothing), men, items and skills at month end, the item changes in the month's order, what is produced, built and created, casts the game refuses, transports sent and received, where its study lands, and its silver - held, in, out, upkeep, at month end before and after upkeep, how much its orders are short and on what, and orders refused for want of silver. The same figures the HUD's preview shows; silver is in the silver figures, never in the items. A unit that moves this month is listed twice, departing where it stands and arriving where it ends, both rows carrying the same month - count it once. Name a unit by unitId, or a hex by regionId or x, y and z.",
    inputSchema: {
      type: "object",
      properties: {
        unitId: UNIT_ID,
        regionId: { type: "string", description: "As list_regions names it, e.g. \"1:12,4\"." },
        x: { type: "number" },
        y: { type: "number" },
        z: { type: "number", description: "The level. Needed when x and y exist on more than one." }
      }
    }
  },
  {
    name: "get_production",
    description:
      "What this month's orders produce against what each region offers, as the HUD's production overview forecasts it. For each product a region's Products line lists (advanced resources included when the region shows them): available (the region's amount), produced (the forecast output), spare (available - produced: idle capacity), beyondCap (what producers could have made but the region's amount stopped: wasted effort), and each own unit producing it with what it makes, couldMake (what its men alone would make), asked (a numbered PRODUCE's count) and cappedBy. Name one region by regionId or x, y and z; with none, every region worked this month (worked: true) plus every region with own units where nothing is produced, taxed or pillaged (worked: false), with totals per product, the region limits and how many regions the orders use.",
    inputSchema: {
      type: "object",
      properties: {
        regionId: { type: "string", description: "As list_regions names it, e.g. \"1:12,4\"." },
        x: { type: "number" },
        y: { type: "number" },
        z: { type: "number", description: "The level. Needed when x and y exist on more than one." }
      }
    }
  },
  {
    name: "get_silver_shortfalls",
    description:
      "Where the faction's silver runs short this month, hex by hex, as the HUD forecasts it: every own unit whose orders are short of silver, that ends the month below zero once upkeep is paid, that has an order the game refuses for want of silver, or whose month could not be priced at all. Empty regions mean nobody is short. Also how much of the unclaimed fund the orders use.",
    inputSchema: { type: "object", properties: {} }
  }
];

/**
 * A unit's silver as the HUD forecasts it: the Silver column's figures and, unless `ledger` is
 * false, the working behind them.
 */
function silverForecast(silver: UnitSilver, ledger = true) {
  return {
    held: silver.held,
    income: silver.income,
    lateIncome: silver.lateIncome,
    expense: silver.expense,
    upkeep: silver.upkeep,
    atMonthEnd: silver.atMonthEnd,
    atMonthEndAfterUpkeep: silverShown(silver, true),
    shortForOrders: silver.shortForOrders,
    shortOn: silver.shortOn,
    doubt: silver.doubt,
    doubtSubject: silver.doubtSubject,
    refused: silver.refused,
    ...(ledger ? { changes: silver.changes } : {})
  };
}

/** One unit's forecast: its preview row, or the report's unit where the orders change nothing. */
function unitForecast(
  regionId: string,
  row: UnitPreview | { status: "unchanged"; unit: ReportUnit },
  silver: UnitSilver | undefined
) {
  const { unit } = row;
  const preview = row.status === "unchanged" ? null : (row as UnitPreview);
  return {
    unitId: unit.unitId,
    name: unit.name,
    regionId,
    status: row.status,
    ...present({
      arrivingFrom: preview?.arrivingFrom,
      departingTo: preview?.departingTo,
      aboard: preview?.aboard
    }),
    men: unit.men,
    // Silver is the `silver` figures' to say: the preview's SILV item is settled by a different pass
    // and is not the Silver column's figure, so a model handed both would be handed two answers.
    itemsAtMonthEnd: itemsLine({ ...unit, items: unit.items.filter((item) => item.tag !== "SILV") }),
    skillsAtMonthEnd: skillsLine(unit),
    ...(preview
      ? present({
          formed: preview.formed,
          dissolving: preview.dissolving,
          dissolvesInto: preview.dissolvesInto,
          itemChanges: preview.itemChanges,
          produced: preview.produced,
          built: preview.built,
          created: preview.created,
          refusedCasts: preview.refusedCasts,
          transportSent: preview.transportSent,
          transportReceived: preview.transportReceived,
          transportTargetIssues: preview.transportTargetIssues,
          shipmentUnmeasured: preview.shipmentUnmeasured,
          uncounted: preview.uncounted,
          recruitsUnmerged: preview.recruitsUnmerged,
          study: preview.study,
          newShip: preview.newShip
        })
      : {}),
    ...(silver ? { silver: silverForecast(silver) } : {})
  };
}

/** One product's figures, shared by a region's line and the faction-wide totals. */
function productFigures(tag: string, name: string, available: number | null, produced: number, beyondCap: number) {
  return { tag, name, available, produced, spare: available === null ? null : available - produced, beyondCap };
}

/**
 * `get_production`'s answer: `region` alone, or faction-wide every region the overview lists plus
 * every own region it does not (worked: false), with totals per product.
 */
function productionAnswer(
  parsed: ParsedReport,
  overview: ProductionOverview,
  silver: readonly UnitSilver[],
  region: ReportRegion | null
) {
  const worked = new Map(overview.regions.map((row) => [row.regionId, row] as const));
  const silverOf = (regionId: string, unitId: string) =>
    silver.find((row) => row.regionId === regionId && row.unitId === unitId);
  const nameOf = (regionId: string, unitId: string) =>
    parsed.regions.find((candidate) => candidate.regionId === regionId)?.units.find((unit) => unit.unitId === unitId)?.name ??
    silverOf(regionId, unitId)?.formed?.alias ??
    null;
  const regionAnswer = (report: ReportRegion, row: WorkedRegion | undefined) => ({
    regionId: report.regionId,
    region: regionLabel(report),
    worked: row !== undefined,
    orders: (row?.orders ?? []).map((order) => (order.crafted === null ? order.kind : `${order.kind} ${order.crafted}`)),
    resources: row
      ? row.resources.map((resource) => {
          const producers = resource.producers.map(({ regionId, unitId }) => {
            const unit = silverOf(regionId, unitId);
            return {
              unitId,
              name: nameOf(regionId, unitId),
              produced: unit?.produced ?? null,
              couldMake: unit?.productionWanted ?? null,
              asked: unit?.productionRequested ?? null,
              cappedBy: unit?.productionCappedBy ?? null,
              sharedWithForeign: unit?.productionForeignSharer ?? false
            };
          });
          const beyondCap = producers
            .filter((producer) => producer.cappedBy === "region")
            .reduce((sum, producer) => sum + Math.max(0, (producer.couldMake ?? 0) - (producer.produced ?? 0)), 0);
          return { ...productFigures(resource.tag, resource.name, resource.available, resource.produced, beyondCap), producers };
        })
      : report.products.map((product) => ({ ...productFigures(product.tag, product.name, product.amount, 0, 0), producers: [] }))
  });

  if (region !== null) {
    return { regions: [regionAnswer(region, worked.get(region.regionId))] };
  }
  const regions = parsed.regions
    .filter((report) => worked.has(report.regionId) || report.units.some((unit) => unit.own))
    .map((report) => regionAnswer(report, worked.get(report.regionId)));
  const totals = new Map<string, ReturnType<typeof productFigures>>();
  for (const resource of regions.flatMap((row) => row.resources)) {
    const before = totals.get(resource.tag);
    const available =
      before === undefined ? resource.available : before.available === null || resource.available === null ? null : before.available + resource.available;
    totals.set(
      resource.tag,
      productFigures(
        resource.tag,
        before?.name ?? resource.name,
        available,
        (before?.produced ?? 0) + resource.produced,
        (before?.beyondCap ?? 0) + resource.beyondCap
      )
    );
  }
  return { limits: overview.limits, regionsUsed: overview.used, regions, totals: [...totals.values()] };
}

/** Whether the HUD's forecast says this unit's silver runs short, or cannot say it does not. */
function runsShort(silver: UnitSilver): boolean {
  const afterUpkeep = silverShown(silver, true);
  return (
    (silver.shortForOrders ?? 0) > 0 ||
    (afterUpkeep !== null && afterUpkeep < 0) ||
    silver.refused.length > 0 ||
    silver.doubt !== null
  );
}

export const forecastTools: AssistantToolFamily<ForecastHost> = {
  tools: TOOLS,
  async answer({ host, turn, name, args }) {
    const { parsed } = turn;
    switch (name) {
      case "get_forecast": {
        const unitId = stringArg(args, "unitId");
        if (unitId === undefined && stringArg(args, "regionId") === undefined && numberArg(args, "x") === undefined) {
          refuse("Name a unit by unitId, or a hex by regionId or by x and y.");
        }
        if (turn.rulesetText === null) {
          refuse("The game data has not loaded yet; try again in a moment.");
        }
        const region = unitId === undefined ? findRegion(parsed, args) : null;
        const found = unitId === undefined ? null : findUnit(parsed, unitId);
        if (found !== null && !found.unit.own) {
          refuse(`Unit ${unitId} is not the faction's own; only own units are forecast.`);
        }
        const [preview, validation] = await Promise.all([
          host.preview(turn.ordersDocument),
          host.validate(turn.ordersDocument)
        ]);
        const silverOf = (id: string) => validation.silver.find((silver) => silver.unitId === id);
        if (unitId !== undefined) {
          const rows = preview.regions.flatMap((previewed) =>
            previewed.units
              .filter((row) => row.unit.unitId === unitId)
              .map((row) => unitForecast(previewed.regionId, row, silverOf(unitId)))
          );
          if (rows.length > 0) {
            return ok({ units: rows });
          }
          const standing = found ?? refuse(`This turn's report shows no unit ${unitId}, and this month's orders form none.`);
          return ok({
            units: [unitForecast(standing.region.regionId, { status: "unchanged", unit: standing.unit }, silverOf(unitId))]
          });
        }
        const hex = region as ReportRegion;
        const rows = preview.regions.find((previewed) => previewed.regionId === hex.regionId)?.units ?? [];
        const previewed = new Set(rows.map((row) => row.unit.unitId));
        const unchanged = hex.units.filter((unit) => unit.own && !previewed.has(unit.unitId));
        return ok({
          region: regionLabel(hex),
          units: [
            ...rows.map((row) => unitForecast(hex.regionId, row, silverOf(row.unit.unitId))),
            ...unchanged.map((unit) => unitForecast(hex.regionId, { status: "unchanged", unit }, silverOf(unit.unitId)))
          ]
        });
      }

      case "get_production": {
        const named = stringArg(args, "regionId") !== undefined || numberArg(args, "x") !== undefined;
        const region = named ? findRegion(parsed, args) : null;
        if (turn.rulesetText === null) {
          // Without the game data nothing is priced, and every product would read as idle.
          refuse("The game data has not loaded yet; try again in a moment.");
        }
        const validation = await host.validate(turn.ordersDocument);
        return ok(productionAnswer(parsed, validation.production, validation.silver, region));
      }

      case "get_silver_shortfalls": {
        if (turn.rulesetText === null) {
          // Without the game data nothing can be priced, and an empty answer would read as nobody short.
          refuse("The game data has not loaded yet; try again in a moment.");
        }
        const validation = await host.validate(turn.ordersDocument);
        const short = validation.silver.filter(runsShort);
        const regions = parsed.regions
          .map((region) => ({
            regionId: region.regionId,
            region: regionLabel(region),
            units: short
              .filter((silver) => silver.regionId === region.regionId)
              .map((silver) => ({
                unitId: silver.unitId,
                name: region.units.find((unit) => unit.unitId === silver.unitId)?.name ?? silver.formed?.alias ?? null,
                // The ledger behind each figure is get_forecast's to give; a summary stays a summary.
                ...silverForecast(silver, false)
              }))
          }))
          .filter((region) => region.units.length > 0);
        return ok({ regions, unclaimedSilver: validation.unclaimed_silver ?? null });
      }

      default:
        return null;
    }
  }
};
