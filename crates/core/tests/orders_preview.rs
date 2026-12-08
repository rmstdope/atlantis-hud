//! The orders preview against a real turn: the committed report and its own template.
//!
//! The template is the document the player actually starts from, so it is the regression bar for
//! **accept on doubt**: full of @claim, @study, @work and taxing, none of which this preview
//! models, it must preview as exactly the effects its real orders have and not one row more. The
//! synthetic cases live with the module; what belongs here is the proof that real input behaves.

use atlantis_hud_core::cache::ReportCache;
use atlantis_hud_core::orders::effects::{preview_orders_for_remembered_report, UnitPreviewStatus};
use atlantis_hud_core::report::orders::extract_orders_template;

use crate::common;

const TURN_71: &str = atlantis_hud_fixtures::G7_F95_T71.text;
const G5_F21_T24: &str = atlantis_hud_fixtures::G5_F21_T24.text;
const RULESET: &str = atlantis_hud_fixtures::RULESET_JSON;

#[test]
fn the_committed_template_previews_exactly_its_one_real_effect() {
    let template = extract_orders_template(TURN_71)
        .expect("the committed report carries an orders template")
        .text;

    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        TURN_71,
        "[]",
        &template,
    )
    .expect("the ruleset loads");

    // The template is 27 unit blocks of @claim, @study, @work, taxing and standing @give
    // discards of items nobody holds - none of which may leak into the preview. `GIVE 2396 ALL
    // MARM`/`GIVE 2396 ALL MSWO`, standing in four of those blocks, are the exception: 2396
    // (Wistful Soldiers) stands in the same ocean hex as these units, so the goods are within
    // reach - but 2396 is in another faction, and `rules/give` needs *their* declaration toward us,
    // which no report carries. So those four rows appear with their counts intact and the order
    // admitted through the hover (`ah-66yi`, which reversed `ah-vcp8.2`'s answer here). The one
    // order with any *other* effect is unit 15571's "MOVE SE SE", so the whole answer is that
    // departure, its arrival, the four gifts nothing can settle - and, since `ah-rgkk.2.2`, one
    // row for each `@study` the template carries. `rules/sequenceofevents` runs `STUDY` after the
    // market, so a studying unit changes nothing this month: those rows mark no cell and exist
    // only to carry next turn's forecast, which is exactly what the widened gate is for.
    //
    // `ah-rgkk.3.1` adds no row of its own here: the four units writing the standing `@cast earm`
    // record a plate armor leaving, because a cast is charged its materials at the ceiling whether
    // or not the mage holds them (`ah-ofpb.5`), but none of them holds any - so nothing moves, and
    // a row is admitted for an item change only when some change actually moved stock.
    let rows: Vec<_> = response
        .regions
        .iter()
        .flat_map(|region| {
            region
                .units
                .iter()
                .map(move |unit| (region.region_id.as_str(), unit))
        })
        .collect();
    let studying: Vec<_> = rows
        .iter()
        .filter(|(_, unit)| unit.study.is_some())
        .collect();
    // `ah-0mch`: two of the studying mages also carry a standing `@CAST eswo`, and Four of Seven
    // (12880) shares 30 swords in their hex. Every cast cost reads `GetSharedNum` (`spells.cpp`,
    // `RunCreateArtifact`), so each enchants ten of 12880's swords - its level, 2, times five
    // (`data/ESWO`) - and 12880's row records the twenty it lent.
    let item_change = |unit_id: &str, tag: &str| -> i64 {
        rows.iter()
            .find(|(_, unit)| unit.unit.unit_id == unit_id)
            .map_or(0, |(_, unit)| {
                unit.item_changes
                    .iter()
                    .filter(|change| change.tag == tag)
                    .map(|change| change.delta)
                    .sum()
            })
    };
    assert_eq!(item_change("12878", "MSWO"), 10);
    assert_eq!(item_change("12879", "MSWO"), 10);
    assert_eq!(item_change("12880", "SWOR"), -20);
    // A study row is a row about next turn: it must mark nothing this month - but for the items
    // those two casts make.
    for (_, unit) in &studying {
        assert_eq!(unit.status, UnitPreviewStatus::Present);
        if ["12878", "12879", "12880"].contains(&unit.unit.unit_id.as_str()) {
            assert!(
                unit.changes.iter().all(|change| change.field == "items"),
                "unit {} changes only its items: {:?}",
                unit.unit.unit_id,
                unit.changes
            );
            continue;
        }
        assert!(
            unit.changes.is_empty(),
            "unit {} studies and so changes nothing this month: {:?}",
            unit.unit.unit_id,
            unit.changes
        );
    }
    // Twenty-two of the template's `@study` blocks reach a row, four of which are the gift rows
    // above studying as well - so eighteen rows are here for the forecast alone.
    assert_eq!(studying.len(), 22, "the template's `@study` blocks");
    assert_eq!(
        rows.len(),
        6 + 18,
        "rows were: {:?}",
        rows.iter()
            .map(|(region, unit)| format!("{region}: {} {:?}", unit.unit.unit_id, unit.status))
            .collect::<Vec<_>>()
    );

    let (origin, departing) = rows
        .iter()
        .find(|(_, unit)| unit.status == UnitPreviewStatus::Departing)
        .expect("a departure");
    assert_eq!(*origin, "1:18,44");
    assert_eq!(departing.unit.unit_id, "15571");
    assert_eq!(departing.departing_to.as_deref(), Some("1:20,46"));
    assert_eq!(
        departing.changes,
        Vec::new(),
        "moving is not a field change"
    );

    let (destination, arriving) = rows
        .iter()
        .find(|(_, unit)| unit.status == UnitPreviewStatus::Arriving)
        .expect("an arrival");
    assert_eq!(*destination, "1:20,46");
    assert_eq!(arriving.unit.unit_id, "15571");
    assert_eq!(arriving.arriving_from.as_deref(), Some("1:18,44"));

    // The four units whose `GIVE 2396 ALL ...` names goods the game may or may not move: present
    // (they moved nowhere), the tag still carrying the report's own count, and the order itself
    // named verbatim in `uncounted`, which is what the Units table renders as `+ ?`.
    for (unit_id, tag, order) in [
        ("881", "MARM", "GIVE 2396 ALL MARM"),
        ("12878", "MSWO", "GIVE 2396 ALL MSWO"),
        ("12879", "MSWO", "GIVE 2396 ALL MSWO"),
        ("20", "MARM", "GIVE 2396 ALL MARM"),
    ] {
        let (_, given) = rows
            .iter()
            .find(|(_, unit)| unit.unit.unit_id == unit_id)
            .unwrap_or_else(|| panic!("unit {unit_id} should have a preview row"));
        assert_eq!(given.status, UnitPreviewStatus::Present);
        assert!(
            given
                .unit
                .items
                .iter()
                .any(|item| item.tag == tag && item.amount > 0),
            "unit {unit_id} keeps its {tag} until the game says otherwise: {:?}",
            given.unit.items
        );
        assert!(
            given
                .uncounted
                .iter()
                // Verbatim, `@` and all: the hover shows the order as the player wrote it.
                .any(|line| line.trim_start_matches('@').eq_ignore_ascii_case(order)),
            "unit {unit_id} should admit {order}: {:?}",
            given.uncounted
        );
    }
}

