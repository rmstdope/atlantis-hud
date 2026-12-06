//! One call that answers everything the interface needs about a proposed move.
//!
//! The adapters are deliberately thin over this: both the Tauri command and the wasm binding call
//! straight into it, so the desktop and the browser cannot drift into planning differently.
//!
//! The report arrives as text rather than as a parsed model, which is what keeps the calls
//! stateless: there is no session to open and none to invalidate when a new turn is imported. The
//! text is also the key the [`ReportCache`] the caller passes in remembers its last answer under,
//! so asking the same question twice costs the parse once. See [`crate::cache`].

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::cache::ReportCache;

/// Everything the planner has to say about one proposed move.
///
/// Carries either a route or the reason there is none, never both. The two are separate fields
/// rather than a tagged union because the wire contract is consumed by TypeScript, where a plain
/// optional reads more naturally than a discriminated one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RoutePlanResponse {
    /// The route, when one was found.
    pub plan: Option<crate::movement::plan::RoutePlan>,
    /// Why there is none, when there is not.
    pub problem: Option<crate::movement::plan::RouteProblem>,
    /// What stands along it. Present only alongside a route.
    pub risk: Option<crate::movement::risk::RouteRisk>,
    /// Whether the ruleset describes movement completely.
    ///
    /// False while a gap is open - weather, today - which makes the cost a lower bound. Carried so
    /// a caller can say so; whether it does is the caller's business.
    pub fully_modelled: bool,
}

/// Plans over the current report alone.
///
/// Kept for callers that genuinely have no memory to offer - tests, mostly. Anything with a game
/// behind it should use [`plan_for_remembered_report`], because a single report cannot support a
/// route longer than one step.
///
/// # Errors
///
/// Returns an error only when the ruleset itself cannot be used. A route that cannot be planned is
/// a successful answer carrying a reason, not a failure.
pub fn plan_for_report(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    unit_id: &str,
    destination: &str,
) -> Result<RoutePlanResponse, String> {
    plan_for_remembered_report(cache, ruleset_json, raw_report, "[]", unit_id, destination)
}

/// The same, over a map accumulated across turns.
///
/// `remembered_json` is a JSON array of regions the faction saw in earlier turns, each with the
/// turn it was seen in. They bring their own exits, which is what lets a route be longer than one
/// step: a single report describes its neighbours but not *their* neighbours, so the graph
/// otherwise stops at the fringe.
///
/// # Errors
///
/// As [`plan_for_report`], plus an error when the remembered regions cannot be read.
pub fn plan_for_remembered_report(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    unit_id: &str,
    destination: &str,
) -> Result<RoutePlanResponse, String> {
    plan_on_map(
        cache,
        ruleset_json,
        raw_report,
        remembered_json,
        unit_id,
        destination,
        "",
        "",
    )
}

/// The same, over a map whose shape the game knows.
///
/// `map_json` is the game's own `{"width":..,"height":..,"wrapX":..,"wrapY":..}`, or empty for a
/// game that never recorded one. It is what lets a route into unexplored country cross the wrap
/// seam correctly instead of walking off the map; empty leaves the arithmetic exactly as it was.
///
/// Separate from [`plan_for_remembered_report`] rather than an extra parameter on it, because the
/// shape is a fact only a shell with a game open can supply - every other caller, the tests
/// included, genuinely has none, and would have nothing to say but "no map".
///
/// `carrying_json` is empty, or a JSON object of item tag to how many the unit will hold when it
/// moves - `{"HORS":40}` - for a caller planning for the unit as this month's GIVE and TAKE leave
/// it, which run before movement (`rules/sequenceofevents`). A tag it names replaces the report's
/// amount for that tag, zero dropping it; every other tag stays as the report shows it. The panel
/// passes none; an assistant asking about a unit it is about to load passes one (`ah-a97xg.3`).
///
/// # Errors
///
/// As [`plan_for_remembered_report`], plus an error when the map shape or the carried items
/// cannot be read.
#[allow(clippy::too_many_arguments)]
pub fn plan_on_map(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    unit_id: &str,
    destination: &str,
    map_json: &str,
    carrying_json: &str,
) -> Result<RoutePlanResponse, String> {
    use crate::movement::graph::MapKnowledge;
    use crate::movement::plan::{plan_route, RouteProblem};
    use crate::movement::risk::assess_route_for_mode;

    let ruleset = cache
        .ruleset(ruleset_json)
        .map_err(|error| error.to_string())?;
    let destination = parse_hex_id(destination)
        .ok_or_else(|| format!("{destination} is not a hex identifier such as 1:7,53"))?;

    // Classified first, because the risk heuristic weighs men and a unit's men are only exact once
    // the catalogue has been consulted.
    let remembered: Vec<crate::movement::graph::RememberedRegion> =
        serde_json::from_str(remembered_json)
            .map_err(|error| format!("remembered regions could not be read: {error}"))?;

    let carrying = parse_carrying(carrying_json)?;
    let geometry = crate::movement::graph::geometry_from_json(map_json)?;
    let report = cache.classified(raw_report, ruleset_json);
    let map = MapKnowledge::from_remembered(&report, &remembered).with_geometry(geometry);

    let Some(unit) = report.units().find(|unit| unit.unit_id == unit_id).cloned() else {
        return Ok(RoutePlanResponse {
            plan: None,
            problem: Some(RouteProblem::OriginUnknown),
            risk: None,
            fully_modelled: ruleset.is_fully_modelled(),
        });
    };
    let unit = match &carrying {
        Some(carrying) => loaded_with(unit, carrying, &ruleset),
        None => unit,
    };

    Ok(match plan_route(&map, &ruleset, &unit, destination) {
        Ok(plan) => {
            let hexes: Vec<_> = plan.steps.iter().map(|step| step.to).collect();
            let risk = assess_route_for_mode(&map, &ruleset, &hexes, &unit, Some(plan.mode));
            RoutePlanResponse {
                plan: Some(plan),
                problem: None,
                risk: Some(risk),
                fully_modelled: ruleset.is_fully_modelled(),
            }
        }
        Err(problem) => RoutePlanResponse {
            plan: None,
            problem: Some(problem),
            risk: None,
            fully_modelled: ruleset.is_fully_modelled(),
        },
    })
}

