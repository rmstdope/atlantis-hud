//! The movement ruleset, as scraped from a game's own rules and data pages.
//!
//! Reads `config/public/ruleset.json`, which `packages/ruleset` writes; every struct here refuses a
//! key it does not know, so a field the scraper adds without a home here fails
//! `tests/movement/ruleset/`.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// The order language served by a ruleset.
///
/// The value is explicit because a ruleset's source URL is provenance, not a stable language
/// selection API. The three profiles are the worlds this build ships.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/OrderLanguage.ts")
)]
#[serde(rename_all = "kebab-case")]
pub enum OrderLanguage {
    NewOrigins,
    NewAgeArcanum,
    NewAgeTrident,
}

/// How a unit is getting about, in the order the game prefers.
///
/// There is deliberately no `Swim`. The rules page names exactly three modes of travel on foot or
/// mount - "There are three modes of travel: walking, riding and flying" - and never gives
/// swimming an allowance, so a `movement_points(Swim)` could only ever return an invented number.
/// A unit's swim capacity still matters, but as a legality question rather than a speed one, and
/// this ruleset's water rule exempts only flight from needing a ship.
///
/// `Sail` is the exception to "no invented number": a fleet's speed comes from the fleet itself -
/// the server's stated `MaxSpeed`, or the slowest hull's `moves` - never from this ruleset's
/// per-mode table, which is why [`Ruleset::movement_points`] refuses to answer for it. Its terrain
/// cost is likewise its own rule (see [`SailingRule`]) rather than another entry doubled for a
/// mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/MovementMode.ts")
)]
#[serde(rename_all = "camelCase")]
pub enum MovementMode {
    Fly,
    Ride,
    Sail,
    Walk,
}

/// Movement points a unit gets per month, by mode.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/MovementPoints.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MovementPoints {
    pub walk: u32,
    pub ride: u32,
    pub fly: u32,
}

/// What entering a region costs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/TerrainCosts.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerrainCosts {
    /// What ordinary going costs, and what any terrain the page never names costs.
    pub normal: u32,
    /// Lower-cased terrain names that cost more than `normal`, and what each of them costs.
    ///
    /// A map rather than a list and one premium, because a ruleset may state more than one tier:
    /// Atlantis New Age charges 2 for forest and 4 for volcano in a single sentence.
    pub premiums: BTreeMap<String, u32>,
    /// The modes of travel the premiums apply to.
    ///
    /// Scraped rather than assumed: both wordings name riding and walking and neither names
    /// flight, so difficult ground costs a flier nothing extra. Charging one anyway is a wrong
    /// number presented as fact.
    pub premium_for: Vec<MovementMode>,
}

/// What a connected road does to a cost.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/RoadRule.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoadRule {
    pub divisor: u32,
    pub minimum_cost: u32,
}

/// The water rule, including the terrain name it is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/OceanRule.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OceanRule {
    pub requires_ship_unless_flying: bool,
    pub flying_must_end_on_land: bool,
    /// Lower-cased, and taken from the rule's own sentence rather than assumed to be `ocean`.
    pub terrain: String,
    /// Further terrains this world counts as water, lower-cased, beyond the one the ocean
    /// sentence names. Empty in a world whose only water is the ocean.
    ///
    /// `newage trident rules/movement_sailing`: "Lakes count as water for this purpose, and a
    /// region bordering one counts as its shore, so fleets may also sail between a lake and the
    /// land around it." New Origins' sailing section says nothing of the kind, but its engine
    /// treats a lake as water all the same (`../Atlantis gamedata.cpp` gives `lake` the similar
    /// type `R_OCEAN`), so the scraper supplies `lake` there from the engine (ah-qpud9).
    #[serde(default)]
    pub also_water: Vec<String>,
}

/// What a world lets a unit do in the water under its own power.
///
/// `newage trident rules/movement_normal`: "Swimming units are restricted to coastal ocean
/// regions and lakes. Deep ocean regions cannot be entered by swimming units, with one
/// exception: a unit carried by sea creatures able to bear its whole weight rides out into deep
/// water safely. Ships are not affected by this restriction." New Origins' movement section
/// carries no such paragraph, only "there are items that can enable your units to fly or walk on
/// water", and its catalogue gives `data/TURT` and `data/LIZA` a swimming capacity. Its rule is
/// therefore open: nothing listed as `unrestricted` because nothing is restricted, and
/// `deep_needs_sea_creatures` false (ah-on09).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/SwimmingRule.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SwimmingRule {
    /// Water a swimmer may enter whatever its depth, lower-cased. The rule names lakes. The
    /// ocean is deliberately absent: it is open to a swimmer only where it is coastal.
    pub unrestricted: Vec<String>,
    /// Whether deep water is closed except to a unit its sea creatures can bear entire.
    pub deep_needs_sea_creatures: bool,
}

/// What a fleet pays to enter a region, and where it may go.
///
/// A fleet's own rule rather than another entry on the terrain premium: "For a fleet to enter any
/// region only costs one movement point; the cost of two movement points for entering, say, a
/// forest coastal region, does not apply."
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/SailingRule.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SailingRule {
    /// Movement points a fleet spends entering any region, whatever the terrain.
    pub flat_cost: u32,
    /// Whether a fleet may only enter a land region through a coastal one - "a non-ocean region
    /// with at least one adjacent ocean region."
    pub land_needs_coast: bool,
    /// The terrain a fleet sails freely across, lower-cased. Mirrors [`OceanRule::terrain`].
    pub terrain: String,
    /// Whether this world restricts which side of a land region a fleet may leave by.
    ///
    /// `rules/movement_sailing`, in every committed world: "Ships may not sail through single hex
    /// land masses and must leave via the same side they entered or a side adjacent to that one."
    /// False only for a ruleset written before this was scraped, where the old behaviour stands
    /// rather than a rule the file never stated.
    #[serde(default)]
    pub side_restricted: bool,
}

/// The sentence each scraped value came from, kept so a reader can check the scraper's work.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/Provenance.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Provenance {
    pub movement_points: String,
    pub terrain_costs: String,
    pub road: String,
    pub ocean: String,
    pub sailing: String,
    /// The swimming paragraph, or `""` in a world that has no swimming rule - which is the honest
    /// provenance for a rule that is not there. `#[serde(default)]` for the same reason as
    /// [`MovementRules::swimming`].
    #[serde(default)]
    pub swimming: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/MovementRules.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MovementRules {
    pub movement_points: MovementPoints,
    pub terrain_costs: TerrainCosts,
    pub road: RoadRule,
    pub ocean: OceanRule,
    pub sailing: SailingRule,
    /// The swimming rule, or `None` in a world whose rules page has no swimming paragraph and
    /// whose catalogue gives nothing a swimming capacity.
    ///
    /// `#[serde(default)]` because this struct carries `deny_unknown_fields` and a reader may
    /// still hold a ruleset written before this field existed - a cached one in a player's
    /// browser, or a stale built ruleset artefact under a shell's `dist` directory.
    ///
    /// (Written without a `dist` glob on purpose: ts-rs copies a doc comment verbatim into a
    /// TypeScript block comment, so a `*` followed by a `/` in one closes that comment early and
    /// the generated file will not parse.)
    #[serde(default)]
    pub swimming: Option<SwimmingRule>,
    pub provenance: Provenance,
}

/// What an item is, which is how a unit line is split into men and equipment.
///
/// Deliberately tolerant, unlike the movement rules. What an item is has no bearing on what a hex
/// costs, so a ruleset that invents a sixth kind should cost the same routes as before rather than
/// refuse to plan at all. `is_man` only needs to know that an unknown kind is not a race.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/ItemKind.ts")
)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Man,
    Mount,
    Monster,
    Ship,
    Equipment,
    /// A kind this build has never heard of.
    Unknown,
}

impl<'de> Deserialize<'de> for ItemKind {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        // Hand-written because serde's `#[serde(other)]` is only allowed on tagged enums, and a
        // derived enum would make one unrecognised item fatal to the whole ruleset.
        Ok(match String::deserialize(deserializer)?.as_str() {
            "man" => Self::Man,
            "mount" => Self::Mount,
            "monster" => Self::Monster,
            "ship" => Self::Ship,
            "equipment" => Self::Equipment,
            _ => Self::Unknown,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/ItemCapacity.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemCapacity {
    pub walk: i64,
    pub ride: i64,
    pub fly: i64,
    pub swim: i64,
}

/// Which modes an item can carry itself in, whether or not it has spare capacity to carry more.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/SelfMobility.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelfMobility {
    pub walk: bool,
    pub ride: bool,
    pub fly: bool,
    pub swim: bool,
}

/// A monster's fighting numbers, which is all the risk heuristic weighs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/MonsterCombat.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MonsterCombat {
    pub skill: i64,
    pub attacks_per_round: i64,
    pub hits_to_kill: i64,
    pub damage_per_attack: i64,
}

/// What wielding a weapon needs, as the data page's wield clause states it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/Weapon.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Weapon {
    /// The skill tag needed to wield it, or `None` where the page says none is needed.
    #[serde(default)]
    pub needs: Option<String>,
}

/// The race-dependent study ceilings stated by `data/LEAD` and the other race entries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(
        export,
        export_to = "../../../ruleset/src/generated/RaceSkillLimits.ts"
    )
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RaceSkillLimits {
    pub specialized_skills: Vec<String>,
    pub specialized_level: u32,
    pub default_level: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/ItemEntry.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemEntry {
    pub tag: String,
    pub name: String,
    pub kind: ItemKind,
    pub weight: i64,
    pub capacity: ItemCapacity,
    pub self_mobile: SelfMobility,
    pub moves: u32,
    /// The race's specialized and fallback study ceilings. `None` for non-races, unrecognized
    /// race prose, and rulesets cached before `ah-9hp7.1`.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub skill_limits: Option<RaceSkillLimits>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub combat: Option<MonsterCombat>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub cargo_capacity: Option<i64>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub capacity_condition: Option<String>,
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub sailing_skill: Option<i64>,
    /// How many mages may study above level 2 aboard one ship of this kind - `data/Galleon`'s
    /// "This ship will allow one mage to study above level 2" - read from the sentence a building's
    /// [`BuildingEntry::mages`] is. Ships only, zero where the entry says nothing; `None` for
    /// anything that is not a ship and for a ruleset scraped before ah-yw4p.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub mages: Option<i64>,
    /// What WITHDRAW costs per unit of this item, in silver. `None` for an item the page prices
    /// nowhere - anything that is not a basic item - and for a ruleset cached before `ah-1wcw.6`.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub withdraw_cost: Option<i64>,
    /// Present only for weapons - an item whose page description states how it is wielded. `None`
    /// for everything else, and for a ruleset cached before `ah-1ad6.1`.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub weapon: Option<Weapon>,
    /// Silver of maintenance paid by one item. `None` when the data page does not call it food,
    /// and for a ruleset generated before this field existed.
    ///
    /// Scraped from the rules page (`rules/economy_maintenance`), which states what one unit of
    /// food is worth, and applied to the foods that sentence names. Where the data page states a
    /// different figure - as New Origins' does, saying 30 where its rules page says 50 - the rules
    /// page wins.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub maintenance_value: Option<i64>,
    /// What the data page says about it, after the preamble of name, tag, weight and capacity the
    /// fields above already carry. `None` for an entry that is nothing but that preamble, and for
    /// a ruleset cached before ah-3cj4.2, which carried no prose at all.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub description: Option<String>,
    /// How a ship of this kind is built, from the shipbuilding skill's BUILD sentences
    /// (`data/shipbuilding`: "may BUILD Galleons [GALL] from 75 wood [WOOD]"). Ships only; `None`
    /// for everything else, for a ship no skill names, and for a ruleset scraped before `ah-uxmh`.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub ship_build: Option<ShipBuild>,
}

/// What building one ship takes (`ah-uxmh`), read off the skill entry that names it.
///
/// `rules/economy_ships`: "The cost is both the man-months of labor and the number of units of
/// material required to complete the ship", so a single input's amount is also its cost. Every
/// input is required - `data/shipbuilding` 5's Airship takes "60 floater hides [FLOA] and 60 wood
/// [WOOD]" - which is unlike a building's alternatives.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/ShipBuild.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShipBuild {
    /// What it is built from, in the page's order.
    pub inputs: Vec<ProductionInput>,
    /// The skill tag the sentence's entry opens with - `SHIP`.
    pub skill: String,
    /// The level of that entry: the least that may build it.
    pub level: i64,
}

/// Thresholds for the risk heuristic. Ours, not the game's, which is why they carry `scraped`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/RiskThresholds.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RiskThresholds {
    pub scraped: bool,
    pub note: String,
    pub medium_ratio: f64,
    pub high_ratio: f64,
}

/// New Origins' published figures - "This fee is generally 10 silver for a normal character, and
/// 50 silver for a leader" - used when a ruleset carries no fee block of its own.
pub(crate) const DEFAULT_UPKEEP_PER_CHARACTER: i64 = 10;
/// See [`DEFAULT_UPKEEP_PER_CHARACTER`].
pub(crate) const DEFAULT_UPKEEP_PER_LEADER: i64 = 50;