#[test]
fn a_real_unit_renamed_guarded_and_marched_previews_in_both_hexes() {
    // "* Seven of Eight (18642)" stands in the mountain at (7,53); north lies (7,51).
    let orders = concat!(
        "#atlantis 95 \"password\"\n",
        "unit 18642\n",
        "NAME UNIT \"Nine of Eight\"\n",
        "GUARD 1\n",
        "MOVE N\n",
        "#end\n",
    );

    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        TURN_71,
        "[]",
        orders,
    )
    .expect("the ruleset loads");

    let origin = response
        .regions
        .iter()
        .find(|region| region.region_id == "1:7,53")
        .expect("the mountain the unit leaves");
    let departing = origin
        .units
        .iter()
        .find(|unit| unit.unit.unit_id == "18642")
        .expect("the unit that got the orders");
    assert_eq!(departing.status, UnitPreviewStatus::Departing);
    assert_eq!(departing.departing_to.as_deref(), Some("1:7,51"));
    assert_eq!(departing.unit.name, "Nine of Eight");
    // He cannot tax (no combat skill, weapon or damaging spell), so `Game::DoGuard1Orders`
    // refuses the GUARD 1 (rules/economy_taxingpillaging: "Only units which are able to tax may be
    // on guard.") and the preview shows no guard (`ah-pf4xo`).
    assert!(!departing.unit.on_guard);
    assert!(
        departing
            .changes
            .iter()
            .any(|change| change.field == "name" && change.original == "Seven of Eight"),
        "changes were: {:?}",
        departing.changes
    );

    let destination = response
        .regions
        .iter()
        .find(|region| region.region_id == "1:7,51")
        .expect("the mountain the unit walks into");
    let arriving = destination
        .units
        .iter()
        .find(|unit| unit.unit.unit_id == "18642")
        .expect("the arriving row");
    assert_eq!(arriving.status, UnitPreviewStatus::Arriving);
    assert_eq!(arriving.arriving_from.as_deref(), Some("1:7,53"));
    assert_eq!(arriving.unit.name, "Nine of Eight");
}

