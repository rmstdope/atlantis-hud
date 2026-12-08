/**
 * The words for a unit's silver, shared by every surface that explains it: the whole-unit tooltip
 * and the Silver cell popup both render their notes from here, so a new note is one entry.
 *
 * A leaf of the import graph: it may import nothing from `unitTooltip`, `unitPreview` or
 * `unitCellPopup`, which all import it.
 */

import type {
  NoStudyFee,
  ProductionCap,
  ReportUnit,
  SilverChange,
  SilverChangeCause,
  TransportTargetIssue,
  UnitSilver
} from "@atlantis/core-client";
import { aReportUnit, aUnitSilver } from "@atlantis/core-client";
import { andList } from "./refusedCast";
import { shareBoundedByAnUnreadUnit, unreadLineClause } from "./unitRead";

/**
 * What the unit calls the food of a given tag, for the sentences that name it. Report food names
 * are already mass nouns - `grain`, `livestock`, `fish` - so nothing is pluralised; the tag itself,
 * lower-cased, is the fallback for a larder the report named oddly (`ah-eacd`).
 */
function nameOfHeldItem(unit: ReportUnit, tag: string): string {
  const held = unit.items.find(
    (item) => item.tag.toUpperCase() === tag.toUpperCase()
  );
  return held?.name ?? tag.toLowerCase();
}

/** How the hover names the order a shortfall bites on. */
const SPENDS: Record<NonNullable<UnitSilver["shortOn"]>, string> = {
  buy: "buys",
  produce: "produces",
  cast: "casts",
  study: "studies",
  give: "gives",
  ship: "ships"
};

/**
 * The tail of the `cannot-pay` sentence, per order kind. The sentence's figure is the shortfall,
 * never the cost - "8650 short of what its purchase costs", not "cannot pay the 8650 its purchase
 * costs" of a 10650 purchase (`ah-yvgi`). `give` is not a cost - "it gives away",
 * not "its X costs" - so these are complete tails rather than a noun interpolated into one
 * template, which would produce `its give costs` and typecheck (`ah-moq3`).
 */
/**
 * The `cannot-pay` note's id: the Silver popup leaves it out when its red first line already says
 * the shortfall (`ah-ottr`), and names it through this so the two cannot drift apart.
 */
export const CANNOT_PAY_NOTE = "cannot-pay";

/**
 * Why a shortfall resting on a hex's shared silver cannot be judged (`ah-pbxj`). One constant,
 * because the Silver popup opens with it where the cell no longer claims the shortfall (`ah-3aaj`)
 * and the note below says it everywhere else - the two must read word for word alike.
 */
export const SHARED_SILVER_UNJUDGED =
  "Shared silver in this hex could not be added up, because a sharing unit's month is uncertain, so whether it covers this unit's shortfall cannot be said.";

/** The notes that say again, as certain, what the Silver popup's opening lines say (`ah-3aaj`). */
export const RESTATED_BY_UNJUDGED_POOL: readonly string[] = [
  "shared-silver-unjudged",
  "wages-too-late",
  CANNOT_PAY_NOTE
];

export const CANNOT_PAY: Record<NonNullable<UnitSilver["shortOn"]> | "orders", string> = {
  study: "its study costs",
  buy: "its purchase costs",
  produce: "its production costs",
  cast: "its casting costs",
  give: "it gives away",
  ship: "its shipping costs",
  orders: "its orders cost"
};

/**
 * `1 catapult`, `0 catapults`. The core carries the catalogue's singular, because the unit does
 * not hold the thing yet and nothing in its inventory could be read for a plural; English belongs
 * out here, the way `ah-eacd`'s step-6 sentence already puts it.
 */
function countOf(count: number, name: string): string {
  return `${count} ${name}${count === 1 ? "" : "s"}`;
}

/**
 * "This unit has materials for 5 swords, not the 8 its skill and tools could make." - the shape
 * [`unnumberedProductionCapSentence`] and [`castCapSentence`] share, differing in two words: what
 * limited the run, what it names, how many it could have made, what that count is of, and what it
 * would have done with them (`ah-ofpb.4`, `ah-ofpb.5`).
 */
function capSentence(
  // `"region"` is excluded rather than handled: that reason's noun is not a fixed word but the
  // region's own, so it is worded in `unnumberedProductionCapSentence` before this is reached.
  // `"workforce"` is excluded because only a numbered order can reach it, and that one has a
  // shape of its own (`ah-6x5u`). Narrowed rather than cast, so the compiler keeps proving there
  // is no other route in (`ah-256d`).
  has: Exclude<ProductionCap, "region" | "workforce">,
  named: string,
  wanted: number,
  could: "its skill and tools" | "its level",
  verb: "make" | "summon",
): string {
  const what = has === "silver" ? "silver" : has === "materials" ? "materials" : "room";
  return `This unit has ${what} for ${named}, not the ${wanted} ${could} could ${verb}.`;
}

/**
 * "This unit has materials for 5 swords, not the 8 its skill and tools could make." - `undefined`
 * when nothing capped the run, or when there is no priceable PRODUCE to speak about.
 *
 * The unbounded `PRODUCE <item>` alone, byte for byte as it has always read: a numbered order says
 * the navigator's requested/this-month breakdown instead, and [`productionStatusSentence`] is what
 * chooses between the two (`ah-6x5u`).
 */
function unnumberedProductionCapSentence(
  silver: UnitSilver
): string | undefined {
  if (silver.productionCappedBy === null || silver.producedName === null) {
    return undefined;
  }
  // The region's yield is the one reason whose noun is not a fixed word, so it does not go through
  // `capSentence` (`ah-256d`). The noun is the region's own, from its `Products` line - `iron`,
  // `horses`, `floater hides` - because the catalogue's is the singular and this slot wants a bare
  // noun. `producedName` is the fallback for a payload written before the field existed.
  if (silver.productionCappedBy === "region") {
    const named = silver.productionRegionName ?? silver.producedName;
    return `This region has ${named} for ${silver.produced}, not the ${silver.productionWanted} its skill and tools could make.`;
  }
  // `"workforce"` cannot be reached from an unbounded order - nothing asked for more than the men
  // could make - so it is answered here rather than worded, and the compiler keeps `capSentence`
  // free of it (`ah-6x5u`).
  if (silver.productionCappedBy === "workforce") {
    return undefined;
  }
  return capSentence(
    silver.productionCappedBy,
    countOf(silver.produced, silver.producedName),
    silver.productionWanted,
    "its skill and tools",
    "make",
  );
}

/**
 * What a numbered production was stopped by, in the navigator's own words (2026-09-03, decisions
 * 3, 4 and 7): the binding limit and nothing else, so a run short of both its materials and its
 * month names only the one that actually bound.
 *
 * `region` is worded from the region's own noun - `iron`, `horses`, `floater hides` - the same
 * `Products`-line word the unnumbered sentence uses, with the catalogue's name as the fallback for
 * a payload written before the field existed.
 */