/// What one month of maintenance costs per head in this world, from
/// `rules/economy_maintenance`'s fee sentence.
///
/// New Origins and New Age: Arcanum charge 50 for a leader; New Age: Trident charges 90. The
/// ordinary character is 10 in all three, and is carried anyway rather than assumed: the three
/// worlds agreeing on a number today is not the same as the number being a constant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/Maintenance.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Maintenance {
    pub per_character: i64,
    pub per_leader: i64,
    /// The page's own words, so the two numbers can be checked rather than taken on trust.
    pub evidence: String,
}

/// `rules/playing_factions` and `rules/tablefactionpoints`: how many points a faction has, and the
/// limits each number of points gives (`ah-7g4f`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/FactionPoints.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FactionPoints {
    /// "The faction has 5 Faction Points".
    pub available: i64,
    /// One row per points value the table states, in page order. Trident states only 1 and 2.
    pub table: Vec<FactionPointsRow>,
    /// The page's own sentence, as `Maintenance::evidence`.
    pub evidence: String,
}

/// One row of `rules/tablefactionpoints`. Martial points give `regions` and `quartermasters`;
/// Magic points give `mages` and `apprentices`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(
        export,
        export_to = "../../../ruleset/src/generated/FactionPointsRow.ts"
    )
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FactionPointsRow {
    pub points: i64,
    pub regions: i64,
    pub quartermasters: i64,
    pub mages: i64,
    pub apprentices: i64,
}

/// Where the ruleset came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/RulesetSource.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RulesetSource {
    pub rules_url: String,
    pub data_url: String,
    pub fetched_at: String,
    pub note: String,
}

/// Something the game does that the ruleset cannot describe.
///
/// Carried rather than dropped so the planner can say so. A gap that is known and stated is a
/// caveat; the same gap unstated is a wrong answer presented as a right one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/Gap.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Gap {
    pub modelled: bool,
    pub note: String,
    /// What goes wrong while it is unmodelled, in the direction it goes wrong.
    pub consequence: String,
    /// The page's own words, so the claim can be checked rather than taken on trust.
    pub evidence: String,
}

/// Every gap the ruleset knows about itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/Gaps.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Gaps {
    /// Winter raises movement costs by an amount the rules page never states.
    pub weather: Gap,
}

/// Every spelling an order's item argument stands for, in the order they must be tried.
///
/// The rules let a player write an item three ways - by tag (`SWOR`), by name (`sword`), or by the
/// plural the examples themselves use (`GIVE 4573 10 swords`) - and a name containing spaces comes
/// quoted or underscored, which the caller normalises before asking.
///
/// The plural rule is crude on purpose: the text as written first, then with a trailing `es` or
/// `s` removed. The suffix is matched without regard to case, so `ORCS` strips to `ORC` exactly as
/// `orcs` strips to `orc`. **The order matters and is the caller's to honour**: every spelling must be tried
/// across the whole catalogue before the next one is, or an entry whose own name ends in `s` -
/// `pearls`, `spices`, `figurines` - could be beaten by some other entry matching its stripped
/// form. Nothing in the committed ruleset collides that way today, which is precisely why the
/// rule is stated here rather than left to each caller's loop to imply.
///
/// Returned as a fixed array of options rather than a `Vec`: there are at most three, and two of
/// them borrow from the caller's own normalised string.
#[must_use]
pub fn item_spellings(written: &str) -> [Option<&str>; 3] {
    if written.is_empty() {
        return [None, None, None];
    }
    /// The text without `suffix`, matched without regard to case - [`Ruleset::find_item`] is
    /// case-insensitive everywhere else, and a player writing `ALL ORCS` in the case the report
    /// prints tags in must reach the same item as one writing `all orcs` (`ah-qct4`).
    fn without<'a>(written: &'a str, suffix: &str) -> Option<&'a str> {
        let cut = written.len().checked_sub(suffix.len())?;
        written
            .is_char_boundary(cut)
            .then(|| &written[..cut])
            .filter(|_| written[cut..].eq_ignore_ascii_case(suffix))
    }

    [Some(written), without(written, "es"), without(written, "s")]
}

/// One thing a cast consumes: an item tag (`SILV` for silver) and how many.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/CastInput.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CastInput {
    pub tag: String,
    pub amount: i64,
}

/// One thing a CAST creates, as the skill's own level paragraph states it.
///
/// The data page states a creation in four shapes and this records all four as one number, because
/// one arithmetic covers them: `percent_per_level` times the caster's level is a total in percent,
/// of which every whole hundred is an item the cast makes for certain and the remainder is the
/// chance of one more. `may create 5 times their level in mithril swords [MSWO]` is `500`, so a
/// level 3 mage makes 1500 percent - fifteen swords and nothing left over. `has a 20 percent times
/// their level chance to create a ring of invisibility [RING]` is `20`, so a level 3 mage makes 60
/// percent - no ring for certain and a 60 percent chance of one. Create runesword is `90`, so a
/// level 5 mage makes 450 - four runeswords and a 50 percent chance of a fifth.
///
/// Nothing here is charged or shown; `ah-ofpb.4` charges against it and `ah-ofpb.5` renders it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/CastOutput.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CastOutput {
    /// The item tag one cast creates.
    pub tag: String,
    /// The lowest skill level whose paragraph states this creation, and so the lowest level at
    /// which a cast makes it at all. `1` for every creation on the page but transmutation's later
    /// outputs - `IRWD` at 2, `FLOA` at 3, `YEW` at 4, `WING` and `ADMT` at 5 - and bird lore's
    /// eagles, at 3.
    pub level: u32,
    /// How much of `tag` one cast creates, in percent per level of the caster's skill. See this
    /// type's own documentation for what a total past 100 means.
    pub percent_per_level: i64,
    /// Added to the caster's skill level before `percent_per_level` is applied. `-2` for bird
    /// lore, whose prose states its eagles as "100 percent times his skill level minus 2" while
    /// its normalised sentence says "their level"; the navigator chose the prose (2026-08-26).
    /// `0` for every other creation the page states.
    pub level_offset: i64,
    /// Set when the skill's own paragraph words the number as an average rather than a count.
    /// Four skills on the page say it and no others: `data/WOLF` "averaging", `data/BIRD` "an
    /// average of", `data/SUSK` and `data/RAIS` "at an average rate of". What it means for the
    /// count is [`super::super::orders::silver::plan_cast`]'s business.
    #[serde(default)]
    pub averaged: bool,
    /// Set when the skill's paragraph calls the creation a summoning rather than a making. Nine
    /// skills on the page say it. It decides one word in the interface and nothing else.
    #[serde(default)]
    pub summoned: bool,
    /// How many of `tag` a mage may control at once, as the skill's own paragraph states it.
    /// `None` for a skill that states no cap, which is five of the nine summons and every
    /// non-summon creation.
    #[serde(default)]
    pub control: Option<ControlCap>,
}

/// A cap on how many of a summoned creature one mage may control, as
/// `multiplier * max(0, level + offset).pow(exponent)`.
///
/// Three numbers rather than one, because the four skills that state a cap state it in four
/// different shapes and there is no fifth on the page:
/// `data/WOLF` "control a total number of his skill level squared times 4 wolves" is
/// `{4, 0, 2}`; `data/BIRD` "may control a number equal to his skill level minus 2, squared,
/// times two" is `{2, -2, 2}`; `data/DRAG` "the total number of dragons that a mage may control
/// at one time is equal to his skill level" is `{1, 0, 1}`; and `data/SUBA` "may only summon a
/// balrog if one is not already under his control" is `{1, 0, 0}`, a flat one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/ControlCap.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ControlCap {
    pub multiplier: i64,
    pub offset: i64,
    pub exponent: u32,
}

/// What CASTing a skill consumes, as the data page states it and as ah-dbb.2 charges it: `costs`
/// once per cast, and for transmutation the output tag -> the source tag it is made from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/CastCost.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CastCost {
    pub costs: Vec<CastInput>,
    pub transmute: BTreeMap<String, String>,
    /// What the cast creates. Empty for a spell that creates nothing an item catalogue can carry -
    /// construct gate makes a Gate, which is a region feature - and for a ruleset generated before
    /// creations were scraped.
    #[serde(default)]
    pub creates: Vec<CastOutput>,
}

/// One thing a production recipe consumes: an item tag (`SILV` for silver) and how many.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(
        export,
        export_to = "../../../ruleset/src/generated/ProductionInput.ts"
    )
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductionInput {
    pub tag: String,
    pub amount: i64,
}

/// One thing a skill can make, the level at which it can first be made, and what it takes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/Production.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Production {
    pub tag: String,
    pub level: u32,
    /// What one output consumes. Empty for a recipe that takes nothing but labour - every raw
    /// resource - and for a ruleset generated before inputs were scraped.
    #[serde(default)]
    pub inputs: Vec<ProductionInput>,
    /// Whether `inputs` are alternatives rather than requirements - cooking's "any of" alone today.
    #[serde(default)]
    pub inputs_are_alternatives: bool,
    /// Man-months per `outputs`. Absent for a ruleset generated before the rate was scraped;
    /// `None`, never 1, so a consumer can tell "not scraped" from "one a month" - and so no
    /// default of 0 waits as a division by zero in `ah-19l2.2`.
    #[serde(default)]
    pub man_months: Option<u32>,
    /// How many the recipe makes per `man_months`. `None` both for a ruleset generated before this
    /// was scraped and for a formula the scraper could not read.
    #[serde(default)]
    pub outputs: Option<u32>,
    /// Whether each man's output scales with his skill level instead of the usual man-months -
    /// cooking's "a number of meals [MEAL] equal to their skill level" (`newage arcanum
    /// data/COOK`) or "equal to skill level divided by 2, rounded up" (`data/COOK`). `None` for
    /// every other recipe and for a ruleset generated before this was scraped (`ah-opzd`).
    #[serde(default)]
    pub skill_output: Option<SkillOutput>,
    /// Whether a unit at this level can also tell whether a region holds this item at all, as
    /// `data/skills` states it: `A unit with this skill is able to determine if a region contains
    /// floater hides.` Nine recipes carry it in every committed world; every other recipe is
    /// `false`, and so is every recipe in a ruleset generated before this was scraped - which
    /// reads as "this catalogue cannot say", the same direction `damages_enemies` takes.
    #[serde(default)]
    pub reveals_region: bool,
}

/// How a recipe whose output the data page states as a formula of the producer's level scales.
///
/// The engine (`monthorders.cpp`, `RunUnitProduce`, items flagged `SKILLOUT` / `SKILLOUT_HALF`)
/// runs one batch per man, whatever his level or tools, and multiplies each batch's `outputs` by
/// the factor this names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/SkillOutput.ts")
)]
#[serde(rename_all = "kebab-case")]
pub enum SkillOutput {
    /// "equal to their skill level" - `newage arcanum data/COOK`.
    Level,
    /// "equal to skill level divided by 2, rounded up" - `data/COOK`.
    HalfLevelRoundedUp,
}

impl SkillOutput {
    /// What one batch's output is multiplied by, for a producer at `level`.
    #[must_use]
    pub fn factor(self, level: i64) -> i64 {
        match self {
            Self::Level => level,
            Self::HalfLevelRoundedUp => (level + 1) / 2,
        }
    }
}

/// A skill a unit must already have, at a level, before it may begin to study another.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(
        export,
        export_to = "../../../ruleset/src/generated/SkillRequirement.ts"
    )
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SkillRequirement {
    pub tag: String,
    pub level: u32,
}

/// How a magic skill is used, as `rules/magic_usingmagic` names the three ways a spell can be: it
/// takes effect automatically, it is set for combat with `COMBAT`, or it is cast with `CAST` - and
/// Clear Skies (`data/CLEA`) is both of the last two.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/SkillUse.ts")
)]
#[serde(rename_all = "kebab-case")]
pub enum SkillUse {
    Cast,
    Combat,
    Both,
    Automatic,
}

/// A skill, and what a month of studying it costs.
///
/// Separate from the item catalogue rather than merged into it, because ten tags mean one thing as
/// a skill and another as an item: FISH is fishing and also fish, HERB is herb lore and also herbs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/SkillEntry.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SkillEntry {
    pub tag: String,
    pub name: String,
    /// Silver per man per month. Absent for a skill the data page prices nowhere, which is its way
    /// of saying the skill cannot be studied by ordinary means.
    pub cost: Option<i64>,
    /// How far the page says the skill goes.
    pub max_level: u32,
    /// What CASTing this skill consumes. Absent for a ruleset generated before casting costs were
    /// scraped, and for the (large majority of) skills the page states no cost for.
    #[serde(default)]
    pub cast: Option<CastCost>,
    /// What a unit with this skill may PRODUCE, and the level at which each becomes available.
    /// Empty for a skill that makes nothing, and for a ruleset generated before production was
    /// scraped.
    #[serde(default)]
    pub produces: Vec<Production>,
    /// Whether this is one of the magic skills, which the data page marks nowhere and the scraper
    /// therefore reads from the skill's own description. `false` for a skill scraped before this
    /// was added, and for `annihilation`, whose description names no magic and which cannot be
    /// studied by ordinary means anyway.
    #[serde(default)]
    pub magic: bool,
    /// Whether casting this skill damages enemies, which is one of the four ways the rules let a
    /// unit TAX - and so one of the ways its men count toward `PILLAGE`'s threshold. The data page
    /// marks it nowhere and the scraper reads it from the skill's own description, exactly as
    /// `magic` is read. `false` for a ruleset scraped before this was added, which under-counts
    /// rather than over-counts - a missing warning rather than a false one.
    #[serde(default)]
    pub damages_enemies: bool,
    /// What a unit must already have before it may begin this skill, as the data page's `This
    /// skill requires force [FORC] 1 to begin to study.` states it. Empty for a skill with no
    /// prerequisites, and for a ruleset cached before they were scraped.
    #[serde(default)]
    pub requires: Vec<SkillRequirement>,
    /// How this skill is used if it is a spell - cast, set for combat, both, or automatic - and
    /// `None` for a skill that is not magic. Spelled `use` in the ruleset (a keyword here). `None`
    /// too for a ruleset scraped before this was added, which says nothing rather than guessing.
    #[serde(default, rename = "use")]
    pub usage: Option<SkillUse>,
    /// What the page says at each level, in level order, with the levels it fills with `No skill
    /// report.` left out. Empty for a ruleset cached before ah-3cj4.2.
    #[serde(default)]
    // The scraper omits this rather than writing `[]` for a skill that says nothing anywhere, so
    // TypeScript must see it as optional; `serde(default)` already accepts the absence in Rust.
    #[cfg_attr(test, ts(as = "Option<Vec<SkillLevel>>", optional))]
    pub levels: Vec<SkillLevel>,
}