/// The units-in-hex preview and the tracer must answer "who is aboard" the same way: a unit that
/// writes ENTER for a departing fleet departs with it (ah-ssd).
///
/// The preview reaches that answer through `Working`, which applies ENTER and LEAVE to the unit
/// row itself before anything asks where it stands - so this test held before ah-ssd too, and it
/// is here to pin the agreement rather than to prove the change. Its control is the second half:
/// without the ENTER the same unit stays put, so the assertion is not vacuous. Drones (1298)
/// weighs 110, within what Raft [235] still carries: Drones (1297)'s 970 would overload it, and an
/// overloaded raft stays in port (`rules/movement_sailing`, `ah-zbtx`).
#[test]
fn a_unit_that_boards_a_departing_fleet_is_previewed_as_departing() {
    let orders = "unit 10575\nSAIL SE\nunit 1298\nENTER 235\n";
    common::assert_fleet_sails(G5_F21_T24, orders, &common::ruleset());
    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        G5_F21_T24,
        "[]",
        orders,
    )
    .expect("the ruleset loads");

    let boarding = response
        .regions
        .iter()
        .flat_map(|region| region.units.iter())
        .find(|unit| unit.unit.unit_id == "1298")
        .expect("the boarding unit has a preview row");
    assert_eq!(boarding.status, UnitPreviewStatus::Departing);
    assert_eq!(boarding.departing_to.as_deref(), Some("1:37,45"));

    let without = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        G5_F21_T24,
        "[]",
        "unit 10575\nSAIL SE\n",
    )
    .expect("the ruleset loads");
    assert!(
        without
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .all(|unit| unit.unit.unit_id != "1298"),
        "with no ENTER, the unit ashore is not carried and has nothing to preview"
    );
}

/// `rules/form` creates the new unit in its parent's hex and `rules/sequenceofevents` does so
/// before movement, so a unit formed this month can walk away this month (`ah-4hux`).
#[test]
fn a_unit_formed_this_month_walks_away_this_month() {
    // "* Drones (15571)" stands at (18,44) with 50 lizardmen; south-east lies (19,45), which is
    // where the committed template's own "MOVE SE SE" sets out for. The GIVE is what keeps the
    // formed unit alive: a FORM that gains nobody is dissolved by `rules/form`. The gift is a
    // lizardman rather than a leader because the giver must not be a mage - `rules/magic` forbids
    // a mage to GIVE men at all, and every leader of this faction in reach is one.
    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        TURN_71,
        "[]",
        "#atlantis 95 \"password\"\nunit 15571\nFORM 1\nMOVE SE\nEND\nGIVE NEW 1 1 LIZA\n#end\n",
    )
    .expect("the ruleset loads");

    let origin = response
        .regions
        .iter()
        .find(|region| region.region_id == "1:18,44")
        .expect("the hex the unit is formed in");
    let departing = origin
        .units
        .iter()
        .find(|unit| unit.unit.unit_id == "new-1")
        .expect("the formed unit keeps its row in the hex it was formed in");
    assert_eq!(departing.status, UnitPreviewStatus::Departing);
    assert!(departing.formed);
    assert!(!departing.dissolving);
    assert_eq!(departing.departing_to.as_deref(), Some("1:19,45"));

    let destination = response
        .regions
        .iter()
        .find(|region| region.region_id == "1:19,45")
        .expect("the hex the formed unit walks into");
    let arriving = destination
        .units
        .iter()
        .find(|unit| unit.unit.unit_id == "new-1")
        .expect("and gets an arrival row there, still saying `new` (decision D1)");
    assert_eq!(arriving.status, UnitPreviewStatus::Arriving);
    assert!(arriving.formed);
    assert_eq!(arriving.arriving_from.as_deref(), Some("1:18,44"));
}

