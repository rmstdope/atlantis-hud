//! Parses region blocks: the header, the economy lines, the exits, the structures and the units.
//!
//! ```text
//! mountain (7,53) in Inhead, contains Inholm [city], 12051 peasants (hill dwarves), $33983.
//! ------------------------------------------------------------
//!   Wages: $24.1 (Max: $6796).
//!   Wanted: 138 grain [GRAI] at $24, 118 livestock [LIVE] at $23.
//!   Products: 57 grain [GRAI], 37 iron [IRON].
//!
//! Exits:
//!   North : mountain (7,51) in Inhead.
//!
//! - Unit (5812), Wanderers (83), avoiding, behind, hill dwarf [HDWA].
//!
//! + Cartographers HQ [1] : Fort.
//!   - Eastern Watch (14353), on guard, Elder Tree Forests (32), 120 hill dwarves [HDWA].
//! ```

use super::item_text::parse_item_amount;
use super::model::{
    Exit, ItemAmount, MarketItem, ReportRegion, Structure, UnitRead, UnreadableKind,
    UnreadableLine, VesselEntry,
};
use super::scan::{
    is_none_list, parse_coordinate, parse_market_item, parse_money, parse_settlement,
    split_top_level,
};
use super::unit::parse_unit;
use super::unwrap::LogicalLine;
use std::collections::BTreeSet;

/// The six directions a region prints in its `Exits` block.
const DIRECTIONS: &[&str] = &[
    "North",
    "Northeast",
    "Southeast",
    "South",
    "Southwest",
    "Northwest",
];

/// Reads a region header, returning the region with its location fields filled in.
///
/// Everything after the province is optional: an ocean prints nothing else, while a settled land
/// hex prints a settlement, a peasant count and a tax figure.
#[must_use]
pub fn parse_region_header(body: &str) -> Option<ReportRegion> {
    let fields = split_top_level(body.trim().trim_end_matches('.'), ',');
    let head = fields.first()?;

    // `mountain (7,53) in Inhead`
    let open = head.find('(')?;
    let close = head.find(')')?;
    if close < open {
        return None;
    }

    let terrain = head[..open].trim().to_string();
    if terrain.is_empty() {
        return None;
    }
    let coordinate = parse_coordinate(&head[open..=close])?;
    let province = head[close + 1..]
        .trim()
        .strip_prefix("in ")?
        .trim()
        .to_string();

    let mut region = ReportRegion {
        region_id: coordinate.id(),
        coordinate,
        terrain,
        province,
        settlement: None,
        population: None,
        race: None,
        tax_base: None,
        wages: None,
        max_wages: None,
        entertainment: None,
        products: Vec::new(),
        wanted: Vec::new(),
        for_sale: Vec::new(),
        exits: Vec::new(),
        gate: None,
        structures: Vec::new(),
        units: Vec::new(),
    };

    for field in fields.iter().skip(1) {
        if let Some(settlement) = parse_settlement(field) {
            region.settlement = Some(settlement);
        } else if let Some((count, race)) = parse_peasants(field) {
            region.population = Some(count);
            region.race = race;
        } else if field.trim_start().starts_with('$') {
            region.tax_base = parse_money(field);
        }
    }

    Some(region)
}

/// Reads `12051 peasants (hill dwarves)`, where the race may be absent.
fn parse_peasants(field: &str) -> Option<(i64, Option<String>)> {
    let text = field.trim();
    let (count_text, rest) = text.split_once(' ')?;
    if !rest.trim_start().starts_with("peasants") {
        return None;
    }

    let count = count_text.replace(',', "").parse::<i64>().ok()?;
    let race = rest
        .find('(')
        .zip(rest.rfind(')'))
        .filter(|(open, close)| close > open)
        .map(|(open, close)| rest[open + 1..close].trim().to_string());

    Some((count, race))
}

/// Reads one line of an `Exits` block, such as `North : ocean (8,52) in Atlantis Ocean.`
#[must_use]
pub fn parse_exit(body: &str) -> Option<Exit> {
    let (direction, rest) = body.split_once(':')?;
    let direction = direction.trim();
    if !DIRECTIONS.iter().any(|known| known == &direction) {
        return None;
    }

    let target = parse_region_header(rest.trim())?;
    Some(Exit {
        direction: direction.to_string(),
        terrain: target.terrain,
        coordinate: target.coordinate,
        province: target.province,
        settlement: target.settlement,
    })
}