function limitedBy(silver: UnitSilver, capped: ProductionCap): string {
  switch (capped) {
    case "materials":
      return "Limited by materials.";
    case "silver":
      return "Limited by silver.";
    case "workforce":
      return "Limited by skill and tools.";
    case "region":
      return `Limited by this region's ${silver.productionRegionName ?? silver.producedName}.`;
    // A summon's cap, which no `PRODUCE` order can carry: `plan_production` never sets it. Worded
    // rather than dropped so the switch stays exhaustive and a future cap cannot slip through as
    // generic copy (`ah-6x5u`).
    case "room":
      return "Limited by room.";
  }
}

/**
 * "Requested: 3 swords. This month: 2.\nLimited by materials. The remaining 1 carries over." for a
 * numbered `PRODUCE <number> <item>`, and the unnumbered cap sentence for everything else -
 * `undefined` when there is no priceable PRODUCE to speak about, or nothing to say about one.
 *
 * `rules/produce`: a numbered order "will attempt to produce exactly that number of items; if this
 * is not possible in one month then the order will carry over to subsequent months" - so the
 * written request is shown even when it fits exactly (the navigator's decision 2), and every
 * shortfall ends by saying what carries over (decision 6). The ITEMS hover's entry point; the
 * SILVER hover says only a silver-capped run, through `silverBoundProductionSentence`, in the same
 * words (`ah-ofpb.1`, `ah-6c76`).
 */
export function productionStatusSentence(
  silver: UnitSilver | null | undefined
): string | undefined {
  if (!silver || silver.producedName === null) {
    return undefined;
  }
  const status = productionLimitSentence({ ...silver, producedName: silver.producedName });
  const shared = foreignProducerSentence(silver);
  if (shared === undefined) {
    return status;
  }
  return status === undefined ? shared : `${status}\n${shared}`;
}

/**
 * "At most 20: a foreign unit in this region may also produce iron." - `undefined` unless a
 * foreign player unit stands in the region the run draws on (`ah-e23d.2`).
 *
 * The engine divides a region's resource across every unit producing it, whatever its faction,
 * and a foreign unit's orders are not in the report: the navigator chose to keep the figure and
 * call it a ceiling (2026-10-09). Worded in the region's own noun, as the region cap is.
 */
function foreignProducerSentence(silver: UnitSilver): string | undefined {
  if (!silver.productionForeignSharer || silver.producedName === null) {
    return undefined;
  }
  const named = silver.productionRegionName ?? silver.producedName;
  return `At most ${silver.produced}: a foreign unit in this region may also produce ${named}.`;
}

/**
 * What limited the run, for the Silver hover: [`productionStatusSentence`] without the foreign
 * producer's ceiling, and only where silver is what capped it - `undefined` otherwise (`ah-6c76`).
 */
function silverBoundProductionSentence(silver: UnitSilver): string | undefined {
  if (silver.productionCappedBy !== "silver" || silver.producedName === null) {
    return undefined;
  }
  return productionLimitSentence({ ...silver, producedName: silver.producedName });
}

/** What limited the run, as [`productionStatusSentence`] has always said it. */
function productionLimitSentence(silver: UnitSilver & { producedName: string }): string | undefined {
  const requested = silver.productionRequested;
  if (requested === null) {
    return unnumberedProductionCapSentence(silver);
  }
  // `none` rather than `0`, the navigator's decision 5.
  const made = silver.produced === 0 ? "none" : `${silver.produced}`;
  const summary = `Requested: ${countOf(requested, silver.producedName)}. This month: ${made}.`;
  const remaining = requested - silver.produced;
  if (remaining <= 0) {
    return summary;
  }
  const carries =
    remaining === 1
      ? "The remaining 1 carries over."
      : `The remaining ${remaining} carry over.`;
  if (silver.productionCappedBy === null) {
    return `${summary}\n${carries}`;
  }
  return `${summary}\n${limitedBy(silver, silver.productionCappedBy)} ${carries}`;
}

/**
 * "This unit has men for 3 swords: GIVE and TAKE resolve before production, so the men that leave
 * it this month do not work for it." - `undefined` when no men left this unit this month, when it
 * has no priceable PRODUCE, or when the run makes nothing at all.
 *
 * Silent at nothing made, by the navigator's choice: the MEN cell has already gone to 0 in italics
 * with its own `was:` tooltip, and that is the whole explanation. Silent for a unit that *gains*
 * men too, because `productionMenLeft` is clamped at zero in the core.
 *
 * One neutral verb pair rather than a sentence per route: `rules/take` says TAKE "works just like
 * the GIVE order, except that the direction of transfer is reversed", so both move men out of a
 * unit before production and one sentence is true of either (`ah-qct4`).
 *
 * Exported because the ITEMS hover says it as well, the arrangement [`productionStatusSentence`]
 * already has.
 */
export function productionMenSentence(silver: UnitSilver | null | undefined): string | undefined {
  if (
    !silver ||
    silver.productionMenLeft <= 0 ||
    silver.produced <= 0 ||
    silver.producedName === null
  ) {
    return undefined;
  }
  return `This unit has men for ${countOf(silver.produced, silver.producedName)}: GIVE and TAKE resolve before production, so the men that leave it this month do not work for it.`;
}

/**
 * One sentence per `BUY ALL` this unit wrote, in document order - what it buys and what stopped
 * it buying more. Empty when the unit wrote none, or when its sums are doubted.
 *
 * Except a later line on a market line faction-mates share (`ah-0pa7`): the unit's first `BUY ALL`
 * of those goods speaks for the unit, and a later one adds none whatever its cause, matching the
 * order editor's silence on it (`ah-ecfl`). "Shared" is the core's own test in `price_buy_all` - a
 * share smaller than the line.
 *
 * The share sentence names the unit's whole share (`ah-k3ew`): everything it buys of those goods,
 * every exact `BUY` included. The core settles every exact `BUY` of a tag before that tag's
 * `BUY ALL` lines, so each row's `alreadyBought + bought` is a running total and its largest is
 * the whole. An earlier exact `BUY` that silver then stopped the `BUY ALL` short of says nothing:
 * the share is not what bit.
 *
 * Exported because the ITEMS hover says it too (`ah-jown`), the arrangement
 * [`productionStatusSentence`] already has: two copies of one sentence are two things to keep in step.
 */
