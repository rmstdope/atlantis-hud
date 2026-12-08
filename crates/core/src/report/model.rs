//! Domain model for a parsed NewOrigins turn report.
//!
//! This sits alongside the older flat summaries rather than replacing them, so the existing wire
//! types and panels keep working while the UI is rebuilt. Everything here is what the report
//! actually says; nothing is inferred.

use serde::{Deserialize, Serialize};

/// A hex, in the game's own coordinate space.
///
/// `z` is the engine's own level index (see [`crate::report::level`]): the nexus is 0, the surface
/// 1, the underworld 2. Only coordinates where `x + y` is even exist, which is why the map is drawn
/// with flat-top hexes: north and south are direct neighbours.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Coordinate {
    pub x: i32,
    pub y: i32,
    pub z: u32,
}

impl Coordinate {
    /// Canonical identifier, matching how the game writes a hex in an orders file.
    #[must_use]
    pub fn id(&self) -> String {
        format!("{}:{},{}", self.z, self.x, self.y)
    }
}

/// A quantity of one item, as in `57 grain [GRAI]`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ItemAmount {
    pub amount: i64,
    pub name: String,
    pub tag: String,
    /// The work an unfinished ship still needs, as the report prints it after the tag -
    /// `unfinished Galleon [GALL] (needs 33)` (`ah-uxmh`). `None` for every other item, and for a
    /// payload persisted before the field existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub needs: Option<i64>,
}

impl ItemAmount {
    /// An item as the report spells it, `57 grain [GRAI]`, with every optional part unset.
    ///
    /// Build items through this rather than a struct literal (`ah-vojk`), so that a new optional
    /// field is added here alone; set the optional parts with the `with_*` methods below.
    #[must_use]
    pub fn new(amount: i64, name: impl Into<String>, tag: impl Into<String>) -> Self {
        Self {
            amount,
            name: name.into(),
            tag: tag.into(),
            needs: None,
        }
    }

    /// The work an unfinished ship still needs (`ah-uxmh`).
    #[must_use]
    pub fn with_needs(mut self, needs: i64) -> Self {
        self.needs = Some(needs);
        self
    }
}

/// An item offered or sought in a market, as in `138 grain [GRAI] at $24`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct MarketItem {
    pub amount: i64,
    pub name: String,
    pub tag: String,
    pub price: i64,
}

/// A settlement inside a region, as in `contains Inholm [city]`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, rename = "SettlementInfo", export_to = "SettlementInfo.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct Settlement {
    pub name: String,
    /// `village`, `town` or `city`.
    pub size: String,
}

/// One of the six neighbours named in a region's `Exits` block.
///
/// An exit names a region the faction may never have visited, which is what makes a third map
/// state necessary: known by name, with terrain and province but nothing else.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, rename = "RegionExit", export_to = "RegionExit.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct Exit {
    pub direction: String,
    pub terrain: String,
    pub coordinate: Coordinate,
    pub province: String,
    pub settlement: Option<Settlement>,
}

/// One vessel named inside a fleet's manifest: `40 Galleons`.
///
/// `count` is `None` where the report named a vessel without a number. The count is NOT assumed to
/// be one here, because whether an unnumbered vessel counts as one is the *reader's* question, and
/// `vesselCount` in the map layer already answers it its own way (`ah-nmts`).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, rename = "VesselEntry", export_to = "VesselEntry.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct VesselEntry {
    pub count: Option<i64>,
    pub name: String,
}

