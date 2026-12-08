//! A `GUARD 1` the game refuses because the unit cannot tax is not previewed as on guard
//! (`ah-pf4xo`).
//!
//! `Game::DoGuard1Orders` (`../Atlantis/runorders.cpp`) sets the guard of a unit that fails
//! `Taxers(1)` back to `GUARD_NONE` with "Must be combat ready to be on guard."
//! `rules/economy_taxingpillaging`: "Only units which are able to tax may be on guard."
//!
//! Forest (36,0) of the committed turn 42: Lone Rider (12903) of The Disinherited Knights is one
//! human with no skills, horses and wagons, avoiding (`neworigins-3.0.0-g3-f42-t42.rep:660`) - the
//! order check refuses his `GUARD 1` with "cannot guard: this unit cannot tax ...".

use atlantis_hud_core::report::orders::extract_orders_template;

const LONE_RIDER: &str = "12903";
/// scout (8442) stands in the same hex with combat 1, so he can tax
/// (`neworigins-3.0.0-g3-f42-t42.rep:652`).
const SCOUT: &str = "8442";

/// The turn's own orders with `line` written into `unit`'s block.
fn orders(unit: &str, line: &str) -> String {
    let template = extract_orders_template(atlantis_hud_fixtures::G3_F42_T42.text)
        .map(|template| template.text)
        .expect("the fixture carries an orders template");
    let header = format!("\nunit {unit}\n");
    assert_eq!(template.matches(&header).count(), 1, "{header:?} once");
    template.replace(&header, &format!("{header}{line}\n"))
}

/// `unit`'s row in the preview of the turn's orders with `lines` in its block.
fn previewed(unit: &str, lines: &str) -> atlantis_hud_core::report::model::ReportUnit {
    let response = atlantis_hud_core::orders::effects::preview_orders_for_remembered_report(
        &mut atlantis_hud_core::cache::ReportCache::new(),
        atlantis_hud_fixtures::RULESET_JSON,
        atlantis_hud_fixtures::G3_F42_T42.text,
        "[]",
        &orders(unit, lines),
    )
    .expect("the ruleset loads");
    response
        .regions
        .into_iter()
        .flat_map(|region| region.units)
        .find(|row| row.unit.unit_id == unit)
        .expect("the unit is previewed")
        .unit
}

#[test]
fn a_guard_refused_for_want_of_tax_does_not_preview_as_on_guard() {
    let rider = previewed(LONE_RIDER, "GUARD 1");
    assert!(!rider.on_guard, "{:?}", rider.flags);
    assert!(
        !rider
            .flags
            .iter()
            .any(|flag| flag == "on guard" || flag == "guarding"),
        "{:?}",
        rider.flags
    );
}

/// The refused `GUARD 1` still cancels his AVOID: `Game::ProcessGuardOrder`
/// (`../Atlantis/parseorders.cpp`) replaces the one guard setting with `GUARD_SET` before
/// `Game::DoGuard1Orders` clears it, so he ends the month neither guarding nor avoiding.
#[test]
fn a_guard_refused_for_want_of_tax_still_cancels_the_avoid() {
    let rider = previewed(LONE_RIDER, "GUARD 1");
    assert!(
        !rider.flags.iter().any(|flag| flag == "avoiding"),
        "{:?}",
        rider.flags
    );
}

/// A unit in the same hex that can tax still previews on guard, so the refusal above is the
/// unit's and not the hex's.
#[test]
fn a_unit_that_can_tax_still_previews_on_guard() {
    let scout = previewed(SCOUT, "GUARD 1");
    assert!(scout.on_guard, "{:?}", scout.flags);
}

/// A unit that can tax keeps its guard on the row it leaves when it marches: the refusal is looked
/// up by the unit's own region and number, so a mover that may guard is not caught by it. South of
/// forest (36,0) lies mountain (36,2), the way Lone Rider came (`neworigins-3.0.0-g3-f42-t42.rep:402`).
#[test]
fn a_unit_that_can_tax_keeps_its_guard_as_it_marches() {
    let response = atlantis_hud_core::orders::effects::preview_orders_for_remembered_report(
        &mut atlantis_hud_core::cache::ReportCache::new(),
        atlantis_hud_fixtures::RULESET_JSON,
        atlantis_hud_fixtures::G3_F42_T42.text,
        "[]",
        &orders(SCOUT, "GUARD 1\nMOVE S"),
    )
    .expect("the ruleset loads");
    let rows: Vec<_> = response
        .regions
        .iter()
        .flat_map(|region| region.units.iter())
        .filter(|row| row.unit.unit_id == SCOUT)
        .collect();
    assert!(rows.len() >= 2, "a departing and an arriving row: {rows:?}");
    assert!(rows.iter().all(|row| row.unit.on_guard), "{rows:?}");
}