/// Reads a structure line, such as `+ Building [21] : Magical Citadel, needs 560.`
///
/// A description may follow the kind after a semicolon.
#[must_use]
pub fn parse_structure(body: &str) -> Option<Structure> {
    let text = body.strip_prefix("+ ").unwrap_or(body).trim();
    let (name_part, rest) = text.split_once(" : ")?;

    let open = name_part.rfind('[')?;
    let close = name_part.rfind(']')?;
    if close < open {
        return None;
    }

    let structure_id = name_part[open + 1..close].to_string();
    let name = name_part[..open].trim().to_string();

    let (kind_part, description) = match rest.split_once(';') {
        Some((kind, description)) => (kind.trim(), Some(description.trim().to_string())),
        None => (rest.trim(), None),
    };

    let kind_text = kind_part.trim_end_matches('.');
    let (kind, needs) = match kind_text.split_once(", needs ") {
        Some((kind, needs)) => (kind.trim(), needs.trim().parse::<i64>().ok()),
        None => (kind_text, None),
    };

    let (base_kind, qualifiers, vessels) = split_kind(kind);

    Some(Structure {
        structure_id,
        name,
        kind: kind.to_string(),
        base_kind,
        qualifiers,
        vessels,
        description,
        needs,
    })
}

/// Splits a structure's kind clause into the kind itself, its qualifiers and its vessels.
///
/// `parse_structure` used to hand the whole clause over as `kind`, and four separate readers
/// re-parsed it — the map's bare-word sets, its ship test, its vessel count and the region pane's
/// links — which is how four defects were fixed in one surface on one day (`ah-nmts`).
///
/// The kind is everything before the first comma; each comma-separated clause after it is a
/// qualifier. A qualifier is *also* a vessel when it names one, and the report distinguishes the
/// two by how it writes them: a vessel carries a count (`40 Galleons`) or is an item name, which
/// Atlantis always capitalises (`Longboat`), while a state clause is prose in lower case
/// (`closed to player units`). Anything that is not recognisably a vessel stays a qualifier only,
/// so a clause this rule has never seen is never miscounted as a ship.
///
/// The one exception is a first clause that is itself a counted vessel (`8 Corsairs`): that is a
/// fleet of one kind of ship, printed without its `Fleet,`, and is returned with the base kind
/// `Fleet` and the clause as its vessel, exactly as `Fleet, 8 Corsairs` is (ah-661c).
///
/// Pass a kind that has already had its `, needs N` clause removed: a build cost would otherwise
/// become a vessel called `needs 560`.
#[must_use]
fn split_kind(kind_text: &str) -> (String, Vec<String>, Vec<VesselEntry>) {
    let mut clauses = kind_text.split(',');
    let first = clauses.next().unwrap_or_default().trim();

    let mut qualifiers = Vec::new();
    let mut vessels = Vec::new();
    // A fleet of one kind of ship has no `Fleet,` before it - `ADF Implacable [868] : 8 Corsairs.`
    // (g7 f95 t71) - so its first clause is already the manifest. It is the same fleet as
    // `Fleet, 8 Corsairs` (rules/economy_ships: "Fleets may contain one or more ships"), and is
    // returned as one so that no reader has to know the spelling (ah-661c). Only a counted clause
    // qualifies: a bare `Corsair` or `Galley` is the hull kind itself.
    let base_kind = match counted_vessel(first) {
        Some(vessel) => {
            vessels.push(vessel);
            qualifiers.push(first.to_string());
            FLEET.to_string()
        }
        None => first.to_string(),
    };
    for clause in clauses {
        let clause = clause.trim();
        if clause.is_empty() {
            continue;
        }
        if let Some(vessel) = parse_vessel(clause) {
            vessels.push(vessel);
        }
        qualifiers.push(clause.to_string());
    }

    (base_kind, qualifiers, vessels)
}

/// The base kind Atlantis writes for a stack of vessels, and the one a single-type fleet is given.
const FLEET: &str = "Fleet";

/// A clause that is a vessel with a count (`8 Corsairs`), or `None`.
fn counted_vessel(clause: &str) -> Option<VesselEntry> {
    parse_vessel(clause).filter(|vessel| vessel.count.is_some())
}

/// Reads one manifest clause as a vessel, or `None` where it is prose rather than a vessel.
fn parse_vessel(clause: &str) -> Option<VesselEntry> {
    let digits: String = clause.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() {
        // No count, so this is a vessel only if it is written as an item name. Atlantis capitalises
        // every item, and never a state clause such as `closed to player units`.
        let first = clause.chars().next()?;
        if !first.is_uppercase() {
            return None;
        }
        return Some(VesselEntry {
            count: None,
            name: clause.to_string(),
        });
    }

    let name = clause[digits.len()..].trim();
    if name.is_empty() {
        return None;
    }
    Some(VesselEntry {
        count: digits.parse::<i64>().ok(),
        name: name.to_string(),
    })
}

