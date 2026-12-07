//! Shared domain core for Atlantis HUD.

pub mod backup;
pub mod cache;
pub mod known_map;
pub mod movement;
pub mod orders;
pub mod queries;
pub mod reopen;
pub mod report;
pub mod sighting_cap;
pub mod stored_turns;
pub mod stored_version;
pub mod trade;
pub mod unit_ref;

#[cfg(test)]
mod export_dir_guard;

use serde::{Deserialize, Serialize};

/// Canonical cross-platform metadata about the Atlantis engine itself.
///
/// This describes the *engine* a report comes from, not a game the player has created. The two
/// were both called `GameInfo` until games became a first-class thing the player names and picks
/// between, at which point one name for two unrelated ideas stopped being tolerable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    /// Stable identifier used by platform adapters and clients.
    pub id: String,
    /// Display name for the engine.
    pub name: String,
    /// Semantic version for the currently supported ruleset.
    pub ruleset_version: String,
    /// Maximum number of factions supported by the engine.
    pub max_faction_count: u16,
}

/// Returns default engine metadata shared across all platform adapters.
#[must_use]
pub fn engine_info() -> EngineInfo {
    EngineInfo {
        id: "atlantis".to_string(),
        name: "Atlantis PBEM".to_string(),
        ruleset_version: "4.0".to_string(),
        max_faction_count: 128,
    }
}

/// Severity for order validation diagnostics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum OrderDiagnosticSeverity {
    #[serde(alias = "Warning")]
    Warning,
    #[serde(alias = "Error")]
    Error,
}

/// Structured diagnostic emitted by the order validator.
///
/// Every anchor is optional, and each for its own reason. A misspelled keyword belongs to a line
/// and to no hex; a unit that cannot pay for its orders belongs to a line, a unit and a hex; a hex
/// that nobody is left guarding belongs to a hex and to nothing else. Filling the missing ones in
/// with a plausible value - line 0, or the first unit in the region - would send the player to a
/// place where nothing is wrong.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct OrderDiagnostic {
    pub code: String,
    pub message: String,
    /// The line it sits on, or `None` when it belongs to a hex rather than to any one order.
    pub line_start: Option<usize>,
    pub line_end: Option<usize>,
    /// Where the offending text starts within its line, counted from 0 in **UTF-16 code units**.
    ///
    /// The parser knows which *token* is wrong, not merely which line, and throwing that away would
    /// have to be recovered later: the editor this feeds is to gain inline underlines in #6. A
    /// diagnostic about a whole line spans the whole line.
    ///
    /// UTF-16 rather than bytes because this is a wire type: it crosses into JavaScript, which
    /// indexes strings by UTF-16 code unit, and a consumer slicing with byte offsets would quote the
    /// wrong characters on any line carrying an accent. See [`orders::lexer::Token`].
    pub column_start: Option<usize>,
    /// One past the end of it, on the same counting, so the consumer can slice `[start..end]`.
    pub column_end: Option<usize>,
    /// The hex it concerns, for the checks that read the report. Never set by the syntax checker,
    /// which knows nothing of the map.
    #[serde(default)]
    pub region_id: Option<String>,
    /// The unit at fault, where one unit is at fault.
    #[serde(default)]
    pub unit_id: Option<String>,
    /// Set when `unit_id` names a unit this month's orders create rather than one the report
    /// shows - see [`orders::semantics::FormedSubject`].
    #[serde(default)]
    pub formed: Option<orders::semantics::FormedSubject>,
    /// The hex this is counted for, where that is not `region_id`: a walker's upkeep shortage
    /// falls due in the hex it ends the month in, while the unit it names stays listed in
    /// `region_id` (`ah-6cka`). Absent for everything counted where it sits, so the Problems list
    /// groups by `counted_in` when present and by `region_id` otherwise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub counted_in: Option<String>,
    /// The hex whose Problems the message sends the player to, where that is not the hex it sits
    /// in: a sailing passenger's STUDY refused by the purse where its fleet lands is marked on its
    /// own line, here, and names the landing hex (`ah-1uja`), whose Problems hold the shortfall
    /// (`ah-zjcj`). Absent on every other diagnostic.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub problems_in: Option<ProblemsElsewhere>,
    /// A one-press rewrite of the line that removes the problem, offered as a button in the
    /// editor's hover box (`ah-vs4tp`). Absent on every diagnostic that has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub fix: Option<OrderFix>,
    pub severity: OrderDiagnosticSeverity,
}

/// A quick fix for one diagnostic (`ah-vs4tp`): replace `[column_start, column_end)` of the
/// diagnostic's line - UTF-16 code units, as every column on the wire is - with `insert`.
///
/// `replaced` is the text that range held when the diagnostic was made. Validation is debounced,
/// so the line may have changed by the time the button is pressed; an editor applies the fix only
/// while the range still holds `replaced`, and never rewrites text the fix was not written for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct OrderFix {
    /// The button's words.
    pub label: String,
    pub column_start: usize,
    pub column_end: usize,
    pub replaced: String,
    pub insert: String,
}

/// A hex a diagnostic's message points the player at (`ah-zjcj`): its id, to go there, and the
/// hex as the message names it, so whatever offers the way there can say where it goes in the
/// message's own words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ProblemsElsewhere {
    pub region_id: String,
    pub label: String,
}

/// Validation result for one draft of Atlantis orders.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct OrderValidationResult {
    pub diagnostics: Vec<OrderDiagnostic>,
    /// One entry per own unit the report shows, whether or not it has orders. `ah-1wcw.1`.
    ///
    /// `#[serde(default)]` so a cached or older payload deserialises to an empty list rather than
    /// failing.
    #[serde(default)]
    pub silver: Vec<crate::orders::silver::UnitSilver>,
    /// Every region this month's orders use a tax or trade slot in, for the Production window.
    /// `ah-nneu`. `#[serde(default)]` so an older payload deserialises to no regions.
    #[serde(default)]
    pub production: crate::orders::production_overview::ProductionOverview,
    /// New quartermasters, mages and apprentices these orders make, for the faction view's
    /// Allowances rows. `ah-x7s3`. `#[serde(default)]` so an older payload deserialises to zeros.
    #[serde(default)]
    pub students: crate::orders::new_students::NewStudents,
    /// What this turn's FACTION orders do, for the faction dropdown. `ah-7g4f`.
    /// `#[serde(default)]` so an older payload deserialises to "no FACTION order".
    #[serde(default)]
    pub faction: crate::orders::faction_orders::FactionOrders,
    /// How much of the report's unclaimed fund this turn's orders and maintenance will use.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub unclaimed_silver: Option<crate::orders::unclaimed_silver::UnclaimedSilverUse>,
}

impl OrderValidationResult {
    #[must_use]
    pub fn error_count(&self) -> usize {
        self.diagnostics
            .iter()
            .filter(|diagnostic| matches!(diagnostic.severity, OrderDiagnosticSeverity::Error))
            .count()
    }

    #[must_use]
    pub fn warning_count(&self) -> usize {
        self.diagnostics
            .iter()
            .filter(|diagnostic| matches!(diagnostic.severity, OrderDiagnosticSeverity::Warning))
            .count()
    }

    #[must_use]
    pub fn is_blocking(&self) -> bool {
        self.diagnostics
            .iter()
            .any(|diagnostic| matches!(diagnostic.severity, OrderDiagnosticSeverity::Error))
    }
}