/// A formed unit that gains nobody is dissolved by `rules/form`, and the row still shows the MOVE
/// the player wrote - unnamed, because a unit with no men has no stated speed to time the journey
/// by (`ah-4hux`, decision **Q3b'**).
#[test]
fn a_dissolving_formed_unit_shows_an_unnamed_departure_and_no_arrival() {
    // The same orders as `a_unit_formed_this_month_walks_away_this_month` without the GIVE, so the
    // FORM gains nobody and `rules/form` dissolves it.
    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        TURN_71,
        "[]",
        "#atlantis 95 \"password\"\nunit 15571\nFORM 1\nMOVE SE\nEND\n#end\n",
    )
    .expect("the ruleset loads");

    let origin = response
        .regions
        .iter()
        .find(|region| region.region_id == "1:18,44")
        .expect("the hex the unit is formed in");
    let departing = origin
        .units
        .iter()
        .find(|unit| unit.unit.unit_id == "new-1")
        .expect("the row a player is editing stays on the table");
    assert_eq!(departing.status, UnitPreviewStatus::Departing);
    assert!(departing.formed);
    assert!(departing.dissolving);
    assert_eq!(departing.departing_to, None);

    // And it stands nowhere next month, so no other hex carries a row for it.
    for region in &response.regions {
        if region.region_id == "1:18,44" {
            continue;
        }
        assert!(
            !region.units.iter().any(|unit| unit.unit.unit_id == "new-1"),
            "a unit the game deletes gets no arrival row: {}",
            region.region_id
        );
    }
}

/// `rules/form` puts the new unit in its parent's structure, so a unit formed aboard a fleet that
/// sails goes where the fleet goes without writing an order of its own (`ah-4hux`, decision Q4b).
#[test]
fn a_unit_formed_aboard_a_sailing_fleet_is_carried_with_it() {
    // "* Drones (10575)" stands in Ship [235] at (36,44) with 2 gnolls; its SAIL SE reaches
    // (37,45), which `a_unit_that_boards_a_departing_fleet_is_previewed_as_departing` asserts too.
    // The passenger Drones (10594) forms the new unit: 10575's two sailing-1 gnolls are the raft's
    // whole crew, and giving one away would leave it short of sailors, kept in port
    // (`rules/movement_sailing`, `ah-zbtx`).
    let orders = "unit 10575\nSAIL SE\nunit 10594\nFORM 1\nEND\nGIVE NEW 1 1 GNOL\n";
    common::assert_fleet_sails(G5_F21_T24, orders, &common::ruleset());
    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        G5_F21_T24,
        "[]",
        orders,
    )
    .expect("the ruleset loads");

    let origin = response
        .regions
        .iter()
        .find(|region| region.region_id == "1:36,44")
        .expect("the hex the fleet sets out from");
    let carried = origin
        .units
        .iter()
        .find(|unit| unit.unit.unit_id == "new-1")
        .expect("the formed unit keeps its row in the hex it was formed in");
    assert_eq!(carried.status, UnitPreviewStatus::Departing);
    assert!(carried.formed);
    assert!(!carried.dissolving);
    assert_eq!(carried.departing_to.as_deref(), Some("1:37,45"));
    assert!(
        carried
            .aboard
            .as_deref()
            .is_some_and(|hull| hull.contains("235")),
        "and names the hull carrying it: {:?}",
        carried.aboard
    );
}

/// State 9: a unit ordered through an inner passage ends the month somewhere no report names, so
/// the dock shows a departure with no destination — `→ …` — rather than a hex it never reaches.
///
/// Unit 666 of the committed turn-zero nexus report stands in `nexus (0,0,nexus)` beside seven
/// `Gateway to <terrain> [n]` structures; a gate is a structure like any other here, which is why
/// it needs no code of its own.
#[test]
fn a_unit_ordered_through_a_passage_departs_to_nowhere_nameable() {
    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        atlantis_hud_fixtures::G4_F17_T0.text,
        "[]",
        "unit 666\nMOVE 1 IN\n",
    )
    .expect("the ruleset loads");

    let nexus = response
        .regions
        .iter()
        .find(|region| region.region_id == "0:0,0")
        .expect("the nexus the unit stands in");
    let unit = nexus
        .units
        .iter()
        .find(|unit| unit.unit.unit_id == "666")
        .expect("the unit that got the orders");

    assert_eq!(unit.status, UnitPreviewStatus::Departing);
    assert_eq!(unit.departing_to, None, "no hex can be named");
    assert!(
        !response
            .regions
            .iter()
            .flat_map(|region| &region.units)
            .any(|unit| unit.unit.unit_id == "666" && unit.status == UnitPreviewStatus::Arriving),
        "and it arrives nowhere either"
    );
}