impl SkillEntry {
    /// The highest level worth studying to, when the catalogue says study past it gains nothing.
    ///
    /// `data/MANI` level 3 reads "Continued study of this skill gives no further advantages.", so
    /// manipulation answers `Some(2)` in New Origins; the New Age worlds print the same sentence at
    /// level 5 and answer `Some(4)`. `None` for every skill whose page says no such thing.
    #[must_use]
    pub fn useful_up_to(&self) -> Option<u32> {
        self.levels
            .iter()
            .find(|entry| entry.description.contains("gives no further advantages"))
            .map(|entry| entry.level.saturating_sub(1))
    }

    /// Whether the game permits ordinary `STUDY` of this skill.
    ///
    /// `data/skills` leaves `cost` absent for skills granted by an item (for example Trident's
    /// `CPIR`), so the catalogue's existing price is the authoritative eligibility predicate.
    #[must_use]
    pub fn is_studyable(&self) -> bool {
        self.cost.is_some()
    }
}

/// What a skill's page says at one level, once the placeholders are dropped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/SkillLevel.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SkillLevel {
    pub level: u32,
    pub description: String,
}

/// What a `BUILD [object type]` names, as this world's catalogue knows it (`rules/build`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BuildObject {
    /// A structure the data page lists as a building, in the page's spelling.
    Building {
        name: String,
        player_buildable: bool,
    },
    /// An item of kind `Ship`, by its catalogue name (`Galleon`).
    Ship { name: String },
}

impl BuildingEntry {
    /// False exactly when the entry's description contains "This structure cannot be built by
    /// players" - the page's own sentence (data/Ruin, data/Shaft), in every committed world.
    #[must_use]
    pub fn is_player_buildable(&self) -> bool {
        !self
            .description
            .contains("This structure cannot be built by players")
    }
}

/// A building the game's data page describes, and how many mages may study in it.
///
/// Unlike its neighbours this does not `deny_unknown_fields`: a ruleset cached before ah-9js
/// carries a single `material` string, and refusing that would turn an old cache into a failed
/// load rather than a ruleset that knows a little less.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/BuildingEntry.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct BuildingEntry {
    /// The name as the data page spells it - `Hermits hut`, `Magician's Tower`. Empty for a ruleset
    /// cached before this field was scraped; read it through `Ruleset::building_name`.
    #[serde(default)]
    pub name: String,
    /// The description the data page gives it, verbatim and whitespace-collapsed. Empty for a
    /// ruleset cached before ah-3cj4.1, which carried no prose at all.
    #[serde(default)]
    pub description: String,
    /// What a trade structure increases the supply of, in the page's own word - `iron`, `yew`.
    /// `None` for anything that is not one.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub produces: Option<String>,
    /// Men the structure protects. `None` for a Mine, a road or a lair, which state no defence
    /// because they give none - an absence, not a zero, which would claim the page had said so.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub size: Option<i64>,
    /// What building it costs. `None` for anything no skill can build.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub cost: Option<i64>,
    /// Movement points a fleet spends passing through this structure, where an ordinary sailing
    /// step costs [`SailingRule::flat_cost`]. `None` for everything that is not a canal, which is
    /// every structure in New Origins.
    ///
    /// `newage/trident data/Canal`: "Passage through a stone canal costs 2 movement points";
    /// `newage/trident data/Mystic Canal`: "Passage through a mystic canal costs 1 movement
    /// point." `u32` rather than the `i64` its neighbours use because it is a movement cost and is
    /// compared against `u32` costs everywhere; a negative one is not a number the page can state.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub canal_cost: Option<u32>,
    /// What it is built from, in the page's own order - a list because a structure can offer
    /// alternatives (`an Inn from 10 wood or stone`). `None` for anything no skill can build, and
    /// for a ruleset cached before ah-9js, which wrote a single `material` string this no longer
    /// reads.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub materials: Option<Vec<String>>,
    /// The tag of the skill that builds it - `BUIL`, `MINI`. `None` for a structure no skill's
    /// entry names, and for a ruleset cached before ah-bwly.1: the catalogue not saying, never
    /// "no skill needed".
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub build_skill: Option<String>,
    /// The lowest level of `build_skill` that can build it. `None` exactly when `build_skill` is.
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub build_level: Option<i64>,
    /// The data page says this structure can only be built in a settlement.
    #[serde(default)]
    pub requires_settlement: bool,
    /// The data page says only one of this structure may exist in a region.
    #[serde(default)]
    pub unique_per_region: bool,
    /// How many mages the building provides study facilities for. **Zero for a Tower**, which is
    /// the ruleset's own answer and not an oversight: a mage studying in one gets half a month.
    pub mages: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/Ruleset.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Ruleset {
    pub source: RulesetSource,
    pub order_language: OrderLanguage,
    pub movement: MovementRules,
    pub risk: RiskThresholds,
    pub gaps: Gaps,
    /// The item catalogue. Edit it only before the first [`Ruleset::item_spelled`] lookup, or on a
    /// clone: that lookup indexes it once, and a release build answers later lookups from that
    /// index without looking at the catalogue again.
    pub items: BTreeMap<String, ItemEntry>,
    /// Empty for a ruleset generated before study costs were scraped. A missing catalogue means
    /// nothing can be priced, not that everything is free.
    #[serde(default)]
    pub skills: BTreeMap<String, SkillEntry>,
    /// Empty for a ruleset generated before buildings were scraped. Empty means nothing can be
    /// said about a structure, not that no structure seats a mage.
    #[serde(default)]
    pub buildings: BTreeMap<String, BuildingEntry>,
    /// Which item tags belong to each class `GIVE [unit] ALL [item class]` accepts, for the
    /// classes this catalogue can read off the data page.
    ///
    /// **A class the page never states is absent, and the absence is the answer**: `ADVANCED`,
    /// `MAGIC` and `SPECIAL` are never printed by the engine in any form, so a caller must tell
    /// "this catalogue cannot say" from "this class is empty here", and a missing key is how.
    /// `ITEM`/`ITEMS` is absent too, for the opposite reason - `rules/give` defines it as
    /// everything the holder has, so it needs no catalogue.
    ///
    /// Keys are `ItemClass::key`. An unrecognised key is ignored rather than refused, in the same
    /// spirit as `ItemKind::Unknown`: a later scraper that learns a sixteenth class should not
    /// make this build refuse the file. Empty for a ruleset generated before `ah-3sp7.1`, which
    /// reads as "no class can be resolved" and is exactly today's behaviour.
    #[serde(default)]
    pub item_classes: BTreeMap<String, Vec<String>>,
    /// The item tags the data page says may not change hands: `This item cannot be given to
    /// other units.` 51 monsters and the imprisoned entity carry it, so `GIVE ... ALL MONSTERS`
    /// selects sixty items and can move nine.
    ///
    /// Sorted. Empty for a ruleset generated before `ah-3sp7.1`, which reads as "nothing is known
    /// to be ungiveable" - the permissive direction, and the one that matches a page which states
    /// the restriction and is silent otherwise.
    #[serde(default)]
    pub ungiveable_items: Vec<String>,
    /// What each terrain may hold, keyed by the terrain word a region report prints (`swamp`,
    /// `mountain`, `underforest`) and holding item tags in the page's own order, from
    /// `rules/region_resources`.
    ///
    /// Empty for a ruleset generated before this was scraped, which reads as "this catalogue
    /// cannot say what a terrain holds" - never as "this terrain holds nothing". A terrain the
    /// table does not list (the Nexus) is absent for the same reason.
    #[serde(default)]
    pub terrain_resources: BTreeMap<String, Vec<String>>,
    /// How often each terrain holds each resource, in percent: the terrain word, then the item
    /// tag, from the same `rules/region_resources` table (`mountain  ... mithril (35%)`).
    ///
    /// Carried for the game data dialog (ah-yu3j.1); nothing in the core reads it. Empty for a
    /// ruleset generated before it was scraped, which reads as "this catalogue cannot say how
    /// often" - never as "never".
    #[serde(default)]
    pub terrain_resource_chances: BTreeMap<String, BTreeMap<String, u32>>,
    /// What a head of this world owes in monthly maintenance.
    ///
    /// Absent for a ruleset generated before the fee sentence was scraped, which reads as "this
    /// catalogue cannot say what a head costs" - never as "a head costs nothing". The core falls
    /// back to New Origins' published figures in that case; see `silver.rs`.
    #[serde(default)]
    pub maintenance: Option<Maintenance>,
    /// The faction points table. Absent for a ruleset generated before it was scraped, which reads
    /// as "this catalogue cannot say what a FACTION order would give" - the app then shows the
    /// report's figures and judges no FACTION order.
    #[serde(default)]
    pub faction_points: Option<FactionPoints>,
    /// What the rules page says about each order, keyed by its keyword in capitals (`GIVE`), from
    /// the order sections of `rules/orders`.
    ///
    /// Carried for the game data dialog (ah-mlls.6); nothing in the core reads it. Empty for a
    /// ruleset generated before it was scraped, which reads as "the rules say nothing about this
    /// order here" - never as "this world has no orders", which is the grammar's to say.
    #[serde(default)]
    pub orders: BTreeMap<String, OrderEntry>,
    /// [`Ruleset::item_spelled`]'s index, built on first use. Not part of the file.
    #[serde(skip)]
    #[cfg_attr(test, ts(skip))]
    item_index: ItemIndex,
}

/// Every spelling of an item, folded to lower case, and the key of the first catalogue entry it
/// names - what [`Ruleset::item_spelled`] would find walking `items` in order.
///
/// The walk ran on every item an order names, several times per check, and was an eighth of the
/// time a validation took (`ah-q767`). Built once, on the first lookup; a clone starts without
/// one, and two rulesets compare equal whatever their indexes hold, since it is only a cache.
#[derive(Debug, Default)]
struct ItemIndex(std::sync::OnceLock<std::collections::HashMap<String, String>>);

impl Clone for ItemIndex {
    fn clone(&self) -> Self {
        Self::default()
    }
}

impl PartialEq for ItemIndex {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

/// One order's section of the rules page, verbatim: every form, the prose, and the examples.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/OrderEntry.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrderEntry {
    /// Each form of the order, one per heading, in page order (`rules/give` has five).
    pub forms: Vec<String>,
    /// The prose, one string per paragraph.
    pub description: Vec<String>,
    /// The worked examples, in page order.
    pub examples: Vec<OrderExample>,
}

/// One worked example of an order: what it does, in the page's words, and the order lines.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, export_to = "../../../ruleset/src/generated/OrderExample.ts")
)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OrderExample {
    pub text: String,
    /// The order lines beneath the sentence, newlines kept; null when the sentence stands alone
    /// ("See the TURN order for an example of a caravan using TAKE FROM.", `rules/take`).
    pub order: Option<String>,
}

/// One of the classes `GIVE [unit] ALL [item class]` accepts, as `rules/give` enumerates them.
///
/// The engine holds these as bit flags, so an item is routinely in several at once - a pick is
/// NORMAL, WEAPON and TOOL - which is why membership is a set per class rather than a second
/// single-valued field beside `ItemKind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItemClass {
    Normal,
    Advanced,
    Trade,
    Man,
    Monster,
    Magic,
    Weapon,
    Armor,
    Mount,
    Battle,
    Special,
    Tool,
    Food,
    Ship,
    Item,
}

impl ItemClass {
    /// The class an order's word names, singular or plural, in any case.
    ///
    /// `rules/give` gives a plural to some and not to others, and the engine rejects "armors"
    /// (`items.cpp`, `parse_item_category`). This mirrors that table exactly rather than
    /// stripping a trailing `s`. Case-insensitive; anything else is `None`.
    #[must_use]
    pub fn parse(word: &str) -> Option<Self> {
        let upper = word.to_ascii_uppercase();
        Some(match upper.as_str() {
            "NORMAL" => Self::Normal,
            "ADVANCED" => Self::Advanced,
            "TRADE" => Self::Trade,
            "MAN" | "MEN" => Self::Man,
            "MONSTER" | "MONSTERS" => Self::Monster,
            "MAGIC" => Self::Magic,
            "WEAPON" | "WEAPONS" => Self::Weapon,
            "ARMOR" => Self::Armor,
            "MOUNT" | "MOUNTS" => Self::Mount,
            "BATTLE" => Self::Battle,
            "SPECIAL" => Self::Special,
            "TOOL" | "TOOLS" => Self::Tool,
            "FOOD" => Self::Food,
            "SHIP" | "SHIPS" => Self::Ship,
            "ITEM" | "ITEMS" => Self::Item,
            _ => return None,
        })
    }