/// The order vocabulary and the syntax checker, which live in [`orders`].
///
/// Re-exported here because the adapters and the wire contract have always reached for them at the
/// crate root. What changed underneath is that a command name is no longer all that is checked: see
/// [`orders`] for the lexer and grammar that replaced the list this used to be.
pub use orders::semantics::CheckOptions as OrderCheckOptions;
pub use orders::{
    completions_at_caret, order_argument_completions, order_commands, order_vocabulary,
    validate_orders, validate_turn, CaretCompletions, CaretPosition, OrderCompletion,
};

/// The trade-route finder, re-exported for the same reason the order vocabulary is above.
pub use trade::trade_routes;

/// Severity level emitted by the tolerant report parser.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum WarningSeverity {
    #[serde(alias = "Warning")]
    Warning,
    #[serde(alias = "Error")]
    Error,
}

/// Structured warning emitted while parsing a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ParseWarning {
    pub code: String,
    pub section: String,
    pub message: String,
    #[serde(alias = "line_start")]
    pub line_start: usize,
    #[serde(alias = "line_end")]
    pub line_end: usize,
    pub severity: WarningSeverity,
}

/// Canonical turn header extracted from a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct TurnHeader {
    #[serde(alias = "turn_number")]
    pub turn_number: u32,
    pub season: String,
}

/// Faction identity candidate extracted from a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FactionInfo {
    #[serde(alias = "faction_id")]
    pub faction_id: String,
    pub name: String,
}

/// Region summary extracted from a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RegionSummary {
    #[serde(alias = "region_id")]
    pub region_id: String,
    pub name: String,
}

/// Unit summary extracted from a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct UnitSummary {
    #[serde(alias = "unit_id")]
    pub unit_id: String,
    pub name: String,
    #[serde(alias = "region_id")]
    pub region_id: String,
}

/// Inventory item extracted from a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct InventoryItem {
    #[serde(alias = "unit_id")]
    pub unit_id: String,
    pub item: String,
    pub quantity: i32,
}

/// Parsed order or message summary from a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct MessageSummary {
    pub kind: String,
    pub source: String,
    pub text: String,
}

/// Tolerant parser output for one report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ReportParseResult {
    #[serde(alias = "turn_header")]
    pub turn_header: Option<TurnHeader>,
    #[serde(alias = "detected_factions")]
    pub detected_factions: Vec<FactionInfo>,
    pub regions: Vec<RegionSummary>,
    pub units: Vec<UnitSummary>,
    pub inventories: Vec<InventoryItem>,
    #[serde(alias = "message_summaries")]
    pub message_summaries: Vec<MessageSummary>,
    pub warnings: Vec<ParseWarning>,
}

impl ReportParseResult {
    /// Returns whether parsed data meets minimum import viability.
    #[must_use]
    pub fn meets_minimum_import_threshold(&self) -> bool {
        self.turn_header.is_some()
            && !self.detected_factions.is_empty()
            && (!self.regions.is_empty() || !self.units.is_empty())
    }
}

/// `ReportParseResult` as it crosses to a shell: the result itself, flattened, plus the one flag
/// both shells used to compute in a DTO of their own. This is the single wire shape for
/// core-tauri and core-wasm — the two used to disagree on casing (ah-164.1). Deserializable so a
/// shell can hydrate a stored `ReportParseResult` blob and hand it back in this shape.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(
        export,
        rename = "ReportParseResult",
        export_to = "ReportParseResult.ts"
    )
)]
#[serde(rename_all = "camelCase")]
pub struct ReportParseResultWire {
    #[serde(flatten)]
    pub result: ReportParseResult,
    pub meets_minimum_import_threshold: bool,
}

impl From<ReportParseResult> for ReportParseResultWire {
    fn from(result: ReportParseResult) -> Self {
        let meets_minimum_import_threshold = result.meets_minimum_import_threshold();
        Self {
            result,
            meets_minimum_import_threshold,
        }
    }
}

/// Parses a single Atlantis report using tolerant semantics.
///
/// This is the flat summary the wire contract has always exposed. It is now derived from the real
/// NewOrigins parser in [`report`], so the same input drives both this and the richer model that
/// [`report::parse_report_full`] returns.
#[must_use]
pub fn parse_report(source: &str) -> ReportParseResult {
    summarize(&report::parse_report_full(source))
}

/// The same flat summary, from a report that has already been parsed.
///
/// Split out from [`parse_report`] so that an import can have both shapes for one parse: the
/// summary is what gets stored and what the import rules are decided against, while the regions
/// that get remembered one by one come from the full model beside it.
#[must_use]
pub fn summarize(parsed: &report::ParsedReport) -> ReportParseResult {
    let turn_header = parsed
        .header
        .turn_number
        .zip(parsed.header.month.clone())
        .map(|(turn_number, season)| TurnHeader {
            turn_number,
            season,
        });

    // Only the reporting faction. This list is what `reject_import` treats as acceptable values for
    // the confirmed faction, so it must never include the foreign factions a report merely makes
    // visible: confirming under one of those would file the turn under someone else's faction.
    // Foreign factions are still available, on the units that belong to them.
    let detected_factions: Vec<FactionInfo> = match (
        parsed.header.faction_id.clone(),
        parsed.header.faction_name.clone(),
    ) {
        (Some(faction_id), Some(name)) => vec![FactionInfo { faction_id, name }],
        _ => Vec::new(),
    };

    let mut units = Vec::new();
    let mut inventories = Vec::new();
    for unit in parsed.units() {
        units.push(UnitSummary {
            unit_id: unit.unit_id.clone(),
            name: unit.name.clone(),
            region_id: unit.region_id.clone(),
        });

        for item in &unit.items {
            inventories.push(InventoryItem {
                unit_id: unit.unit_id.clone(),
                item: item.name.clone(),
                quantity: i32::try_from(item.amount).unwrap_or(i32::MAX),
            });
        }
    }

    let regions = parsed
        .regions
        .iter()
        .map(|region| RegionSummary {
            region_id: region.region_id.clone(),
            name: region.label(),
        })
        .collect();

    let message_summaries = parsed
        .header
        .errors
        .iter()
        .map(|text| MessageSummary {
            kind: "error".to_string(),
            source: "turn".to_string(),
            text: text.clone(),
        })
        .chain(parsed.header.events.iter().map(|text| MessageSummary {
            kind: "event".to_string(),
            source: "turn".to_string(),
            text: text.clone(),
        }))
        .collect();

    let mut warnings = Vec::new();
    if turn_header.is_none() {
        warnings.push(ParseWarning {
            code: "turn-header-missing".to_string(),
            section: "header".to_string(),
            message: "report has no recognisable turn date".to_string(),
            line_start: 1,
            line_end: 1,
            severity: WarningSeverity::Warning,
        });
    }

    ReportParseResult {
        turn_header,
        detected_factions,
        regions,
        units,
        inventories,
        message_summaries,
        warnings,
    }
}

/// Checks whether a parsed report may be imported under the confirmed faction.
///
/// Returns `None` when the import is admissible, and otherwise the reason to refuse it. Keeping
/// this here rather than in each adapter is what stops the desktop and the browser from accepting
/// different reports; the messages are part of the contract, so both platforms report the same
/// refusal for the same input.
#[must_use]
pub fn reject_import(parsed: &ReportParseResult, confirmed_faction_id: &str) -> Option<String> {
    if !parsed.meets_minimum_import_threshold() {
        return Some("parsed report did not meet minimum import threshold".to_string());
    }

    let faction_is_detected = parsed
        .detected_factions
        .iter()
        .any(|faction| faction.faction_id == confirmed_faction_id);
    if !faction_is_detected {
        return Some("confirmed faction does not exist in parsed report candidates".to_string());
    }

    if parsed.turn_header.is_none() {
        return Some("turn header missing from parsed report".to_string());
    }

    None
}