/// A building, ship or road, as introduced by a `+` line.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, rename = "StructureInfo", export_to = "StructureInfo.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct Structure {
    pub structure_id: String,
    pub name: String,
    /// The kind as the report wrote it, qualifiers and all: `Galley, 40 Galleons, 11 Galleys`,
    /// `Lair, closed to player units`, `Fort`, `Road N`.
    ///
    /// Unchanged in meaning, and still what a player is shown - the three fields below are derived
    /// from it. A remembered hex is stored as this region's own JSON and read back as it was
    /// written, never re-parsed, so redefining this field would retroactively change what every
    /// stored snapshot says (`ah-nmts`).
    pub kind: String,
    /// The kind alone, before the first comma: `Galley`, `Lair`, `Road N`. Case as the report
    /// wrote it; a reader that matches on bare words lower-cases it itself.
    #[serde(default)]
    pub base_kind: String,
    /// Everything after the first comma, one trimmed clause per entry:
    /// `["closed to player units"]`. The `, needs N` clause is not among them - it is `needs`.
    #[serde(default)]
    pub qualifiers: Vec<String>,
    /// The qualifiers that name vessels, parsed. Empty for every structure that is not a fleet.
    #[serde(default)]
    pub vessels: Vec<VesselEntry>,
    pub description: Option<String>,
    /// Remaining build cost when the structure is unfinished.
    pub needs: Option<i64>,
}

/// A skill with its level and accumulated study points, as in `stealth [STEA] 5 (450)`.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, rename = "SkillInfo", export_to = "SkillInfo.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub name: String,
    pub tag: String,
    pub level: u32,
    pub points: u32,
}

/// A unit's combat spell, as `Combat spell: fire [FIRE].` gives it.
///
/// No level and no study points, because the report does not print them here: the section names
/// the spell the mage is set to cast, not the mage's standing in it. That standing is already in
/// `skills` under the same tag whenever the mage has studied it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct CombatSpell {
    pub name: String,
    pub tag: String,
}

/// Study points one month of study is worth.
///
/// `rules/skills_studying` gives the month structure and publishes no point rate; thirty is the
/// rate [`level_for_points`] is already written against - its thresholds are `30 * n(n+1)/2`, which
/// is the `15 * (level + 1) * (level + 2)` in its loop. Points that are not multiples of thirty are
/// ordinary (practice grants them), so this is the rate of a *studied* month and never a guarantee
/// that points advance by it.
pub const STUDY_POINTS_PER_MONTH: u32 = 30;

/// The level `points` study points a man buys, as the rules count them: level 1 costs one month,
/// level 2 two more, level 3 three more, so level `n` stands at `30 * n(n+1)/2` days - the figure
/// a report prints in brackets, which is per man and not a unit total.
///
/// Checked against every skill reading in `tests/fixtures/reports` (ah-z73s.1).
#[must_use]
pub fn level_for_points(points: u32) -> u32 {
    let mut level = 0;
    while points >= 15 * (level + 1) * (level + 2) {
        level += 1;
    }
    level
}