    /// The key this class is written under in `config/public/ruleset.json`: the singular,
    /// upper-case form.
    #[must_use]
    pub fn key(self) -> &'static str {
        match self {
            Self::Normal => "NORMAL",
            Self::Advanced => "ADVANCED",
            Self::Trade => "TRADE",
            Self::Man => "MAN",
            Self::Monster => "MONSTER",
            Self::Magic => "MAGIC",
            Self::Weapon => "WEAPON",
            Self::Armor => "ARMOR",
            Self::Mount => "MOUNT",
            Self::Battle => "BATTLE",
            Self::Special => "SPECIAL",
            Self::Tool => "TOOL",
            Self::Food => "FOOD",
            Self::Ship => "SHIP",
            Self::Item => "ITEM",
        }
    }
}

/// Why a ruleset could not be used.
#[derive(Debug)]
pub enum RulesetError {
    /// The text was not the shape a ruleset has. Carries serde's own message, which names the field.
    Malformed(String),
    /// The text parsed but says something a route cannot be costed against.
    Unusable(String),
}

impl std::fmt::Display for RulesetError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Malformed(detail) => write!(formatter, "malformed ruleset: {detail}"),
            Self::Unusable(detail) => write!(formatter, "unusable ruleset: {detail}"),
        }
    }
}

impl std::error::Error for RulesetError {}

/// Items the game refuses to `TRANSPORT` or `DISTRIBUTE` although no published page says so.
///
/// `rules/economy_transport` names men, summoned creatures, ships, mounts, war machines and items
/// made with artifact lore, and none of `data/LIVE`, `data/XXXX` or `data/IENT` is any of those
/// (`ah-c2jte`). The engine still flags all three `ItemType::NOTRANSPORT` (`../Atlantis
/// gamedata.cpp`, `IENT` on its `master`), and `ParseTransportableItem` (`../Atlantis items.cpp`)
/// matches no such item, so the order is refused as it is read. Every other flagged item in the
/// catalogues of New Origins, Arcanum and Trident is already refused by the rules page's kinds.
///
/// `LIVE` and `XXXX` are in all three catalogues, `IENT` in New Origins alone. New Age publishes no
/// engine: the navigator saw Trident refuse `LIVE`, and Arcanum's `LIVE` and both New Age worlds'
/// `XXXX` are inferred from the New Origins engine, on the navigator's say-so (`ah-c2jte`).
const ENGINE_REFUSES_TO_TRANSPORT: [&str; 3] = ["LIVE", "XXXX", "IENT"];

impl Ruleset {
    /// Parses and validates a ruleset.
    ///
    /// Validation goes beyond what serde checks. A ruleset can be perfectly well-formed and still
    /// be one no route could be costed against - a zero walking allowance parses, then makes every
    /// journey take forever - so those are refused here rather than surfacing later as a route
    /// nobody can explain.
    ///
    /// # Errors
    ///
    /// Returns [`RulesetError::Malformed`] when the text is not a ruleset, and
    /// [`RulesetError::Unusable`] when it is one but says something unusable.
    pub fn from_json(json: &str) -> Result<Self, RulesetError> {
        let ruleset: Self = serde_json::from_str(json)
            .map_err(|error| RulesetError::Malformed(error.to_string()))?;
        ruleset.validate()?;
        Ok(ruleset)
    }

    fn validate(&self) -> Result<(), RulesetError> {
        let points = &self.movement.movement_points;
        for (name, value) in [
            ("walk", points.walk),
            ("ride", points.ride),
            ("fly", points.fly),
        ] {
            if value == 0 {
                return Err(RulesetError::Unusable(format!(
                    "{name} movement allowance is zero, so no unit could ever move that way"
                )));
            }
        }

        let terrain = &self.movement.terrain_costs;
        if terrain.normal == 0 {
            return Err(RulesetError::Unusable(
                "ordinary terrain costs zero, which would make a route free".to_string(),
            ));
        }

        for (name, cost) in &terrain.premiums {
            if *cost == 0 {
                return Err(RulesetError::Unusable(format!(
                    "{name} costs zero, which would make a route free"
                )));
            }
            if *cost < terrain.normal {
                return Err(RulesetError::Unusable(format!(
                    "{name} is named as harder going but costs {cost} where ordinary terrain \
                     costs {}, which reads the rule backwards",
                    terrain.normal
                )));
            }
        }

        if let Some(maintenance) = &self.maintenance {
            for (name, value) in [
                ("a leader's monthly maintenance", maintenance.per_leader),
                (
                    "an ordinary character's monthly maintenance",
                    maintenance.per_character,
                ),
            ] {
                if value <= 0 {
                    let consequence = if value == 0 {
                        "which would make upkeep free"
                    } else {
                        "which would pay a unit to exist"
                    };
                    return Err(RulesetError::Unusable(format!(
                        "{name} is {value}, {consequence}"
                    )));
                }
            }
        }

        let road = &self.movement.road;
        if road.divisor == 0 {
            return Err(RulesetError::Unusable(
                "the road divisor is zero, which cannot divide a cost".to_string(),
            ));
        }

        // The last remaining way to a free step. Everything else about cost is guarded above, and a
        // graph with zero-cost edges marches a unit across a continent inside one month.
        if road.minimum_cost == 0 {
            return Err(RulesetError::Unusable(
                "the road floor is zero, so a road step would cost nothing".to_string(),
            ));
        }

        if road.minimum_cost > terrain.normal {
            return Err(RulesetError::Unusable(format!(
                "the road floor of {} is above the ordinary terrain cost of {}, so a road would \
                 make a step more expensive",
                road.minimum_cost, terrain.normal
            )));
        }

        for water in std::iter::once(&self.movement.ocean.terrain)
            .chain(self.movement.ocean.also_water.iter())
        {
            let water = water.trim();
            if water.is_empty() {
                return Err(RulesetError::Unusable(
                    "the water rule names no terrain, so no hex could be recognised as water"
                        .to_string(),
                ));
            }

            // The scraper captures each water terrain with a bare word match, so a reworded page
            // can put any word here. A terrain that also charges a walking premium is the
            // tell-tale of a mis-capture: nothing walks into water, so no ruleset prices it as
            // difficult going.
            if terrain
                .premiums
                .keys()
                .any(|listed| listed.eq_ignore_ascii_case(water))
            {
                return Err(RulesetError::Unusable(format!(
                    "{water} is named as water and also as difficult going, so the water rule was \
                     probably misread"
                )));
            }
        }

        if let Some(swimming) = &self.movement.swimming {
            for water in &swimming.unrestricted {
                let water = water.trim();
                if water.is_empty() {
                    return Err(RulesetError::Unusable(
                        "the swimming rule names a blank terrain, so no hex could be recognised \
                         as water a swimmer may enter"
                            .to_string(),
                    ));
                }

                // The scraper captures these names with bare-word matches too. A swimmer
                // restricted to *coastal* ocean cannot also be unrestricted in the ocean, so that
                // combination is a mis-capture rather than a rule.
                if water.eq_ignore_ascii_case(self.movement.ocean.terrain.trim()) {
                    return Err(RulesetError::Unusable(format!(
                        "{water} is named as water a swimmer may enter whatever its depth and \
                         also as the terrain swimmers are restricted to the coast of, so the \
                         swimming rule was probably misread"
                    )));
                }
            }
        }

        if self.movement.sailing.flat_cost == 0 {
            return Err(RulesetError::Unusable(
                "the fleet entry cost is zero, which would make a sea route free".to_string(),
            ));
        }

        for (kind, building) in &self.buildings {
            if building.canal_cost == Some(0) {
                return Err(RulesetError::Unusable(format!(
                    "{kind} is priced at zero movement points to pass, which would make a canal \
                     free"
                )));
            }
        }

        if self.risk.medium_ratio < 0.0 || self.risk.high_ratio < 0.0 {
            return Err(RulesetError::Unusable(
                "a risk threshold is negative, which would make every hex dangerous".to_string(),
            ));
        }

        if self.risk.high_ratio <= self.risk.medium_ratio {
            return Err(RulesetError::Unusable(format!(
                "risk thresholds are the wrong way round: high {} is not above medium {}",
                self.risk.high_ratio, self.risk.medium_ratio
            )));
        }

        if !self.items.values().any(|item| item.kind == ItemKind::Man) {
            return Err(RulesetError::Unusable(
                "the catalogue names no races, so men cannot be told from equipment".to_string(),
            ));
        }

        Ok(())
    }

    /// What it costs to enter a region of this terrain, before any road.
    ///
    /// Terrain the ruleset does not list costs the normal amount. The rules page is explicit that
    /// its list is not closed - "there may be other types of terrain to be discovered as the game
    /// progresses" - so an unknown name is ordinary going rather than an error.
    ///
    /// The premium applies only to the modes the ruleset names, which for this game is riding and
    /// walking. A flier crosses a mountain as cheaply as a plain.
    #[must_use]
    pub fn terrain_cost(&self, terrain: &str, mode: MovementMode) -> u32 {
        let costs = &self.movement.terrain_costs;
        if !costs.premium_for.contains(&mode) {
            return costs.normal;
        }

        costs
            .premiums
            .iter()
            .find(|(listed, _)| listed.eq_ignore_ascii_case(terrain))
            .map_or(costs.normal, |(_, cost)| *cost)
    }

    /// Silver one ordinary character owes for the month.
    ///
    /// New Origins' published 10 when the ruleset carries no fee block of its own; see
    /// [`Maintenance`].
    #[must_use]
    pub fn upkeep_per_character(&self) -> i64 {
        self.maintenance
            .as_ref()
            .map_or(DEFAULT_UPKEEP_PER_CHARACTER, |fee| fee.per_character)
    }

    /// Silver one leader owes for the month.
    ///
    /// New Origins' published 50 when the ruleset carries no fee block of its own; see
    /// [`Maintenance`].
    #[must_use]
    pub fn upkeep_per_leader(&self) -> i64 {
        self.maintenance
            .as_ref()
            .map_or(DEFAULT_UPKEEP_PER_LEADER, |fee| fee.per_leader)
    }

    /// Whether crossing water needs a ship, for a unit that cannot fly.
    #[must_use]
    pub fn water_needs_a_ship(&self) -> bool {
        self.movement.ocean.requires_ship_unless_flying
    }

    /// The swimming rule this world plays by, or `None` where units cannot swim at all.
    #[must_use]
    pub fn swimming(&self) -> Option<&SwimmingRule> {
        self.movement.swimming.as_ref()
    }

    /// Whether a flier that ends a month over water drowns.
    #[must_use]
    pub fn flight_must_end_on_land(&self) -> bool {
        self.movement.ocean.flying_must_end_on_land
    }

    /// What a fleet pays to enter any region, whatever the terrain.
    #[must_use]
    pub fn sailing_flat_cost(&self) -> u32 {
        self.movement.sailing.flat_cost
    }

    /// Whether a fleet may only enter a land region through a coastal one.
    #[must_use]
    pub fn sailing_land_needs_coast(&self) -> bool {
        self.movement.sailing.land_needs_coast
    }

    /// Whether this world restricts which side of a land region a fleet may leave by.
    #[must_use]
    pub fn sailing_side_restricted(&self) -> bool {
        self.movement.sailing.side_restricted
    }

    /// Movement points per month for a mode.
    ///
    /// # Panics
    ///
    /// Panics for [`MovementMode::Sail`]: a fleet's speed comes from the fleet itself - the
    /// server's stated `MaxSpeed`, or the slowest hull's `moves` - never from this per-mode table,
    /// so answering here would be inventing a number. Callers resolve a fleet's speed via
    /// [`crate::movement::mode::fleet_speed`] before reaching this far.
    #[must_use]
    pub fn movement_points(&self, mode: MovementMode) -> u32 {
        let points = &self.movement.movement_points;
        match mode {
            MovementMode::Fly => points.fly,
            MovementMode::Ride => points.ride,
            MovementMode::Walk => points.walk,
            MovementMode::Sail => unreachable!(
                "a fleet's speed is not in the ruleset's per-mode table; resolve it via \
                 fleet_speed before calling movement_points"
            ),
        }
    }

    /// The cost of a step taken along a connected road.
    ///
    /// Rounds down, which the rules page does not settle: "half cost to a minimum of 1 movement
    /// point" says nothing about an odd number. It makes no difference to this ruleset, whose only
    /// costs are 1 and 2 and whose divisor is 2, so the choice is pinned by a test rather than
    /// argued for. A cost of 3 would make it matter - see the weather gap in
    /// `docs/ruleset-contract.md`.
    #[must_use]
    pub fn road_cost(&self, base_cost: u32) -> u32 {
        let road = &self.movement.road;
        // `validate` has already refused a zero divisor, so this cannot divide by zero.
        (base_cost / road.divisor).max(road.minimum_cost)
    }