/// Fills the split fields of every structure in a stored region payload written before they existed.
///
/// A remembered hex is stored as the region's own JSON and crosses to a shell as that JSON, never
/// round-tripped through `ReportRegion` - deliberately, so a payload written by a build with fields
/// this one has never heard of survives (`sighting_from_payload` says the same thing). So the
/// back-fill works on the JSON too, and both shells run it at the one place each holds the payload.
///
/// Only a structure whose `baseKind` is missing or empty is filled, or one whose `baseKind` still
/// carries a count - the single-type fleet as builds before ah-661c split it. A real `baseKind` is
/// never empty - a kindless line still yields the whole string - so an already-split structure is
/// left exactly as it is, rather than being split a second time from a `kind` that is no longer a
/// sentence.
pub fn backfill_structure_kinds(region: &mut serde_json::Value) {
    let Some(structures) = region
        .get_mut("structures")
        .and_then(serde_json::Value::as_array_mut)
    else {
        return;
    };

    for structure in structures {
        let Some(object) = structure.as_object_mut() else {
            continue;
        };
        // A base kind with a count in it is the single-type fleet as a build before ah-661c split
        // it, and is split again; `kind` is still the report's sentence, so that is safe.
        let already_split = object
            .get("baseKind")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|base| !base.is_empty() && counted_vessel(base).is_none());
        if already_split {
            continue;
        }
        let kind = object
            .get("kind")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string();
        let (base_kind, qualifiers, vessels) = split_kind(&kind);
        object.insert("baseKind".to_string(), serde_json::json!(base_kind));
        object.insert("qualifiers".to_string(), serde_json::json!(qualifiers));
        object.insert(
            "vessels".to_string(),
            serde_json::to_value(&vessels).unwrap_or_else(|_| serde_json::json!([])),
        );
    }
}

/// Applies one indented economy line to a region.
fn apply_economy_line(region: &mut ReportRegion, body: &str) {
    let Some((label, value)) = body.split_once(':') else {
        return;
    };
    let value = value.trim();

    match label.trim() {
        "Wages" => {
            // `$24.1 (Max: $6796)` — the wage itself is kept verbatim because it is fractional.
            let wage = value.split('(').next().unwrap_or(value).trim();
            region.wages = Some(wage.trim_end_matches('.').to_string());
            // The figure arrives as `$6796).`, so both the closing paren and the full stop go.
            region.max_wages = value
                .split_once("Max:")
                .and_then(|(_, max)| parse_money(max.trim().trim_end_matches(['.', ')'])));
        }
        "Wanted" => region.wanted = parse_market_list(value),
        "For Sale" => region.for_sale = parse_market_list(value),
        "Entertainment available" => region.entertainment = parse_money(value),
        "Products" => region.products = parse_product_list(value),
        _ => {}
    }
}

fn parse_market_list(value: &str) -> Vec<MarketItem> {
    if is_none_list(value) {
        return Vec::new();
    }
    split_top_level(value.trim_end_matches('.'), ',')
        .iter()
        .filter_map(|entry| parse_market_item(entry))
        .collect()
}

fn parse_product_list(value: &str) -> Vec<ItemAmount> {
    if is_none_list(value) {
        return Vec::new();
    }
    split_top_level(value.trim_end_matches('.'), ',')
        .iter()
        .filter_map(|entry| parse_item_amount(entry))
        .collect()
}

/// Assembles one region from its header line and the lines that follow it.
///
/// Units nested under a structure keep that structure's identifier, which is what lets the unit
/// table present the region as the flattened tree it really is.
#[must_use]
/// A record kept verbatim from the line the parser could not read.
///
/// `line.text` rather than `line.body()`: the marker is part of what the player has to recognise
/// when they go and look at the report.
pub(crate) fn unread(line: &LogicalLine, kind: UnreadableKind) -> UnreadableLine {
    UnreadableLine {
        kind,
        line_start: line.line_start,
        line_end: line.line_end,
        text: line.text.clone(),
        lost: None,
        unit_read: None,
    }
}

/// A unit whose line was cut short, or whose line ended in a sentence nobody could read: it
/// reaches the map, and it is listed anyway.
///
/// Unlike every other row on this list, the record this one names *did* reach the map — which is
/// why the panel's footer sentence now ends "except where a note says otherwise".
fn unread_unit_on_map(line: &LogicalLine, read: UnitRead) -> UnreadableLine {
    UnreadableLine {
        unit_read: Some(read),
        ..unread(line, UnreadableKind::Unit)
    }
}