/// Checks whether a parsed report may be merged into the turn the viewer has open.
///
/// Deliberately not [`reject_import`]. That asks whether a report may be *filed under* a faction,
/// and it answers by looking in `detected_factions` - which holds only the reporting faction, on
/// purpose. An ally's report is never filed under the viewer, so asking `reject_import` about it
/// would refuse every merge there is. What matters here is different: that the report is worth
/// reading at all, that it says whose it is, and that it describes the same turn the viewer is
/// looking at. Same turn, because two reports for one turn describe the same moment and neither is
/// staler than the other - which is the whole reason a merge needs no arbitration by age.
///
/// A report that clears the threshold has already been found to name its faction, so the caller
/// can read the faction off it without checking again.
///
/// `viewer_faction_id` is whose map is being merged into, and it is here so that the refusal of a
/// faction's own report is decided once. Both shells used to decide it themselves, in the same
/// words, only because the core was never told (`ah-8z4y.3.2`).
#[must_use]
pub fn reject_merge(
    parsed: &ReportParseResult,
    viewer_turn_number: u32,
    viewer_faction_id: &str,
) -> Option<String> {
    if !parsed.meets_minimum_import_threshold() {
        return Some("parsed report did not meet minimum import threshold".to_string());
    }

    let Some(turn_header) = parsed.turn_header.as_ref() else {
        return Some("turn header missing from parsed report".to_string());
    };

    if turn_header.turn_number != viewer_turn_number {
        return Some(format!(
            "a report from turn {} cannot be merged into turn {viewer_turn_number}",
            turn_header.turn_number
        ));
    }

    // Refused before anything is written: a faction's own report is loaded, not merged, and merging
    // it would file its regions by a route that deliberately stores no turn.
    if parsed
        .detected_factions
        .first()
        .is_some_and(|faction| faction.faction_id == viewer_faction_id)
    {
        return Some("a faction's own report is loaded rather than merged".to_string());
    }

    None
}

/// Why a map export may not be added to the viewer's map, or `None` when it may.
///
/// Unlike [`reject_merge`] this allows the viewer's own faction and any turn: a map export carries
/// hexes rather than a turn, so neither rule has anything to say about it. What is left is what the
/// merge genuinely cannot do without. The shells refuse all three earlier with friendlier words;
/// this is the backstop that keeps the rule where both platforms read it.
#[must_use]
pub fn reject_map_export(parsed: &ReportParseResult) -> Option<String> {
    if parsed.detected_factions.is_empty() {
        return Some("a map export that does not name its faction cannot be added".to_string());
    }
    if parsed.turn_header.is_none() {
        return Some("a map export that does not name its turn cannot be added".to_string());
    }
    if parsed.regions.is_empty() {
        return Some("a map export with no hexes in it cannot be added".to_string());
    }

    None
}

/// Why a map exported by AtlaClient may not be added, or `None` when it may.
///
/// Deliberately shorter than [`reject_map_export`]: an AtlaClient map names no faction, and that is
/// normal rather than a fault, and recognition itself requires a stamp, so the turn is always
/// known. What is left is the one thing the merge cannot do without.
#[must_use]
pub fn reject_atlaclient_map(parsed: &ReportParseResult) -> Option<String> {
    if parsed.regions.is_empty() {
        return Some("the AtlaClient map has no hexes in it".to_string());
    }

    None
}

/// Whether this file is a map exported by Atlantis Little Helper ([`report::alh`]): hexes, and no
/// header naming a faction or a turn.
///
/// Judged on the parse rather than on a marker, because ALH writes none. Asked after our own
/// marker and AtlaClient's stamp, so a file carrying either is that instead. A file with no hexes
/// is not one - it is not a map of anything - and keeps the ordinary report refusal. The shell's
/// `isAlhMap` (`packages/shared/src/alhImport.ts`) asks the same of its own parse.
#[must_use]
pub fn is_alh_map(parsed: &ReportParseResult) -> bool {
    parsed.turn_header.is_none()
        && parsed.detected_factions.is_empty()
        && !parsed.regions.is_empty()
}

/// What a merge should do with one file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MergePlan {
    /// Why the file may not be merged at all.
    Refused(String),
    /// An ordinary allied report: every hex lands at the viewer's turn.
    AlliedReport,
    /// One of our own map exports: each hex lands at the turn `ages` records for it, or at
    /// `file_turn` when the file named no age for that hex.
    MapExport {
        file_turn: u32,
        ages: std::collections::BTreeMap<String, u32>,
    },
    /// A map exported by AtlaClient: merged exactly as a map export is, but it names no faction, so
    /// its provenance row is filed under [`report::atlaclient::ATLACLIENT_SOURCE_ID`].
    AtlaClientMap {
        file_turn: u32,
        ages: std::collections::BTreeMap<String, u32>,
    },
    /// A map exported by Atlantis Little Helper: merged as a map export whose every hex is turn 0,
    /// since the file says nothing of when it saw them, and filed under
    /// [`report::alh::ALH_SOURCE_ID`] because it names no faction.
    AlhMap,
}

/// Applies a merge plan to the sightings the viewer already holds.
///
/// The decision about which merge function to use belongs beside [`MergePlan`], so platform
/// adapters can persist one shared outcome without dispatching on the plan themselves.
///
/// # Errors
///
/// Returns the rejection carried by [`MergePlan::Refused`].
pub fn apply_merge_plan(
    plan: &MergePlan,
    existing: &[report::merge::StoredSighting],
    incoming: &report::ParsedReport,
    viewer_turn_number: u32,
) -> Result<report::merge::MergeOutcome, String> {
    match plan {
        MergePlan::Refused(rejection) => Err(rejection.clone()),
        MergePlan::AlliedReport => Ok(report::merge::merge_report_into_sightings(
            existing,
            incoming,
            viewer_turn_number,
        )),
        MergePlan::MapExport { file_turn, ages } | MergePlan::AtlaClientMap { file_turn, ages } => {
            Ok(report::merge::merge_map_export_into_sightings(
                existing, incoming, *file_turn, ages,
            ))
        }
        MergePlan::AlhMap => Ok(report::merge::merge_map_export_into_sightings(
            existing,
            incoming,
            0,
            &std::collections::BTreeMap::new(),
        )),
    }
}

/// The units a merge keeps on its record (`ah-oqxn`): every unit of an allied report, and none of
/// a map export's or an AtlaClient map's, which name no unit of a merged faction.
///
/// Beside [`apply_merge_plan`] for the same reason: both shells must keep the same units.
#[must_use]
pub fn units_for_merge_plan(
    plan: &MergePlan,
    incoming: &report::ParsedReport,
) -> Vec<report::model::ReportUnit> {
    match plan {
        MergePlan::AlliedReport => report::merge::merged_report_units(incoming),
        MergePlan::Refused(_)
        | MergePlan::MapExport { .. }
        | MergePlan::AtlaClientMap { .. }
        | MergePlan::AlhMap => Vec::new(),
    }
}