    /// Whether this terrain is water in this world - the terrain the ocean rule names, or any
    /// further one the world adds.
    #[must_use]
    pub fn is_water(&self, terrain: &str) -> bool {
        let ocean = &self.movement.ocean;
        ocean.terrain.eq_ignore_ascii_case(terrain)
            || ocean
                .also_water
                .iter()
                .any(|extra| extra.eq_ignore_ascii_case(terrain))
    }

    /// Whether a unit may stand guard in this terrain.
    ///
    /// New Origins may not guard at sea: `../Atlantis/neworigins/rules.cpp` sets `OCEAN_GUARD` to
    /// 0, and `Game::DoGuard1Orders` (`../Atlantis/runorders.cpp`) then clears every guard in a
    /// region whose terrain is similar to ocean - "Can not guard in oceans." Lakes are among them
    /// (`../Atlantis/gamedata.cpp` gives `lake` the similar type `R_OCEAN`), and the committed New
    /// Origins ruleset names them in `alsoWater`, so [`Ruleset::is_water`] is the one answer to
    /// "at sea" here as it is for movement (`ah-hhj6i`). Neither New Age world's rules say whether
    /// it allows an ocean guard, so both keep answering yes (`ah-j04e`).
    #[must_use]
    pub fn allows_guard_in(&self, terrain: &str) -> bool {
        !(self.is_water(terrain) && self.order_language == OrderLanguage::NewOrigins)
    }

    /// Whether the ruleset describes movement completely.
    ///
    /// False while any gap is open, which today means weather. A route costed under an open gap is
    /// a lower bound, and whatever presents it should say so rather than offer a total as fact.
    #[must_use]
    pub fn is_fully_modelled(&self) -> bool {
        self.gaps.weather.modelled
    }

    /// Whether an item tag names people rather than equipment.
    ///
    /// A centaur counts, being both a race and a mount; the catalogue settles that when it is
    /// scraped, so nothing here has to take a view.
    #[must_use]
    pub fn is_man(&self, tag: &str) -> bool {
        self.items
            .get(tag)
            .is_some_and(|item| item.kind == ItemKind::Man)
    }

    /// The tags in one class, or `None` where this catalogue cannot say which items those are.
    ///
    /// `None` for `ADVANCED`, `MAGIC` and `SPECIAL`, which the data page never states; for
    /// `ITEM`/`ITEMS`, which is everything and is the caller's to answer without a catalogue; for
    /// a word that is not a class at all; and for a ruleset generated before this field existed.
    /// A caller that must not guess treats `None` as "cannot say" and never as "no such items".
    #[must_use]
    pub fn class_members(&self, class: &str) -> Option<&[String]> {
        let class = ItemClass::parse(class)?;
        self.item_classes.get(class.key()).map(Vec::as_slice)
    }

    /// Whether an item may be handed to another unit, as far as the catalogue knows.
    ///
    /// True for a tag the catalogue does not carry: the page says a thing *cannot* be given and
    /// is silent otherwise, so silence and ignorance look the same and the permissive reading is
    /// the one that matches the page.
    #[must_use]
    pub fn can_be_given(&self, tag: &str) -> bool {
        !self.ungiveable_items.iter().any(|item| item == tag)
    }

    /// Whether the game will carry this item by `TRANSPORT`, as far as the catalogue knows.
    ///
    /// `rules/economy_transport` refuses five kinds: men (leaders included), summoned creatures
    /// (illusionary ones included), ships, mounts, war machines, and items created using artifact
    /// lore. Four of those are classes the data page states, so `item_classes` answers them.
    ///
    /// The fifth it never states, and the navigator's rule settles it: **anything a `create ...`
    /// spell can make is an artefact.** Twenty-one skills are named that way; eighteen name an
    /// item that exists and every one of those eighteen requires artifact lore, and the three
    /// that name no item make an aura and two kinds of phantasm - and phantasms are already
    /// refused as summoned creatures. Four items are reached by no rule at all (`PORT`, `MWAG`,
    /// `GLID`, `HPOT`) and stay transportable: a hand-written list of them would not be
    /// supported by the game's own data and would rot silently if the game changed.
    ///
    /// True for a tag the catalogue cannot place, in the same spirit as [`Ruleset::can_be_given`]:
    /// the pages state a restriction and are silent otherwise, so silence and ignorance look the
    /// same and the permissive reading is the one that matches them.
    ///
    /// [`ENGINE_REFUSES_TO_TRANSPORT`] is the one exception to reading the pages: the items the
    /// game refuses without any page saying so.
    #[must_use]
    pub fn can_be_transported(&self, tag: &str) -> bool {
        if ENGINE_REFUSES_TO_TRANSPORT
            .iter()
            .any(|refused| refused.eq_ignore_ascii_case(tag))
        {
            return false;
        }
        if self.is_man(tag) {
            return false;
        }
        if self.items.get(tag).is_some_and(|item| {
            matches!(
                item.kind,
                ItemKind::Mount | ItemKind::Monster | ItemKind::Ship
            )
        }) {
            return false;
        }
        for class in ["MAN", "MONSTER", "MOUNT", "SHIP"] {
            if self
                .class_members(class)
                .is_some_and(|tags| tags.iter().any(|t| t.eq_ignore_ascii_case(tag)))
            {
                return false;
            }
        }
        if self.made_by_a_create_spell(tag) {
            return false;
        }
        true
    }

    /// Whether some skill's name reads `create ...` and the remainder resolves, through
    /// [`Ruleset::find_item`], to this tag - the navigator's rule for what counts as an artefact.
    fn made_by_a_create_spell(&self, tag: &str) -> bool {
        self.skills.values().any(|skill| {
            skill
                .name
                .to_ascii_lowercase()
                .strip_prefix("create ")
                .and_then(|remainder| self.find_item(remainder))
                .is_some_and(|entry| entry.tag.eq_ignore_ascii_case(tag))
        })
    }

    /// Whether a skill tag names one of the magic skills.
    ///
    /// The catalogue settles it when it was scraped with this known; a skill it does not carry, or
    /// a ruleset generated before the flag existed, answers `false`, and a caller that must not
    /// guess should treat that as "cannot say" rather than as "mundane".
    #[must_use]
    pub fn is_magic(&self, tag: &str) -> bool {
        self.skills.get(tag).is_some_and(|skill| skill.magic)
    }

    /// How many mages may study unhindered in a structure of this kind, when the catalogue knows
    /// the kind at all.
    ///
    /// `None` for a structure the data page does not name - a ship - and for a ruleset scraped
    /// before buildings were. Since ah-3cj4.1 the page's every building is carried, so a Mine, an
    /// Inn and a road now answer `Some(0)`: the page states a capacity wherever there is one, and
    /// silence is its way of saying none. A ship's seats are on its item entry
    /// ([`ItemEntry::mages`]), which the magic-study check reads when this answers `None`.
    #[must_use]
    pub fn mage_capacity(&self, kind: &str) -> Option<i64> {
        self.buildings
            .get(&kind.to_ascii_uppercase())
            .map(|building| building.mages)
    }

    /// The skill tag and level a structure of this kind must be built with, or `None` when the
    /// catalogue does not say.
    ///
    /// `None` covers three different silences, and every one of them means the same thing to a
    /// caller: a ruleset scraped before ah-bwly.1, a kind the page never names (a ship), and one
    /// of the 22 buildings of 58 the page names without a requirement. None of them is a claim
    /// that anybody may build it, so no caller may read `None` as "no skill needed".
    ///
    /// Keyed upper-cased, as [`Ruleset::mage_capacity`] already is: a report writes `Mine`, the
    /// catalogue holds `MINE`.
    #[must_use]
    pub fn build_requirement(&self, kind: &str) -> Option<(&str, i64)> {
        let building = self.buildings.get(&kind.to_ascii_uppercase())?;
        // Both halves or neither. ah-bwly.1 writes them together, so a half-filled entry can only
        // come from something having gone wrong - and reading that as no requirement stays quiet
        // rather than warning about every unit in the game.
        Some((building.build_skill.as_deref()?, building.build_level?))
    }

    /// The object a `BUILD` order names, or `None` when this catalogue has no such building or ship.
    ///
    /// Buildings are matched on their key, case-insensitively, with `_` read as a space, because the
    /// lexer leaves an underscored name underscored. Ships go through [`Ruleset::find_item`] (tag,
    /// name or plural) and must be [`ItemKind::Ship`]. Buildings are tried first.
    #[must_use]
    pub fn build_object(&self, text: &str) -> Option<BuildObject> {
        let key = text.replace('_', " ").to_uppercase();
        if let Some(entry) = self.buildings.get(&key) {
            return Some(BuildObject::Building {
                name: Self::building_name(&key, entry),
                player_buildable: entry.is_player_buildable(),
            });
        }
        self.find_item(text)
            .filter(|item| item.kind == ItemKind::Ship)
            .map(|item| BuildObject::Ship {
                name: item.name.clone(),
            })
    }

    /// Every name a player can BUILD in this world, in the game's spelling: each building whose
    /// `is_player_buildable()` is true, then each [`ItemKind::Ship`] item's `name`, in the maps'
    /// own order. Empty when `!knows_buildings()`.
    #[must_use]
    pub fn buildable_object_names(&self) -> Vec<String> {
        if !self.knows_buildings() {
            return Vec::new();
        }
        self.buildings
            .iter()
            .filter(|(_, entry)| entry.is_player_buildable())
            .map(|(key, entry)| Self::building_name(key, entry))
            .chain(
                self.items
                    .values()
                    .filter(|item| item.kind == ItemKind::Ship)
                    .map(|item| item.name.clone()),
            )
            .collect()
    }