/// Where a unit's written MOVE order takes it, or nothing when it has none.
///
/// Nothing here is a refusal by design: an order that cannot be traced is an absent path, not a
/// problem to describe, because the map simply draws nothing. Contrast [`RoutePlanResponse`],
/// where the player asked a question and deserves the reason there is no answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveOrderTraceResponse {
    /// The traced path, absent when the unit has no readable movement order, is unknown to the
    /// report, or stands in a hex the map has never heard of.
    pub path: Option<crate::movement::trace::TracedPath>,
}

/// Everything one trace of a unit's written movement reads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TraceMoveOrdersRequest {
    pub ruleset_json: String,
    pub raw_report: String,
    pub remembered_json: String,
    /// The unit whose movement is traced, as its row names it (`ah-0ial`).
    pub unit: crate::unit_ref::UnitRef,
    /// The whole document, not one unit's block: a passenger's route is the hull's.
    pub orders_document: String,
    /// The map's shape, or `""` for a game that never recorded one.
    pub map_json: String,
    /// Every inner passage the faction has proved the far side of, as JSON. `""` for none.
    pub passages_json: String,
}

/// Traces the MOVE or ADVANCE order in a unit's written orders across the remembered map.
///
/// `orders_document` is the **whole** orders document as the editor holds it, not one unit's block:
/// a unit standing aboard a ship writes no order of its own and goes where the hull goes, so the
/// order this unit travels by may be another unit's. [`crate::movement::fleet::steps_followed_by`]
/// settles which, for this reader and the units-in-hex preview alike.
///
/// A unit's movement lines chain into one route (`rules/move`: "Multiple MOVE orders given by one
/// unit will chain together."), a different month-long order starts a new one, and `TURN` blocks
/// are skipped. [`OrderedUnits`] holds the rest.
///
/// # Errors
///
/// As [`plan_for_remembered_report`]: only an unusable ruleset or unreadable memory is an error.
/// An order that cannot be traced is a successful answer carrying no path.
pub fn trace_orders_for_remembered_report(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    unit_id: &str,
    orders_document: &str,
) -> Result<MoveOrderTraceResponse, String> {
    trace_orders(
        cache,
        ruleset_json,
        raw_report,
        remembered_json,
        unit_id,
        None,
        orders_document,
        "",
        "",
    )
}

/// The same, over a map whose shape the game knows.
///
/// `map_json` as [`plan_on_map`]: the game's own dimensions, or empty for a game that never
/// recorded any, in which case the trace is drawn exactly as it was before the app asked.
///
/// # Errors
///
/// As [`trace_orders_for_remembered_report`], plus an error when the map shape or the passages the
/// faction has proved cannot be read.
///
/// Traces `unit`'s written movement. The unit's hex is `unit.set_out_hex()`: the hex it stands in,
/// or, for a row that only arrives in the hex on screen, the hex it arrives from. A unit this
/// month's `FORM` creates is known only by `new-<alias>`, which is unique inside the hex it was
/// formed in and not across a report (`rules/form`), so it is found by that hex and its number, and
/// a hex that forms no such unit traces nothing. A unit the report prints is found by number alone.
pub fn trace_orders_on_map(
    cache: &mut ReportCache,
    request: &TraceMoveOrdersRequest,
) -> Result<MoveOrderTraceResponse, String> {
    trace_orders(
        cache,
        &request.ruleset_json,
        &request.raw_report,
        &request.remembered_json,
        &request.unit.unit_id,
        Some(request.unit.set_out_hex()),
        &request.orders_document,
        &request.map_json,
        &request.passages_json,
    )
}