/// Who the hexes of a merge are filed under, when the file itself does not say.
///
/// An AtlaClient map names no faction — that is normal rather than a fault — so its provenance row
/// is filed under [`report::atlaclient::ATLACLIENT_SOURCE_ID`] and named after the turn it was
/// written on; an Atlantis Little Helper map names neither, and is filed under
/// [`report::alh::ALH_SOURCE_ID`]. `None` for every other plan, which means "read the ally from
/// the report" as before.
///
/// It lives here rather than in either adapter because both must file it the same way, and because
/// the reserved id is the one thing that keeps the row from being mistaken for a faction number.
#[must_use]
pub fn reserved_merge_identity(plan: &MergePlan) -> Option<(String, String)> {
    match plan {
        MergePlan::AtlaClientMap { file_turn, .. } => Some((
            report::atlaclient::ATLACLIENT_SOURCE_ID.to_string(),
            format!("AtlaClient, turn {file_turn}"),
        )),
        MergePlan::AlhMap => Some((
            report::alh::ALH_SOURCE_ID.to_string(),
            report::alh::ALH_SOURCE_NAME.to_string(),
        )),
        _ => None,
    }
}

/// Which of the three a file warrants.
///
/// The map-export test and the refusal rule that follows from it are decided here and nowhere else,
/// so the browser and the desktop cannot answer differently - and so both answers can be tested
/// without a JavaScript runtime.
#[must_use]
pub fn plan_merge(
    raw_report: &str,
    parsed: &ReportParseResult,
    viewer_turn_number: u32,
    viewer_faction_id: &str,
) -> MergePlan {
    if report::export::is_map_export(raw_report) {
        if let Some(rejection) = reject_map_export(parsed) {
            return MergePlan::Refused(rejection);
        }

        let file_turn = parsed
            .turn_header
            .as_ref()
            .map_or(viewer_turn_number, |header| header.turn_number);
        return MergePlan::MapExport {
            file_turn,
            ages: report::export::map_export_ages(raw_report, file_turn),
        };
    }

    // After our own marker, so a file carrying both is ours.
    if report::atlaclient::is_atlaclient_map(raw_report) {
        if let Some(rejection) = reject_atlaclient_map(parsed) {
            return MergePlan::Refused(rejection);
        }

        // Recognition required a stamp, and a stamp always carries the file's turn - so the
        // fallback here is unreachable rather than a default worth thinking about.
        let file_turn =
            report::atlaclient::atlaclient_file_turn(raw_report).unwrap_or(viewer_turn_number);
        return MergePlan::AtlaClientMap {
            file_turn,
            ages: report::atlaclient::atlaclient_ages(raw_report),
        };
    }

    // After both markers, and before the report rules, which would refuse it for naming no faction
    // (gh-2064).
    if is_alh_map(parsed) {
        return MergePlan::AlhMap;
    }

    match reject_merge(parsed, viewer_turn_number, viewer_faction_id) {
        Some(rejection) => MergePlan::Refused(rejection),
        None => MergePlan::AlliedReport,
    }
}

/// The parts of a stored turn import that decide whether re-importing changes anything.
///
/// Deliberately free of any storage concern so both the desktop SQLite layer and the browser
/// storage adapter can reach the same verdict.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedTurnSnapshot {
    pub raw_report: String,
    pub parsed_payload_json: String,
    pub warnings_payload_json: String,
}

/// How a candidate import compares against what is already stored for the same key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedTurnDiff {
    pub exists: bool,
    pub raw_changed: bool,
    pub parsed_changed: bool,
    pub warnings_changed: bool,
}

/// Borrowed view of a snapshot, so callers holding the payloads already need not copy them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImportedTurnSnapshotRef<'a> {
    pub raw_report: &'a str,
    pub parsed_payload_json: &'a str,
    pub warnings_payload_json: &'a str,
}

impl ImportedTurnSnapshot {
    #[must_use]
    pub fn as_ref(&self) -> ImportedTurnSnapshotRef<'_> {
        ImportedTurnSnapshotRef {
            raw_report: &self.raw_report,
            parsed_payload_json: &self.parsed_payload_json,
            warnings_payload_json: &self.warnings_payload_json,
        }
    }
}

/// Compares a candidate import against the stored one, if any.
///
/// A candidate with no stored counterpart reports `exists: false` and no changes, because there is
/// nothing to overwrite. This is what drives the overwrite confirmation, so desktop and web must
/// never disagree about it.
#[must_use]
pub fn diff_imported_turn(
    existing: Option<&ImportedTurnSnapshot>,
    candidate: &ImportedTurnSnapshot,
) -> ImportedTurnDiff {
    diff_imported_turn_fields(
        existing.map(ImportedTurnSnapshot::as_ref),
        candidate.as_ref(),
    )
}