/// A unit as the report describes it.
///
/// Ownership comes from the report's own marker: `*` for your units, `-` for everyone else's. It is
/// never inferred, which is what makes the read-only rule for foreign units exact.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ReportUnit {
    pub unit_id: String,
    pub name: String,
    pub region_id: String,
    /// Absent when a foreign unit conceals its faction.
    pub faction_id: Option<String>,
    pub faction_name: Option<String>,
    pub own: bool,
    pub on_guard: bool,
    pub flags: Vec<String>,
    pub items: Vec<ItemAmount>,
    pub skills: Vec<Skill>,
    /// The spell this unit casts in a battle, when it is a mage that has set one.
    ///
    /// Your own units only: a foreign unit's line never carries the section - 65 of 1392 own unit
    /// blocks across `tests/fixtures/reports` carry `Combat spell:`, and 0 of 6886 foreign ones.
    ///
    /// `serde(default)` because payloads persisted before this field existed carry none, exactly as
    /// `men_by_race` does below.
    #[serde(default)]
    pub combat_spell: Option<CombatSpell>,
    /// The skills the report says this unit can study, from its `Can Study:` section, each a
    /// name and a tag exactly as [`CombatSpell`] carries them. Own units only, as that section is.
    ///
    /// Read so a `STUDY` of a skill the shipped catalogue lacks but the game offers is not taken
    /// for a typo (`ah-9199`). `serde(default)` for payloads persisted before it existed, and kept
    /// out of the TypeScript type: nothing in the shell reads it.
    #[serde(default)]
    #[cfg_attr(test, ts(skip))]
    pub can_study: Vec<CombatSpell>,
    /// How many people the unit contains.
    ///
    /// Exact once the unit has been classified against the scraped item catalogue; until then it
    /// is the size of the leading item group, which is right for the common case and wrong for a
    /// unit holding two races. [`men_estimated`](Self::men_estimated) says which it is.
    pub men: i64,
    /// Whether [`men`](Self::men) is a guess rather than a count.
    ///
    /// True until `classify_units` has run against a catalogue that recognises everything the unit
    /// holds. A report writes a unit's people and its equipment as one undifferentiated list, so
    /// the two cannot be separated without an item reference.
    ///
    /// Defaults to true, which matters for payloads persisted before this field existed: those
    /// came from a build that could not classify at all, so the estimate is what they carry.
    #[serde(default = "estimated_until_classified")]
    pub men_estimated: bool,
    /// The unit's people, by race, once it has been classified. Empty while estimated.
    #[serde(default)]
    pub men_by_race: Vec<ItemAmount>,
    pub weight: Option<i64>,
    pub capacity: Option<String>,
    #[serde(default)]
    pub movement: Option<UnitMovement>,
    /// Set when the unit sits inside a structure.
    pub structure_id: Option<String>,
    /// How much of this unit's line the parser read. See [`UnitRead`].
    #[serde(default)]
    pub read: UnitRead,
    /// One or more sentences at the end of the unit's line could not be read, though everything it
    /// holds was (ah-lykp4). Only ever `true` beside [`UnitRead::Complete`]: a unit that also lost
    /// part of what it holds is `Partial` or `Nothing`, and that treatment wins. Absent when false.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(as = "Option<bool>", optional))]
    pub line_end_unread: bool,
    /// The unit's description, verbatim, as its line printed it after `; ` (set in game with
    /// `DESCRIBE UNIT`, `rules/describe`). Absent when the line carries none (ah-q418s).
    //
    // `skip_serializing_if` with `ts(optional)`, as `FieldChange::cause` does: the TypeScript says
    // `description?: string`, a key that is absent rather than `null`, and the wire must agree.
    // `serde(default)` reads payloads stored before the field existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub description: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum UnitMovementMode {
    Fly,
    Ride,
    Walk,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum UnitMovementStatus {
    Overloaded,
    Fly,
    Ride,
    Walk,
}