/// Both traces: `formed_in` is the hex a `FORM`ed unit was formed in, `None` when it is unknown.
#[allow(clippy::too_many_arguments)]
fn trace_orders(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    unit_id: &str,
    formed_in: Option<&str>,
    orders_document: &str,
    map_json: &str,
    passages_json: &str,
) -> Result<MoveOrderTraceResponse, String> {
    use crate::movement::fleet::{course_followed, OrderedUnits};
    use crate::movement::graph::MapKnowledge;
    use crate::movement::trace::trace_move;
    use crate::orders::blocks::OrderedUnitKey;

    let ruleset = cache
        .ruleset(ruleset_json)
        .map_err(|error| error.to_string())?;
    let remembered: Vec<crate::movement::graph::RememberedRegion> =
        serde_json::from_str(remembered_json)
            .map_err(|error| format!("remembered regions could not be read: {error}"))?;

    let report = cache.classified(raw_report, ruleset_json);

    // Settled whatever unit is traced: the traced unit's own TEACH, or its hull captain's, may
    // replace the movement it would follow, and a guard that guessed which could reach it was
    // itself a review finding of `ah-0x6x` (`ah-y1yr`). Costs nothing when no block waits.
    let ordered = OrderedUnits::of_month(&report, orders_document, Some(ruleset.as_ref()));
    let formed;
    // The game refuses an overloaded walker its MOVE outright (`rules/movement_normal`), so the
    // map draws no route for it, agreeing with the `unit-overloaded` warning and the units list
    // (`ah-586v`, the navigator's choice over a dotted line). A fleet kept in port, overloaded or
    // short of sailors, is drawn the same way (`rules/movement_sailing`, `ah-zbtx`).
    let mut refused_movement = false;
    let (unit, own, own_is_sail) =
        match report.units().find(|unit| unit.unit_id == unit_id).cloned() {
            Some(unit) => (
                unit,
                ordered.steps_for(&OrderedUnitKey::shown(unit_id)),
                ordered.sails_a_course(&OrderedUnitKey::shown(unit_id)),
            ),
            // A unit the report does not carry is either a `FORM`ed unit's synthetic id or a
            // number that names nothing. The first can still be traced, from the row this month's
            // orders make of it - and it must be the settled row, not `formed_unit`'s empty shell,
            // because the men and goods its block is given are what give it a speed to time the
            // journey by (`ah-4hux`). It is found by its hex as well as its number, and its own
            // movement is the settled row's, since `new-<alias>` is unique only inside a hex
            // (`ah-5nqc`).
            None => match crate::orders::effects::formed_unit_as_ordered(
                &report,
                &ruleset,
                orders_document,
                formed_in,
                unit_id,
            ) {
                Some(found) => {
                    formed = found;
                    refused_movement = formed.refused_movement;
                    (
                        formed.unit.clone(),
                        formed.move_steps.as_deref(),
                        formed.sails,
                    )
                }
                None => return Ok(MoveOrderTraceResponse { path: None }),
            },
        };
    // A formed unit aboard can own the hull the traced unit follows (`ah-877p`); settled only
    // when the trace reaches a hull.
    let formed_crews = || {
        crate::orders::effects::formed_crews_of_month(&report, &ruleset, orders_document, &ordered)
    };
    let Some(steps) = course_followed(
        &report,
        &ruleset,
        &ordered,
        formed_crews,
        &unit,
        own,
        own_is_sail,
    ) else {
        return Ok(MoveOrderTraceResponse { path: None });
    };
    // A unit the report prints is timed at the speed it has when it moves, after this month's
    // GIVE, TAKE and market (`rules/sequenceofevents`) - the settled row's, as a formed unit's
    // already is. Its printed Weight and Capacity were written before any of them: timed from
    // those, a unit given its horses this month was drawn walking beside a row that said Riding.
    let mut unit = unit;
    if !unit
        .unit_id
        .starts_with(crate::orders::effects::FORMED_ID_PREFIX)
    {
        if let Some(settled) = crate::orders::effects::settled_movement(
            &report,
            &ruleset,
            orders_document,
            &ordered,
            unit_id,
        ) {
            refused_movement = settled.refused_movement;
            if let Some(movement) = settled.movement {
                unit.movement = Some(movement);
            }
        }
    }

    let map = MapKnowledge::from_remembered(&report, &remembered)
        .with_geometry(crate::movement::graph::geometry_from_json(map_json)?)
        .with_passages(crate::movement::passages::known_passages_from_json(
            passages_json,
        )?);
    let path = if refused_movement {
        None
    } else {
        trace_move(&map, &ruleset, &unit, steps, Some(&ordered))
    };
    Ok(MoveOrderTraceResponse { path })
}

/// Parses a report and counts each unit's men against the catalogue.
///
/// The plain parser cannot do this: telling men from equipment needs an item reference, and a
/// report carries none. Without it every unit reads as an estimate, including the great majority
/// holding a single race where the leading-group figure is exactly right.
///
/// An empty or unusable ruleset leaves the report exactly as parsed, estimates and all. Refusing to
/// show a report because a ruleset would not load would trade something that works for something
/// that does not.
///
/// The answer is shared rather than owned, because the planner reads the same model on the very
/// next gesture and copying four hundred and fifty units to hand it over would cost more than the
/// search it feeds.
#[must_use]
pub fn parse_and_classify(
    cache: &mut ReportCache,
    raw_report: &str,
    ruleset_json: &str,
) -> Arc<crate::report::ParsedReport> {
    cache.classified(raw_report, ruleset_json)
}

/// The carried items `plan_on_map` reads, by upper-cased tag, or `None` for none.
fn parse_carrying(
    carrying_json: &str,
) -> Result<Option<std::collections::BTreeMap<String, i64>>, String> {
    if carrying_json.trim().is_empty() {
        return Ok(None);
    }
    let named: std::collections::BTreeMap<String, i64> = serde_json::from_str(carrying_json)
        .map_err(|error| format!("carrying could not be read: {error}"))?;
    Ok(Some(
        named
            .into_iter()
            .map(|(tag, amount)| (tag.to_ascii_uppercase(), amount.max(0)))
            .collect(),
    ))
}