export function buyAllSentences(silver: UnitSilver | null | undefined): string[] {
  const lines = silver?.buyAll ?? [];
  const wholeShare = new Map<string, number>();
  for (const b of lines) {
    wholeShare.set(b.tag, Math.max(wholeShare.get(b.tag) ?? 0, b.alreadyBought + b.bought));
  }
  return lines.flatMap((b, index) => {
    if (b.cappedBy === "already-bought") {
      const limit = b.available === b.marketHas ? "this market has" : "it can have here";
      if (b.bought === 0) {
        const what = b.available === 1 ? "the only one" : `all ${b.available}`;
        return `This unit buys ${b.boughtNamed}: an earlier order of its own has already bought ${what} ${limit}.`;
      }
      return `This unit buys ${b.boughtNamed}: its earlier orders have taken the other ${b.alreadyBought} of the ${b.available} ${limit}.`;
    }
    // `ah-0pa7`, after the `already-bought` branch so its "it can have here" wording keeps the
    // core's guard on the share's arithmetic (`price_buy_all` no longer sets that cause on a
    // shared line, so every real later line on one reaches this test).
    if (b.available < b.marketHas) {
      const whole = wholeShare.get(b.tag) ?? 0;
      const first = lines.findIndex((other) => other.tag === b.tag) === index;
      if (!first || (b.alreadyBought > 0 && b.cappedBy !== "shared")) {
        return [];
      }
      if (b.cappedBy === "shared" && whole > 0) {
        return `This unit gets ${whole} of the ${b.marketNamed} this market has, because your units in this region are competing for it.`;
      }
    }
    if (b.bought === 0 && b.cappedBy === "silver") {
      return `This unit buys ${b.boughtNamed}: it can have ${b.silverAvailable} silver and one costs ${b.price}.`;
    }
    if (b.bought === 0 && b.cappedBy === "shared") {
      return `This unit buys ${b.boughtNamed}: your other units in this region have claimed all ${b.marketHas} this market has.`;
    }
    // The purse could not be settled, so the count came from silver nobody disputes and is a
    // floor. Only where the silver cap bit: `market` and `already-bought` counts do not move with
    // the purse at all, and a `shared` count moves the *wrong* way, because `rules/buy` splits a
    // contended line in proportion to what each buyer attempted (`ah-3c2t.3`).
    if (silver?.marketPurseHeldOnly && b.cappedBy === "silver" && b.bought > 0) {
      return `This unit buys at least ${b.boughtNamed}: what your other units here will earn cannot be worked out, so only the silver they hold is counted.`;
    }
    if (b.cappedBy === "market") {
      return `This market has ${b.boughtNamed}, not the ${b.affordable} this unit's silver would buy.`;
    }
    return `This unit has silver for ${b.boughtNamed}, not the ${b.available} this market offers.`;
  });
}

/**
 * "This unit has silver for 2 amulets of protection, not the 3 its level could make." -
 * `undefined` when nothing capped the cast, or when there is no priceable CAST to speak about.
 * `castMadeNamed` is already counted and named - unlike `producedName` above, the core cannot
 * pluralise what a unit does not hold yet, so it is not passed through `countOf` here (`ah-ofpb.4`).
 *
 * Exported because the ITEMS hover repeats it too, exactly as `productionStatusSentence` is
 * (`ah-ofpb.1`'s K1, extended to casts by `ah-ofpb.5`).
 */
export function castCapSentence(silver: UnitSilver | null | undefined): string | undefined {
  if (!silver || silver.castCappedBy === null || silver.castMadeNamed === null) {
    return undefined;
  }
  // `castCappedBy` is never the region, and never the workforce: `plan_cast` sets only the three
  // a summon can hit, and `"workforce"` belongs to a numbered `PRODUCE` alone (`ah-6x5u`). Stated
  // as a guard rather than a cast so the compiler keeps checking it (`ah-256d`).
  if (silver.castCappedBy === "region" || silver.castCappedBy === "workforce") {
    return undefined;
  }
  return capSentence(
    silver.castCappedBy,
    silver.castMadeNamed,
    silver.castWanted,
    "its level",
    silver.castSummons ? "summon" : "make",
  );
}