/// What a report says a unit can carry while swimming.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum SwimCapacity {
    /// This world has no swimming rule, or no ruleset was in hand to say that it has one.
    /// Nothing about swimming is shown, which is exactly how every surface read before this.
    #[default]
    Absent,
    /// The world swims, but nothing in hand states what this unit can carry doing it.
    Unstated,
    /// What it can carry while swimming.
    Stated { capacity: i64 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct UnitMovement {
    pub status: UnitMovementStatus,
    pub load: i64,
    pub fly: i64,
    pub ride: i64,
    pub walk: i64,
    pub capacity_mode: UnitMovementMode,
    /// What this unit can carry while swimming.
    ///
    /// A tri-state rather than a number because "this world has no swimming", "nothing says how
    /// much" and "nothing at all" are three different answers, and reading either of the first two
    /// as a zero would be inventing a fact about the unit.
    #[serde(default)]
    pub swim: SwimCapacity,
}

/// A unit that has not been through classification carries an estimate, so that is the default a
/// payload without the field gets.
fn estimated_until_classified() -> bool {
    true
}

/// A unit nobody has described yet: no people, nothing carried, and — like every payload written
/// before classification existed — an estimate rather than a count. Tests build from this with
/// struct update; production never does.
impl Default for ReportUnit {
    fn default() -> Self {
        Self {
            unit_id: String::new(),
            name: String::new(),
            region_id: String::new(),
            faction_id: None,
            faction_name: None,
            own: false,
            on_guard: false,
            flags: Vec::new(),
            items: Vec::new(),
            skills: Vec::new(),
            combat_spell: None,
            can_study: Vec::new(),
            men: 0,
            men_estimated: true,
            men_by_race: Vec::new(),
            weight: None,
            capacity: None,
            movement: None,
            structure_id: None,
            read: UnitRead::Complete,
            line_end_unread: false,
            description: None,
        }
    }
}

/// A region as the report describes it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ReportRegion {
    pub region_id: String,
    pub coordinate: Coordinate,
    pub terrain: String,
    pub province: String,
    pub settlement: Option<Settlement>,
    pub population: Option<i64>,
    /// Race of the peasants, when the region has any.
    pub race: Option<String>,
    /// The figure the game prints after the peasant count.
    pub tax_base: Option<i64>,
    pub wages: Option<String>,
    pub max_wages: Option<i64>,
    pub entertainment: Option<i64>,
    pub products: Vec<ItemAmount>,
    pub wanted: Vec<MarketItem>,
    pub for_sale: Vec<MarketItem>,
    pub exits: Vec<Exit>,
    /// The report's gate sentence, word for word (`There is a Gate here (Gate 987).`), when it
    /// printed one. The game prints it only to a faction with a Gate Lore unit there (data/skills
    /// `gate lore [GATE] 1`), so `None` means "not printed", never "no gate". Defaulted so a
    /// sighting stored before the field existed still reads (`ah-r5fg`).
    #[serde(default)]
    pub gate: Option<String>,
    pub structures: Vec<Structure>,
    pub units: Vec<ReportUnit>,
}

impl ReportRegion {
    /// How the region reads in the interface, for example `mountain (7,53) in Inhead`.
    #[must_use]
    pub fn label(&self) -> String {
        region_label(
            &self.terrain,
            self.coordinate.x,
            self.coordinate.y,
            &self.province,
        )
    }
}

/// The label a region is shown by: its terrain, coordinate and province, spelled the same way
/// whichever call built the region it comes from.
#[must_use]
pub fn region_label(terrain: &str, x: i32, y: i32, province: &str) -> String {
    format!("{terrain} ({x},{y}) in {province}")
}

/// How a structure is pointed at where a sentence has to be unambiguous about which one:
/// `Shaft [3]`.
///
/// Distinct from `orders::semantics::structure_label`, which writes the bare name because its
/// sentences already say which hex they are about.
#[must_use]
pub fn numbered_structure_label(structure: &Structure) -> String {
    format!("{} [{}]", structure.name, structure.structure_id)
}

/// How much of a unit's line the parser actually read.
///
/// A report is a fixed-width wrapped document, and a fragment carries no marker saying it is one
/// (`unwrap.rs`). A report wrapped at a narrower column than the game's own leaves a unit's line cut
/// short, and everything after the break — items, `Weight`, `Capacity`, `Skills` — never reaches the
/// model. This says so, so nothing downstream mistakes an unread figure for a measured zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum UnitRead {
    /// The whole line was read. Every unit in every committed fixture.
    #[default]
    Complete,
    /// Some of what the unit holds was read, and some was not.
    Partial,
    /// Nothing the unit holds was read. The unit itself — name, number, faction — still was.
    Nothing,
}

/// What kind of record the parser failed to read. Fixed set; the shell renders one word per case.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum UnreadableKind {
    Region,
    Unit,
    Structure,
    Battle,
    Attitude,
}

/// What a rejected region block took with it. Only ever `Some` for [`UnreadableKind::Region`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct LostBlock {
    /// Source lines after the block's own header line.
    pub further_lines: usize,
    /// How many of those carried a unit marker (`*` or `-`).
    pub units: usize,
}