/// `unit` holding `carrying` in place of the report's amounts for the tags it names, weighed and
/// classified by the one rule the overload check and the preview read
/// (`movement::mode::carrying_after_transfers`). When the ruleset cannot weigh the holding the
/// unit's movement is cleared rather than left at the report's load, and so it is when nobody is
/// left in the unit, so the planner says the movement is unstated instead of planning a load the
/// unit will not carry.
fn loaded_with(
    unit: crate::report::model::ReportUnit,
    carrying: &std::collections::BTreeMap<String, i64>,
    ruleset: &crate::movement::rules::Ruleset,
) -> crate::report::model::ReportUnit {
    use crate::movement::mode::{carrying_after_transfers, movement_for_carrying};
    use crate::report::model::{ItemAmount, SwimCapacity};

    let mut items: Vec<ItemAmount> = unit
        .items
        .iter()
        .filter(|item| !carrying.contains_key(&item.tag.to_ascii_uppercase()))
        .cloned()
        .collect();
    for (tag, amount) in carrying {
        if *amount > 0 {
            let name = ruleset
                .find_item(tag)
                .map_or_else(|| tag.clone(), |item| item.name.clone());
            items.push(ItemAmount::new(*amount, &name, tag));
        }
    }
    let stepping_off: Vec<(&str, i64)> = items
        .iter()
        .map(|item| (item.tag.as_str(), item.amount))
        .collect();
    let load = carrying_after_transfers(unit.weight, &unit.items, &stepping_off, Some(ruleset));
    // Nobody left in the unit means no movement, as the preview's re-load says (`orders::effects`).
    let people = items.iter().any(|item| {
        item.amount > 0
            && ruleset
                .find_item(&item.tag)
                .is_some_and(|item| item.kind == crate::movement::rules::ItemKind::Man)
    });
    let mut movement = movement_for_carrying(load).filter(|_| people);
    if ruleset.swimming().is_none() {
        if let Some(movement) = movement.as_mut() {
            movement.swim = SwimCapacity::Absent;
        }
    }
    crate::report::model::ReportUnit {
        items,
        weight: load.weight.filter(|_| movement.is_some()),
        movement,
        capacity: None,
        ..unit
    }
}