/// The same state, in the case where the months *can* name a hex and must not be believed: a unit
/// that walks a hex and then goes through a passage there ends the month beyond it, not in the hex
/// the first month's leg happens to end in.
#[test]
fn a_passage_after_a_step_still_departs_to_nowhere_nameable() {
    let mut report = String::from("Foo (1) Report\n\n");
    report.push_str("plain (1,1) in Inland, 10 peasants (orcs), $5.\n\n");
    report.push_str("Exits:\n  Southeast : plain (2,2) in Inland.\n\n");
    report.push_str(
        "  * Walker (900), Foo (1), sharing, man [MAN]. Weight: 10. \
         Capacity: 0/0/15/0. Skills: none.\n\n",
    );
    report.push_str("plain (2,2) in Inland, 10 peasants (orcs), $5.\n\n");
    report.push_str("Exits:\n  Northwest : plain (1,1) in Inland.\n\n");
    report.push_str("+ Shaft [3] : Shaft, contains an inner location.\n");

    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        RULESET,
        &report,
        "[]",
        "unit 900\nMOVE SE 3 IN\n",
    )
    .expect("the ruleset loads");

    let unit = response
        .regions
        .iter()
        .flat_map(|region| &region.units)
        .find(|unit| unit.unit.unit_id == "900")
        .expect("the unit that got the orders");

    assert_eq!(unit.status, UnitPreviewStatus::Departing);
    assert_eq!(
        unit.departing_to, None,
        "the month ends beyond the passage, which no report names"
    );
}

/// The dock names the destination again once a report has proved where the passage comes out
/// (`ah-3u7c.2.2`): the unit departs to that hex and appears there as an arriving row.
#[test]
fn a_unit_through_a_known_passage_arrives_where_it_comes_out() {
    let mut report = String::from("Foo (1) Report\n\n");
    report.push_str("plain (1,1) in Inland, 10 peasants (orcs), $5.\n\n");
    report.push_str("Exits:\n  Southeast : plain (2,2) in Inland.\n\n");
    report.push_str("+ Shaft [3] : Shaft, contains an inner location.\n");
    report.push_str(
        "  * Walker (900), Foo (1), sharing, man [MAN]. Weight: 10. \
         Capacity: 0/0/15/0. Skills: none.\n\n",
    );
    report.push_str("plain (2,2) in Inland, 10 peasants (orcs), $5.\n\n");
    report.push_str("Exits:\n  Northwest : plain (1,1) in Inland.\n");

    let response = atlantis_hud_core::orders::effects::preview_orders_on_map(
        &mut ReportCache::new(),
        RULESET,
        &report,
        "[]",
        "unit 900\nMOVE 3 IN\n",
        "",
        r#"[{"entry":{"x":1,"y":1,"z":1},"structureId":"3","structure":"Shaft [3]",
            "destination":{"x":2,"y":2,"z":1},"destinationTerrain":"plain","learnedInTurn":40}]"#,
        atlantis_hud_core::orders::semantics::CheckOptions::default(),
    )
    .expect("the ruleset loads");

    let unit = response
        .regions
        .iter()
        .flat_map(|region| &region.units)
        .find(|unit| unit.unit.unit_id == "900" && unit.status == UnitPreviewStatus::Departing)
        .expect("the unit that got the orders");
    assert_eq!(
        unit.departing_to.as_deref(),
        Some("1:2,2"),
        "the hex the passage comes out in, named"
    );

    assert!(
        response
            .regions
            .iter()
            .filter(|region| region.region_id == "1:2,2")
            .flat_map(|region| &region.units)
            .any(|unit| unit.unit.unit_id == "900" && unit.status == UnitPreviewStatus::Arriving),
        "and it arrives there"
    );
}

/// A two-hex Trident world: Walker (900) stands at (1,1), with (2,2) to the southeast.
fn trident_walker_report() -> String {
    "Foo (1) Report

plain (1,1) in Nowhere, 10 peasants (orcs), $5.

Exits:
  Southeast : plain (2,2) in Nowhere.

* Walker (900), Foo (1), 5 orcs [ORC]. Weight: 50. Capacity: 0/0/75/0. Skills: none.

plain (2,2) in Nowhere, 10 peasants (orcs), $5.

Exits:
  Northwest : plain (1,1) in Nowhere.
"
    .to_string()
}

/// Trident's `rules/orders`: a semicolon starts a comment wherever it appears, so the unit line
/// names 900 and its MOVE departs it in the preview.
#[test]
fn a_trident_unit_line_with_a_comment_departs_in_the_preview() {
    let response = preview_orders_for_remembered_report(
        &mut ReportCache::new(),
        atlantis_hud_fixtures::NEWAGE_TRIDENT_RULESET_JSON,
        &trident_walker_report(),
        "[]",
        "unit 900;the walker\nMOVE SE\n",
    )
    .expect("the ruleset loads");

    assert!(response
        .regions
        .iter()
        .any(|region| region.units.iter().any(|unit| {
            unit.unit.unit_id == "900"
                && unit.status == UnitPreviewStatus::Departing
                && unit.departing_to.as_deref() == Some("1:2,2")
        })));
}