/// Reads the line a region prints when the faction can see a gate there, verbatim.
///
/// The engine writes three forms (`aregion.cpp`, `WriteReport`): `There is a Gate here (Gate N).`,
/// `There is a Gate here (Gate N of M).` and `There is a closed Gate here.` The sentence is kept as
/// printed, so no game's wording needs translating (`ah-r5fg`).
fn parse_gate_line(body: &str) -> Option<String> {
    let sentence = body.trim();
    (sentence.starts_with("There is a ") && sentence.contains(" Gate here"))
        .then(|| sentence.to_owned())
}

pub fn parse_region_block(
    header: &LogicalLine,
    rest: &[LogicalLine],
    unreadable: &mut Vec<UnreadableLine>,
) -> Option<ReportRegion> {
    let mut region = parse_region_header(header.body())?;
    let region_id = region.region_id.clone();
    let mut current_structure: Option<String> = None;
    let mut in_exits = false;
    // Unit numbers this block has already read. The game numbers a unit once, so a repeat is a
    // damaged paste rather than a second unit; see the guard arm below (`ah-bm0d`).
    let mut seen_units: BTreeSet<String> = BTreeSet::new();

    for line in rest {
        let body = line.body();

        if body.starts_with("---") {
            continue;
        }

        if body.trim_end_matches(':') == "Exits" {
            in_exits = true;
            continue;
        }

        match line.marker() {
            Some('+') => {
                match parse_structure(body) {
                    Some(structure) => {
                        current_structure = Some(structure.structure_id.clone());
                        region.structures.push(structure);
                    }
                    None => unreadable.push(unread(line, UnreadableKind::Structure)),
                }
                in_exits = false;
                continue;
            }
            Some(marker @ ('*' | '-')) => {
                // A unit at the outer indent has left any structure behind.
                if line.indent == 0 {
                    current_structure = None;
                }
                match parse_unit(
                    body,
                    marker == '*',
                    &region_id,
                    current_structure.as_deref(),
                ) {
                    // A unit number the block has already printed is not a second unit: the
                    // game numbers units once, so a repeat is a damaged paste. The first row
                    // stands and the repeat is kept verbatim among the lines that could not be
                    // read, exactly as an unparseable unit line is - reaching the map with it
                    // would give one unit two balances in the orders ledger (`ah-bm0d`).
                    // `BTreeSet::insert` returns `false` when the value was already present, so
                    // this arm both tests and records in one step.
                    Some(unit) if !seen_units.insert(unit.unit_id.clone()) => {
                        unreadable.push(unread(line, UnreadableKind::Unit));
                    }
                    Some(unit) => {
                        if unit.read != UnitRead::Complete || unit.line_end_unread {
                            unreadable.push(unread_unit_on_map(line, unit.read));
                        }
                        region.units.push(unit);
                    }
                    None => unreadable.push(unread(line, UnreadableKind::Unit)),
                }
                in_exits = false;
                continue;
            }
            _ => {}
        }

        if in_exits {
            if let Some(exit) = parse_exit(body) {
                region.exits.push(exit);
                continue;
            }
            in_exits = false;
        }

        if let Some(sentence) = parse_gate_line(body) {
            region.gate = Some(sentence);
            continue;
        }

        apply_economy_line(&mut region, body);
    }

    Some(region)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::report::unwrap::unwrap_lines;

    #[test]
    fn a_unit_whose_line_was_cut_short_is_on_the_map_and_on_the_list() {
        let source = concat!(
            "mountain (7,53) in Inhead.\n",
            "* Drones (9498), Borg (21), revealing faction, 100 gnolls\n",
            "  [GNOL], 170 swords [SWOR]. Weight: 1170. Capacity: 0/0/1500/0.\n",
        );

        let lines = unwrap_lines(source);
        let mut unreadable = Vec::new();
        let region = parse_region_block(&lines[0], &lines[1..], &mut unreadable)
            .expect("region should parse");

        assert_eq!(region.units.len(), 1);
        assert_eq!(region.units[0].read, UnitRead::Nothing);
        assert_eq!(unreadable.len(), 1);
        assert_eq!(unreadable[0].kind, UnreadableKind::Unit);
        assert_eq!(unreadable[0].unit_read, Some(UnitRead::Nothing));
        assert_eq!(unreadable[0].lost, None);
        assert_eq!(
            unreadable[0].text,
            "* Drones (9498), Borg (21), revealing faction, 100 gnolls"
        );
    }

    /// `ah-qz8y5`: a sentence the parser does not know keeps the unit on the map with every skill,
    /// and puts the line on the list so the player can see something was not read. `ah-lykp4`: the
    /// unit itself was read in full, and the list says so.
    #[test]
    fn a_unit_with_an_unknown_sentence_is_on_the_map_and_on_the_list() {
        let source = concat!(
            "mountain (7,53) in Inhead.\n",
            "* Scout (1234), Borg (73), leader [LEAD]. Skills: combat [COMB] 1 (30),\n",
            "  stealth [STEA] 2 (90). Favourite colour: blue.\n",
        );

        let lines = unwrap_lines(source);
        let mut unreadable = Vec::new();
        let region = parse_region_block(&lines[0], &lines[1..], &mut unreadable)
            .expect("region should parse");

        assert_eq!(region.units.len(), 1);
        assert_eq!(region.units[0].skills.len(), 2);
        assert_eq!(region.units[0].read, UnitRead::Complete);
        assert!(region.units[0].line_end_unread);
        assert_eq!(unreadable.len(), 1);
        assert_eq!(unreadable[0].kind, UnreadableKind::Unit);
        assert_eq!(unreadable[0].unit_read, Some(UnitRead::Complete));
    }

    #[test]
    fn records_a_unit_line_it_could_not_read() {
        let source = concat!(
            "mountain (7,53) in Inhead.\n",
            "* Seven of Eight (18642), Borg (73), leader [LEAD].\n",
            "* Nameless scout, 1 leader [LEAD].\n",
        );

        let lines = unwrap_lines(source);
        let mut unreadable = Vec::new();
        let region = parse_region_block(&lines[0], &lines[1..], &mut unreadable)
            .expect("region should parse");

        assert_eq!(region.units.len(), 1);
        assert_eq!(unreadable.len(), 1);
        assert_eq!(unreadable[0].kind, UnreadableKind::Unit);
        assert_eq!(unreadable[0].text, "* Nameless scout, 1 leader [LEAD].");
        assert_eq!(unreadable[0].line_start, 3);
        assert_eq!(unreadable[0].line_end, 3);
        assert_eq!(unreadable[0].lost, None);
    }

    #[test]
    fn a_unit_number_repeated_in_a_region_is_read_once() {
        let source = concat!(
            "mountain (7,53) in Inhead.\n",
            "* Seven of Eight (18642), Borg (73), leader [LEAD].\n",
            "* Hugh (18643), Borg (73), leader [LEAD].\n",
            "* Seven of Eight (18642), Borg (73), leader [LEAD].\n",
        );

        let lines = unwrap_lines(source);
        let mut unreadable = Vec::new();
        let region = parse_region_block(&lines[0], &lines[1..], &mut unreadable)
            .expect("region should parse");

        assert_eq!(region.units.len(), 2);
        assert_eq!(region.units[0].unit_id, "18642");
        assert_eq!(region.units[1].unit_id, "18643");
        assert_eq!(unreadable.len(), 1);
        assert_eq!(unreadable[0].kind, UnreadableKind::Unit);
        assert_eq!(
            unreadable[0].text,
            "* Seven of Eight (18642), Borg (73), leader [LEAD]."
        );
        assert_eq!(unreadable[0].line_start, 4);
        assert_eq!(unreadable[0].line_end, 4);
        assert_eq!(unreadable[0].lost, None);
    }

    #[test]
    fn a_repeated_unit_number_is_refused_whether_the_unit_is_ours_or_not() {
        let foreign = concat!(
            "mountain (7,53) in Inhead.\n",
            "- City Guard (4), The Guardsmen (1), 80 leaders [LEAD].\n",
            "- City Guard (4), The Guardsmen (1), 80 leaders [LEAD].\n",
        );

        let lines = unwrap_lines(foreign);
        let mut unreadable = Vec::new();
        let region = parse_region_block(&lines[0], &lines[1..], &mut unreadable)
            .expect("region should parse");

        assert_eq!(region.units.len(), 1);
        assert_eq!(region.units[0].unit_id, "4");
        assert_eq!(unreadable.len(), 1);
        assert_eq!(unreadable[0].kind, UnreadableKind::Unit);

        let mixed = concat!(
            "mountain (7,53) in Inhead.\n",
            "- City Guard (4), The Guardsmen (1), 80 leaders [LEAD].\n",
            "* Seven of Eight (4), Borg (73), leader [LEAD].\n",
        );

        let lines = unwrap_lines(mixed);
        let mut unreadable = Vec::new();
        let region = parse_region_block(&lines[0], &lines[1..], &mut unreadable)
            .expect("region should parse");

        assert_eq!(region.units.len(), 1);
        assert!(!region.units[0].own);
        assert_eq!(unreadable.len(), 1);
        assert_eq!(unreadable[0].kind, UnreadableKind::Unit);
    }

    #[test]
    fn records_a_structure_line_it_could_not_read() {
        let source = concat!(
            "mountain (7,53) in Inhead.\n",
            "+ Cartographers HQ [1] : Fort.\n",
            "+ Nameless shaft.\n",
        );

        let lines = unwrap_lines(source);
        let mut unreadable = Vec::new();
        let region = parse_region_block(&lines[0], &lines[1..], &mut unreadable)
            .expect("region should parse");

        assert_eq!(region.structures.len(), 1);
        assert_eq!(unreadable.len(), 1);
        assert_eq!(unreadable[0].kind, UnreadableKind::Structure);
        assert_eq!(unreadable[0].text, "+ Nameless shaft.");
        assert_eq!(unreadable[0].lost, None);
    }

    #[test]
    fn reads_a_settled_region_header() {
        let region = parse_region_header(
            "mountain (7,53) in Inhead, contains Inholm [city], 12051 peasants (hill dwarves), $33983.",
        )
        .expect("header should parse");

        assert_eq!(region.terrain, "mountain");
        assert_eq!(region.coordinate.x, 7);
        assert_eq!(region.coordinate.y, 53);
        assert_eq!(region.coordinate.z, 1);
        assert_eq!(region.province, "Inhead");
        assert_eq!(
            region.settlement.as_ref().map(|s| s.name.as_str()),
            Some("Inholm")
        );
        assert_eq!(
            region.settlement.as_ref().map(|s| s.size.as_str()),
            Some("city")
        );
        assert_eq!(region.population, Some(12051));
        assert_eq!(region.race.as_deref(), Some("hill dwarves"));
        assert_eq!(region.tax_base, Some(33983));
        assert_eq!(region.region_id, "1:7,53");
    }

    #[test]
    fn reads_an_empty_ocean_header() {
        let region =
            parse_region_header("ocean (26,52) in Atlantis Ocean.").expect("header should parse");

        assert_eq!(region.terrain, "ocean");
        assert_eq!(region.province, "Atlantis Ocean");
        assert_eq!(region.settlement, None);
        assert_eq!(region.population, None);
    }

    #[test]
    fn reads_an_underworld_coordinate() {
        let region =
            parse_region_header("cavern (7,53,underworld) in Deeps.").expect("header should parse");
        assert_eq!(region.coordinate.z, 2);
        assert_eq!(region.region_id, "2:7,53");
    }

    #[test]
    fn reads_the_nexus_onto_its_own_level() {
        let region =
            parse_region_header("nexus (0,0,nexus) in The Void.").expect("header should parse");
        assert_eq!(region.coordinate.z, 0);
        assert_eq!(region.region_id, "0:0,0");
        assert_eq!(region.terrain, "nexus");
        assert_eq!(region.province, "The Void");
    }

    #[test]
    fn reads_a_structure_with_a_remaining_build_cost() {
        let structure =
            parse_structure("+ Building [21] : Magical Citadel, needs 560.").expect("structure");

        assert_eq!(structure.structure_id, "21");
        assert_eq!(structure.name, "Building");
        assert_eq!(structure.kind, "Magical Citadel");
        assert_eq!(structure.needs, Some(560));
    }

    #[test]
    fn reads_a_structure_description_after_the_semicolon() {
        let structure = parse_structure(
            "+ Ent Trade Emporium [2] : Caravanserai; A collection of tents and camel corrals.",
        )
        .expect("structure");

        assert_eq!(structure.kind, "Caravanserai");
        assert!(structure
            .description
            .as_deref()
            .is_some_and(|d| d.contains("camel corrals")));
        assert_eq!(structure.needs, None);
    }

    #[test]
    fn an_unqualified_kind_is_its_own_base_kind() {
        let structure = parse_structure("+ Building [21] : Magical Citadel.").expect("structure");

        assert_eq!(structure.base_kind, "Magical Citadel");
        assert!(structure.qualifiers.is_empty());
        assert!(structure.vessels.is_empty());
    }

    #[test]
    fn a_qualified_lair_keeps_its_clause_as_a_qualifier() {
        let structure =
            parse_structure("+ Lair [0] : Lair, closed to player units.").expect("structure");

        assert_eq!(structure.kind, "Lair, closed to player units");
        assert_eq!(structure.base_kind, "Lair");
        assert_eq!(
            structure.qualifiers,
            vec!["closed to player units".to_string()]
        );
        assert!(structure.vessels.is_empty());
    }

    #[test]
    fn a_fleets_manifest_becomes_vessels() {
        let structure =
            parse_structure("+ Ship [623] : Galley, 40 Galleons, 11 Galleys.").expect("structure");

        assert_eq!(structure.base_kind, "Galley");
        assert_eq!(
            structure.vessels,
            vec![
                VesselEntry {
                    count: Some(40),
                    name: "Galleons".to_string()
                },
                VesselEntry {
                    count: Some(11),
                    name: "Galleys".to_string()
                },
            ]
        );
    }

    #[test]
    fn a_vessel_with_no_number_has_no_count() {
        let structure = parse_structure("+ Ship [7] : Fleet, Longboat.").expect("structure");

        assert_eq!(structure.base_kind, "Fleet");
        assert_eq!(
            structure.vessels,
            vec![VesselEntry {
                count: None,
                name: "Longboat".to_string()
            }]
        );
    }

    #[test]
    fn a_needs_clause_is_not_a_qualifier() {
        let structure =
            parse_structure("+ Building [21] : Magical Tower, needs 560.").expect("structure");

        assert_eq!(structure.needs, Some(560));
        assert_eq!(structure.base_kind, "Magical Tower");
        assert!(structure.qualifiers.is_empty());
        assert!(structure.vessels.is_empty());
    }

    #[test]
    fn a_payload_without_the_split_fields_is_filled_from_its_kind() {
        let mut region = serde_json::json!({
            "structures": [{ "structureId": "623", "kind": "Galley, 40 Galleons" }]
        });

        backfill_structure_kinds(&mut region);

        let structure = &region["structures"][0];
        assert_eq!(structure["baseKind"], "Galley");
        assert_eq!(structure["qualifiers"], serde_json::json!(["40 Galleons"]));
        assert_eq!(
            structure["vessels"],
            serde_json::json!([{ "count": 40, "name": "Galleons" }])
        );
    }

    #[test]
    fn a_payload_that_already_has_them_is_left_alone() {
        let mut region = serde_json::json!({
            "structures": [{
                "structureId": "623",
                "kind": "Galley, 40 Galleons",
                "baseKind": "Galley",
                "qualifiers": ["40 Galleons"],
                "vessels": [{ "count": 40, "name": "Galleons" }]
            }]
        });
        let before = region.clone();

        backfill_structure_kinds(&mut region);

        assert_eq!(region, before);
    }

    /// The single-type fleet as a real report prints it (ah-661c): a fleet of one kind of ship has
    /// no `Fleet,` before it, so its kind clause is the manifest itself. Read from the fixture, not
    /// from a builder, because a builder is what let ah-gicw merge without ever meeting this line.
    #[test]
    fn a_single_type_fleet_is_read_from_the_fixture_line() {
        let line = atlantis_hud_fixtures::G7_F95_T71
            .text
            .lines()
            .find(|line| line.starts_with("+ ADF Implacable [868]"))
            .expect("the fixture carries the fleet");
        assert_eq!(line, "+ ADF Implacable [868] : 8 Corsairs.");

        let structure = parse_structure(line).expect("structure");

        assert_eq!(structure.kind, "8 Corsairs");
        assert_eq!(structure.base_kind, "Fleet");
        assert_eq!(structure.qualifiers, vec!["8 Corsairs".to_string()]);
        assert_eq!(
            structure.vessels,
            vec![VesselEntry {
                count: Some(8),
                name: "Corsairs".to_string()
            }]
        );
    }

    /// No structure in any committed report keeps a count in its base kind: whatever a fleet's
    /// spelling, every reader gets its ships from `vessels` (ah-661c).
    #[test]
    fn no_fixture_structure_has_a_counted_base_kind() {
        for report in atlantis_hud_fixtures::ALL {
            for line in unwrap_lines(report.text) {
                if !line.text.starts_with("+ ") {
                    continue;
                }
                let Some(structure) = parse_structure(&line.text) else {
                    continue;
                };
                assert!(
                    !structure
                        .base_kind
                        .starts_with(|c: char| c.is_ascii_digit()),
                    "{}: {:?} has base kind {:?}",
                    report.file,
                    line.text,
                    structure.base_kind
                );
            }
        }
    }

    /// A hex remembered by a build before ah-661c carries the old split, `baseKind: "8 Corsairs"`
    /// with no vessels, and is split again from its kind.
    #[test]
    fn a_stored_single_type_fleet_is_re_split() {
        let mut region = serde_json::json!({
            "structures": [{
                "structureId": "868",
                "kind": "8 Corsairs",
                "baseKind": "8 Corsairs",
                "qualifiers": [],
                "vessels": []
            }]
        });

        backfill_structure_kinds(&mut region);

        let structure = &region["structures"][0];
        assert_eq!(structure["baseKind"], "Fleet");
        assert_eq!(structure["qualifiers"], serde_json::json!(["8 Corsairs"]));
        assert_eq!(
            structure["vessels"],
            serde_json::json!([{ "count": 8, "name": "Corsairs" }])
        );
    }

    #[test]
    fn reads_an_exit() {
        let exit = parse_exit("North : ocean (8,52) in Atlantis Ocean.").expect("exit");
        assert_eq!(exit.direction, "North");
        assert_eq!(exit.terrain, "ocean");
        assert_eq!(exit.coordinate.x, 8);
    }

    #[test]
    fn assembles_a_whole_region_block() {
        let source = concat!(
            "mountain (7,53) in Inhead, contains Inholm [city], 12051 peasants (hill dwarves), $33983.\n",
            "------------------------------------------------------------\n",
            "  Wages: $24.1 (Max: $6796).\n",
            "  Wanted: 138 grain [GRAI] at $24, 118 livestock [LIVE] at $23.\n",
            "  For Sale: 482 hill dwarves [HDWA] at $77.\n",
            "  Entertainment available: $2500.\n",
            "  Products: 57 grain [GRAI], 37 iron [IRON], 17 stone [STON].\n",
            "\n",
            "Exits:\n",
            "  North : mountain (7,51) in Inhead.\n",
            "  Northeast : ocean (8,52) in Atlantis Ocean.\n",
            "\n",
            "- Unit (5812), Wanderers (83), avoiding, behind, hill dwarf [HDWA].\n",
            "* Seven of Eight (18642), Borg TNG (95), avoiding, behind, leader [LEAD].\n",
            "\n",
            "+ Cartographers HQ [1] : Fort.\n",
            "  - Eastern Watch (14353), on guard, Elder Tree Forests (32), 120 hill dwarves [HDWA].\n",
        );

        let lines = unwrap_lines(source);
        let region = parse_region_block(&lines[0], &lines[1..], &mut Vec::new())
            .expect("region should parse");

        assert_eq!(region.wages.as_deref(), Some("$24.1"));
        assert_eq!(region.max_wages, Some(6796));
        assert_eq!(region.entertainment, Some(2500));
        assert_eq!(region.wanted.len(), 2);
        assert_eq!(region.for_sale.len(), 1);
        assert_eq!(region.products.len(), 3);
        assert_eq!(region.exits.len(), 2);
        assert_eq!(region.structures.len(), 1);
        assert_eq!(region.units.len(), 3);

        let own: Vec<&str> = region
            .units
            .iter()
            .filter(|unit| unit.own)
            .map(|unit| unit.unit_id.as_str())
            .collect();
        assert_eq!(own, vec!["18642"]);

        let nested = region
            .units
            .iter()
            .find(|unit| unit.unit_id == "14353")
            .expect("nested unit");
        assert_eq!(nested.structure_id.as_deref(), Some("1"));

        // The units before the structure are not attributed to it.
        let outer = region
            .units
            .iter()
            .find(|unit| unit.unit_id == "5812")
            .expect("outer unit");
        assert_eq!(outer.structure_id, None);
    }

    /// The engine's three gate sentences (`aregion.cpp`, `WriteReport`): a numbered gate, one
    /// that also prints the total when gate numbers are not dispersed, and a closed gate.
    #[test]
    fn reads_the_gate_sentence_verbatim() {
        for sentence in [
            "There is a Gate here (Gate 987).",
            "There is a Gate here (Gate 12 of 150).",
            "There is a closed Gate here.",
        ] {
            let source = format!(
                "mountain (36,4) in Slounspifra.\n\nExits:\n  North : mountain (36,2) in Slounspifra.\n\n{sentence}\n\n* Robin Hood (1162), The Disinherited Knights (42), leader [LEAD].\n"
            );
            let lines = unwrap_lines(&source);
            let region = parse_region_block(&lines[0], &lines[1..], &mut Vec::new())
                .expect("region should parse");
            assert_eq!(region.gate.as_deref(), Some(sentence));
            assert_eq!(region.exits.len(), 1);
            assert_eq!(region.units.len(), 1);
        }
    }

    #[test]
    fn a_region_without_a_gate_line_has_none() {
        let source = "mountain (36,4) in Slounspifra.\n\nExits:\n  North : mountain (36,2) in Slounspifra.\n";
        let lines = unwrap_lines(source);
        let region = parse_region_block(&lines[0], &lines[1..], &mut Vec::new())
            .expect("region should parse");
        assert_eq!(region.gate, None);
    }
}