/// Reads `1:7,53`, the way the game writes a hex and the way a region id is stored.
fn parse_hex_id(text: &str) -> Option<crate::report::model::Coordinate> {
    let (level, rest) = text.split_once(':')?;
    let (x, y) = rest.split_once(',')?;
    Some(crate::report::model::Coordinate {
        x: x.trim().parse().ok()?,
        y: y.trim().parse().ok()?,
        z: level.trim().parse().ok()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_trace_request_reads_the_keys_typescript_writes() {
        let request: TraceMoveOrdersRequest = serde_json::from_str(
            r#"{"rulesetJson":"r","rawReport":"p","rememberedJson":"[]",
                "unit":{"regionId":"1:1,1","unitId":"900","arrivingFrom":null},
                "ordersDocument":"o","mapJson":"m","passagesJson":"s"}"#,
        )
        .expect("reads");
        assert_eq!(
            request,
            TraceMoveOrdersRequest {
                ruleset_json: "r".into(),
                raw_report: "p".into(),
                remembered_json: "[]".into(),
                unit: crate::unit_ref::UnitRef {
                    region_id: "1:1,1".into(),
                    unit_id: "900".into(),
                    arriving_from: None,
                },
                orders_document: "o".into(),
                map_json: "m".into(),
                passages_json: "s".into(),
            }
        );
    }

    /// `ah-877p` (gh-1491): the builder LEAVEs Wavecrest [329] on the coast and a unit formed
    /// ashore this month ENTERs it and sails. The engine's owner is the first unit aboard when the
    /// fleet moves (`Object::GetOwner`), after every LEAVE and ENTER (`rules/sequenceofevents`), so
    /// the map draws the new unit's voyage.
    #[test]
    fn the_map_draws_a_formed_unit_sailing_a_hull_its_builder_left() {
        let mut report = String::from("Foo (1) Report\n\nplain (1,1) in Shire.\n\n");
        report.push_str("Exits:\n  Southeast : ocean (2,2) in Sea.\n\n");
        // A level-4 sailor, so the new unit alone is the four sailing levels a Longship needs: short
        // of them the fleet "will not go anywhere" (`rules/movement_sailing`, `ah-zbtx`).
        report.push_str(
            "* Ashore (903), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: sailing [SAIL] 4 (300).\n",
        );
        report.push_str("+ Wavecrest [329] : Longship; Load: 50/150; Sailors: 4/4; MaxSpeed: 4.\n");
        report.push_str(
            "  * Builders (900), Foo (1), leader [LEAD], sharing, centaur [CTAU]. Weight: 50. \
             Capacity: 0/70/70/0. Skills: sailing [SAIL] 2 (90).\n",
        );
        report.push_str("\nocean (2,2) in Sea.\n\nExits:\n  Northwest : plain (1,1) in Shire.\n");
        let trace = |orders: &str, unit_id: &str| {
            trace_orders_for_remembered_report(
                &mut ReportCache::new(),
                RULESET,
                &report,
                "[]",
                unit_id,
                orders,
            )
            .expect("the ruleset loads")
            .path
        };
        let orders = "unit 900\nLEAVE\n\
                      unit 903\nFORM 1\nENTER 329\nSAIL SE\nEND\nGIVE NEW 1 1 LEAD\n";
        let voyage = trace(orders, "new-1").expect("the new unit owns the hull and sails it");
        assert_eq!(
            voyage.steps.last().map(|step| step.to.id()),
            Some("1:2,2".to_string())
        );

        // Given nobody, new 1 is deleted before the fleet moves (`Game::DeleteEmptyUnits`): new 2,
        // given the leader, owns the hull and its bare SAIL sets no course, so nothing is drawn.
        let orders = "unit 900\nLEAVE\n\
                      unit 903\nFORM 1\nENTER 329\nSAIL SE\nEND\n\
                      FORM 2\nENTER 329\nSAIL\nEND\nGIVE NEW 2 1 LEAD\n";
        assert_eq!(trace(orders, "new-2"), None);
    }

    const TURN_71: &str = atlantis_hud_fixtures::G7_F95_T71.text;
    const RULESET: &str = atlantis_hud_fixtures::RULESET_JSON;

    #[test]
    fn plans_a_route_and_assesses_what_stands_along_it() {
        // "* Seven of Eight (18642)" walks north from the mountain at (7,53) to the one at (7,51).
        let response =
            plan_for_report(&mut ReportCache::new(), RULESET, TURN_71, "18642", "1:7,51")
                .expect("the ruleset loads");

        let plan = response.plan.expect("a route");
        assert_eq!(plan.total_cost, 2);
        assert_eq!(plan.months.len(), 1);
        assert!(response.problem.is_none());

        let risk = response.risk.expect("an assessment");
        assert_eq!(risk.hexes.len(), 1, "one hex entered, one hex weighed");
    }

    /// A route that cannot be planned is a successful answer carrying a reason, not a failure. The
    /// caller has something to show either way.
    #[test]
    fn a_refusal_comes_back_as_an_answer_rather_than_an_error() {
        // "  Northeast : ocean (8,52)" - not walkable.
        let response =
            plan_for_report(&mut ReportCache::new(), RULESET, TURN_71, "18642", "1:8,52")
                .expect("the ruleset loads");

        assert!(response.plan.is_none());
        assert!(response.risk.is_none());
        assert!(matches!(
            response.problem,
            Some(crate::movement::plan::RouteProblem::DestinationNeedsShip { .. })
        ));
    }

    #[test]
    fn a_unit_the_report_does_not_carry_is_reported_rather_than_panicking() {
        let response = plan_for_report(
            &mut ReportCache::new(),
            RULESET,
            TURN_71,
            "no-such-unit",
            "1:7,51",
        )
        .expect("still answers");

        assert!(response.plan.is_none());
        assert!(response.problem.is_some());
    }

    /// The one genuine error: a ruleset the core cannot use at all. Everything else is an answer.
    #[test]
    fn an_unusable_ruleset_is_an_error() {
        let error = plan_for_report(&mut ReportCache::new(), "{}", TURN_71, "18642", "1:7,51")
            .expect_err("should fail");
        assert!(error.contains("ruleset"), "message was: {error}");
    }

    #[test]
    fn a_destination_that_is_not_a_hex_identifier_is_refused_by_name() {
        let error = plan_for_report(
            &mut ReportCache::new(),
            RULESET,
            TURN_71,
            "18642",
            "over there",
        )
        .expect_err("should fail");
        assert!(error.contains("hex identifier"), "message was: {error}");
    }

    /// The weather gap travels with the answer, so a caller can qualify the total if it chooses.
    #[test]
    fn the_answer_says_whether_the_ruleset_describes_movement_completely() {
        let response =
            plan_for_report(&mut ReportCache::new(), RULESET, TURN_71, "18642", "1:7,51")
                .expect("the ruleset loads");

        assert!(
            !response.fully_modelled,
            "weather is unmodelled, so the cost is a lower bound"
        );
    }

    /// The parse the file-open made has to be the parse the planner searches over.
    ///
    /// This is the whole point of #28: planning took the report as text and re-parsed four
    /// thousand lines before every search, on a user gesture. The search itself is microseconds
    /// over 57 hexes.
    ///
    /// Note what this can and cannot show. `parses()` counts what the cache was asked to read, so
    /// it pins that the planner did not make the cache parse twice - but a planner that ignored the
    /// cache entirely and parsed the text itself would leave the count at one and pass here. That
    /// case is what `a_second_route_over_the_same_turn_parses_nothing` exists to catch, by
    /// asserting the planner asked the cache at all.
    #[test]
    fn planning_does_not_make_the_cache_read_the_report_twice() {
        let mut cache = ReportCache::new();

        let shown = parse_and_classify(&mut cache, TURN_71, RULESET);
        let response = plan_for_report(&mut cache, RULESET, TURN_71, "18642", "1:7,51")
            .expect("the ruleset loads");

        assert!(response.plan.is_some(), "and it still plans the route");
        assert!(shown.units().any(|unit| !unit.men_estimated));
        assert_eq!(
            cache.parses(),
            1,
            "the planner made the cache re-read the report"
        );
    }

    /// Picking a second destination is the same turn asked a different question.
    ///
    /// The first assertion is the one that catches a planner which stopped consulting the cache:
    /// nothing else in the suite notices, because parsing the same text again produces an
    /// identical model and no answer changes.
    #[test]
    fn a_second_route_over_the_same_turn_parses_nothing() {
        let mut cache = ReportCache::new();

        plan_for_report(&mut cache, RULESET, TURN_71, "18642", "1:7,51")
            .expect("the ruleset loads");
        plan_for_report(&mut cache, RULESET, TURN_71, "18642", "1:8,52")
            .expect("the ruleset loads");

        assert_ne!(
            cache.parses(),
            0,
            "the planner never asked the cache for the report"
        );
        assert_eq!(cache.parses(), 1, "the second route re-read the report");
    }

    #[test]
    fn reads_a_hex_identifier_the_way_the_game_writes_one() {
        assert_eq!(
            parse_hex_id("1:7,53"),
            Some(crate::report::model::Coordinate { x: 7, y: 53, z: 1 })
        );
        assert_eq!(
            parse_hex_id("2:-3,4"),
            Some(crate::report::model::Coordinate { x: -3, y: 4, z: 2 })
        );
        for bad in ["", "7,53", "1:7", "x:7,53", "1:7,53,9"] {
            assert_eq!(parse_hex_id(bad), None, "{bad} should be refused");
        }
    }
}

#[cfg(test)]
mod remembered_tests {
    use super::*;

    const RULESET: &str = atlantis_hud_fixtures::RULESET_JSON;
    const TURN_71: &str = atlantis_hud_fixtures::G7_F95_T71.text;

    /// The payoff for remembering the map: a route with more than one step in it.
    ///
    /// One report describes a hex and names its neighbours, but the neighbours describe nothing, so
    /// every route is a single step. Three turns of memory make a corridor a unit can actually walk.
    #[test]
    fn a_remembered_map_carries_a_route_a_single_report_could_not() {
        let region = |terrain: &str, x: i32, y: i32, exits: &str| {
            format!("{terrain} ({x},{y}) in Nowhere, 10 peasants (orcs), $5.\n\nExits:\n{exits}\n")
        };

        // The turn the unit is standing in.
        let current = format!(
            "Foo (1) Report\n\n{}\n* Walker (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n",
            region("plain", 1, 1, "  Southeast : plain (2,2) in Nowhere.")
        );

        // Two hexes remembered from earlier turns, each bringing its own exits.
        let remembered = format!(
            "[{{\"region\":{},\"lastSeenTurn\":40}},{{\"region\":{},\"lastSeenTurn\":41}}]",
            serde_json::to_string(
                &crate::report::parse_report_full(&format!(
                    "Foo (1) Report\n\n{}",
                    region(
                        "plain",
                        2,
                        2,
                        "  Northwest : plain (1,1) in Nowhere.\n  Southeast : plain (3,3) in Nowhere."
                    )
                ))
                .regions[0]
            )
            .expect("serializes"),
            serde_json::to_string(
                &crate::report::parse_report_full(&format!(
                    "Foo (1) Report\n\n{}",
                    region("plain", 3, 3, "  Northwest : plain (2,2) in Nowhere.")
                ))
                .regions[0]
            )
            .expect("serializes")
        );

        // Without memory, the far end is a name with nothing described between here and there, so
        // the only route to it is guesswork.
        let alone = plan_for_report(&mut ReportCache::new(), RULESET, &current, "900", "1:3,3")
            .expect("the ruleset loads");
        let guessed = alone.plan.expect("the fog is crossed by estimate");
        assert!(
            guessed.steps.iter().any(|step| step.estimated),
            "one report cannot describe that far, so part of the route is invented"
        );

        let together = plan_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &current,
            &remembered,
            "900",
            "1:3,3",
        )
        .expect("the ruleset loads");
        let plan = together.plan.expect("a route across remembered ground");
        assert_eq!(plan.steps.len(), 2);
        assert_eq!(plan.total_cost, 2);
        assert_eq!(plan.months.len(), 1, "two plains at two points a month");
        assert!(
            plan.steps.iter().all(|step| !step.estimated),
            "remembered ground is described, so nothing along it is guessed at"
        );
    }

    /// Unreadable memory is an error rather than a silently smaller map: a route planned over half
    /// a map, presented as though it were the whole one, is exactly the wrong kind of answer.
    #[test]
    fn memory_that_cannot_be_read_is_refused_rather_than_ignored() {
        let error = plan_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            "Foo (1) Report\n",
            "not json",
            "900",
            "1:1,1",
        )
        .expect_err("should refuse");

        assert!(error.contains("remembered regions"), "message was: {error}");
    }

    #[test]
    fn no_memory_at_all_is_simply_one_report() {
        let response = plan_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            TURN_71,
            "[]",
            "18642",
            "1:7,51",
        )
        .expect("the ruleset loads");

        assert_eq!(response.plan.expect("a route").total_cost, 2);
    }
}