/** `"a"`, `"a and b"`, `"a, b and c"` - the way the Problems panel already lists a market. */
function namesInAList(names: string[]): string {
  if (names.length <= 1) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Who paid this unit's upkeep, in the game's own payment order, each with its figure.
 *
 * `ownFoodCovered` is guarded on `forcedOwnFood`, because a unit fed at step 5 has a non-zero
 * `ownFoodCovered` too and both sentences would otherwise claim the same food (`ah-eacd`).
 */
function upkeepSources(silver: UnitSilver, upkeepLinesDrawn = false): string[] {
  return [
    silver.ownFoodCovered > 0 && silver.forcedOwnFood === 0
      ? `its own food (${silver.ownFoodCovered})`
      : null,
    silver.factionFoodCovered > 0 && silver.forcedFactionFood === 0
      ? `faction food here (${silver.factionFoodCovered})`
      : null,
    // A drawn `was lent for upkeep` line says this part with names (`ah-2zku`).
    silver.sharedSilverCovered > 0 && !upkeepLinesDrawn
      ? `a faction-mate's silver (${silver.sharedSilverCovered})`
      : null,
    silver.unclaimedCovered > 0 ? `the faction's unclaimed silver (${silver.unclaimedCovered})` : null
  ].filter((source): source is string => source !== null);
}

/** Everything a silver note may look at. One object, so a note's condition is a pure predicate. */
export type SilverFacts = {
  unit: ReportUnit;
  silver: UnitSilver;
  /** Whether this unit carries the `not-enough-silver` finding, which the note explains. */
  warned: boolean;
  /**
   * Whether this unit's hex carries a silver finding anchored to the hex rather than a unit
   * (`ah-5znb`) - a pooled hex whose shortfall nothing visible covers. Absent means no.
   */
  hexShort?: boolean;
  /** Whether the Silver column is counting upkeep, which adds the fifth row (`ah-1wcw.4`). */
  countUpkeep: boolean;
  /**
   * Whether the surface drew a `was lent for upkeep` line, which names what faction-mates' silver
   * paid of this unit's upkeep - so the "upkeep was paid by" sentence leaves that part out
   * (`ah-2zku`), as does the whole-unit tooltip's Was lent for upkeep row (`ah-kv6c`). Absent
   * means no.
   */
  upkeepLinesDrawn?: boolean;
  /**
   * The unit preview's `TRANSPORT`/`DISTRIBUTE` issues for this unit, each carrying the core's
   * `silverWorking` mark (`ah-kjy47`). Absent where the surface has none - which states no refusal.
   */
  shipments?: readonly TransportTargetIssue[];
};

/**
 * One explanation the hover may show under the Silver rows.
 *
 * Every note whose `when` holds is shown, so a note is never swallowed by one above it (`ah-x36v`).
 * It still carries an `example` it must appear for, which proves its condition is satisfiable at
 * all (`ah-hvt8`).
 */
export type SilverNote = {
  /** Stable, kebab-case, never rendered. What the tests name, and what a diff shows. */
  id: string;
  /** Pure. No side effects, no reading anything but `facts`. */
  when: (facts: SilverFacts) => boolean;
  /** Only ever called when `when` returned true. */
  say: (facts: SilverFacts) => string;
  /**
   * A `SilverFacts` this note must appear for. Every note has one, and the suite proves each note
   * appears for its own - which is what makes an unsatisfiable condition a failing test rather
   * than a sentence nobody ever sees.
   */
  example: () => SilverFacts;
  /**
   * On a surface that draws one line per cause, whether the lines actually drawn already say the
   * whole of this note (`ah-rgkk.4.3`, decision **N2** - the Items popup's answer, `ah-rgkk.3.3`'s
   * **T2**). Absent means no line ever restates it.
   *
   * Asked of the drawn groups and never of the note's own `when`: a doubted month draws no cause
   * lines at all (`UnitSilver.changes` is empty there) while `givers`, `takenFrom`, `givenToNobody`
   * and both flags are still populated, so dropping a note on its own condition would take the
   * sentence away and put nothing in its place. Same for a unit set to tax that taxes nothing this
   * month. The whole-unit tooltip, which has no cause lines, asks none of this and keeps every note
   * word for word.
   */
  restatedBy?: (drawn: readonly SilverCauseGroup[]) => boolean;
};

/**
 * Every explanation the hover may show under the Silver rows, in reading order: **every** note
 * whose `when` holds is shown, one per line, in this array's order.
 *
 * This array's order is reading order and nothing else - it is *not* precedence. Nothing here can
 * shadow anything below it, so a note's position never decides whether it is seen (`ah-x36v`; two
 * plans were agreed against the first-match contract this replaced, and both failed verification).
 *
 * Exported for `unitTooltip.test.ts`, which enumerates it - a private array cannot be enumerated,
 * and enumeration is the whole mechanism that proves every note is reachable (`ah-hvt8`).
 */
export const SILVER_NOTES: readonly SilverNote[] = [
  // The month-end figure can remain negative even when the core has judged the shared pool to
  // cover the shortfall. Use that explicit judgement rather than deriving it from missing notes.
  {
    id: "shared-silver-covers-shortfall",
    when: ({ silver }) =>
      silver.atMonthEnd !== null &&
      silver.atMonthEnd < 0 &&
      silver.sharedSilverCoverage === "covered" &&
      silver.sharedSilverCovered === 0,
    say: () => "Shared silver in this hex covers the shortfall.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        atMonthEnd: -5,
        upkeep: 5,
        sharedSilverCoverage: "covered"
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // The same short unit when the pool was never judged (`ah-0jxx`): say directly that its
  // coverage remains unknown (`ah-pbxj`), without consulting whether a warning was emitted.
  {
    id: "shared-silver-unjudged",
    when: ({ silver }) =>
      silver.atMonthEnd !== null &&
      silver.atMonthEnd < 0 &&
      silver.sharedSilverCoverage === "unjudged",
    say: () => SHARED_SILVER_UNJUDGED,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        atMonthEnd: -5,
        upkeep: 5,
        poolDoubted: true,
        sharedSilverCoverage: "unjudged"
      }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-unknown-tax-base",
    when: ({ silver }) => silver.doubt === "unknown-tax-base",
    say: () => "The report never said what this region's tax base is.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unknown-tax-base" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-unpriced-production",
    when: ({ silver }) => silver.doubt === "unpriced-production",
    say: ({ silver }) =>
      `The ruleset does not say what producing ${silver.doubtSubject ?? "this"} costs.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unpriced-production", doubtSubject: "mithril" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-unknown-skills-after-arrivals",
    when: ({ silver }) => silver.doubt === "unknown-skills-after-arrivals",
    say: () =>
      "This unit's skills after this month's arrivals cannot be worked out, so what it produces cannot be said.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unknown-skills-after-arrivals" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-unpriced-skill",
    when: ({ silver }) => silver.doubt === "unpriced-skill",
    say: () => "The ruleset does not say what studying this skill costs.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unpriced-skill" }),
      warned: false,
      countUpkeep: true
    })
  },
  // Both fire from a flag rather than from `doubt`, because a month may meet both causes and
  // `doubt` holds one value. `forecast_hex` has already applied the Transport warning to them
  // (`ah-7ale.5`).
  {
    id: "shipping-distance-unknown",
    when: ({ silver }) => silver.shippingDistanceUnknown,
    say: () => "The distance a shipment must travel is not known, so what it costs cannot be said.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unpriced-shipment", shippingDistanceUnknown: true }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "shipping-target-unshown",
    when: ({ silver }) => silver.shippingTargetUnshown,
    say: () => "A shipment's target is not in your report, so what it costs cannot be said.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unpriced-shipment", shippingTargetUnshown: true }),
      warned: false,
      countUpkeep: true
    })
  },
  // The goods as the order wrote them: nothing resolved them to a catalogue name, so there is no
  // other way to say which ones are meant.
  {
    id: "doubt-unknown-goods",
    when: ({ silver }) => silver.doubt === "unknown-goods",
    say: ({ silver }) =>
      `The report does not say what ${silver.doubtSubject ?? "these goods"} are, so what this sale earns cannot be said.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unknown-goods", doubtSubject: "widgets" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-silver-never-read",
    when: ({ silver }) => silver.doubt === "silver-never-read",
    say: ({ unit }) =>
      `${unreadLineClause(unit)} could not be read, so how much silver it holds is not known. It is not zero \u2014 it was never read.`,
    example: () => ({
      unit: aReportUnit({ read: "nothing" }),
      silver: aUnitSilver({ doubt: "silver-never-read" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-unit-line-cut-short",
    when: ({ silver }) => silver.doubt === "unit-line-cut-short",
    // Always "Part of": silver that was read means part of the line was.
    say: () =>
      "Part of this unit's line in the turn report could not be read, so this unit's month cannot be added up.",
    example: () => ({
      unit: aReportUnit({ read: "partial", items: [{ tag: "SILV", name: "silver", amount: 7500 }] }),
      silver: aUnitSilver({ doubt: "unit-line-cut-short", held: 7500 }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-estimated-men",
    when: ({ silver }) => silver.doubt === "estimated-men",
    say: () => "This unit's headcount is an estimate, so its month cannot be priced.",
    example: () => ({
      unit: aReportUnit({ menEstimated: true }),
      silver: aUnitSilver({ doubt: "estimated-men" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-takes-a-whole-class",
    when: ({ silver }) => silver.doubt === "takes-a-whole-class",
    say: () =>
      "Taking a whole class of another unit's items cannot be followed, so this unit's month has no total.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "takes-a-whole-class" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-contested-region-pool",
    when: ({ silver }) => silver.doubt === "contested-region-pool",
    say: () =>
      "Another of your units here draws on the same pool and its headcount is an estimate, so this unit's share cannot be worked out.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "contested-region-pool" }),
      warned: false,
      countUpkeep: true
    })
  },
  // The foreign twin of the note below, and not `doubt-`-prefixed for the same reason: the figure
  // is kept and only its label changes. The engine divides the wage pool and the entertainment
  // demand across every faction, and a foreign unit's orders are not in the report (`ah-e23d.2`).
  {
    id: "pool-shared-with-a-foreign-unit",
    when: ({ silver }) => silver.lateIncomeForeignSharer,
    say: () =>
      "A foreign unit in this region may also draw on this pool, so this unit may be paid less than this.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        lateIncomeForeignSharer: true,
        income: 60,
        lateIncome: 60,
        atMonthEnd: 582
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // Not `doubt-`-prefixed, unlike its neighbours: every other id in this array names a `SilverDoubt`
  // value, and this note fires on a unit that has no doubt at all - its figure is a number, kept,
  // and only its label changed (`ah-0n2k.1`).
  {
    id: "pool-bounded-by-an-unread-unit",
    when: ({ silver }) => shareBoundedByAnUnreadUnit(silver),
    say: () =>
      "Another of your units here draws on the same pool and its line could not be read from the turn report, so this unit may be paid less than this.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        lateIncomeAtMost: true,
        income: 60,
        lateIncome: 60,
        atMonthEnd: 582
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // The market's own name for the goods where anything knew one, and the order's own text
  // otherwise - the same posture `unknown-goods` above takes.
  {
    id: "doubt-market-does-not-sell",
    when: ({ silver }) => silver.doubt === "market-does-not-sell",
    say: ({ silver }) =>
      `This region is not selling ${silver.doubtSubject ?? "these goods"}, so what the purchase costs cannot be said.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "market-does-not-sell", doubtSubject: "horses" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-gives-a-whole-class",
    when: ({ silver }) => silver.doubt === "gives-a-whole-class",
    say: ({ silver }) =>
      silver.doubtSubject
        ? `This unit is giving away all its ${silver.doubtSubject} items, and this application cannot tell which items those are.`
        : "This unit is giving away a whole class of goods, which cannot be counted.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "gives-a-whole-class", doubtSubject: "MAGIC" }),
      warned: false,
      countUpkeep: true
    })
  },
  // `rules/give`: `GIVE <unit> UNIT` "gives the entire unit to the specified unit's faction" - not
  // goods, so it is not told as a class of them (`ah-6c76`, the navigator's words).
  {
    id: "doubt-gives-itself-away",
    when: ({ silver }) => silver.doubt === "gives-itself-away",
    say: () =>
      "This unit is giving itself to another faction, so what it ends the month with cannot be counted.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "gives-itself-away" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "give-consequences-uncertain",
    when: ({ silver }) => silver.doubt === "give-consequences-uncertain",
    say: () =>
      "Because this GIVE cannot be predicted, what this unit earns or spends afterwards cannot be said.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "give-consequences-uncertain" }),
      warned: false,
      countUpkeep: true
    })
  },
  // `rules/steal`: the order steals "as much as possible", so whether anything arrives is dice and
  // the target's purse (`ah-mw1r.1`).
  {
    id: "doubt-steal-uncertain",
    when: ({ silver }) => silver.doubt === "steal-uncertain",
    say: () =>
      "Whether this STEAL succeeds, and how much silver it takes, cannot be predicted, so what this unit ends the month with cannot be said.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "steal-uncertain" }),
      warned: false,
      countUpkeep: true
    })
  },
  // `rules/exchange`: an exchange is aborted when either side lacks what it offers, so one whose
  // other side's holding is in doubt may or may not move the silver (`ah-mw1r.2`).
  {
    id: "doubt-exchange-uncertain",
    when: ({ silver }) => silver.doubt === "exchange-uncertain",
    say: () =>
      "Whether this EXCHANGE goes ahead cannot be predicted, so what this unit ends the month with cannot be said.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "exchange-uncertain" }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "doubt-unknown-combat-ready",
    when: ({ silver }) => silver.doubt === "unknown-combat-ready",
    say: () =>
      "The combat ready men in this region cannot be added up, so what a pillage earns cannot be said.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "unknown-combat-ready" }),
      warned: false,
      countUpkeep: true
    })
  },
  // With `countUpkeep` off there is no Upkeep row on show, so neither of this bead's two lines has
  // anything to explain and both would be noise about a hidden figure (`ah-7cdt`).
  {
    id: "doubt-contested-faction-food",
    when: ({ silver, countUpkeep }) =>
      countUpkeep && silver.doubt === "contested-faction-food",
    say: () => "There is not enough faction food here to feed every unit set to eat it.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ doubt: "contested-faction-food", upkeep: 10 }),
      warned: false,
      countUpkeep: true
    })
  },
  // The month can end in credit and the purchase still be refused, because wages reach the unit
  // only in the turn's last phase (`ah-uwa3`). The one line that says so names both the amount and
  // the order that fails, and comes before the two food notes: an order the game will refuse is
  // worth more of the reader's attention than an upkeep that was quietly paid.
  {
    id: "wages-too-late",
    // Only where wages are actually coming: a studying unit earns none, and telling it that wages
    // arrived too late describes money that never existed (`ah-moq3`).
    when: ({ silver }) =>
      silver.shortForOrders !== null &&
      silver.shortForOrders > 0 &&
      silver.lateIncome !== null &&
      silver.lateIncome > 0,
    say: ({ silver }) => {
      const spends = silver.shortOn ? ` when it ${SPENDS[silver.shortOn]}` : "";
      return `Wages arrive too late to pay for this month's orders, so this unit is ${silver.shortForOrders} short${spends}.`;
    },
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        income: 60,
        lateIncome: 60,
        expense: 40,
        atMonthEnd: 20,
        shortForOrders: 40,
        shortOn: "buy"
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // The same shortfall with nothing on its way, so `ah-uwa3`'s explanation is not true of it.
  // Named by the order it bites on, because the reader can act on knowing which one the game will
  // refuse (`ah-moq3`). Below `wages-too-late`, so the more specific case still wins.
  {
    id: CANNOT_PAY_NOTE,
    when: ({ silver }) => silver.shortForOrders !== null && silver.shortForOrders > 0,
    say: ({ silver }) =>
      `This unit is ${silver.shortForOrders} short of what ${CANNOT_PAY[silver.shortOn ?? "orders"]}.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        held: 0,
        income: 0,
        lateIncome: 0,
        expense: 50,
        atMonthEnd: -50,
        shortForOrders: 50,
        shortOn: "study"
      }),
      // A unit that really is short is warned - and the inferred `shared-silver-covers-shortfall`
      // note above reads exactly that silence, so an unwarned example would be shadowed by it.
      warned: true,
      countUpkeep: true
    })
  },
  // A `BUY ALL` explains where the silver went, on the cell that visibly lost it. One note however
  // many lines the unit wrote: `silverNote` joins the notes it keeps with "\n", so a note that
  // returns several lines reads identically to several notes (`ah-jown`).
  {
    id: "buy-all-settled",
    when: ({ silver }) => buyAllSentences(silver).length > 0,
    say: ({ silver }) => buyAllSentences(silver).join("\n"),
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        buyAll: [
          {
            tag: "GRAI",
            boughtNamed: "19 grain",
            marketNamed: "30 grain",
            bought: 19,
            affordable: 19,
            available: 30,
            marketHas: 30,
            alreadyBought: 0,
            silverAvailable: 356,
            price: 18,
            cappedBy: "silver"
          }
        ]
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // An order the game will not carry out as written, like the shortfall line above - and below it,
  // because a shortfall is the more urgent of the two (`ah-19l2.2`). Silent at full rate: the
  // count is only worth a line when something stopped it.
  //
  // Only where silver is what stopped it: the men that left, the materials, the workforce, the
  // region's yield and a foreign producer's share are statements about items, which the Items hover
  // makes, and they read as oddities under the silver figures (`ah-6c76`, the navigator's answer).
  {
    id: "production-capped",
    when: ({ silver }) => silverBoundProductionSentence(silver) !== undefined,
    say: ({ silver }) => silverBoundProductionSentence(silver) ?? "",
    example: () => ({
      unit: aReportUnit({ men: 3 }),
      silver: aUnitSilver({
        produced: 1,
        producedName: "catapult",
        productionWanted: 3,
        productionCappedBy: "silver"
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // Immediately after `production-capped`, the same reasoning: a cast that made less than its
  // level allows is worth a line, and `cannot-pay` above already covers a mage that can afford
  // none of it at all (`ah-ofpb.4`).
  {
    id: "cast-capped",
    when: ({ silver }) => silver.castCappedBy === "silver" && castCapSentence(silver) !== undefined,
    say: ({ silver }) => castCapSentence(silver) ?? "",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        castMade: 2,
        castMadeNamed: "2 amulets of protection",
        castWanted: 3,
        castCappedBy: "silver"
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // A doubt about the figure on show, so it sorts above the informational lines that explain one -
  // and below the shortfall line above, which is about an order the game will refuse (`ah-fjty`).
  // Step 6's contended case, which precedes step 7's in the payment order. Unlike step 7 it
  // suppresses the not-enough-silver warning as well, so the note is the only thing that says the
  // figure on show is pessimistic (`ah-eacd`).
  {
    id: "food-contended",
    when: ({ silver, countUpkeep }) => countUpkeep && silver.foodContended,
    say: () =>
      "There is not enough food here to feed every unit that needs it, so this unit may yet be fed.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ foodContended: true, upkeep: 10 }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "unclaimed-contended",
    when: ({ silver, countUpkeep }) => countUpkeep && silver.unclaimedContended,
    say: () => "There is not enough unclaimed silver to feed every unit that needs it.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ unclaimedContended: true, upkeep: 10 }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "allied-upkeep-might-cover",
    when: ({ silver, warned, hexShort, countUpkeep }) =>
      countUpkeep &&
      silver.upkeep !== null &&
      silver.upkeep > 0 &&
      // A unit the checks name, or - where the hex pools its silver and the finding names no unit -
      // one in that short hex (`ah-5znb`); either way only one that cannot pay its own upkeep
      // (rules/economy_maintenance). A check warning about something else, such as a STUDY refused
      // for want of its fee, is no starvation (`ah-s6gk`).
      (warned || (hexShort ?? false)) &&
      silver.atMonthEnd !== null &&
      silver.atMonthEnd - silver.upkeep < 0,
    say: () =>
      "This unit may avoid starvation if a same-region allied unit is sharing silver or food.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ atMonthEnd: 0, upkeep: 10 }),
      warned: true,
      countUpkeep: true
    })
  },
  // Who actually paid this unit's maintenance, in the game's own payment order: its own food
  // (step 1), the hex's faction food (step 2), a faction-mate's silver (step 4), the faction's
  // unclaimed fund (step 7). One note rather than four, because a unit fed by several sources
  // satisfies several and would otherwise show four near-identical lines (`ah-x36v`).
  {
    id: "upkeep-paid-by",
    when: ({ silver, countUpkeep, upkeepLinesDrawn }) =>
      countUpkeep && upkeepSources(silver, upkeepLinesDrawn).length > 0,
    say: ({ silver, upkeepLinesDrawn }) =>
      `This unit's upkeep was paid by ${namesInAList(upkeepSources(silver, upkeepLinesDrawn))}.`,
    example: () => ({
      unit: aReportUnit({ men: 6, items: [{ tag: "GRAI", name: "grain", amount: 4 }] }),
      silver: aUnitSilver({
        ownFoodCovered: 8,
        factionFoodCovered: 12,
        sharedSilverCovered: 20,
        unclaimedCovered: 10,
        upkeep: 0
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // Step 5: food the game takes as a last resort rather than food the `CONSUME` flag chose. Said
  // in items and not silver, because the reader can act on knowing the loss was forced - they
  // could send silver (`ah-eacd`).
  {
    id: "forced-own-food",
    when: ({ silver, countUpkeep }) => countUpkeep && silver.forcedOwnFood > 0,
    say: ({ unit, silver }) => {
      const what = silver.forcedOwnFoodTag
        ? `${silver.forcedOwnFood} ${nameOfHeldItem(unit, silver.forcedOwnFoodTag)}`
        : `${silver.forcedOwnFood} of its food items`;
      return `This unit has no silver for its upkeep, so ${what} will be eaten.`;
    },
    example: () => ({
      unit: aReportUnit({
        items: [{ tag: "GRAI", name: "grain", amount: 4 }]
      }),
      // A unit fed at step 5 has a non-zero `ownFoodCovered` too - which is exactly why the note
      // above is guarded on `forcedOwnFood === 0` (`ah-eacd`).
      silver: aUnitSilver({ ownFoodCovered: 10, forcedOwnFood: 2, forcedOwnFoodTag: "GRAI" }),
      warned: false,
      countUpkeep: true
    })
  },
  // Step 6. Counted and never named: the pool is other units' inventory, and which items a shared,
  // all-or-nothing pool gives up is not this unit's to say (`ah-eacd`).
  {
    id: "forced-faction-food",
    when: ({ silver, countUpkeep }) => countUpkeep && silver.forcedFactionFood > 0,
    say: ({ silver }) => {
      const n = silver.forcedFactionFood;
      return `This unit has no silver for its upkeep, so ${n} faction food item${n === 1 ? "" : "s"} in this hex will be eaten.`;
    },
    example: () => ({
      unit: aReportUnit({ men: 6 }),
      // As with step 5 above, the covering figure is non-zero as well, and the note above is
      // guarded on `forcedFactionFood === 0` for exactly that reason.
      silver: aUnitSilver({ factionFoodCovered: 60, forcedFactionFood: 3 }),
      warned: false,
      countUpkeep: true
    })
  },
  // The `SHARE` flag's own purse, and the discretionary twin of the upkeep note above - which is
  // the more specific of the two and so keeps its place ahead of this one. Money appearing from
  // nowhere is exactly what the upkeep, food and unclaimed-fund notes all exist to explain, so a
  // unit a faction-mate paid for is told so (`ah-moq3`).
  //
  // Not gated on `countUpkeep`: it explains the `Out` row and the month end, which are on show
  // whatever that setting says - the same reasoning `withdrawing` and `works-by-default` use.
  {
    id: "shared-silver-pays-orders",
    // The `was lent` line carries the figure the sentence does not (`ah-3c2t.2`, option **S3**).
    // Keyed on the drawn line and not on the note's own condition, as every `restatedBy` is: a
    // doubted month draws no cause lines at all while `borrowedForOrders` is still populated, and
    // dropping the note there would take the sentence away and put nothing in its place.
    //
    // Which doubt, exactly, because the core has two and they are not the same set: the column's
    // own `SilverDoubt` (`EstimatedMen` and its kin) is what empties the change list, and it is not
    // `ledger.doubted`, which is what zeroes `borrows` in `sharing_purse`. A unit doubted only the
    // first way keeps a populated `borrowedForOrders` and draws no line - so this case is reachable,
    // and it is the one this entry exists for.
    restatedBy: (groups) => groups.some((group) => group.cause === "was-lent"),
    // `borrowedForOrders` and not `sharedSilverForOrders`: that field is clamped to what the
    // unit's own orders left it short, and the sentence is about whether a faction-mate paid at
    // all - a sharer that overspends included (`ah-3c2t.2`, `ah-0nwd`).
    when: ({ silver }) => silver.borrowedForOrders > 0,
    // A STUDY lent where the passenger's fleet lands is not lent "in this hex" (`ah-kjq5`).
    say: ({ silver }) =>
      silver.borrowedWhereFleetLands === undefined
        ? "A faction-mate's silver in this hex pays for this unit's orders."
        : `A faction-mate's silver where its fleet lands, in ${silver.borrowedWhereFleetLands}, pays for this unit's orders.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ sharedSilverForOrders: 50, borrowedForOrders: 50, upkeep: 0 }),
      warned: false,
      countUpkeep: true
    })
  },
  // Income arriving from an order nobody wrote reads as a defect until something says why - the
  // same reason the food and fund notes above exist (`ah-gjq4`). Not gated on `countUpkeep`: it
  // explains the `In` row, which is on show whatever the setting says. It sorts below the food and
  // fund notes because each of those is the rarer, more specific fact, and a zero in a row is a
  // sharper surprise than a positive income figure the `In too late to spend` row already half
  // explains - so an idle unit that faction food also fed shows the food note and not this one.
  // Gated on `lateIncome` rather than `income`: for an idle unit the wage IS the whole of its late
  // income - entertaining would spend the month - while total income also carries gifts and claims,
  // which are not wages and would make this sentence say something untrue about them.
  {
    id: "works-by-default",
    restatedBy: (groups) => hasOrderlessGroup(groups, "worked"),
    when: ({ silver }) =>
      silver.worksByDefault && silver.lateIncome !== null && silver.lateIncome > 0,
    say: () => "This unit has no month-long order, so it will work and earn wages.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        worksByDefault: true,
        income: 12,
        lateIncome: 12,
        atMonthEnd: 12
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // The one income in the column with no line in this turn's orders behind it: the flag was set in
  // some earlier turn and is invisible here, so $40,000 would otherwise appear from nowhere
  // (`ah-fvzu`). Above the gift note because a gift is the more specific of the two, and both
  // explain where money in the figure came from.
  {
    id: "taxes-by-flag",
    // Only where the clause fired, which is the same test `silverCauseWhy` makes.
    restatedBy: (groups) => hasOrderlessGroup(groups, "taxed"),
    when: ({ silver }) => silver.taxesByFlag,
    say: () => "This unit is set to tax every turn, so it taxes without an order.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ taxesByFlag: true, income: 40000, atMonthEnd: 40000 }),
      warned: false,
      countUpkeep: true
    })
  },
  // Why a taxer's figure is far below headcount x 50: `rules/economy_taxingpillaging` - "A unit may
  // TAX if it has Combat skill of at least level 1, has a weapon and the appropriate skill to use
  // it, has a mount and sufficient skill to ride it in combat ..." (`ah-91xus`). No `restatedBy`:
  // the taxed row carries only the count, and the reason is said here whether or not it is drawn.
  // `taxReady` is only ever set where some but not all men can tax, and a mage whose spell makes
  // every man a taxer never reaches it, so "no Combat skill" always holds.
  {
    id: "tax-ready-men",
    when: ({ silver }) => silver.taxReady !== null,
    say: ({ silver }) => {
      const { ready, men } = silver.taxReady ?? { ready: 0, men: 0 };
      const goods = ready === 1 ? "weapon or mount" : "weapons or mounts";
      return `Only ${ready} of its ${men} men can tax: it has no Combat skill and only ${ready} ${goods} its men can use.`;
    },
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        taxesByFlag: true,
        taxReady: { ready: 28, men: 445 },
        income: 1400,
        atMonthEnd: 1400
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // Money the unit's own `TAKE` orders pull in, and the first of the three transfer notes: money
  // in before money out, and a taking is the unit's own order so it leads (`ah-awcm`).
  {
    id: "includes-take",
    restatedBy: (groups) => groups.some((group) => group.entries.some((entry) => entry.cause === "took")),
    when: ({ silver }) => silver.taken > 0 && silver.takenFrom.length > 0,
    say: ({ silver }) =>
      `Includes ${silver.taken} taken from ${namesInAList(silver.takenFrom)} in this hex.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        taken: 100,
        takenFrom: ["Workers (6567)"],
        income: 100,
        atMonthEnd: 100
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // The same money, from a source this hex's report does not show. Counted, because the ledger
  // counts it and the column displays figures the ledger settles - but said separately, because
  // the reader cannot check this one against anything in front of them (`ah-awcm`).
  {
    id: "includes-take-unshown",
    restatedBy: (groups) => groups.some((group) => group.entries.some((entry) => entry.cause === "took-unshown")),
    when: ({ silver }) => silver.takenUnshown > 0 && silver.takenUnshownFrom.length > 0,
    say: ({ silver }) =>
      `Includes ${silver.takenUnshown} taken from ${namesInAList(
        silver.takenUnshownFrom
      )}, which your report does not show here.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        takenUnshown: 100,
        takenUnshownFrom: ["unit 999"],
        income: 100,
        atMonthEnd: 100
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // A gift is the one part of the figure that comes from somebody else's orders, so it is the one
  // part a reader cannot find by looking at this unit's own block.
  {
    id: "includes-gift",
    restatedBy: (groups) => groups.some((group) => group.cause === "was-given"),
    when: ({ silver }) => silver.received > 0 && silver.givers.length > 0,
    say: ({ silver }) =>
      `Includes ${silver.received} given by ${namesInAList(silver.givers)} in this hex.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        received: 25,
        givers: ["Quartermaster (18500)"],
        income: 25,
        atMonthEnd: 25
      }),
      warned: false,
      countUpkeep: true
    })
  },
  // Silver a unit is ordered to destroy is spending like any other, and the one kind a reader
  // would otherwise look for a recipient of and find none.
  {
    id: "given-to-nobody",
    restatedBy: (groups) => groups.some((group) => group.cause === "discarded"),
    when: ({ silver }) => silver.givenToNobody > 0,
    say: ({ silver }) => `Includes ${silver.givenToNobody} given away to nobody.`,
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ held: 30, givenToNobody: 10, expense: 10, atMonthEnd: 20 }),
      warned: false,
      countUpkeep: true
    })
  },
  // The fund pays for a withdrawal, never the unit, so an `Out` of zero on a unit ordered to
  // withdraw $369 of grain reads as a defect until this says why (`ah-tdsi`). Not gated on
  // `countUpkeep` like the food notes: it explains `Out`, which is on show either way. It sits
  // below the two notes above because those explain money that IS on show, and this one explains a
  // contribution of zero - the file's own order of priority.
  {
    id: "withdrawing",
    when: ({ silver }) => silver.withdrawing,
    say: () => "This unit's withdrawal is paid from the faction's unclaimed silver.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ withdrawing: true }),
      warned: false,
      countUpkeep: true
    })
  },
  {
    id: "nothing-moves-silver",
    when: ({ silver }) => silver.income === 0 && silver.expense === 0,
    say: () => "Nothing this unit is ordered to do moves silver.",
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ held: 12, atMonthEnd: 12 }),
      warned: false,
      countUpkeep: true
    })
  },
  // Why a silver TRANSPORT moved nothing, when the report proves the game refuses it (`ah-kjjv`),
  // one sentence per refusal in document order. Which issues those are is the core's mark
  // (`transport_wording::silver_working`, `ah-kjy47`) and the sentence is the core's own, so the
  // hover and the order's warning explain it alike.
  {
    id: "transport-refused",
    when: ({ shipments }) => refusedShipments(shipments).length > 0,
    say: ({ shipments }) => refusedShipments(shipments).map((issue) => issue.sentence).join("\n"),
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({ held: 500, atMonthEnd: 500 }),
      warned: false,
      countUpkeep: true,
      shipments: [
        {
          to: "1162",
          amount: 100,
          tag: "SILV",
          reason: "notQuartermaster",
          orderIndex: 0,
          reach: null,
          toUnshown: false,
          unsettled: false,
          sentence: "Unit 1162 is not a quartermaster, so 100 SILV stay with this unit.",
          silverWorking: "refused"
        }
      ]
    })
  },
  // Why a capped unit's month costs nothing, in the words the designer agreed (`ah-jzs9`). Last,
  // where the Silver popup has always said it.
  {
    id: "no-study-fee",
    when: ({ silver }) => silver.noStudyFee !== null,
    say: ({ silver }) => noStudyFeeSentence(silver.noStudyFee!),
    example: () => ({
      unit: aReportUnit(),
      silver: aUnitSilver({
        held: 900,
        atMonthEnd: 900,
        noStudyFee: { skillName: "combat", ceilingLevel: 5, limitingRaces: [] }
      }),
      warned: false,
      countUpkeep: true
    })
  }
];

/** The shipments the core marks as refused, in document order (`ah-kjy47`). */
function refusedShipments(
  shipments: readonly TransportTargetIssue[] | undefined
): TransportTargetIssue[] {
  return (shipments ?? [])
    .filter((issue) => issue.silverWorking === "refused")
    .sort((left, right) => left.orderIndex - right.orderIndex);
}

/** Why a capped unit's month costs nothing (`ah-jzs9`). */
function noStudyFeeSentence(reason: NoStudyFee): string {
  return reason.limitingRaces.length > 0
    ? `No study fee: no ${andList(reason.limitingRaces.map((race) => race.name))} may take ${reason.skillName} past level ${reason.ceilingLevel}, so this month costs nothing.`
    : `No study fee: ${reason.skillName} stops at level ${reason.ceilingLevel} for this unit, so this month costs nothing.`;
}

/** Whether one cause was drawn with no order of this unit's behind any of it. */
function hasOrderlessGroup(groups: readonly SilverCauseGroup[], cause: string): boolean {
  const group = groups.find((candidate) => candidate.cause === cause);
  return group !== undefined && group.entries.every((entry) => entry.line === null);
}

/**
 * One cause's line: every `SilverChange` with that cause, merged (decision **V2**). `took-unshown`
 * merges into `took`.
 */
export type SilverCauseGroup = {
  cause: string;
  /** Summed, signed. */
  amount: number;
  /** The `SilverChange` entries behind it, in the order `UnitSilver.changes` carried them. */
  entries: SilverChange[];
};

/**
 * What one cause's line is called, for every cause a group can carry. `took-unshown` never keys a
 * group, since `silverCauseGroups` folds it into `took`; a new core cause fails to compile here.
 */
export const SILVER_CAUSE_LABELS: Readonly<Record<Exclude<SilverChangeCause, "took-unshown">, string>> = {
  taxed: "taxed",
  pillaged: "pillaged",
  claimed: "claimed",
  sold: "sold",
  "cast-earned": "earned by casting",
  worked: "worked",
  entertained: "entertained",
  "was-given": "was given",
  received: "received",
  took: "took",
  bought: "bought",
  studied: "studied",
  "cast-spent": "paid to cast",
  "production-spent": "spent producing",
  "gave-away": "gave away",
  exchanged: "exchanged",
  sent: "sent",
  discarded: "given to nobody",
  lent: "lent",
  "was-taken": "was taken",
  "was-lent": "was lent",
  "was-lent-for-upkeep": "was lent for upkeep",
  "lent-for-upkeep": "lent for upkeep",
  shipped: "shipped",
  "gift-reverted": "reverted"
};

/**
 * What one cause's line is called.
 *
 * `SilverChangeCause` is generated, so the core may ship a cause this package has not been taught:
 * the fallback is what keeps it a readable line rather than nothing at all.
 */
export function silverCauseLabel(cause: string): string {
  return (SILVER_CAUSE_LABELS as Readonly<Record<string, string>>)[cause] ?? cause.replaceAll("-", " ");
}

/**
 * The causes that moved this unit's silver, one group per cause, except gifts and shipments
 * received, which are grouped by sender, and exchanges, grouped by partner and direction. Each group stays in the position of its first entry - the turn's own order, because
 * `UnitSilver.changes` is in it.
 *
 * `took` and `took-unshown` merge into one group, keyed `took`: they are one event to a reader, and
 * which sources the report does not show is said in the clause instead.
 */
export function silverCauseGroups(changes: readonly SilverChange[]): SilverCauseGroup[] {
  const groups: SilverCauseGroup[] = [];
  const byCause = new Map<string, Map<string, SilverCauseGroup>>();
  for (const change of changes) {
    const key = change.cause === "took-unshown" ? "took" : change.cause;
    // A gift or a shipment received is a line per sender, so two senders never read as one. An
    // exchange is a line per partner and direction: its cause is signed, so two exchanges the
    // other way round would otherwise net out of sight (review finding 1 on PR #1688).
    const source =
      key === "was-given" || key === "received"
        ? (change.other ?? "")
        : key === "exchanged"
          ? `${change.amount < 0 ? "-" : "+"}${change.other ?? ""}`
          : "";
    let bySource = byCause.get(key);
    if (!bySource) {
      bySource = new Map();
      byCause.set(key, bySource);
    }
    const existing = bySource.get(source);
    if (existing) {
      existing.amount += change.amount;
      existing.entries.push(change);
      continue;
    }
    const group: SilverCauseGroup = { cause: key, amount: change.amount, entries: [change] };
    bySource.set(source, group);
    groups.push(group);
  }
  // A cause whose entries cancel moved nothing a reader can act on, and `signed(0)` would draw a
  // `-0` in the down ink.
  return groups.filter((group) => group.amount !== 0);
}

/**
 * Every note whose `when` holds and that `drawn` does not restate, in `SILVER_NOTES` order, one
 * entry per line: a `say` containing a newline becomes several entries. `drawn` defaults to none,
 * since a surface with no cause lines restates nothing. A fresh array the caller may mutate.
 */
export function silverNoteLines(
  facts: SilverFacts,
  drawn: readonly SilverCauseGroup[] = [],
  omit: readonly string[] = []
): string[] {
  // `omit`: notes a surface already says elsewhere - the Silver popup's red first line restates
  // `cannot-pay` (`ah-ottr`).
  return SILVER_NOTES.filter((note) => !omit.includes(note.id))
    .filter((note) => !(note.restatedBy?.(drawn) ?? false))
    .filter((note) => note.when(facts))
    .flatMap((note) => note.say(facts).split("\n"));
}