/// One record the parser could not read, kept verbatim so the player can see what was lost.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct UnreadableLine {
    pub kind: UnreadableKind,
    /// 1-based source line numbers, from `LogicalLine`. Equal when the record did not wrap.
    pub line_start: usize,
    pub line_end: usize,
    /// The joined logical line, exactly as the parser saw it.
    pub text: String,
    pub lost: Option<LostBlock>,
    /// For a `Unit` row whose unit still reached the map, how much of it was read.
    ///
    /// `None` for every other row. `Some(UnitRead::Complete)` only for a unit whose holdings were
    /// all read and only the end of its line was not (`ReportUnit::line_end_unread`, ah-lykp4); a
    /// unit read in full is not on this list at all.
    #[serde(default)]
    pub unit_read: Option<UnitRead>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The TypeScript says `description?: string`, so a unit without one carries no key at all -
    /// never `null` - and a payload stored before the field existed still reads (ah-q418s).
    #[test]
    fn a_unit_without_a_description_writes_no_description_key() {
        let bare = serde_json::to_value(ReportUnit::default()).expect("serialises");
        assert!(bare.get("description").is_none(), "{bare}");

        let described = ReportUnit {
            description: Some("Merlin's helper".to_string()),
            ..ReportUnit::default()
        };
        let value = serde_json::to_value(&described).expect("serialises");
        assert_eq!(value["description"], "Merlin's helper");

        let read: ReportUnit = serde_json::from_value(bare).expect("reads back");
        assert_eq!(read.description, None);
    }

    #[test]
    fn item_amount_new_leaves_needs_unset() {
        let item = ItemAmount::new(57, "grain", "GRAI");
        assert_eq!(item.amount, 57);
        assert_eq!(item.name, "grain");
        assert_eq!(item.tag, "GRAI");
        assert_eq!(item.needs, None);
    }

    #[test]
    fn with_needs_sets_the_remaining_work() {
        let ship = ItemAmount::new(1, "unfinished Galleon", "GALL").with_needs(33);
        assert_eq!(ship.needs, Some(33));
    }

    #[test]
    fn a_unit_is_read_completely_unless_something_says_otherwise() {
        assert_eq!(ReportUnit::default().read, UnitRead::Complete);

        let stored = r#"{
            "unitId": "1",
            "name": "Scout",
            "regionId": "r",
            "factionId": null,
            "factionName": null,
            "own": true,
            "onGuard": false,
            "flags": [],
            "items": [],
            "skills": [],
            "men": 0,
            "weight": null,
            "capacity": null,
            "structureId": null
        }"#;
        let unit: ReportUnit = serde_json::from_str(stored).expect("payload without read parses");

        assert_eq!(unit.read, UnitRead::Complete);
    }

    #[test]
    fn a_default_unit_is_estimated_until_classified() {
        let unit = ReportUnit::default();

        assert!(unit.men_estimated);
        assert!(unit.men_by_race.is_empty());
    }

    #[test]
    fn a_default_region_has_the_nexus_origin() {
        let region = ReportRegion::default();

        assert_eq!(region.coordinate, Coordinate { x: 0, y: 0, z: 0 });
        assert!(region.units.is_empty());
    }

    #[test]
    fn level_for_points_matches_the_rules_thresholds() {
        assert_eq!(level_for_points(0), 0);
        assert_eq!(level_for_points(29), 0);
        assert_eq!(level_for_points(30), 1);
        assert_eq!(level_for_points(89), 1);
        assert_eq!(level_for_points(90), 2);
        assert_eq!(level_for_points(180), 3);
        assert_eq!(level_for_points(299), 3);
        assert_eq!(level_for_points(300), 4);
        assert_eq!(level_for_points(450), 5);
    }

    #[test]
    fn a_studied_month_is_thirty_points() {
        assert_eq!(level_for_points(STUDY_POINTS_PER_MONTH), 1);
        assert_eq!(level_for_points(STUDY_POINTS_PER_MONTH - 1), 0);
    }
}