    /// A building's display name: `entry.name` when non-empty; otherwise the key with each
    /// space-separated word capitalised and the rest lower-cased (`ICE CAVE` -> `Ice Cave`).
    #[must_use]
    pub fn building_name(key: &str, entry: &BuildingEntry) -> String {
        if !entry.name.is_empty() {
            return entry.name.clone();
        }
        key.split(' ')
            .map(|word| {
                let mut chars = word.chars();
                chars.next().map_or_else(String::new, |first| {
                    first
                        .to_uppercase()
                        .chain(chars.flat_map(char::to_lowercase))
                        .collect()
                })
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// Whether this world's `rules/build` states the `WOOD`/`STONE` forms and the default order.
    ///
    /// Both New Age worlds do - "By default the unit will use whatever is available, consuming
    /// stone before wood" (`rules/build`, New Age: Trident and Arcanum). New Origins' own
    /// `rules/build` has neither the forms nor any statement of which material the engine takes.
    /// This decides the grammar only: the spend order is `spend_order`'s, which reads every world
    /// the New Age way by the navigator's choice (`ah-9ctt`).
    #[must_use]
    pub fn is_new_age(&self) -> bool {
        matches!(
            self.order_language,
            OrderLanguage::NewAgeArcanum | OrderLanguage::NewAgeTrident
        )
    }

    /// What a structure costs in work and material, and which materials may be spent on it.
    ///
    /// `None` when the catalogue states neither - 22 of the data page's 58 structures (a Shaft, a
    /// Lair, a Gateway), every ship, and anything the player has misspelt. That is the catalogue
    /// declining to say, and this column marks such a build rather than guessing (`ah-ofpb.2`).
    ///
    /// The materials are the page's own **lower-case display names** - `["wood", "stone"]`, not
    /// tags - because that is what the scraper writes (`packages/ruleset/src/data.ts:817`).
    /// Resolve each through [`Ruleset::find_item`] before it touches an item list.
    #[must_use]
    pub fn build_recipe(&self, kind: &str) -> Option<(i64, &[String])> {
        let building = self.buildings.get(&kind.to_ascii_uppercase())?;
        let materials = building
            .materials
            .as_deref()
            .filter(|list| !list.is_empty())?;
        Some((building.cost?, materials))
    }

    /// How a ship of this tag is built, when the catalogue states it (`ah-uxmh`).
    #[must_use]
    pub fn ship_build(&self, tag: &str) -> Option<&ShipBuild> {
        self.find_item(tag)
            .filter(|item| item.kind == ItemKind::Ship)?
            .ship_build
            .as_ref()
    }

    /// What a fleet spends passing through a structure of this kind, or `None` for anything that
    /// is not a canal.
    ///
    /// Keyed upper-cased, as [`Ruleset::build_recipe`] and [`Ruleset::build_requirement`] already
    /// are: a report writes `Mystic Canal`, the catalogue holds `MYSTIC CANAL`.
    #[must_use]
    pub fn canal_cost(&self, kind: &str) -> Option<u32> {
        self.buildings.get(&kind.to_ascii_uppercase())?.canal_cost
    }

    /// Whether this ruleset carries the buildings table at all.
    ///
    /// [`Ruleset::mage_capacity`] answers `None` both for a kind the table does not name and for a
    /// ruleset cached before the table was scraped - a Mine really has no mage seats, but a
    /// ruleset that knows no buildings knows nothing about any of them, and a check that cannot
    /// tell those apart would warn about every mage in the game.
    #[must_use]
    pub fn knows_buildings(&self) -> bool {
        !self.buildings.is_empty()
    }

    /// Whether this ruleset carries the skills table at all. A ruleset that knows no skills
    /// cannot say that a `STUDY` names one it does not have (`ah-9199`).
    #[must_use]
    pub fn knows_skills(&self) -> bool {
        !self.skills.is_empty()
    }

    /// Every studyable skill's name, in the catalogue's own spelling and order, for the
    /// `unknown-skill` suggestion: a skill nobody may study is no answer to a misspelt STUDY.
    #[must_use]
    pub fn studyable_skill_names(&self) -> Vec<String> {
        self.skills
            .values()
            .filter(|skill| skill.is_studyable())
            .map(|skill| skill.name.clone())
            .collect()
    }

    /// The catalogue entry one **exact** spelling names - no plural rule and no underscores, both
    /// of which the caller has already applied.
    ///
    /// The per-spelling half of [`Ruleset::find_item`], separate so a resolver that must
    /// interleave the catalogue with a unit's own inventory can try one spelling against both
    /// before moving to the next (`orders::items::item_named`). Written once so the two cannot
    /// come to disagree about what "names this item" means.
    #[must_use]
    pub fn item_spelled(&self, spelling: &str) -> Option<&ItemEntry> {
        let index = self.item_index.0.get_or_init(|| {
            let mut index = std::collections::HashMap::new();
            for (key, item) in &self.items {
                for written in [&item.tag, &item.name] {
                    index
                        .entry(written.to_ascii_lowercase())
                        .or_insert_with(|| key.clone());
                }
            }
            index
        });
        let found = index
            .get(&spelling.to_ascii_lowercase())
            .and_then(|key| self.items.get(key));
        // The walk the index stands for, so a test that edits `items` after a lookup is caught
        // rather than answered from a stale index.
        debug_assert_eq!(
            found.map(|item| &item.tag),
            self.items
                .values()
                .find(|item| {
                    item.tag.eq_ignore_ascii_case(spelling)
                        || item.name.eq_ignore_ascii_case(spelling)
                })
                .map(|item| &item.tag),
            "the item index is stale"
        );
        found
    }

    /// The item an order names, written as a tag, a name, or the plural the rules' own examples
    /// use.
    ///
    /// Spelling-major, for the reason [`item_spellings`] gives.
    #[must_use]
    pub fn find_item(&self, text: &str) -> Option<&ItemEntry> {
        let written = text.replace('_', " ");
        // Bound to a local so the borrowed `written` outlives the search: the spellings borrow it
        // and the block's own drop order would otherwise take it first.
        let found = item_spellings(&written)
            .into_iter()
            .flatten()
            .find_map(|spelling| self.item_spelled(spelling));
        found
    }

    /// The skill an order names, written as a tag or as a name.
    ///
    /// A player writes it whichever way is shortest: `STUDY obse` uses the tag, `STUDY COMBAT` the
    /// name, and a name with a space in it arrives underscored or (quotes already stripped by the
    /// lexer) with the space intact. There is no plural rule here, unlike items - nobody studies
    /// "combats".
    ///
    /// Tags are tried before names because ten of them are shared with an item and one skill's tag
    /// could otherwise be read as another skill's name.
    #[must_use]
    pub fn find_skill(&self, text: &str) -> Option<&SkillEntry> {
        if text.is_empty() {
            return None;
        }
        let written = text.replace('_', " ");

        self.skills
            .values()
            .find(|skill| skill.tag.eq_ignore_ascii_case(&written))
            .or_else(|| {
                self.skills
                    .values()
                    .find(|skill| skill.name.eq_ignore_ascii_case(&written))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RULESET: &str = atlantis_hud_fixtures::RULESET_JSON;

    fn ruleset() -> Ruleset {
        Ruleset::from_json(RULESET).expect("the committed ruleset should be usable")
    }

    /// The index answers what walking the catalogue in order answered: the first entry whose tag
    /// or name is the spelling, ignoring case - so where one entry's name is another's tag, the
    /// entry that comes first wins either way round (`ah-q767`).
    #[test]
    fn an_indexed_item_lookup_finds_the_first_entry_a_spelling_names() {
        let mut ruleset = ruleset();
        let template = ruleset.items["SWOR"].clone();
        // `AAAA` sorts before every real tag and takes `SWOR` as its name; `ZZZZ` sorts after
        // every real tag and takes `sword` as its name.
        for (key, name) in [("AAAA", "swor"), ("ZZZZ", "SWORD")] {
            let mut item = template.clone();
            key.clone_into(&mut item.tag);
            name.clone_into(&mut item.name);
            ruleset.items.insert(key.to_owned(), item);
        }

        assert_eq!(
            ruleset.item_spelled("Swor").map(|item| item.tag.as_str()),
            Some("AAAA")
        );
        assert_eq!(
            ruleset.item_spelled("sWoRd").map(|item| item.tag.as_str()),
            Some("SWOR")
        );
        assert_eq!(
            ruleset.item_spelled("zzzz").map(|item| item.tag.as_str()),
            Some("ZZZZ")
        );
        assert!(ruleset.item_spelled("no such thing").is_none());
    }

    /// The index is a cache: a clone builds its own from the catalogue it holds, and it plays no
    /// part in whether two rulesets are the same.
    #[test]
    fn a_cloned_ruleset_indexes_its_own_catalogue() {
        let original = ruleset();
        assert!(
            original.item_spelled("widget").is_none(),
            "builds the original's index"
        );

        let mut copy = original.clone();
        assert_eq!(
            copy, original,
            "an index built on one side changes no equality"
        );
        let mut widget = copy.items["SWOR"].clone();
        "WIDG".clone_into(&mut widget.tag);
        "widget".clone_into(&mut widget.name);
        copy.items.insert("WIDG".to_owned(), widget);

        assert_eq!(
            copy.item_spelled("WIDGET").map(|item| item.tag.as_str()),
            Some("WIDG")
        );
    }

    // How an order may name an item. These moved here from `orders/items.rs` when the rule they
    // cover became `item_spellings`, shared by the catalogue search, the orders preview and the
    // semantic checks. They were the only coverage the rule had anywhere.
    //
    // Failing to recognise a name is a **warning** wherever it is asked, never an error: the
    // catalogue is scraped from the game being played and may be stale, absent, or simply missing
    // an entry, and none of that is grounds for telling a player their order is wrong.

    /// New Origins refuses a guard at sea and on a lake; the New Age worlds keep allowing one, since
    /// their rules do not say (`ah-j04e`).
    #[test]
    fn only_new_origins_refuses_a_guard_at_sea() {
        let origins = Ruleset::from_json(atlantis_hud_fixtures::RULESET_JSON).expect("loads");
        assert!(!origins.allows_guard_in("ocean"));
        assert!(!origins.allows_guard_in("Lake"));
        assert!(origins.allows_guard_in("plain"));
        for json in [
            atlantis_hud_fixtures::NEWAGE_ARCANUM_RULESET_JSON,
            atlantis_hud_fixtures::NEWAGE_TRIDENT_RULESET_JSON,
        ] {
            let ruleset = Ruleset::from_json(json).expect("loads");
            assert!(ruleset.allows_guard_in("ocean"));
        }
    }

    /// Whether a lake refuses a guard is the world's `alsoWater` to say, the same answer movement
    /// reads, and not a lake spelled out a second time (`ah-hhj6i`).
    #[test]
    fn guarding_follows_the_worlds_water_not_a_lake_of_its_own() {
        let mut origins = Ruleset::from_json(atlantis_hud_fixtures::RULESET_JSON).expect("loads");
        origins.movement.ocean.also_water.clear();
        assert!(origins.allows_guard_in("lake"));
        assert!(!origins.allows_guard_in("ocean"));
    }

    /// `data/MANI` says continued study gives no further advantages at level 3 in New Origins and
    /// at level 5 in both New Age worlds (`newage arcanum data MANI`, `newage trident data MANI`),
    /// so the warning starts past 2 in New Origins and past 4 in New Age (`ah-xy2g`). No other
    /// skill says it.
    #[test]
    fn useful_up_to_reads_each_worlds_own_manipulation_page() {
        for (json, mani) in [
            (atlantis_hud_fixtures::RULESET_JSON, Some(2)),
            (atlantis_hud_fixtures::NEWAGE_ARCANUM_RULESET_JSON, Some(4)),
            (atlantis_hud_fixtures::NEWAGE_TRIDENT_RULESET_JSON, Some(4)),
        ] {
            let ruleset = Ruleset::from_json(json).expect("a committed ruleset should be usable");
            assert_eq!(
                ruleset
                    .find_skill("MANI")
                    .and_then(SkillEntry::useful_up_to),
                mani
            );
            assert_eq!(
                ruleset
                    .find_skill("FORC")
                    .and_then(SkillEntry::useful_up_to),
                None
            );
        }
    }

    // `ItemEntry` carries `deny_unknown_fields`, so a new field must be optional in both
    // directions: absent from a ruleset cached before it existed, and present in one scraped
    // after (`ah-1ad6.1`).
    #[test]
    fn a_ruleset_without_weapons_still_loads() {
        let json = r#"{
            "tag": "GRAI", "name": "grain", "kind": "equipment", "weight": 5,
            "capacity": {"walk": 0, "ride": 0, "fly": 0, "swim": 0},
            "selfMobile": {"walk": false, "ride": false, "fly": false, "swim": false},
            "moves": 0
        }"#;

        let entry: ItemEntry = serde_json::from_str(json).expect("an entry with no weapon loads");

        assert_eq!(entry.weapon, None);
    }

    #[test]
    fn an_item_without_skill_limits_still_loads() {
        let json = r#"{
            "tag": "HUMN", "name": "human", "kind": "man", "weight": 10,
            "capacity": {"walk": 5, "ride": 0, "fly": 0, "swim": 0},
            "selfMobile": {"walk": true, "ride": false, "fly": false, "swim": false},
            "moves": 2
        }"#;

        let entry: ItemEntry =
            serde_json::from_str(json).expect("an entry with no skill limits loads");

        assert_eq!(entry.skill_limits, None);
    }

    #[test]
    fn a_weapon_needing_no_skill_round_trips() {
        let entry: ItemEntry = serde_json::from_str(
            r#"{
            "tag": "SWOR", "name": "sword", "kind": "equipment", "weight": 1,
            "capacity": {"walk": 0, "ride": 0, "fly": 0, "swim": 0},
            "selfMobile": {"walk": false, "ride": false, "fly": false, "swim": false},
            "moves": 0, "weapon": {"needs": null}
        }"#,
        )
        .expect("a weapon needing no skill loads");

        assert_eq!(entry.weapon, Some(Weapon { needs: None }));
    }

    #[test]
    fn a_class_word_is_read_singular_or_plural_where_the_rules_give_one() {
        assert_eq!(ItemClass::parse("MEN"), Some(ItemClass::Man));
        assert_eq!(ItemClass::parse("men"), Some(ItemClass::Man));
        assert_eq!(ItemClass::parse("MAN"), Some(ItemClass::Man));
        assert_eq!(ItemClass::parse("TOOLS"), Some(ItemClass::Tool));

        // The case that proves the table was copied rather than an `s` stripped: the engine
        // accepts ARMOR but rejects ARMORS, unlike TOOL/TOOLS above.
        assert_eq!(ItemClass::parse("ARMOR"), Some(ItemClass::Armor));
        assert_eq!(ItemClass::parse("ARMORS"), None);

        assert_eq!(ItemClass::parse("FRUIT"), None);
    }

    #[test]
    fn the_catalogue_refuses_to_transport_men_mounts_ships_and_war_machines() {
        let ruleset = ruleset();

        assert!(!ruleset.can_be_transported("LEAD"), "a man");
        assert!(!ruleset.can_be_transported("HORS"), "a mount");
        assert!(!ruleset.can_be_transported("COG"), "a ship");
        // A war machine: `kind` is `equipment`, only the MONSTER class catches it.
        assert!(!ruleset.can_be_transported("CATP"), "a war machine");
    }

    #[test]
    fn an_item_a_create_spell_makes_is_an_artefact_and_stays_put() {
        let ruleset = ruleset();

        // The navigator's rule: anything a `create ...` spell can make is an artefact.
        assert!(!ruleset.can_be_transported("RING"), "ring of invisibility");
        assert!(!ruleset.can_be_transported("CARP"), "magic carpet");
        assert!(!ruleset.can_be_transported("RUNE"), "runesword");
        assert!(!ruleset.can_be_transported("AEGS"), "aegis");
    }

    #[test]
    fn what_the_engine_alone_refuses_stays_put_whatever_the_case_of_its_tag() {
        let ruleset = ruleset();

        assert!(!ruleset.can_be_transported("LIVE"), "livestock");
        assert!(!ruleset.can_be_transported("live"), "any case");
        assert!(
            !ruleset.can_be_transported("XXXX"),
            "amulet of invulnerability"
        );
        assert!(!ruleset.can_be_transported("IENT"), "imprisoned entity");
        assert!(ruleset.can_be_transported("GRAI"), "grain, the other food");
    }

    #[test]
    fn ordinary_goods_and_the_items_no_rule_reaches_may_be_transported() {
        let ruleset = ruleset();

        assert!(ruleset.can_be_transported("STON"));
        assert!(ruleset.can_be_transported("FUR"));
        assert!(ruleset.can_be_transported("SILV"));

        // No rule reaches these four; the navigator's decision leaves them transportable.
        assert!(ruleset.can_be_transported("PORT"), "portal");
        assert!(ruleset.can_be_transported("MWAG"), "magic wagon");
        assert!(ruleset.can_be_transported("GLID"), "glider");
        assert!(ruleset.can_be_transported("HPOT"), "healing potion");
    }

    #[test]
    fn the_transport_refusal_covers_exactly_a_hundred_and_five_of_the_catalogue() {
        let ruleset = ruleset();

        let refused = ruleset
            .items
            .keys()
            .filter(|tag| !ruleset.can_be_transported(tag))
            .count();

        // The hundred and five the pages decide, and the three only the engine does.
        assert_eq!(refused, 108);
    }

    #[test]
    fn a_buildings_build_requirement_survives_a_round_trip() {
        let ruleset = ruleset();
        let mine = ruleset
            .buildings
            .get("MINE")
            .expect("the committed ruleset names a Mine");

        assert_eq!(mine.build_skill.as_deref(), Some("MINI"));
        assert_eq!(mine.build_level, Some(3));

        // A structure no skill's entry names states neither half - an absence, not a claim that
        // anyone can build it.
        let lair = ruleset
            .buildings
            .get("LAIR")
            .expect("the committed ruleset names a Lair");
        assert_eq!(lair.build_skill, None);
        assert_eq!(lair.build_level, None);
    }

    #[test]
    fn the_build_requirement_is_read_out_by_kind_however_it_is_written() {
        let ruleset = ruleset();

        // The report writes a structure's kind as the page prints it; the map is keyed
        // upper-cased, as `mage_capacity` already assumes.
        assert_eq!(ruleset.build_requirement("Mine"), Some(("MINI", 3)));
        assert_eq!(ruleset.build_requirement("MINE"), Some(("MINI", 3)));
        assert_eq!(ruleset.build_requirement("Tower"), Some(("BUIL", 1)));

        // A structure the page names but gives no requirement for is not a structure anyone can
        // be told they may build: the catalogue simply does not say.
        assert_eq!(ruleset.build_requirement("Lair"), None);
        // Nor is a kind the catalogue has never heard of - a ship.
        assert_eq!(ruleset.build_requirement("Longship"), None);
    }

    #[test]
    fn a_building_states_its_cost_and_its_materials() {
        let ruleset = ruleset();

        assert_eq!(
            ruleset.build_recipe("Stockade"),
            Some((60, ["wood".to_string()].as_slice()))
        );
        assert_eq!(
            ruleset.build_recipe("Mine"),
            Some((10, ["wood".to_string(), "stone".to_string()].as_slice()))
        );
        // The map is keyed upper-case, as `build_requirement` already assumes.
        assert_eq!(
            ruleset.build_recipe("mine"),
            Some((10, ["wood".to_string(), "stone".to_string()].as_slice()))
        );
        // A structure no skill's entry names states neither half.
        assert_eq!(ruleset.build_recipe("Shaft"), None);
        // Nor does a kind the catalogue has never heard of.
        assert_eq!(ruleset.build_recipe("Barn"), None);
    }

    /// `data/shipbuilding` 3: "may BUILD Galleons [GALL] from 75 wood [WOOD]" (`ah-uxmh`).
    #[test]
    fn a_ship_states_its_skill_and_its_material() {
        let ruleset = ruleset();
        let galleon = ruleset.ship_build("GALL").expect("the Galleon's recipe");
        assert_eq!(galleon.skill, "SHIP");
        assert_eq!(galleon.level, 3);
        assert_eq!(
            galleon.inputs,
            vec![ProductionInput {
                tag: "WOOD".to_string(),
                amount: 75
            }]
        );
        // Found by its name too, as every other item is.
        assert_eq!(ruleset.ship_build("Galleon"), Some(galleon));
        // Not a ship: no recipe, whatever its entry says.
        assert_eq!(ruleset.ship_build("WOOD"), None);
    }

    // What a `BUILD [object type]` names (`rules/build`, ah-jyqk). "This structure cannot be built
    // by players" is the data page's own sentence (data/Ruin).
    #[test]
    fn a_structure_players_cannot_build_is_found_but_not_buildable() {
        let ruleset = ruleset();
        assert_eq!(
            ruleset.build_object("ruin"),
            Some(BuildObject::Building {
                name: "Ruin".to_string(),
                player_buildable: false
            })
        );
        assert_eq!(
            ruleset.build_object("ice cave"),
            Some(BuildObject::Building {
                name: "Ice Cave".to_string(),
                player_buildable: false
            })
        );
    }

    #[test]
    fn a_building_is_found_whatever_the_case_and_with_underscores_for_spaces() {
        let ruleset = ruleset();
        for text in ["magical_tower", "MAGICAL TOWER"] {
            assert_eq!(
                ruleset.build_object(text),
                Some(BuildObject::Building {
                    name: "Magical Tower".to_string(),
                    player_buildable: true
                }),
                "{text}"
            );
        }
    }

    #[test]
    fn a_ship_is_found_by_name_tag_or_plural() {
        let ruleset = ruleset();
        for text in ["Galleon", "GALL", "galleons"] {
            assert_eq!(
                ruleset.build_object(text),
                Some(BuildObject::Ship {
                    name: "Galleon".to_string()
                }),
                "{text}"
            );
        }
    }

    #[test]
    fn an_item_that_is_not_a_ship_is_not_a_build_object() {
        assert_eq!(ruleset().build_object("wood"), None);
    }

    #[test]
    fn buildable_object_names_are_spelled_as_the_game_spells_them() {
        let names = ruleset().buildable_object_names();
        for present in ["Caravanserai", "Hermits hut", "Galleon", "Longship"] {
            assert!(names.iter().any(|name| name == present), "{present}");
        }
        for absent in ["Ruin", "Ice Cave"] {
            assert!(!names.iter().any(|name| name == absent), "{absent}");
        }
    }

    #[test]
    fn a_building_cached_without_a_name_is_named_from_its_key() {
        let mut entry = ruleset().buildings["ICE CAVE"].clone();
        entry.name = String::new();
        assert_eq!(Ruleset::building_name("ICE CAVE", &entry), "Ice Cave");
    }

    /// Half an entry is not a state ah-bwly.1 can produce, but reading it as "no requirement" is
    /// the safe way round if one ever appears.
    #[test]
    fn half_a_build_requirement_is_no_requirement() {
        let mut ruleset = ruleset();
        let mine = ruleset
            .buildings
            .get_mut("MINE")
            .expect("the committed ruleset names a Mine");
        mine.build_level = None;

        assert_eq!(ruleset.build_requirement("Mine"), None);
    }

    #[test]
    fn a_ruleset_cached_before_build_requirements_still_loads() {
        // The case both `Option`s exist for: JSON written before ah-bwly.1 carries neither field.
        let entry: BuildingEntry =
            serde_json::from_str(r#"{"description":"This is a building.","mages":0,"cost":10}"#)
                .expect("a building entry without a build requirement should still load");

        assert_eq!(entry.build_skill, None);
        assert_eq!(entry.build_level, None);
    }

    #[test]
    fn a_tag_is_recognised_whatever_its_case() {
        let ruleset = ruleset();
        assert!(ruleset.find_item("SWOR").is_some());
        // Real orders carry lower-cased tags: the turn 71 template has "@give 0 all spea".
        assert!(ruleset.find_item("spea").is_some());
    }

    #[test]
    fn a_singular_name_is_recognised() {
        assert!(ruleset().find_item("sword").is_some());
    }

    #[test]
    fn the_plural_the_rules_own_examples_use_is_recognised() {
        let ruleset = ruleset();
        // "GIVE 4573 10 swords" and "SELL 10 furs" are both examples on the rules page.
        assert!(ruleset.find_item("swords").is_some());
        assert!(ruleset.find_item("furs").is_some());
        assert!(ruleset.find_item("crossbows").is_some());
    }

    #[test]
    fn a_name_that_is_already_plural_survives_the_plural_rule() {
        // Stripping first would look for "pearl", which the catalogue does not have.
        let ruleset = ruleset();
        assert_eq!(
            ruleset.find_item("pearls").map(|item| item.name.as_str()),
            Some("pearls")
        );
        assert_eq!(
            ruleset.find_item("spices").map(|item| item.name.as_str()),
            Some("spices")
        );
    }

    #[test]
    fn a_name_with_spaces_is_recognised_quoted_or_underscored() {
        let ruleset = ruleset();
        // The lexer has already removed the quotes by the time this is asked.
        assert!(ruleset.find_item("Plate Armor").is_some());
        assert!(ruleset.find_item("Plate_Armor").is_some());
    }

    #[test]
    fn a_name_the_catalogue_does_not_have_is_not_recognised() {
        let ruleset = ruleset();
        assert!(ruleset.find_item("swordz").is_none());
        assert!(ruleset.find_item("").is_none());
    }

    /// "For a fleet to enter any region only costs one movement point" and "A coastal region is
    /// defined as a non-ocean region with at least one adjacent ocean region." Sail planning
    /// (ah-2vy.2) needs both to cost and to legalise a sea route.
    #[test]
    fn reads_the_fleet_movement_rule_from_the_committed_ruleset() {
        let ruleset = ruleset();
        assert_eq!(ruleset.sailing_flat_cost(), 1);
        assert!(ruleset.sailing_land_needs_coast());
        assert_eq!(ruleset.movement.sailing.terrain, "ocean");
    }

    /// A zero flat cost would make every sea region free to enter, so it is refused like every
    /// other free-step case `validate` already guards.
    #[test]
    fn a_zero_fleet_entry_cost_is_refused() {
        let mut json: serde_json::Value = serde_json::from_str(RULESET).unwrap();
        json["movement"]["sailing"]["flatCost"] = serde_json::json!(0);
        let text = serde_json::to_string(&json).unwrap();

        assert!(matches!(
            Ruleset::from_json(&text),
            Err(RulesetError::Unusable(_))
        ));
    }

    /// A pass costing nothing would make a canal free, which is the same fault as a zero fleet
    /// entry cost and is refused beside it.
    #[test]
    fn rejects_a_canal_that_costs_nothing_to_pass() {
        let mut json: serde_json::Value = serde_json::from_str(RULESET).unwrap();
        json["buildings"]["CANAL"] = serde_json::json!({
            "description": "a canal",
            "requiresSettlement": false,
            "uniquePerRegion": true,
            "mages": 0,
            "canalCost": 0
        });
        let text = serde_json::to_string(&json).unwrap();

        assert!(matches!(
            Ruleset::from_json(&text),
            Err(RulesetError::Unusable(_))
        ));
    }

    /// A longship needs 4 levels of sailing skill between its crew, per the data page. Sail
    /// planning (ah-2vy.2) cannot refuse "the crew cannot sail this ship" without this.
    #[test]
    fn reads_the_sailing_skill_from_the_committed_ruleset() {
        let ruleset = ruleset();
        let longship = ruleset
            .find_item("LONG")
            .expect("the committed ruleset has a longship");
        assert_eq!(longship.sailing_skill, Some(4));
    }

    /// `serde` already gives an `Option<T>` field a default of `None` when its key is absent, with
    /// or without `#[serde(default)]` here - kept anyway for consistency with the sibling optional
    /// fields and to say explicitly, rather than leave it to that implicit rule, that a ruleset
    /// written before this field existed must still load whole. This test pins that contract: a
    /// later change that made the field required (dropping the `Option`, say) would fail it.
    #[test]
    fn a_ruleset_written_before_this_field_existed_still_loads() {
        let json = r#"{
            "tag": "LONG",
            "name": "Longship",
            "kind": "ship",
            "weight": 0,
            "capacity": { "walk": 0, "ride": 0, "fly": 0, "swim": 0 },
            "selfMobile": { "walk": false, "ride": false, "fly": false, "swim": false },
            "moves": 4
        }"#;
        let entry: ItemEntry =
            serde_json::from_str(json).expect("an entry missing sailingSkill should still parse");
        assert_eq!(entry.sailing_skill, None);
    }

    /// A ruleset cached before `ah-1wcw.6` carries no withdrawal prices at all, and must still
    /// load - which is what `#[serde(default)]` on `withdraw_cost` is for.
    #[test]
    fn a_ruleset_without_withdrawal_prices_still_loads() {
        let json = r#"{
            "tag": "GRAI",
            "name": "grain",
            "kind": "equipment",
            "weight": 5,
            "capacity": { "walk": 0, "ride": 0, "fly": 0, "swim": 0 },
            "selfMobile": { "walk": false, "ride": false, "fly": false, "swim": false },
            "moves": 0
        }"#;
        let entry: ItemEntry =
            serde_json::from_str(json).expect("an entry missing withdrawCost should still parse");
        assert_eq!(entry.withdraw_cost, None);
    }

    /// A ruleset cached before `ah-773o` carries no maintenance values at all, and must still load
    /// with `maintenance_value: None` - which is what `#[serde(default)]` on the field is for. The
    /// committed ruleset carries 30 for each of the four foods; both directions are pinned here.
    #[test]
    fn a_ruleset_without_maintenance_values_still_loads() {
        let json = r#"{
            "tag": "GRAI",
            "name": "grain",
            "kind": "equipment",
            "weight": 5,
            "capacity": { "walk": 0, "ride": 0, "fly": 0, "swim": 0 },
            "selfMobile": { "walk": false, "ride": false, "fly": false, "swim": false },
            "moves": 0
        }"#;
        let entry: ItemEntry = serde_json::from_str(json)
            .expect("an entry missing maintenanceValue should still parse");
        assert_eq!(entry.maintenance_value, None);
    }

    /// A ruleset generated before `ah-g9sf.9` carries no `maintenance` block, and must still load
    /// with the accessors answering New Origins' published figures rather than nothing.
    #[test]
    fn a_ruleset_with_no_fee_block_falls_back_to_new_origins() {
        let json = serde_json::to_string(&ruleset()).expect("the committed ruleset re-serialises");
        let mut value: serde_json::Value =
            serde_json::from_str(&json).expect("its own JSON parses back");
        value
            .as_object_mut()
            .expect("a ruleset is an object")
            .remove("maintenance");
        let without = Ruleset::from_json(&value.to_string())
            .expect("a ruleset with no maintenance block should still load");

        assert_eq!(without.maintenance, None);
        assert_eq!(without.upkeep_per_character(), 10);
        assert_eq!(without.upkeep_per_leader(), 50);
    }

    /// A free fee, or one that pays the unit, is a wrong answer presented confidently - which
    /// this module refuses everywhere else, so it is refused here too, in the style of the
    /// terrain checks beside it.
    #[test]
    fn a_zero_or_negative_fee_makes_a_ruleset_unusable() {
        let mut broken = ruleset();
        broken.maintenance = Some(Maintenance {
            per_character: 10,
            per_leader: 0,
            evidence: "made up for this test".to_string(),
        });
        let json = serde_json::to_string(&broken).expect("it re-serialises");

        match Ruleset::from_json(&json) {
            Err(RulesetError::Unusable(message)) => {
                assert!(
                    message.contains("would make upkeep free"),
                    "unexpected message: {message}"
                );
            }
            other => panic!("a zero leader fee should be unusable, got {other:?}"),
        }

        // A negative fee is refused too, and says what it would actually do rather than borrowing
        // the zero case's words.
        broken.maintenance = Some(Maintenance {
            per_character: -10,
            per_leader: 50,
            evidence: "made up for this test".to_string(),
        });
        let json = serde_json::to_string(&broken).expect("it re-serialises");

        match Ruleset::from_json(&json) {
            Err(RulesetError::Unusable(message)) => {
                assert!(
                    message.contains("would pay a unit to exist"),
                    "unexpected message: {message}"
                );
            }
            other => panic!("a negative character fee should be unusable, got {other:?}"),
        }
    }

    /// The four committed foods carry 50 silver from rules/economy_maintenance, and an ordinary item none.
    #[test]
    fn the_committed_ruleset_prices_food_maintenance() {
        let ruleset = ruleset();
        for tag in ["GRAI", "LIVE", "FISH", "MEAL"] {
            assert_eq!(
                ruleset
                    .items
                    .get(tag)
                    .and_then(|item| item.maintenance_value),
                Some(50),
                "{tag} should be worth 50 silver of maintenance"
            );
        }
        assert_eq!(
            ruleset
                .items
                .get("IRON")
                .and_then(|item| item.maintenance_value),
            None,
            "iron is not food"
        );
    }

    /// A ruleset cached before `ah-19l2.1` carries a bare `{tag, level}` production, and must still
    /// load: `deny_unknown_fields` is about keys the struct has never heard of, and
    /// `#[serde(default)]` is what covers keys the JSON has not got yet.
    #[test]
    fn a_ruleset_without_production_inputs_still_loads() {
        let json = r#"{ "tag": "CATP", "level": 4 }"#;
        let production: Production =
            serde_json::from_str(json).expect("a production missing inputs should still parse");
        assert_eq!(production.inputs, Vec::new());
        assert!(!production.inputs_are_alternatives);
        assert_eq!(production.man_months, None);
        assert_eq!(production.outputs, None);
        assert_eq!(production.skill_output, None);
    }

    /// A ruleset cached before `ah-ofpb.3` carries a `cast` with `costs` and `transmute` and no
    /// `creates`, and must still load: `deny_unknown_fields` is about keys the struct has never
    /// heard of, and `#[serde(default)]` is what covers keys the JSON has not got yet.
    #[test]
    fn a_ruleset_without_cast_creations_still_loads() {
        let json = r#"{
            "costs": [{ "tag": "SILV", "amount": 200 }],
            "transmute": {}
        }"#;
        let cast: CastCost =
            serde_json::from_str(json).expect("a cast missing creates should still parse");
        assert_eq!(cast.creates, Vec::new());
    }

