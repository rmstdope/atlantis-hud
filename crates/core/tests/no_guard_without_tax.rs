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

// --- a guard already held, lost for want of tax (`ah-xfepw`) -----------------------------------

/// City Guards (13303) of The Disinherited Knights is on guard with no skills; it taxes only by
/// its 592 swords, 13 mithril swords and 2 admantium swords (`neworigins-3.0.0-g3-f42-t42.rep:1425`;
/// `data/MSWO`: "No skill is needed to wield this weapon.").
const CITY_GUARDS: &str = "13303";

/// Every weapon City Guards holds, given to ArmorerA (13610) in the same hex
/// (`neworigins-3.0.0-g3-f42-t42.rep:1431`). `rules/give`: "GIVE [unit] ALL [item]".
const GIVES_ITS_WEAPONS_AWAY: &str =
    "GIVE 13610 ALL SWOR\nGIVE 13610 ALL MSWO\nGIVE 13610 ALL ASWR";

/// Every finding the order check raises on `unit` for the turn's orders with `lines` in its block.
fn findings_on(unit: &str, lines: &str) -> Vec<atlantis_hud_core::orders::semantics::Finding> {
    let ruleset = crate::common::ruleset();
    let mut parsed =
        atlantis_hud_core::report::parse_report_full(atlantis_hud_fixtures::G3_F42_T42.text);
    atlantis_hud_core::report::classify_units(&mut parsed, &ruleset);
    atlantis_hud_core::orders::semantics::review_turn(
        &parsed,
        &orders(unit, lines),
        Some(&ruleset),
        atlantis_hud_core::orders::semantics::CheckOptions::default(),
    )
    .findings
    .into_iter()
    .filter(|finding| finding.unit_id.as_deref() == Some(unit))
    .collect()
}

/// `Game::DoGuard1Orders` (`../Atlantis/runorders.cpp`) clears the guard of every unit at
/// `GUARD_SET` or `GUARD_GUARD` that fails `Taxers(1)`, not only one ordered `GUARD 1`; it runs
/// after `DoGiveOrders` (`Game::RunOrders`), so a guard that gives its weapons away loses its watch.
#[test]
fn a_guard_that_gives_its_weapons_away_does_not_preview_as_on_guard() {
    let guards = previewed(CITY_GUARDS, GIVES_ITS_WEAPONS_AWAY);
    assert!(!guards.on_guard, "{:?}", guards.flags);
    assert!(
        !guards
            .flags
            .iter()
            .any(|flag| flag == "on guard" || flag == "guarding"),
        "{:?}",
        guards.flags
    );
}

#[test]
fn the_order_check_says_a_guard_that_gives_its_weapons_away_will_lose_its_guard() {
    let findings = findings_on(CITY_GUARDS, GIVES_ITS_WEAPONS_AWAY);
    let lost: Vec<_> = findings
        .iter()
        .filter(|finding| {
            finding.code == atlantis_hud_core::orders::semantics::codes::GUARD_WITHOUT_TAX_ABILITY
        })
        .map(|finding| finding.message.as_str())
        .collect();
    assert_eq!(lost.len(), 1, "{findings:#?}");
    assert!(
        lost[0].starts_with("will lose its guard: this unit cannot tax"),
        "{findings:#?}"
    );
}

/// The same guard, keeping its weapons, keeps its watch and draws no warning.
#[test]
fn a_guard_that_keeps_its_weapons_keeps_its_guard() {
    let guards = previewed(CITY_GUARDS, "");
    assert!(guards.on_guard, "{:?}", guards.flags);
    let findings = findings_on(CITY_GUARDS, "");
    assert!(
        findings.iter().all(|finding| finding.code
            != atlantis_hud_core::orders::semantics::codes::GUARD_WITHOUT_TAX_ABILITY),
        "{findings:#?}"
    );
}

/// City Guards is the only guard in its hex, so losing its guard leaves the hex unguarded next
/// month: the hex says so once, as `guard-dropped`, and not also as `hex-unguarded` - one hex, one
/// guard problem.
#[test]
fn a_hex_whose_only_guard_gives_its_weapons_away_is_warned_its_guard_is_dropped() {
    use atlantis_hud_core::orders::semantics::{codes, review_turn, CheckOptions};
    let ruleset = crate::common::ruleset();
    let mut parsed =
        atlantis_hud_core::report::parse_report_full(atlantis_hud_fixtures::G3_F42_T42.text);
    atlantis_hud_core::report::classify_units(&mut parsed, &ruleset);
    let region_id = parsed
        .regions
        .iter()
        .find(|region| region.units.iter().any(|unit| unit.unit_id == CITY_GUARDS))
        .map(|region| region.region_id.clone())
        .expect("City Guards stands in a hex");
    let options = CheckOptions {
        disabled: Default::default(),
        ..CheckOptions::default()
    };
    let in_hex: Vec<_> = review_turn(
        &parsed,
        &orders(CITY_GUARDS, GIVES_ITS_WEAPONS_AWAY),
        Some(&ruleset),
        options,
    )
    .findings
    .into_iter()
    .filter(|finding| finding.region_id == region_id && finding.unit_id.is_none())
    .map(|finding| finding.code)
    .collect();
    assert!(in_hex.contains(&codes::GUARD_DROPPED), "{in_hex:?}");
    assert!(!in_hex.contains(&codes::HEX_UNGUARDED), "{in_hex:?}");
}
