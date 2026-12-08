//! A taxing unit with no combat skill and fewer weapons than men is priced for one taxer per weapon,
//! not one per man (`ah-o49f7`).
//!
//! `rules/economy_taxingpillaging`: "A unit may TAX if it has Combat skill of at least level 1, has
//! a weapon and the appropriate skill to use it, ... Each taxing character can collect $50". The
//! engine's `Unit::Taxers` (`../Atlantis/unit.cpp`), under New Origins' `TAX_NORMAL`
//! (`TAX_COMBAT_SKILL | TAX_USABLE_WEAPON`), counts a unit without combat skill one taxer per weapon
//! it can wield; `data/ASWR`: "No skill is needed to wield this weapon."
//!
//! City Guards (13303) of the committed turn 42 is 445 orcs with no skills, taxing, holding 592
//! swords, 13 mithril swords and 2 admantium swords (`neworigins-3.0.0-g3-f42-t42.rep:1425`). Given
//! all its swords and mithril swords to ArmorerA (13610), it keeps the 2 admantium swords: 2 taxers.

use atlantis_hud_core::orders::semantics::{review_turn, CheckOptions};
use atlantis_hud_core::orders::silver::{SilverChangeCause, TaxReady, UnitSilver};
use atlantis_hud_core::report::orders::extract_orders_template;
use atlantis_hud_core::report::{classify_units, parse_report_full};

use crate::common;
use common::ruleset;

const CITY_GUARDS: &str = "13303";

/// The turn's own orders with `lines` written into City Guards' block.
fn orders(lines: &str) -> String {
    let template = extract_orders_template(atlantis_hud_fixtures::G3_F42_T42.text)
        .map(|template| template.text)
        .expect("the fixture carries an orders template");
    let header = format!("\nunit {CITY_GUARDS}\n");
    assert_eq!(template.matches(&header).count(), 1, "{header:?} once");
    template.replace(&header, &format!("{header}{lines}\n"))
}

/// City Guards' SILVER forecast, with `lines` in its block.
fn silver(lines: &str) -> UnitSilver {
    let mut parsed = parse_report_full(atlantis_hud_fixtures::G3_F42_T42.text);
    classify_units(&mut parsed, &ruleset());
    let review = review_turn(
        &parsed,
        &orders(lines),
        Some(&ruleset()),
        CheckOptions::default(),
    );
    review
        .silver
        .iter()
        .find(|silver| silver.unit_id == CITY_GUARDS)
        .expect("City Guards has a silver row")
        .clone()
}

/// What City Guards' SILVER row says it taxes, with `lines` in its block.
fn taxed(lines: &str) -> i64 {
    silver(lines)
        .changes
        .iter()
        .filter(|change| change.cause == SilverChangeCause::Taxed)
        .map(|change| change.amount)
        .sum()
}

#[test]
fn two_kept_weapons_tax_for_two_men() {
    let taxed = taxed("GIVE 13610 ALL SWOR\nGIVE 13610 ALL MSWO");
    // City Guards' hex is not contended at that figure, so nothing shares the pool down.
    assert_eq!(
        taxed,
        2 * 50,
        "2 admantium swords make 2 taxers at $50 each, not 445"
    );
}

/// With every weapon kept the unit has more weapons than men, so every man taxes - the fix must
/// not cut a fully armed unit.
#[test]
fn a_fully_armed_unit_still_taxes_for_every_man() {
    let armed = taxed("");
    assert!(
        armed > 2 * 50,
        "445 armed men tax for more than two: taxed {armed}"
    );
}

/// The acceptance case of `ah-91xus`: with its plain swords given away City Guards keeps 13
/// mithril swords, is given 13 more by SmithsM's own `GIVE 13303 ALL MSWO`, and holds 2 admantium
/// swords - 28 weapons needing no skill (`data/MSWO`, `data/ASWR`: "No skill is needed to wield
/// this weapon"), so 28 of its 445 men can tax, and the breakdown says so.
#[test]
fn the_breakdown_says_twenty_eight_of_four_hundred_and_forty_five_men_can_tax() {
    let guards = silver("GIVE 13610 ALL SWOR");
    assert_eq!(
        guards.tax_ready,
        Some(TaxReady {
            ready: 28,
            men: 445
        })
    );
    let taxed: i64 = guards
        .changes
        .iter()
        .filter(|change| change.cause == SilverChangeCause::Taxed)
        .map(|change| change.amount)
        .sum();
    assert_eq!(taxed, 1400, "the count is the one the forecast prices");
}

#[test]
fn a_fully_armed_unit_says_nothing_about_how_many_can_tax() {
    assert_eq!(silver("").tax_ready, None);
}

/// With its mithril swords given away too, City Guards keeps the 2 admantium swords: 2 of 445.
#[test]
fn two_kept_weapons_say_two_of_four_hundred_and_forty_five_men_can_tax() {
    assert_eq!(
        silver("GIVE 13610 ALL SWOR\nGIVE 13610 ALL MSWO").tax_ready,
        Some(TaxReady { ready: 2, men: 445 })
    );
}