    /// A ruleset cached before `ah-ofpb.5` carries a `CastOutput` with no `averaged`, `summoned` or
    /// `control`, and must still load: `deny_unknown_fields` is about keys the struct has never
    /// heard of, and `#[serde(default)]` is what covers keys the JSON has not got yet.
    #[test]
    fn a_ruleset_without_control_caps_still_loads() {
        let json = r#"{
            "tag": "MSWO",
            "level": 1,
            "percentPerLevel": 500,
            "levelOffset": 0
        }"#;
        let output: CastOutput = serde_json::from_str(json)
            .expect("a CastOutput missing control caps should still parse");
        assert!(!output.averaged);
        assert!(!output.summoned);
        assert_eq!(output.control, None);
    }

    /// force, pattern, spirit, necromancy, teleportation and illusion are magic; mining, lumberjack,
    /// combat, sailing and building are not - the acceptance criteria for `ah-a2k.1`, checked
    /// against the committed ruleset rather than trusted from the doc comment alone.
    #[test]
    fn a_magic_skill_is_known_from_the_catalogue() {
        let ruleset = ruleset();
        for magic in ["FORC", "PATT", "SPIR", "NECR", "TELE", "ILLU"] {
            assert!(ruleset.is_magic(magic), "{magic} should be magic");
        }
        for mundane in ["MINI", "LUMB", "COMB", "SAIL", "BUIL"] {
            assert!(!ruleset.is_magic(mundane), "{mundane} should not be magic");
        }
        // A tag the catalogue has never heard of cannot say "magic" any more than "mundane" - see
        // `is_magic`'s own doc comment.
        assert!(!ruleset.is_magic("NOPE"));
    }

    /// Mirrors `a_ruleset_written_before_this_field_existed_still_loads` above, for the skill
    /// catalogue: `#[serde(default)]` is what lets `Ruleset::from_json` keep working on a ruleset
    /// generated before this field existed, exactly as `cast` and `produces` already do.
    #[test]
    fn a_ruleset_without_the_magic_flag_still_parses() {
        let json = r#"{
            "tag": "MINI",
            "name": "mining",
            "cost": 10,
            "maxLevel": 5
        }"#;
        let entry: SkillEntry =
            serde_json::from_str(json).expect("a skill entry missing magic should still parse");
        assert!(!entry.magic);
        assert_eq!(entry.usage, None);
    }

    /// How a spell is used (`rules/magic_usingmagic`: automatic, in combat, or by casting) is
    /// spelled `use` in the ruleset, with kebab-case values, and round-trips under that name.
    #[test]
    fn skill_use_reads_and_round_trips_as_use() {
        let json = r#"{
            "tag": "CLEA",
            "name": "clear skies",
            "cost": 100,
            "maxLevel": 5,
            "magic": true,
            "use": "both"
        }"#;
        let entry: SkillEntry = serde_json::from_str(json).expect("a skill entry with a use");
        assert_eq!(entry.usage, Some(SkillUse::Both));
        let written = serde_json::to_value(&entry).expect("serialises");
        assert_eq!(written["use"], "both");
        for (value, expected) in [
            ("cast", SkillUse::Cast),
            ("combat", SkillUse::Combat),
            ("automatic", SkillUse::Automatic),
        ] {
            let parsed: SkillUse =
                serde_json::from_value(serde_json::Value::from(value)).expect("a known use");
            assert_eq!(parsed, expected);
        }
    }

    /// The spellings come back in the order they must be tried, and an empty text names nothing.
    #[test]
    fn the_spellings_are_the_written_form_first() {
        assert_eq!(
            item_spellings("swords"),
            [Some("swords"), None, Some("sword")]
        );
        assert_eq!(
            item_spellings("spices"),
            [Some("spices"), Some("spic"), Some("spice")]
        );
        assert_eq!(item_spellings("sword"), [Some("sword"), None, None]);
        assert_eq!(item_spellings(""), [None, None, None]);
    }

    /// The report prints tags in upper case (`8 orcs [ORC]`), so a player writing `ALL ORCS` in
    /// that voice must reach the same item as one writing `all orcs` (`ah-qct4`).
    #[test]
    fn an_upper_case_plural_strips_the_same_as_a_lower_case_one() {
        assert_eq!(item_spellings("ORCS")[2], Some("ORC"));
        assert_eq!(item_spellings("LEADERS")[2], Some("LEADER"));
        assert_eq!(item_spellings("BOXES")[1], Some("BOX"));
        assert_eq!(item_spellings("SpiceS")[2], Some("Spice"));

        // The text as written stays first, whatever its case.
        assert_eq!(item_spellings("ORCS")[0], Some("ORCS"));
        assert_eq!(item_spellings("BOXES")[0], Some("BOXES"));
    }

    /// What the spelling-major order protects, asserted rather than left to a doc comment.
    ///
    /// No entry can be beaten by another matching its stripped form, because no two entries
    /// collide that way. A future scraped ruleset could, and then the loops honouring the order
    /// would be the only thing keeping `pearls` resolving to pearls.
    #[test]
    fn no_two_catalogue_entries_collide_across_the_plural_rule() {
        let ruleset = ruleset();

        for item in ruleset.items.values() {
            // A stripped form matching the entry's *own* other spelling is no collision at all -
            // `spices [SPIC]` strips to exactly its own tag. Only another entry answering to it
            // could change which item a name resolves to, so entries are compared by tag.
            for spelling in [item.tag.as_str(), item.name.as_str()] {
                for stripped in [spelling.strip_suffix("es"), spelling.strip_suffix('s')]
                    .into_iter()
                    .flatten()
                {
                    let other = ruleset.items.values().find(|candidate| {
                        candidate.tag != item.tag
                            && (candidate.tag.eq_ignore_ascii_case(stripped)
                                || candidate.name.eq_ignore_ascii_case(stripped))
                    });
                    assert!(
                        other.is_none(),
                        "{spelling} strips to {stripped}, which {} also answers to",
                        other.expect("just checked").tag
                    );
                }
            }
        }
    }

    /// ah-a2k.3: the buildings table backs `ah-a2k.2`'s "no facilities here" warning, and a Tower
    /// seating zero mages is the case that makes the check worth building - it must not be
    /// mistaken for "unknown".
    #[test]
    fn a_buildings_mage_capacity_is_known() {
        let ruleset = ruleset();
        assert_eq!(ruleset.mage_capacity("Tower"), Some(0));
        assert_eq!(ruleset.mage_capacity("Citadel"), Some(3));
        // Case-insensitive, the same way `is_man` looks items up by their uppercase tag.
        assert_eq!(ruleset.mage_capacity("tower"), Some(0));
        // A road is a building the page describes, and since ah-3cj4.1 the catalogue carries it.
        // It seats nobody, which is what the page's silence about mages says. It must still not
        // resolve to another entry by prefix or by stripping the direction.
        assert_eq!(ruleset.mage_capacity("Road SE"), Some(0));
    }

    /// The distinction between "no facilities" (`Some(0)`) and "the catalogue cannot say" (`None`)
    /// is the whole reason the return type is an `Option` rather than a plain integer defaulting
    /// to zero. Since ah-3cj4.1 a Mine is on the near side of it - the page describes it, and its
    /// silence about mages means none - so the `None` case is now a structure the data page never
    /// calls a building at all, such as a ship.
    #[test]
    fn a_structure_the_page_does_not_describe_is_unknown_not_zero() {
        let ruleset = ruleset();
        assert_eq!(ruleset.mage_capacity("Longship"), None);
        assert_eq!(ruleset.mage_capacity("Mine"), Some(0));
    }

    /// `#[serde(default)]` on `buildings` is what lets a ruleset cached before this bead keep
    /// loading; this pins that a ruleset missing the key entirely still parses and answers `None`
    /// rather than failing to load at all.
    #[test]
    fn a_ruleset_without_buildings_still_parses() {
        let json: serde_json::Value = serde_json::from_str(RULESET).unwrap();
        let mut json = json;
        json.as_object_mut()
            .expect("ruleset is a JSON object")
            .remove("buildings");
        let text = serde_json::to_string(&json).unwrap();

        let ruleset = Ruleset::from_json(&text).expect("a ruleset without buildings still parses");
        assert_eq!(ruleset.mage_capacity("Tower"), None);
    }

    /// ah-a2k.2: a check that warns about a mage outside a building must be able to tell "this
    /// kind seats nobody" from "this ruleset knows no buildings at all" - both read as `None` from
    /// `mage_capacity`, and only the second means stay silent.
    #[test]
    fn a_ruleset_without_a_buildings_table_knows_no_buildings() {
        assert!(ruleset().knows_buildings());

        let mut json: serde_json::Value = serde_json::from_str(RULESET).unwrap();
        json.as_object_mut()
            .expect("ruleset is a JSON object")
            .remove("buildings");
        let text = serde_json::to_string(&json).unwrap();
        let bare = Ruleset::from_json(&text).expect("a ruleset without buildings still parses");
        assert!(!bare.knows_buildings());
    }
}