#[cfg(test)]
mod reaches_the_planner_tests {
    use super::*;

    const RULESET: &str = atlantis_hud_fixtures::RULESET_JSON;

    /// The defect this pins: the command that the interface calls must plan over the remembered map,
    /// not over the current report alone.
    ///
    /// Both adapters delegate here, and this hardcoded an empty memory for a while, so importing a
    /// second turn grew the drawn map and left the planner's graph exactly as it was. Every route
    /// stayed one step long however many turns were imported.
    #[test]
    fn the_command_plans_over_the_memory_it_is_given() {
        let corridor = |terrain: &str, x: i32, y: i32, exits: &str| {
            format!("{terrain} ({x},{y}) in Nowhere, 10 peasants (orcs), $5.\n\nExits:\n{exits}\n")
        };

        let current = format!(
            "Foo (1) Report\n\n{}\n* Walker (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n",
            corridor("plain", 1, 1, "  Southeast : plain (2,2) in Nowhere.")
        );

        let far_side = crate::report::parse_report_full(&format!(
            "Foo (1) Report\n\n{}",
            corridor(
                "plain",
                2,
                2,
                "  Northwest : plain (1,1) in Nowhere.\n  Southeast : plain (3,3) in Nowhere."
            )
        ));
        let remembered = format!(
            "[{{\"region\":{},\"lastSeenTurn\":40}}]",
            serde_json::to_string(&far_side.regions[0]).expect("serializes")
        );

        // With nothing remembered the far hex can only be guessed at, which is the single-report
        // ceiling.
        let alone = plan_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &current,
            "[]",
            "900",
            "1:3,3",
        )
        .expect("the ruleset loads");
        assert!(
            alone
                .plan
                .expect("the fog is crossed by estimate")
                .steps
                .iter()
                .any(|step| step.estimated),
            "one report cannot describe that far"
        );