/// Borrowing form of [`diff_imported_turn`], for callers that already hold the payloads.
#[must_use]
pub fn diff_imported_turn_fields(
    existing: Option<ImportedTurnSnapshotRef<'_>>,
    candidate: ImportedTurnSnapshotRef<'_>,
) -> ImportedTurnDiff {
    let Some(existing) = existing else {
        return ImportedTurnDiff {
            exists: false,
            raw_changed: false,
            parsed_changed: false,
            warnings_changed: false,
        };
    };

    ImportedTurnDiff {
        exists: true,
        raw_changed: existing.raw_report != candidate.raw_report,
        parsed_changed: existing.parsed_payload_json != candidate.parsed_payload_json,
        warnings_changed: existing.warnings_payload_json != candidate.warnings_payload_json,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TURN_71: &str = atlantis_hud_fixtures::G7_F95_T71.text;

    // --- the widened validation contract ----------------------------------------------------

    const MINI_ORDERS_REPORT: &str = concat!(
        "Atlantis Report For:\n",
        "Crimson Tide (17) (Magic 5)\n",
        "March, Year 1\n",
        "\n",
        "plain (12,34) in Coast of Dawn, 1200 peasants (humans), $500.\n",
        "------------------------------------------------------------\n",
        "  Wages: $12.0 (Max: $300).\n",
        "\n",
        "* Guard Patrol (100), Crimson Tide (17), behind, 10 humans [HUMN], 40 silver [SILV].\n",
    );

    /// A turn checked with `unit-does-nothing` off.
    ///
    /// These fixtures give unit 100 a single GIVE line to raise one semantic finding; on the real
    /// default that unit also has no order that spends its month, which is true but is not what
    /// they are asserting. `orders::semantics` owns that check's own tests.
    fn turn(orders: &str) -> OrderValidationResult {
        let parsed = report::parse_report_full(MINI_ORDERS_REPORT);
        let mut options = OrderCheckOptions::default();
        options.disabled.insert("unit-does-nothing".to_string());
        validate_turn(orders, None, Some(&parsed), options)
    }

    /// The whole point of widening the call: one list, syntax and semantics together, so the panel
    /// has one place to look and one count to show.
    #[test]
    fn one_call_returns_both_the_syntax_and_the_semantic_problems() {
        // Unit 0 is GIVE's discard target (`Party::Discard`), not a missing unit - chosen here so
        // this stays a test about the syntax/semantic combination and not also about
        // `give-target-not-here`, which `orders::semantics` covers on its own.
        let result = turn("unit 100\nFLY 1 2\nGIVE 0 100 SILV\n");

        assert_eq!(
            result
                .diagnostics
                .iter()
                .map(|diagnostic| diagnostic.code.as_str())
                .collect::<Vec<_>>(),
            vec!["unknown-command", "not-enough-silver"]
        );
    }

    #[test]
    fn a_semantic_finding_is_a_warning_and_never_blocks_the_export() {
        let result = turn("unit 100\nGIVE 0 100 SILV\n");

        assert_eq!(result.diagnostics.len(), 1, "{:?}", result.diagnostics);
        assert_eq!(
            result.diagnostics[0].severity,
            OrderDiagnosticSeverity::Warning
        );
        assert!(
            !result.is_blocking(),
            "a bad turn is still an exportable one"
        );
    }

    /// A syntax error still blocks, because the server refuses the file over it. That is the whole
    /// distinction the severity carries.
    #[test]
    fn a_syntax_error_still_blocks_the_export() {
        assert!(turn("unit 100\nFLY 1 2\n").is_blocking());
    }

    #[test]
    fn a_semantic_finding_carries_the_hex_and_the_unit_it_belongs_to() {
        let diagnostic = turn("unit 100\nGIVE 0 100 SILV\n").diagnostics.remove(0);

        assert_eq!(diagnostic.region_id.as_deref(), Some("1:12,34"));
        assert_eq!(diagnostic.unit_id.as_deref(), Some("100"));
        assert_eq!(diagnostic.line_start, Some(2));
    }

    /// "Nobody is guarding this hex" is the hex's problem and sits on no line at all, which is why
    /// the anchors had to become optional rather than be faked.
    #[test]
    fn a_finding_that_belongs_to_no_line_carries_none_rather_than_a_pretend_one() {
        let options = OrderCheckOptions {
            disabled: std::collections::BTreeSet::new(),
            ..OrderCheckOptions::default()
        };
        let parsed = report::parse_report_full(MINI_ORDERS_REPORT);
        let result = validate_turn("unit 100\n@work\n", None, Some(&parsed), options);

        assert_eq!(
            result
                .diagnostics
                .iter()
                .map(|diagnostic| diagnostic.code.as_str())
                .collect::<Vec<_>>(),
            vec!["hex-unguarded"]
        );
        assert_eq!(result.diagnostics[0].line_start, None);
        assert_eq!(result.diagnostics[0].column_start, None);
        assert_eq!(result.diagnostics[0].unit_id, None);
        assert_eq!(result.diagnostics[0].region_id.as_deref(), Some("1:12,34"));
    }

    /// A syntax diagnostic knows its line and always did; widening the type must not have quietly
    /// cost it that.
    #[test]
    fn a_syntax_diagnostic_still_knows_exactly_where_it_is() {
        let diagnostic = turn("unit 100\nGIVE 4573 swords\n").diagnostics.remove(0);

        assert_eq!(diagnostic.code, "bad-argument");
        assert_eq!(diagnostic.line_start, Some(2));
        assert_eq!(
            (diagnostic.column_start, diagnostic.column_end),
            (Some(10), Some(16))
        );
        assert_eq!(
            diagnostic.region_id, None,
            "a misspelling belongs to no hex"
        );
    }

    /// Before a report is imported the panel still validates what is being typed. Without one, the
    /// answer must be exactly what it was before this feature existed.
    #[test]
    fn without_a_report_validation_is_the_syntax_check_it_always_was() {
        let with_none = validate_turn(
            "unit 100\nFLY 1 2\nGIVE 7 100 SILV\n",
            None,
            None,
            OrderCheckOptions::default(),
        );

        assert_eq!(
            with_none,
            validate_orders("unit 100\nFLY 1 2\nGIVE 7 100 SILV\n", None)
        );
    }

    /// A report the parser could make nothing of holds no regions, so there is nothing to check
    /// against and nothing is said. The player's orders are not at fault for a bad file.
    #[test]
    fn a_report_with_nothing_in_it_produces_no_semantic_findings() {
        let parsed = report::parse_report_full("no report here at all");
        let result = validate_turn(
            "unit 100\nGIVE 7 100 SILV\n",
            None,
            Some(&parsed),
            OrderCheckOptions::default(),
        );

        assert_eq!(result.diagnostics, vec![]);
    }

    /// What the summary carries, asserted against the report rather than against itself.
    ///
    /// Comparing `summarize(&parse_report_full(x))` with `parse_report(x)` would prove nothing:
    /// the second is now defined as the first, so the two sides are the same expression and the
    /// parser being deterministic is all it could ever show.
    #[test]
    fn the_summary_carries_the_turn_the_faction_and_what_it_saw() {
        let summary = summarize(&report::parse_report_full(TURN_71));

        assert_eq!(
            summary.turn_header,
            Some(TurnHeader {
                turn_number: 72,
                season: "December".to_string(),
            })
        );
        assert_eq!(summary.detected_factions.len(), 1, "only the reporting one");
        assert_eq!(summary.detected_factions[0].faction_id, "95");
        assert_eq!(summary.regions.len(), 11);
        assert!(summary.units.len() > 400);
        assert!(summary.meets_minimum_import_threshold());
    }

    /// The warning branch, which a report that parses cleanly never reaches.
    #[test]
    fn a_report_with_no_turn_header_is_summarized_as_one_and_says_so() {
        let summary = summarize(&report::parse_report_full("Lonely (1) Report\n"));

        assert_eq!(summary.turn_header, None);
        assert!(
            summary
                .warnings
                .iter()
                .any(|warning| warning.code == "turn-header-missing"),
            "warnings were: {:?}",
            summary.warnings
        );
        assert!(!summary.meets_minimum_import_threshold());
    }

    fn snapshot(raw: &str, parsed: &str, warnings: &str) -> ImportedTurnSnapshot {
        ImportedTurnSnapshot {
            raw_report: raw.to_string(),
            parsed_payload_json: parsed.to_string(),
            warnings_payload_json: warnings.to_string(),
        }
    }

    /// These structs cross the WebAssembly boundary into TypeScript, which expects camelCase.
    /// A nested struct does not inherit its parent's `rename_all`, so the casing is pinned here:
    /// getting it wrong silently hands the browser fields it cannot read.
    #[test]
    fn wire_shapes_are_camel_case() {
        let snapshot = serde_json::to_string(&snapshot("raw", "parsed", "warnings"))
            .expect("snapshot should serialize");
        assert_eq!(
            snapshot,
            r#"{"rawReport":"raw","parsedPayloadJson":"parsed","warningsPayloadJson":"warnings"}"#
        );

        let diff = serde_json::to_string(&diff_imported_turn(None, &snapshot_default()))
            .expect("diff should serialize");
        assert_eq!(
            diff,
            r#"{"exists":false,"rawChanged":false,"parsedChanged":false,"warningsChanged":false}"#
        );
    }

    fn snapshot_default() -> ImportedTurnSnapshot {
        snapshot("raw", "parsed", "warnings")
    }

    /// A small but genuine NewOrigins report, used wherever a test needs one inline.
    const MINI_REPORT: &str = concat!(
        "Atlantis Report For:\n",
        "Crimson Tide (17) (Magic 5)\n",
        "March, Year 1\n",
        "\n",
        "Atlantis Engine Version: 5.2.5 (beta)\n",
        "NewOrigins, Version: 3.0.0 (beta)\n",
        "\n",
        "Errors during turn:\n",
        "Unit (100): STUDY: Not enough funds.\n",
        "\n",
        "Unclaimed silver: 40.\n",
        "\n",
        "plain (12,34) in Coast of Dawn, contains Dawnhaven [town], 1200 peasants (humans), $500.\n",
        "------------------------------------------------------------\n",
        "  Wages: $12.0 (Max: $300).\n",
        "  Products: 10 grain [GRAI].\n",
        "\n",
        "Exits:\n",
        "  North : forest (12,32) in Forest of Whispers.\n",
        "\n",
        "* Guard Patrol (100), Crimson Tide (17), behind, 10 humans [HUMN].\n",
        "\n",
        "forest (12,32) in Forest of Whispers, 800 peasants (humans), $200.\n",
        "------------------------------------------------------------\n",
        "  Wages: $10.0 (Max: $200).\n",
        "\n",
        "* Ranger Squad (200), Crimson Tide (17), behind, 5 humans [HUMN].\n",
    );

    #[test]
    fn admissible_import_is_not_rejected() {
        assert_eq!(reject_import(&parse_report(MINI_REPORT), "17"), None);
    }

    #[test]
    fn import_below_the_viability_threshold_is_rejected() {
        let rejection = reject_import(&parse_report("no report here at all"), "17");
        assert_eq!(
            rejection.as_deref(),
            Some("parsed report did not meet minimum import threshold")
        );
    }

    #[test]
    fn a_faction_that_merely_appears_in_the_report_is_not_a_candidate() {
        // A report shows foreign units, and their factions are visible on those units. Confirming
        // an import under one of them would file the turn under someone else's faction, so only the
        // reporting faction is ever a candidate.
        let with_neighbour = MINI_REPORT.replace(
            "* Ranger Squad (200), Crimson Tide (17), behind, 5 humans [HUMN].",
            "- Watcher (900), Distant Drummer (15), avoiding, behind, 1 human [HUMN].",
        );

        let parsed = parse_report(&with_neighbour);
        assert_eq!(
            parsed
                .detected_factions
                .iter()
                .map(|faction| faction.faction_id.as_str())
                .collect::<Vec<_>>(),
            vec!["17"],
            "the neighbour is visible but is not a candidate"
        );

        // The neighbour is still reachable, on the unit that belongs to it.
        assert!(parsed.units.iter().any(|unit| unit.unit_id == "900"));

        assert_eq!(
            reject_import(&parsed, "15").as_deref(),
            Some("confirmed faction does not exist in parsed report candidates")
        );
    }

    #[test]
    fn import_under_an_undetected_faction_is_rejected() {
        let rejection = reject_import(&parse_report(MINI_REPORT), "99");
        assert_eq!(
            rejection.as_deref(),
            Some("confirmed faction does not exist in parsed report candidates")
        );
    }

    /// The mini report is March, Year 1, which the header module numbers turn 3.
    #[test]
    fn only_an_allied_report_contributes_units() {
        let report = report::parse_report_full(MINI_REPORT);

        let allied: Vec<String> = units_for_merge_plan(&MergePlan::AlliedReport, &report)
            .into_iter()
            .map(|unit| unit.unit_id)
            .collect();
        assert_eq!(allied, vec!["100".to_owned(), "200".to_owned()]);

        let export = MergePlan::MapExport {
            file_turn: 3,
            ages: std::collections::BTreeMap::new(),
        };
        assert!(units_for_merge_plan(&export, &report).is_empty());
        assert!(units_for_merge_plan(&MergePlan::Refused("no".to_owned()), &report).is_empty());
    }

    #[test]
    fn a_report_for_the_turn_on_screen_may_be_merged() {
        assert_eq!(reject_merge(&parse_report(MINI_REPORT), 3, "99"), None);
    }

    #[test]
    fn a_report_from_another_turn_cannot_be_merged() {
        let rejection = reject_merge(&parse_report(MINI_REPORT), 71, "99");
        assert_eq!(
            rejection.as_deref(),
            Some("a report from turn 3 cannot be merged into turn 71"),
            "the refusal names both turns, because the player has to know which file to find"
        );
    }

    #[test]
    fn a_merge_below_the_viability_threshold_is_rejected() {
        let rejection = reject_merge(&parse_report("no report here at all"), 2, "99");
        assert_eq!(
            rejection.as_deref(),
            Some("parsed report did not meet minimum import threshold")
        );
    }

    /// Rule D, and the wording is the assertion: this reaches a player.
    ///
    /// Decided here rather than in each shell because both shells were deciding it, in the same
    /// words, and the core was simply never told whose map was being merged into (`ah-8z4y.3.2`).
    #[test]
    fn a_report_from_the_viewers_own_faction_is_rejected() {
        let rejection = reject_merge(&parse_report(MINI_REPORT), 3, "17");

        assert_eq!(
            rejection.as_deref(),
            Some("a faction's own report is loaded rather than merged")
        );
    }

    /// The trap this function exists to avoid: `detected_factions` holds only the reporting
    /// faction, so deciding a merge with [`reject_import`] would refuse every ally there is.
    #[test]
    fn a_merge_is_not_refused_for_belonging_to_the_wrong_faction() {
        let parsed = parse_report(MINI_REPORT);

        assert_eq!(reject_merge(&parsed, 3, "99"), None);
        assert!(
            reject_import(&parsed, "95").is_some(),
            "the same report filed under the viewer would be refused"
        );
    }

    #[test]
    fn diff_reports_no_conflict_when_nothing_is_stored() {
        let candidate = snapshot("raw", "parsed", "warnings");

        assert_eq!(
            diff_imported_turn(None, &candidate),
            ImportedTurnDiff {
                exists: false,
                raw_changed: false,
                parsed_changed: false,
                warnings_changed: false,
            }
        );
    }

    #[test]
    fn diff_reports_existing_but_unchanged_for_an_identical_reimport() {
        let stored = snapshot("raw", "parsed", "warnings");
        let candidate = stored.clone();

        assert_eq!(
            diff_imported_turn(Some(&stored), &candidate),
            ImportedTurnDiff {
                exists: true,
                raw_changed: false,
                parsed_changed: false,
                warnings_changed: false,
            }
        );
    }

    #[test]
    fn diff_flags_each_payload_independently() {
        let stored = snapshot("raw", "parsed", "warnings");

        let raw_only = diff_imported_turn(Some(&stored), &snapshot("other", "parsed", "warnings"));
        assert!(raw_only.raw_changed && !raw_only.parsed_changed && !raw_only.warnings_changed);

        let parsed_only = diff_imported_turn(Some(&stored), &snapshot("raw", "other", "warnings"));
        assert!(!parsed_only.raw_changed && parsed_only.parsed_changed);

        let warnings_only = diff_imported_turn(Some(&stored), &snapshot("raw", "parsed", "other"));
        assert!(!warnings_only.parsed_changed && warnings_only.warnings_changed);
    }

    #[test]
    fn engine_info_uses_stable_identifier() {
        assert_eq!(engine_info().id, "atlantis");
    }

    #[test]
    fn engine_info_exposes_expected_metadata() {
        assert_eq!(
            engine_info(),
            EngineInfo {
                id: "atlantis".to_string(),
                name: "Atlantis PBEM".to_string(),
                ruleset_version: "4.0".to_string(),
                max_faction_count: 128,
            }
        );
    }

    /// `EngineInfo` crosses to a shell like every other wire type does: camelCase (ah-164.1).
    #[test]
    fn engine_info_serializes_camel_case() {
        let value = serde_json::to_value(engine_info()).expect("engine info should serialize");
        assert_eq!(value["rulesetVersion"], "4.0");
        assert_eq!(value["maxFactionCount"], 128);
        assert!(value.get("ruleset_version").is_none());
        assert!(value.get("max_faction_count").is_none());
    }

    /// The tolerant-parse family used to be the one corner of the wire contract that stayed
    /// snake_case while every shell-facing DTO camelCased it by hand (ah-164.1). This pins the
    /// new contract: the type itself serializes camel, and a stored snake_case blob (every row
    /// written before this bead) still deserializes through the alias.
    #[test]
    fn the_parse_result_serializes_camel_case_and_still_reads_snake_case() {
        let parsed = parse_report("garbage\n");

        let value = serde_json::to_value(&parsed).expect("parse result should serialize");
        assert!(value.get("turnHeader").is_some());
        assert!(value.get("detectedFactions").is_some());
        assert!(value.get("messageSummaries").is_some());
        assert!(value.get("turn_header").is_none());

        let warning = &value["warnings"][0];
        assert!(warning.get("lineStart").is_some());
        assert!(warning.get("line_start").is_none());
        assert_eq!(warning["severity"], "warning");

        let legacy = r#"{"turn_header":{"turn_number":12,"season":"Spring"},"detected_factions":[],"regions":[],"units":[],"inventories":[],"message_summaries":[],"warnings":[{"code":"c","section":"s","message":"m","line_start":1,"line_end":1,"severity":"Warning"}]}"#;
        let restored: ReportParseResult =
            serde_json::from_str(legacy).expect("legacy snake_case blob should still deserialize");
        assert_eq!(restored.turn_header.unwrap().turn_number, 12);
        assert_eq!(restored.warnings[0].severity, WarningSeverity::Warning);
    }

    /// The wire wrapper is the one shape both shells now hand to their consumer: the parse result
    /// flattened alongside the threshold flag both DTOs used to compute separately (ah-164.1).
    #[test]
    fn the_wire_shape_is_flat_camel_case_with_the_threshold_flag() {
        let wire = ReportParseResultWire::from(parse_report("garbage\n"));

        let value = serde_json::to_value(&wire).expect("wire shape should serialize");
        assert!(value.get("turnHeader").is_some());
        assert_eq!(value["meetsMinimumImportThreshold"], false);
        assert!(
            value.get("result").is_none(),
            "the wrapper must be flat, not nested under `result`"
        );

        let round_tripped: ReportParseResultWire =
            serde_json::from_value(value).expect("wire shape should round-trip");
        assert!(!round_tripped.meets_minimum_import_threshold);
    }

    #[test]
    fn parse_report_extracts_major_sections_from_valid_report() {
        let parsed = parse_report(MINI_REPORT);

        assert_eq!(
            parsed.turn_header,
            Some(TurnHeader {
                turn_number: 3,
                season: "March".to_string(),
            })
        );
        assert_eq!(
            parsed.detected_factions,
            vec![FactionInfo {
                faction_id: "17".to_string(),
                name: "Crimson Tide".to_string(),
            }]
        );
        assert_eq!(
            parsed.regions,
            vec![
                RegionSummary {
                    region_id: "1:12,34".to_string(),
                    name: "plain (12,34) in Coast of Dawn".to_string(),
                },
                RegionSummary {
                    region_id: "1:12,32".to_string(),
                    name: "forest (12,32) in Forest of Whispers".to_string(),
                },
            ]
        );
        assert_eq!(
            parsed.units,
            vec![
                UnitSummary {
                    unit_id: "100".to_string(),
                    name: "Guard Patrol".to_string(),
                    region_id: "1:12,34".to_string(),
                },
                UnitSummary {
                    unit_id: "200".to_string(),
                    name: "Ranger Squad".to_string(),
                    region_id: "1:12,32".to_string(),
                },
            ]
        );
        assert_eq!(
            parsed.inventories,
            vec![
                InventoryItem {
                    unit_id: "100".to_string(),
                    item: "humans".to_string(),
                    quantity: 10,
                },
                InventoryItem {
                    unit_id: "200".to_string(),
                    item: "humans".to_string(),
                    quantity: 5,
                },
            ]
        );
        assert_eq!(parsed.message_summaries.len(), 1, "one turn error");
        assert_eq!(parsed.message_summaries[0].kind, "error");
        assert!(parsed.warnings.is_empty());
        assert!(parsed.meets_minimum_import_threshold());
    }

    #[test]
    fn parse_report_warns_but_keeps_partial_results_when_the_date_is_unreadable() {
        // The preamble is damaged, but the region blocks are intact and must survive.
        let damaged = MINI_REPORT.replace("March, Year 1", "Sometime, Whenever");
        let parsed = parse_report(&damaged);

        assert_eq!(parsed.turn_header, None);
        assert_eq!(
            parsed
                .warnings
                .iter()
                .map(|w| w.code.as_str())
                .collect::<Vec<_>>(),
            vec!["turn-header-missing"]
        );
        assert_eq!(parsed.regions.len(), 2, "regions still parse");
        assert_eq!(parsed.units.len(), 2, "units still parse");
        // Without a turn the import is not viable, which is the tolerant contract working.
        assert!(!parsed.meets_minimum_import_threshold());
    }

    /// A map export of the mini report's own map, at turn 71, from faction 17.
    fn mini_map_export() -> String {
        use crate::report::export::{export_map, MapExportRequest};
        use crate::report::write::ExportContent;

        export_map(
            &report::parse_report_full(MINI_REPORT),
            &[],
            &MapExportRequest {
                level: 1,
                from_x: -1000,
                from_y: -1000,
                to_x: 1000,
                to_y: 1000,
                content: ExportContent::default(),
            },
        )
    }

    /// Neither of `reject_merge`'s two rules has anything to say about a map export: it carries
    /// hexes rather than a turn, and sharing your own map back to yourself is the ordinary case.
    #[test]
    fn a_map_export_from_the_viewers_own_faction_may_be_added() {
        let parsed = parse_report(&mini_map_export());

        assert_eq!(reject_map_export(&parsed), None);
        assert!(
            reject_merge(&parsed, 2, "17").is_some(),
            "the same file as a report would be refused"
        );
    }

    #[test]
    fn a_map_export_from_another_turn_may_be_added() {
        let parsed = parse_report(&mini_map_export());

        assert_eq!(reject_map_export(&parsed), None);
        assert!(
            reject_merge(&parsed, 71, "99").is_some(),
            "the same file as a report would be refused"
        );
    }

    #[test]
    fn a_map_export_with_no_hexes_is_refused() {
        let rejection = reject_map_export(&parse_report(
            "; Map export from Atlantis HUD\n\nAtlantis Report For:\nCrimson Tide (17) (Magic 5)\nMarch, Year 1\n\n",
        ));

        assert_eq!(
            rejection.as_deref(),
            Some("a map export with no hexes in it cannot be added")
        );
    }

    #[test]
    fn a_map_export_that_names_no_faction_is_refused() {
        let rejection = reject_map_export(&parse_report(
            "; Map export from Atlantis HUD\n\nMarch, Year 1\n\nplain (12,34) in Coast of Dawn, 1200 peasants (humans), $500.\n",
        ));

        assert_eq!(
            rejection.as_deref(),
            Some("a map export that does not name its faction cannot be added")
        );
    }

    #[test]
    fn a_map_export_that_names_no_turn_is_refused() {
        let rejection = reject_map_export(&parse_report(
            "; Map export from Atlantis HUD\n\nAtlantis Report For:\nCrimson Tide (17) (Magic 5)\n\nplain (12,34) in Coast of Dawn, 1200 peasants (humans), $500.\n",
        ));

        assert_eq!(
            rejection.as_deref(),
            Some("a map export that does not name its turn cannot be added")
        );
    }

    #[test]
    fn an_allied_report_is_planned_as_a_report() {
        assert_eq!(
            plan_merge(MINI_REPORT, &parse_report(MINI_REPORT), 3, "99"),
            MergePlan::AlliedReport
        );
    }

    #[test]
    fn an_own_faction_report_that_is_not_a_map_export_is_still_refused() {
        assert_eq!(
            plan_merge(MINI_REPORT, &parse_report(MINI_REPORT), 3, "17"),
            MergePlan::Refused("a faction's own report is loaded rather than merged".to_string())
        );
    }

    #[test]
    fn a_map_export_is_planned_with_its_own_ages() {
        use crate::movement::graph::RememberedRegion;
        use crate::report::export::{export_map, MapExportRequest};
        use crate::report::write::ExportContent;

        let remembered = vec![RememberedRegion {
            region: report::parse_report_full("forest (99,99) in Elsewhere.\n")
                .regions
                .into_iter()
                .next()
                .expect("fixture region"),
            last_seen_turn: 1,
        }];
        let text = export_map(
            &report::parse_report_full(MINI_REPORT),
            &remembered,
            &MapExportRequest {
                level: 1,
                from_x: -1000,
                from_y: -1000,
                to_x: 1000,
                to_y: 1000,
                content: ExportContent::default(),
            },
        );

        let MergePlan::MapExport { file_turn, ages } =
            plan_merge(&text, &parse_report(&text), 71, "17")
        else {
            panic!("a map export should be planned as one");
        };

        assert_eq!(file_turn, 3, "the turn the file itself names");
        assert_eq!(ages.get("1:99,99"), Some(&1));
        assert_eq!(
            ages.get("1:12,34"),
            None,
            "a hex from the export's own turn carries no age"
        );
    }

    #[test]
    fn an_atlaclient_map_is_planned_as_one() {
        let text = atlantis_hud_fixtures::ATLACLIENT_T16.text;

        let MergePlan::AtlaClientMap { file_turn, ages } =
            plan_merge(text, &parse_report(text), 71, "95")
        else {
            panic!("an AtlaClient map should be planned as one");
        };

        assert_eq!(file_turn, 16);
        assert_eq!(ages, report::atlaclient::atlaclient_ages(text));
    }

    #[test]
    fn an_atlaclient_map_is_filed_under_the_reserved_source() {
        let text = atlantis_hud_fixtures::ATLACLIENT_T16.text;
        let plan = plan_merge(text, &parse_report(text), 71, "95");

        assert_eq!(
            reserved_merge_identity(&plan),
            Some(("atlaclient".to_string(), "AtlaClient, turn 16".to_string()))
        );
        assert_eq!(
            reserved_merge_identity(&MergePlan::AlliedReport),
            None,
            "an ordinary merge reads its identity from the report"
        );
    }

    #[test]
    fn an_atlaclient_map_with_no_hexes_is_refused() {
        let text = "------------------------;16\n";

        assert_eq!(
            plan_merge(text, &parse_report(text), 71, "95"),
            MergePlan::Refused("the AtlaClient map has no hexes in it".to_string())
        );
    }

    /// gh-2064: a map exported by Atlantis Little Helper names no faction and no turn, and was
    /// refused as a report. It is added instead, every hex as turn 0 - it does not say when it
    /// saw them - and filed under a reserved source, as an AtlaClient map is.
    #[test]
    fn an_alh_map_is_added_with_every_hex_at_turn_zero() {
        let lf = atlantis_hud_fixtures::ALH_EXPORT;
        // ALH is a Windows program, so a real export may arrive with CRLF line endings.
        let crlf = lf.replace('\n', "\r\n");

        for text in [lf, crlf.as_str()] {
            let incoming = report::parse_report_full(text);
            let plan = plan_merge(text, &summarize(&incoming), 72, "95");

            assert_eq!(
                reserved_merge_identity(&plan),
                Some(("alh".to_string(), "Atlantis Little Helper".to_string())),
                "planned as {plan:?}"
            );
            let outcome = apply_merge_plan(&plan, &[], &incoming, 72)
                .expect("an ALH map can be added to the viewer's map");
            assert_eq!(
                outcome
                    .sightings
                    .iter()
                    .map(|sighting| (sighting.region_id.as_str(), sighting.last_seen_turn))
                    .collect::<Vec<_>>(),
                vec![("1:10,50", 0), ("1:26,52", 0)]
            );
            assert!(
                units_for_merge_plan(&plan, &incoming).is_empty(),
                "a map names no unit of a merged faction"
            );
        }
    }

    /// The workaround the reporter used before (gh-2064): a header added by hand makes the file a
    /// report, and the report rules still apply to it - another faction's, at the viewer's turn,
    /// merges as an allied report, as it did before.
    #[test]
    fn an_alh_map_with_a_hand_added_header_is_merged_as_a_report() {
        let text = format!(
            "Atlantis Report For:\nArchon Dominion (53)\nDecember, Year 6\n\n{}",
            atlantis_hud_fixtures::ALH_EXPORT
        );
        let incoming = report::parse_report_full(&text);

        assert_eq!(
            plan_merge(&text, &summarize(&incoming), 72, "95"),
            MergePlan::AlliedReport
        );
    }

    #[test]
    fn a_file_with_no_header_and_no_hexes_is_not_an_alh_map() {
        let text = "this is not a report";

        assert_eq!(
            plan_merge(text, &parse_report(text), 72, "95"),
            MergePlan::Refused("parsed report did not meet minimum import threshold".to_string())
        );
    }

    #[test]
    fn apply_merge_plan_dispatches_each_plan_variant() {
        let report = report::parse_report_full(MINI_REPORT);
        let existing = [];
        let ages = std::collections::BTreeMap::from([
            ("1:12,34".to_string(), 4),
            ("1:12,32".to_string(), 6),
        ]);

        let allied = apply_merge_plan(&MergePlan::AlliedReport, &existing, &report, 71)
            .expect("an allied report can be merged");
        assert_eq!(
            allied
                .sightings
                .iter()
                .map(|sighting| sighting.last_seen_turn)
                .collect::<Vec<_>>(),
            vec![71, 71]
        );

        let map_export = apply_merge_plan(
            &MergePlan::MapExport {
                file_turn: 16,
                ages: ages.clone(),
            },
            &existing,
            &report,
            71,
        )
        .expect("a map export can be merged");
        assert_eq!(
            map_export
                .sightings
                .iter()
                .map(|sighting| sighting.last_seen_turn)
                .collect::<Vec<_>>(),
            vec![4, 6]
        );

        let atlaclient_map = apply_merge_plan(
            &MergePlan::AtlaClientMap {
                file_turn: 16,
                ages,
            },
            &existing,
            &report,
            71,
        )
        .expect("an AtlaClient map can be merged");
        assert_eq!(atlaclient_map, map_export);
    }

    #[test]
    fn apply_merge_plan_returns_refusal_reason() {
        let refusal = MergePlan::Refused("cannot merge this report".to_string());

        assert_eq!(
            apply_merge_plan(&refusal, &[], &report::parse_report_full(MINI_REPORT), 71,),
            Err("cannot merge this report".to_string())
        );
    }

    #[test]
    fn our_own_map_export_is_still_a_map_export() {
        use crate::report::export::{export_map, MapExportRequest};
        use crate::report::write::ExportContent;

        let text = export_map(
            &report::parse_report_full(MINI_REPORT),
            &[],
            &MapExportRequest {
                level: 1,
                from_x: -1000,
                from_y: -1000,
                to_x: 1000,
                to_y: 1000,
                content: ExportContent::default(),
            },
        );

        assert!(
            matches!(
                plan_merge(&text, &parse_report(&text), 71, "95"),
                MergePlan::MapExport { .. }
            ),
            "our own marker is tested first, so a file carrying both is ours"
        );
    }
}