        // With the memory the interface actually holds, it is reachable.
        let together = plan_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &current,
            &remembered,
            "900",
            "1:3,3",
        )
        .expect("the ruleset loads");
        let plan = together.plan.expect("a route across remembered ground");
        assert_eq!(plan.steps.len(), 2);
        assert!(
            plan.steps.iter().all(|step| !step.estimated),
            "the memory describes the way, so nothing along it is guessed at"
        );
    }

    /// Plain, then three tundra hexes running southeast. `units` stand in the plain.
    fn tundra_corridor(units: &str) -> String {
        let terrains = ["plain", "tundra", "tundra", "tundra"];
        let mut text = String::from("Foo (1) Report\n\n");
        for (index, terrain) in terrains.iter().enumerate() {
            let at = 1 + i32::try_from(index).expect("four hexes");
            text.push_str(&format!(
                "{terrain} ({at},{at}) in Nowhere, 10 peasants (orcs), $5.\n\nExits:\n"
            ));
            if index > 0 {
                text.push_str(&format!(
                    "  Northwest : {} ({},{}) in Nowhere.\n",
                    terrains[index - 1],
                    at - 1,
                    at - 1
                ));
            }
            if index + 1 < terrains.len() {
                text.push_str(&format!(
                    "  Southeast : {} ({},{}) in Nowhere.\n",
                    terrains[index + 1],
                    at + 1,
                    at + 1
                ));
            }
            text.push('\n');
            if index == 0 {
                text.push_str(units);
            }
        }
        text
    }

    /// Archers who hold no horses, and a stable beside them that holds forty. 60 high elves and 60
    /// longbows weigh 660 (`data/HELF`: weight 10; `rules/tableitemweights`: longbow 1); forty
    /// horses carry 800 ridden (`data/HORS`: riding capacity 20), so with them the archers ride.
    const ARCHERS_AND_STABLE: &str = "* Archers (900), Foo (1), behind, 60 high elves [HELF], 60 longbows [LBOW]. Weight: 660. Capacity: 0/0/900/0.\n* Stable (901), Foo (1), 1 high elf [HELF], 40 horses [HORS]. Weight: 2010. Capacity: 0/2800/2815/0.\n";

    fn first_month_steps(raw_report: &str, unit_id: &str, orders: &str) -> usize {
        let path = trace_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            raw_report,
            "[]",
            unit_id,
            orders,
        )
        .expect("the ruleset loads")
        .path
        .expect("a route from the plain");
        path.months.first().expect("a timed route").steps
    }

    /// A unit's movement is weighed as it holds things when it moves, and GIVE runs before
    /// movement (`rules/sequenceofevents`). A riding unit has four movement points and tundra costs
    /// riders two (`rules/movement_normal`): two tundra hexes in the first month. The map once
    /// timed the route from the report's printed Weight and Capacity, before the gift, and drew one
    /// hex a month while the unit's own row said Riding.
    #[test]
    fn horses_given_this_month_carry_the_route_at_a_ride() {
        let report = tundra_corridor(ARCHERS_AND_STABLE);
        let orders = "unit 900\nMOVE SE SE SE\nunit 901\nGIVE 900 40 HORS\n";

        assert_eq!(first_month_steps(&report, "900", orders), 2);
    }

    /// The other way round: a unit that gives its horses away walks, at two movement points, and
    /// a walker spends both on one tundra hex (`rules/movement_normal`).
    #[test]
    fn horses_given_away_this_month_leave_the_route_at_a_walk() {
        let riders = "* Archers (900), Foo (1), behind, 60 high elves [HELF], 60 longbows [LBOW], 40 horses [HORS]. Weight: 2660. Capacity: 0/2800/3700/0.\n* Stable (901), Foo (1), 1 high elf [HELF]. Weight: 10. Capacity: 0/0/15/0.\n";
        let report = tundra_corridor(riders);
        let orders = "unit 900\nGIVE 901 40 HORS\nMOVE SE SE SE\n";

        assert_eq!(first_month_steps(&report, "900", orders), 1);
    }

    fn plan_carrying(raw_report: &str, carrying_json: &str) -> Result<RoutePlanResponse, String> {
        plan_on_map(
            &mut ReportCache::new(),
            RULESET,
            raw_report,
            "[]",
            "900",
            "1:4,4",
            "",
            carrying_json,
        )
    }

    /// An assistant asks for a route as the unit will be loaded once this month's GIVE has run
    /// (`rules/sequenceofevents`: GIVE before movement). Forty horses carry the archers ridden
    /// (`data/HORS`), and a rider spends two of its four points on a tundra hex
    /// (`rules/movement_normal`): two hexes in the first month, where on foot it is one.
    #[test]
    fn a_route_is_planned_for_the_unit_as_loaded_by_what_it_will_carry() {
        let report = tundra_corridor(ARCHERS_AND_STABLE);

        let walking = plan_carrying(&report, "")
            .expect("the ruleset loads")
            .plan
            .expect("a route");
        assert_eq!(walking.mode, crate::movement::rules::MovementMode::Walk);
        assert_eq!(walking.months[0].steps, 1);

        let riding = plan_carrying(&report, r#"{"HORS":40}"#)
            .expect("the ruleset loads")
            .plan
            .expect("a route");
        assert_eq!(riding.mode, crate::movement::rules::MovementMode::Ride);
        assert_eq!(riding.months[0].steps, 2);
        assert!(riding.months.len() < walking.months.len());
    }

    /// Naming a tag replaces the report's amount for it; zero gives it all away.
    #[test]
    fn carrying_none_of_an_item_plans_as_though_it_were_given_away() {
        let riders = "* Archers (900), Foo (1), behind, 60 high elves [HELF], 60 longbows [LBOW], 40 horses [HORS]. Weight: 2660. Capacity: 0/2800/3700/0.\n";
        let report = tundra_corridor(riders);

        let as_reported = plan_carrying(&report, "")
            .expect("loads")
            .plan
            .expect("a route");
        assert_eq!(as_reported.mode, crate::movement::rules::MovementMode::Ride);

        let without = plan_carrying(&report, r#"{"hors":0}"#)
            .expect("loads")
            .plan
            .expect("a route");
        assert_eq!(without.mode, crate::movement::rules::MovementMode::Walk);
    }

    /// A holding the game data cannot weigh is not planned at the report's old load.
    #[test]
    fn carrying_an_item_the_ruleset_cannot_weigh_says_so() {
        let report = tundra_corridor(ARCHERS_AND_STABLE);
        let response = plan_carrying(&report, r#"{"ZZZZ":1}"#).expect("loads");

        assert!(response.plan.is_none());
        assert_eq!(
            response.problem,
            Some(crate::movement::plan::RouteProblem::MobilityUnstated)
        );
    }

    /// A unit left with nobody in it has no movement to plan with, as the preview's own re-load
    /// says (`orders::effects`), rather than a route for an empty unit.
    #[test]
    fn carrying_no_people_says_the_movement_is_unstated() {
        let report = tundra_corridor(ARCHERS_AND_STABLE);
        let response = plan_carrying(&report, r#"{"HELF":0}"#).expect("loads");

        assert!(response.plan.is_none());
        assert_eq!(
            response.problem,
            Some(crate::movement::plan::RouteProblem::MobilityUnstated)
        );
    }

    #[test]
    fn carrying_that_cannot_be_read_is_refused_rather_than_ignored() {
        let report = tundra_corridor(ARCHERS_AND_STABLE);
        let error = plan_carrying(&report, "[1,2]").expect_err("not an object of amounts");
        assert!(error.contains("carrying"), "{error}");
    }

    /// The units-in-hex preview says where a unit ends the month by the same trace, so the gift
    /// carries it two tundra hexes there too, not only on the map.
    #[test]
    fn the_preview_sends_a_unit_given_horses_as_far_as_it_rides() {
        let report = tundra_corridor(ARCHERS_AND_STABLE);
        let orders = "unit 900\nMOVE SE SE SE\nunit 901\nGIVE 900 40 HORS\n";
        let preview = crate::orders::effects::preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            orders,
        )
        .expect("the ruleset loads");
        let json = serde_json::to_value(&preview).expect("serializes");
        let departing = json["regions"]
            .as_array()
            .expect("regions")
            .iter()
            .flat_map(|region| region["units"].as_array().cloned().unwrap_or_default())
            .find(|row| row["unit"]["unitId"] == "900" && row["status"] == "departing")
            .expect("the archers leave the plain");

        assert_eq!(departing["departingTo"], "1:3,3");
    }

    /// The bug ah-048 was filed for: Drones (10594) writes nothing and stands in Raft [235], which
    /// Drones (10575) is sailing southeast out of the plain at (36,44). Asked about the passenger,
    /// the trace draws the voyage the hull is taking it on.
    #[test]
    fn a_passenger_follows_the_fleets_route() {
        const TURN_24: &str = atlantis_hud_fixtures::G5_F21_T24.text;
        let orders = "unit 10575\nsail se\n";

        let captain = trace_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            TURN_24,
            "[]",
            "10575",
            orders,
        )
        .expect("the ruleset loads")
        .path
        .expect("the captain's voyage");

        let passenger = trace_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            TURN_24,
            "[]",
            "10594",
            orders,
        )
        .expect("the ruleset loads")
        .path
        .expect("the passenger's voyage - the same one");

        assert_eq!(passenger.from, captain.from);
        assert_eq!(passenger.steps, captain.steps);
        assert_eq!(
            passenger.mode,
            Some(crate::movement::rules::MovementMode::Sail),
            "a passenger is aboard the hull exactly as the unit that wrote the order is"
        );
    }

    /// The bead's real acceptance: the two readers of one SAIL order name the same destination for
    /// one passenger. They keep drifting apart (ah-p1p, ah-l2i, ah-048), so this pins them together.
    #[test]
    fn the_preview_and_the_trace_name_the_same_destination() {
        const TURN_24: &str = atlantis_hud_fixtures::G5_F21_T24.text;
        let orders = "unit 10575\nsail se\n";

        let preview = crate::orders::effects::preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            TURN_24,
            "[]",
            orders,
        )
        .expect("the ruleset loads");
        let previewed = preview
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|preview| preview.unit.unit_id == "10594")
            .expect("the pane has a row for the passenger");
        let departing_to = previewed
            .departing_to
            .clone()
            .expect("the pane says where it is going");

        let traced = trace_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            TURN_24,
            "[]",
            "10594",
            orders,
        )
        .expect("the ruleset loads")
        .path
        .expect("the map draws the same voyage");
        let ends_at = traced.months.first().expect("a first month").ends_at.id();

        assert_eq!(ends_at, departing_to);
    }
}
