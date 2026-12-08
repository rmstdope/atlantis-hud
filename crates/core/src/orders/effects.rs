//! What this month's orders make of the units the report described.
//!
//! The report says where every unit stands today; the orders document says what each one has been
//! told to do. This module applies the orders that change how a unit *reads* - its name, its
//! flags, what it carries, where it sits and where it is going - so the interface can show the
//! coming month instead of the past one. Orders whose outcome depends on the game's own dice or on
//! other factions (taxing, studying, production, combat) are left alone: showing a guess as fact
//! is worse than showing the report.
//!
//! The governing policy is the validator's own **accept on doubt**: an order that cannot be read,
//! or whose target cannot be found, changes nothing rather than changing something wrong.

use std::borrow::Cow;
use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::cache::ReportCache;
use crate::movement::rules::Ruleset;
use crate::orders::item_change_log::Stock;
use crate::orders::items::item_named;
use crate::orders::standing::{BoardingOrder, HexStandings, Leaver};
use crate::orders::transfers::{
    in_report_order, report_order, report_ranks, PendingTransfer, Placement,
};
use crate::report::composition;
use crate::report::flags::FlagChange;
use crate::report::model::{level_for_points, ReportUnit, Skill, UnitMovementStatus};

/// Atlantis' currency tag. `data/items`: `silver [SILV], weight 0`.
const SILVER_TAG: &str = "SILV";

/// Everything but silver, in the order given. Silver is answered for by the SILVER column alone
/// (`ah-6m7b.5.1`), so the ITEMS cell's projection marker is blind to it.
fn without_silver(
    items: &[crate::report::model::ItemAmount],
) -> Vec<&crate::report::model::ItemAmount> {
    items
        .iter()
        .filter(|item| !item.tag.eq_ignore_ascii_case(SILVER_TAG))
        .collect()
}

/// Where a previewed unit stands relative to the hex its row sits in.
///
/// Only that: whether this month's `FORM` creates the unit, and whether `rules/form` dissolves it,
/// are two further facts a row can carry alongside any of these - see [`UnitPreview::formed`] and
/// [`UnitPreview::dissolving`]. They used to be arms of this enum, which made a formed unit that
/// also walks away inexpressible (`ah-4hux`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum UnitPreviewStatus {
    /// Still in this hex next month.
    Present,
    /// Ordered out of this hex.
    Departing,
    /// Ordered into this hex from somewhere else.
    Arriving,
}

/// One field the orders change, with what the report said before.
///
/// The original travels with the change so the interface can show "was: ..." without diffing
/// anything itself. It is a display string rather than a typed value because that is all a tooltip
/// needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct FieldChange {
    /// The `ReportUnit` field, in its wire spelling: `name`, `onGuard`, `flags`, `items`, `skills`,
    /// `men`, `description`, `structureId`, `movement`.
    pub field: String,
    pub original: String,
    /// The order this change is attributed to, rendered as the game spells it - `ENTER 12`,
    /// `LEAVE`, `MOVE OUT`, `MOVE N NE`. Absent when no single order accounts for the change,
    /// which is every field but `structureId` today.
    //
    // `skip_serializing_if` is load-bearing and not tidying: the TypeScript this type generates
    // says `cause?: string`, a key that may be absent and is never `null`, and only the skip makes
    // that true of the wire - `ts(optional)` alone would leave the type saying one thing and the
    // serializer writing another. `an_unattributed_change_writes_no_cause_key` holds it. Kept out
    // of the doc comment on purpose: it is about this boundary, not about the field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub cause: Option<String>,
}

/// One unit as the orders leave it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct UnitPreview {
    /// The full predicted state, so the row renders exactly like a reported one.
    pub unit: ReportUnit,
    pub status: UnitPreviewStatus,
    pub changes: Vec<FieldChange>,
    /// Where an arriving unit set out from.
    pub arriving_from: Option<String>,
    /// Where a departing unit ends the month, when the trace can say.
    pub departing_to: Option<String>,
    /// The fleet carrying this unit away, as `<name> [<id>]`, when it is departing because the ship
    /// it stands in is. Never set on an arriving row: an arrival says only where it came from.
    pub aboard: Option<String>,
    /// This unit's orders whose effect on its items could not be counted, verbatim, in document
    /// order (`ah-agbm`).
    pub uncounted: Vec<String>,
    /// Silver or goods taken from a unit the report does not show in this hex (`ah-agbm`).
    pub taken_unshown: Vec<TakenUnshown>,
    /// What this unit's `PRODUCE` orders make this month, so the hover can say the goods arrive in
    /// the month's last phase. Empty for a unit not producing, and for one whose run comes to
    /// nothing (`ah-ofpb.1`).
    pub produced: Vec<ProducedItem>,
    /// What this unit's `BUILD` orders spend this month, so the hover can say where the material
    /// went and what cut the work short. Empty for a unit not building, and for one whose build
    /// comes to nothing (`ah-ofpb.2`).
    pub built: Vec<BuildSpend>,
    /// What this unit's `CAST` orders create this month, so the hover can say what is arriving and
    /// the column can show a chance creation as a range. Empty for a unit not casting, and for one
    /// whose cast creates nothing an item catalogue can carry (`ah-ofpb.5`).
    pub created: Vec<CreatedItem>,
    /// This unit's create-artifact `CAST` orders the game refuses this month, in document order:
    /// what each would have made and what it is short of, so the ITEMS column can end the short
    /// material red and strike the product through (`ah-44at`). Empty for a unit whose every cast
    /// goes ahead.
    pub refused_casts: Vec<RefusedCast>,
    /// One line of what this unit's `TRANSPORT`/`DISTRIBUTE` orders send this month, in document
    /// order. Empty for a unit that sent nothing (`ah-bxgs`).
    pub transport_sent: Vec<TransportSent>,
    /// One item arriving by another unit's `TRANSPORT`/`DISTRIBUTE` this month. Empty for a unit
    /// receiving nothing (`ah-bxgs`).
    pub transport_received: Vec<TransportReceived>,
    /// One `TRANSPORT`/`DISTRIBUTE` whose target the report cannot show as able to receive, in
    /// document order. Empty for a unit whose every transport reached an eligible target
    /// (`ah-64wm`).
    pub transport_target_issues: Vec<TransportTargetIssue>,
    /// This unit wrote a `TRANSPORT`/`DISTRIBUTE` whose distance the map cannot measure, so its
    /// goods are listed where the report left them and the list may be wrong (`ah-7ale.5`). What
    /// the ITEMS cell's ` ?` is drawn from, and **never silenced by the Transport warning**: a
    /// mark on a figure is not a warning about an order.
    pub shipment_unmeasured: bool,
    /// Every item this month's orders move into or out of this unit, each with its cause, **in the
    /// month's order** (`ah-rgkk.3.1`). Empty for a unit whose month moves nothing.
    ///
    /// Overlaps [`produced`](Self::produced), [`built`](Self::built), [`created`](Self::created)
    /// and the two transport lists on purpose: those say what one kind of order did, and this says
    /// what happened to the items, which is what the Items popup reads.
    pub item_changes: Vec<ItemChange>,
    /// The unit a dissolving row's goods revert to, as `<name> (<id>)` - `rules/form`'s "the first
    /// unit you have in that region", named from the preview so a recipient this month's `NAME`
    /// renames reads as the orders leave it.
    ///
    /// `None` on every row whose [`dissolving`](Self::dissolving) is `false`, and on a dissolving
    /// row in a region whose report shows no own unit of ours: there the goods revert to nobody,
    /// which the core already models by taking nothing from the dissolving row.
    pub dissolves_into: Option<String>,
    /// This month's `FORM` creates this unit: it did not exist when the report was written, and
    /// its `unit_id` is the synthetic `new-<alias>` rather than a number the game has issued.
    ///
    /// Carried on **every** row of such a unit - the row in the hex it was formed in, whether that
    /// row is `Present` or `Departing`, and the `Arriving` row in the hex it walks to (`ah-4hux`).
    pub formed: bool,
    /// `rules/form` dissolves this unit before the month ends: it is one this month's `FORM`
    /// creates that gains nobody, so it never exists and its goods revert.
    ///
    /// Always accompanied by [`formed`](Self::formed) - only a formed unit dissolves - and drawn
    /// rather than skipped since `ah-ty3s.3` (decision **K2**), so the row does not vanish from
    /// under a player editing its orders.
    pub dissolving: bool,
    /// Why this unit's skills moved this month: one record per merge of arriving men, in the order
    /// the merges ran. Empty for a unit no men joined (`ah-rgkk.2.1`).
    pub skill_merges: Vec<SkillMerge>,
    /// This unit's skills exactly as the report printed them, typed - so a reader can compare
    /// `level (points)` against `level (points)` instead of parsing the `skills` [`FieldChange`]'s
    /// display string. Empty for a unit this month's `FORM` creates, which the report never showed.
    pub reported_skills: Vec<Skill>,
    /// The report could only estimate this unit's headcount (`men_estimated`), so `settle_headcounts`
    /// skipped it and its recruits were **not** merged into its skills: the Skills figures are the
    /// reported ones, not diluted ones. `false` when nothing was recruited.
    pub recruits_unmerged: bool,
    /// Men credited from a unit the report does not show, whose own skills are therefore unknown -
    /// so they are deliberately left out of every merge (`ah-agbm`). The unit's headcount rose and
    /// its skills did not.
    pub men_of_unknown_skill: Vec<TakenUnshown>,
    /// Where this month's `STUDY` lands next turn, teaching included. `None` for a unit not
    /// studying, for one whose skills this month cannot be said at all, for a skill the catalogue
    /// does not know, and for a dissolving unit, which never exists to study (`ah-rgkk.2.2`).
    pub study: Option<StudyForecast>,
    /// The ship this unit's founding `BUILD <ship>` begins this month, and whether it is finished
    /// (`ah-ywyf`). `None` for every other unit, and where the work cannot be counted.
    //
    // Skipped when absent, as `FieldChange::cause` is, so the TypeScript reads `newShip?:` and
    // every existing fixture stays a valid `UnitPreview`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub new_ship: Option<NewShip>,
}

/// One line of what a unit's `TRANSPORT`/`DISTRIBUTE` orders send this month, in document order
/// (`ah-bxgs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TransportSent {
    /// How much leaves. `0` on a refused line, which moves nothing.
    pub amount: i64,
    pub tag: String,
    /// The unit number the order named. Empty on a refused line, whose sentence names no target.
    pub to: String,
    /// The order named a unit number that appears nowhere in the report - an ally's
    /// quartermaster, or a mistake. `false` for a unit the report shows but we cannot project.
    ///
    /// Nothing is sent to such a unit any more: since `ah-64wm` the target gate stops an order
    /// whose target the report cannot show receiving, and records a [`TransportTargetIssue`]
    /// instead. The field stays part of this wire type, which is the item-class contract.
    pub to_unshown: bool,
    /// The game will not transport this item (`rules/economy_transport`), so it stays put.
    pub refused: bool,
    /// Which of this unit's `TRANSPORT`/`DISTRIBUTE` orders wrote this line: its place among the
    /// readable ones in its block, counting from `0` in document order.
    ///
    /// A line here and a [`TransportTargetIssue`] are two halves of one document, and neither
    /// list can say on its own where its lines sat among the other's - so both carry the same
    /// counter and the interface reads them back interleaved. One order selecting several tags
    /// writes several lines under one index (`ah-64wm`).
    pub order_index: i64,
}

/// One item arriving by another unit's `TRANSPORT`/`DISTRIBUTE` (`ah-bxgs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TransportReceived {
    pub amount: i64,
    pub tag: String,
    /// The sending unit's number.
    pub from: String,
}

/// Why the report cannot show a `TRANSPORT`/`DISTRIBUTE` target receiving what was sent
/// (`ah-64wm`).
///
/// `rules/transport` requires the target to have the quartermaster skill and to own a transport
/// structure; `rules/economy_transport` names that structure the Caravanserai and requires the
/// target to be at least FRIENDLY to the issuing unit. The first two the report can settle for a
/// unit it shows; the third it cannot, because `rules/com_attitudes` prints our attitudes toward
/// other factions rather than theirs toward us.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum TransportTargetReason {
    /// One of ours, and the report - which prints our own units' skills in full - shows no
    /// quartermaster skill on it.
    NotQuartermaster,
    /// The report shows the target, and it is not the first unit listed inside a Caravanserai in
    /// its hex, so it owns none (`rules/world_structures`). Certain even for a foreign unit,
    /// whose structure the report still draws.
    NotCaravanseraiOwner,
    /// The sender is a quartermaster that owns no Caravanserai once this month's boardings,
    /// promotions and movement have run, and the shipment needs one: a DISTRIBUTE to a unit that
    /// is no quartermaster, or a TRANSPORT beyond the flat reach. `CheckTransportOrders` refuses
    /// the first with "DISTRIBUTE: Unit does not own transport structure." and the second, whose
    /// range it caps at `LOCAL_TRANSPORT`, with "Recipient ... is too far away."; the navigator
    /// chose to name the sender's missing Caravanserai for both, since that is what the player
    /// can fix (`ah-1jl9`).
    SenderOwnsNoCaravanserai,
    /// A DISTRIBUTE from a unit that is not a quartermaster. `CheckTransportOrders` refuses it with
    /// "DISTRIBUTE: Unit is not a quartermaster" whoever the target is, since a DISTRIBUTE asks its
    /// issuer rather than its target (`ah-lis2`).
    SenderNotQuartermaster,
    /// The report does not show the target at all, or shows a foreign Caravanserai owner whose
    /// skills it never discloses: no evidence either way.
    EligibilityUnknown,
    /// A foreign unit the report shows as a quartermaster owning a Caravanserai. Whether its
    /// faction is FRIENDLY toward ours is not in our report (`rules/com_attitudes`).
    AcceptanceUnknown,
    /// Further than the flat two hexes within which any unit may send to a quartermaster
    /// (`rules/economy_transport`). The target would accept the goods; they cannot get there.
    TooFarToAccept,
    /// Further than the flat two hexes within which a quartermaster may DISTRIBUTE
    /// (`CheckTransportOrders` gives every DISTRIBUTE `LOCAL_TRANSPORT`, `ah-1d3i`): the sending
    /// quartermaster's own range, not the recipient's (`ah-nzb0`).
    TooFarToDistribute,
    /// Quartermaster to quartermaster, beyond the reach the *sender's* own skill gives it
    /// (`data/quartermaster`: "up to 3 plus (level+1)/3 hexes distant from each other").
    TooFarToShip,
    /// The goods are welcome, and the world's own width was never reported, so whether they are
    /// within the reach cannot be worked out (`ah-7ale.5`). `reach` is `None`: there is no distance
    /// to name.
    DistanceUnmeasured,
}

/// How far apart the two ends of a refused shipment are, and how far it was allowed to travel.
///
/// Beside the reason rather than inside it: the reason is a plain string on the wire, and the reach
/// is carried as one object which uses either the numeric-distance shape (`away`, `limit`) or the
/// levels-shaped one (`fromLevel`, `toLevel`). Keeping both shapes in one object keeps the wire
/// compact and the TypeScript readers easy to switch on both cases.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TransportReach {
    /// Hexes between the sender's hex and the target's, settled by the map's own shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub away: Option<i64>,
    /// The most this shipment was allowed to travel, in hexes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<i64>,
    /// When the map reports the two ends are on different levels, the reach is expressed as the
    /// levels instead of a numeric distance: `fromLevel` is the sender's z and `toLevel` the
    /// target's z. Both present together indicate the levels-shaped reach.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_level: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_level: Option<u32>,
}

/// One `TRANSPORT`/`DISTRIBUTE` the target gate stopped, in document order (`ah-64wm`).
///
/// Separate from [`TransportSent`], which stays the item-class contract: this one is about who
/// was sent to, moves nothing, and is recorded once for the order rather than once per tag.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TransportTargetIssue {
    /// The unit number the order named.
    pub to: String,
    /// What the order would have moved out of the sender's stock - for `ALL SILV`, the silver left
    /// when the shipments run, after every STUDY and CAST (`ah-7jsv`). `0` when the sentence names
    /// no amount - see `tag`.
    pub amount: i64,
    /// The item the order named. Empty when the goods are ones the game would not transport
    /// anyway, or when one order selected several tags: there is no per-tag claim to make, so the
    /// sentence explains the target and says the order moves nothing. Empty too for an `ALL SILV`
    /// that would find no silver left when the shipments run (`ah-7jsv`).
    pub tag: String,
    pub reason: TransportTargetReason,
    /// Which of this unit's `TRANSPORT`/`DISTRIBUTE` orders this issue belongs to, on the same
    /// counter [`TransportSent::order_index`] carries - so a refused order and a successful one
    /// read back in the order they were written (`ah-64wm`).
    pub order_index: i64,
    /// The distance and the limit, for the two reach refusals. `None` for every other reason,
    /// whose sentence names no number (`ah-7ale.2.1`).
    pub reach: Option<TransportReach>,
    /// The order named a unit number that appears nowhere in the report, as
    /// [`TransportSent::to_unshown`] says for a shipment. `false` for a unit the report shows,
    /// whatever its verdict: the SILVER working tells "your report does not show" apart from "may
    /// not accept it" by this, since both reach it as `EligibilityUnknown` (`ah-9qzs`).
    #[serde(default)]
    pub to_unshown: bool,
    /// A refusal the report shows but the month may undo: the target is another faction's unit,
    /// whose orders we cannot read, or one of ours whose own orders this month could mend every
    /// condition it fails before TRANSPORT runs - a STUDY of the quartermaster skill gives no
    /// structure, a BUILD no skill (`transport::Judged::unsettled`, `ah-kjjv`, `ah-xbnu`). The
    /// order carries no warning for it and the SILVER working does not state it; `false` for every
    /// reason but `NotQuartermaster`, `NotCaravanseraiOwner`, `SenderOwnsNoCaravanserai` and
    /// `SenderNotQuartermaster` - the last two unsettled when the sender's own month could make it
    /// an owner, or a quartermaster, respectively (`ah-1jl9`, `ah-lis2`).
    #[serde(default)]
    pub unsettled: bool,
    /// The line was written as DISTRIBUTE rather than TRANSPORT, so a sentence that names the
    /// order calls it by the word the player wrote (`ah-lis2`). Absent for a TRANSPORT.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(as = "Option<bool>", optional))]
    pub distribute: bool,
    /// The same line written as DISTRIBUTE would deliver it
    /// (`transport::Judged::distribute_would_deliver`, `ah-7j90`), and every item it moves is one
    /// the game transports: the refusal's sentence then says so. Only ever on a `NotQuartermaster` or
    /// `NotCaravanseraiOwner` refusal of a TRANSPORT; with `unsettled`, the latter is always
    /// another faction's unit. Absent otherwise.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(as = "Option<bool>", optional))]
    pub distribute_delivers: bool,
    /// The line was written with `ALL`, with or without `EXCEPT`. A settled refusal then names no
    /// figure and says the order moves nothing, as the order's warning does (`ah-6ypx`); `amount`
    /// still carries what `ALL` would have taken, for the sentences that could not count it.
    /// Absent otherwise.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(as = "Option<bool>", optional))]
    pub all: bool,
    /// The issue as the unit preview's hover states it, rendered from the fields above by
    /// `transport_wording::issue_sentence` when the transport walk hands its issues over. Core
    /// words every refusal, so the hover and the order's warning cannot disagree (`ah-9lyr`).
    #[serde(default)]
    pub sentence: String,
    /// How the SILVER working tells this issue, decided by `transport_wording::silver_working`
    /// alongside `sentence`: a refusal it states, a shipment it lists as not counted, or neither
    /// (`ah-kjy47`). The Silver hover renders this rather than selecting the issues again - that
    /// selection lived in TypeScript and was fixed twice (`ah-nsz8`, `ah-o9t1`). Absent for
    /// neither.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub silver_working: Option<SilverWorking>,
}

/// How the SILVER working tells one [`TransportTargetIssue`] (`ah-kjy47`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum SilverWorking {
    /// The game refuses it and the month cannot undo that, so the silver stays with the sender
    /// and the hover states the issue's `sentence`.
    Refused,
    /// The report cannot settle whether the target takes it, so the forecast keeps the silver
    /// with the sender and the hover draws a `not counted` line in no total (`ah-9qzs`).
    Uncounted,
}

/// Why men joined a unit this month, in `rules/sequenceofevents` order (`ah-rgkk.2.1`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum SkillMergeCause {
    /// Men bought this month. `rules/economy_recruiting`: "New recruits will not have any skills
    /// or items", so they merge in at zero and dilute what the unit knows (`rules/buy`).
    Recruited,
    /// Men another unit's `GIVE` handed over, bringing their own skills.
    Given,
    /// Men this unit's own `TAKE` brought in, bringing their own skills.
    Taken,
}

/// One merge of arriving men into a unit's skills, as `merge_skills` ran it (`ah-rgkk.2.1`).
///
/// One record per call, in the order the calls ran - which is `rules/sequenceofevents` order,
/// because the Give phase runs before the market's recruits. A merge that left the figures
/// identical is recorded like any other: that men joined and nothing moved is a fact about the
/// month, and leaving it out would make "nothing happened" and "we did not look" the same answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct SkillMerge {
    pub cause: SkillMergeCause,
    /// The unit number the men came from. Empty for `Recruited`, who come from the market.
    pub from: String,
    /// How many men the merge weighted in - the `moved` argument `merge_skills` was called with.
    pub men: i64,
    /// The receiver's headcount the merge weighted against, before the men were added - the
    /// `into_men` argument. Never the headcount afterwards, which is the trap `move_between`'s own
    /// comment warns about.
    pub men_before: i64,
    /// Which man items arrived, one entry per race. Empty when [`count_inferred`](Self::count_inferred)
    /// is set: a `BUY ALL` leaves no exact list to report.
    pub men_arriving: Vec<crate::report::model::ItemAmount>,
    /// `men` was inferred from the net change in the item list rather than read from the settled
    /// recruits, because a `BUY ALL` makes the exact figure unknowable. Only ever set on a
    /// `Recruited` record.
    pub count_inferred: bool,
    /// The arriving men's own skills, as the source held them at that moment. Empty for
    /// `Recruited`, who have none.
    pub arriving_skills: Vec<Skill>,
    /// The receiving unit's skills once this merge had run.
    pub skills: Vec<Skill>,
}

/// Where this month's `STUDY` lands next turn, teaching included (`ah-rgkk.2.2`).
///
/// `rules/sequenceofevents` runs `STUDY` in the month-long phase, after the market, so nothing here
/// moves this month's figures: this is next turn's report, computed from the diluted ones.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct StudyForecast {
    /// The catalogue's tag for the skill being studied, upper case.
    pub tag: String,
    /// The catalogue's name for it, as a sentence would say it - `combat`.
    pub name: String,
    /// The unit's standing in the skill as the month-long phase opens: what the market left, which
    /// is the last step of this month's chain and the step the projection is added to.
    pub level_before: u32,
    pub points_before: u32,
    /// What the month is worth, in months, as an exact ratio in lowest terms: `1/1` untaught, `3/2`
    /// for `rules/skills_teaching`'s own "1 1/2 months" example, `3/4` for that month halved
    /// outside a building that houses mages. Never a float - the rules state a fraction.
    pub months_numerator: i64,
    pub months_denominator: i64,
    /// Every unit in the hex whose `TEACH` reaches this one, in report order. Empty when nobody
    /// teaches it.
    pub teachers: Vec<StudyTeacher>,
    /// `rules/magic_skills` halves the month: a magic skill above level 2, studied outside a
    /// building that houses mages. Already applied to the ratio above; carried so the popup can
    /// say why the month is worth half.
    pub halved_outside_a_building: bool,
    /// Where the study leaves the unit next turn. `points_after` is what the ratio buys on top of
    /// `points_before`; `level_after` is what those points reach, held down to `ceiling_level`.
    pub points_after: u32,
    pub level_after: u32,
    /// The highest level this unit may take the skill to (`rules/skills_limitations`).
    pub ceiling_level: u32,
    /// The races that impose `ceiling_level`, in the unit's own `men_by_race` order. Empty when the
    /// ceiling is the skill's own maximum and no race took anything away.
    pub limiting_races: Vec<LimitingRace>,
    /// This study cannot raise the level: the unit is already at `ceiling_level` or past it, so the
    /// month buys points and nothing a player reads (`ah-dpvh`). The same test `check_studying`
    /// makes for its `study-at-maximum` finding, so the forecast and the diagnostic agree about one
    /// unit.
    pub cannot_raise_the_level: bool,
    /// What the projection rests on that this report cannot settle. Empty for a projection nothing
    /// is doubted about (decision **U2**).
    pub doubts: Vec<StudyDoubt>,
}

/// One unit teaching a studying unit this month (`rules/skills_teaching`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct StudyTeacher {
    pub unit_id: String,
    pub name: String,
    /// For a teacher this month's `FORM` creates, the unit whose orders form it, as a sentence
    /// names it - `Ivanhoe (683)`, or `new 1` when that unit is formed too - so the study note
    /// reads `new 2, formed by Ivanhoe (683)` (`ah-uxaw`). `None` for a unit the report shows.
    pub formed_by: Option<String>,
    /// Student-months this teacher has: ten per **person**, so a two-leader unit has twenty.
    pub slots: i64,
    /// How many men it teaches in total this month, this unit's included - what dilutes the month.
    pub students: i64,
}

/// A race that holds a study down, named so a sentence can say `hill dwarves`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct LimitingRace {
    pub tag: String,
    /// The catalogue's own name, singular - `hill dwarf`. Pluralising is the interface's business.
    pub name: String,
}

/// Why a projection rests on something the report cannot settle (`ah-rgkk.2`, decision **U2**).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum StudyDoubtReason {
    /// The unit holds less silver when the month-long phase opens than the fee asks for.
    FeeShort,
    /// The catalogue prices this skill nowhere, so the fee cannot be said at all.
    FeeUnpriced,
    /// The report could only estimate the headcount, so the fee, the dilution and the diluted
    /// starting figures all rest on a guess.
    HeadcountEstimated,
    /// A unit in the hex teaches this one, and whether it may teach at all cannot be settled from
    /// this report - so its month is not counted toward the projection.
    TeacherUnsettled,
    /// A teacher of this unit also teaches a unit of another faction, whose headcount the report
    /// does not print - so how far its teaching dilutes cannot be said.
    TeacherStudentsUnknown,
    /// Whether `rules/magic_skills` halves this month cannot be said: the unit ends the month in a
    /// structure this region's report does not list, or the catalogue carries no buildings table
    /// to seat a mage against. The month is not halved.
    ShelterUnknown,
}

/// One doubt, with whatever the sentence explaining it needs (`ah-rgkk.2.2`).
///
/// Shaped like [`TransportTargetIssue`]: a reason enum with the fields beside it, rather than a
/// data-carrying enum, so the wire stays one flat object per entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct StudyDoubt {
    pub reason: StudyDoubtReason,
    /// The whole fee for `FeeShort`, in silver. `0` for every other reason.
    pub fee: i64,
    /// How much of that fee the unit's own silver does not cover, for `FeeShort`. `0` otherwise.
    pub short_by: i64,
    /// `<name> (<id>)` of the teacher, for the two teacher reasons. Empty otherwise.
    pub teacher: String,
}

/// Goods taken from a unit the report does not show in this hex (`ah-agbm`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TakenUnshown {
    pub amount: i64,
    pub tag: String,
    pub from: String,
}

/// One item a `PRODUCE` order makes this month (`ah-ofpb.1`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ProducedItem {
    pub amount: i64,
    pub tag: String,
}

/// Which limit decided how much work a `BUILD` does, when it was not the unit's men.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum BuildCap {
    /// The unit holds less of the material than its men could work.
    Materials,
    /// The structure wants less work than its men could do - the last month of every build.
    Needs,
}

/// One material's share of a month's `BUILD`, in the order the rules spend it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BuildMaterialShare {
    /// Material consumed of this one, which is also the units of work it did.
    pub amount: i64,
    /// The tag, as the item list keys it - `WOOD`.
    pub tag: String,
    /// The display name, as the cap sentence says it - `wood`.
    pub name: String,
}

/// What one `BUILD` order spends this month (`ah-ofpb.2`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BuildSpend {
    /// What this month's build spent, in the order it was spent. Never empty. One entry is the
    /// ordinary month; two is a New Age build that exhausted the stone and fell back on wood
    /// (`rules/build`, New Age: Trident).
    pub materials: Vec<BuildMaterialShare>,
    /// Material consumed in total, which is also the units of work done.
    pub amount: i64,
    /// What is being worked on: `structure_label` for one that exists, or the kind the player
    /// wrote when `founding`.
    pub place: String,
    /// Set when `place` names a kind being founded rather than a structure that is already there.
    pub founding: bool,
    /// The unit being helped, for a `BUILD HELP`. `None` for a unit building on its own account.
    pub helping: Option<String>,
    /// What this unit's men alone could have done.
    pub could_do: i64,
    pub capped_by: Option<BuildCap>,
    /// The id of the structure this spend lays the last work into, so the coming month shows it
    /// finished (`ah-2ql5`). Only for a structure the report already shows, built in the hex the
    /// unit stands in; `None` for every other spend, which is also what "cannot tell" reads as.
    pub finishes: Option<String>,
}

/// Why a direct founding `BUILD` cannot start in this region.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BuildPlacementRefusalReason {
    MissingSettlement,
    DuplicateInRegion,
}

/// A founding `BUILD` whose site is certain to be refused by the selected ruleset.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BuildPlacementRefusal {
    /// The absolute, one-based line of the founding order.
    pub line: usize,
    /// The building kind named by the founding order.
    pub building: String,
    pub reason: BuildPlacementRefusalReason,
    /// The material the existing pooled-stock resolution proves this order would use.
    pub material: Option<String>,
    /// Where a sailing passenger's fleet lands, as the finding names it - `plain (7,53)` - since
    /// the site judged is that region and not the hex the finding hangs on (`ah-lz1g`). `None`
    /// for a founder building where it stands.
    pub landing: Option<String>,
}

/// Why one item moved into or out of a unit this month (`ah-rgkk.3.1`).
///
/// One cause per movement. `ah-rgkk.3.2` adds the GIVE/TAKE cases to this enum; a reader must
/// treat an unknown cause as "moved, reason not stated" rather than failing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum ItemChangeCause {
    Bought,
    Sold,
    Withdrawn,
    Produced,
    /// Consumed as the material of a `PRODUCE`.
    ProductionSpent,
    /// Consumed as the material of a `BUILD`.
    BuildSpent,
    /// Supplied to this unit's own `PRODUCE` or `BUILD` by a sharing unit of its faction
    /// (`newage trident rules/share`: a sharing unit "will automatically supply" the resources
    /// another unit's production needs). `other` names the sharer; the same order's
    /// [`ItemChangeCause::ProductionSpent`] or [`ItemChangeCause::BuildSpent`] follows it on this
    /// row, so the two net to nothing (`ah-jm7c`).
    DrawnFromSharer,
    /// Created or summoned by a `CAST`; the [`CreatedItem`] beside it says which and by how much.
    CastCreated,
    /// Consumed as the material of a `CAST`.
    CastSpent,
    /// Consumed in founding a village: `newage trident rules/create_village` takes 1000 people and
    /// 100 wagons from the unit whose `CREATE VILLAGE` runs (`ah-mw1r.3`).
    CreateSpent,
    /// Handed in by a `QUEST ... DISCOUNT`: `newage trident rules/quest` accepts every token named,
    /// capped by what the unit carries (`ah-mw1r.4`).
    QuestSpent,
    /// Consumed by `EXPLORE RMAP`: `newage trident rules/explore` consumes the map "when the order
    /// executes, even if the region has nothing to chart" (`ah-mw1r.4`).
    ExploreSpent,
    /// Sent by this unit's `TRANSPORT`/`DISTRIBUTE`.
    TransportedOut,
    /// Arrived by another unit's `TRANSPORT`/`DISTRIBUTE`.
    TransportedIn,
    /// An unfinished ship left behind because the unit leaves the hex.
    Abandoned,
    /// Handed to another unit by this unit's `GIVE`.
    GivenAway,
    /// Handed to this unit by another unit's `GIVE`.
    WasGiven,
    /// Drawn from this sharing unit to pay for another unit's `GIVE`, whose own stock fell short
    /// (newage trident `rules/share`; the engine's `Unit::ConsumeShared`, `ah-0mch`). `other` is
    /// that GIVE's receiver as [`ItemChangeCause::GivenAway`] would name it - `None` for another
    /// faction's unit - and [`ItemChange::borrower`] the unit whose GIVE it was. This unit never
    /// ordered a GIVE to the receiver, so it is not `GivenAway` (`ah-49is`).
    ///
    /// Also this sharing unit's part of another unit's matched `EXCHANGE` (`rules/exchange`,
    /// `rules/share`): `other` is the exchange partner the goods were handed to, and
    /// [`ItemChange::borrower`] the unit whose offer they made up (`ah-yf72`).
    LentForGive,
    /// Drawn from this sharing unit for another unit's numbered `GIVE 0`, whose own stock fell
    /// short: the engine checks a numbered discard against `Unit::GetSharedNum` and removes it with
    /// `Unit::ConsumeShared` (../Atlantis `runorders.cpp`; `rules/give`, `rules/share`).
    /// [`ItemChange::borrower`] is the unit whose discard it was, and `other` is `None` - a discard
    /// has no receiver. Silver, and the monsters the engine releases from the unit's own stock, are
    /// never recorded so (`ah-84b1`).
    LentForDiscard,
    /// Drawn from this sharing unit for another unit's exact `TRANSPORT`/`DISTRIBUTE`, whose own
    /// stock fell short: the engine cuts an exact amount to `Unit::GetSharedNum` and spends it with
    /// `Unit::ConsumeShared` (../Atlantis `runorders.cpp`, `RunTransportOrders`; `rules/share`).
    /// [`ItemChange::borrower`] is the unit whose shipment it was, and `other` the shipment's
    /// receiver as [`ItemChangeCause::TransportedOut`] names it (`ah-iidht`).
    LentForTransport,
    /// Drawn from this sharing unit for another unit's exact `TRANSPORT`/`DISTRIBUTE` that the
    /// hex could not pay the shipping fee for: the engine spends the goods before it judges the
    /// fee and an unpaid one puts them all on the sender (../Atlantis `runorders.cpp`,
    /// `RunTransportOrders`; `rules/share`, `ah-b7g4d`), so they reach the sender and are never
    /// sent. [`ItemChange::borrower`] and `other` as on [`ItemChangeCause::LentForTransport`];
    /// its own cause so the sharer's hover can say the shipment did not go (`ah-w5yu0`).
    LentForRefusedTransport,
    /// Collected by this unit's `TAKE FROM`.
    Took,
    /// Collected from this unit by another unit's `TAKE FROM`.
    WasTakenFrom,
    /// `GIVE 0`: `rules/give` discards the goods rather than moving them to a unit, so there is no
    /// other party at all. Its own cause, because `GivenAway` with no party already means "given
    /// to somebody this core cannot number" - a `FACTION n NEW m` target, which moves silver.
    Discarded,
    /// `rules/form` dissolves a formed unit that gains nobody, and the engine's `ARegion::Kill`
    /// hands everything it holds - given, taken or bought - to the first own unit in the region
    /// (`ah-308c`). Recorded on the row the goods revert **to**; the dissolving
    /// row's own changes are dropped with the rest of its preview.
    GiftReverted,
    /// Food maintenance eats this month, taken off the unit that held it (`ah-q490`). The same
    /// food the SILVER column counts as paying upkeep, whoever's upkeep it paid:
    /// `rules/economy_maintenance` lets `CONSUME UNIT`, `CONSUME FACTION` and a unit out of silver
    /// all eat, and faction food comes out of whichever unit held it. No line: upkeep belongs to
    /// no order.
    EatenForUpkeep,
    /// An unfinished ship this month's `BUILD`s finish (`ah-uxmh`): it leaves its owner's items,
    /// since a finished ship is "placed in fleets" rather than carried (`rules/economy_ships`).
    /// Recorded on the ship's owner, by the order that lays its last work.
    ShipFinished,
    /// A ship this month's founding `BUILD <ship>` begins and does not finish (`ah-ywyf`): the
    /// engine's `RunBuildShipOrder` leaves it in the founder's items as an unfinished ship
    /// (`rules/economy_ships`, "unfinished ships appear only in their builder's inventory").
    /// Recorded on the founder, by its own `BUILD` order.
    ShipStarted,
    /// Moved by a matched `EXCHANGE` between two of our units, either way: negative on the side
    /// that hands the goods over, positive on the side that gets them, naming the other side
    /// (`rules/exchange`). It read as a gift each way before (`ah-6c76`).
    Exchanged,
}

/// A ship this month's founding `BUILD <ship>` begins, and what becomes of it (`ah-ywyf`).
///
/// Carried on the founder's row only - a `BUILD HELP`'s work counts toward it, but only the unit
/// whose order founds the ship holds it or goes aboard it (`monthorders.cpp` `RunBuildHelpers`,
/// "leave that for the unit we're helping").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct NewShip {
    /// The catalogue's name for the ship - `Longship` - whatever spelling the order used.
    pub name: String,
    /// Its tag - `LONG`.
    pub tag: String,
    pub outcome: NewShipOutcome,
}

/// Where a ship begun this month ends it (`ah-ywyf`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum NewShipOutcome {
    /// Finished, and `CreateShip` makes a fleet of its own with the founder aboard: the founder
    /// stood in no fleet, or in one the new ship cannot join.
    NewFleet,
    /// Finished, and `CreateShip` adds it to the fleet the founder stands in - both sail or both
    /// fly - so the founder stays where it is.
    JoinsFleet,
    /// Not finished: the founder holds it as an unfinished ship.
    Unfinished,
}

/// The other unit an item change is between (`ah-rgkk.3.1`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ItemChangeParty {
    /// The other unit's number, exactly as the report or the order writes it.
    pub unit_id: String,
    /// The other unit's name as the preview leaves it, when this hex's own rows show it. `None`
    /// where only a number is known - a transport target the report does not show, for one.
    pub name: Option<String>,
    /// For a unit this month's `FORM` creates, the unit whose orders form it, as a sentence names
    /// it - see [`StudyTeacher::formed_by`] (`ah-uxaw`). `None` for a unit the report shows.
    pub formed_by: Option<String>,
}

/// One item this month's orders move into or out of a unit, with its cause (`ah-rgkk.3.1`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ItemChange {
    /// The item's tag, as the item list keys it - `HORS`.
    pub tag: String,
    /// The catalogue's display name, so a consumer needs no catalogue of its own.
    pub name: String,
    /// Signed: positive into the unit, negative out of it. Never zero - a movement of nothing is
    /// not recorded.
    pub delta: i64,
    pub cause: ItemChangeCause,
    /// The 1-based document line of the order responsible, when one order is.
    pub line: Option<i64>,
    /// What the market settled one of these at, in silver. `None` on every cause but
    /// [`ItemChangeCause::Bought`] and [`ItemChangeCause::Sold`].
    pub unit_price: Option<i64>,
    pub other: Option<ItemChangeParty>,
    /// The unit whose order this unit's goods paid for: `Some` only on
    /// [`ItemChangeCause::LentForGive`], where `other` is that order's receiver (`ah-49is`), on
    /// [`ItemChangeCause::LentForDiscard`], where there is no receiver (`ah-84b1`), and on
    /// [`ItemChangeCause::LentForTransport`] and [`ItemChangeCause::LentForRefusedTransport`],
    /// where `other` is the shipment's receiver (`ah-iidht`, `ah-w5yu0`).
    //
    // `skip_serializing_if` is load-bearing, as on `FieldChange::cause`: the TypeScript says
    // `borrower?:`, a key that may be absent and is never `null`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub borrower: Option<ItemChangeParty>,
    /// Whether this tag names people rather than equipment, as `Ruleset::is_man` settles it
    /// (`crates/core/src/movement/rules.rs`). A centaur counts, being both a race and a mount;
    /// the catalogue takes that view when it is scraped and nothing here re-decides it
    /// (`ah-rgkk.4.1`).
    ///
    /// A plain `bool` rather than an `Option<bool>`: `Ruleset::validate` refuses a catalogue that
    /// names no races at all, so "this build cannot say" is not a state a loaded ruleset can be
    /// in. `false` on a tag the catalogue does not carry, which is the same answer it gives for a
    /// sword.
    pub is_man: bool,
    /// The item's plural as the report prints it - `livestock`, not `livestocks` - for a consumer
    /// that counts these goods (`ah-yvgi`). `None` where the report never showed more than one of
    /// them, and the consumer falls back to its own plural of `name`. Filled once, as the preview
    /// is assembled, rather than at every site that records a change.
    //
    // `skip_serializing_if` is load-bearing, as on `borrower`: the TypeScript says `plural?:`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub plural: Option<String>,
}

/// One item a `CAST` order creates this month (`ah-ofpb.5`). `fewest` and `most` are equal when it
/// is certain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct CreatedItem {
    /// The fewest the cast may bring.
    pub fewest: i64,
    /// The most it may bring, which is the figure already folded into the unit's item list.
    pub most: i64,
    pub tag: String,
    /// Whether the skill calls this a summoning, which decides the hover's verb.
    pub summoned: bool,
}

/// One create-artifact `CAST` the game refuses this month (`ah-44at`): `RunCreateArtifact`
/// (`spells.cpp`) checks every input before it consumes any, so it takes nothing and makes
/// nothing. An enchantment or a transmutation makes what its stock allows and is never one of
/// these (`ah-j5p8`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct RefusedCast {
    /// The 1-based document line of the refused `CAST` (`ah-rjz2`).
    pub line: i64,
    /// What it would have made, or `None` for a spell that makes nothing an item catalogue
    /// carries.
    pub product: Option<RefusedProduct>,
    /// The silver the purse cannot pay. `0` when the cast is refused for a material alone; a cast
    /// short of both is refused for its silver (`CastOutcome::settle`).
    pub silver_short: i64,
    /// Each material neither the caster nor its sharers cover, in the spell's cost order.
    pub short: Vec<ShortMaterial>,
}

/// What a refused cast would have made: the mage's level alone decides the range.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct RefusedProduct {
    pub tag: String,
    /// The catalogue's display name.
    pub name: String,
    pub fewest: i64,
    pub most: i64,
}

/// How much of one material a refused cast is short of.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ShortMaterial {
    pub tag: String,
    /// The catalogue's display name, the singular.
    pub name: String,
    /// The report's own plural, as `counted_item` reads it, or `name` where the report shows
    /// nobody holding more than one (`ah-rsdz`): what a sentence counting other than one names.
    pub plural: String,
    pub amount: i64,
}

/// Every previewed unit standing in (or bound for) one region.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct RegionPreview {
    pub region_id: String,
    pub units: Vec<UnitPreview>,
}

/// What the orders document changes, region by region.
///
/// Regions and units the orders leave alone are simply absent, so an empty response means the
/// report already shows the coming month.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct OrdersPreviewResponse {
    pub regions: Vec<RegionPreview>,
}

/// Applies an orders document to the units of the faction that wrote it.
///
/// `remembered_json` is the same accumulated map memory the movement trace reads; it is what lets
/// a MOVE order's destination be named even when the current report never describes it.
///
/// # Errors
///
/// As the movement calls: only an unusable ruleset or unreadable memory is an error. An order
/// that cannot be applied is a successful answer that leaves the unit alone.
pub fn preview_orders_for_remembered_report(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    orders_document: &str,
) -> Result<OrdersPreviewResponse, String> {
    preview_orders_on_map(
        cache,
        ruleset_json,
        raw_report,
        remembered_json,
        orders_document,
        "",
        "",
        super::semantics::CheckOptions::default(),
    )
}

/// The same, over a map whose shape the game knows.
///
/// `map_json` as [`crate::movement::request::plan_on_map`]: the game's own dimensions, or empty
/// for a game that never recorded any, which leaves every preview exactly as it was.
///
/// `options` says which advisory checks are on. The forecast reads only the codes whose refusal it
/// makes itself; every other code is the order checks' business alone.
///
/// # Errors
///
/// As [`preview_orders_for_remembered_report`], plus an error when the map shape cannot be read.
// Eight: each document the screen holds crosses as its own text, beside the options the forecast
// reads (`ah-3u7c.2.2`). The shells reach it through `orders::request::preview_orders_request`.
#[allow(clippy::too_many_arguments)]
pub fn preview_orders_on_map(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    orders_document: &str,
    map_json: &str,
    passages_json: &str,
    options: super::semantics::CheckOptions,
) -> Result<OrdersPreviewResponse, String> {
    use crate::movement::graph::MapKnowledge;

    let ruleset = cache
        .ruleset(ruleset_json)
        .map_err(|error| error.to_string())?;
    let remembered: Vec<crate::movement::graph::RememberedRegion> =
        serde_json::from_str(remembered_json)
            .map_err(|error| format!("remembered regions could not be read: {error}"))?;

    let report = cache.classified(raw_report, ruleset_json);

    let geometry = crate::movement::graph::geometry_from_json(map_json)?;
    // Movement is resolved after everything else, so a renamed or re-equipped unit departs and
    // arrives as the orders leave it, not as the report found it.
    let map = MapKnowledge::from_remembered(&report, &remembered)
        .with_geometry(geometry)
        .with_passages(crate::movement::passages::known_passages_from_json(
            passages_json,
        )?);
    // What the reports have shown of the world settles a distance the map's shape leaves open
    // (`ah-hc7z`).
    let options = super::semantics::CheckOptions {
        shown: map.shown_extent(),
        ..options
    };
    // Whether a founding the 3-hex rule refuses is near a settlement the known map shows
    // (`ah-m24v`).
    let options = super::semantics::CheckOptions {
        village_sites: super::village_site::village_sites(
            &report,
            || crate::known_map::resolve_known_map(&report, &remembered),
            orders_document,
            &ruleset,
            geometry,
        ),
        ..options
    };
    // One reading serves both settles and the movement decision alike.
    let ordered = crate::movement::fleet::OrderedUnits::of_month(
        &report,
        orders_document,
        Some(ruleset.as_ref()),
    );
    let (units, dissolved) = settle(
        &report,
        &ruleset,
        orders_document,
        &ordered,
        geometry,
        options.clone(),
    );
    let (mut decided, sailing) =
        decide_movement(&report, &ruleset, &map, &ordered, units, &dissolved);
    // `rules/sequenceofevents` moves every unit before any TRANSPORT and before maintenance, so a
    // month in which anybody moves is settled again from where the units end it: a shipment one
    // of whose ends moves is measured from there (`ah-b6fz`), and a mover's upkeep is shared with,
    // and fed by the food of, the faction-mates it ends the month beside
    // (`rules/economy_maintenance`, `ah-n3qb`). The map, statuses and arrivals stay the first
    // settle's, because both settles weigh a moving unit before its shipments and the trace reads
    // the report's printed weight where it has one, so the second settle can change only what the
    // shipments deliver and what maintenance eats (`ah-ol1d`).
    let month_end = month_end_of(&decided);
    if !month_end.is_empty() {
        let again = super::semantics::CheckOptions {
            month_end,
            ..options
        };
        let (units, _) = settle(
            &report,
            &ruleset,
            orders_document,
            &ordered,
            geometry,
            again,
        );
        for (decided, entry) in decided.iter_mut().zip(units) {
            debug_assert_eq!(decided.entry.unit.unit_id, entry.unit.unit_id);
            decided.entry = entry;
        }
    }

    // The report's own plurals, so a change can be counted the way the game counts it (`ah-yvgi`).
    let plurals = super::semantics::plurals_in(&report);
    let mut regions: BTreeMap<String, Vec<UnitPreview>> = BTreeMap::new();
    for decided in decided {
        let changes = decided.entry.changes();
        if !decided.has_preview_row(&changes) {
            continue;
        }
        let Decided {
            entry,
            status,
            arrival,
            ends_at: _,
            aboard,
            dissolves_into,
            formed,
            dissolving,
        } = decided;
        // Captured before `entry.unit` is moved below - the same data on both rows of a unit
        // that is arriving and departing at once, since items are not a property of where the
        // unit stands (`ah-agbm`).
        let uncounted = entry.uncounted.clone();
        // Where the movement order leaves this unit, and what the report said it was standing in -
        // both needed by the arriving row, which is built after `entry.unit` has been moved away
        // (`ah-ehgy`).
        let move_destination = entry.move_destination.clone();
        let reported_structure = entry
            .original
            .as_ref()
            .and_then(|original| original.structure_id.clone());
        let has_original = entry.original.is_some();
        let taken_unshown = entry.taken_unshown.clone();
        let skill_merges = entry.skill_merges.clone();
        let men_of_unknown_skill = entry.men_of_unknown_skill.clone();
        let recruits_unmerged = entry.recruits_unmerged;
        // The report's own list, typed. `None` for a formed unit, which the report never showed.
        let reported_skills = entry
            .original
            .as_ref()
            .map(|original| original.skills.clone())
            .unwrap_or_default();
        // `rules/sequenceofevents` runs the market - where a formed unit's own BUY of peasants
        // decides whether it gained anybody - before PRODUCE, BUILD and the month-long orders, so
        // a unit the market dissolved makes nothing (`ah-ty3s.3`). `uncounted` is kept: it names
        // orders the forecast could not read, which is a fact about the document rather than
        // about the month.
        let produced = if dissolving {
            Vec::new()
        } else {
            entry.produced.clone()
        };
        let built = if dissolving {
            Vec::new()
        } else {
            entry.built.clone()
        };
        let created = if dissolving {
            Vec::new()
        } else {
            entry.created.clone()
        };
        let refused_casts = if dissolving {
            Vec::new()
        } else {
            entry.refused_casts.clone()
        };
        let study = if dissolving {
            None
        } else {
            entry.study.clone()
        };
        let new_ship = if dissolving {
            None
        } else {
            entry.new_ship.clone()
        };
        // `rules/form` dissolves a unit that gains nobody before the month ends, so it never held
        // anything to move (`ah-rgkk.3.1`), exactly as `produced`, `built` and `created` above.
        let item_changes = if dissolving {
            Vec::new()
        } else {
            let mut changes = entry.item_log.changes().to_vec();
            for change in &mut changes {
                change.plural = plurals.get(&change.tag.to_ascii_uppercase()).cloned();
            }
            changes
        };
        let transport_sent = entry.transport_sent.clone();
        let transport_received = entry.transport_received.clone();
        let transport_target_issues = entry.transport_target_issues.clone();
        let shipment_unmeasured = entry.shipment_unmeasured;

        if let Some(destination) = arrival {
            let mut arrived = entry.unit.clone();
            arrived.region_id.clone_from(&destination);
            // A walker cannot take a building with it. A ship can, and does: the hull is what is
            // moving, so the unit is still standing in it when it gets there - the one that wrote
            // the SAIL and every passenger alike (ah-l2i.3). Keyed off the origin region, because
            // `arrived.region_id` is already the destination by now.
            let sails_along = entry.unit.structure_id.as_deref().is_some_and(|id| {
                sailing.contains_key(&(entry.unit.region_id.clone(), id.to_string()))
            });
            let mut arriving_changes = changes.clone();
            if !sails_along {
                // A walker cannot take a building with it, but it may board something where it
                // arrives: `MOVE N 12` ends inside 12, in the destination hex.
                arrived.structure_id = move_destination
                    .as_ref()
                    .and_then(|destination| destination.structure.clone());
                // A formed unit has no `original` and therefore no changes at all, so this row
                // never manufactures the first one it has ever had.
                if has_original {
                    arriving_changes.retain(|change| change.field != "structureId");
                    if arrived.structure_id != reported_structure {
                        arriving_changes.push(FieldChange {
                            field: "structureId".to_string(),
                            original: reported_structure.clone().unwrap_or_default(),
                            cause: move_destination
                                .as_ref()
                                .map(|destination| destination.cause.clone()),
                        });
                    }
                }
            }
            regions
                .entry(destination.clone())
                .or_default()
                .push(UnitPreview {
                    unit: arrived,
                    status: UnitPreviewStatus::Arriving,
                    changes: arriving_changes,
                    arriving_from: Some(entry.unit.region_id.clone()),
                    departing_to: None,
                    // An arrival says only where the unit came from.
                    aboard: None,
                    uncounted: uncounted.clone(),
                    taken_unshown: taken_unshown.clone(),
                    produced: produced.clone(),
                    built: built.clone(),
                    created: created.clone(),
                    refused_casts: refused_casts.clone(),
                    item_changes: item_changes.clone(),
                    transport_sent: transport_sent.clone(),
                    transport_received: transport_received.clone(),
                    transport_target_issues: transport_target_issues.clone(),
                    shipment_unmeasured,
                    study: study.clone(),
                    new_ship: new_ship.clone(),
                    // An arriving row is never dissolving, but the field is set from the same
                    // source on all three pushes rather than relying on that.
                    dissolves_into: dissolves_into.clone(),
                    formed,
                    dissolving,
                    skill_merges: skill_merges.clone(),
                    reported_skills: reported_skills.clone(),
                    recruits_unmerged,
                    men_of_unknown_skill: men_of_unknown_skill.clone(),
                });
            regions
                .entry(entry.unit.region_id.clone())
                .or_default()
                .push(UnitPreview {
                    departing_to: Some(destination),
                    unit: entry.unit,
                    status,
                    changes,
                    arriving_from: None,
                    aboard,
                    uncounted,
                    taken_unshown,
                    produced,
                    built,
                    created,
                    refused_casts: refused_casts.clone(),
                    item_changes,
                    transport_sent,
                    transport_received,
                    transport_target_issues,
                    shipment_unmeasured,
                    study,
                    new_ship: new_ship.clone(),
                    dissolves_into: dissolves_into.clone(),
                    formed,
                    dissolving,
                    skill_merges,
                    reported_skills,
                    recruits_unmerged,
                    men_of_unknown_skill,
                });
        } else {
            regions
                .entry(entry.unit.region_id.clone())
                .or_default()
                .push(UnitPreview {
                    unit: entry.unit,
                    status,
                    changes,
                    arriving_from: None,
                    departing_to: None,
                    aboard,
                    uncounted,
                    taken_unshown,
                    produced,
                    built,
                    created,
                    refused_casts: refused_casts.clone(),
                    item_changes,
                    transport_sent,
                    transport_received,
                    transport_target_issues,
                    shipment_unmeasured,
                    study,
                    new_ship: new_ship.clone(),
                    dissolves_into,
                    formed,
                    dissolving,
                    skill_merges,
                    reported_skills,
                    recruits_unmerged,
                    men_of_unknown_skill,
                });
        }
    }

    Ok(OrdersPreviewResponse {
        regions: regions
            .into_iter()
            .map(|(region_id, units)| RegionPreview { region_id, units })
            .collect(),
    })
}

/// What every own unit's `TRANSPORT`/`DISTRIBUTE` orders actually moved, by unit number, as
/// `(tag, moved)` - for `semantics`' test that holds the shipping price to the goods (`ah-7ale.3`).
#[cfg(test)]
pub(super) fn transported_out(
    report: &crate::report::ParsedReport,
    ruleset: &crate::movement::rules::Ruleset,
    orders_document: &str,
    geometry: Option<crate::movement::graph::MapGeometry>,
) -> BTreeMap<String, Vec<(String, i64)>> {
    let ruleset = std::sync::Arc::new(ruleset.clone());
    let ordered = crate::movement::fleet::OrderedUnits::of_month(
        report,
        orders_document,
        Some(ruleset.as_ref()),
    );
    let (units, _) = settle(
        report,
        &ruleset,
        orders_document,
        &ordered,
        geometry,
        super::semantics::CheckOptions::default(),
    );
    units
        .iter()
        .map(|working| {
            let moved = working
                .item_log
                .changes()
                .iter()
                .filter(|change| change.cause == ItemChangeCause::TransportedOut)
                .map(|change| (change.tag.to_ascii_uppercase(), -change.delta))
                .collect();
            (working.unit.unit_id.clone(), moved)
        })
        .collect()
}

/// Every own unit as this month's orders leave it, before movement is resolved, with the rows
/// `rules/form` dissolves and what each one's goods revert to.
///
/// Extracted from [`preview_orders_on_map`] rather than duplicated because the map's own trace
/// needs the same answer for a `FORM`ed unit: its speed comes from the men and goods its block is
/// given, so a caller that rebuilt the row from [`formed_unit`] alone would trace a unit of
/// unstated speed (`ah-4hux`). The order of the steps inside is load-bearing and each one's reason
/// is on the line that runs it.
fn settle(
    report: &crate::report::ParsedReport,
    ruleset: &std::sync::Arc<crate::movement::rules::Ruleset>,
    orders_document: &str,
    ordered: &crate::movement::fleet::OrderedUnits,
    geometry: Option<crate::movement::graph::MapGeometry>,
    options: super::semantics::CheckOptions,
) -> (Vec<WorkingUnit>, BTreeMap<usize, Option<String>>) {
    let mut working = Working::over_own_units(report, ruleset.clone(), geometry, options);
    // The same reading of this month's orders the advisory makes (`ah-kjjv`).
    working
        .shipping
        .read_orders(report, orders_document, ruleset.as_ref());
    super::walk::walk(orders_document, Some(ruleset.as_ref()), |event| {
        working.visit(event);
    });
    // Every route is chained by `movement::fleet::OrderedUnits` alone, so the map and the preview
    // cannot chain one document two ways (`ah-xmqo`). Before the boardings, which read `move_steps`.
    for unit in &mut working.units {
        let route = ordered.route(&unit.key());
        unit.move_steps = route.map(|route| route.steps.clone());
        unit.move_command = route.map(|route| route.command.clone());
    }
    // `rules/move` gives a movement order two more directions that change the structure a unit is
    // standing in - "2) A structure number" and "3) OUT" - and they run in a later phase than the
    // ENTER and LEAVE orders `visit` already settled, so they are composed on top of that answer
    // here. After the walk, because a `FORM` reads its parent's structure mid-walk and
    // `rules/sequenceofevents` creates every formed unit long before any movement (`ah-ehgy`).
    // `Game::RunPromoteOrders` runs each structure's owner's EVICT right after ENTER and LEAVE, and
    // `Do1EvictOrder` puts each target outside, before anything moves (`rules/evict`, `ah-0ace`).
    // Who is evicted is `movement::fleet::OrderedUnits`' answer, so every surface reads one.
    for unit in &mut working.units {
        if unit.formed {
            continue;
        }
        let Some(owner_id) = ordered.evicted_by(&unit.unit) else {
            continue;
        };
        let owner = report
            .regions
            .iter()
            .filter(|region| region.region_id == unit.unit.region_id)
            .flat_map(|region| region.units.iter())
            .find(|candidate| candidate.unit_id == owner_id)
            .map_or_else(
                || format!("unit {owner_id}"),
                super::naming::report_unit_label,
            );
        unit.unit.structure_id = None;
        unit.evicted_cause = Some(format!("EVICT by {owner}"));
    }
    // Kept so a MOVE the game refuses for overload can be put back where its boardings found it.
    let before_boardings: Vec<Option<String>> = working
        .units
        .iter()
        .map(|unit| unit.unit.structure_id.clone())
        .collect();
    apply_movement_boardings(&mut working.units);
    // What `BUY`, `SELL`, `WITHDRAW` and `TAKE` do to each unit's item list, read from the same
    // ledger the Silver column and the shortfall warnings settle an oversubscribed market line
    // from - so the ITEMS and SILVER cells on one row cannot disagree (`ah-agbm`). `GIVE` is not
    // read here: `apply_transfers` below applies every gift through `Working::give`.
    // With the geometry this settle holds, which `options.geometry` may not carry - without it
    // nothing is priced and no unpaid shipment is ever refused (`ah-7ale.4`). Read before the
    // Give phase, which needs the ledger's claims, and applied after it.
    let priced_with = super::semantics::CheckOptions {
        geometry,
        ..working.options.clone()
    };
    let item_effects = super::semantics::item_effects(
        report,
        orders_document,
        Some(ruleset.as_ref()),
        &priced_with,
    );
    // `rules/claim` gives the claimed silver to the unit issuing the order, and
    // `rules/sequenceofevents` settles CLAIM among the first instant orders, before "Give
    // orders" - so it is there for this month's GIVE and TAKE. The amount is the ledger's, capped
    // at the faction's unclaimed silver as the SILVER column caps it (`ah-ixq7`).
    working.apply_claims(&item_effects);
    // `rules/sequenceofevents` settles GIVE and TAKE in one Give phase, before the market - and
    // processes units in report order, which is why nothing moved while the document was being
    // read (`ah-3mwm`).
    working.apply_transfers();
    // Only what settles up to movement, for now: `rules/sequenceofevents` processes "ADVANCE,
    // MOVE and SAIL orders" before every month-long order, so a mover is weighed below with what
    // it holds as it steps off, before a BUILD or PRODUCE where it arrives spends any of it
    // (`ah-i6d0`). The month-long movements follow once it has been weighed.
    working.apply_item_effects(&item_effects, MonthPart::ThroughMovement);
    settle_headcounts(&mut working.units, ruleset);
    // `rules/form`, and only once the market has settled: whether a formed unit dissolves is
    // `semantics.rs`'s judgement, copied onto each row by `apply_item_effects` above, and what
    // reverts from it includes whatever its own BUY brought it - so nothing can be dissolved
    // before `item_effects` has been applied (`ah-dhga`, `ah-l9d9`).
    let dissolved = working.dissolve_empty_forms();
    // Who owns each Caravanserai when the shipments run, now that the month's dissolution is
    // known: a formed unit an owner's `PROMOTE NEW <n>` handed one to is deleted with it when it
    // gained no men (`Game::DeleteEmptyUnits`, `ah-ry88`).
    working.shipping.read_owners(
        report,
        orders_document,
        ruleset.as_ref(),
        &formed_crews(&working.units, &dissolved),
    );
    // `rules/sequenceofevents` processes ADVANCE, MOVE and SAIL before any TRANSPORT, so a unit that
    // moves steps off with what it holds now; goods shipped to it arrive after it has gone, and goods
    // it ships out are still on its back (`ah-ol1d`).
    let stepping_off: Vec<_> = working
        .units
        .iter()
        .map(|working_unit| working_unit.movement_now(ruleset))
        .collect();
    // An overloaded walker "cannot issue a MOVE order" at all (`rules/movement_normal`), so its
    // order's OUT or structure-number steps never run either: it stays in the structure it stood in
    // (`ah-586v`).
    for (working_unit, before) in working.units.iter_mut().zip(before_boardings) {
        working_unit.refused_overloaded = working_unit.refused_as_overloaded(ruleset);
        if working_unit.refused_overloaded {
            working_unit.unit.structure_id = before;
            working_unit.move_origin_cause = None;
            working_unit.move_destination = None;
        }
    }
    working.apply_item_effects(&item_effects, MonthPart::MonthLong);
    // Last of all, because `rules/sequenceofevents` runs TRANSPORT in the month's final phases -
    // after the market, after movement, after production. A sale takes its goods first, and
    // whatever a PRODUCE made this month is there to be sent.
    working.apply_transports(&dissolved);
    // `rules/sequenceofevents`: "Maintenance costs are assessed" after every TRANSPORT phase, so
    // the food upkeep eats comes off last, out of whatever the shipments left (`ah-q490`).
    working.apply_eaten_food(&item_effects);
    // A dissolving row is drawn now (`ah-ty3s.3`), so its weight, capacity and movement are
    // settled exactly like any other formed row's rather than left at `formed_unit`'s defaults.
    for (working_unit, stepping_off) in working.units.iter_mut().zip(stepping_off) {
        if working_unit.move_steps.is_some() {
            working_unit.unit.movement = stepping_off;
        } else {
            working_unit.refresh_movement(ruleset);
        }
    }

    (working.units, dissolved)
}

/// The settled month's formed units that survive to move, as [`crate::movement::fleet::fleet_owner`]
/// weighs them: a row `rules/form` dissolves (`dissolved`, by index) has no men and is deleted
/// before anything moves, so it owns nothing (`Game::DeleteEmptyUnits`, `ah-877p`).
fn formed_crews(
    units: &[WorkingUnit],
    dissolved: &BTreeMap<usize, Option<String>>,
) -> Vec<crate::movement::fleet::FormedCrew> {
    units
        .iter()
        .enumerate()
        .filter(|(index, entry)| entry.formed && !dissolved.contains_key(index))
        .map(|(_, entry)| crate::movement::fleet::FormedCrew {
            unit_id: entry.unit.unit_id.clone(),
            region_id: entry.unit.region_id.clone(),
            key: entry.key(),
            structure_id: entry.unit.structure_id.clone(),
        })
        .collect()
}

/// [`formed_crews`] for a caller holding only the document: the map trace, which follows a hull's
/// owner as the preview does. Empty, and no settle run, when the document forms nobody.
pub(crate) fn formed_crews_of_month(
    report: &crate::report::ParsedReport,
    ruleset: &std::sync::Arc<crate::movement::rules::Ruleset>,
    orders_document: &str,
    ordered: &crate::movement::fleet::OrderedUnits,
) -> Vec<crate::movement::fleet::FormedCrew> {
    if !forms_anybody(orders_document, ruleset) {
        return Vec::new();
    }
    let (units, dissolved) = settle(
        report,
        ruleset,
        orders_document,
        ordered,
        None,
        super::semantics::CheckOptions::default(),
    );
    formed_crews(&units, &dissolved)
}

/// Whether the document opens any `FORM` block this month.
fn forms_anybody(orders_document: &str, ruleset: &Ruleset) -> bool {
    let mut forms = false;
    super::walk::walk(orders_document, Some(ruleset), |event| {
        if let super::walk::Event::Open {
            kind: super::walk::BlockKind::Form,
            depth,
            ..
        } = event
        {
            forms |= depth.turn == 0;
        }
    });
    forms
}

/// Folds each unit's movement order over the answer its ENTER and LEAVE orders gave, recording
/// where it stands on each side of the hex it started the month in and which order put it there.
fn apply_movement_boardings(units: &mut [WorkingUnit]) {
    use crate::movement::orders::{render_order, MoveStep};

    for entry in units.iter_mut() {
        let (Some(steps), Some(command)) = (entry.move_steps.clone(), entry.move_command.clone())
        else {
            continue;
        };
        // `rules/sail` is "SAIL [dir] ..." - it sails the fleet in the directions given, and the
        // structure a sailing unit stands in is the hull carrying it. `rules/move`'s OUT and
        // structure-number directions are the walker's, so a SAIL never unboards anyone here;
        // `LEAVE` remains the order that takes a unit off a hull before it goes.
        if command == "SAIL" {
            continue;
        }
        let standing =
            super::standing::standing_through_move(entry.unit.structure_id.as_deref(), &steps);

        entry.unit.structure_id = standing.origin;
        entry.move_origin_cause = standing
            .origin_cause
            .map(|step| render_order(&command, std::slice::from_ref(&step)));
        let destination_cause = match standing.destination_cause {
            Some(step) => render_order(&command, std::slice::from_ref(&step)),
            // Nothing entered or left anything after the unit crossed out of its starting hex: it
            // walked, and buildings stay where they are. The directions alone are what did it.
            None => {
                let walked: Vec<MoveStep> = steps
                    .iter()
                    .filter(|step| matches!(step, MoveStep::Go(_) | MoveStep::In))
                    .cloned()
                    .collect();
                render_order(&command, &walked)
            }
        };
        entry.move_destination = Some(MoveDestination {
            structure: standing.destination,
            cause: destination_cause,
        });
    }
}

/// One unit this month's `FORM` creates, as the whole month's orders leave it, with the movement
/// its own block wrote.
pub(crate) struct FormedAsOrdered {
    pub(crate) unit: ReportUnit,
    /// `WorkingUnit::move_steps` of the settled row: the route `movement::fleet::OrderedUnits`
    /// recorded under the `FORM` line of the row `Working` took up.
    pub(crate) move_steps: Option<Vec<crate::movement::orders::MoveStep>>,
    /// `WorkingUnit::move_command == Some("SAIL")`.
    pub(crate) sails: bool,
    /// Whether the game keeps it where it is all month: its MOVE refused outright for overload
    /// (`WorkingUnit::refused_as_overloaded`, `ah-586v`), or its fleet kept in port
    /// (`WorkingUnit::fleet_stays`, `ah-zbtx`).
    pub(crate) refused_movement: bool,
}

/// One unit this month's `FORM` creates, as the whole month's orders leave it.
///
/// `None` for an id no `FORM` in this document creates, which includes every real unit number and
/// a `new-<alias>` whose block is not in this document. A dissolving unit **is** returned: the
/// order it was written is still drawn (decision **Q3b'** of `ah-4hux`).
///
/// `formed_in` is the hex the unit was formed in, which `rules/form` makes the only hex its alias
/// names. `Some` hex that forms no unit with that id answers `None`: falling back to the number
/// alone is how an arrival row came to draw another hex's unit. `None` - only
/// `trace_orders_for_remembered_report` passes it - answers the first formed row with that id in
/// settle order.
pub(crate) fn formed_unit_as_ordered(
    report: &crate::report::ParsedReport,
    ruleset: &std::sync::Arc<crate::movement::rules::Ruleset>,
    orders_document: &str,
    formed_in: Option<&str>,
    unit_id: &str,
) -> Option<FormedAsOrdered> {
    // Not an optimisation to skip: without it every trace of an id the report does not carry would
    // run the whole settling pipeline to find nothing.
    if !unit_id.starts_with(FORMED_ID_PREFIX) {
        return None;
    }
    // A `FORM`ed row is looked up on its own; no transport is applied here, so the map's shape
    // is not needed (`ah-7ale.2.1`). Settled, as every movement reading is (`ah-y1yr`).
    let ordered = crate::movement::fleet::OrderedUnits::of_month(
        report,
        orders_document,
        Some(ruleset.as_ref()),
    );
    let (units, _) = settle(
        report,
        ruleset,
        orders_document,
        &ordered,
        None,
        super::semantics::CheckOptions::default(),
    );
    let entry = units.into_iter().find(|entry| {
        entry.formed
            && entry.unit.unit_id == unit_id
            && match formed_in {
                None => true,
                Some(hex) => entry.unit.region_id == hex,
            }
    })?;
    Some(FormedAsOrdered {
        sails: entry.move_command.as_deref() == Some("SAIL"),
        refused_movement: entry.refused_overloaded || entry.kept_in_port(),
        move_steps: entry.move_steps,
        unit: entry.unit,
    })
}

/// A unit the report prints, as the settle leaves it before movement.
pub(crate) struct SettledMovement {
    /// The settled row's movement, weighed as it holds things after GIVE, TAKE and the market.
    pub(crate) movement: Option<crate::report::model::UnitMovement>,
    /// As [`FormedAsOrdered::refused_movement`].
    pub(crate) refused_movement: bool,
}

/// The hover's sentence for every refused or uncounted shipment of the month, in unit and then
/// document order: what the order checks' tests compare their own refusal sentence against, so a
/// test can hold the two places to the same words on one built report (`ah-6ypx`).
#[cfg(test)]
pub(crate) fn transport_issue_sentences(
    report: &crate::report::ParsedReport,
    ruleset: &crate::movement::rules::Ruleset,
    orders_document: &str,
    options: super::semantics::CheckOptions,
) -> Vec<String> {
    let ruleset = std::sync::Arc::new(ruleset.clone());
    let ordered =
        crate::movement::fleet::OrderedUnits::of_month(report, orders_document, Some(&ruleset));
    let geometry = options.geometry;
    let (units, _) = settle(
        report,
        &ruleset,
        orders_document,
        &ordered,
        geometry,
        options,
    );
    units
        .iter()
        .flat_map(|working| working.transport_target_issues.iter())
        .map(|issue| issue.sentence.clone())
        .collect()
}

/// How a unit the report prints moves once this month's orders before movement have run: the
/// settled row's movement, weighed as it holds things after GIVE, TAKE and the market
/// (`rules/sequenceofevents`), and whether that load refuses its MOVE. `None` when the settle has
/// no row for it.
pub(crate) fn settled_movement(
    report: &crate::report::ParsedReport,
    ruleset: &std::sync::Arc<crate::movement::rules::Ruleset>,
    orders_document: &str,
    ordered: &crate::movement::fleet::OrderedUnits,
    unit_id: &str,
) -> Option<SettledMovement> {
    let (units, _) = settle(
        report,
        ruleset,
        orders_document,
        ordered,
        None,
        super::semantics::CheckOptions::default(),
    );
    units
        .into_iter()
        .find(|entry| !entry.formed && entry.unit.unit_id == unit_id)
        .map(|entry| SettledMovement {
            refused_movement: entry.refused_overloaded || entry.kept_in_port(),
            movement: entry.unit.movement,
        })
}

/// What validation measures a shipment with: how far the reports have shown the world, and where
/// each unit ends the month. Both come from one build of the known map (`ah-hc7z`, `ah-b6fz`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ShipmentMeasures {
    pub shown: crate::movement::graph::ShownExtent,
    pub month_end: super::transport::MonthEndHexes,
}

/// The shipment measures, for a caller that checks orders but draws no map.
///
/// Empty - measure from the report - when the document writes no `TRANSPORT`/`DISTRIBUTE` and no
/// directional `MOVE`/`ADVANCE`, which keeps the known map, the settle and the trace off the
/// keystroke path. A walk alone is enough, because maintenance is shared where a unit ends the
/// month, not only a shipment measured from there (`rules/sequenceofevents`,
/// `rules/economy_maintenance`, `ah-n3qb`). A `SAIL` is not: the checks follow a fleet from the
/// report on their own (`ah-bwxp.1`).
///
/// # Errors
///
/// An unusable ruleset or unreadable remembered regions. An unreadable map shape is not an error:
/// the shown extent is still measured and `month_end` is empty, exactly as the two functions this
/// replaced behaved when the shells called them one after the other.
pub fn shipment_measures(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    orders_document: &str,
    map_json: &str,
    options: super::semantics::CheckOptions,
) -> Result<ShipmentMeasures, String> {
    let ruleset = cache
        .ruleset(ruleset_json)
        .map_err(|error| error.to_string())?;
    let remembered: Vec<crate::movement::graph::RememberedRegion> =
        serde_json::from_str(remembered_json)
            .map_err(|error| format!("remembered regions could not be read: {error}"))?;
    let report = cache.classified(raw_report, ruleset_json);
    Ok(measure_shipments(
        &report,
        &ruleset,
        &remembered,
        orders_document,
        crate::movement::graph::geometry_from_json(map_json),
        options,
    ))
}

/// [`shipment_measures`] past its reading of the strings: what a caller holding the parsed report
/// gets, so the semantics tests fill `CheckOptions::month_end` from the same trace the shells do
/// rather than by hand (`ah-sj06`). `geometry` is the map's shape as `geometry_from_json` read it;
/// an `Err` measures the shown extent and leaves `month_end` empty.
pub(crate) fn measure_shipments(
    report: &crate::report::ParsedReport,
    ruleset: &std::sync::Arc<Ruleset>,
    remembered: &[crate::movement::graph::RememberedRegion],
    orders_document: &str,
    geometry: Result<Option<crate::movement::graph::MapGeometry>, String>,
    options: super::semantics::CheckOptions,
) -> ShipmentMeasures {
    use crate::movement::graph::MapKnowledge;

    if !ships_anything(orders_document, ruleset)
        && !moves_anywhere(orders_document, ruleset)
        && !a_formed_unit_walks(report, orders_document, ruleset)
    {
        return ShipmentMeasures::default();
    }
    // Passages are not read: a crossing the faction has not proved names no month end, and one it
    // has is not needed to measure a walk in the same hexes. As the preview does otherwise.
    let map = MapKnowledge::from_remembered(report, remembered);
    // The shown extent reads coordinates only, so it is measured before the shape is.
    let shown = map.shown_extent();
    let Ok(geometry) = geometry else {
        return ShipmentMeasures {
            shown,
            month_end: Default::default(),
        };
    };
    let map = map.with_geometry(geometry);
    let options = super::semantics::CheckOptions {
        shown: shown.clone(),
        ..options
    };
    let ordered = crate::movement::fleet::OrderedUnits::of_month(
        report,
        orders_document,
        Some(ruleset.as_ref()),
    );
    let (units, dissolved) = settle(
        report,
        ruleset,
        orders_document,
        &ordered,
        geometry,
        options,
    );
    let (decided, _) = decide_movement(report, ruleset, &map, &ordered, units, &dissolved);
    ShipmentMeasures {
        shown,
        month_end: month_end_of(&decided),
    }
}

/// Every own unit whose MOVE would cross a wall a report proves, for a caller that checks orders
/// but draws no map. Empty when the document writes no directional MOVE/ADVANCE step, which keeps
/// the known map off the keystroke path, as [`shipment_measures`] does for a document that neither
/// ships nor walks.
///
/// # Errors
///
/// As [`shipment_measures`].
pub fn walled_moves(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    orders_document: &str,
    geometry: Option<crate::movement::graph::MapGeometry>,
) -> Result<super::walls::WalledMoves, String> {
    use crate::movement::graph::MapKnowledge;

    let ruleset = cache
        .ruleset(ruleset_json)
        .map_err(|error| error.to_string())?;
    let remembered: Vec<crate::movement::graph::RememberedRegion> =
        serde_json::from_str(remembered_json)
            .map_err(|error| format!("remembered regions could not be read: {error}"))?;
    if !moves_anywhere(orders_document, &ruleset) {
        return Ok(super::walls::WalledMoves::new());
    }

    let report = cache.classified(raw_report, ruleset_json);
    // The known map itself, not `MapKnowledge::from_remembered`: the warning names a hex by its
    // settlement, which only the known map carries.
    let known = crate::known_map::resolve_known_map(&report, &remembered);
    let map = MapKnowledge::from_known_map(&known).with_geometry(geometry);
    let ordered = crate::movement::fleet::OrderedUnits::of_month(
        &report,
        orders_document,
        Some(ruleset.as_ref()),
    );
    Ok(super::walls::walled_moves_on(
        &report, &ruleset, &known, &map, &ordered,
    ))
}

/// Every own unit whose MOVE would step onto water it needs a ship for (`ah-cwyyq`), for a caller
/// that checks orders but draws no map. Empty when the document writes no directional MOVE/ADVANCE
/// step, as [`walled_moves`] is.
///
/// # Errors
///
/// As [`shipment_measures`].
pub fn watered_moves(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    orders_document: &str,
    geometry: Option<crate::movement::graph::MapGeometry>,
) -> Result<super::water::WateredMoves, String> {
    use crate::movement::graph::MapKnowledge;

    let ruleset = cache
        .ruleset(ruleset_json)
        .map_err(|error| error.to_string())?;
    let remembered: Vec<crate::movement::graph::RememberedRegion> =
        serde_json::from_str(remembered_json)
            .map_err(|error| format!("remembered regions could not be read: {error}"))?;
    if !moves_anywhere(orders_document, &ruleset) {
        return Ok(super::water::WateredMoves::new());
    }

    let report = cache.classified(raw_report, ruleset_json);
    let map = MapKnowledge::from_remembered(&report, &remembered).with_geometry(geometry);
    let ordered = crate::movement::fleet::OrderedUnits::of_month(
        &report,
        orders_document,
        Some(ruleset.as_ref()),
    );
    Ok(super::water::watered_moves_on(
        &report, &ruleset, &map, &ordered,
    ))
}

/// What the known map says about founding a village in each region holding an own unit, once the
/// document writes a `CREATE`, for a caller that checks orders but draws no map (`ah-m24v`). Empty when the document founds nothing, which keeps
/// the known map off the keystroke path, as [`walled_moves`] does.
///
/// # Errors
///
/// As [`shipment_measures`].
pub fn village_sites(
    cache: &mut ReportCache,
    ruleset_json: &str,
    raw_report: &str,
    remembered_json: &str,
    orders_document: &str,
    geometry: Option<crate::movement::graph::MapGeometry>,
) -> Result<super::village_site::VillageSites, String> {
    let ruleset = cache
        .ruleset(ruleset_json)
        .map_err(|error| error.to_string())?;
    let remembered: Vec<crate::movement::graph::RememberedRegion> =
        serde_json::from_str(remembered_json)
            .map_err(|error| format!("remembered regions could not be read: {error}"))?;
    let report = cache.classified(raw_report, ruleset_json);
    Ok(super::village_site::village_sites(
        &report,
        || crate::known_map::resolve_known_map(&report, &remembered),
        orders_document,
        &ruleset,
        geometry,
    ))
}

/// Whether `intents` hold a directional `MOVE`/`ADVANCE` step.
fn walks(intents: &[super::intents::PlacedIntent]) -> bool {
    use super::intents::Intent;
    use crate::movement::orders::MoveStep;

    intents.iter().any(|placed| {
        matches!(
            &placed.intent,
            Intent::Move { steps } if steps.iter().any(|step| matches!(step, MoveStep::Go(_)))
        )
    })
}

/// Whether the document writes any directional `MOVE`/`ADVANCE` step for a unit the report shows.
fn moves_anywhere(orders_document: &str, ruleset: &Ruleset) -> bool {
    super::intents::read_intents(orders_document, Some(ruleset))
        .iter()
        .any(|unit| walks(&unit.intents))
}

/// Whether a `FORM` block of the document writes one: `rules/form` creates the unit before
/// movement (`rules/sequenceofevents`), so it can walk the month it is formed, and a month end
/// that skipped it left a formed walker fed from the hex it left (`ah-6cka`).
fn a_formed_unit_walks(
    report: &crate::report::ParsedReport,
    orders_document: &str,
    ruleset: &Ruleset,
) -> bool {
    let regions: BTreeMap<&str, &crate::report::model::ReportRegion> = report
        .regions
        .iter()
        .flat_map(|region| {
            region
                .units
                .iter()
                .map(move |unit| (unit.unit_id.as_str(), region))
        })
        .collect();
    super::intents::read_formed(orders_document, &regions, Some(ruleset))
        .iter()
        .any(|block| walks(&block.intents))
}

/// Whether the document writes any `TRANSPORT`/`DISTRIBUTE`, which is what the keystroke-path
/// entries check before building the known map.
fn ships_anything(orders_document: &str, ruleset: &Ruleset) -> bool {
    use super::intents::{read_intents, Intent};

    read_intents(orders_document, Some(ruleset))
        .iter()
        .any(|unit| {
            unit.intents
                .iter()
                .any(|placed| matches!(placed.intent, Intent::Transport { .. }))
        })
}

/// Pass one and pass two of the preview: where every settled unit ends the month, how it leaves,
/// and which fleets sail. Extracted so the forecast and `shipment_measures` read one decision
/// (`ah-b6fz`).
fn decide_movement(
    report: &crate::report::ParsedReport,
    ruleset: &std::sync::Arc<crate::movement::rules::Ruleset>,
    map: &crate::movement::graph::MapKnowledge,
    ordered: &crate::movement::fleet::OrderedUnits,
    units: Vec<WorkingUnit>,
    dissolved: &BTreeMap<usize, Option<String>>,
) -> (Vec<Decided>, BTreeMap<(String, String), SailingFleet>) {
    use crate::movement::trace::trace_move;

    // A formed unit aboard can own a hull its reported occupants left (`ah-877p`).
    let formed = formed_crews(&units, dissolved);

    // Two passes, because a passenger's status depends on another unit's trace: the first decides
    // every unit on its own orders and notes which fleets leave, the second carries the units
    // standing in those fleets.
    let mut decided: Vec<Decided> = Vec::new();
    let mut sailing: BTreeMap<(String, String), SailingFleet> = BTreeMap::new();
    // Where a refused SAIL stops a fleet is judged on the report's own map, the one the Problems
    // panel's sail warnings walk (`check_sail_route`): judged on the remembered map, a step this
    // report cannot show would stop a fleet where no warning says it will (`ah-g0fk`). Built on
    // the first fleet that sails, as `check_turn` builds its own, and never for a turn with none.
    let report_map: std::cell::OnceCell<crate::movement::graph::MapKnowledge> =
        std::cell::OnceCell::new();

    for (index, entry) in units.into_iter().enumerate() {
        let mut arrival = None;
        let mut ends_at = None;
        let mut mode = None;

        let dissolving = dissolved.contains_key(&index);
        let mut status = UnitPreviewStatus::Present;

        // The trace runs for a formed unit exactly as for any other: `rules/form` creates it in
        // its parent's hex and `rules/sequenceofevents` does so before movement, so it can walk
        // the same month it is formed (`ah-4hux`). It runs for a dissolving one too - the order
        // the player wrote is still drawn (decision **Q3b'**) - and that row can never name a
        // destination, because a unit that gained nobody has no men and so no stated speed, which
        // is what `trace_move` needs to say where the month ends.
        // A `SAIL` written aboard a priceable hull is not the writer's own course: a fleet takes
        // its course from its **owner** alone (`rules/movement_sailing`, stated once in
        // `movement::fleet::fleet_course`, which the map trace reads too - `ah-ofra`). A `MOVE` is
        // the unit walking off and is still its own business. `Some(None)` here is a hull whose
        // owner named no course: it goes nowhere, so nobody aboard departs.
        let sailed_hull = if entry.move_command.as_deref() == Some("SAIL") {
            report
                .regions
                .iter()
                .find(|region| region.region_id == entry.unit.region_id)
                .and_then(|region| {
                    crate::movement::fleet::priceable_fleet_of(
                        region,
                        ruleset,
                        ordered,
                        &entry.unit,
                    )
                    .map(|hull| (region, hull))
                })
        } else {
            None
        };
        // A hull the game keeps in port - overloaded or short of sailors - goes nowhere either, as
        // the `fleet-overloaded` and `fleet-undercrewed` warnings say (`ah-zbtx`).
        let hull_course: Option<Option<Vec<crate::movement::orders::MoveStep>>> =
            sailed_hull.map(|(region, hull)| {
                crate::movement::fleet::fleet_course(region, ordered, &formed, &hull.structure_id)
                    .steps
                    .filter(|_| !entry.kept_in_port())
                    .map(<[crate::movement::orders::MoveStep]>::to_vec)
            });
        let traced_steps: Option<&[crate::movement::orders::MoveStep]> = match &hull_course {
            Some(course) => course.as_deref(),
            None => entry.move_steps.as_deref(),
        };

        // An overloaded walker is refused its MOVE outright (`rules/movement_normal`): it stays,
        // as the `unit-overloaded` warning says, rather than reading its unknown speed as a
        // departure to nowhere nameable (`ah-586v`).
        let traced_steps = traced_steps.filter(|_| !entry.refused_overloaded);
        if let Some(steps) = traced_steps {
            match trace_move(map, ruleset, &entry.unit, steps, Some(ordered)) {
                // The first month's end is where the unit stands when the next report is written;
                // the rest of a longer journey is later months' business.
                Some(path) => {
                    mode = path.mode;
                    let sailed = sailed_hull
                        .filter(|_| path.passage.is_none())
                        .map(|(_, hull)| {
                            let report_map = report_map.get_or_init(|| {
                                crate::movement::graph::MapKnowledge::from_report(report)
                            });
                            sail_month_end(report_map, ruleset, hull, path.from, steps)
                        });
                    // A walker's step onto water it needs a ship for fails, and so does every
                    // step after it (`rules/move`, `ah-71z6y`), judged as `move-into-water` judges it.
                    let refused = sailed
                        .is_none()
                        .then(|| super::water::refused_water_step(ruleset, map, &entry.unit, &path))
                        .flatten();
                    match month_end(&path, sailed, refused) {
                        Some((month_end, _)) if month_end.id() != entry.unit.region_id => {
                            arrival = Some(month_end.id());
                            ends_at = Some(month_end);
                            status = UnitPreviewStatus::Departing;
                        }
                        // A round trip is not a departure, so only the other changes count. It is
                        // still a walk: every step stands the unit in the open of the hex it enters
                        // (`monthorders.cpp` `DoAMoveOrder`), so where it ends the month is recorded,
                        // which is how the transport check knows it left its structure (`ah-1jl9`).
                        Some((back, taken)) => {
                            if taken > 0 {
                                ends_at = Some(back);
                            }
                        }
                        // The report never said how the unit travels, so the trace cannot say
                        // where the month ends: a departure to nowhere nameable.
                        None => status = UnitPreviewStatus::Departing,
                    }

                    // Through a passage nobody has proved the far side of: where the month ends is
                    // not on any map we have, so this is a departure with no destination to name.
                    // The dock draws `→ …` for exactly this, the same way it does for a passenger
                    // of an untraceable ship. A passage the faction *has* proved is named like any
                    // other journey - the months already run across the crossing (`ah-3u7c.2.2`).
                    if path
                        .passage
                        .as_ref()
                        .is_some_and(|passage| passage.exit.is_none())
                    {
                        status = UnitPreviewStatus::Departing;
                        arrival = None;
                        ends_at = None;
                    }
                }
                None => status = UnitPreviewStatus::Departing,
            }
        }

        // A dissolving row is not standing anywhere next month, so it gets no arrival row however
        // the trace read - it keeps its `departing_to`, which is what draws the arrow. Today the
        // trace can never name a destination for one anyway; this says the intent rather than
        // relying on that.
        if dissolving {
            arrival = None;
            ends_at = None;
        }

        // `TracedPath::mode` is the sail test rather than the order word: it is Sail exactly when
        // the unit is aboard a priceable fleet, which is what the map already draws.
        if status == UnitPreviewStatus::Departing
            && mode == Some(crate::movement::rules::MovementMode::Sail)
        {
            if let Some(structure_id) = entry.unit.structure_id.clone() {
                if let Some(label) = aboard_label(report, &entry.unit.region_id, &structure_id) {
                    sailing.insert(
                        (entry.unit.region_id.clone(), structure_id),
                        SailingFleet {
                            // `None` is a value here, not a miss: a fleet whose destination cannot
                            // be named carries its passengers to nowhere nameable.
                            destination: arrival.clone(),
                            destination_at: ends_at,
                            label,
                        },
                    );
                }
            }
        }

        decided.push(Decided {
            formed: entry.formed,
            dissolving,
            entry,
            status,
            arrival,
            ends_at,
            aboard: None,
            dissolves_into: dissolved.get(&index).cloned().flatten(),
        });
    }

    for decided in &mut decided {
        // A unit with its own movement order keeps its own destination and gets no marker. A row
        // already departing or arriving has been decided by its own orders; a dissolving one is
        // never carried anywhere, because it never exists. A `Present` row that is *formed* is
        // carried like any other passenger: `rules/form` puts the new unit in its parent's
        // structure, so if that structure sails, it sails (`ah-4hux`, decision **Q4b**).
        if decided.entry.move_steps.is_some()
            || decided.status != UnitPreviewStatus::Present
            || decided.dissolving
        {
            continue;
        }
        let Some(structure_id) = decided.entry.unit.structure_id.clone() else {
            continue;
        };
        let Some(fleet) = sailing.get(&(decided.entry.unit.region_id.clone(), structure_id)) else {
            continue;
        };

        decided.status = UnitPreviewStatus::Departing;
        decided.arrival = fleet.destination.clone();
        decided.ends_at = fleet.destination_at;
        decided.aboard = Some(fleet.label.clone());
    }

    (decided, sailing)
}

/// Where this fleet ends the month as the game sees it: the one answer the Problems panel's checks
/// read too ([`fleet_month_end`](crate::movement::sailing::fleet_month_end), `ah-8zqq`), with the
/// hull read the way `check_sail_route` reads it, over the same report-only map the caller passes -
/// so the preview stops a fleet exactly where `sail-between-land-hexes` and
/// `sail-through-neck-of-land` say it "will not move" (`ah-g0fk`), and never on a step the map
/// cannot show. The trace's own `blocked_from` is not used: it guesses the terrain of country
/// nobody has described, and that is doubt, not a refusal.
fn sail_month_end(
    map: &crate::movement::graph::MapKnowledge,
    ruleset: &crate::movement::rules::Ruleset,
    hull: &crate::report::model::Structure,
    from: crate::report::model::Coordinate,
    steps: &[crate::movement::orders::MoveStep],
) -> crate::movement::sailing::FleetMonthEnd {
    use crate::movement::plan::{Hull, Journey};
    let hull = Hull::from_flies(crate::movement::mode::fleet_flies(hull, Some(ruleset)));
    let journey = Journey::enforced(crate::movement::rules::MovementMode::Sail, hull);
    crate::movement::sailing::fleet_month_end(map, ruleset, journey, from, steps)
}

/// Where the coming month ends, and how many directional steps the unit takes to get there: the
/// trace's first month, cut short where the game stops a fleet before it gets that far, or where a
/// walker's `refused` step onto water fails (`rules/move`: "the unit will move multiple times ...
/// until one of the moves fails"; `ah-71z6y`).
fn month_end(
    path: &crate::movement::trace::TracedPath,
    sailed: Option<crate::movement::sailing::FleetMonthEnd>,
    refused: Option<usize>,
) -> Option<(crate::report::model::Coordinate, usize)> {
    let month = path.months.first()?;
    if let Some(refused) = refused.filter(|refused| *refused < month.steps) {
        let before = refused
            .checked_sub(1)
            .and_then(|index| path.steps.get(index))
            .map_or(path.from, |step| step.to);
        return Some((before, refused));
    }
    Some(match sailed {
        Some(sailed) => (sailed.within_month(month.steps, month.ends_at), month.steps),
        None => (month.ends_at, month.steps),
    })
}

/// Where each unit ends the month, from the passes the map is drawn from. A formed unit is keyed
/// by its region as well ([`super::transport::formed_month_end_key`]): its alias is only unique
/// within the hex that formed it, so a bare `new-1` would hand one hex's walker's month end to
/// another's (`ah-b6fz`), and leaving it out fed a formed walker from the hex it left (`ah-6cka`).
fn month_end_of(decided: &[Decided]) -> super::transport::MonthEndHexes {
    decided
        .iter()
        .filter_map(|d| {
            let key = if d.formed {
                super::transport::formed_month_end_key(
                    &d.entry.unit.region_id,
                    &d.entry.unit.unit_id,
                )
            } else {
                d.entry.unit.unit_id.clone()
            };
            Some((key, d.ends_at?))
        })
        .collect()
}

/// One unit's verdict, held between the two passes of the preview.
struct Decided {
    entry: WorkingUnit,
    status: UnitPreviewStatus,
    /// Where the unit ends the month, when the trace could say.
    arrival: Option<String>,
    /// The same hex as a coordinate, for the distance a shipment is measured across (`ah-b6fz`).
    ends_at: Option<crate::report::model::Coordinate>,
    /// Set on the departing row of a unit carried by a fleet: `<name> [<id>]`.
    aboard: Option<String>,
    /// Set on a dissolving row alone: the unit its goods revert to (`ah-ty3s.3`).
    dissolves_into: Option<String>,
    /// This month's `FORM` creates this unit (`ah-4hux`).
    formed: bool,
    /// `rules/form` dissolves this unit before the month ends (`ah-4hux`).
    dissolving: bool,
}

impl Decided {
    /// Whether this unit has a row in the orders preview.
    ///
    /// `changes` is `self.entry.changes()`, passed in because the caller already computed it for
    /// the row itself.
    fn has_preview_row(&self, changes: &[FieldChange]) -> bool {
        // `rules/form` dissolves a unit that gains nobody before the month ends, so it never
        // studied and never held anything to move (`ah-rgkk.3.1`).
        let lives = !self.dissolving;
        !changes.is_empty()
            || self.status == UnitPreviewStatus::Departing
            || self.formed
            || !self.entry.uncounted.is_empty()
            || !self.entry.transport_sent.is_empty()
            || !self.entry.transport_received.is_empty()
            || !self.entry.transport_target_issues.is_empty()
            || self.entry.shipment_unmeasured
            || (lives && self.entry.study.is_some())
            // A builder working only from a sharer's stock changes none of its own items - the
            // debit sits on the lender's row (`charge_shared_material`) - so without this its
            // `built` spend, the one place naming what the structure took, never reached the
            // table and the lent goods vanished without a word (`ah-8r58`). That a BUILD draws on
            // sharers is the engine's (`Run1BuildOrder` through `Unit::GetSharedNum` and
            // `Unit::ConsumeShared`); `newage trident rules/share` states it for production.
            || (lives && !self.entry.built.is_empty())
            // A founder whose helpers laid all of a new ship's work spends nothing itself, and
            // still ends the month aboard it (`ah-ywyf`).
            || (lives && self.entry.new_ship.is_some())
            // A unit that buys five of a tag and sells five of the same tag ends the month holding
            // what it started with, so `changes()` records nothing - and the row would be dropped
            // along with the explanation of why nothing changed (`ah-rgkk.3.1`).
            //
            // `moved_stock` rather than a non-empty log: a cast charged for materials the mage
            // does not hold records a change that takes nothing away (`ah-ofpb.5`), and a row
            // whose every change is one of those has nothing to show - admitting it would put rows
            // on the units table for orders with no effect at all, which is the leak
            // `tests/orders_preview.rs` guards against.
            || (lives && self.entry.item_log.moved_stock())
            // A refused create-artifact cast moves no stock either, but it does have something to
            // show: the material it is short of ends red and its product is struck through
            // (`ah-44at`). An enchantment is never refused outright, so the standing `@cast earm`
            // rows `tests/orders_preview.rs` keeps out stay out.
            || (lives && !self.entry.refused_casts.is_empty())
    }
}

/// A fleet leaving its hex this month, as its passengers need to read it.
struct SailingFleet {
    /// Where the fleet ends the month, or nothing when the trace could not say.
    destination: Option<String>,
    /// The same hex as a coordinate (`ah-b6fz`).
    destination_at: Option<crate::report::model::Coordinate>,
    /// `<name> [<id>]`, for the carried unit's row.
    label: String,
}

/// How a carrying fleet is named to the player: `Wavecrest [329]`.
///
/// The player renames a ship precisely so they can tell two apart, so the name is the half worth
/// showing - `movement::mode::fleet_label`'s kind would read `Longship [329]` for every hull of that
/// kind in the hex. Nothing is said about a hull the report does not list; in practice the trace
/// found the fleet in this same list, so that is a guard rather than a case.
fn aboard_label(
    report: &crate::report::ParsedReport,
    region_id: &str,
    structure_id: &str,
) -> Option<String> {
    let structure = report
        .regions
        .iter()
        .find(|region| region.region_id == region_id)?
        .structures
        .iter()
        .find(|structure| structure.structure_id == structure_id)?;
    Some(crate::report::model::numbered_structure_label(structure))
}

/// The flags a `FORM`ed unit inherits from the unit that formed it.
///
/// `rules/form`: the new unit inherits its parent's flags "with the exception of the guard and
/// autotax flags". Both spellings of each are dropped, matched case-insensitively the way every
/// other flag reader in this crate matches. `under strength` goes too: it is a state the engine
/// prints about a unit rather than a flag a player sets, and a unit created this month has no such
/// history.
pub(crate) fn inherited_flags(parent_flags: &[String]) -> Vec<String> {
    parent_flags
        .iter()
        .filter(|flag| {
            !crate::report::flags::Setting::Guarding
                .spellings()
                .iter()
                .chain(crate::report::flags::Setting::Taxing.spellings().iter())
                .chain(std::iter::once(&"under strength"))
                .any(|excluded| excluded.eq_ignore_ascii_case(flag))
        })
        .cloned()
        .collect()
}

/// The id a `FORM`ed unit is known by until the game issues a real one: `new-1` for `FORM 1`.
///
/// Declared here because [`formed_unit`] writes it and both [`formed_unit_as_ordered`] and
/// `movement::fleet::OrderedUnits` read it back (`ah-4hux`).
pub(crate) const FORMED_ID_PREFIX: &str = "new-";

/// The unit a `FORM n` creates, as it stands at the start of the turn.
///
/// No items, no skills, no men - flags are the one thing it does carry over, because `rules/form`
/// says the new unit inherits its parent's, less the guard and autotax pair. Everything else it
/// comes to hold arrives through this month's orders,
/// exactly as it does for a unit the report shows. That is the whole of what makes it an ordinary
/// unit to the checks, and it is why `semantics` builds it with this function rather than with one
/// of its own - two readings of which units a document forms, and of what they are called, is how
/// the table's rows and the column's figures come to disagree about one turn.
///
/// `flags_at_form` are the former's flags as they stand at the `FORM` line, every flag order
/// written above it applied (`ah-e529`, `ah-78rd`): the engine applies those orders while it parses
/// (`../Atlantis/parseorders.cpp`, each `Game::Process*Order` sets the flag directly) and copies
/// the former's flags at the `FORM` (`Game::ProcessFormOrder`, `temp->CopyFlags(former)`).
pub(crate) fn formed_unit(
    parent: &ReportUnit,
    alias: &str,
    flags_at_form: &[String],
) -> ReportUnit {
    let flags = inherited_flags(flags_at_form);
    ReportUnit {
        unit_id: format!("{FORMED_ID_PREFIX}{alias}"),
        name: format!("Unit (new {alias})"),
        region_id: parent.region_id.clone(),
        faction_id: parent.faction_id.clone(),
        faction_name: parent.faction_name.clone(),
        own: true,
        on_guard: false,
        flags,
        items: Vec::new(),
        skills: Vec::new(),
        // A newly formed unit has cast nothing and been set to cast nothing.
        combat_spell: None,
        can_study: Vec::new(),
        men: 0,
        // Nothing has been given yet, and what is given is counted exactly.
        men_estimated: false,
        men_by_race: Vec::new(),
        weight: None,
        capacity: None,
        movement: None,
        // The game creates the new unit in the same object as the unit forming it.
        structure_id: parent.structure_id.clone(),
        // A unit the orders form is written by this application, not read from a report.
        read: crate::report::model::UnitRead::Complete,
        line_end_unread: false,
        // `parseorders.cpp` `ProcessFormOrder` takes a fresh `Unit` from `GetNewUnit`, whose
        // constructor leaves `describe` unset: the former's description is not copied.
        description: None,
    }
}

/// What `Unit::SetDescribe` keeps of a `DESCRIBE UNIT` token (`unit.cpp`): its `getlegal()`
/// characters (`astring.cpp`, `islegal`), trimmed, or no description at all when there is no
/// token or nothing but spaces survives the filter.
fn engine_description(token: Option<&str>) -> Option<String> {
    const LEGAL_PUNCTUATION: &str = "![],. {}@#$%^&*-_+=;:<>?/~'\\`";
    let kept: String = token?
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || LEGAL_PUNCTUATION.contains(*c))
        .collect();
    // `getlegal` keeps spaces at either end, and the report prints them, but the parser trims
    // them off (`report::unit::split_description`): trimmed here too, the preview says what the
    // next report will read as.
    let kept = kept.trim();
    (!kept.is_empty()).then(|| kept.to_string())
}

/// The far side of a movement order, as the arriving row needs it.
#[derive(Debug, Clone)]
struct MoveDestination {
    /// The structure the unit stands in when the order ends. `None` is outdoors.
    structure: Option<String>,
    /// The order to name for it, already rendered.
    cause: String,
}

/// Which of a month's item effects one call of `Working::apply_item_effects` applies: everything
/// up to and including movement, or the month-long orders after it (`ah-i6d0`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MonthPart {
    ThroughMovement,
    MonthLong,
}

/// One ledger movement applied to a row's items and recorded in its log, as it is applied.
fn apply_item_movement(
    unit: &mut WorkingUnit,
    movement: &super::semantics::ItemMovement,
    ruleset: &Ruleset,
) {
    let stock = match movement.delta.cmp(&0) {
        std::cmp::Ordering::Greater => {
            add_item(
                &mut unit.unit.items,
                &movement.name,
                &movement.tag,
                movement.delta,
            );
            Stock::Moved
        }
        std::cmp::Ordering::Less => {
            // A stock can go negative here - the ledger clamps against a running
            // balance while `give` above clamped against the report's holding, so an
            // overdrawn unit can reach one. `take_item` already drops a stock at or
            // below zero, which is the clamp this column needs; an item already
            // absent (emptied by an earlier movement) has nothing left to remove.
            if let Some(index) = unit
                .unit
                .items
                .iter()
                .position(|item| item.tag.eq_ignore_ascii_case(&movement.tag))
            {
                take_item(&mut unit.unit.items, index, -movement.delta);
                Stock::Moved
            } else {
                Stock::Untouched
            }
        }
        std::cmp::Ordering::Equal => Stock::Untouched,
    };
    // Recorded as it is applied, so the change and whether it moved stock are one
    // fact (`ah-z9g8`). `apply_transfers` has already recorded this month's GIVE and
    // TAKE in the Give phase, and `apply_transports` records after us (`ah-rgkk.3.1`).
    unit.item_log.record(
        ItemChange {
            tag: movement.tag.clone(),
            name: movement.name.clone(),
            delta: movement.delta,
            cause: movement.cause,
            line: movement.line,
            unit_price: movement.unit_price,
            other: movement.other.clone(),
            borrower: movement.borrower.clone(),
            is_man: ruleset.is_man(&movement.tag),
            plural: None,
        },
        stock,
    );
}

/// One unit as the walker holds it: the state being changed, and the report's word for diffing.
struct WorkingUnit {
    unit: ReportUnit,
    original: Option<ReportUnit>,
    formed: bool,
    /// For a formed row, the unit whose orders form it as a sentence names it (`ah-uxaw`,
    /// `naming::former_name`); `None` for a unit the report shows.
    formed_by: Option<String>,
    move_steps: Option<Vec<crate::movement::orders::MoveStep>>,
    /// The movement command as written, upper-cased: `MOVE`, `ADVANCE` or `SAIL`. Kept beside
    /// `move_steps` so a rendered order clause names the word the player actually typed.
    move_command: Option<String>,
    /// Whether the game refuses this unit's own MOVE because it is overloaded as it steps off
    /// ([`WorkingUnit::refused_as_overloaded`], `ah-586v`). Judged in `settle` at the moment the
    /// unit is weighed for its walk, before any TRANSPORT reaches it; read by the preview and the
    /// map trace.
    refused_overloaded: bool,
    /// Whether this unit stands in a fleet the game keeps in port all month, once its own ENTER and
    /// LEAVE have run,
    /// overloaded or short of sailors - `semantics`' judgement, the one the `fleet-overloaded` and
    /// `fleet-undercrewed` warnings read (`UnitItemEffects::fleet_stays`, `ah-zbtx`).
    fleet_stays: bool,
    /// The 1-based line of the `FORM` that created this row, or `None` for a report unit. Read
    /// through [`WorkingUnit::key`].
    form_line: Option<usize>,
    /// `MOVE OUT`/`MOVE 12`/... when a step of the movement order set this unit's structure in the
    /// hex it started in. Read by `changes()`.
    move_origin_cause: Option<String>,
    /// `EVICT by <owner>` when its structure's owner evicted this unit this month (`ah-0ace`).
    /// Read by `changes()`, after a movement step's cause, which runs later.
    evicted_cause: Option<String>,
    /// Where the movement order leaves this unit once it is out of its starting hex, with the
    /// order that put it there. Read when the arriving row is built.
    move_destination: Option<MoveDestination>,
    /// Where this unit stood before any of its boarding orders ran: the report's answer, or for a
    /// formed unit the structure its parent stood in when the FORM was read.
    reported: Option<String>,
    /// Where this unit stands as `FORM` settles, before any ENTER or LEAVE
    /// (`rules/sequenceofevents`): the report's answer, or for a formed unit its former's. What
    /// report order places a formed unit by (`ah-qzxe`); unlike `reported`, an ENTER the former
    /// wrote above the `FORM` does not change it.
    placed_in: Option<String>,
    /// The unit's ENTER and LEAVE orders so far, in the order they were written.
    ///
    /// Kept rather than applied as they are read, because what they mean together is
    /// [`super::standing`]'s to say and only its. The answer is recomputed from the whole list
    /// after each one, so a FORM later in the block still inherits the structure the unit is
    /// standing in by then - `visit` is a mutating walk and other arms read `structure_id`.
    boardings: Vec<BoardingOrder>,
    /// This unit's orders whose effect on its items could not be counted, verbatim, in document
    /// order. Written once by `apply_item_effects`, after the walk that builds every unit here has
    /// finished (`ah-agbm`).
    uncounted: Vec<String>,
    /// Whether `rules/form` dissolves this unit once the market has run, and who its goods revert
    /// to - judged by `semantics.rs` alone, for this preview and the SILVER column both
    /// (`ah-l9d9`). Written once by `apply_item_effects`, from
    /// [`super::semantics::UnitItemEffects::dissolution`].
    dissolution: Option<super::semantics::Dissolution>,
    /// Silver or goods taken from a unit the report does not show in this hex. Written once by
    /// `apply_item_effects` (`ah-agbm`).
    taken_unshown: Vec<TakenUnshown>,
    /// What this unit's `PRODUCE` orders make this month. Written once by `apply_item_effects`
    /// (`ah-ofpb.1`).
    produced: Vec<ProducedItem>,
    /// What this unit's `BUILD` orders spend this month. Written once by `apply_item_effects`
    /// (`ah-ofpb.2`).
    built: Vec<BuildSpend>,
    /// The ship this unit's `BUILD <ship>` begins. Written once by `apply_item_effects`
    /// (`ah-ywyf`).
    new_ship: Option<NewShip>,
    /// What this unit's `CAST` orders create this month. Written once by `apply_item_effects`
    /// (`ah-ofpb.5`).
    created: Vec<CreatedItem>,
    /// This unit's `CAST` orders the game refuses. Written once by `apply_item_effects`
    /// (`ah-44at`).
    refused_casts: Vec<RefusedCast>,
    /// Every item this month's orders move on this row, and whether stock moved (`ah-z9g8`).
    item_log: super::item_change_log::ItemChangeLog,
    /// What this unit's `TRANSPORT`/`DISTRIBUTE` orders send this month. Written once by
    /// `apply_transports`, after everything else has run (`ah-bxgs`).
    transport_sent: Vec<TransportSent>,
    /// What arrives at this unit by another unit's `TRANSPORT`/`DISTRIBUTE` this month. Written
    /// once by `apply_transports` (`ah-bxgs`).
    transport_received: Vec<TransportReceived>,
    /// This unit's settled recruits this month, copied from `UnitItemEffects::recruited` by
    /// `apply_item_effects`. Empty when nothing was recruited and when a `BUY ALL` makes the exact
    /// figure unknowable; `settle_headcounts` reads this to dilute skills by the exact settled
    /// count rather than infer one from the item list's net change (`ah-4a13`).
    recruited: Vec<crate::report::model::ItemAmount>,
    /// This unit's `TRANSPORT`/`DISTRIBUTE` orders whose target the report cannot show as able to
    /// receive. Written once by `apply_transports` (`ah-64wm`).
    transport_target_issues: Vec<TransportTargetIssue>,
    /// A shipment of this unit's whose distance the map cannot measure. Written by
    /// `apply_transport_phase`, never gated on the Transport warning (`ah-7ale.5`).
    shipment_unmeasured: bool,
    /// Why this unit's skills moved this month, one record per merge of arriving men, in the order
    /// the merges ran. Written by `move_between` and by `settle_headcounts` (`ah-rgkk.2.1`).
    skill_merges: Vec<SkillMerge>,
    /// Men credited from a unit the report does not show, whose own skills are unknown and who are
    /// therefore left out of every merge. Written once by `settle_headcounts` (`ah-rgkk.2.1`).
    men_of_unknown_skill: Vec<TakenUnshown>,
    /// `settle_headcounts` skipped this unit because the report could only estimate its headcount,
    /// and it had settled recruits that were therefore never merged in (`ah-rgkk.2.1`).
    recruits_unmerged: bool,
    /// Where this unit's `STUDY` lands next turn, copied from `UnitItemEffects::study` by
    /// `apply_item_effects` (`ah-rgkk.2.2`).
    study: Option<StudyForecast>,
}

/// One settled transfer as `move_between` needs it: everything about the order itself, once
/// `give` and `take` have each resolved which rows it is between.
///
/// A struct rather than six more parameters - `move_between` already takes the two row indices,
/// and clippy's argument limit is a fair reading of how easily two `usize`s and a `bool` are
/// swapped by mistake.
#[derive(Clone, Copy)]
struct Transfer<'a> {
    what: &'a super::forms::Selector,
    amount: &'a super::forms::Amount,
    /// Where the target stands and what each tag does, judged once by `give` or `take`. It also
    /// says which of the two this is: `rules/magic` forbids a mage to GIVE men and says nothing
    /// about TAKE (`ah-t8ei`), and the verdict carries that difference (`ah-amkn`).
    verdict: super::targets::GiveVerdict,
    /// The 1-based document line of the order responsible.
    line: usize,
    /// The transfer's other end as the order wrote it, for the change on the source's side:
    /// `move_between` is reached with a `receiver` only when a row of ours gains the goods.
    party: &'a super::forms::Party,
}

impl WorkingUnit {
    /// How a sentence names this row: `<name> (<id>)`, or `new 1, formed by Ivanhoe (683)` for a
    /// formed one (`ah-uxaw`).
    fn sentence_label(&self) -> String {
        match (
            self.unit.unit_id.strip_prefix(FORMED_ID_PREFIX),
            &self.formed_by,
        ) {
            (Some(alias), Some(former)) => super::naming::formed_unit_phrase(alias, Some(former)),
            _ => super::naming::report_unit_label(&self.unit),
        }
    }

    /// This row as an item change names the other end of a movement: its number, its name, and
    /// for a formed row the unit that formed it (`ah-uxaw`).
    fn as_party(&self) -> ItemChangeParty {
        ItemChangeParty {
            unit_id: self.unit.unit_id.clone(),
            name: Some(self.unit.name.clone()),
            formed_by: self.formed_by.clone(),
        }
    }

    /// What this row holds at the moment `rules/sequenceofevents` would delete it as empty - after
    /// `BUY` and `FORGET`, before `WITHDRAW` (`runorders.cpp` `RunOrders`) - in report-tag order.
    ///
    /// `apply_item_effects` has already applied everything up to movement to `unit.items`, so a
    /// `WITHDRAW` is undone here, and so is any later phase's change already in the log: a deleted
    /// unit never withdraws, produces or builds. A stock that undoing would take below zero was
    /// never there and is dropped.
    fn inventory_when_deleted(&self) -> Vec<crate::report::model::ItemAmount> {
        let mut items = self.unit.items.clone();
        for change in self.item_log.changes() {
            let after_deletion = matches!(
                change.cause,
                ItemChangeCause::Withdrawn
                    | ItemChangeCause::Produced
                    | ItemChangeCause::ProductionSpent
                    | ItemChangeCause::BuildSpent
                    | ItemChangeCause::DrawnFromSharer
                    | ItemChangeCause::CreateSpent
                    | ItemChangeCause::QuestSpent
                    | ItemChangeCause::ExploreSpent
            );
            if after_deletion {
                add_item(&mut items, &change.name, &change.tag, -change.delta);
            }
        }
        items.retain(|item| item.amount > 0);
        items
    }

    /// This row as the movement reader keys it, which is how `settle` finds its route in
    /// `movement::fleet::OrderedUnits` (`ah-74y9`).
    fn key(&self) -> crate::orders::blocks::OrderedUnitKey {
        match self.form_line {
            Some(line) => crate::orders::blocks::OrderedUnitKey::Formed(line),
            None => crate::orders::blocks::OrderedUnitKey::shown(&self.unit.unit_id),
        }
    }

    /// Which order put this unit where it is standing, for the `structureId` change.
    ///
    /// A movement step wins where there was one, because it runs last. Failing that the boarding
    /// orders say it: `rules/enter` - "If issued from inside another object, the unit will first
    /// leave the object it is currently in" - is why the last ENTER is the whole answer and needs
    /// no LEAVE beside it.
    fn structure_change_cause(&self) -> Option<String> {
        if let Some(cause) = &self.move_origin_cause {
            return Some(cause.clone());
        }
        if let Some(cause) = &self.evicted_cause {
            return Some(cause.clone());
        }
        if let Some(BoardingOrder::Enter(id)) = self
            .boardings
            .iter()
            .rev()
            .find(|boarding| matches!(boarding, BoardingOrder::Enter(_)))
        {
            return Some(format!("ENTER {id}"));
        }
        self.boardings
            .iter()
            .any(|boarding| matches!(boarding, BoardingOrder::Leave))
            .then(|| "LEAVE".to_string())
    }

    /// The fields the orders changed, each with what the report said.
    ///
    /// Formatted for a tooltip rather than typed, because "was: ..." is all the interface does
    /// with an original. A formed unit has no original and so never any changes.
    fn changes(&self) -> Vec<FieldChange> {
        let Some(original) = &self.original else {
            return Vec::new();
        };
        let mut changes = Vec::new();
        let mut change = |field: &str, changed: bool, original: String| {
            if changed {
                changes.push(FieldChange {
                    field: field.to_string(),
                    original,
                    cause: None,
                });
            }
        };

        change(
            "name",
            self.unit.name != original.name,
            original.name.clone(),
        );
        change(
            "onGuard",
            self.unit.on_guard != original.on_guard,
            if original.on_guard { "yes" } else { "no" }.to_string(),
        );
        change(
            "flags",
            self.unit.flags != original.flags,
            original.flags.join(", "),
        );
        // Silver is answered for by the SILVER column alone (`ah-6m7b.5.1`), so a month that only
        // moved money neither marks the ITEMS cell as a projection nor leaves a silver token in
        // the string its popup pairs each line against.
        let held_now = without_silver(&self.unit.items);
        let held_then = without_silver(&original.items);
        change(
            "items",
            held_now != held_then,
            held_then
                .iter()
                .map(|item| format!("{} {}", item.amount, item.tag))
                .collect::<Vec<_>>()
                .join(", "),
        );
        change(
            "skills",
            self.unit.skills != original.skills,
            original
                .skills
                .iter()
                .map(|skill| format!("{} {} ({})", skill.tag, skill.level, skill.points))
                .collect::<Vec<_>>()
                .join(", "),
        );
        change(
            "men",
            self.unit.men != original.men,
            original.men.to_string(),
        );
        change(
            "description",
            self.unit.description != original.description,
            original.description.clone().unwrap_or_default(),
        );
        if self.unit.structure_id != original.structure_id {
            changes.push(FieldChange {
                field: "structureId".to_string(),
                original: original.structure_id.clone().unwrap_or_default(),
                cause: self.structure_change_cause(),
            });
        }
        let original_status = original.movement.map(|movement| movement.status);
        let current_status = self.unit.movement.map(|movement| movement.status);
        if original_status != current_status {
            if let Some(status) = original_status {
                changes.push(FieldChange {
                    field: "movement".to_string(),
                    original: movement_status_label(status).to_string(),
                    cause: None,
                });
            }
        }
        changes
    }

    /// Whether this row had already begun magic **when the report was printed** (`ah-ndp9`).
    ///
    /// The report's own list, not `self.unit.skills`: this table is mutated as the walk runs -
    /// `move_between` merges arriving men's skills into a receiver - and a unit that takes a
    /// mage's leader mid-document would otherwise read as a mage here while `apply_transfers`,
    /// which asks the report, says it is not. One policy on every surface is exactly what
    /// `orders::magic` exists for. A formed unit has no original and no skills, so it is never a
    /// mage either way.
    fn is_mage_as_reported(&self, ruleset: &Ruleset) -> bool {
        super::magic::is_mage(ruleset, self.reported_skills())
    }

    /// This unit's skills as the report printed them - none for a unit formed this month.
    fn reported_skills(&self) -> &[crate::report::model::Skill] {
        self.original
            .as_ref()
            .map_or(&[][..], |original| original.skills.as_slice())
    }

    /// This unit's movement as its items stand right now: the report's own answer while its items
    /// are unchanged, the report's answer again when an order's effect could not be counted, and
    /// otherwise rebuilt from the items (`rules/sequenceofevents` weighs a unit as it holds them).
    fn movement_now(&self, ruleset: &Ruleset) -> Option<crate::report::model::UnitMovement> {
        if !self.formed
            && self
                .original
                .as_ref()
                .is_some_and(|original| self.unit.items == original.items)
        {
            return self.unit.movement;
        }
        if !self.uncounted.is_empty()
            || self
                .created
                .iter()
                .any(|created| created.fewest != created.most)
        {
            return self.original.as_ref().and_then(|unit| unit.movement);
        }
        let mut movement = self
            .carrying(ruleset)
            .and_then(crate::movement::mode::movement_for_carrying)
            .or_else(|| self.original.as_ref().and_then(|unit| unit.movement));
        // The other half of the clear in `report::composition::classify_units`: only the ruleset
        // can say whether a fourth capacity figure means anything, and this is the preview path's
        // own rebuild of it.
        if ruleset.swimming().is_none() {
            if let Some(movement) = movement.as_mut() {
                movement.swim = crate::report::model::SwimCapacity::Absent;
            }
        }
        movement
    }

    /// What this unit carries and can carry as its items stand right now, by the one rule the
    /// overload check reads too (`movement::mode::carrying_after_transfers`, `ah-2xw5`): the
    /// report's printed weight repriced by every change since, and the capacities rebuilt from the
    /// list. A formed unit starts from nothing. `None` while nobody is in the unit - there is no
    /// movement to show then, and the report's own line stands.
    fn carrying(&self, ruleset: &Ruleset) -> Option<crate::movement::mode::Carrying> {
        let people = self.unit.items.iter().any(|item| {
            item.amount > 0
                && ruleset
                    .find_item(&item.tag)
                    .is_some_and(|item| item.kind == crate::movement::rules::ItemKind::Man)
        });
        if !people {
            return None;
        }
        let stepping_off: Vec<(&str, i64)> = self
            .unit
            .items
            .iter()
            .map(|item| (item.tag.as_str(), item.amount))
            .collect();
        let (reported_weight, reported_items) = match &self.original {
            Some(original) => (original.weight, original.items.as_slice()),
            None => (Some(0), &[][..]),
        };
        Some(crate::movement::mode::carrying_after_transfers(
            reported_weight,
            reported_items,
            &stepping_off,
            Some(ruleset),
        ))
    }

    /// Whether a fleet the game keeps in port holds this unit there: it is aboard one
    /// ([`WorkingUnit::fleet_stays`]) and follows the hull - writing no movement of its own, or a
    /// `SAIL` - rather than walking off it on its own `MOVE` (`ah-zbtx`).
    fn kept_in_port(&self) -> bool {
        self.fleet_stays && matches!(self.move_command.as_deref(), None | Some("SAIL"))
    }

    /// Whether the game refuses this unit's own `MOVE` or `ADVANCE` because it is overloaded:
    /// `rules/movement_normal` - "Otherwise the unit cannot issue a MOVE order" - so it stays
    /// where it is all month (`ah-586v`). The verdict is `movement::mode::overload`, the one the
    /// `unit-overloaded` warning reads (`ah-v0e3`), so the units list, the map and the warning
    /// agree; this supplies its input - the load as the unit steps off and the report's printed
    /// `Capacity:` line. A unit whose items this month leaves alone is judged by the report's own
    /// printed movement, the game's word for it, exactly as `movement_now` reads it. Where the
    /// load or the allowance cannot be told, the ordered departure stands, as the check stays
    /// silent then too.
    ///
    /// Never a `SAIL`: a fleet is judged by what its hull carries (`rules/movement_sailing`), not
    /// by the unit's own legs.
    fn refused_as_overloaded(&self, ruleset: &Ruleset) -> bool {
        if self.move_steps.is_none() || self.move_command.as_deref() == Some("SAIL") {
            return false;
        }
        if !self.formed
            && self
                .original
                .as_ref()
                .is_some_and(|original| self.unit.items == original.items)
        {
            return self
                .unit
                .movement
                .is_some_and(|movement| movement.status == UnitMovementStatus::Overloaded);
        }
        self.carrying(ruleset).is_some_and(|carrying| {
            crate::movement::mode::overload(carrying, self.original.as_ref()).is_some()
        })
    }

    fn refresh_movement(&mut self, ruleset: &Ruleset) {
        self.unit.movement = self.movement_now(ruleset);
    }
}

fn movement_status_label(status: UnitMovementStatus) -> &'static str {
    match status {
        UnitMovementStatus::Overloaded => "Overloaded",
        UnitMovementStatus::Fly => "Flying",
        UnitMovementStatus::Ride => "Riding",
        UnitMovementStatus::Walk => "Walking",
    }
}

/// The walker's state across the document.
struct Working {
    units: Vec<WorkingUnit>,
    /// Index by unit id, for `unit` lines and GIVE targets.
    by_id: BTreeMap<String, usize>,
    /// Index by `(region id, alias)`, because `NEW n` names are per-hex: any own unit in the same
    /// hex may give to a sibling's formed unit.
    by_alias: BTreeMap<(String, String), usize>,
    /// The unit whose block the walker is inside.
    current: Option<usize>,
    /// What each `FORM` creates and who each order belongs to, decided once for every reader of the
    /// document ([`super::blocks::FormBlocks`], `ah-0vc6`).
    forms: super::blocks::FormBlocks,
    /// The row of each unit `forms` records, at the same index.
    formed_rows: Vec<usize>,
    /// Consulted only to tell people from equipment when a GIVE moves a race.
    ruleset: std::sync::Arc<crate::movement::rules::Ruleset>,
    /// Every `TRANSPORT`/`DISTRIBUTE` this document writes, in document order, to be applied once
    /// everything else has been. `rules/sequenceofevents` runs transport in the month's last
    /// phases, after the market and after production, so a sale written below a transport still
    /// takes its goods first (`ah-bxgs`).
    transports: Vec<PendingTransport>,
    /// `(sender index, 1-based document line)` of every shipment the ledger found the sender's month
    /// could not pay for, filled by `apply_item_effects` and read by `apply_transport_phase`
    /// (`ah-7ale.4`).
    refused_shipments: std::collections::BTreeSet<(usize, usize)>,
    /// `(sender index, 1-based document line)` of every `ALL SILV` shipment that moves nothing
    /// (refused, possibly refused, out of reach or unmeasured), with the
    /// silver it would have taken as it ran - the ledger's figure, since this walk does not
    /// spend silver on STUDY or CAST (`ah-7jsv`). Filled by `apply_item_effects`, read by
    /// `goods_named`.
    unshipped_silver: BTreeMap<(usize, usize), i64>,
    /// `(sender index, 1-based document line)` of every exact-amount shipment whose sender holds
    /// none of the item as it runs - the ledger's answer, which the order's warning reads too, so
    /// the two say the same thing (`ah-19f7`). Filled by `apply_item_effects`, read by
    /// `warned_goods`.
    nothing_to_ship: std::collections::BTreeSet<(usize, usize)>,
    /// `(sender index, 1-based document line)` of every exact shipment of goods its sharers lend
    /// to, with the ledger's draw resolved to rows ([`super::semantics::Ledger::shipment_draws`],
    /// `ah-653s5`). Filled by `apply_item_effects`, read by `apply_transport_phase`: this walk
    /// applies the draw, and never works out on its own who lends a shipment what.
    shipment_draws: BTreeMap<(usize, usize), LedgerDraw>,
    /// Every unit id the report names, ours and everyone else's. A target in here but not in
    /// `by_id` is a unit we can see and cannot project; one in neither is what the hover calls
    /// "which your report does not show" (`ah-bxgs`).
    known_units: std::collections::BTreeSet<String>,
    /// Every unit id the report shows in each region, ours and everyone else's, keyed by region id.
    ///
    /// `known_units` above is report-wide and answers `ah-bxgs`'s TRANSPORT question, which reaches
    /// across hexes. A `GIVE` is settled in one hex - `rules/sequenceofevents` runs it in phase 4,
    /// before anything moves in phase 9 - so the test a target needs is per-region, and the two
    /// must not be confused (`ah-vcp8.2`).
    shown_in_region: BTreeMap<String, std::collections::BTreeSet<String>>,
    /// What the standing rule knows about each hex the report shows ([`HexStandings`],
    /// `ah-6udn`): which structures an ENTER can name, and where a LEAVE can be refused at sea.
    hexes: HexStandings,
    /// Every unit id the report shows that is not ours. A `TAKE` naming one of these is refused
    /// outright - `rules/take` confines a TAKE to "another unit in the same faction" - and must
    /// not be mistaken for the bounded optimism a take from a unit the report never shows gets.
    foreign_units: std::collections::BTreeSet<String>,
    /// Every `GIVE` and `TAKE` this document writes, applied only once the whole document has
    /// been read: `rules/sequenceofevents` settles both in one Give phase, in an order that is
    /// not the order their blocks were written in (`ah-3mwm`). The rule itself, and the sort that
    /// obeys it, are [`in_report_order`]'s.
    transfers: Vec<PendingTransfer<'static>>,
    /// Everything a shipment's measurement reads, shared with the orders advisory and the shipping
    /// bill so the three cannot measure one line differently (`ah-t6fq`).
    shipping: super::transport::Shipping,
    /// Each region's coordinate, by the `region_id` every `ReportUnit` carries - the sending end
    /// of a shipment, including a unit this document forms, whose `unit_id` the report never
    /// printed but whose `region_id` its parent's row supplies (`ah-7ale.2.1`).
    hex_of_region: BTreeMap<String, crate::report::model::Coordinate>,
    /// Which advisory checks are on, for the refusals the forecast makes itself (`ah-7ale.2.2.2`).
    options: super::semantics::CheckOptions,
    /// The region ids nobody may guard in ([`crate::movement::rules::Ruleset::allows_guard_in`]):
    /// `Game::DoGuard1Orders` (`../Atlantis/runorders.cpp`) clears a `GUARD 1` there, so the
    /// preview never shows it taken (`ah-r5018`).
    unguardable: std::collections::BTreeSet<String>,
}

/// Takes a refused guard off a unit's flags and its `on_guard`, as `Game::DoGuard1Orders`
/// (`../Atlantis/runorders.cpp`) sets its guard to `GUARD_NONE` (`ah-r5018`, `ah-pf4xo`).
fn clear_guard(unit: &mut crate::report::model::ReportUnit) {
    crate::report::flags::apply(
        &mut unit.flags,
        crate::report::flags::FlagChange::Toggle {
            setting: crate::report::flags::Setting::Guarding,
            on: false,
        },
    );
    unit.on_guard = crate::report::flags::is_guarding(&unit.flags);
}

/// What the report can say about a named `TRANSPORT`/`DISTRIBUTE` target (`ah-64wm`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TransportTargetOutcome {
    /// One of ours, with the quartermaster skill, owning a Caravanserai: the goods go.
    Eligible,
    Refused(TransportTargetReason),
}

/// [`super::semantics::ShipmentDraw`] with each sharer resolved to its row (`ah-653s5`).
#[derive(Debug, Clone)]
struct LedgerDraw {
    tag: String,
    sharers: Vec<(usize, i64)>,
}

impl LedgerDraw {
    fn total(&self) -> i64 {
        self.sharers.iter().map(|(_, lent)| lent).sum()
    }
}

/// One `TRANSPORT`/`DISTRIBUTE` order, held until the month's other orders have been worked out
/// (`ah-bxgs`).
struct PendingTransport {
    /// TRANSPORT or DISTRIBUTE, which `CheckTransportOrders` checks differently (`ah-g4bz`).
    order: super::transport::ShipmentOrder,
    sender: usize,
    /// The receiving row, when the target is one of ours. `None` for an ally's quartermaster or a
    /// unit number the report does not carry, which `Working::transport_target` settles before
    /// anything moves (`ah-64wm`).
    receiver: Option<usize>,
    /// The region where a `NEW` alias is valid. Resolved after the full document is read, so a
    /// shipment can name a unit whose FORM appears later.
    alias_region: Option<String>,
    /// The unit number as the order wrote it, for the hover.
    to: String,
    /// `true` when `to` appears nowhere in the report at all.
    to_unshown: bool,
    what: super::forms::Selector,
    amount: super::forms::Amount,
    /// Where the line stood in the document, kept privately so phase execution can restore
    /// document order on `transport_sent`/`transport_received` afterwards (`ah-d0ku`).
    sequence: usize,
    /// The 1-based document line, the key `UnitItemEffects::refused_shipments` names a shipment by
    /// (`ah-7ale.4`).
    line: usize,
}

impl Working {
    fn over_own_units(
        report: &crate::report::ParsedReport,
        ruleset: std::sync::Arc<crate::movement::rules::Ruleset>,
        geometry: Option<crate::movement::graph::MapGeometry>,
        options: super::semantics::CheckOptions,
    ) -> Self {
        let mut units = Vec::new();
        let mut by_id = BTreeMap::new();
        for unit in report.own_units() {
            by_id.insert(unit.unit_id.clone(), units.len());
            units.push(WorkingUnit {
                unit: unit.clone(),
                original: Some(unit.clone()),
                formed: false,
                formed_by: None,
                move_steps: None,
                move_command: None,
                refused_overloaded: false,
                fleet_stays: false,
                form_line: None,
                move_origin_cause: None,
                evicted_cause: None,
                move_destination: None,
                reported: unit.structure_id.clone(),
                placed_in: unit.structure_id.clone(),
                boardings: Vec::new(),
                uncounted: Vec::new(),
                dissolution: None,
                taken_unshown: Vec::new(),
                produced: Vec::new(),
                built: Vec::new(),
                new_ship: None,
                created: Vec::new(),
                refused_casts: Vec::new(),
                item_log: super::item_change_log::ItemChangeLog::default(),
                transport_sent: Vec::new(),
                transport_received: Vec::new(),
                recruited: Vec::new(),
                transport_target_issues: Vec::new(),
                shipment_unmeasured: false,
                skill_merges: Vec::new(),
                men_of_unknown_skill: Vec::new(),
                recruits_unmerged: false,
                study: None,
            });
        }
        let known_units: std::collections::BTreeSet<String> =
            report.units().map(|unit| unit.unit_id.clone()).collect();
        // The skill set, the levels and the target facts are all read from the report and the
        // catalogue by `super::transport`, which the orders advisory reads too - so the forecast
        // and the sentence cannot disagree about one shipment (`ah-7ale.2.2.1`).
        // The settle's `geometry` wins over `options.geometry`: the preview is handed the map's
        // shape separately.
        let shipping = super::transport::Shipping::read(
            report,
            &ruleset,
            &super::semantics::CheckOptions {
                geometry,
                ..options.clone()
            },
        );
        let mut shown_in_region: BTreeMap<String, std::collections::BTreeSet<String>> =
            BTreeMap::new();
        let mut hex_of_region: BTreeMap<String, crate::report::model::Coordinate> = BTreeMap::new();
        let hexes = HexStandings::of(report, Some(&ruleset));
        let unguardable = report
            .regions
            .iter()
            .filter(|region| !ruleset.allows_guard_in(&region.terrain))
            .map(|region| region.region_id.clone())
            .collect();
        for region in &report.regions {
            hex_of_region.insert(region.region_id.clone(), region.coordinate);
            let shown = shown_in_region.entry(region.region_id.clone()).or_default();
            for unit in &region.units {
                shown.insert(unit.unit_id.clone());
            }
        }
        Self {
            units,
            by_id,
            by_alias: BTreeMap::new(),
            current: None,
            forms: super::blocks::FormBlocks::new(),
            formed_rows: Vec::new(),
            ruleset,
            transports: Vec::new(),
            refused_shipments: std::collections::BTreeSet::new(),
            unshipped_silver: BTreeMap::new(),
            nothing_to_ship: std::collections::BTreeSet::new(),
            shipment_draws: BTreeMap::new(),
            shipping,
            known_units,
            shown_in_region,
            hexes,
            foreign_units: report
                .units()
                .filter(|unit| !unit.own)
                .map(|unit| unit.unit_id.clone())
                .collect(),
            transfers: Vec::new(),
            hex_of_region,
            options,
            unguardable,
        }
    }

    /// Folds one event from [`super::walk`] into the units being built.
    ///
    /// The walk settles the block bookkeeping - nesting, which closer belongs to which opener, an
    /// unclosed block abandoned at the next `unit` line or `#` directive - so only the semantics
    /// specific to a preview are left here: a `FORM` at top level starts describing a new unit, an
    /// order at top level is applied to whichever unit (formed or not) is currently active, and
    /// anything at `depth.turn > 0` is next month's and changes nothing.
    fn visit(&mut self, event: super::walk::Event<'_>) {
        use super::blocks::{Hexes, Step};
        use super::walk::Event;

        let by_id = &self.by_id;
        let units = &self.units;
        let hex_of = |unit: &str| {
            by_id
                .get(unit)
                .map(|&index| units[index].unit.region_id.clone())
        };
        let step = self
            .forms
            .visit(&event, Some(self.ruleset.as_ref()), Hexes::Of(&hex_of));
        match (step, event) {
            (_, Event::Unit(line)) => {
                self.current = line
                    .arguments
                    .first()
                    .and_then(|id| self.by_id.get(&id.text))
                    .copied();
            }
            // `#atlantis` and `#end` bound the document; neither leaves a unit's block open.
            (_, Event::Directive(_)) => self.current = None,
            (Step::Formed(index), Event::Open { line, .. }) => self.open_form(index, line.number),
            (Step::Order { flag }, Event::Order { line, .. }) => {
                self.read_order(line.command, line.arguments, line.number, flag);
            }
            _ => {}
        }
    }

    /// The unit the next order belongs to: the formed unit being described, or the block's own.
    fn active(&self) -> Option<usize> {
        match self.forms.owner() {
            super::blocks::Owner::Block => self.current,
            super::blocks::Owner::Formed(index) => Some(self.formed_rows[*index]),
            super::blocks::Owner::Nobody => None,
        }
    }

    /// Dissolves every formed unit that gained nobody, handing its goods to the first own unit the
    /// report shows in that region (`rules/form`: "If no recruits are gained at all, the empty
    /// unit will be dissolved, and the silver and any other items it was given will revert to the
    /// first unit you have in that region"). The engine hands on more than the rule says: its
    /// `ARegion::Kill` moves the whole inventory, so what the unit took or bought goes too
    /// (`ah-308c`).
    ///
    /// Returns the indices of the dissolved rows rather than removing them: `by_id`, `by_alias`
    /// and every queued `PendingTransport` store indices into `self.units`, so the entries stay
    /// put and the caller filters them out while rendering. `apply_transports` is given the same
    /// set and drops what a dissolved row had queued: the engine deleted it before any TRANSPORT.
    /// Each index carries its recipient's label, as `<name> (<id>)`, or `None` where the region
    /// shows no own unit for the goods to revert to (`ah-ty3s.3`).
    fn dissolve_empty_forms(&mut self) -> BTreeMap<usize, Option<String>> {
        let mut dissolved = BTreeMap::new();
        for index in 0..self.units.len() {
            // Whether it dissolves, and into whom, is `semantics.rs`'s judgement, which the SILVER
            // column reads too - never re-derived here from this walk's own headcount, so the two
            // surfaces cannot disagree about a dissolving unit (`ah-l9d9`).
            let Some(dissolution) = self.units[index].dissolution.clone() else {
                continue;
            };
            let region_id = self.units[index].unit.region_id.clone();
            // A region with no own report unit has nobody to revert to, and then nothing is taken
            // from the dissolving row either: taking first and discarding what could not be
            // handed over would destroy the goods.
            let Some(recipient) = dissolution.reverts_to.and_then(|first_id| {
                self.units.iter().position(|unit| {
                    unit.unit.region_id == region_id
                        && unit.original.is_some()
                        && unit.unit.unit_id == first_id
                })
            }) else {
                dissolved.insert(index, None);
                continue;
            };
            // Everything it holds at the point the engine deletes it, however it came by it:
            // `runorders.cpp` `RunOrders` runs `DeleteEmptyUnits` after `BUY` and `FORGET`, and
            // `ARegion::Kill` adds every item that is not a soldier to the first unit's stock -
            // what it was given, what it `TAKE`s and what it `BUY`s alike (`ah-308c`).
            for item in self.units[index].inventory_when_deleted() {
                // `ARegion::Kill` skips `IsSoldier` items - men and monsters - which an empty unit
                // holds none of.
                if self.ruleset.is_man(&item.tag) {
                    continue;
                }
                add_item(
                    &mut self.units[recipient].unit.items,
                    &item.name,
                    &item.tag,
                    item.amount,
                );
                let dissolving = self.units[index].as_party();
                // `Stock::Moved` keeps the row where the revert was silver alone (`ah-6m7b.5.1`).
                self.units[recipient].item_log.record(
                    ItemChange {
                        tag: item.tag.clone(),
                        name: item.name.clone(),
                        delta: item.amount,
                        cause: ItemChangeCause::GiftReverted,
                        // Not an order the player wrote: the engine does it because the unit
                        // gained nobody.
                        line: None,
                        unit_price: None,
                        other: Some(dissolving),
                        borrower: None,
                        is_man: false,
                        plural: None,
                    },
                    Stock::Moved,
                );
            }
            let ruleset = std::sync::Arc::clone(&self.ruleset);
            self.units[index]
                .unit
                .items
                .retain(|item| ruleset.is_man(&item.tag));
            dissolved.insert(index, Some(self.units[recipient].sentence_label()));
        }
        dissolved
    }

    /// Takes the food maintenance eats off each unit that held it, recording each as
    /// [`ItemChangeCause::EatenForUpkeep`] (`ah-q490`).
    fn apply_eaten_food(
        &mut self,
        effects: &BTreeMap<super::semantics::UnitKey, super::semantics::UnitItemEffects>,
    ) {
        for unit in &mut self.units {
            let Some(effect) = effects.get(&super::semantics::unit_key(
                &unit.unit.region_id,
                &unit.unit.unit_id,
            )) else {
                continue;
            };
            for movement in &effect.eaten {
                // Only what the unit still holds: the passes price steps 1 and 2 before any
                // TRANSPORT, so a unit that shipped its food away would otherwise be said to eat
                // food it no longer has. Nothing held, nothing said.
                let Some(index) = unit
                    .unit
                    .items
                    .iter()
                    .position(|item| item.tag.eq_ignore_ascii_case(&movement.tag))
                else {
                    continue;
                };
                let eaten = (-movement.delta).min(unit.unit.items[index].amount);
                if eaten <= 0 {
                    continue;
                }
                take_item(&mut unit.unit.items, index, eaten);
                unit.item_log.record(
                    ItemChange {
                        tag: movement.tag.clone(),
                        name: movement.name.clone(),
                        delta: -eaten,
                        cause: movement.cause,
                        line: None,
                        unit_price: None,
                        other: movement.other.clone(),
                        borrower: None,
                        is_man: false,
                        plural: None,
                    },
                    Stock::Moved,
                );
            }
        }
    }

    /// Applies what `BUY`, `SELL` and `WITHDRAW` move into or out of each unit's item
    /// list, and records what could not be counted at all - `super::semantics::item_effects`'s
    /// seam onto the ledger the same settlement already prices (`ah-agbm`).
    ///
    /// `GIVE` and `TAKE` are not read here: `Working::apply_transfers` has already settled the
    /// whole Give phase in report order, and the ledger records no movement for either for
    /// exactly that reason - applying one again here would move it twice (`ah-3mwm`).
    fn apply_item_effects(
        &mut self,
        effects: &BTreeMap<super::semantics::UnitKey, super::semantics::UnitItemEffects>,
        part: MonthPart,
    ) {
        let in_part = |phase: super::phases::StatePhase| match part {
            MonthPart::ThroughMovement => phase <= super::phases::StatePhase::Movement,
            MonthPart::MonthLong => phase > super::phases::StatePhase::Movement,
        };
        if part == MonthPart::MonthLong {
            for unit in &mut self.units {
                let Some(effect) = effects.get(&super::semantics::unit_key(
                    &unit.unit.region_id,
                    &unit.unit.unit_id,
                )) else {
                    continue;
                };
                for movement in effect.moved.iter().filter(|m| in_part(m.phase)) {
                    apply_item_movement(unit, movement, &self.ruleset);
                }
            }
            return;
        }
        let mut draws = Vec::new();
        for (index, unit) in self.units.iter().enumerate() {
            let Some(effect) = effects.get(&super::semantics::unit_key(
                &unit.unit.region_id,
                &unit.unit.unit_id,
            )) else {
                continue;
            };
            for line in &effect.refused_shipments {
                if let Ok(line) = usize::try_from(*line) {
                    self.refused_shipments.insert((index, line));
                }
            }
            for (line, left) in &effect.unshipped_silver {
                if let Ok(line) = usize::try_from(*line) {
                    self.unshipped_silver.insert((index, line), *left);
                }
            }
            for line in &effect.nothing_to_ship {
                if let Ok(line) = usize::try_from(*line) {
                    self.nothing_to_ship.insert((index, line));
                }
            }
            for (line, draw) in &effect.shipment_draws {
                if let Ok(line) = usize::try_from(*line) {
                    let draw = self.ledger_draw(index, draw);
                    draws.push(((index, line), draw));
                }
            }
        }
        self.shipment_draws.extend(draws);
        // Cloned before the loop: `self.units` is borrowed mutably by it.
        let ruleset = std::sync::Arc::clone(&self.ruleset);
        for unit in &mut self.units {
            let Some(effect) = effects.get(&super::semantics::unit_key(
                &unit.unit.region_id,
                &unit.unit.unit_id,
            )) else {
                continue;
            };
            for movement in effect.moved.iter().filter(|m| in_part(m.phase)) {
                apply_item_movement(unit, movement, &ruleset);
            }
            unit.uncounted = effect.uncounted.clone();
            unit.dissolution = effect.dissolution.clone();
            unit.recruited = effect.recruited.clone();
            unit.study = effect.study.clone();
            unit.produced = effect
                .moved
                .iter()
                .filter(|movement| movement.cause == ItemChangeCause::Produced)
                .map(|movement| ProducedItem {
                    amount: movement.delta,
                    tag: movement.tag.clone(),
                })
                .collect();
            unit.built = effect.built.clone();
            unit.new_ship = effect.new_ship.clone();
            unit.refused_casts = effect.refused_casts.clone();
            unit.fleet_stays = effect.fleet_stays;
            // `Game::DoGuard1Orders` clears a `GUARD 1` the unit cannot tax for, after the flag
            // orders `visit` applied - the AVOID it cancelled stays cancelled (`ah-pf4xo`).
            if effect.guard_refused {
                clear_guard(&mut unit.unit);
            }
            unit.created = effect
                .moved
                .iter()
                .filter_map(|movement| {
                    movement.created.as_ref().map(|created| CreatedItem {
                        fewest: created.fewest,
                        most: movement.delta,
                        tag: movement.tag.clone(),
                        summoned: created.summoned,
                    })
                })
                .collect();
        }
    }

    /// Adds the row of the unit [`super::blocks::FormBlocks`] just recorded as `formed[record]`.
    /// Whether this `FORM` creates anybody - the alias, a taken alias, a former nobody can name -
    /// was decided there, once for every reader.
    fn open_form(&mut self, record: usize, form_line: usize) {
        let formed = &self.forms.formed()[record];
        let alias = formed.alias.clone();
        let parent = match &formed.former {
            super::blocks::OrderedUnitKey::Shown(unit) => self.by_id[unit],
            // Recorded before this one, so its row already exists.
            super::blocks::OrderedUnitKey::Formed(outer_line) => self.forms.formed()[..record]
                .iter()
                .rposition(|outer| outer.form_line == *outer_line)
                .map(|outer| self.formed_rows[outer])
                .expect("a nested FORM's former is a FORM recorded above it"),
        };
        let alias = alias.as_str();
        let placed_in = self.units[parent].placed_in.clone();
        let parent = &self.units[parent].unit;
        let key = (parent.region_id.clone(), alias.to_string());

        // The walked flags, not the report's: the engine applies every flag order while it parses,
        // so those written above this line are in force when the FORM copies them (`ah-78rd`,
        // [`formed_unit`]).
        let unit = formed_unit(parent, alias, &parent.flags);
        let formed_by = Some(super::naming::former_name(&parent.unit_id, &parent.name));

        let reported = unit.structure_id.clone();
        let index = self.units.len();
        self.by_alias.insert(key, index);
        self.units.push(WorkingUnit {
            unit,
            original: None,
            formed: true,
            formed_by,
            move_steps: None,
            move_command: None,
            refused_overloaded: false,
            fleet_stays: false,
            form_line: Some(form_line),
            move_origin_cause: None,
            evicted_cause: None,
            move_destination: None,
            reported,
            placed_in,
            boardings: Vec::new(),
            uncounted: Vec::new(),
            dissolution: None,
            taken_unshown: Vec::new(),
            produced: Vec::new(),
            built: Vec::new(),
            new_ship: None,
            created: Vec::new(),
            refused_casts: Vec::new(),
            item_log: super::item_change_log::ItemChangeLog::default(),
            transport_sent: Vec::new(),
            transport_received: Vec::new(),
            recruited: Vec::new(),
            transport_target_issues: Vec::new(),
            shipment_unmeasured: false,
            skill_merges: Vec::new(),
            men_of_unknown_skill: Vec::new(),
            recruits_unmerged: false,
            study: None,
        });
        self.formed_rows.push(index);
    }

    /// Applied through the grammar's own consumed prefix (`ah-86vk`), like [`super::intents`]:
    /// trailing text a valid order ignores is trimmed away before any reader below sees it, so an
    /// accepted line previews the same thing validation and `intents` agree it means, and a
    /// malformed required argument previews nothing at all - the same answer `check_shape` gives.
    fn read_order(
        &mut self,
        command: &super::lexer::Token,
        arguments: &[super::lexer::Token],
        line: usize,
        flag: Option<crate::report::flags::FlagChange>,
    ) {
        let Some(active) = self.active() else {
            return;
        };
        let Some(arguments) =
            super::grammar::consumed_arguments(command, arguments, Some(self.ruleset.as_ref()))
        else {
            return;
        };

        if command.is("name") {
            self.rename(active, arguments);
        } else if command.is("describe") {
            self.describe(active, arguments);
        } else if let Some(change) = flag {
            let unit = &mut self.units[active].unit;
            crate::report::flags::apply(&mut unit.flags, change);
            // The GUARD 1 still cancels an AVOID, the two being one setting in the engine
            // (`Game::ProcessGuardOrder`, `../Atlantis/parseorders.cpp`), but the guard itself is
            // cleared where the hex refuses it (`ah-r5018`).
            if self.unguardable.contains(&unit.region_id) {
                clear_guard(unit);
            }
            // Derived rather than maintained: keeping `on_guard` and the flag list in step by hand
            // is exactly the defect this replaces.
            unit.on_guard = crate::report::flags::is_guarding(&unit.flags);
            // NOCROSS runs before LEAVE whatever line it is written on (`rules/sequenceofevents`),
            // so a LEAVE above it meets the flag it sets (`ah-djst`).
            if !self.units[active].boardings.is_empty() {
                self.restand(active);
            }
        } else if command.is("enter") {
            if let Some(structure) = super::forms::read_only_number(arguments) {
                self.board(active, BoardingOrder::Enter(structure.to_string()));
            }
        } else if command.is("leave") && arguments.is_empty() {
            self.board(active, BoardingOrder::Leave);
        } else if command.is("give") {
            self.queue_give(active, arguments, line);
        } else if command.is("take") {
            self.queue_take(active, arguments, line);
        } else if command.is("transport") || command.is("distribute") {
            // `rules/transport`: "the order DISTRIBUTE can be used in place of TRANSPORT and has
            // the same meaning and syntax", which is why one arm serves both and why the grammar
            // gives them one shared `TRANSPORT_FORMS` (`ah-bxgs`). The word still rides along:
            // `CheckTransportOrders` asks a DISTRIBUTE's issuer for a transport structure
            // whatever the target (`ah-g4bz`).
            let order = super::transport::ShipmentOrder::from_command(command.is("distribute"));
            self.transport(order, active, arguments, line);
        }
    }

    /// Records one boarding order and puts the unit where the whole block leaves it so far.
    ///
    /// Recomputed from every boarding seen rather than applied in isolation, because a LEAVE after
    /// an ENTER does not put the unit ashore: every LEAVE runs before any ENTER whatever order the
    /// lines were typed in. That rule is [`super::standing::standing_after`]'s, stated only there,
    /// and an ENTER of a structure the hex does not have moves nothing
    /// ([`super::standing::standing_after_in`], `ah-5maa`).
    fn board(&mut self, active: usize, boarding: BoardingOrder) {
        self.units[active].boardings.push(boarding);
        self.restand(active);
    }

    /// Puts the unit where its boarding orders so far leave it. A LEAVE the game refuses at sea
    /// moves nothing ([`super::standing::leave_refused_at_sea`], `ah-djst`): whether it is refused
    /// reads the flags as this month's flag orders have left them, and the movement the report
    /// states, since LEAVE runs before anything this month could change what the unit carries.
    fn restand(&mut self, active: usize) {
        let working = &self.units[active];
        let leaver = Leaver {
            wont_cross_water: crate::report::flags::holds(
                &working.unit.flags,
                crate::report::flags::Setting::NoCross,
            ),
            movement: working
                .original
                .as_ref()
                .unwrap_or(&working.unit)
                .movement
                .as_ref(),
        };
        let standing = self
            .hexes
            .of_region(&working.unit.region_id)
            .standing_after(
                working.reported.as_deref(),
                working.boardings.iter().map(BoardingOrder::as_boarding),
                leaver,
            )
            .map(str::to_string);
        self.units[active].unit.structure_id = standing;
    }

    /// `NAME UNIT "..."` renames the active unit; naming the faction or an object changes no row.
    fn rename(&mut self, active: usize, arguments: &[super::lexer::Token]) {
        let Some((what, name)) = arguments.split_first() else {
            return;
        };
        if !what.is("unit") || name.is_empty() {
            return;
        }
        // The game prints an underscored name with spaces, so the preview shows what the next
        // report will say rather than what the player typed.
        self.units[active].unit.name = name
            .iter()
            .map(|token| token.text.as_str())
            .collect::<Vec<_>>()
            .join(" ")
            .replace('_', " ");
    }

    /// `DESCRIBE UNIT [text]`: the unit's description as the engine will store it (ah-q418s).
    ///
    /// `parseorders.cpp` `ProcessDescribeOrder` hands `Unit::SetDescribe` the **one** token after
    /// `UNIT` (`astring.cpp` `AString::gettoken`: a quoted string, or text up to the next space),
    /// or none, which clears it (rules/describe: "If no description is given, the description will
    /// be cleared out"). The other forms describe the object the unit is in, not the unit.
    fn describe(&mut self, active: usize, arguments: &[super::lexer::Token]) {
        let Some((what, text)) = arguments.split_first() else {
            return;
        };
        if !what.is("unit") {
            return;
        }
        self.units[active].unit.description =
            engine_description(text.first().map(|token| token.text.as_str()));
    }

    /// Our own row for a unit id standing in one region - a reported unit by number, or one this
    /// month's `FORM` orders create, whose id `formed_unit` mints as `new-{alias}` (`:520`).
    /// `by_alias` is keyed `(region, alias)`, so the prefix is stripped back off to reach it.
    fn index_in(&self, region: &str, id: &str) -> Option<usize> {
        match id.strip_prefix("new-") {
            Some(alias) => self
                .by_alias
                .get(&(region.to_string(), alias.to_string()))
                .copied(),
            None => self
                .by_id
                .get(id)
                .copied()
                .filter(|&index| self.units[index].unit.region_id == region),
        }
    }

    /// `GIVE target amount item`, where the target is a unit, `NEW n`, another faction's new unit,
    /// or `0` to discard.
    ///
    /// The shapes are read by [`super::forms`], the same reader the validator and the intent pass
    /// use, so an order this previews is an order the validator accepts. Nothing moves here: the
    /// order is queued and settled by [`Working::apply_transfers`] once the whole document has
    /// been read, because `rules/sequenceofevents` settles the Give phase in report order rather
    /// than in the order the blocks were written (`ah-3mwm`).
    fn queue_give(&mut self, giver: usize, arguments: &[super::lexer::Token], line: usize) {
        let Some((target, rest)) = super::forms::read_party(arguments) else {
            return;
        };
        let Some((what, amount)) = super::forms::read_transfer(rest) else {
            return;
        };
        self.transfers.push(PendingTransfer {
            actor: giver,
            line,
            party: Cow::Owned(target),
            what: Cow::Owned(what),
            amount: Cow::Owned(amount),
            is_give: true,
        });
    }

    /// `TAKE FROM source amount item`, which `rules/take` defines as a GIVE with the direction
    /// reversed. Queued exactly as a `GIVE` is, and for the same reason.
    fn queue_take(&mut self, taker: usize, arguments: &[super::lexer::Token], line: usize) {
        let Some((_, rest)) = arguments.split_first().filter(|(kw, _)| kw.is("FROM")) else {
            return;
        };
        let Some((source, rest)) = super::forms::read_party(rest) else {
            return;
        };
        let Some((what, amount)) = super::forms::read_transfer(rest) else {
            return;
        };
        self.transfers.push(PendingTransfer {
            actor: taker,
            line,
            party: Cow::Owned(source),
            what: Cow::Owned(what),
            amount: Cow::Owned(amount),
            is_give: false,
        });
    }

    /// Adds what each unit's `CLAIM` orders earn, as the ledger settled them, to its item list.
    fn apply_claims(
        &mut self,
        effects: &BTreeMap<super::semantics::UnitKey, super::semantics::UnitItemEffects>,
    ) {
        for unit in &mut self.units {
            let claimed = effects
                .get(&super::semantics::unit_key(
                    &unit.unit.region_id,
                    &unit.unit.unit_id,
                ))
                .map_or(0, |effect| effect.claimed);
            if claimed > 0 {
                add_item(&mut unit.unit.items, "silver", SILVER_TAG, claimed);
            }
        }
    }

    /// Where each unit stands for the Give phase's report order: a formed unit in its former's
    /// structure (`ah-qzxe`).
    fn placements(&self) -> Vec<Placement<'_>> {
        self.units
            .iter()
            .map(|working| Placement {
                formed: working.formed,
                region: &working.unit.region_id,
                structure: working.placed_in.as_deref(),
            })
            .collect()
    }

    /// Settles this month's Give phase.
    ///
    /// The order is `rules/sequenceofevents`' own, which [`in_report_order`] holds for both this
    /// walk and `semantics`'.
    fn apply_transfers(&mut self) {
        let mut pending = std::mem::take(&mut self.transfers);
        let ranks = report_ranks(&self.placements());
        in_report_order(&mut pending, &ranks);
        for transfer in pending {
            if transfer.is_give {
                self.give(
                    transfer.actor,
                    &transfer.party,
                    &transfer.what,
                    &transfer.amount,
                    transfer.line,
                );
            } else {
                self.take(
                    transfer.actor,
                    &transfer.party,
                    &transfer.what,
                    &transfer.amount,
                    transfer.line,
                );
            }
        }
    }

    /// One settled `GIVE`.
    ///
    /// What is left here is resolution: which unit the target names, whether the giver holds what
    /// it is giving, and how much actually moves.
    ///
    /// A target the walker cannot find - another hex, another faction, an alias never formed -
    /// makes the whole order a no-op: the validator flags what the server would refuse, and
    /// half-applying it here would show a transfer that will not happen.
    fn give(
        &mut self,
        giver: usize,
        target: &super::forms::Party,
        what: &super::forms::Selector,
        amount: &super::forms::Amount,
        // The 1-based document line of the order, so the change it records can name it.
        line: usize,
    ) {
        use super::targets::{give_endpoint, GiveEndpoint, GiveVerdict};

        let region = self.units[giver].unit.region_id.clone();
        let giver_id = self.units[giver].unit.unit_id.clone();
        let GiveEndpoint {
            reach,
            // `None` for `Discard` and `Foreign`: the goods leave, or may, and no row of ours
            // gains them. `Unshown` and `Nowhere` return below without moving anything
            // (`ah-xaem`).
            row: receiver,
        } = give_endpoint(
            target,
            &giver_id,
            |id| self.index_in(&region, id),
            |id| {
                self.shown_in_region
                    .get(&region)
                    .is_some_and(|shown| shown.contains(id))
            },
            // Report-wide, and it is what separates a unit we know is in another hex from a number
            // the report never prints, which may be a hidden Friendly target (`ah-66yi`).
            |id| self.known_units.contains(id),
        );
        // Judged once for every tag the order names (`ah-amkn`): the giver's skills as this walk
        // has them now, the receiver's as the report printed them (`ah-ndp9`).
        let verdict = GiveVerdict::give(
            reach,
            &self.units[giver].unit.skills,
            receiver.map(|index| self.units[index].reported_skills()),
            Some(&self.ruleset),
        );
        // Nothing at all: not even the giver loses what it named (`ah-vcp8.2`, `ah-xaem`).
        if verdict.gives_nothing() {
            return;
        }

        self.move_between(
            giver,
            receiver,
            &Transfer {
                what,
                amount,
                verdict,
                line,
                party: target,
            },
        );
    }

    /// One settled `TAKE`, which `rules/take` defines as a GIVE with the direction reversed and
    /// confines to "another unit in the same faction" - so the source is always one of ours, found
    /// the same way `give` finds its receiver.
    ///
    /// Moves the goods as well as the people, unlike the pass this replaced: the Give phase is
    /// settled here in report order now, so leaving the items to the later ledger-driven pass
    /// would settle the two halves of one order in two different orders (`ah-3mwm`).
    fn take(
        &mut self,
        taker: usize,
        source: &super::forms::Party,
        what: &super::forms::Selector,
        amount: &super::forms::Amount,
        // The 1-based document line of the order, so the change it records can name it.
        line: usize,
    ) {
        use super::forms::{Amount, Party, Selector};

        let source_index = match source {
            Party::New(alias) => {
                let key = (self.units[taker].unit.region_id.clone(), alias.clone());
                match self.by_alias.get(&key) {
                    Some(&index) => index,
                    None => return,
                }
            }
            // Nobody to take from: `rules/take` confines a TAKE to a faction-mate, so another
            // faction's unit and the discard target both leave the taker unchanged.
            Party::Discard | Party::Foreign { .. } => return,
            Party::Unit(id) => match self.by_id.get(id) {
                Some(&index)
                    if self.units[index].unit.region_id == self.units[taker].unit.region_id =>
                {
                    index
                }
                // A unit the report does not show here holds what no catalogue can say, so an
                // `ALL` is left alone - but a stated quantity of a named item the catalogue knows
                // is granted, and marked unverifiable, exactly as `ah-agbm` had the ledger grant
                // it. A unit the report shows and we do not own is refused outright instead.
                _ => {
                    if self.foreign_units.contains(id) {
                        return;
                    }
                    let (Selector::Item(text), Amount::Exact(count)) = (what, amount) else {
                        return;
                    };
                    if *count <= 0 {
                        return;
                    }
                    let Some(entry) = self.ruleset.find_item(text) else {
                        return;
                    };
                    let (name, tag) = (entry.name.clone(), entry.tag.to_ascii_uppercase());
                    // A mage may take no men from anyone, an unshown source included (`ah-ndp9`).
                    // Refused before anything is credited or recorded.
                    if self.ruleset.is_man(&tag)
                        && self.units[taker].is_mage_as_reported(&self.ruleset)
                    {
                        return;
                    }
                    add_item(&mut self.units[taker].unit.items, &name, &tag, *count);
                    // Below the mage refusal and the catalogue and quantity guards, so nothing
                    // refused is recorded. `taken_unshown` stays exactly as it is - `ah-64wm`'s
                    // and `ah-agbm`'s sentences read it - and the change is written alongside.
                    // This branch credits the item directly rather than through `move_between`, so
                    // it records `Stock::Moved` itself: with the `items` change silver-blind, a
                    // TAKE of silver alone has nothing else to keep the row (`ah-6m7b.5.1`).
                    self.units[taker].item_log.record(
                        ItemChange {
                            tag: tag.clone(),
                            name: name.clone(),
                            delta: *count,
                            cause: ItemChangeCause::Took,
                            line: i64::try_from(line).ok(),
                            unit_price: None,
                            other: Some(ItemChangeParty {
                                unit_id: id.clone(),
                                name: None,
                                formed_by: None,
                            }),
                            // The refusal above already asked the same question of the same tag.
                            borrower: None,
                            is_man: self.ruleset.is_man(&tag),
                            plural: None,
                        },
                        Stock::Moved,
                    );
                    self.units[taker].taken_unshown.push(TakenUnshown {
                        amount: *count,
                        tag,
                        from: id.clone(),
                    });
                    return;
                }
            },
        };

        if source_index == taker {
            return;
        }

        let verdict = super::targets::GiveVerdict::take(
            self.units[taker].reported_skills(),
            Some(&self.ruleset),
        );
        self.move_between(
            source_index,
            Some(taker),
            &Transfer {
                what,
                amount,
                verdict,
                line,
                party: source,
            },
        );
    }

    /// The half a `GIVE` and a `TAKE` share once each has decided which row holds the goods and
    /// which - if any - receives them: what leaves the source, what arrives, and the skills the
    /// arriving men bring.
    fn move_between(&mut self, source: usize, receiver: Option<usize>, transfer: &Transfer<'_>) {
        use super::targets::GiveReach;

        let &Transfer {
            what,
            amount,
            verdict,
            line,
            party,
        } = transfer;
        let (reach, is_give) = (verdict.reach(), verdict.is_give());
        let line = i64::try_from(line).ok();
        // What the source's change points at: the receiving row where there is one, otherwise
        // whatever unit id the order named. `party_unit_id` answers `None` for `Party::Discard`
        // and `Party::Foreign`, which is the whole of the "no unit to name" case.
        let far_end: Option<ItemChangeParty> = match receiver {
            Some(index) => Some(self.units[index].as_party()),
            None => super::targets::party_unit_id(party).map(|unit_id| ItemChangeParty {
                unit_id,
                // A target no row of ours holds: a foreign unit the region shows. (A number the
                // report never prints gives nothing and never gets here, `ah-xaem`.)
                // `ah-rgkk.2.3` writes that as `unit <id>`, which needs no name.
                name: None,
                formed_by: None,
            }),
        };
        // What the receiver's change points at - always a real row, since a receiver is an index.
        let near_end = self.units[source].as_party();
        // `receiver_cause` is unread on the `Discard` arm - `give` resolves `GiveReach::Discard`
        // to `receiver: None` - and is written out anyway so the match stays exhaustive over the
        // pair without an `unreachable!()`.
        let (source_cause, receiver_cause) = match (is_give, reach) {
            (true, GiveReach::Discard) => (ItemChangeCause::Discarded, ItemChangeCause::WasGiven),
            (true, _) => (ItemChangeCause::GivenAway, ItemChangeCause::WasGiven),
            (false, _) => (ItemChangeCause::WasTakenFrom, ItemChangeCause::Took),
        };
        // What a sharer's row says when its goods pay for this GIVE: a loan for the source's GIVE,
        // never a GIVE of its own to the receiver (`ah-49is`). Another faction's unit is named as
        // no receiver at all, which the hover words as "another faction". A discard and a TAKE
        // keep the source's own cause; their words are not this bead's.
        //
        // A discard a sharer's goods made up is a loan for the discarder's `GIVE 0` (`ah-84b1`),
        // except silver, whose SILVER column words stand, and goods no unit may be given - the
        // monsters the engine releases from the unit's own stock (`runorders.cpp`'s Give 0 branch).
        // Asked per tag below, so this arm only says which shape the discard takes.
        let (lender_cause, lender_other, lender_borrower) = match (is_give, reach) {
            (true, GiveReach::Discard) => (
                ItemChangeCause::LentForDiscard,
                None,
                Some(near_end.clone()),
            ),
            (false, _) => (source_cause, far_end.clone(), None),
            (true, GiveReach::Foreign) => {
                (ItemChangeCause::LentForGive, None, Some(near_end.clone()))
            }
            (true, _) => (
                ItemChangeCause::LentForGive,
                far_end.clone(),
                Some(near_end.clone()),
            ),
        };

        // An exact quantity is clamped to what the source has as the engine counts it: its own
        // stock and every other sharing unit's in the region, men excepted (`Unit::GetSharedNum`,
        // `Game::DoGiveOrder`; `ah-0mch`). An `ALL` is still what the source itself holds.
        let lenders = self.lending_sharers(source);
        let moving = match amount {
            super::forms::Amount::Exact(_) if !lenders.is_empty() => {
                let pooled = self.pooled_items(source, &lenders);
                self.tags_moved_from(&pooled, what, amount)
            }
            _ => self.tags_moved(source, what, amount),
        };
        for (name, tag, moved) in moving {
            // Only what definitely moves (`ah-amkn`): a tag the rules refuse - the catalogue's
            // "cannot be given", men to another faction, a mage's men (`rules/magic`, a discard
            // included), men into a mage (`ah-ndp9`) - and a tag whose permission the report cannot
            // establish (`ah-66yi`) all stay with the source. The second is admitted through the
            // ledger's `uncounted`, which the preview renders as ` ?`. Per tag, so `ALL ITEMS`
            // still hands over what may move, and before anything is debited.
            if verdict.of(&tag, Some(&self.ruleset)) != super::targets::GiveOutcome::Moves {
                continue;
            }
            // Re-resolved by tag rather than kept from the snapshot: an earlier tag in this same
            // loop may have removed an item ahead of this one and shifted every index after it.
            let held = self.units[source]
                .unit
                .items
                .iter()
                .position(|item| item.tag == tag);
            let own = held.map_or(0, |index| {
                self.units[source].unit.items[index].amount.clamp(0, moved)
            });
            if own == 0 && lenders.is_empty() {
                continue;
            }
            if let Some(index) = held.filter(|_| own > 0) {
                take_item(&mut self.units[source].unit.items, index, own);
            }
            // Read before the pushes: `self.units` is borrowed mutably below.
            let is_man = self.ruleset.is_man(&tag);
            // What the source's own stock could not cover comes from the sharers, in report
            // order - the engine's `Unit::ConsumeShared` - each recording what it handed over.
            let mut remaining = moved - own;
            for &lender in &lenders {
                if remaining <= 0 || is_man {
                    break;
                }
                let Some(index) = self.units[lender]
                    .unit
                    .items
                    .iter()
                    .position(|item| item.tag == tag)
                else {
                    continue;
                };
                let take = self.units[lender].unit.items[index]
                    .amount
                    .clamp(0, remaining);
                if take == 0 {
                    continue;
                }
                take_item(&mut self.units[lender].unit.items, index, take);
                remaining -= take;
                let (cause, other, borrower) = if lender_cause == ItemChangeCause::LentForDiscard
                    && (tag.eq_ignore_ascii_case(SILVER_TAG) || !self.ruleset.can_be_given(&tag))
                {
                    (source_cause, far_end.clone(), None)
                } else {
                    (lender_cause, lender_other.clone(), lender_borrower.clone())
                };
                self.units[lender].item_log.record(
                    ItemChange {
                        tag: tag.clone(),
                        name: name.clone(),
                        delta: -take,
                        cause,
                        line,
                        unit_price: None,
                        other,
                        borrower,
                        is_man,
                        plural: None,
                    },
                    Stock::Moved,
                );
            }
            // Below all three `continue`s above: a change recorded higher would be a movement that
            // did not happen. `own` is what `take_item` subtracted from the source, the sharers
            // having recorded their own part above, so the change and the item list cannot
            // disagree - and a source whose sharers covered it all records nothing (`ah-0mch`).
            // The row survives on `Stock::Moved` rather than on an `items` `FieldChange`: a month whose
            // only movement was silver records no such change any more (`ah-6m7b.5.1`), and a unit
            // that gave money away must keep its row for the SILVER column to answer in.
            if own > 0 {
                self.units[source].item_log.record(
                    ItemChange {
                        tag: tag.clone(),
                        name: name.clone(),
                        delta: -own,
                        cause: source_cause,
                        line,
                        // No transfer is priced: `rules/give` names no payment, and the market is a
                        // different phase of `rules/sequenceofevents`.
                        unit_price: None,
                        other: far_end.clone(),
                        borrower: None,
                        is_man,
                        plural: None,
                    },
                    Stock::Moved,
                );
            }
            if let Some(receiver) = receiver {
                add_item(&mut self.units[receiver].unit.items, &name, &tag, moved);
                self.units[receiver].item_log.record(
                    ItemChange {
                        tag: tag.clone(),
                        name: name.clone(),
                        delta: moved,
                        cause: receiver_cause,
                        line,
                        unit_price: None,
                        other: Some(near_end.clone()),
                        borrower: None,
                        is_man,
                        plural: None,
                    },
                    Stock::Moved,
                );
            }

            // A race is people, so moving one moves men as well as stock.
            if self.ruleset.is_man(&tag) {
                let unit = &mut self.units[source].unit;
                unit.men -= moved;
                if let Some(race) = unit.men_by_race.iter().position(|race| race.tag == tag) {
                    take_item(&mut unit.men_by_race, race, moved);
                }
                if let Some(receiver) = receiver {
                    let arriving = self.units[source].unit.skills.clone();
                    let from = self.units[source].unit.unit_id.clone();
                    // Read and cloned inside the block, because the `&mut ...unit` binding below
                    // blocks a push to `skill_merges` on the same `WorkingUnit` while it lives.
                    let (men_before, merged) = {
                        let unit = &mut self.units[receiver].unit;
                        // The merge runs before the men are added: weighting by the headcount
                        // after the arrivals is silently wrong.
                        let men_before = unit.men;
                        unit.skills = merge_skills(&unit.skills, unit.men, &arriving, moved);
                        unit.men += moved;
                        add_item(&mut unit.men_by_race, &name, &tag, moved);
                        (men_before, unit.skills.clone())
                    };
                    self.units[receiver].skill_merges.push(SkillMerge {
                        cause: if is_give {
                            SkillMergeCause::Given
                        } else {
                            SkillMergeCause::Taken
                        },
                        from,
                        men: moved,
                        men_before,
                        men_arriving: vec![crate::report::model::ItemAmount::new(
                            moved,
                            name.clone(),
                            tag.clone(),
                        )],
                        count_inferred: false,
                        arriving_skills: arriving,
                        skills: merged,
                    });
                }
            }
        }
    }

    /// `TRANSPORT`/`DISTRIBUTE target amount item`, whose target need only be FRIENDLY
    /// (`rules/economy_transport`) - so sending to another faction's quartermaster is the
    /// ordinary case and not a mistake. Parses and queues; nothing moves until
    /// `apply_transports` runs, last of all (`ah-bxgs`).
    ///
    /// Returns without queueing in five cases, each a decision: the line cannot be read at all;
    /// the selector is a whole class or a whole unit, which `TRANSPORT_FORMS` has no grammar for
    /// even though `read_transfer` (shared with `GIVE`) will still hand one back; the target is an
    /// alias for a unit formed this month, ours or another faction's, which the report cannot show
    /// owning anything - it did not exist when the report was written; the target is `0`
    /// (`TRANSPORT` is not `GIVE`, and no rule makes
    /// transport-to-zero destroy goods); or the target resolves to the sender itself, which the
    /// server refuses.
    fn transport(
        &mut self,
        order: super::transport::ShipmentOrder,
        sender: usize,
        arguments: &[super::lexer::Token],
        line: usize,
    ) {
        use super::forms::{Party, Selector};

        let Some((target, rest)) = super::forms::read_party(arguments) else {
            return;
        };
        let Some((what, amount)) = super::forms::read_transfer(rest) else {
            return;
        };
        if matches!(what, Selector::Class(_) | Selector::WholeUnit) {
            return;
        }

        let (id, alias_region) = match target {
            Party::Unit(id) => (id, None),
            Party::New(alias) => (
                format!("new-{alias}"),
                Some(self.units[sender].unit.region_id.clone()),
            ),
            Party::Foreign { .. } | Party::Discard => return,
        };
        if id == self.units[sender].unit.unit_id {
            return;
        }

        let receiver = self.by_id.get(&id).copied();
        let to_unshown = !self.known_units.contains(&id);

        let sequence = self.transports.len();
        self.transports.push(PendingTransport {
            order,
            sender,
            receiver,
            alias_region,
            to: id,
            to_unshown,
            what,
            amount,
            sequence,
            line,
        });
    }

    /// What the report can say about the unit a `TRANSPORT`/`DISTRIBUTE` names (`ah-64wm`).
    ///
    /// `rules/transport`: "The target of the transport unit must be a unit with the quartermaster
    /// skill and must be the owner of a transport structure", which `rules/economy_transport`
    /// names the Caravanserai and which must also "be at least FRIENDLY to the unit which issues
    /// the order".
    ///
    /// Only the first two are ours to settle. `rules/com_attitudes` prints the attitudes *we*
    /// declare toward other factions, never theirs toward us, so a foreign target that passes both
    /// structural tests is still unknown - accept on doubt, and say so.
    fn transport_target(acceptance: super::transport::Acceptance) -> TransportTargetOutcome {
        acceptance.refusal().map_or(
            TransportTargetOutcome::Eligible,
            TransportTargetOutcome::Refused,
        )
    }

    /// Applies every queued `TRANSPORT`/`DISTRIBUTE`, last of all: `rules/sequenceofevents` runs
    /// transport in the month's final phases, after the market, after movement, after production
    /// (`ah-bxgs`).
    fn apply_transports(&mut self, dissolved: &BTreeMap<usize, Option<String>>) {
        let mut pending = std::mem::take(&mut self.transports);
        pending.retain_mut(|shipment| {
            let Some(region_id) = shipment.alias_region.as_ref() else {
                return true;
            };
            let Some(alias) = shipment.to.strip_prefix("new-") else {
                return false;
            };
            let Some(receiver) = self
                .by_alias
                .get(&(region_id.clone(), alias.to_string()))
                .copied()
            else {
                return false;
            };
            if self.units[receiver].unit.region_id != *region_id
                || dissolved.contains_key(&receiver)
            {
                return false;
            }
            shipment.receiver = Some(receiver);
            true
        });
        for (sequence, shipment) in pending.iter_mut().enumerate() {
            shipment.sequence = sequence;
        }
        let mut sent: Vec<Vec<(usize, TransportSent)>> = vec![Vec::new(); self.units.len()];
        let mut received: Vec<Vec<(usize, TransportReceived)>> = vec![Vec::new(); self.units.len()];
        let mut issues: Vec<Vec<(usize, TransportTargetIssue)>> =
            vec![Vec::new(); self.units.len()];
        // How many of its own transports each sender has written before this one, so every line
        // one order produces - sent, refused or target-refused - is stamped with that order's
        // place in the unit's block. The queue is document-ordered, and the phases below are not,
        // so the counting has to happen here (`ah-64wm`, `ah-d0ku`).
        let mut written: BTreeMap<usize, i64> = BTreeMap::new();
        let mut order_index: BTreeMap<usize, i64> = BTreeMap::new();
        for pending in &pending {
            let next = written.entry(pending.sender).or_insert(0);
            order_index.insert(pending.sequence, *next);
            *next += 1;
        }
        // Every line judged once, before any phase mutates the units. `Working::transport` stamps
        // each line with its place in the queue, so a verdict is found by `sequence`.
        let judged: Vec<super::transport::Judged> =
            pending.iter().map(|line| self.judge(line)).collect();
        debug_assert!(pending
            .iter()
            .enumerate()
            .all(|(index, line)| line.sequence == index));

        for phase in [
            super::transport::ShipmentPhase::ToQuartermaster,
            super::transport::ShipmentPhase::BetweenQuartermasters,
            super::transport::ShipmentPhase::FromQuartermaster,
        ] {
            let mut of_this_phase: Vec<&PendingTransport> = pending
                .iter()
                .filter(|pending| !dissolved.contains_key(&pending.sender))
                .filter(|pending| judged[pending.sequence].phase == phase)
                .collect();
            // `rules/sequenceofevents`: "units that appear higher on the report get precedence",
            // which is `Working::units`' own order. The sequence is the secondary key alone, so
            // one sender's own lines still settle in the order it wrote them.
            of_this_phase.sort_by_key(|pending| (pending.sender, pending.sequence));
            if of_this_phase.is_empty() {
                continue;
            }
            self.apply_transport_phase(
                &of_this_phase,
                &order_index,
                &judged,
                &mut sent,
                &mut received,
                &mut issues,
            );
        }

        for (index, working) in self.units.iter_mut().enumerate() {
            let mut theirs = std::mem::take(&mut sent[index]);
            theirs.sort_by_key(|(sequence, _)| *sequence);
            working.transport_sent = theirs.into_iter().map(|(_, value)| value).collect();
            let mut theirs = std::mem::take(&mut received[index]);
            theirs.sort_by_key(|(sequence, _)| *sequence);
            working.transport_received = theirs.into_iter().map(|(_, value)| value).collect();
            let mut theirs = std::mem::take(&mut issues[index]);
            theirs.sort_by_key(|(sequence, _)| *sequence);
            working.transport_target_issues = theirs
                .into_iter()
                .map(|(_, mut value)| {
                    value.sentence = super::transport_wording::issue_sentence(&value);
                    value.silver_working = super::transport_wording::silver_working(&value);
                    value
                })
                .collect();
        }
    }

    /// The one judgement of one queued line, read from the same `transport::Shipping::judge` the
    /// orders advisory and the shipping bill read.
    fn judge(&self, pending: &PendingTransport) -> super::transport::Judged {
        let sender = &self.units[pending.sender].unit;
        let sender_hex = self.hex_of_region.get(&sender.region_id).copied();
        // A unit this month's FORM creates is judged on what this walk knows of it; the report
        // cannot describe it (`ah-s79p`).
        let formed = pending
            .receiver
            .map(|receiver| &self.units[receiver])
            .filter(|target| target.formed)
            .and_then(|target| {
                Some(super::transport::FormedTarget {
                    skills: Some(&target.unit.skills),
                    coordinate: self.hex_of_region.get(&target.unit.region_id).copied()?,
                })
            });
        match formed {
            Some(formed) => self.shipping.judge_formed(
                pending.order,
                &sender.unit_id,
                sender_hex,
                &pending.to,
                formed,
            ),
            None => self
                .shipping
                .judge(pending.order, &sender.unit_id, sender_hex, &pending.to),
        }
    }

    /// What the map says about whether this shipment arrives, and whether the player asked
    /// (`ah-7ale.5`).
    ///
    /// `Arrival::Certain` also covers the cases `ah-7ale.2.1` documented as no refusal besides
    /// "near enough": no reach rule applies (`transport::reach_for`), and either end's hex is not in
    /// the report.
    fn arrival(&self, verdict: &super::transport::Judged) -> super::transport::Arrival {
        use super::transport::Arrival;
        if verdict.reach.is_none() {
            return Arrival::Certain;
        }
        // Measured once the month's moves are made: `rules/sequenceofevents` moves every unit
        // before any TRANSPORT (`ah-b6fz`). Nothing measured is either end's hex missing.
        let Some(measured) = verdict.measured else {
            return Arrival::Certain;
        };
        match measured.arrival {
            // A silenced warning is a check not made, so a shipment the map proves too far is
            // forecast as going through (`ah-7ale.2.2.2`). An *unmeasured* distance is not that
            // case and is not gated: nothing here claims the goods left, and the switch may not
            // make a figure certain when it is not (`ah-7ale.5`).
            Arrival::TooFar(_)
                if !self
                    .options
                    .emits(super::semantics::codes::TRANSPORT_OUT_OF_REACH) =>
            {
                Arrival::Certain
            }
            settled => settled,
        }
    }

    /// What a refusal's sentence may claim about the goods this order named.
    ///
    /// A single tag the game would carry has a claim to make about those goods; anything else - an
    /// item transport refuses anyway, or several tags at once - leaves the sentence to speak of
    /// the order alone. Shared by both refusal gates so the two cannot drift (`ah-7ale.2.1`).
    fn goods_claimed(&self, moving: &[(String, String, i64)]) -> (i64, String) {
        match moving {
            [(_, tag, moved)] if self.ruleset.can_be_transported(tag) => (*moved, tag.clone()),
            _ => (0, String::new()),
        }
    }

    /// [`Self::goods_claimed`] for one refused line, with a refused `ALL SILV` naming the silver
    /// `ALL` would have taken when the shipments run rather than the report's holding
    /// (`ah-7jsv`). Where nothing would be left to take, the amount is `0`, so the sentence names
    /// no amount and says the order moves nothing.
    fn goods_named(
        &self,
        pending: &PendingTransport,
        moving: &[(String, String, i64)],
    ) -> (i64, String) {
        let (amount, tag) = self.goods_claimed(moving);
        if !tag.eq_ignore_ascii_case("SILV") {
            return (amount, tag);
        }
        match self.unshipped_silver.get(&(pending.sender, pending.line)) {
            Some(&left) if left > 0 => (left, tag),
            // The tag stays, so the DISTRIBUTE hint can name the goods as the order's warning
            // does (`ah-q3bp`, `ah-6ypx`); a zero amount names no figure.
            Some(_) => (0, tag),
            None => (amount, tag),
        }
    }

    /// One phase of transport, over every queued line that belongs to it.
    ///
    /// Each unit's holdings as the phase opened are the allowance every send in this phase is
    /// resolved against, while the movement itself is applied to the live item list. That is
    /// `rules/sequenceofevents`' "items may move in each of the phases but only once in each
    /// phase": goods that arrived in an earlier phase are available, and goods arriving during
    /// this one are not (`ah-d0ku`).
    ///
    /// The target is settled before any item is: an order whose target cannot receive moves
    /// nothing at all, whatever it named, so the target explanation is recorded once for the order
    /// and no per-item refusal is reported beside it (`ah-64wm`).
    fn apply_transport_phase(
        &mut self,
        pending: &[&PendingTransport],
        order_index: &BTreeMap<usize, i64>,
        judged: &[super::transport::Judged],
        sent: &mut [Vec<(usize, TransportSent)>],
        received: &mut [Vec<(usize, TransportReceived)>],
        issues: &mut [Vec<(usize, TransportTargetIssue)>],
    ) {
        let mut allowance: BTreeMap<usize, Vec<crate::report::model::ItemAmount>> = BTreeMap::new();
        for pending in pending {
            allowance
                .entry(pending.sender)
                .or_insert_with(|| self.units[pending.sender].unit.items.clone());
        }

        for pending in pending {
            // The sender's month cannot pay the bill, so the game ships nothing
            // (`rules/economy_transport`, the agreed record): nothing is sent or charged, and the
            // shortfall sentence is this case's one message (`ah-7ale.4`). What the sharers lent
            // it still ends on the sender, below (`ah-b7g4d`).
            let refused_for_fee = self
                .refused_shipments
                .contains(&(pending.sender, pending.line));
            let verdict = judged[pending.sequence];
            let index = order_index.get(&pending.sequence).copied().unwrap_or(0);
            let held = allowance
                .get(&pending.sender)
                .cloned()
                .unwrap_or_else(Vec::new);
            // No GIVE permission is asked: `TRANSPORT` has its own gate, `can_be_transported`,
            // checked below - the two lists are not the same (`rules/economy_transport` refuses
            // mounts, and `data/horse` does not say a horse cannot be given).
            // What the sharers lend an exact amount is the ledger's draw, applied here and never
            // worked out again (`ah-653s5`); `ALL` ships the sender's own alone
            // (`amt = u->items.GetNum`), and the ledger records no draw for it.
            let draw = self
                .shipment_draws
                .get(&(pending.sender, pending.line))
                .cloned();
            let moving = match &draw {
                Some(draw) => {
                    let mut pooled = held.clone();
                    let name = self.draw_name(draw, &held);
                    add_item(&mut pooled, &name, &draw.tag, draw.total());
                    self.tags_moved_from(&pooled, &pending.what, &pending.amount)
                }
                None => self.tags_moved_from(&held, &pending.what, &pending.amount),
            };
            if refused_for_fee {
                // The engine spends the goods with `Unit::ConsumeShared` before it judges the fee,
                // and an unpaid fee puts every one back on the *sender*
                // (`u->items.SetNum(t->item, u->items.GetNum(t->item)+amt)`, ../Atlantis
                // `runorders.cpp`, `RunTransportOrders`): what was drawn on the sharers ends on the
                // sender, and the sender's own never leaves it (`ah-b7g4d`).
                if let Some(draw) = &draw {
                    self.return_refused_draws(pending, &mut allowance, draw, &held);
                }
                continue;
            }
            // An order over goods the sender does not hold has nothing to retain, and nothing to
            // explain - except a refusal of one named item, which the order's warning reports
            // whatever the stock and the name, and the hover says alike: GIVE runs before
            // TRANSPORT (`rules/sequenceofevents`), so it may have emptied the stock (`ah-o9t1`,
            // `ah-19f7`).
            let warned = self.warned_goods(pending, &held, &moving);
            if moving.is_empty() && warned.is_none() {
                continue;
            }
            if let TransportTargetOutcome::Refused(reason) =
                Self::transport_target(verdict.acceptance)
            {
                // The order's warning speaks only of the four refusals the report settles, so with
                // nothing to move there is nothing more for the hover to explain either: not an
                // unsettled refusal, nor a target whose eligibility or acceptance is unknown.
                let settled = !verdict.unsettled
                    && matches!(
                        reason,
                        TransportTargetReason::NotQuartermaster
                            | TransportTargetReason::NotCaravanseraiOwner
                            | TransportTargetReason::SenderOwnsNoCaravanserai
                            | TransportTargetReason::SenderNotQuartermaster
                    );
                if moving.is_empty() && !settled {
                    continue;
                }
                // One record for the order, naming the goods only where there is a claim to make:
                // a settled refusal names them as the order's warning does (`ah-19f7`), any other
                // what the hover can count.
                let (amount, tag) = match &warned {
                    Some(goods) if settled => goods.clone(),
                    _ => self.goods_named(pending, &moving),
                };
                // DISTRIBUTE carries only what TRANSPORT does (`rules/economy_transport`), so the
                // hint needs every item the line moves to be one the game transports (`ah-7j90`):
                // the named one, where the hover moves none of it.
                let distribute_delivers = verdict.distribute_would_deliver
                    && match &warned {
                        Some((_, tag)) if moving.is_empty() => {
                            !tag.is_empty() && self.ruleset.can_be_transported(tag)
                        }
                        _ => moving
                            .iter()
                            .all(|(_, tag, _)| self.ruleset.can_be_transported(tag)),
                    };
                issues[pending.sender].push((
                    pending.sequence,
                    TransportTargetIssue {
                        to: pending.to.clone(),
                        amount,
                        tag,
                        reason,
                        order_index: index,
                        reach: None,
                        to_unshown: pending.to_unshown,
                        unsettled: verdict.unsettled,
                        distribute: pending.order == super::transport::ShipmentOrder::Distribute,
                        distribute_delivers,
                        all: matches!(pending.amount, super::forms::Amount::All { .. }),
                        sentence: String::new(),
                        silver_working: None,
                    },
                ));
                continue;
            }
            // The goods are welcome, but the hexes are too far apart: `rules/economy_transport`
            // moves nothing, so they and their weight stay with the sender (`ah-7ale.2.1`).
            let arrival = self.arrival(&verdict);
            if let super::transport::Arrival::TooFar(refused) = arrival {
                let (reason, reach) = refused.refusal();
                let (amount, tag) = match &warned {
                    Some(goods) => goods.clone(),
                    None => self.goods_named(pending, &moving),
                };
                issues[pending.sender].push((
                    pending.sequence,
                    TransportTargetIssue {
                        to: pending.to.clone(),
                        amount,
                        tag,
                        reason,
                        order_index: index,
                        reach: Some(reach),
                        to_unshown: pending.to_unshown,
                        unsettled: false,
                        distribute: pending.order == super::transport::ShipmentOrder::Distribute,
                        distribute_delivers: false,
                        all: matches!(pending.amount, super::forms::Amount::All { .. }),
                        sentence: String::new(),
                        silver_working: None,
                    },
                ));
                continue;
            }
            // The goods are welcome and the map cannot say whether they get there, so nothing
            // moves them and nothing claims they moved: the list keeps them and carries the ` ?`
            // that says it may be wrong (`ah-7ale.5`).
            if arrival == super::transport::Arrival::Unmeasured {
                // Nothing held is nothing the ` ?` could be about, and the order's warning is
                // silent on an unmeasured distance.
                if moving.is_empty() {
                    continue;
                }
                // Never gated: this is what the ` ?` is drawn from, and a mark on a figure is not
                // a warning about an order.
                self.units[pending.sender].shipment_unmeasured = true;
                // The sentence that names *which* shipment did it is the switch's.
                if self
                    .options
                    .emits(super::semantics::codes::TRANSPORT_OUT_OF_REACH)
                {
                    let (amount, tag) = self.goods_named(pending, &moving);
                    issues[pending.sender].push((
                        pending.sequence,
                        TransportTargetIssue {
                            to: pending.to.clone(),
                            amount,
                            tag,
                            reason: TransportTargetReason::DistanceUnmeasured,
                            order_index: index,
                            reach: None,
                            to_unshown: pending.to_unshown,
                            unsettled: false,
                            distribute: pending.order
                                == super::transport::ShipmentOrder::Distribute,
                            distribute_delivers: false,
                            all: matches!(pending.amount, super::forms::Amount::All { .. }),
                            sentence: String::new(),
                            silver_working: None,
                        },
                    ));
                }
                continue;
            }
            for (name, tag, moved) in moving {
                if !self.ruleset.can_be_transported(&tag) {
                    sent[pending.sender].push((
                        pending.sequence,
                        TransportSent {
                            amount: 0,
                            tag,
                            to: String::new(),
                            to_unshown: false,
                            refused: true,
                            order_index: index,
                        },
                    ));
                    continue;
                }
                // The sender's own stock goes first, and what it lacks is the ledger's draw on the
                // sharers (`Unit::ConsumeShared`, `ah-iidht`, `ah-653s5`); with no draw the
                // sender's own allowance already bounds `moved`.
                let lent: &[(usize, i64)] = match &draw {
                    Some(draw) if draw.tag.eq_ignore_ascii_case(&tag) => &draw.sharers,
                    _ => &[],
                };
                let own = if lent.is_empty() {
                    moved
                } else {
                    let owed: i64 = lent.iter().map(|(_, take)| take).sum();
                    allowance
                        .get(&pending.sender)
                        .and_then(|allowed| {
                            find_item(&self.ruleset, allowed, &tag).map(|at| allowed[at].amount)
                        })
                        .unwrap_or(0)
                        .clamp(0, (moved - owed).max(0))
                };
                if own > 0 || lent.is_empty() {
                    // Re-resolved by tag rather than kept from the snapshot, exactly as `give`
                    // does: an earlier transport in this same document may have emptied a stock
                    // ahead of this one and shifted every index after it.
                    let Some(live) =
                        find_item(&self.ruleset, &self.units[pending.sender].unit.items, &tag)
                    else {
                        continue;
                    };
                    take_item(&mut self.units[pending.sender].unit.items, live, own);
                    // Resolved the same way the live list above is, rather than by exact tag
                    // equality: an allowance that failed to find its row would silently stay
                    // undecremented, and the item could then move a second time in this phase -
                    // exactly the rule this phase pass exists to enforce (`ah-d0ku`).
                    if let Some(allowed) = allowance.get_mut(&pending.sender) {
                        if let Some(index) = find_item(&self.ruleset, allowed, &tag) {
                            take_item(allowed, index, own);
                        }
                    }
                }
                // A sharer holding less here than the ledger drew is the two walks' stocks
                // disagreeing, not a rule this walk decides: the loan is cut to what the row
                // holds and the sender does not make up the gap, so the shortfall shows on the
                // sent figure rather than being papered over (`ah-653s5`).
                let draws = self.take_draws(&mut allowance, lent, &tag);
                let moved = own + draws.iter().map(|(_, take)| take).sum::<i64>();
                sent[pending.sender].push((
                    pending.sequence,
                    TransportSent {
                        amount: moved,
                        tag: tag.clone(),
                        to: pending.to.clone(),
                        to_unshown: pending.to_unshown,
                        refused: false,
                        order_index: index,
                    },
                ));
                // One lookup for both sides of the transport: it is the same tag either way.
                // `false` for every transport today - `can_be_transported` refuses men - and it
                // is asked rather than assumed so that the answer follows the catalogue.
                let is_man = self.ruleset.is_man(&tag);
                if moved != 0 {
                    // Read before the push: `self.units` is borrowed mutably below. The receiver's
                    // name only where this hex's rows show it - a target the report does not show
                    // is a number and nothing more (`TransportSent::to_unshown`).
                    let receiver_party = pending.receiver.map_or_else(
                        || ItemChangeParty {
                            unit_id: pending.to.clone(),
                            name: None,
                            formed_by: None,
                        },
                        |receiver| self.units[receiver].as_party(),
                    );
                    // What the sharers made up: a loan on each sharer's row for this shipment,
                    // and a draw on the sender's, so the goods pass through it (`ah-iidht`).
                    self.record_sharer_draws(
                        pending.sender,
                        &draws,
                        &name,
                        &tag,
                        &receiver_party,
                        ItemChangeCause::LentForTransport,
                    );
                    // `line` is `None`: what a transport carries is the order's `order_index`,
                    // which `TransportSent` already holds, not a document line (`ah-rgkk.3.1`).
                    self.units[pending.sender].item_log.record(
                        ItemChange {
                            tag: tag.clone(),
                            name: name.clone(),
                            delta: -moved,
                            cause: ItemChangeCause::TransportedOut,
                            line: None,
                            unit_price: None,
                            other: Some(receiver_party),
                            borrower: None,
                            is_man,
                            plural: None,
                        },
                        Stock::Moved,
                    );
                }
                if let Some(receiver) = pending.receiver {
                    add_item(&mut self.units[receiver].unit.items, &name, &tag, moved);
                    let from = self.units[pending.sender].unit.unit_id.clone();
                    let from_party = self.units[pending.sender].as_party();
                    if moved != 0 {
                        self.units[receiver].item_log.record(
                            ItemChange {
                                tag: tag.clone(),
                                name: name.clone(),
                                delta: moved,
                                cause: ItemChangeCause::TransportedIn,
                                line: None,
                                unit_price: None,
                                other: Some(from_party),
                                borrower: None,
                                is_man,
                                plural: None,
                            },
                            Stock::Moved,
                        );
                    }
                    received[receiver].push((
                        pending.sequence,
                        TransportReceived {
                            amount: moved,
                            tag,
                            from,
                        },
                    ));
                }
            }
        }
    }

    /// The ledger's draws on the sharers for one shipment of `tag`, applied: each taken off the
    /// sharer's live stock, and off its allowance where it has one - a sharer that ships this
    /// phase too moves its goods only once in it (`ah-d0ku`). Bounded by what the sharer holds,
    /// so a row is never driven below none; returns what each actually gave (`ah-653s5`).
    fn take_draws(
        &mut self,
        allowance: &mut BTreeMap<usize, Vec<crate::report::model::ItemAmount>>,
        lent: &[(usize, i64)],
        tag: &str,
    ) -> Vec<(usize, i64)> {
        let mut draws: Vec<(usize, i64)> = Vec::new();
        for &(lender, owed) in lent {
            let Some(live) = find_item(&self.ruleset, &self.units[lender].unit.items, tag) else {
                continue;
            };
            let take = owed.min(self.units[lender].unit.items[live].amount).max(0);
            if take == 0 {
                continue;
            }
            take_item(&mut self.units[lender].unit.items, live, take);
            if let Some(allowed) = allowance.get_mut(&lender) {
                if let Some(at) = find_item(&self.ruleset, allowed, tag) {
                    take_item(allowed, at, take.min(allowed[at].amount));
                }
            }
            draws.push((lender, take));
        }
        draws
    }

    /// The ledger's draw for one of `sender`'s shipments, with each sharer's unit id resolved to
    /// its row: the one in the sender's hex first, as the ledger walked it, else the only row of
    /// that number. A sharer no row carries is left out - there is nothing here to take from.
    fn ledger_draw(&self, sender: usize, draw: &super::semantics::ShipmentDraw) -> LedgerDraw {
        let region = &self.units[sender].unit.region_id;
        let sharers = draw
            .sharers
            .iter()
            .filter_map(|(unit_id, lent)| {
                self.units
                    .iter()
                    .position(|other| {
                        other.unit.region_id == *region && other.unit.unit_id == *unit_id
                    })
                    .or_else(|| self.by_id.get(unit_id).copied())
                    .map(|row| (row, *lent))
            })
            .collect();
        LedgerDraw {
            tag: draw.tag.clone(),
            sharers,
        }
    }

    /// The name the drawn goods go by: the sender's own, else the first sharer's, else the tag.
    fn draw_name(&self, draw: &LedgerDraw, held: &[crate::report::model::ItemAmount]) -> String {
        std::iter::once(held)
            .chain(
                draw.sharers
                    .iter()
                    .map(|(row, _)| self.units[*row].unit.items.as_slice()),
            )
            .find_map(|items| {
                find_item(&self.ruleset, items, &draw.tag).map(|at| items[at].name.clone())
            })
            .unwrap_or_else(|| draw.tag.clone())
    }

    /// A loan on each sharer's row for `sender`'s shipment to `receiver`, and the matching draw on
    /// the sender's, so the goods pass through it (`ah-iidht`). `cause` is the loan's:
    /// [`ItemChangeCause::LentForTransport`] for a shipment that goes out,
    /// [`ItemChangeCause::LentForRefusedTransport`] for one refused for its fee (`ah-w5yu0`).
    fn record_sharer_draws(
        &mut self,
        sender: usize,
        draws: &[(usize, i64)],
        name: &str,
        tag: &str,
        receiver: &ItemChangeParty,
        cause: ItemChangeCause,
    ) {
        let is_man = self.ruleset.is_man(tag);
        let sender_party = self.units[sender].as_party();
        for &(lender, take) in draws {
            let lender_party = self.units[lender].as_party();
            self.units[lender].item_log.record(
                ItemChange {
                    tag: tag.to_string(),
                    name: name.to_string(),
                    delta: -take,
                    cause,
                    line: None,
                    unit_price: None,
                    other: Some(receiver.clone()),
                    borrower: Some(sender_party.clone()),
                    is_man,
                    plural: None,
                },
                Stock::Moved,
            );
            self.units[sender].item_log.record(
                ItemChange {
                    tag: tag.to_string(),
                    name: name.to_string(),
                    delta: take,
                    cause: ItemChangeCause::DrawnFromSharer,
                    line: None,
                    unit_price: None,
                    other: Some(lender_party),
                    borrower: None,
                    is_man,
                    plural: None,
                },
                Stock::Moved,
            );
        }
    }

    /// A shipment refused for its fee: the ledger's draw on the sharers is taken as the shipment
    /// would have taken it, and lands on the sender, where the engine leaves it (`ah-b7g4d`,
    /// `ah-653s5`). Nothing is sent and nothing arrives. The returned goods are not added to the
    /// sender's allowance: they have already moved this phase (`ah-d0ku`).
    fn return_refused_draws(
        &mut self,
        pending: &PendingTransport,
        allowance: &mut BTreeMap<usize, Vec<crate::report::model::ItemAmount>>,
        draw: &LedgerDraw,
        held: &[crate::report::model::ItemAmount],
    ) {
        if !self.ruleset.can_be_transported(&draw.tag) {
            return;
        }
        let receiver_party = pending.receiver.map_or_else(
            || ItemChangeParty {
                unit_id: pending.to.clone(),
                name: None,
                formed_by: None,
            },
            |receiver| self.units[receiver].as_party(),
        );
        let name = self.draw_name(draw, held);
        let draws = self.take_draws(allowance, &draw.sharers, &draw.tag);
        let drawn: i64 = draws.iter().map(|(_, take)| take).sum();
        if drawn == 0 {
            return;
        }
        add_item(
            &mut self.units[pending.sender].unit.items,
            &name,
            &draw.tag,
            drawn,
        );
        self.record_sharer_draws(
            pending.sender,
            &draws,
            &name,
            &draw.tag,
            &receiver_party,
            ItemChangeCause::LentForRefusedTransport,
        );
    }

    /// The units that lend `source` what it spends: every *other* unit of its faction in its
    /// region carrying `SHARE`, in report order - the engine's `Unit::GetSharedNum` and
    /// `Unit::ConsumeShared` (`unit.cpp`), which count the spender once, as itself (`ah-0mch`).
    /// Report order puts a formed sharer at the end of its former's structure, not after every
    /// unit (`ah-k1ue`).
    fn lending_sharers(&self, source: usize) -> Vec<usize> {
        let spender = &self.units[source].unit;
        report_order(&self.placements())
            .into_iter()
            .map(|index| (index, &self.units[index]))
            .filter(|(index, other)| {
                *index != source
                    && other.unit.region_id == spender.region_id
                    && other.unit.faction_id == spender.faction_id
                    && other
                        .unit
                        .flags
                        .iter()
                        .any(|flag| flag.eq_ignore_ascii_case("sharing"))
            })
            .map(|(index, _)| index)
            .collect()
    }

    /// The source's own items with every lender's added in, men excepted: what an exact
    /// quantity is clamped against (`ah-0mch`).
    fn pooled_items(
        &self,
        source: usize,
        lenders: &[usize],
    ) -> Vec<crate::report::model::ItemAmount> {
        let mut pooled = self.units[source].unit.items.clone();
        for &lender in lenders {
            for item in &self.units[lender].unit.items {
                if item.amount > 0 && !self.ruleset.is_man(&item.tag) {
                    add_item(&mut pooled, &item.name, &item.tag, item.amount);
                }
            }
        }
        pooled
    }

    /// What one transfer actually moves out of `holder`: the tag, the name the holder writes it
    /// by, and how many.
    ///
    /// Snapshotted before anything moves, because the caller mutates the list this was read
    /// from.
    ///
    /// `rules/give` lists the classes and defines `ITEM`/`ITEMS` as "the combination of all of
    /// the previous categories", so it needs no classifying: it is everything. `MAN`/`MEN` is
    /// `composition::men_in`'s filter, the same one that derived the headcount to begin with.
    /// Every other class asks the catalogue (`Ruleset::class_members`, `ah-3sp7.1`); `ADVANCED`,
    /// `MAGIC` and `SPECIAL` stay unresolvable because the data page never states their members,
    /// and so does a word that is not a class at all.
    ///
    /// `GIVE target UNIT` hands over the whole unit rather than anything it holds - ownership is
    /// a different question from what a row shows, and is left to a later issue.
    ///
    /// Permission is not asked here: `move_between` asks the transfer's `GiveVerdict` per tag,
    /// and TRANSPORT has its own gate (`ah-amkn`).
    fn tags_moved(
        &self,
        holder: usize,
        what: &super::forms::Selector,
        amount: &super::forms::Amount,
    ) -> Vec<(String, String, i64)> {
        self.tags_moved_from(&self.units[holder].unit.items, what, amount)
    }

    /// The goods a settled refusal of this line names, exactly as the order's warning names them
    /// (`check_transport_reach`), or `None` for a line naming no item - the warning words a
    /// refusal for a named item only. `(0, tag)` names no figure, so the sentence says the order
    /// moves nothing; the tag is still carried for the DISTRIBUTE hint, and is empty where neither
    /// the catalogue nor the stock knows the name.
    ///
    /// - An exact amount names the ordered figure of an item the game transports, unless the
    ///   ledger finds the sender holding none of it as the line runs (`ah-19f7`). That is the
    ///   ledger's answer and not this walk's own stock, which may lack what the month adds before
    ///   TRANSPORT - WORK runs first (`rules/sequenceofevents`) - so the two places cannot
    ///   disagree.
    /// - An `ALL` that finds nothing to move - none held, or no more than `EXCEPT` keeps - names
    ///   none (`ah-o9t1`); one that does is counted by [`Self::goods_named`].
    fn warned_goods(
        &self,
        pending: &PendingTransport,
        held: &[crate::report::model::ItemAmount],
        moving: &[(String, String, i64)],
    ) -> Option<(i64, String)> {
        let super::forms::Selector::Item(text) = &pending.what else {
            return None;
        };
        let tag = || item_named(Some(&self.ruleset), text, || held.iter()).unwrap_or_default();
        match pending.amount {
            super::forms::Amount::Exact(ordered) => {
                let tag = tag();
                let holds_none = self
                    .nothing_to_ship
                    .contains(&(pending.sender, pending.line));
                // No claim about goods the game would not carry (`ah-7j90`).
                if tag.is_empty() || !self.ruleset.can_be_transported(&tag) {
                    return Some((0, String::new()));
                }
                let holds_none = ordered <= 0 || holds_none;
                Some((if holds_none { 0 } else { ordered }, tag))
            }
            _ if moving.is_empty() => Some((0, tag())),
            _ => Some(self.goods_named(pending, moving)),
        }
    }

    /// The same question asked of an explicit item list rather than of a row's live holdings, so
    /// that a transport phase can resolve against the allowance it opened with while the movement
    /// itself is applied to the live list (`ah-d0ku`).
    fn tags_moved_from(
        &self,
        held_items: &[crate::report::model::ItemAmount],
        what: &super::forms::Selector,
        amount: &super::forms::Amount,
    ) -> Vec<(String, String, i64)> {
        // The preview has no way to say "cannot be established", so a selector this walk cannot
        // resolve simply moves nothing - which is what each of the early returns this replaced
        // did (`ah-1zca.5`).
        let super::transfers::Selection::Tags(selected) =
            super::transfers::selected(&self.ruleset, what, amount, || held_items.iter())
        else {
            return Vec::new();
        };

        selected
            .into_iter()
            .map(|item| {
                let moved = super::transfers::quantity_moved(amount, item.held);
                (item.name, item.tag, moved)
            })
            .filter(|(_, _, moved)| *moved > 0)
            .collect()
    }
}

/// Puts every unit's headcount back in step with the items it will actually hold.
///
/// `men` is derived from the item list (`composition::men_in`), so any pass that moves items has to
/// re-derive it or the two drift apart - which is what `TAKE FROM 1234 10 HUMN` did before this
/// function existed, leaving a row reading `20 HUMN` in ITEMS and `10` in MEN.
///
/// Men that arrived by a route the walk did not see were bought. `rules/economy_recruiting`: "New
/// recruits will not have any skills or items" - so they merge in at zero and dilute the unit's
/// skills exactly as gifted men do, by the same rule in `rules/give`.
fn settle_headcounts(units: &mut [WorkingUnit], ruleset: &crate::movement::rules::Ruleset) {
    for working in units {
        // Named before the early return below, so an estimated unit reports them too: men whose
        // own skills are unknown are left out of every merge, not merged in at zero
        // (`ah-agbm`, `ah-rgkk.2.1`).
        working.men_of_unknown_skill = working
            .taken_unshown
            .iter()
            .filter(|taken| ruleset.is_man(&taken.tag))
            .cloned()
            .collect();
        // A headcount the report itself could only estimate stays exactly as the parser left it:
        // re-deriving from a list the catalogue cannot fully read is the guess `classify_unit`
        // refuses to make (`composition.rs:56-63`), under another name.
        if working.unit.men_estimated {
            // The recruits the ledger did settle were therefore never merged in: the unit's
            // Skills figures are the reported ones, not diluted ones. When the ledger could not
            // settle them either, nothing is claimed - inferring the count from the item list is
            // the very derivation this early return refuses to make (`ah-rgkk.2.1`).
            working.recruits_unmerged = !working.recruited.is_empty();
            continue;
        }
        let before = working.unit.men;
        let (by_race, total) = composition::men_in(&working.unit.items, ruleset);
        let recruited = if working.recruited.is_empty() {
            // No exact settled recruit to read - either nothing was recruited, or a `BUY ALL`
            // makes the exact figure unknowable and this falls back to the net change in the item
            // list exactly as it did before `UnitItemEffects::recruited` existed.
            if total > before {
                // A man tag credited from a unit this hex does not show (`ah-agbm`'s
                // `taken_unshown`) is not a recruit: its true skills are unknown, not zero,
                // exactly as `apply_gifts_of_men` already marks that unit `Unknowable` rather than
                // guessing. Left out of the merge here, or the checks and the units table would
                // disagree about the same arrival.
                let taken_unknown: i64 = working
                    .taken_unshown
                    .iter()
                    .filter(|taken| ruleset.is_man(&taken.tag))
                    .map(|taken| taken.amount)
                    .sum();
                total - before - taken_unknown
            } else {
                0
            }
        } else {
            // A same-race gift out and recruit back in can leave `total` unchanged even though a
            // recruit arrived (`ah-4a13`) - the exact settled list still dilutes the unit's
            // skills even when the net headcount does not move.
            working.recruited.iter().map(|item| item.amount).sum()
        };
        if recruited > 0 {
            working.unit.skills = merge_skills(&working.unit.skills, before, &[], recruited);
            working.skill_merges.push(SkillMerge {
                cause: SkillMergeCause::Recruited,
                // Recruits come from the market, not from a unit.
                from: String::new(),
                men: recruited,
                men_before: before,
                // A `BUY ALL` leaves no exact settled list, so there is no race breakdown to
                // report and the count above came from the item list's net change instead.
                men_arriving: working.recruited.clone(),
                count_inferred: working.recruited.is_empty(),
                // `rules/economy_recruiting`: "New recruits will not have any skills or items".
                arriving_skills: Vec::new(),
                skills: working.unit.skills.clone(),
            });
        }
        working.unit.men_by_race = by_race;
        working.unit.men = total;
    }
}

/// The receiving unit's skills once `moved` men arrive from a unit whose own skills are `arriving`.
///
/// Points are per man (`level_for_points`), so the merged figure is the headcount-weighted average:
/// a skill either side lacks contributes zero for its men, which is why arriving men can LOWER a
/// level. Integer division truncates, and the remainder is dropped rather than tracked: the report
/// itself prints only a truncated per-man figure, so there is no exact total to preserve.
///
/// The giver is deliberately absent: dividing evenly among people leaves its points per man
/// unchanged, so a GIVE never alters the giver's own skills.
pub(crate) fn merge_skills(
    into: &[Skill],
    into_men: i64,
    arriving: &[Skill],
    moved: i64,
) -> Vec<Skill> {
    if into_men + moved == 0 {
        return into.to_vec();
    }

    // The receiver's own order first, then whatever only the men bring, in their order - never
    // sorted, so the units table lists a unit's skills as its report and the Skills popup do
    // (`ah-isae`).
    let mut tags: Vec<&str> = Vec::new();
    for skill in into.iter().chain(arriving.iter()) {
        if !tags.contains(&skill.tag.as_str()) {
            tags.push(skill.tag.as_str());
        }
    }

    tags.into_iter()
        .filter_map(|tag| {
            let held = into.iter().find(|skill| skill.tag == tag);
            let coming = arriving.iter().find(|skill| skill.tag == tag);
            let held_points = held.map_or(0, |skill| i64::from(skill.points));
            let coming_points = coming.map_or(0, |skill| i64::from(skill.points));
            let points = (into_men * held_points + moved * coming_points) / (into_men + moved);
            if points <= 0 {
                return None;
            }
            let points = points as u32;
            let name = held
                .or(coming)
                .map(|skill| skill.name.clone())
                .unwrap_or_default();
            Some(Skill {
                name,
                tag: tag.to_string(),
                level: level_for_points(points),
                points,
            })
        })
        .collect()
}

/// [`read_flag_order`] on a raw order line: its arguments trimmed through `consumed_arguments`
/// first, so `SHARE 0 note` reads as `SHARE 0` exactly as the walk's own arm reads it - the one
/// entry for every reader that sees the line before the grammar has (review finding 1, `ah-e529`).
pub(crate) fn read_flag_line(
    command: &super::lexer::Token,
    arguments: &[super::lexer::Token],
    ruleset: Option<&Ruleset>,
) -> Option<FlagChange> {
    let consumed = super::grammar::consumed_arguments(command, arguments, ruleset)?;
    // `REVEAL FACTON` matches the bare `REVEAL` form, which consumes nothing - but the engine
    // refuses the line and the flag stands: "REVEAL: Invalid value." and "CONSUME: Invalid value."
    // (`../Atlantis/parseorders.cpp` `Game::ProcessRevealOrder`, `Game::ProcessConsumeOrder`).
    // SPOILS is not among them: `Game::ProcessSpoilsOrder` clears every spoils flag before it
    // looks at a bad argument, which is exactly the bare order's reading.
    let refused_choice = command.is("reveal") || command.is("consume");
    if refused_choice && consumed.is_empty() && !arguments.is_empty() {
        return None;
    }
    read_flag_order(command, consumed)
}

/// The flag order this line is, if it is one.
///
/// `None` for every other command and for a flag order whose argument the grammar refuses, so a
/// caller falls through to its next arm. `arguments` is what `consumed_arguments` already trimmed,
/// so a trailing token a valid order ignores never reaches here.
pub(crate) fn read_flag_order(
    command: &super::lexer::Token,
    arguments: &[super::lexer::Token],
) -> Option<FlagChange> {
    use crate::report::flags::{Group, Setting};

    let toggle = |setting: Setting| {
        super::forms::read_flag(arguments).map(|on| FlagChange::Toggle { setting, on })
    };
    let choose = |group: Group, states: &[(&str, Setting)]| match arguments {
        [] => Some(FlagChange::Choose {
            group,
            chosen: None,
        }),
        [only] => states
            .iter()
            .find(|(word, _)| only.is(word))
            .map(|(_, setting)| FlagChange::Choose {
                group,
                chosen: Some(*setting),
            }),
        _ => None,
    };

    if command.is("guard") {
        toggle(Setting::Guarding)
    } else if command.is("avoid") {
        toggle(Setting::Avoiding)
    } else if command.is("behind") {
        toggle(Setting::Behind)
    } else if command.is("share") {
        toggle(Setting::Sharing)
    } else if command.is("autotax") {
        toggle(Setting::Taxing)
    } else if command.is("noaid") {
        toggle(Setting::NoAid)
    } else if command.is("hold") {
        toggle(Setting::Holding)
    } else if command.is("nocross") {
        toggle(Setting::NoCross)
    } else if command.is("reveal") {
        choose(
            Group::Reveal,
            &[
                ("unit", Setting::RevealingUnit),
                ("faction", Setting::RevealingFaction),
            ],
        )
    } else if command.is("consume") {
        choose(
            Group::Consume,
            &[
                ("unit", Setting::ConsumingUnit),
                ("faction", Setting::ConsumingFaction),
            ],
        )
    } else if command.is("spoils") {
        // `rules/spoils`: bare SPOILS "is equivalent to 'SPOILS ALL'", and ALL is the state no
        // report prints a flag for - so both clear the group.
        match arguments {
            [only] if only.is("all") => Some(FlagChange::Choose {
                group: Group::Spoils,
                chosen: None,
            }),
            _ => choose(
                Group::Spoils,
                &[
                    ("none", Setting::SpoilsWeightless),
                    ("walk", Setting::SpoilsWalking),
                    ("ride", Setting::SpoilsRiding),
                    ("fly", Setting::SpoilsFlying),
                    ("swim", Setting::SpoilsSwimming),
                    ("sail", Setting::SpoilsSailing),
                ],
            ),
        }
    } else {
        None
    }
}

/// The index of the item this text names, accepting the same spellings the game does.
///
/// The catalogue as well as the holding, through the one resolver every surface uses
/// ([`item_named`]): a player may write `LEADER`, which the catalogue knows and a unit's own
/// `8 leaders [LEAD]` matches neither way round (`ah-vcp8.1`). A tag the catalogue knows but this
/// unit does not hold still answers `None`, exactly as it did before.
fn find_item(
    ruleset: &Ruleset,
    items: &[crate::report::model::ItemAmount],
    text: &str,
) -> Option<usize> {
    let tag = item_named(Some(ruleset), text, || items.iter())?;
    items
        .iter()
        .position(|item| item.tag.eq_ignore_ascii_case(&tag))
}

fn take_item(items: &mut Vec<crate::report::model::ItemAmount>, index: usize, amount: i64) {
    items[index].amount -= amount;
    if items[index].amount <= 0 {
        // The report never lists an empty stock, so neither does the preview.
        items.remove(index);
    }
}

fn add_item(items: &mut Vec<crate::report::model::ItemAmount>, name: &str, tag: &str, amount: i64) {
    if let Some(existing) = items.iter_mut().find(|item| item.tag == tag) {
        existing.amount += amount;
    } else {
        items.push(crate::report::model::ItemAmount::new(
            amount,
            name.to_string(),
            tag.to_string(),
        ));
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn an_unattributed_change_writes_no_cause_key() {
        let change = super::FieldChange {
            field: "name".to_string(),
            original: "Scouts".to_string(),
            cause: None,
        };

        let wire = serde_json::to_value(&change).expect("a FieldChange serializes");

        assert!(
            wire.get("cause").is_none(),
            "an unattributed change must leave the key out rather than write null, because the \
             generated `cause?: string` says the key may be absent and is never null: {wire}"
        );
    }

    #[test]
    fn an_attributed_change_writes_its_cause() {
        let change = super::FieldChange {
            field: "structureId".to_string(),
            original: "".to_string(),
            cause: Some("ENTER 12".to_string()),
        };

        let wire = serde_json::to_value(&change).expect("a FieldChange serializes");

        assert_eq!(wire.get("cause").and_then(|c| c.as_str()), Some("ENTER 12"));
    }

    use super::*;

    const RULESET: &str = atlantis_hud_fixtures::RULESET_JSON;

    /// A one-region report with two own units, the second there to prove untouched units stay
    /// out of the answer.
    fn report() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Walker (900), Foo (1), behind, leader [LEAD], 3 swords [SWOR]. Weight: 10. Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
            // Empty, so a test can ENTER something the hex has: an ENTER of a structure the hex
            // does not have is refused and moves nobody (`ah-5maa`).
            "+ Tower [4] : Tower.",
            "",
        ]
        .join("\n")
    }

    #[test]
    fn the_settle_takes_each_route_from_the_reading_it_is_given() {
        use crate::movement::graph::Direction::Southeast;
        use crate::movement::orders::MoveStep;
        let mut cache = crate::cache::ReportCache::new();
        let parsed = cache.classified(&report(), RULESET);
        let ruleset = cache.ruleset(RULESET).expect("the fixture ruleset loads");
        let ordered = crate::movement::fleet::OrderedUnits::of_month(
            &parsed,
            "unit 900\nMOVE SE\n",
            Some(ruleset.as_ref()),
        );
        let (units, _) = settle(
            &parsed,
            &ruleset,
            "unit 900\n",
            &ordered,
            None,
            super::super::semantics::CheckOptions::default(),
        );
        let walker = units
            .iter()
            .find(|entry| entry.unit.unit_id == "900")
            .expect("the walker is settled");
        assert_eq!(walker.move_steps, Some(vec![MoveStep::Go(Southeast)]));
        assert_eq!(walker.move_command.as_deref(), Some("MOVE"));
    }

    #[test]
    fn a_formed_rows_route_is_the_one_under_its_form_line() {
        use crate::movement::graph::Direction::Southeast;
        use crate::movement::orders::MoveStep;
        let document = "unit 900\nFORM 1\nMOVE SE\nEND\nGIVE NEW 1 1 LEAD\n";
        let mut cache = crate::cache::ReportCache::new();
        let parsed = cache.classified(&report(), RULESET);
        let ruleset = cache.ruleset(RULESET).expect("the fixture ruleset loads");
        let ordered = crate::movement::fleet::OrderedUnits::of_month(
            &parsed,
            document,
            Some(ruleset.as_ref()),
        );
        let (units, _) = settle(
            &parsed,
            &ruleset,
            document,
            &ordered,
            None,
            super::super::semantics::CheckOptions::default(),
        );
        let formed = units
            .iter()
            .find(|entry| entry.formed && entry.unit.unit_id == "new-1")
            .expect("the formed row is settled");
        assert_eq!(
            formed.key(),
            crate::orders::blocks::OrderedUnitKey::Formed(2),
            "the row is keyed by the line of its FORM (ah-74y9)"
        );
        assert_eq!(formed.move_steps, Some(vec![MoveStep::Go(Southeast)]));
    }

    #[test]
    fn a_name_synonym_previews_exactly_as_its_canonical_spelling_does() {
        for (synonym, canonical) in [
            ("SHIP", "OBJECT"),
            ("BUILDING", "OBJECT"),
            ("STRUCTURE", "OBJECT"),
            ("TOWN", "CITY"),
            ("VILLAGE", "CITY"),
        ] {
            assert_eq!(
                preview(&format!("unit 900\nNAME {synonym} \"Dawn Treader\"\n")),
                preview(&format!("unit 900\nNAME {canonical} \"Dawn Treader\"\n")),
                "NAME {synonym} must preview as NAME {canonical}"
            );
        }
    }

    #[test]
    fn the_preview_carries_the_checks_it_is_given() {
        let orders = "unit 900\nNAME UNIT \"Dawn Treader\"\n";

        let with_default =
            preview_with_options(orders, super::super::semantics::CheckOptions::default());
        let with_transport_silenced = preview_with_options(
            orders,
            super::super::semantics::CheckOptions {
                disabled: ["transport-out-of-reach".to_string()].into_iter().collect(),
                ..super::super::semantics::CheckOptions::default()
            },
        );

        assert_eq!(
            with_default,
            preview(orders),
            "the options the forecast is handed must not change a preview with no refusal in it"
        );
        assert_eq!(
            with_transport_silenced, with_default,
            "silencing an unrelated refusal must leave this preview alone"
        );
    }

    fn preview_with_options(
        orders: &str,
        options: super::super::semantics::CheckOptions,
    ) -> OrdersPreviewResponse {
        preview_orders_on_map(
            &mut ReportCache::new(),
            RULESET,
            &report(),
            "[]",
            orders,
            "",
            "",
            options,
        )
        .expect("the ruleset loads")
    }

    fn preview(orders: &str) -> OrdersPreviewResponse {
        preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report(),
            "[]",
            orders,
        )
        .expect("the ruleset loads")
    }

    /// Like `report()`, but with a market line on each side and the giver holding fur, for the
    /// `BUY`/`SELL`/`WITHDRAW`/`TAKE` increments (`ah-agbm`).
    fn report_with_market() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 12 horses [HORS] at $10.",
            "  Wanted: 100 fur [FUR] at $10.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            // A unit's silver is an item, not a `$` figure: without this line the unit has none,
            // and since `ah-omn7` a `BUY` it cannot pay for takes nothing.
            "* Walker (900), Foo (1), behind, leader [LEAD], 3 swords [SWOR], 10 fur [FUR], 100 silver [SILV]. Weight: 20. Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n")
    }

    /// A mage who can cast `Enchant_Swords` and holds none of its materials (`ah-ofpb.5`).
    fn report_with_an_empty_handed_enchanter() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Enchanter (900), Foo (1), behind, leader [LEAD]. Weight: 10. \
             Capacity: 0/0/15/0. Skills: enchant swords [ESWO] 3 (270).",
            "",
        ]
        .join("\n")
    }

    /// `ah-z9g8`. The gate is asked of the unit's own verdict, over entries built by the real walk.
    #[test]
    fn a_decided_row_answers_the_gate_itself() {
        let ruleset = std::sync::Arc::new(Ruleset::from_json(RULESET).expect("the ruleset loads"));
        let decided_900 = |text: &str, orders: &str, dissolving: bool| {
            let report = ReportCache::new().classified(text, RULESET);
            let ordered = crate::movement::fleet::OrderedUnits::of_month(
                &report,
                orders,
                Some(ruleset.as_ref()),
            );
            let (units, _) = settle(
                &report,
                &ruleset,
                orders,
                &ordered,
                None,
                crate::orders::semantics::CheckOptions::default(),
            );
            let entry = units
                .into_iter()
                .find(|entry| entry.unit.unit_id == "900")
                .expect("the fixture has unit 900");
            Decided {
                formed: entry.formed,
                dissolving,
                entry,
                status: UnitPreviewStatus::Present,
                arrival: None,
                ends_at: None,
                aboard: None,
                dissolves_into: None,
            }
        };

        let cast = decided_900(
            &report_with_an_empty_handed_enchanter(),
            "unit 900\nCAST Enchant_Swords\n",
            false,
        );
        assert!(
            !cast.has_preview_row(&cast.entry.changes()),
            "a logged change that moved nothing earns no row"
        );

        let orders = "unit 900\nSELL 5 fur\nWITHDRAW 5 FUR\n";
        let netted = decided_900(&report_with_market(), orders, false);
        // The fixture's shape: the moved-stock term is the only one keeping this row.
        assert!(netted.entry.changes().is_empty());
        assert!(netted.entry.study.is_none());
        assert!(
            netted.has_preview_row(&netted.entry.changes()),
            "stock moved and netted to zero"
        );

        let dissolving = decided_900(&report_with_market(), orders, true);
        assert!(
            !dissolving.has_preview_row(&dissolving.entry.changes()),
            "a dissolving unit's moved stock earns it nothing"
        );
    }

    /// Like `report_with_market()`, but the market sells people and the unit already has men, a
    /// skill and the silver to spend - for `settle_headcounts`' recruiting cases.
    fn report_with_market_selling_people() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 20 humans [HUMN] at $38.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Crew (900), Foo (1), 10 humans [HUMN], 400 silver [SILV]. Weight: 100. \
             Capacity: 0/0/150/0. Skills: lumberjack [LUMB] 3 (180).",
            "",
        ]
        .join("\n")
    }

    /// A hex with one own unit of eight men holding iron, for the `PRODUCE` cases.
    /// `report_with_market`'s own unit is a one-man leader, which makes at most one of anything.
    ///
    /// The men must be the *first* item on the line: `count_men` (`report/unit.rs:217`) reads the
    /// headcount off `items.first()`, which is the report's own convention.
    fn report_with_a_smith() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Smiths (900), Foo (1), behind, 8 orcs [ORC], 20 iron [IRON]. Weight: 180. Capacity: 0/0/120/0. Skills: weaponsmith [WEAP] 1 (30).",
            "",
        ]
        .join("\n")
    }

    /// [`report_with_a_smith`], with a quartermaster owning a Caravanserai to transport to - so
    /// what a `PRODUCE` makes has a target `rules/transport` accepts (`ah-64wm`).
    fn report_with_a_smith_and_a_quartermaster() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Smiths (900), Foo (1), behind, 8 orcs [ORC], 20 iron [IRON]. Weight: 180. Capacity: 0/0/120/0. Skills: weaponsmith [WEAP] 1 (30).",
            "+ Waystation [1] : Caravanserai.",
            "  * Broker (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: quartermaster [QUAM] 1 (30).",
            "",
        ]
        .join("\n")
    }

    /// [`report_with_a_smith`], with a neighbour to give to - for the cases where a transfer and a
    /// `PRODUCE` are written in the same month (`ah-qct4`).
    ///
    /// A second helper rather than a second unit on the shipped one, because `only_unit` asserts
    /// exactly one unit changed for three tests that already read it. The men stay the *first*
    /// item on each own unit's line, as `count_men` (`report/unit.rs:221`) requires.
    fn report_with_a_smith_and_a_neighbour() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Smiths (900), Foo (1), behind, 8 orcs [ORC], 20 iron [IRON]. Weight: 180. Capacity: 0/0/120/0. Skills: weaponsmith [WEAP] 1 (30).",
            "* Hands (901), Foo (1), orc [ORC]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n")
    }

    /// Two own units, the giver holding men whose tag, report name and catalogue name are three
    /// different words - `LEAD`, `leaders`, `leader` - which is what makes the spellings diverge.
    ///
    /// The men must be the *first* item on each own unit's line (`count_men`,
    /// `report/unit.rs:221`).
    fn report_with_leaders() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Guards (900), Foo (1), behind, 8 leaders [LEAD], 20 iron [IRON]. Weight: 180. \
             Capacity: 0/0/120/0.",
            "* Hands (901), Foo (1), orc [ORC]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n")
    }

    /// Two regions joined by an exit, own units in both, and foreign units - for the
    /// `TRANSPORT`/`DISTRIBUTE` cases (`ah-bxgs`, `ah-64wm`). `5530` sends and is an ordinary unit,
    /// so a transport aimed back at it has an ineligible own target to name.
    ///
    /// Every eligible target is rules-valid: `rules/transport` wants the quartermaster skill,
    /// `rules/economy_transport` wants ownership of a Caravanserai, and
    /// `rules/world_structures` makes the owner "the first unit listed under the object" - so
    /// `5531` and `6857` each open a Caravanserai, while `6858` is listed second inside `6857`'s
    /// and owns nothing. `5532` is a quartermaster standing in no structure at all.
    ///
    /// The foreign side covers what our report cannot say: `7001` owns no Caravanserai, which is
    /// certain; `7003` is a disclosed quartermaster owning one, whose faction's attitude toward
    /// ours is not in our report (`rules/com_attitudes`); `7004` owns one with its skills
    /// undisclosed.
    ///
    /// The men must be the *first* item on each own unit's line (`count_men`,
    /// `report/unit.rs:217`).
    fn report_across_two_hexes() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  Wanted: 100 stone [STON] at $10.",
            "",
            "Exits:",
            "  Southeast : mountain (2,2) in Nowhere.",
            "",
            "* Sender (5530), Foo (1), 6 orcs [ORC], 40 stone [STON], 2 horses [HORS], \
             5 fur [FUR]. Weight: 300. Capacity: 0/0/90/0.",
            "* Loader (5532), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: quartermaster [QUAM] 1 (30).",
            "+ Waystation [1] : Caravanserai.",
            "  * Broker (5531), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: quartermaster [QUAM] 3 (180).",
            "",
            "mountain (2,2) in Nowhere, 5 dwarves (dwarves), $3.",
            "",
            "Exits:",
            "  Northwest : plain (1,1) in Nowhere.",
            "",
            "+ Trade Post [1] : Caravanserai.",
            // Silver to pay what it forwards: a shipment its month cannot pay for ships nothing
            // (`ah-7ale.4`).
            "  * Quartermaster (6857), Foo (1), leader [LEAD], 15 stone [STON], \
             100000 silver [SILV]. Weight: 10. \
             Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 5 (450).",
            "  * Hauler (6858), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: quartermaster [QUAM] 1 (30).",
            "+ Ent Trade Emporium [2] : Caravanserai.",
            "  - Trader (7003), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: quartermaster [QUAM] 3 (180).",
            "+ Camel Yard [3] : Caravanserai.",
            "  - Camel Master (7004), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "- Stranger (7001), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n")
    }

    fn two_hex_preview(orders: &str) -> OrdersPreviewResponse {
        preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report_across_two_hexes(),
            "[]",
            orders,
        )
        .expect("the ruleset loads")
    }

    /// A mage holding swords to enchant, for the `CAST` cases (`ah-ofpb.5`).
    fn report_with_a_mage() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Enchanter (900), Foo (1), behind, leader [LEAD], 20 swords [SWOR]. Weight: 220. \
             Capacity: 0/0/15/0. Skills: enchant swords [ESWO] 3 (270).",
            "",
        ]
        .join("\n")
    }

    fn preview_over(report: &str, orders: &str) -> OrdersPreviewResponse {
        preview_orders_for_remembered_report(&mut ReportCache::new(), RULESET, report, "[]", orders)
            .expect("the ruleset loads")
    }

    fn trident_preview_over(report: &str, orders: &str) -> OrdersPreviewResponse {
        preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            atlantis_hud_fixtures::NEWAGE_TRIDENT_RULESET_JSON,
            report,
            "[]",
            orders,
        )
        .expect("the Trident ruleset loads")
    }

    fn trident_wilderness_report() -> String {
        [
            "Foo (1) Report",
            "",
            "mountain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Builder (900), Foo (1), 10 humans [HUMN], 120 stone [STON]. Weight: 130. Capacity: 0/0/150/0. Skills: building [BUIL] 3 (180).",
            "",
        ]
        .join("\n")
    }

    /// A refused founding spends nothing, so the month leaves this unit exactly as the report
    /// showed it and the preview has no row to draw at all. The refusal itself is an advisory
    /// finding now (`build-site-refused`), not preview data (`ah-g9sf.11`).
    #[test]
    fn a_refused_founder_changes_nothing_at_all() {
        let response =
            trident_preview_over(&trident_wilderness_report(), "unit 900\nBUILD Palace\n");

        assert!(
            response.regions.is_empty(),
            "a refused founder keeps its material, so nothing changed: {:?}",
            response.regions
        );

        // The control, so "nothing changed" is the refusal's doing rather than a preview that
        // cannot see this fixture at all: a Fort carries neither placement rule
        // (`newage trident data/Fort`), and the same builder in the same wilderness spends for it.
        let allowed = trident_preview_over(&trident_wilderness_report(), "unit 900\nBUILD Fort\n");
        let built = only_unit(&allowed);
        assert!(
            !built.built.is_empty(),
            "an unrefused founder does spend: {built:?}"
        );
        assert_eq!(
            built
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map(|item| item.amount),
            Some(90),
            "the refused case keeps the 120 stone this one spends 30 of"
        );
    }

    /// A mountain wilderness holding one farmer, with whatever it carries written in.
    ///
    /// A Farm costs 10 and is built from either wood or stone (`newage trident data/farming`,
    /// `rules/tabletradestructures`), and farming 3 is what raises one - so this builder's men
    /// alone could do 30 units of work and the Farm wants only 10.
    fn trident_farmer_report(carrying: &str) -> String {
        [
            "Foo (1) Report",
            "",
            "mountain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            &format!(
                "* Builder (900), Foo (1), 10 humans [HUMN], {carrying}. Weight: 130. \
                 Capacity: 0/0/150/0. Skills: farming [FARM] 3 (180)."
            ),
            "",
        ]
        .join("\n")
    }

    fn build_spent(unit: &UnitPreview, tag: &str) -> Option<i64> {
        unit.item_changes
            .iter()
            .find(|change| change.tag == tag && change.cause == ItemChangeCause::BuildSpent)
            .map(|change| change.delta)
    }

    /// `rules/build` (New Age: Trident): "You can specify WOOD or STONE after the object type to
    /// restrict which material is used. If the preferred material is not available, the order will
    /// fail with an error."
    #[test]
    fn trident_build_from_wood_never_spends_stone() {
        let stone_only = trident_preview_over(
            &trident_farmer_report("20 stone [STON]"),
            "unit 900\nBUILD Farm WOOD\n",
        );
        assert!(
            stone_only.regions.is_empty(),
            "a build with no wood spends nothing: {:?}",
            stone_only.regions
        );

        let both = trident_preview_over(
            &trident_farmer_report("20 stone [STON], 20 wood [WOOD]"),
            "unit 900\nBUILD Farm WOOD\n",
        );
        let unit = only_unit(&both);
        assert_eq!(build_spent(unit, "WOOD"), Some(-10));
        assert_eq!(build_spent(unit, "STON"), None);
        assert_eq!(unit.built.len(), 1, "{:?}", unit.built);
    }

    /// The other half of the same case: nothing is spent, and the line is marked uncounted rather
    /// than forecast.
    ///
    /// The builder holds stone and no wood, and it is the *recipe* that settles this rather than
    /// the empty pocket: `BUILD Farm WOOD` by a unit with no wood warns and spends nothing
    /// (`a_build_from_a_material_the_unit_has_not_got_is_a_warning`), where a Tower's recipe not
    /// offering wood at all cannot be settled either way. Do not weaken this fixture to a unit
    /// holding wood: it would then pass for the wrong reason.
    #[test]
    fn trident_build_from_a_material_the_recipe_does_not_offer_is_uncounted() {
        let response =
            trident_preview_over(&trident_wilderness_report(), "unit 900\nBUILD Tower WOOD\n");
        let unit = only_unit(&response);
        assert!(unit.built.is_empty(), "{:?}", unit.built);
        assert_eq!(unit.uncounted, vec!["BUILD Tower WOOD".to_string()]);
    }

    /// `rules/build` (New Age: Trident): "By default the unit will use whatever is available,
    /// consuming stone before wood." New Origins' own `rules/build` states no default; the
    /// navigator chose to read it the same way rather than leave the line uncounted (`ah-9ctt`).
    #[test]
    fn trident_build_without_a_material_spends_stone_first() {
        let report = trident_farmer_report("20 stone [STON], 20 wood [WOOD]");
        for (world, response) in [
            (
                "Trident",
                trident_preview_over(&report, "unit 900\nBUILD Farm\n"),
            ),
            (
                "New Origins",
                preview_over(&report, "unit 900\nBUILD Farm\n"),
            ),
        ] {
            let unit = only_unit(&response);
            assert_eq!(unit.built.len(), 1, "{world}: {:?}", unit.built);
            assert_eq!(
                unit.built[0]
                    .materials
                    .iter()
                    .map(|share| (share.tag.as_str(), share.amount))
                    .collect::<Vec<_>>(),
                [("STON", 10)],
                "{world}"
            );
            assert_eq!(unit.built[0].amount, 10, "{world}");
            assert_eq!(build_spent(unit, "STON"), Some(-10), "{world}");
            assert_eq!(build_spent(unit, "WOOD"), None, "{world}");
            assert!(unit.uncounted.is_empty(), "{world}: {:?}", unit.uncounted);
        }
    }

    /// One build, two materials: the stone runs out and the wood finishes the month
    /// (`rules/build`, New Age: Trident).
    #[test]
    fn trident_build_falls_back_to_wood_as_one_spend() {
        let response = trident_preview_over(
            &trident_farmer_report("4 stone [STON], 20 wood [WOOD]"),
            "unit 900\nBUILD Farm\n",
        );
        let unit = only_unit(&response);
        assert_eq!(unit.built.len(), 1, "{:?}", unit.built);
        assert_eq!(
            unit.built[0]
                .materials
                .iter()
                .map(|share| (share.tag.as_str(), share.amount))
                .collect::<Vec<_>>(),
            [("STON", 4), ("WOOD", 6)]
        );
        assert_eq!(unit.built[0].amount, 10);
        assert_eq!(build_spent(unit, "STON"), Some(-4));
        assert_eq!(build_spent(unit, "WOOD"), Some(-6));
    }

    fn only_unit(response: &OrdersPreviewResponse) -> &UnitPreview {
        assert_eq!(response.regions.len(), 1, "one region changed");
        assert_eq!(response.regions[0].units.len(), 1, "one unit changed");
        &response.regions[0].units[0]
    }

    fn change<'a>(unit: &'a UnitPreview, field: &str) -> &'a FieldChange {
        unit.changes
            .iter()
            .find(|change| change.field == field)
            .unwrap_or_else(|| panic!("no change recorded for {field}: {:?}", unit.changes))
    }

    #[test]
    fn name_unit_renames_and_leaves_untouched_units_out_of_the_answer() {
        let response = preview("unit 900\nNAME UNIT \"Renamed\"\n");

        let unit = only_unit(&response);
        assert_eq!(response.regions[0].region_id, "1:1,1");
        assert_eq!(unit.unit.name, "Renamed");
        assert_eq!(unit.status, UnitPreviewStatus::Present);
        assert_eq!(change(unit, "name").original, "Walker");
        assert!(
            !response.regions[0]
                .units
                .iter()
                .any(|unit| unit.unit.unit_id == "901"),
            "the bystander got no orders and must not appear"
        );
    }

    /// `report()` with the walker described as `Old hand` - the line ends `; Old hand.`, where the
    /// engine prints a description (`unit.cpp`, `Unit::WriteReport`).
    fn described_preview(orders: &str) -> OrdersPreviewResponse {
        let report = report().replace(
            "3 swords [SWOR]. Weight: 10. Capacity: 0/0/15/0.",
            "3 swords [SWOR]. Weight: 10. Capacity: 0/0/15/0; Old hand.",
        );
        preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            orders,
        )
        .expect("the ruleset loads")
    }

    /// `parseorders.cpp` `ProcessDescribeOrder`: `DESCRIBE UNIT` hands one token to
    /// `Unit::SetDescribe`, which keeps it; the change carries the report's text (ah-q418s).
    #[test]
    fn describe_unit_changes_a_description() {
        let response = described_preview("unit 900\nDESCRIBE UNIT \"Banner bearer\"\n");
        let unit = only_unit(&response);
        assert_eq!(unit.unit.description.as_deref(), Some("Banner bearer"));
        assert_eq!(change(unit, "description").original, "Old hand");
    }

    #[test]
    fn describe_unit_gives_a_description_to_a_unit_without_one() {
        let response = preview("unit 900\nDESCRIBE UNIT \"Outrider\"\n");
        let unit = only_unit(&response);
        assert_eq!(unit.unit.description.as_deref(), Some("Outrider"));
        assert_eq!(change(unit, "description").original, "");
    }

    /// rules/describe: "If no description is given, the description will be cleared out."
    #[test]
    fn describe_unit_with_no_text_clears_the_description() {
        let response = described_preview("unit 900\nDESCRIBE UNIT\n");
        let unit = only_unit(&response);
        assert_eq!(unit.unit.description, None);
        assert_eq!(change(unit, "description").original, "Old hand");
    }

    #[test]
    fn clearing_a_description_the_unit_lacks_changes_nothing() {
        let response = preview("unit 900\nDESCRIBE UNIT\n");
        assert!(
            response
                .regions
                .iter()
                .all(|region| region.units.is_empty()),
            "{response:?}"
        );
    }

    /// `astring.cpp` `AString::gettoken` reads one token - a quoted string, or text up to the next
    /// space - and `Unit::SetDescribe` keeps only its `getlegal()` characters (`islegal`): no
    /// parenthesis, no double quote; underscores stay underscores.
    #[test]
    fn describe_unit_keeps_what_the_engine_keeps() {
        for (order, kept) in [
            ("DESCRIBE UNIT Banner bearer", Some("Banner")),
            ("DESCRIBE UNIT \"Tall (and) proud\"", Some("Tall and proud")),
            ("DESCRIBE UNIT Merlin's_helper", Some("Merlin's_helper")),
            ("DESCRIBE UNIT \"()\"", None),
            // The report prints the spaces and the parser trims them, so the next report reads
            // back what the preview says only if the preview trims too.
            ("DESCRIBE UNIT \" Fresh hand \"", Some("Fresh hand")),
        ] {
            let response = described_preview(&format!("unit 900\n{order}\n"));
            let unit = only_unit(&response);
            assert_eq!(unit.unit.description.as_deref(), kept, "{order}");
        }
    }

    /// Orders are applied as they are parsed, in document order, so the last DESCRIBE wins.
    #[test]
    fn the_last_describe_unit_wins() {
        let response = described_preview("unit 900\nDESCRIBE UNIT First\nDESCRIBE UNIT Second\n");
        assert_eq!(
            only_unit(&response).unit.description.as_deref(),
            Some("Second")
        );
    }

    /// rules/describe: the other four forms describe "the object you are currently in".
    #[test]
    fn describe_object_leaves_the_units_description_alone() {
        let response = described_preview("unit 900\nDESCRIBE SHIP \"Fast\"\n");
        assert!(
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .all(|unit| unit.unit.description.as_deref() == Some("Old hand")),
            "{response:?}"
        );
    }

    /// This test previously encoded a defect: it asserted a unit could preview as guarding and
    /// avoiding at once, which "The Guard and Avoid Combat flags are mutually exclusive; setting
    /// one automatically cancels the other" says the server never produces.
    #[test]
    fn guard_and_avoid_cancel_each_other_as_the_rules_say() {
        let guarded = preview("unit 900\nAVOID 1\nGUARD 1\n");
        let unit = only_unit(&guarded);
        assert!(unit.unit.on_guard);
        assert!(unit.unit.flags.iter().any(|flag| flag == "on guard"));
        assert!(!unit.unit.flags.iter().any(|flag| flag == "avoiding"));
        assert_eq!(change(unit, "onGuard").original, "no");
        // The walker starts with only "behind", so that is the original flag list.
        assert_eq!(change(unit, "flags").original, "behind");

        let avoided = preview("unit 900\nGUARD 1\nAVOID 1\n");
        let unit = only_unit(&avoided);
        assert!(!unit.unit.on_guard, "avoiding cancels the guard");
        assert!(unit.unit.flags.iter().any(|flag| flag == "avoiding"));
        assert!(!unit.unit.flags.iter().any(|flag| flag == "on guard"));
    }

    /// `set_flag` matched the flag string exactly and the GUARD arm wrote the order's own word
    /// `guarding`, while every report prints `on guard` - so `GUARD 0` removed nothing from a unit
    /// the report showed as guarding, and the guard badge and the Flags cell contradicted each
    /// other.
    #[test]
    fn guard_zero_clears_the_flag_the_report_printed() {
        let response = preview_over(&report_with_a_flagged_former(), "unit 900\nGUARD 0\n");

        let unit = only_unit(&response);
        assert!(
            !unit
                .unit
                .flags
                .iter()
                .any(|flag| flag == "on guard" || flag == "guarding"),
            "{:?}",
            unit.unit.flags
        );
        assert!(!unit.unit.on_guard);
        assert_eq!(
            change(unit, "flags").original,
            "behind, sharing, on guard, taxing"
        );
    }

    /// `rules/guard` and `rules/avoid`: "The Guard and Avoid Combat flags are mutually exclusive;
    /// setting one automatically cancels the other" - including the guard a report printed.
    #[test]
    fn avoiding_cancels_the_guard_the_report_printed() {
        let response = preview_over(&report_with_a_flagged_former(), "unit 900\nAVOID 1\n");

        let unit = only_unit(&response);
        assert!(unit.unit.flags.iter().any(|flag| flag == "avoiding"));
        assert!(
            !unit
                .unit
                .flags
                .iter()
                .any(|flag| flag == "on guard" || flag == "guarding"),
            "{:?}",
            unit.unit.flags
        );
        assert!(!unit.unit.on_guard);
    }

    #[test]
    fn guarding_writes_the_word_a_report_prints() {
        let unit = &preview("unit 900\nGUARD 1\n").regions[0].units[0]
            .unit
            .clone();
        assert!(unit.flags.iter().any(|flag| flag == "on guard"));
        assert!(!unit.flags.iter().any(|flag| flag == "guarding"));
    }

    /// `rules/autotax`: "causes the unit to attempt to tax every turn"; the report prints `taxing`.
    #[test]
    fn autotax_sets_the_flag_the_report_prints_for_it() {
        let response = preview("unit 900\nAUTOTAX 1\n");
        assert!(only_unit(&response)
            .unit
            .flags
            .iter()
            .any(|flag| flag == "taxing"));

        let cleared = preview_over(&report_with_a_flagged_former(), "unit 900\nAUTOTAX 0\n");
        let flags = &only_unit(&cleared).unit.flags;
        assert!(
            !flags
                .iter()
                .any(|flag| flag == "taxing" || flag == "autotax"),
            "{flags:?}"
        );
    }

    /// `rules/noaid`, `rules/hold` and `rules/nocross`, each with the word its report prints.
    #[test]
    fn the_other_three_on_off_flag_orders_reach_the_preview() {
        for (order, word) in [
            ("NOAID", "receiving no aid"),
            ("HOLD", "holding"),
            ("NOCROSS", "won't cross water"),
        ] {
            let set = preview(&format!("unit 900\n{order} 1\n"));
            let flags = &only_unit(&set).unit.flags;
            assert!(flags.iter().any(|flag| flag == word), "{order}: {flags:?}");

            let report = report_with_a_flagged_former().replace(
                "behind, sharing, on guard, taxing",
                &format!("behind, {word}"),
            );
            let cleared = preview_over(&report, &format!("unit 900\n{order} 0\n"));
            let flags = &only_unit(&cleared).unit.flags;
            assert!(!flags.iter().any(|flag| flag == word), "{order}: {flags:?}");
        }
    }

    /// `rules/consume`: "CONSUME tells the unit to use silver before food items (this is the
    /// default)", so bare CONSUME leaves the unit with neither food flag.
    #[test]
    fn consume_chooses_one_state_and_bare_consume_returns_to_silver() {
        let response = preview("unit 900\nCONSUME UNIT\n");
        assert!(only_unit(&response)
            .unit
            .flags
            .iter()
            .any(|flag| flag == "consuming unit's food"));

        let response = preview("unit 900\nCONSUME UNIT\nCONSUME FACTION\n");
        let flags = &only_unit(&response).unit.flags;
        assert!(flags.iter().any(|flag| flag == "consuming faction's food"));
        assert!(!flags.iter().any(|flag| flag == "consuming unit's food"));

        // Over a report that already printed the flag, so clearing it is a visible change.
        let fed = report_with_a_flagged_former().replace(
            "behind, sharing, on guard, taxing",
            "behind, consuming faction's food",
        );
        let response = preview_over(&fed, "unit 900\nCONSUME\n");
        let flags = &only_unit(&response).unit.flags;
        assert!(!flags.iter().any(|flag| flag.contains("food")), "{flags:?}");
    }

    /// `rules/reveal`: "REVEAL is used to cancel this".
    #[test]
    fn reveal_chooses_one_state_and_bare_reveal_cancels_it() {
        let response = preview("unit 900\nREVEAL FACTION\n");
        assert!(only_unit(&response)
            .unit
            .flags
            .iter()
            .any(|flag| flag == "revealing faction"));

        let response = preview("unit 900\nREVEAL FACTION\nREVEAL UNIT\n");
        let flags = &only_unit(&response).unit.flags;
        assert!(flags.iter().any(|flag| flag == "revealing unit"));
        assert!(!flags.iter().any(|flag| flag == "revealing faction"));

        let revealed = report_with_a_flagged_former().replace(
            "behind, sharing, on guard, taxing",
            "behind, revealing faction",
        );
        let response = preview_over(&revealed, "unit 900\nREVEAL\n");
        let flags = &only_unit(&response).unit.flags;
        assert!(
            !flags.iter().any(|flag| flag.starts_with("revealing")),
            "{flags:?}"
        );
    }

    /// `rules/spoils`: "SPOILS NONE will instruct the unit to only collect weightless items", and
    /// bare SPOILS "is equivalent to 'SPOILS ALL'".
    #[test]
    fn spoils_chooses_one_kind_and_spoils_all_clears_them() {
        let response = preview("unit 900\nSPOILS WALK\n");
        assert!(only_unit(&response)
            .unit
            .flags
            .iter()
            .any(|flag| flag == "walking battle spoils"));

        let response = preview("unit 900\nSPOILS NONE\n");
        assert!(only_unit(&response)
            .unit
            .flags
            .iter()
            .any(|flag| flag == "weightless battle spoils"));

        let with_spoils = report_with_a_flagged_former().replace(
            "behind, sharing, on guard, taxing",
            "behind, riding battle spoils",
        );
        for order in ["SPOILS ALL", "SPOILS"] {
            let response = preview_over(&with_spoils, &format!("unit 900\n{order}\n"));
            let flags = &only_unit(&response).unit.flags;
            assert!(
                !flags.iter().any(|flag| flag.contains("battle spoils")),
                "{order}: {flags:?}"
            );
        }
    }

    /// `SPOILS`'s empty form matches, so a trailing token a valid order ignores is trimmed away
    /// (`consumed_arguments`) and the line reads as a bare `SPOILS` - which `rules/spoils` says is
    /// `SPOILS ALL`. That is this grammar's existing contract for every order, not a new decision.
    #[test]
    fn spoils_with_an_unknown_kind_reads_as_bare_spoils() {
        let with_spoils = report_with_a_flagged_former().replace(
            "behind, sharing, on guard, taxing",
            "behind, riding battle spoils",
        );
        let response = preview_over(&with_spoils, "unit 900\nSPOILS SPRINT\n");
        let flags = &only_unit(&response).unit.flags;
        assert!(
            !flags.iter().any(|flag| flag.contains("battle spoils")),
            "{flags:?}"
        );
    }

    /// `rules/sequenceofevents` settles SHARE in the turn's first batch, so a unit ordering it
    /// this turn previews as sharing - and the Flags cell agrees with the SILVER column.
    #[test]
    fn a_share_order_this_turn_shows_in_the_previewed_flags() {
        let response = preview("unit 900\nSHARE 1\n");

        let unit = only_unit(&response);
        assert!(unit.unit.flags.iter().any(|flag| flag == "sharing"));
        assert_eq!(change(unit, "flags").original, "behind");
    }

    #[test]
    fn a_share_0_this_turn_clears_the_previewed_sharing_flag() {
        let response = preview_over(&report_with_a_flagged_former(), "unit 900\nSHARE 0\n");

        let unit = only_unit(&response);
        assert!(
            !unit.unit.flags.iter().any(|flag| flag == "sharing"),
            "SHARE 0 takes the reported flag away: {:?}",
            unit.unit.flags
        );
    }

    #[test]
    fn a_move_with_a_trailing_comment_still_departs() {
        let response = preview("unit 900\nMOVE SE ;to the coast\n");

        let origin = response
            .regions
            .iter()
            .find(|region| region.region_id == "1:1,1")
            .expect("the origin changed");
        assert_eq!(origin.units[0].departing_to.as_deref(), Some("1:2,2"));
    }

    #[test]
    fn a_formed_unit_starts_inside_the_parents_structure() {
        // The game creates the new unit in the same object as the unit forming it.
        let response = preview("unit 900\nENTER 4\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n");

        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.formed)
            .expect("a formed unit");
        assert_eq!(formed.unit.structure_id.as_deref(), Some("4"));
    }

    #[test]
    fn giving_to_yourself_changes_nothing() {
        // The server refuses it, and even a net-zero application would reorder the item list
        // into a phantom "items changed" row: the whole leader stock removed from the front of
        // the list and re-appended at its back.
        let response = preview("unit 900\nGIVE 900 1 LEAD\n");
        assert!(response.regions.is_empty(), "{:?}", response.regions);
    }

    /// `rules/form` restricts an alias to "at least 1", so a FORM the server would refuse must
    /// form nothing here either - and the empty response is the stronger claim, because it also
    /// says the swallowed block's orders did not fall through to unit 900.
    #[test]
    fn a_zero_form_alias_forms_nothing() {
        let response = preview("unit 900\nFORM 0\nNAME UNIT \"Ghost\"\nEND\n");
        assert!(response.regions.is_empty(), "{:?}", response.regions);
    }

    #[test]
    fn a_gift_to_a_zero_alias_moves_nothing() {
        let response = preview("unit 900\nFORM 0\nEND\nGIVE NEW 0 1 LEAD\n");
        assert!(response.regions.is_empty(), "{:?}", response.regions);
    }

    #[test]
    fn give_all_moves_the_stock_and_except_keeps_some_back() {
        let all = preview("unit 900\nGIVE 901 ALL SWOR\n");
        let receiver = all.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            3
        );

        let kept = preview("unit 900\nGIVE 901 ALL SWOR EXCEPT 1\n");
        let giver = kept.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            1
        );

        // An EXCEPT that cannot be read makes the whole order unreadable, and an unreadable
        // order changes nothing - it must not fall back to giving everything away.
        let unreadable = preview("unit 900\nGIVE 901 ALL SWOR EXCEPT x\n");
        assert!(unreadable.regions.is_empty(), "{:?}", unreadable.regions);
    }

    // --- trailing text after a completed order is ignored, matching the engine (ah-86vk) ------
    //
    // The validator used to invent an "extra-arguments" error once a form's own arguments were
    // consumed, and this walker mirrored that by treating the whole order as unreadable. Neither
    // matches the engine, which simply stops reading once a form is satisfied - so both now read
    // through `grammar::consumed_arguments`, and an order the validator accepts previews the same
    // thing it did without the trailing text. The malformed-argument controls beside them are
    // unaffected: a form the grammar cannot complete at all still previews nothing.

    #[test]
    fn a_give_with_a_trailing_token_still_moves_the_stock() {
        // `[unit] [amount] [item]` is complete after three tokens; `junk` is trailing text the
        // engine never reads.
        let response = preview("unit 900\nGIVE 901 1 SWOR junk\n");
        let giver = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            2
        );
    }

    #[test]
    fn an_except_without_all_is_ignored_as_trailing_text() {
        // EXCEPT belongs to the ALL form alone, so `[unit] [amount] [item]` is still the form
        // that matches here; `EXCEPT 1` is trailing text the engine drops, not a reserve.
        let response = preview("unit 900\nGIVE 901 2 SWOR EXCEPT 1\n");
        let receiver = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            2
        );
    }

    /// The lexer calls a token a number only when it is all digits, so `-1` is a word. `ALL SWOR
    /// EXCEPT` reaches one token farther than the plain `[unit] [amount] [item]` form before
    /// finding no reserve there, so that farther failure still wins over the shorter form's
    /// trailing-text reading - the order stays unreadable rather than giving everything away.
    #[test]
    fn a_negative_reserve_is_unreadable_rather_than_giving_everything() {
        let response = preview("unit 900\nGIVE 901 ALL SWOR EXCEPT -1\n");
        assert!(response.regions.is_empty(), "{:?}", response.regions);
    }

    #[test]
    fn a_flag_order_with_a_trailing_token_still_sets_the_flag() {
        let response = preview("unit 900\nGUARD 1 junk\n");
        assert!(only_unit(&response).unit.on_guard);
    }

    /// A flag is the literal `0` or `1`. `01` parses to one but is not an order the game has, and
    /// the validator says so - so the preview must not quietly set the flag anyway.
    #[test]
    fn a_flag_written_with_a_leading_zero_is_unreadable() {
        let response = preview("unit 900\nGUARD 01\n");
        assert!(response.regions.is_empty(), "{:?}", response.regions);
    }

    /// `GIVE 0` destroys what is given, and the game writes zero however it likes. Matching the
    /// literal `"0"` sent `000` down the unit-lookup path, where it found nothing and did nothing.
    #[test]
    fn any_way_of_writing_zero_discards() {
        let response = preview("unit 900\n@give 000 1 SWOR\n");

        let giver = only_unit(&response);
        assert_eq!(giver.unit.unit_id, "900");
        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            2,
            "one of the three swords is destroyed"
        );
    }

    /// The grammar requires a numeric alias (`Arg::Unit` accepts `NEW 1`, never `NEW a`), so a
    /// FORM the server would refuse must form nothing here either.
    #[test]
    fn a_form_alias_that_is_not_a_number_forms_nothing() {
        let response = preview("unit 900\nFORM a\nNAME UNIT \"Ghost\"\nEND\n");

        // Nothing at all, which is the stronger claim: a FORM that cannot be read still has to
        // open a block, or the orders inside it fall through and rename unit 900 instead. Asking
        // only that no row is `Formed` would not notice that.
        assert!(response.regions.is_empty(), "{:?}", response.regions);
    }

    /// NewOrigins has no ENDFORM - `grammar.rs` deliberately dropped it from the vocabulary, and
    /// the validator calls it an unknown command. A block it appears to close is not closed, so
    /// the orders after it still belong to the unit being formed.
    #[test]
    fn endform_closes_nothing_because_the_rules_have_no_such_order() {
        let response = preview(
            "unit 900\nFORM 1\nENDFORM\nNAME UNIT \"Formed\"\nunit 900\nGIVE NEW 1 1 LEAD\n",
        );

        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.formed)
            .expect("a formed unit");
        assert_eq!(
            formed.unit.name, "Formed",
            "the NAME belongs to the formed unit, because ENDFORM closed nothing"
        );
    }

    /// Handing over a whole unit is ownership, not a row's contents, so it moves none of the
    /// giver's items - but `ah-agbm` still marks it uncounted, exactly as a whole class of items
    /// is below: `transfer`'s selector guard cannot tell "ownership, deliberately out of scope"
    /// from "a class this bead has not modelled" apart, and the navigator's Round 1 Q2 chose to
    /// admit the gap rather than hide it (see the design's *Where each recording goes* table).
    /// Renamed from `giving_the_unit_itself_previews_nothing`, whose old name and assertion
    /// predate that decision - recorded as a deviation from the plan's regression net in the PR.
    ///
    /// Aimed at another faction's new unit: a whole unit given to one of our own or to unit 0 is
    /// refused by the game and reads as the line deleted (`ah-miqb`, the control below).
    #[test]
    fn giving_the_unit_itself_moves_no_items_but_is_marked_uncounted() {
        let response = preview("unit 900\nGIVE FACTION 14 NEW 2 UNIT\n");
        let unit = only_unit(&response);
        assert!(
            !unit.changes.iter().any(|change| change.field == "items"),
            "handing over the unit itself must move none of its items: {:?}",
            unit.changes
        );
        assert_eq!(
            unit.uncounted,
            vec!["GIVE FACTION 14 NEW 2 UNIT".to_string()]
        );

        // `ah-miqb`: the game refuses a whole unit given to one of our own or to unit 0 before
        // anything moves ("Unit already belongs to our faction!" / "Can't discard a whole unit.",
        // `Game::DoGiveOrder`), so neither leaves anything uncounted.
        for refused in ["unit 900\nGIVE 901 UNIT\n", "unit 900\nGIVE 0 UNIT\n"] {
            let response = preview(refused);
            let giver = response
                .regions
                .iter()
                .flat_map(|region| &region.units)
                .find(|unit| unit.unit.unit_id == "900");
            // The giver's row is absent - nothing about it changed - or carries nothing uncounted.
            assert!(
                giver.is_none_or(|giver| giver.uncounted.is_empty()),
                "{refused}: {giver:?}"
            );
        }

        // The control: the same giver and receiver, with a transfer the preview does model and
        // count, so the row above is not just every GIVE reading as uncounted. Both units change
        // here (the giver loses a sword, the receiver gains one), so the giver is found by id
        // rather than assumed to be the only row.
        let moved = preview("unit 900\nGIVE 901 1 SWOR\n");
        let giver = moved.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        assert!(giver.uncounted.is_empty());
    }

    /// Likewise a whole class of items: the shared reader recognises `ALL ITEMS` where the old
    /// inline parse merely failed to find an item called "ITEMS". `ah-agbm`'s Round 1 Q2 named
    /// exactly this order as the example of one the ITEMS column cannot count, so it is now
    /// admitted rather than silently dropped. Renamed from
    /// `giving_a_class_of_items_previews_nothing`; see the sibling test above for why.
    ///
    /// `ITEM`/`ITEMS` and `MAN`/`MEN` are resolved by `ah-dxfd.1` and no longer land here - see
    /// `a_gift_of_all_men_moves_every_race` and `a_gift_of_all_items_moves_the_swords_too` below.
    /// A class the catalogue still cannot classify, `MAGIC` - the data page never states its
    /// members, and neither `ADVANCED` nor `SPECIAL` fare any better - still turns away exactly as
    /// every class once did, which is what proves the change is narrow.
    #[test]
    fn giving_a_class_this_walk_cannot_resolve_still_moves_nothing() {
        let response = preview("unit 900\nGIVE 901 ALL MAGIC\n");
        let unit = only_unit(&response);
        assert!(
            !unit.changes.iter().any(|change| change.field == "items"),
            "a class the preview cannot classify must move nothing: {:?}",
            unit.changes
        );
        assert_eq!(unit.uncounted, vec!["GIVE 901 ALL MAGIC".to_string()]);

        // The control: `ALL` of one named item is modelled and counted, so the row above is the
        // class being turned away rather than `ALL` failing to read. Both units change here, so
        // the giver is found by id rather than assumed to be the only row.
        let named = preview("unit 900\nGIVE 901 ALL SWOR\n");
        let giver = named.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        assert!(giver.uncounted.is_empty());
    }

    /// `classify_unit`'s own filter, run over a GIVE: every race the giver holds moves, and its
    /// equipment stays behind.
    #[test]
    fn a_gift_of_all_men_moves_every_race() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Mixed (900), Foo (1), 10 orcs [ORC], 1 leader [LEAD], 3 swords [SWOR]. \
             Weight: 100. Capacity: 0/0/150/0.",
            "* Empty (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nGIVE 901 ALL MEN\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");

        assert_eq!(giver.unit.men, 0, "every race it holds moved away");
        assert!(
            giver.unit.items.iter().any(|item| item.tag == "SWOR"),
            "the giver keeps its three swords: {:?}",
            giver.unit.items
        );
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "ORC")
                .map(|item| item.amount),
            Some(10)
        );
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "LEAD")
                .map(|item| item.amount),
            Some(2),
            "the receiver's own leader plus the one given"
        );
        assert!(!receiver.unit.items.iter().any(|item| item.tag == "SWOR"));
    }

    /// A mage holding one leader and one sword, with an own unit to give to.
    ///
    /// The men must be the *first* item on each own unit's line (`count_men`,
    /// `report/unit.rs:221`).
    fn report_with_a_mage_and_a_neighbour(skill: &str) -> String {
        [
            "Foo (1) Report".to_string(),
            String::new(),
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.".to_string(),
            String::new(),
            format!(
                "* Mage (900), Foo (1), leader [LEAD], sword [SWOR]. Weight: 11. \
                 Capacity: 0/0/15/0. Skills: {skill} 1 (30)."
            ),
            "* Hands (901), Foo (1), orc [ORC]. Weight: 10. Capacity: 0/0/15/0.".to_string(),
            String::new(),
        ]
        .join("\n")
    }

    /// A mage with nothing to hand over, and a neighbour holding both men and equipment, so a
    /// `GIVE 900 ALL ITEMS` still has something to move once the men are refused (`ah-ndp9`).
    ///
    /// Its own literal rather than a widening of `report_with_a_mage_and_a_neighbour`: six tests
    /// read that one and two assert exact sword counts against it.
    fn report_with_a_mage_receiving() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Mage (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: force [FORC] 1 (30).",
            "* Hands (901), Foo (1), 5 orcs [ORC], 3 swords [SWOR]. Weight: 65. \
             Capacity: 0/0/75/0.",
            "",
        ]
        .join("\n")
    }

    fn preview_for_receiving_mage(orders: &str) -> OrdersPreviewResponse {
        preview_over(&report_with_a_mage_receiving(), orders)
    }

    fn previewed<'a>(response: &'a OrdersPreviewResponse, id: &str) -> &'a UnitPreview {
        response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.unit.unit_id == id)
            .unwrap_or_else(|| panic!("unit {id} is previewed: {:?}", response.regions))
    }

    /// The question is asked of the report's skills, not of the walk's mutated ones - the one
    /// policy `orders::magic` exists to keep across surfaces (`ah-ndp9`, review finding 1).
    ///
    /// `ah-t8ei` refuses a mage's `GIVE` of men but not another unit's `TAKE` *from* a mage, so a
    /// mundane unit can be holding a magic skill by the end of the document. Asking the mutated
    /// list would refuse men into it here while `apply_transfers`, which asks the report, projects
    /// and warns about nothing - the two halves of the screen disagreeing about one unit.
    #[test]
    fn a_unit_that_becomes_a_mage_mid_document_still_receives_men() {
        let response =
            preview_for_receiving_mage("unit 901\nTAKE FROM 900 1 LEAD\nTAKE FROM 1234 2 ORC\n");
        let taker = previewed(&response, "901");
        assert_eq!(
            taker.unit.men, 8,
            "5 orcs, the mage's leader, and the 2 orcs it then took: {:?}",
            taker.unit.items
        );
    }

    /// `rules/magic` fixes a mage's unit number, and the navigator's New Origins ruling says no man
    /// may join one - so the men stay with the giver and the mage's row does not move.
    #[test]
    fn a_mage_given_men_keeps_its_people_and_its_skills() {
        let response = preview_for_receiving_mage("unit 901\nGIVE 900 2 ORC\n");
        assert!(
            response.regions.is_empty(),
            "nothing moves at all: {:?}",
            response.regions
        );

        // The control: the same gift into a mundane unit does move rows.
        let mundane = preview_over(
            &report_with_a_mage_and_a_neighbour("lumberjack [LUMB]"),
            "unit 901\nGIVE 900 1 ORC\n",
        );
        assert!(!mundane.regions.is_empty(), "the control moves the orc");
    }

    #[test]
    fn a_mage_taking_men_takes_none_of_them() {
        let response = preview_for_receiving_mage("unit 900\nTAKE FROM 901 2 ORC\n");
        assert!(
            response.regions.is_empty(),
            "a mage takes on no men either: {:?}",
            response.regions
        );
    }

    /// X2: the equipment still arrives; only the man tags are refused.
    #[test]
    fn a_mage_given_all_items_keeps_its_men_and_gains_the_equipment() {
        let response = preview_for_receiving_mage("unit 901\nGIVE 900 ALL ITEMS\n");

        let mage = previewed(&response, "900");
        assert_eq!(mage.unit.men, 1, "the mage gains nobody");
        assert!(
            !mage.unit.items.iter().any(|item| item.tag == "ORC"),
            "no orc arrives: {:?}",
            mage.unit.items
        );
        assert_eq!(
            mage.unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map(|item| item.amount),
            Some(3),
            "the swords do: {:?}",
            mage.unit.items
        );
        assert!(
            mage.unit.skills.iter().any(|skill| skill.tag == "FORC"),
            "and its skills are untouched"
        );

        let giver = previewed(&response, "901");
        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "ORC")
                .map(|item| item.amount),
            Some(5),
            "the giver keeps the men it could not hand over: {:?}",
            giver.unit.items
        );
        assert_eq!(giver.unit.men, 5);
    }

    /// `take`'s unshown-source branch bypasses `move_between` and credits the item directly, so it
    /// carries the refusal of its own.
    #[test]
    fn a_mage_taking_men_from_an_unshown_unit_takes_none_of_them() {
        let response = preview_for_receiving_mage("unit 900\nTAKE FROM 1234 2 ORC\n");
        assert!(
            response.regions.is_empty(),
            "nothing is credited from an unshown source either: {:?}",
            response.regions
        );

        // The control: a mundane taker does get the orcs from an unshown source.
        let mundane = preview_over(
            &report_with_a_mage_receiving(),
            "unit 901\nTAKE FROM 1234 2 ORC\n",
        );
        assert!(
            !mundane.regions.is_empty(),
            "the control credits the unshown take"
        );
    }

    fn preview_for_mage(skill: &str, orders: &str) -> OrdersPreviewResponse {
        preview_over(&report_with_a_mage_and_a_neighbour(skill), orders)
    }

    /// `rules/magic`: "mages may not GIVE men at all". Neither naming the race nor asking for the
    /// whole class moves a Foundation mage's leader, so no row changes at all.
    #[test]
    fn foundation_mages_keep_men_given_by_name_or_class() {
        for orders in [
            "unit 900\nGIVE 901 1 LEAD\n",
            "unit 900\nGIVE 901 ALL MEN\n",
        ] {
            for skill in ["force [FORC]", "pattern [PATT]", "spirit [SPIR]"] {
                let response = preview_for_mage(skill, orders);
                assert!(
                    response.regions.is_empty(),
                    "{skill} / {orders} must move nothing: {:?}",
                    response.regions
                );
            }
            // The control: the same order from the same helper report under a mundane skill does
            // change rows, so an empty `regions` above cannot pass for the wrong reason if the
            // fixture's skill line or the order form should ever stop parsing.
            let mundane = preview_for_mage("lumberjack [LUMB]", orders);
            assert!(
                !mundane.regions.is_empty(),
                "the control: a mundane unit's {orders} does move its leader"
            );
        }
    }

    /// The other side of `ah-t8ei`'s rule, and the position this application takes: a mage's men
    /// may be **taken** from it, even though the mage may not give them.
    ///
    /// `rules/magic` says "mages may not GIVE men at all", and `ah-t8ei` (#877) read that as
    /// binding `GIVE` alone — its own summary says "GIVE UNIT, TAKE, TRANSPORT and DISTRIBUTE are
    /// untouched" — so all three surfaces gate the refusal on the order being a GIVE. Nothing
    /// asserted it until this test: the delta round on `ah-3mwm` found that removing the `is_give`
    /// gate left the whole suite green, so the position was carried only by the code.
    ///
    /// It is worth knowing that `rules/take` says the TAKE order "works just like the GIVE order,
    /// except that the direction of transfer is reversed", which is an argument the other way.
    /// Whether that should extend the prohibition is not `ah-3mwm`'s question — this test pins
    /// what the application does today, so that changing it has to be deliberate.
    #[test]
    fn a_mages_men_may_still_be_taken_from_it() {
        let response = preview_for_mage("force [FORC]", "unit 901\nTAKE FROM 900 1 LEAD\n");

        let of = |id: &str| {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == id)
                .unwrap_or_else(|| panic!("unit {id} is previewed"))
        };

        let taker = of("901");
        assert_eq!(
            taker
                .unit
                .items
                .iter()
                .find(|item| item.tag == "LEAD")
                .map(|item| item.amount),
            Some(1),
            "the leader reaches the taker"
        );
        assert_eq!(taker.unit.men, 2, "its own orc, and the leader it took");

        let mage = of("900");
        assert!(
            !mage.unit.items.iter().any(|item| item.tag == "LEAD"),
            "and leaves the mage: {:?}",
            mage.unit.items
        );
        assert_eq!(mage.unit.men, 0);
    }

    /// `GIVE 0` bypasses the catalogue's own un-giveable restrictions, because a discard is not a
    /// transfer to another unit - but `rules/magic` refuses the mage's men whatever the target.
    #[test]
    fn a_mage_cannot_discard_men() {
        let orders = "unit 900\nGIVE 0 1 LEAD\n";
        let response = preview_for_mage("force [FORC]", orders);
        assert!(
            response.regions.is_empty(),
            "a mage may not discard its men either: {:?}",
            response.regions
        );

        // The control, for the same reason as the test above: the discard itself works.
        let mundane = preview_for_mage("lumberjack [LUMB]", orders);
        assert!(
            !mundane.regions.is_empty(),
            "a mundane unit does discard its leader"
        );
    }

    /// The refusal is per tag, not per order: `ALL ITEMS` still hands over the equipment the mage
    /// may give while its men stay behind.
    #[test]
    fn a_mage_giving_all_items_keeps_men_and_moves_equipment() {
        let response = preview_for_mage("force [FORC]", "unit 900\nGIVE 901 ALL ITEMS\n");
        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");

        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "LEAD")
                .map(|item| item.amount),
            Some(1),
            "the mage keeps its leader: {:?}",
            giver.unit.items
        );
        assert_eq!(giver.unit.men, 1, "and keeps the headcount that leader is");
        assert!(
            !giver.unit.items.iter().any(|item| item.tag == "SWOR"),
            "the sword is equipment and still moves: {:?}",
            giver.unit.items
        );
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map(|item| item.amount),
            Some(1)
        );
        assert!(
            !receiver.unit.items.iter().any(|item| item.tag == "LEAD"),
            "and no leader arrives: {:?}",
            receiver.unit.items
        );
    }

    /// `rules/magic`'s own exception: "The mage may be given to another faction using the GIVE UNIT
    /// order." That is ownership rather than item movement, and the preview leaves it unmodelled
    /// exactly as it does for any other unit (`effects.rs:1294`) - the new refusal must not turn it
    /// into a refused man-item transfer.
    #[test]
    fn give_unit_remains_a_whole_unit_order_for_a_mage() {
        let response = preview_for_mage("force [FORC]", "unit 900\nGIVE FACTION 14 NEW 2 UNIT\n");
        let region = &response.regions[0];
        assert_eq!(region.units.len(), 1, "only the giver's row is annotated");
        let unit = &region.units[0];
        assert!(
            !unit.changes.iter().any(|change| change.field == "items"),
            "handing over the unit itself moves no items: {:?}",
            unit.changes
        );
        assert_eq!(unit.unit.men, 1, "and no headcount changes");
        assert_eq!(
            unit.uncounted,
            vec!["GIVE FACTION 14 NEW 2 UNIT".to_string()]
        );
    }

    /// `ah-3sp7.1` taught the catalogue `MOUNT`'s five tags, so `tags_moved` can now resolve a
    /// class beyond `MAN`/`MEN` and `ITEM`/`ITEMS`: the horses move, the swords - not a mount -
    /// stay behind, and nothing about the gift is left unresolved.
    #[test]
    fn a_gift_of_all_mounts_moves_the_horses() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Walker (900), Foo (1), leader [LEAD], 4 horses [HORS], 3 swords [SWOR]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nGIVE 901 ALL MOUNTS\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");

        assert!(!giver.unit.items.iter().any(|item| item.tag == "HORS"));
        assert!(
            giver.unit.items.iter().any(|item| item.tag == "SWOR"),
            "the giver keeps its swords: {:?}",
            giver.unit.items
        );
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "HORS")
                .map(|item| item.amount),
            Some(4)
        );
        assert!(giver.uncounted.is_empty());
    }

    /// 51 monsters and the imprisoned entity carry `This item cannot be given to other units.`, so
    /// `ALL MONSTERS` selects sixty items and moves the one that may change hands.
    #[test]
    fn a_gift_of_all_monsters_leaves_the_lions_behind() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Walker (900), Foo (1), leader [LEAD], 20 lions [LION], 1 skeleton [SKEL]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nGIVE 901 ALL MONSTERS\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");

        assert!(
            giver.unit.items.iter().any(|item| item.tag == "LION"),
            "the lions cannot be given away and stay put: {:?}",
            giver.unit.items
        );
        assert!(!giver.unit.items.iter().any(|item| item.tag == "SKEL"));
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SKEL")
                .map(|item| item.amount),
            Some(1)
        );
        assert!(!receiver.unit.items.iter().any(|item| item.tag == "LION"));
    }

    /// The same refusal applies to a named-item gift, not only the class form: `GIVE 901 20 LION`
    /// moves nothing.
    #[test]
    fn a_named_gift_of_lions_moves_nothing() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Walker (900), Foo (1), leader [LEAD], 20 lions [LION]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nGIVE 901 20 LION\n",
        )
        .expect("the ruleset loads");

        assert!(
            response.regions.is_empty(),
            "nothing moves, so no row changes: {:?}",
            response.regions
        );
    }

    /// `GIVE 0` discards rather than gives, and unit 0 is not "another unit" - the refusal that
    /// keeps the lions with a live receiver does not apply to a discard (epic decision 9).
    #[test]
    fn a_discard_of_all_monsters_takes_the_lions_too() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Walker (900), Foo (1), leader [LEAD], 20 lions [LION], 1 skeleton [SKEL]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nGIVE 0 ALL MONSTERS\n",
        )
        .expect("the ruleset loads");

        let giver = only_unit(&response);
        assert!(
            !giver.unit.items.iter().any(|item| item.tag == "LION"),
            "a discard destroys the lions too: {:?}",
            giver.unit.items
        );
        assert!(!giver.unit.items.iter().any(|item| item.tag == "SKEL"));
    }

    /// `rules/give`: `ITEM`/`ITEMS` is "the combination of all of the previous categories" -
    /// everything the unit holds, silver included, so the giver ends up with nothing.
    #[test]
    fn a_gift_of_all_items_moves_the_swords_too() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Mixed (900), Foo (1), 10 orcs [ORC], 1 leader [LEAD], 3 swords [SWOR]. \
             Weight: 100. Capacity: 0/0/150/0.",
            "* Empty (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nGIVE 901 ALL ITEMS\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");

        assert!(
            giver.unit.items.is_empty(),
            "the giver ends up holding nothing: {:?}",
            giver.unit.items
        );
        assert_eq!(giver.unit.men, 0);
        assert!(receiver.unit.items.iter().any(|item| item.tag == "SWOR"));
        assert!(receiver.unit.items.iter().any(|item| item.tag == "ORC"));
    }

    /// A gift to another faction's new unit is decided without any closure: the game really
    /// creates that unit in this hex, so it is not "named nowhere" however little the report can
    /// say about it - and it is another faction's, so `rules/give` wants a declaration no report
    /// carries. The swords' count stands and the order is admitted (`ah-66yi`).
    #[test]
    fn giving_to_another_factions_new_unit_leaves_the_goods_uncertain() {
        let response = preview("unit 900\nGIVE FACTION 14 NEW 2 1 SWOR\n");
        let giver = only_unit(&response);
        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map(|item| item.amount),
            Some(3),
            "the report's own count stands"
        );
        assert_eq!(
            giver.uncounted,
            vec!["GIVE FACTION 14 NEW 2 1 SWOR".to_string()]
        );

        // The control: our own new unit, same order shape. Without it this test would pass just as
        // well against a reader that had stopped understanding `NEW` at all - and the arm it
        // guards is the dangerous one, since a foreign target read as a zero would destroy the
        // swords rather than merely fail to move them.
        let ours = preview("unit 900\nFORM 2\nEND\nGIVE NEW 2 1 SWOR\nGIVE NEW 2 1 LEAD\n");
        assert!(
            ours.regions[0]
                .units
                .iter()
                .any(|unit| unit.formed && unit.unit.items.iter().any(|item| item.tag == "SWOR")),
            "the control must hand the sword to our own formed unit: {:?}",
            ours.regions
        );
    }

    #[test]
    fn a_second_form_with_a_taken_alias_is_swallowed() {
        let response = preview(
            "unit 900\nFORM 1\nNAME UNIT \"First\"\nEND\nFORM 1\nNAME UNIT \"Second\"\nEND\nGIVE NEW 1 1 LEAD\n",
        );

        let formed: Vec<_> = response.regions[0]
            .units
            .iter()
            .filter(|unit| unit.formed)
            .collect();
        assert_eq!(formed.len(), 1, "one alias, one unit");
        assert_eq!(
            formed[0].unit.name, "First",
            "the block that could not form anything is swallowed, not applied to the first"
        );
    }

    /// `rules/sequenceofevents` settles FORM in the instant-order phase, several phases before the
    /// Give phase, so a gift written *above* the sibling block that forms its target still arrives:
    /// the game never reads the document top to bottom (`ah-6f48`).
    #[test]
    fn a_gift_written_above_the_sibling_block_that_forms_its_target_still_arrives() {
        let response = preview("unit 901\nGIVE NEW 1 1 LEAD\nunit 900\nFORM 1\nEND\n");

        let formed: Vec<_> = response.regions[0]
            .units
            .iter()
            .filter(|unit| unit.formed)
            .collect();
        assert_eq!(formed.len(), 1, "one alias, one formed unit: {:?}", formed);
        assert_eq!(
            formed[0]
                .unit
                .items
                .iter()
                .find(|item| item.tag == "LEAD")
                .map(|item| item.amount),
            Some(1),
            "the leader reaches new-1 although the FORM block is written below the gift: {:?}",
            formed[0].unit.items
        );
    }

    /// The control for the test above: the same orders the other way up must give the same answer,
    /// so a green result there is not a reader that has stopped resolving `NEW` at all (`ah-6f48`).
    #[test]
    fn the_same_gift_below_the_sibling_form_gives_the_same_result() {
        let response = preview("unit 900\nFORM 1\nEND\nunit 901\nGIVE NEW 1 1 LEAD\n");

        let formed: Vec<_> = response.regions[0]
            .units
            .iter()
            .filter(|unit| unit.formed)
            .collect();
        assert_eq!(formed.len(), 1, "one alias, one formed unit: {:?}", formed);
        assert_eq!(
            formed[0]
                .unit
                .items
                .iter()
                .find(|item| item.tag == "LEAD")
                .map(|item| item.amount),
            Some(1),
            "{:?}",
            formed[0].unit.items
        );
    }

    #[test]
    fn a_new_alias_belongs_to_its_own_hex() {
        // Two own units in two hexes: the alias formed in one must be invisible to the other.
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Walker (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
            "plain (3,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Trader (902), Foo (1), leader [LEAD], 3 swords [SWOR]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\nunit 902\nGIVE NEW 1 2 SWOR\n",
        )
        .expect("the ruleset loads");

        let formed = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.formed)
            .expect("the formed unit");
        assert!(
            !formed.unit.items.iter().any(|item| item.tag == "SWOR"),
            "a GIVE from another hex must not reach it: {:?}",
            formed.unit.items
        );
    }

    /// `rules/form` scopes an alias to its region, so two hexes may each write `FORM 1`. Each
    /// formed unit buys for itself: the two are different units and only share a name.
    #[test]
    fn two_hexes_forming_the_same_alias_each_buy_for_themselves() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 5 humans [HUMN] at $38.",
            "",
            "* Alpha (900), Foo (1), 10 humans [HUMN], 4000 silver [SILV]. Weight: 100. \
             Capacity: 0/0/150/0.",
            "",
            "plain (3,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 5 humans [HUMN] at $38.",
            "",
            "* Beta (902), Foo (1), 10 humans [HUMN], 4000 silver [SILV]. Weight: 100. \
             Capacity: 0/0/150/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 900\nFORM 1\nBUY 1 HUMN\nEND\nGIVE NEW 1 500 SILV\n\
             unit 902\nFORM 1\nBUY 4 HUMN\nEND\nGIVE NEW 1 500 SILV\n",
        );

        for (region_id, expected) in [("1:1,1", 1), ("1:3,1", 4)] {
            let region = response
                .regions
                .iter()
                .find(|region| region.region_id == region_id)
                .unwrap_or_else(|| panic!("no preview for {region_id}"));
            let formed: Vec<_> = region.units.iter().filter(|unit| unit.formed).collect();
            assert_eq!(formed.len(), 1, "one formed unit in {region_id}");
            let bought = formed[0]
                .unit
                .items
                .iter()
                .find(|item| item.tag == "HUMN")
                .map_or(0, |item| item.amount);
            assert_eq!(
                bought, expected,
                "the formed unit in {region_id} buys only its own hex's HUMN: {:?}",
                formed[0].unit.items
            );
        }
    }

    #[test]
    fn two_hexes_forming_the_same_alias_each_depart_by_their_own_orders() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  South : plain (1,3) in Nowhere.",
            "",
            "* North (900), Foo (1), 2 leaders [LEAD]. Weight: 20. Capacity: 0/0/30/0.",
            "",
            "plain (1,3) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  North : plain (1,1) in Nowhere.",
            "  South : plain (1,5) in Nowhere.",
            "",
            "* Middle (901), Foo (1), 2 leaders [LEAD]. Weight: 20. Capacity: 0/0/30/0.",
            "",
            "plain (1,5) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  North : plain (1,3) in Nowhere.",
            "",
            "* South (902), Foo (1), 2 leaders [LEAD]. Weight: 20. Capacity: 0/0/30/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 900\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n\
             unit 901\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n\
             unit 902\nFORM 1\nMOVE N N\nEND\nGIVE NEW 1 1 LEAD\n",
        );
        let own_formed = |region_id: &str| {
            let region = response
                .regions
                .iter()
                .find(|region| region.region_id == region_id)
                .unwrap_or_else(|| panic!("no preview for {region_id}"));
            let formed: Vec<_> = region
                .units
                .iter()
                .filter(|unit| unit.formed && unit.arriving_from.is_none())
                .cloned()
                .collect();
            assert_eq!(formed.len(), 1, "one own formed unit in {region_id}");
            formed.into_iter().next().expect("checked above")
        };
        let south = own_formed("1:1,5");
        assert_eq!(south.status, UnitPreviewStatus::Departing);
        assert_eq!(south.departing_to, Some("1:1,1".to_string()));
        for region_id in ["1:1,1", "1:1,3"] {
            let unit = own_formed(region_id);
            assert_eq!(unit.status, UnitPreviewStatus::Present, "{region_id}");
            assert_eq!(unit.departing_to, None, "{region_id}");
        }
    }

    #[test]
    fn an_underscored_name_reads_with_spaces() {
        // The server prints Nine_of_Eight as "Nine of Eight", so the preview must too.
        let response = preview("unit 900\nNAME UNIT Nine_of_Eight\n");
        assert_eq!(only_unit(&response).unit.name, "Nine of Eight");
    }

    #[test]
    fn behind_zero_removes_the_reported_flag() {
        let response = preview("unit 900\nBEHIND 0\n");

        let unit = only_unit(&response);
        assert!(
            !unit.unit.flags.iter().any(|flag| flag == "behind"),
            "flags were: {:?}",
            unit.unit.flags
        );
        assert_eq!(change(unit, "flags").original, "behind");
    }

    #[test]
    fn enter_and_leave_change_the_structure() {
        let entered = preview("unit 900\nENTER 4\n");
        assert_eq!(only_unit(&entered).unit.structure_id.as_deref(), Some("4"));

        // Every LEAVE runs before any ENTER, so a block holding both ends *inside* - the rule
        // `semantics::structure_after_orders` states, settled by the navigator on 2026-08-18
        // (ah-mjy). This assertion previously read the two in document order and so encoded the
        // defect: it expected the unit ashore and no row at all.
        let both = preview("unit 900\nENTER 4\nLEAVE\n");
        assert_eq!(only_unit(&both).unit.structure_id.as_deref(), Some("4"));

        // A LEAVE on its own does put it ashore, and the report already had it there: nothing to
        // say.
        let left = preview("unit 900\nLEAVE\n");
        assert!(left.regions.is_empty(), "{:?}", left.regions);
    }

    /// Trailing text the grammar now ignores (`ah-86vk`) still applies ENTER and LEAVE; a
    /// genuinely malformed target still moves nobody, exactly as `read_only_number` already
    /// read it for `orders::intents`.
    #[test]
    fn accepted_trailing_text_still_boards_and_leaves() {
        let entered = preview("unit 900\nENTER 4 note\n");
        assert_eq!(only_unit(&entered).unit.structure_id.as_deref(), Some("4"));

        // A unit already inside a structure, so a LEAVE has something to undo - unlike the
        // control above, where the unit starts ashore and a no-op LEAVE previews nothing.
        let boarded_report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "+ Tower [4] : Tower.",
            "  * Walker (900), Foo (1), behind, leader [LEAD], 3 swords [SWOR]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let left = preview_over(&boarded_report, "unit 900\nLEAVE note\n");
        assert_eq!(only_unit(&left).unit.structure_id, None);
    }

    #[test]
    fn a_malformed_enter_target_moves_nobody() {
        assert!(preview("unit 900\nENTER shed\n").regions.is_empty());
    }

    /// The walker abandons an unclosed TURN at the next `unit` line, as the parser and the intents
    /// reader always did - so an unclosed block no longer swallows the units written after it.
    #[test]
    fn an_unclosed_turn_block_ends_at_the_next_unit() {
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &[
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "* Walker (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                // Combat 1, so it can tax and its guard is not refused (`ah-pf4xo`).
                "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. Skills: combat [COMB] 1 (30).",
                "",
            ]
            .join("\n"),
            "[]",
            "unit 900\nTURN\nWORK\nunit 901\nGUARD 1\n",
        )
        .expect("the ruleset loads");

        let bystander = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.unit.unit_id == "901")
            .expect("unit 901's GUARD is applied even though unit 900 left a TURN block open");
        assert!(bystander.unit.on_guard);
    }

    #[test]
    fn turn_blocks_are_next_month_and_repeat_orders_are_this_month() {
        let response = preview(
            "unit 900\n@NAME UNIT \"Repeated\"\nTURN\nNAME UNIT \"Later\"\nGUARD 1\nENDTURN\n",
        );

        let unit = only_unit(&response);
        assert_eq!(unit.unit.name, "Repeated", "@ applies, TURN does not");
        assert!(!unit.unit.on_guard, "the GUARD belongs to next month");
    }

    #[test]
    fn inherited_flags_drops_guard_and_autotax_and_keeps_the_rest() {
        let parent: Vec<String> = [
            "behind",
            "avoiding",
            "revealing faction",
            "sharing",
            "on guard",
            "guarding",
            "taxing",
            "autotax",
            "under strength",
            "holding",
            "no aid",
            "consuming unit's food",
            "riding battle spoils",
        ]
        .iter()
        .map(|flag| flag.to_string())
        .collect();

        assert_eq!(
            inherited_flags(&parent),
            vec![
                "behind",
                "avoiding",
                "revealing faction",
                "sharing",
                "holding",
                "no aid",
                "consuming unit's food",
                "riding battle spoils",
            ],
            "rules/form: everything but the guard and autotax flags, in the report's order"
        );

        let shouted: Vec<String> = ["ON GUARD", "Autotax"]
            .iter()
            .map(|flag| flag.to_string())
            .collect();
        assert!(
            inherited_flags(&shouted).is_empty(),
            "the exclusion matches however the flag is cased"
        );
    }

    /// A report whose forming unit carries an inheritable flag pair and an excluded one each.
    fn report_with_a_flagged_former() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Warden (900), Foo (1), behind, sharing, on guard, taxing, 2 leaders [LEAD], 100 silver [SILV]. Weight: 20. Capacity: 0/0/30/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n")
    }

    /// `(cause, delta, borrower)` for each change of `tag` on `id`'s row, in the order recorded.
    fn tag_changes(
        response: &OrdersPreviewResponse,
        id: &str,
        tag: &str,
    ) -> Vec<(ItemChangeCause, i64, Option<String>)> {
        response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.unit.unit_id == id)
            .map_or_else(Vec::new, |unit| {
                unit.item_changes
                    .iter()
                    .filter(|change| change.tag == tag)
                    .map(|change| {
                        (
                            change.cause,
                            change.delta,
                            change.borrower.as_ref().map(|party| party.unit_id.clone()),
                        )
                    })
                    .collect()
            })
    }

    /// [`report_with_a_flagged_former`] with iron on the warden (a sharer) and the bystander, and a
    /// second sharer, the keeper, listed after them.
    fn report_with_two_iron_sharers(warden: i64, bystander: i64, keeper: i64) -> String {
        report_with_a_flagged_former()
            .replace(
                "2 leaders [LEAD], 100 silver [SILV].",
                &format!("2 leaders [LEAD], 100 silver [SILV], {warden} iron [IRON]."),
            )
            .replace(
                "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                &format!(
                    "* Bystander (901), Foo (1), leader [LEAD], {bystander} iron [IRON]. Weight: \
                     10. Capacity: 0/0/15/0.\n* Keeper (902), Foo (1), sharing, leader [LEAD], \
                     {keeper} iron [IRON], 50 silver [SILV]. Weight: 10. Capacity: 0/0/15/0."
                ),
            )
    }

    /// `ah-0mch`: an exact GIVE is clamped to what the giver has as the engine counts it -
    /// `Unit::GetSharedNum`, its own stock and every other sharer's - and spends its own first,
    /// then the sharer's (`Unit::ConsumeShared`). The bystander holds 20 iron and the warden shares
    /// 100, so a discard of 150 takes the bystander's 20 and the warden's 100. The warden's part is
    /// a loan for the bystander's discard, naming it (`ah-84b1`).
    #[test]
    fn an_exact_gift_draws_on_another_sharer_in_the_preview() {
        let report = report_with_two_iron_sharers(100, 20, 0);
        let response = preview_over(&report, "unit 901\nGIVE 0 150 IRON\n");
        assert_eq!(
            tag_changes(&response, "901", "IRON"),
            [(ItemChangeCause::Discarded, -20, None)],
            "the giver's own 20 go first, and are its own discard"
        );
        assert_eq!(
            tag_changes(&response, "900", "IRON"),
            [(
                ItemChangeCause::LentForDiscard,
                -100,
                Some("901".to_string())
            )],
            "then the sharer's 100, which is all it has, lent for the bystander's discard"
        );
    }

    /// `ah-84b1`: several sharers lend in report order, each recording its own loan.
    #[test]
    fn a_discard_draws_on_each_sharer_in_report_order_as_loans() {
        let report = report_with_two_iron_sharers(20, 0, 30);
        let response = preview_over(&report, "unit 901\nGIVE 0 30 IRON\n");
        assert_eq!(tag_changes(&response, "901", "IRON"), []);
        assert_eq!(
            tag_changes(&response, "900", "IRON"),
            [(
                ItemChangeCause::LentForDiscard,
                -20,
                Some("901".to_string())
            )]
        );
        assert_eq!(
            tag_changes(&response, "902", "IRON"),
            [(
                ItemChangeCause::LentForDiscard,
                -10,
                Some("901".to_string())
            )]
        );
    }

    /// `ah-84b1`: one sharer lending to two discarders records one loan per discard, in the
    /// order they run; its own discard stays "discarded".
    #[test]
    fn a_sharer_lends_to_each_discard_and_keeps_its_own_discard() {
        let report = report_with_two_iron_sharers(0, 0, 40);
        let response = preview_over(
            &report,
            "unit 902\nGIVE 0 5 IRON\nunit 900\nGIVE 0 20 IRON\nunit 901\nGIVE 0 10 IRON\n",
        );
        assert_eq!(
            tag_changes(&response, "902", "IRON"),
            [
                (
                    ItemChangeCause::LentForDiscard,
                    -20,
                    Some("900".to_string())
                ),
                (
                    ItemChangeCause::LentForDiscard,
                    -10,
                    Some("901".to_string())
                ),
                (ItemChangeCause::Discarded, -5, None),
            ],
            "report order: the warden and the bystander are listed before the keeper"
        );
    }

    /// `ah-84b1`: the engine releases monsters from the unit's own stock (`runorders.cpp`'s Give 0
    /// branch, `items.SetNum`), so a sharer's lions are never lent for a discard: whatever the
    /// figures do, the sharer's row does not say it lent them.
    #[test]
    fn a_monster_discard_is_never_a_loan() {
        let report = report_with_two_iron_sharers(0, 0, 0)
            .replace("0 iron [IRON], 50 silver", "5 lions [LION], 50 silver");
        let response = preview_over(&report, "unit 901\nGIVE 0 5 LION\n");
        assert!(
            tag_changes(&response, "902", "LION")
                .iter()
                .all(|(cause, _, _)| *cause != ItemChangeCause::LentForDiscard),
            "{:?}",
            tag_changes(&response, "902", "LION")
        );
    }

    /// `ah-84b1`: what the agreed experience leaves unchanged - `ALL` is only what the unit holds,
    /// and a silver discard keeps the words the SILVER column already has.
    #[test]
    fn an_all_discard_and_a_silver_discard_are_not_loans() {
        let report = report_with_two_iron_sharers(0, 5, 40);
        let response = preview_over(&report, "unit 901\nGIVE 0 ALL IRON\nGIVE 0 30 SILV\n");
        assert_eq!(
            tag_changes(&response, "901", "IRON"),
            [(ItemChangeCause::Discarded, -5, None)]
        );
        assert_eq!(tag_changes(&response, "902", "IRON"), []);
        assert!(
            tag_changes(&response, "900", "SILV")
                .iter()
                .chain(tag_changes(&response, "902", "SILV").iter())
                .all(
                    |(cause, _, borrower)| *cause != ItemChangeCause::LentForDiscard
                        && borrower.is_none()
                ),
            "silver lent for a discard keeps today's cause"
        );
    }

    #[test]
    fn a_formed_unit_inherits_its_parents_flags_but_not_guard_or_autotax() {
        // The leader is transferred so the formed unit survives dissolution (`rules/form`: a unit
        // that gains nobody is removed), which is the only reason this block has a GIVE at all.
        let response = preview_over(
            &report_with_a_flagged_former(),
            "unit 900\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n",
        );

        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.formed)
            .expect("a formed unit");
        assert_eq!(
            formed.unit.flags,
            vec!["behind", "sharing"],
            "rules/form: inherited, less the guard and autotax flags"
        );
        assert!(!formed.unit.on_guard, "guard is never inherited");
    }

    /// `ah-78rd`, the navigator's decision to follow the engine over `rules/sequenceofevents`: the
    /// engine applies BEHIND, AVOID, REVEAL and the other flag orders while it parses
    /// (`../Atlantis/parseorders.cpp` `Game::ProcessBehindOrder`, `ProcessAvoidOrder`,
    /// `ProcessRevealOrder`) and a `FORM` copies its former's flags at that line
    /// (`Game::ProcessFormOrder`, `temp->CopyFlags(former)`, which copies `reveal` too). So a formed
    /// unit inherits the flag orders written above its FORM, and none written below it.
    #[test]
    fn a_form_inherits_the_flag_orders_written_above_it_not_below() {
        let response = preview_over(
            &report_with_a_flagged_former(),
            "unit 900\nBEHIND 0\nAVOID 1\nREVEAL FACTION\nFORM 1\nEND\n\
             NOAID 1\nFORM 3\nBEHIND 1\nREVEAL\nFORM 2\nEND\nEND\n\
             HOLD 1\nGIVE NEW 1 1 LEAD\nGIVE NEW 2 1 LEAD\nGIVE NEW 3 1 LEAD\n",
        );

        let flags = |id: &str| {
            response.regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == id)
                .unwrap_or_else(|| panic!("{id} is previewed"))
                .unit
                .flags
                .clone()
        };
        assert_eq!(
            flags("new-1"),
            vec!["sharing", "avoiding", "revealing faction"],
            "the parent's BEHIND 0, AVOID 1 and REVEAL FACTION above the FORM are inherited; \
             its HOLD 1 below the block is not"
        );
        assert_eq!(
            flags("new-2"),
            vec!["sharing", "avoiding", "receiving no aid", "behind"],
            "formed unit 3's own BEHIND 1 and REVEAL above the nested FORM are inherited"
        );
        assert_eq!(
            flags("new-3"),
            vec!["sharing", "avoiding", "receiving no aid", "behind"],
            "the NOAID written between FORM 1's block and FORM 3 reaches new 3 alone, and new 3 \
             ends the month with its own BEHIND 1 and REVEAL"
        );
    }

    /// The plan's decided edges of `ah-78rd`: a GUARD 1 above the FORM cancels an AVOID before the
    /// copy (`rules/guard`: the two flags are mutually exclusive; `../Atlantis/parseorders.cpp`
    /// `Game::ProcessGuardOrder` sets `GUARD_SET`, which `Unit::CopyFlags` does not pass on), and a
    /// CONSUME above the FORM is inherited like any other flag order (`Game::ProcessConsumeOrder`
    /// sets the flag while parsing).
    #[test]
    fn a_guard_above_a_form_cancels_the_avoid_and_a_consume_is_inherited() {
        let response = preview_over(
            &report_with_a_flagged_former(),
            "unit 900\nAVOID 1\nGUARD 1\nCONSUME UNIT\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n",
        );

        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("new-1 is previewed");
        assert_eq!(
            formed.unit.flags,
            vec!["behind", "sharing", "consuming unit's food"],
            "neither avoiding nor on guard, and consuming its own food"
        );
    }

    /// `ah-e529`: SHARE, the first flag order found to follow the engine. The engine sets it while
    /// it parses the orders (`../Atlantis/parseorders.cpp` `Game::ProcessShareOrder`, "Instant
    /// order") and a `FORM` copies its former's flags at that moment (`temp->CopyFlags(former)`),
    /// so the formed unit's sharing is its former's as it stands at the `FORM` line (`rules/form`).
    #[test]
    fn a_share_written_above_a_form_is_what_the_formed_unit_inherits() {
        let formed_flags = |report: &str, orders: &str| {
            preview_over(report, orders).regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "new-1")
                .expect("new-1 is previewed")
                .unit
                .flags
                .clone()
        };
        let sharer = report_with_a_flagged_former();
        let selfish = sharer.replace("behind, sharing, on guard", "behind, on guard");

        assert_eq!(
            formed_flags(
                &sharer,
                "unit 900\nSHARE 0\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n"
            ),
            vec!["behind"],
            "a SHARE 0 above the FORM leaves the formed unit selfish"
        );
        assert_eq!(
            formed_flags(
                &selfish,
                "unit 900\nSHARE 1\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n"
            ),
            vec!["behind", "sharing"],
            "a SHARE 1 above the FORM makes the formed unit share"
        );
        assert_eq!(
            formed_flags(
                &sharer,
                "unit 900\nFORM 1\nEND\nSHARE 0\nGIVE NEW 1 1 LEAD\n"
            ),
            vec!["behind", "sharing"],
            "a SHARE 0 below the FORM does not reach it"
        );
    }

    /// Delta-review finding on `ah-e529`: the engine refuses `REVEAL FACTON` ("REVEAL: Invalid
    /// value.", `../Atlantis/parseorders.cpp` `Game::ProcessRevealOrder`) and the flag stands;
    /// only a bare `REVEAL` cancels it (`rules/reveal`).
    #[test]
    fn a_misspelt_reveal_leaves_the_previewed_flag_standing() {
        let report = report_with_a_flagged_former()
            .replace("behind, sharing", "behind, revealing faction, sharing");
        // The preview lists only what changed, so an untouched unit is absent and keeps its flag.
        let flags = |orders: &str| {
            preview_over(&report, orders)
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == "900")
                .is_none_or(|unit| {
                    unit.unit
                        .flags
                        .iter()
                        .any(|flag| flag == "revealing faction")
                })
        };

        assert!(
            flags("unit 900\nREVEAL FACTON\n"),
            "a misspelt REVEAL changes nothing"
        );
        assert!(!flags("unit 900\nREVEAL\n"), "a bare REVEAL cancels it");
    }

    /// Review finding 2 on `ah-e529`: a nested `FORM` inherits its formed parent's sharing as the
    /// walk has it at that line - the outer block's own SHARE included - mirroring
    /// `intents::a_share_written_above_a_form_is_what_its_unit_inherits`.
    #[test]
    fn a_nested_form_inherits_the_share_its_formed_parent_wrote_above_it() {
        let nested_shares = |orders: &str| {
            preview_over(&report_with_a_flagged_former(), orders).regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "new-2")
                .expect("new-2 is previewed")
                .unit
                .flags
                .iter()
                .any(|flag| flag == "sharing")
        };
        let gifts = "GIVE NEW 1 1 LEAD\nGIVE NEW 2 1 LEAD\n";

        assert!(
            !nested_shares(&format!(
                "unit 900\nSHARE 0\nFORM 1\nFORM 2\nEND\nEND\n{gifts}"
            )),
            "the outer unit inherited SHARE 0 and passed it on"
        );
        assert!(
            nested_shares(&format!(
                "unit 900\nSHARE 0\nFORM 1\nSHARE 1 note\nFORM 2\nEND\nEND\n{gifts}"
            )),
            "the outer block's SHARE 1, trailing word and all, is in force at the nested FORM"
        );
    }

    #[test]
    fn form_creates_a_provisional_unit_that_its_block_names() {
        let response =
            preview("unit 900\nFORM 1\nNAME UNIT \"Recruits\"\nBEHIND 1\nEND\nGIVE NEW 1 1 LEAD\n");

        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.formed)
            .expect("a formed unit");
        assert_eq!(formed.unit.unit_id, "new-1");
        assert_eq!(formed.unit.name, "Recruits");
        assert!(formed.unit.own);
        // Since `ah-8cjs` the parent's own `behind` is inherited too, so this no longer
        // discriminates the block's `BEHIND 1`; `a_formed_unit_inherits_its_parents_flags_but_not_
        // guard_or_autotax` is what pins the inheritance now.
        assert!(formed.unit.flags.iter().any(|flag| flag == "behind"));
        assert_eq!(
            formed.unit.men, 1,
            "the leader transferred to it, which is what keeps it from dissolving"
        );
    }

    /// A formed unit's own `BUY` has to reach the preview before dissolution can be decided, or
    /// every unit created through the documented `rules/form` recruitment idiom would be removed
    /// (`rules/form`: "If a new unit gains at least one recruit, the unit will form possessing any
    /// unused silver and all the other items it was given").
    #[test]
    fn formed_market_purchases_are_projected_before_dissolution() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nFORM 1\nBUY 1 humans\nEND\nGIVE NEW 1 100 silver\n",
        );

        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the formed unit survives its successful recruitment");
        assert!(formed.formed);
        assert_eq!(formed.status, UnitPreviewStatus::Present);
        assert_eq!(formed.unit.men, 1, "the recruit was bought");
        assert_eq!(
            formed
                .unit
                .items
                .iter()
                .find(|item| item.tag == "HUMN")
                .map_or(0, |item| item.amount),
            1
        );
        assert_eq!(
            formed
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SILV")
                .map_or(0, |item| item.amount),
            100,
            "the silver it was given stays with it, as the ITEMS column shows silver for every \
             other unit that BUYs - the spend belongs to the SILVER column"
        );
    }

    /// `rules/buy`: "you may use PEASANT or PEASANTS to recruit whichever race is present in the
    /// region. If the second form is specified, the unit will attempt to buy as many as it can
    /// afford." A formed unit that does so with humans for sale and silver in hand recruits, and
    /// `rules/form`: "If a new unit gains at least one recruit, the unit will form possessing any
    /// unused silver and all the other items it was given" - so it is not dissolved, and nothing
    /// reverts to the first unit (`ah-6sx5`).
    #[test]
    fn a_formed_unit_that_buys_peasants_is_not_dissolved() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (humans), $5.",
            "  For Sale: 5 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 1000 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 PEASANTS\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 1000 SILV\n",
        );
        let units = &response.regions[0].units;
        let formed = units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the formed unit is on the table");
        assert!(!formed.dissolving, "it recruits, so it forms: {formed:#?}");
        // `parseorders.cpp` `ProcessBuyOrder` reads PEASANTS as the region's race and keeps the
        // number as written, so `BUY 1 PEASANTS` here is `BUY 1 humans`.
        assert_eq!(
            formed.unit.men, 1,
            "it previews with the men it recruits: {formed:#?}"
        );
        assert!(formed.uncounted.is_empty(), "{:?}", formed.uncounted);
        assert_eq!(
            formed
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            3,
            "it keeps the swords it was given: {:?}",
            formed.unit.items
        );
        // A row with nothing changing is left out of the response, which is what an unreverted
        // first unit is.
        let reverted: Vec<_> = units
            .iter()
            .filter(|unit| unit.unit.unit_id == "900")
            .flat_map(|unit| unit.item_changes.iter())
            .filter(|change| change.cause == ItemChangeCause::GiftReverted)
            .collect();
        assert!(
            reverted.is_empty(),
            "nothing reverts to the first unit: {reverted:?}"
        );
    }

    /// `rules/form`: "If no recruits are gained at all, the empty unit will be dissolved". Where the
    /// region names no race, `rules/buy`'s "PEASANT or PEASANTS to recruit whichever race is
    /// present in the region" cannot be read, so the ledger leaves the `BUY` uncounted and nobody
    /// gained is not established. The SILVER column already leaves that unit unjudged
    /// (`semantics.rs` `revert_dissolved_forms`, `ah-09bu`); the ITEMS preview must agree, so the
    /// unit is not shown dissolving and nothing reverts from it (`ah-waes`).
    #[test]
    fn a_formed_unit_whose_buy_of_men_is_uncounted_is_not_dissolved() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, $5.",
            "  For Sale: 5 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 1000 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 PEASANTS\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 1000 SILV\n",
        );
        let units = &response.regions[0].units;
        let formed = units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the formed unit is on the table");
        // The precondition: the ledger could not count the recruits.
        assert_eq!(
            formed.uncounted,
            vec!["BUY 1 PEASANTS".to_string()],
            "{formed:#?}"
        );
        assert!(
            !formed.dissolving,
            "whether it recruits is not known, so it is not shown dissolving: {formed:#?}"
        );
        assert_eq!(
            formed
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            3,
            "it keeps the swords it was given: {:?}",
            formed.unit.items
        );
        let reverted: Vec<_> = units
            .iter()
            .filter(|unit| unit.unit.unit_id == "900")
            .flat_map(|unit| unit.item_changes.iter())
            .filter(|change| change.cause == ItemChangeCause::GiftReverted)
            .collect();
        assert!(
            reverted.is_empty(),
            "nothing reverts to the first unit: {reverted:?}"
        );
    }

    /// The same for a race named outright. `rules/take`: a unit "may only TAKE from another unit
    /// in the same faction", so silver taken from a unit this hex does not show cannot be priced,
    /// the ledger doubts the taker, and a `BUY ALL` of men is left uncounted (`settle_buy_all`).
    /// Whether it recruits is not known, so it is not shown dissolving (`ah-waes`).
    #[test]
    fn a_formed_unit_whose_buy_all_of_a_named_race_is_uncounted_is_not_dissolved() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (humans), $5.",
            "  For Sale: 5 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nTAKE FROM 999 ALL SILV\nBUY ALL HUMN\nEND\nGIVE NEW 1 3 SWOR\n",
        );
        let units = &response.regions[0].units;
        let formed = units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the formed unit is on the table");
        assert!(
            formed.uncounted.iter().any(|line| line == "BUY ALL HUMN"),
            "the precondition: the ledger could not count the recruits: {formed:#?}"
        );
        assert!(
            !formed.dissolving,
            "whether it recruits is not known, so it is not shown dissolving: {formed:#?}"
        );
        let reverted: Vec<_> = units
            .iter()
            .filter(|unit| unit.unit.unit_id == "900")
            .flat_map(|unit| unit.item_changes.iter())
            .filter(|change| change.cause == ItemChangeCause::GiftReverted)
            .collect();
        assert!(
            reverted.is_empty(),
            "nothing reverts to the first unit: {reverted:?}"
        );
    }

    /// The boundary of the two above. `rules/buy`: people are bought "in any region where people
    /// are available for recruiting", so a `BUY` of a race this market does not sell recruits
    /// nobody for certain - the ledger leaves the line uncounted, but nothing is unknown about it,
    /// and `rules/form`'s "no recruits are gained at all" holds: the unit dissolves (`ah-waes`).
    #[test]
    fn a_formed_unit_buying_a_race_the_market_does_not_sell_still_dissolves() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (humans), $5.",
            "  For Sale: 5 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 1000 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 5 WELF\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 500 SILV\n",
        );
        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the formed unit is on the table");
        assert!(
            formed.dissolving,
            "nobody can be recruited here, so it dissolves: {formed:#?}"
        );
    }

    /// The same boundary for `rules/buy`'s "PEASANT or PEASANTS to recruit whichever race is
    /// present in the region": where the region names its race and the market does not sell it,
    /// nobody is "available for recruiting", so nobody is recruited for certain and the unit
    /// dissolves. Only a region that names no race leaves the recruits unknown (`ah-waes`).
    #[test]
    fn a_formed_unit_buying_peasants_the_market_does_not_sell_still_dissolves() {
        let report = [
            "Foo (1) Report",
            "",
            "forest (1,1) in Nowhere, 10 peasants (wood elves), $5.",
            "  For Sale: 5 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 1000 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 5 PEASANTS\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 500 SILV\n",
        );
        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the formed unit is on the table");
        assert!(
            formed.uncounted.iter().any(|line| line == "BUY 5 PEASANTS"),
            "the precondition: the line reaches no market: {formed:#?}"
        );
        assert!(
            formed.dissolving,
            "nobody can be recruited here, so it dissolves: {formed:#?}"
        );
    }

    /// `rules/form` dissolves a formed unit that gains nobody, and since `ah-ty3s.3` the row is
    /// drawn rather than skipped (decision **K2**), so it does not vanish from under a player
    /// editing its orders. It holds nothing: the goods have already reverted.
    #[test]
    fn a_formed_unit_that_gains_nobody_is_previewed_as_dissolving() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 0 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 10 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 humans\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 10 SILV\n",
        );

        let dissolving = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the row a player is editing stays on the table");
        assert_eq!(dissolving.status, UnitPreviewStatus::Present);
        assert!(dissolving.formed);
        assert!(dissolving.dissolving);
        assert!(
            !dissolving
                .unit
                .items
                .iter()
                .any(|item| item.tag == "SWOR" && item.amount > 0),
            "the swords have reverted: {:?}",
            dissolving.unit.items
        );
        assert!(
            !dissolving
                .unit
                .items
                .iter()
                .any(|item| item.tag == "SILV" && item.amount > 0),
            "and the silver with them: {:?}",
            dissolving.unit.items
        );
    }

    /// `rules/form`: the goods a dissolving formed unit "was given" revert to the first own unit
    /// in the region - so that row gains goods, and the Items popup must be able to say why.
    #[test]
    fn a_reverted_gift_is_recorded_on_the_row_the_goods_revert_to() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 0 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 10 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 humans\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 10 SILV\n",
        );

        let receiver = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the row the goods revert to is previewed");
        assert_eq!(
            receiver
                .item_changes
                .iter()
                .map(|change| (
                    change.tag.as_str(),
                    change.delta,
                    change.cause,
                    change.line,
                    change.other.as_ref().map(|other| other.unit_id.as_str()),
                ))
                .collect::<Vec<_>>(),
            vec![
                (
                    "SWOR",
                    3,
                    ItemChangeCause::GiftReverted,
                    None,
                    Some("new-1"),
                ),
                (
                    "SILV",
                    10,
                    ItemChangeCause::GiftReverted,
                    None,
                    Some("new-1"),
                ),
            ],
            "{:?}",
            receiver.item_changes,
        );

        let dissolving = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the dissolving row is drawn");
        assert!(
            dissolving.item_changes.is_empty(),
            "the dissolving row states nothing: {:?}",
            dissolving.item_changes,
        );
    }

    /// The row names where its goods went, so the hover can say so without a second implementation
    /// of `rules/form`'s "the first unit you have in that region" in the client.
    #[test]
    fn a_dissolving_row_names_the_unit_its_goods_revert_to() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 0 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 humans\nEND\nGIVE NEW 1 3 SWOR\n",
        );

        let dissolving = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the dissolving row is drawn");
        assert_eq!(
            dissolving.dissolves_into,
            Some("Receiver (900)".to_string())
        );
    }

    /// `rules/sequenceofevents` runs the market before `PRODUCE`, `BUILD` and the month-long
    /// orders, so a unit the market dissolved makes nothing - and the row must not say it does.
    #[test]
    fn a_dissolving_row_reports_nothing_it_would_have_made() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 0 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 100 silver [SILV]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 humans\nPRODUCE WOOD\nTRANSPORT 900 1 SILV\nEND\n\
             GIVE NEW 1 100 SILV\n",
        );

        let dissolving = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the dissolving row is drawn");
        assert!(dissolving.produced.is_empty(), "{:?}", dissolving.produced);
        assert!(dissolving.built.is_empty(), "{:?}", dissolving.built);
        assert!(dissolving.created.is_empty(), "{:?}", dissolving.created);
        assert!(
            dissolving.item_changes.is_empty(),
            "{:?}",
            dissolving.item_changes
        );
        assert!(
            dissolving.transport_sent.is_empty(),
            "{:?}",
            dissolving.transport_sent
        );
    }

    /// `rules/form`: "If the demand for recruits in that region that month is much higher than
    /// the supply, ... it may not gain any recruits at all. ... If no recruits are gained at all,
    /// the empty unit will be dissolved, and the silver and any other items it was given will
    /// revert to the first unit you have in that region." The first unit is the first the *report*
    /// shows, not the one that formed it - so the market here has nobody left to sell.
    #[test]
    fn an_empty_formed_unit_returns_its_goods_to_the_first_own_unit() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 0 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 10 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 humans\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 10 SILV\n",
        );

        let units: Vec<&UnitPreview> = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .collect();
        let dissolving = units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the row is drawn rather than skipped since `ah-ty3s.3`");
        assert!(dissolving.dissolving, "and says the game will dissolve it");
        assert!(dissolving.formed);
        assert!(
            dissolving.unit.items.iter().all(|item| item.amount == 0),
            "holding nothing: the goods have reverted: {:?}",
            dissolving.unit.items
        );

        let amount = |id: &str, tag: &str| {
            units
                .iter()
                .find(|unit| unit.unit.unit_id == id)
                .and_then(|unit| unit.unit.items.iter().find(|item| item.tag == tag))
                .map_or(0, |item| item.amount)
        };
        assert_eq!(amount("900", "SWOR"), 3, "the first own unit receives them");
        assert_eq!(amount("900", "SILV"), 10);
        assert_eq!(amount("901", "SWOR"), 0, "the bystander receives nothing");
        assert_eq!(amount("901", "SILV"), 0);
        assert_eq!(amount("902", "SWOR"), 0, "the former gave them away");
        assert_eq!(amount("902", "SILV"), 0);
    }

    /// `rules/form` says only "the silver and any other items it was given will revert", but the
    /// engine runs `BUY` before it deletes empty units (`runorders.cpp` `RunOrders`:
    /// `RunBuyOrders`, then `DeleteEmptyUnits`), and `ARegion::Kill` hands everything the unit
    /// holds to the faction's first unit in the region - what its own `BUY` bought included
    /// (`ah-308c`).
    #[test]
    fn a_dissolved_units_purchases_go_to_the_first_unit() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 20 grain [GRAI] at $10.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 100 silver [SILV]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 5 grain\nEND\nGIVE NEW 1 100 SILV\n",
        );

        let receiver = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the first own unit receives what was given");
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SILV")
                .map_or(0, |item| item.amount),
            100,
            "the silver it was given reverts in full"
        );
        assert_eq!(
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "GRAI")
                .map_or(0, |item| item.amount),
            5,
            "the grain the dissolving unit bought is handed on with the rest: {:?}",
            receiver.unit.items
        );
    }

    /// `rules/claim`: "Claim an amount of the faction's unclaimed silver, and give it to the unit
    /// issuing the order. The claiming unit may then spend the silver or give it to another unit."
    /// `rules/sequenceofevents` settles CLAIM among the first instant orders, before "Give
    /// orders", so silver claimed this month is there for the month's GIVE - `rules/form`'s own
    /// example is `CLAIM 2500` then `GIVE NEW 1 1000 silver` (`ah-ixq7`).
    fn claims_report(for_sale: &str) -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            &format!("  For Sale: {for_sale} humans [HUMN] at $38."),
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n")
    }

    fn silver_changes(unit: &UnitPreview) -> Vec<(i64, ItemChangeCause, Option<&str>)> {
        unit.item_changes
            .iter()
            .filter(|change| change.tag == "SILV")
            .map(|change| {
                (
                    change.delta,
                    change.cause,
                    change.other.as_ref().map(|other| other.unit_id.as_str()),
                )
            })
            .collect()
    }

    #[test]
    fn silver_claimed_this_month_can_be_given_the_same_month() {
        let response = preview_over(
            &claims_report("5"),
            "unit 902\nFORM 1\nBUY 1 humans\nEND\nCLAIM 2500\nGIVE NEW 1 1000 silver\n",
        );

        assert_eq!(
            silver_changes(previewed(&response, "902")),
            vec![(-1000, ItemChangeCause::GivenAway, Some("new-1"))],
            "the claimed silver leaves the giver"
        );
        assert_eq!(
            silver_changes(previewed(&response, "new-1")),
            vec![(1000, ItemChangeCause::WasGiven, Some("902"))],
            "and reaches the formed unit"
        );
    }

    /// `rules/claim` claims "an amount of the faction's unclaimed silver", so a claim larger than
    /// the purse the report states earns only what is there - and the preview hands on what the
    /// SILVER column's ledger says was claimed, not what the order asked for (`ah-ixq7`).
    #[test]
    fn a_claim_beyond_the_unclaimed_silver_gives_only_what_was_there() {
        let report = claims_report("5").replacen(
            "Foo (1) Report\n\n",
            "Foo (1) Report\n\nUnclaimed silver: 300.\n\n",
            1,
        );
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 humans\nEND\nCLAIM 2500\nGIVE NEW 1 1000 silver\n",
        );

        assert_eq!(
            silver_changes(previewed(&response, "902")),
            vec![(-300, ItemChangeCause::GivenAway, Some("new-1"))],
            "only the 300 the faction had unclaimed can be given on"
        );
    }

    /// A formed unit's own `CLAIM` is credited to its `new-<alias>` row, so what it gives on in
    /// the same month moves too (`ah-ixq7`).
    #[test]
    fn a_formed_unit_can_give_what_it_claimed_itself() {
        let response = preview_over(
            &claims_report("5"),
            "unit 902\nFORM 1\nBUY 1 humans\nCLAIM 100\nGIVE 902 50 silver\nEND\n",
        );

        assert_eq!(
            silver_changes(previewed(&response, "902")),
            vec![(50, ItemChangeCause::WasGiven, Some("new-1"))],
            "the formed unit's claim is there for its own gift"
        );
    }

    /// `rules/form`: an empty formed unit's "silver and any other items it was given will revert
    /// to the first unit you have in that region" - claimed silver included.
    #[test]
    fn claimed_silver_given_to_a_dissolving_unit_reverts() {
        let response = preview_over(
            &claims_report("0"),
            "unit 902\nFORM 1\nBUY 1 humans\nEND\nCLAIM 2500\nGIVE NEW 1 1000 silver\n",
        );

        assert_eq!(
            silver_changes(previewed(&response, "902")),
            vec![(-1000, ItemChangeCause::GivenAway, Some("new-1"))],
        );
        assert_eq!(
            silver_changes(previewed(&response, "900")),
            vec![(1000, ItemChangeCause::GiftReverted, Some("new-1"))],
            "the dissolve reverts the claimed silver to the first unit"
        );
    }

    /// `rules/take` "works just like the GIVE order" in the other direction, so a sibling can
    /// collect what its source claimed this month.
    #[test]
    fn silver_claimed_this_month_can_be_taken_the_same_month() {
        let response = preview_over(
            &claims_report("0"),
            "unit 902\nCLAIM 2500\nunit 900\nTAKE FROM 902 1000 silver\n",
        );

        assert_eq!(
            silver_changes(previewed(&response, "900")),
            vec![(1000, ItemChangeCause::Took, Some("902"))],
        );
        assert_eq!(
            silver_changes(previewed(&response, "902")),
            vec![(-1000, ItemChangeCause::WasTakenFrom, Some("900"))],
        );
    }

    /// A dissolved unit's queued `TRANSPORT` is dropped: what its own month bought must not reach
    /// a recipient by the one path the revert itself does not cover.
    #[test]
    fn a_dissolved_unit_sends_no_transport() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 20 grain [GRAI] at $10.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 100 silver [SILV]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 5 grain\nTRANSPORT 900 5 GRAI\nEND\nGIVE NEW 1 100 SILV\n",
        );

        let units: Vec<&UnitPreview> = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .collect();
        let dissolving = units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the row is drawn rather than skipped since `ah-ty3s.3`");
        assert!(dissolving.dissolving);
        assert!(dissolving.formed);
        assert!(
            dissolving.transport_sent.is_empty(),
            "and sends nothing: {:?}",
            dissolving.transport_sent
        );
        let receiver = units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the first own unit is previewed, having received the silver");
        assert!(
            receiver.transport_received.is_empty(),
            "nothing arrives from a unit that never existed: {:?}",
            receiver.transport_received
        );
        // The grain still reaches it - not by the dropped TRANSPORT but by the dissolution
        // itself: `ARegion::Kill` hands the whole inventory to the faction's first unit (`ah-308c`).
        assert_eq!(
            receiver
                .item_changes
                .iter()
                .filter(|change| change.tag == "GRAI")
                .map(|change| (change.delta, change.cause))
                .collect::<Vec<_>>(),
            vec![(5, ItemChangeCause::GiftReverted)],
            "{:?}",
            receiver.item_changes
        );
    }

    /// A formed unit's `BUY` competes for the same limited stock as the report's own units
    /// (`rules/buy`), which is what wiring `formed_units` into `item_effects` puts back.
    #[test]
    fn a_formed_units_buy_competes_for_a_scarce_market() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 2 humans [HUMN] at $38.",
            "",
            "* Crew (900), Foo (1), 10 humans [HUMN], 400 silver [SILV]. Weight: 100. \
             Capacity: 0/0/150/0.",
            "",
        ]
        .join("\n");
        let alone = preview_over(&report, "unit 900\nBUY 2 HUMN\n");
        let bought_alone = alone.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .and_then(|unit| unit.unit.items.iter().find(|item| item.tag == "HUMN"))
            .map_or(0, |item| item.amount);
        assert_eq!(bought_alone, 12, "the whole offer, with nobody to share it");

        let shared = preview_over(
            &report,
            "unit 900\nBUY 2 HUMN\nFORM 1\nBUY 2 HUMN\nEND\nGIVE NEW 1 100 SILV\n",
        );
        let bought_shared = shared.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .and_then(|unit| unit.unit.items.iter().find(|item| item.tag == "HUMN"))
            .map_or(0, |item| item.amount);
        assert_eq!(
            bought_shared, 11,
            "one of the two on offer goes to the formed unit"
        );
    }

    /// What a dissolving unit `TAKE`s goes to the faction's first unit in the hex, exactly like
    /// what it was given: `ARegion::Kill` hands over the unit's whole inventory, however it came
    /// by it, and the recipient is the first unit in region order - not the unit it was taken
    /// from (`ah-308c`). The source keeps the shortfall its `TAKE` left it.
    #[test]
    fn a_dissolved_units_take_goes_to_the_first_unit() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 5 stone [STON], 2 swords [SWOR]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nTAKE FROM 902 4 STON\nEND\nGIVE NEW 1 2 SWOR\n",
        );

        let units: Vec<&UnitPreview> = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .collect();
        let dissolving = units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the row is drawn rather than skipped since `ah-ty3s.3`");
        assert!(dissolving.dissolving);
        assert!(dissolving.formed);
        let held = |id: &str, tag: &str| {
            units
                .iter()
                .find(|unit| unit.unit.unit_id == id)
                .and_then(|unit| unit.unit.items.iter().find(|item| item.tag == tag))
                .map_or(0, |item| item.amount)
        };
        assert_eq!(held("900", "SWOR"), 2, "the gift reverts");
        assert_eq!(
            held("900", "STON"),
            4,
            "what the dissolving unit took goes to the first unit too"
        );
        assert_eq!(
            held("902", "STON"),
            1,
            "and not back to the unit it came from"
        );
        let receiver = units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the first own unit is previewed");
        assert!(
            receiver
                .item_changes
                .iter()
                .any(|change| change.tag == "STON"
                    && change.delta == 4
                    && change.cause == ItemChangeCause::GiftReverted
                    && change.other.as_ref().map(|other| other.unit_id.as_str()) == Some("new-1")),
            "and its ledger says where the stone came from: {:?}",
            receiver.item_changes
        );
    }

    /// `runorders.cpp` `RunOrders` deletes empty units before `DoWithdrawOrders`, so a dissolving
    /// unit's `WITHDRAW` never runs and nothing it would have withdrawn reaches the first unit
    /// (`ah-308c`). Only what it held at the point it was deleted is handed on.
    #[test]
    fn a_dissolved_units_withdrawal_is_not_handed_on() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 2 swords [SWOR]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nWITHDRAW 5 FUR\nEND\nGIVE NEW 1 2 SWOR\n",
        );

        let receiver = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the first own unit is previewed");
        assert!(
            receiver
                .unit
                .items
                .iter()
                .any(|item| item.tag == "SWOR" && item.amount == 2),
            "what it held reverts: {:?}",
            receiver.unit.items
        );
        assert!(
            !receiver.unit.items.iter().any(|item| item.tag == "FUR"),
            "what it would have withdrawn after it was deleted does not: {:?}",
            receiver.unit.items
        );
    }

    /// Two empty formed units in one region: both dissolve, and both revert to the same first own
    /// unit - a dissolving row can never be another's recipient, because a recipient is always a
    /// unit the report shows.
    #[test]
    fn two_empty_forms_in_one_region_both_revert_to_the_first_unit() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 3 swords [SWOR], 4 stone [STON]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nEND\nFORM 2\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 2 4 STON\n",
        );

        let units: Vec<&UnitPreview> = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .collect();
        assert!(
            units
                .iter()
                .filter(|unit| unit.unit.unit_id.starts_with("new-"))
                .all(|unit| unit.dissolving),
            "both rows are drawn, both dissolving: {:?}",
            units
                .iter()
                .map(|unit| (&unit.unit.unit_id, unit.status))
                .collect::<Vec<_>>()
        );
        let receiver = units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the first own unit receives both lots");
        let held = |tag: &str| {
            receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == tag)
                .map_or(0, |item| item.amount)
        };
        assert_eq!(held("SWOR"), 3);
        assert_eq!(held("STON"), 4);
    }

    /// The recipient search is region-scoped: two regions, each forming an empty unit, must revert
    /// to their own first unit and not to the other region's.
    #[test]
    fn each_region_reverts_to_its_own_first_unit() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* North (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* NorthFormer (901), Foo (1), leader [LEAD], 3 swords [SWOR]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
            "plain (3,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* South (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* SouthFormer (903), Foo (1), leader [LEAD], 4 stone [STON]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 901\nFORM 1\nEND\nGIVE NEW 1 3 SWOR\nunit 903\nFORM 1\nEND\nGIVE NEW 1 4 STON\n",
        );

        let units: Vec<&UnitPreview> = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .collect();
        assert!(
            units
                .iter()
                .filter(|unit| unit.unit.unit_id.starts_with("new-"))
                .all(|unit| unit.dissolving),
            "both rows are drawn, both dissolving: {:?}",
            units
                .iter()
                .map(|unit| (&unit.unit.unit_id, unit.status))
                .collect::<Vec<_>>()
        );
        let held = |id: &str, tag: &str| {
            units
                .iter()
                .find(|unit| unit.unit.unit_id == id)
                .and_then(|unit| unit.unit.items.iter().find(|item| item.tag == tag))
                .map_or(0, |item| item.amount)
        };
        assert_eq!(held("900", "SWOR"), 3, "its own region's goods come back");
        assert_eq!(held("900", "STON"), 0, "and the other region's do not");
        assert_eq!(held("902", "STON"), 4);
        assert_eq!(held("902", "SWOR"), 0);
    }

    /// The rule's condition is the resulting headcount, not whether a `BUY` was written: people
    /// handed over by `GIVE` keep the provisional unit alive.
    #[test]
    fn people_given_to_a_formed_unit_keep_it_alive() {
        let response = preview("unit 900\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n");

        let formed = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("a formed unit holding people survives");
        assert!(formed.formed);
        assert_eq!(formed.status, UnitPreviewStatus::Present);
        assert_eq!(formed.unit.men, 1);
    }

    #[test]
    fn give_moves_items_between_both_units() {
        let response = preview("unit 900\nGIVE 901 2 SWOR\n");

        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");

        let swords = |unit: &UnitPreview| {
            unit.unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount)
        };
        assert_eq!(swords(giver), 1);
        assert_eq!(swords(receiver), 2);
        assert_eq!(change(giver, "items").original, "1 LEAD, 3 SWOR");
    }

    #[test]
    fn give_of_a_race_moves_men_too() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Crowd (900), Foo (1), 10 orcs [ORC]. Weight: 100. Capacity: 0/0/150/0.",
            "* Empty (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nGIVE 901 4 ORC\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "901")
            .expect("the receiver changed");

        assert_eq!(giver.unit.men, 6);
        assert_eq!(receiver.unit.men, 5, "the leader plus four orcs");
        assert_eq!(change(giver, "men").original, "10");
    }

    #[test]
    fn given_men_bring_their_skills_and_the_giver_is_untouched() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Teachers (1234), Foo (1), 10 humans [HUMN]. Weight: 100. Capacity: 0/0/150/0. Skills: lumberjack [LUMB] 3 (180).",
            "* Students (2200), Foo (1), 10 humans [HUMN]. Weight: 100. Capacity: 0/0/150/0. Skills: lumberjack [LUMB] 1 (30).",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 1234\nGIVE 2200 5 HUMN\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let giver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "1234")
            .expect("the giver changed (men and items moved)");
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "2200")
            .expect("the receiver changed");

        // Receiver: 10 men at (30) merge with 5 arriving at (180) -> (80), level 2.
        assert_eq!(
            receiver.unit.skills,
            vec![lumberjack(80)],
            "{:?}",
            receiver.unit.skills
        );
        assert_eq!(change(receiver, "skills").original, "LUMB 1 (30)");

        // The giver's own skills are untouched by giving men away.
        assert_eq!(giver.unit.skills, vec![lumberjack(180)]);
        assert!(
            giver.changes.iter().all(|change| change.field != "skills"),
            "the giver's skills must not be marked changed: {:?}",
            giver.changes
        );
    }

    /// `rules/take`: "works just like the GIVE order, except that the direction of transfer is
    /// reversed" - so a TAKE has to move the headcount and merge skills exactly as a GIVE does,
    /// even though the item movement itself belongs to the ledger (`ah-agbm`) rather than here.
    #[test]
    fn a_take_of_men_moves_the_headcount_and_merges_their_skills() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Teachers (1234), Foo (1), 10 orcs [ORC]. Weight: 100. Capacity: 0/0/150/0. \
             Skills: lumberjack [LUMB] 3 (180).",
            "* Students (2200), Foo (1), 10 orcs [ORC]. Weight: 100. Capacity: 0/0/150/0. \
             Skills: lumberjack [LUMB] 1 (30).",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 2200\nTAKE FROM 1234 5 ORC\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let source = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "1234")
            .expect("the source changed");
        let taker = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "2200")
            .expect("the taker changed");

        assert_eq!(taker.unit.men, 15, "10 already there plus 5 taken");
        assert_eq!(source.unit.men, 5, "10 less the 5 taken");
        // Taker: 10 men at (30) merge with 5 arriving at (180) -> (80), level 1.
        assert_eq!(
            taker.unit.skills,
            vec![lumberjack(80)],
            "{:?}",
            taker.unit.skills
        );
        // The source's own skills are untouched by losing men.
        assert_eq!(source.unit.skills, vec![lumberjack(180)]);
    }

    /// A `TAKE FROM` a unit this hex does not show still credits the item optimistically
    /// (`ah-agbm`'s `taken_unshown` path), but the arriving men's true skills are unknown, not
    /// zero - the checks side (`apply_gifts_of_men`) already marks a unit taking from an unshown
    /// source `Unknowable` rather than guessing, and `settle_headcounts` must not quietly guess
    /// zero either by treating the arrival as a bought recruit.
    #[test]
    fn men_taken_from_an_unshown_source_do_not_dilute_the_takers_skills() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Teachers (1234), Foo (1), 10 humans [HUMN]. Weight: 100. Capacity: 0/0/150/0. \
             Skills: lumberjack [LUMB] 3 (180).",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 1234\nTAKE FROM 999 5 HUMN\n",
        )
        .expect("the ruleset loads");

        let unit = only_unit(&response);
        assert_eq!(
            unit.unit.men, 15,
            "the item still arrives optimistically, per `ah-agbm`"
        );
        assert_eq!(
            unit.unit.skills,
            vec![lumberjack(180)],
            "arriving from an unshown source must not be assumed skill-less: {:?}",
            unit.unit.skills
        );
    }

    /// `rules/economy_recruiting`: "New recruits will not have any skills or items" - so a `BUY`
    /// of people has to reach the headcount and dilute the unit's skills exactly as a gift of men
    /// does, even though `BUY` never touches `Working::give` at all.
    #[test]
    fn bought_men_join_the_unit_and_bring_no_skills() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nBUY 5 HUMN\n",
        );
        let unit = only_unit(&response);

        assert_eq!(unit.unit.men, 15, "10 already there plus 5 bought");
        // (10 * 180 + 5 * 0) / 15 = 120, level 2.
        assert_eq!(
            unit.unit.skills,
            vec![lumberjack(120)],
            "{:?}",
            unit.unit.skills
        );
        assert_eq!(change(unit, "men").original, "10");
    }

    #[test]
    fn the_skills_merge_weighs_by_the_receivers_headcount_before_the_men_arrive() {
        // Giver: 3 men at (30). Receiver: 7 men with no skill at all.
        // Correct: (7 * 0 + 3 * 30) / (7 + 3) = 9. Weighing by the receiver's headcount AFTER the
        // 3 men already arrived - the bug this test guards against - gives
        // (10 * 0 + 3 * 30) / (10 + 3) = 6 instead: a different, wrong, number.
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Teachers (1234), Foo (1), 3 humans [HUMN]. Weight: 30. Capacity: 0/0/45/0. Skills: lumberjack [LUMB] 1 (30).",
            "* Students (2200), Foo (1), 7 humans [HUMN]. Weight: 70. Capacity: 0/0/105/0.",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 1234\nGIVE 2200 3 HUMN\n",
        )
        .expect("the ruleset loads");

        let region = &response.regions[0];
        let receiver = region
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "2200")
            .expect("the receiver changed");

        assert_eq!(receiver.unit.skills, vec![lumberjack(9)]);
    }

    /// `ah-isae`: a GIVE of men must not reshuffle the receiver's skills alphabetically. The
    /// receiver keeps its own report order and the skills only the men bring follow it, so the
    /// units table's SKILLS cell reads as the Skills popup does (`ah-uxlh` N1).
    #[test]
    fn a_gift_of_men_keeps_the_receivers_skills_in_report_order() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Giver (1234), Foo (1), 1 humans [HUMN]. Weight: 10. Capacity: 0/0/15/0. Skills: quarrying [QUAR] 1 (30).",
            "* Receiver (2200), Foo (1), 1 humans [HUMN]. Weight: 10. Capacity: 0/0/15/0. Skills: observation [OBSE] 2 (90), riding [RIDI] 2 (90), entertainment [ENTE] 1 (85).",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 1234\nGIVE 2200 1 HUMN\n",
        )
        .expect("the ruleset loads");

        let receiver = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "2200")
            .expect("the receiver changed");

        assert_eq!(
            receiver
                .unit
                .skills
                .iter()
                .map(|skill| skill.tag.as_str())
                .collect::<Vec<_>>(),
            vec!["OBSE", "RIDI", "ENTE", "QUAR"]
        );
    }

    fn skill(tag: &str, points: u32) -> Skill {
        Skill {
            name: tag.to_lowercase(),
            tag: tag.to_string(),
            level: level_for_points(points),
            points,
        }
    }

    /// `lumberjack [LUMB] n (points)`, as a real report line parses it - `name` is the spelled-out
    /// word, not the tag lower-cased, which matters when a test's expected `Skill` is compared
    /// against one actually read from report text.
    fn lumberjack(points: u32) -> Skill {
        Skill {
            name: "lumberjack".to_string(),
            tag: "LUMB".to_string(),
            level: level_for_points(points),
            points,
        }
    }

    #[test]
    fn men_arriving_at_an_empty_unit_keep_their_level() {
        let merged = merge_skills(&[], 0, &[skill("LUMB", 30)], 5);

        assert_eq!(merged, vec![skill("LUMB", 30)]);
    }

    /// `semantics.rs`'s checks read this through its full crate path, so it must be `pub(crate)`
    /// rather than private to this module — ah-z73s.2.
    #[test]
    fn merge_skills_is_reachable_from_the_checks() {
        let merged = crate::orders::effects::merge_skills(&[], 0, &[skill("LUMB", 30)], 5);

        assert_eq!(merged, vec![skill("LUMB", 30)]);
        assert_eq!(merged[0].level, 1);
    }

    #[test]
    fn arriving_men_who_know_less_lower_the_level() {
        let merged = merge_skills(&[skill("LUMB", 180)], 5, &[skill("LUMB", 30)], 5);

        assert_eq!(merged, vec![skill("LUMB", 105)]);
        assert_eq!(merged[0].level, 2);
    }

    #[test]
    fn a_skill_only_the_arrivals_have_is_diluted_across_everyone() {
        let merged = merge_skills(&[], 25, &[skill("LUMB", 30)], 5);

        assert_eq!(merged, vec![skill("LUMB", 5)]);
        assert_eq!(merged[0].level, 0);
    }

    #[test]
    fn a_skill_worth_no_points_after_the_merge_is_dropped() {
        let merged = merge_skills(&[], 999, &[skill("LUMB", 30)], 1);

        assert!(merged.is_empty(), "{:?}", merged);
    }

    #[test]
    fn the_receivers_skills_keep_their_order_and_new_ones_follow_in_arrival_order() {
        // LUMB is held by both sides: it keeps the receiver's place and takes no newcomer's slot.
        // FORC and ARMO arrive out of alphabetical order and must stay that way.
        let merged = merge_skills(
            &[skill("STEA", 30), skill("LUMB", 30)],
            5,
            &[skill("FORC", 30), skill("LUMB", 30), skill("ARMO", 30)],
            5,
        );

        assert_eq!(
            merged
                .iter()
                .map(|skill| skill.tag.clone())
                .collect::<Vec<_>>(),
            vec!["STEA", "LUMB", "FORC", "ARMO"]
        );
    }

    /// The old tag sort made a merge that moved no figure still read as a change whenever the
    /// receiver's report order was not alphabetical (`ah-isae`). Men arriving at the receiver's own
    /// points leave its skills exactly as they were, order included.
    #[test]
    fn men_arriving_at_the_receivers_own_points_change_nothing() {
        let held = [skill("STEA", 90), skill("LUMB", 30)];

        let merged = merge_skills(&held, 5, &held, 3);

        assert_eq!(merged, held.to_vec());
    }

    #[test]
    fn give_to_nobody_discards_and_give_new_reaches_the_formed_unit() {
        let discarded = preview("unit 900\nGIVE 0 1 SWOR\n");
        let giver = only_unit(&discarded);
        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            2
        );

        let formed = preview("unit 900\nFORM 1\nEND\nGIVE NEW 1 3 SWOR\nGIVE NEW 1 1 LEAD\n");
        let recruit = formed.regions[0]
            .units
            .iter()
            .find(|unit| unit.formed)
            .expect("a formed unit");
        assert_eq!(
            recruit
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount),
            3
        );
    }

    /// `7001` is another faction's unit standing in `6857`'s own hex. `rules/give` allows the gift
    /// once *their* faction has declared us Friendly, and the report carries only our declarations
    /// toward them - so the stone neither definitely leaves nor definitely stays, and the column
    /// keeps the report's count and admits the order instead (`ah-66yi`, which reversed
    /// `ah-vcp8.2`'s answer here).
    #[test]
    fn a_gift_to_a_visible_foreign_unit_leaves_the_goods_uncertain() {
        let response = two_hex_preview("unit 6857\nGIVE 7001 10 STON\n");
        let giver = row(&response, "1:2,2", "6857").expect("the giver's row is previewed");

        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map(|item| item.amount),
            Some(15),
            "the report's own count stands: nothing is known to have left"
        );
        assert_eq!(giver.uncounted, vec!["GIVE 7001 10 STON".to_string()]);
        assert!(
            row(&response, "1:2,2", "7001").is_none(),
            "no row of ours gains them either"
        );
    }

    /// The same target, and silver: `rules/give` exempts silver from the factional rule outright
    /// ("silver may be given to any unit, regardless of factional affiliation"), so a target we can
    /// see takes it definitely and nothing is admitted (`ah-66yi`).
    #[test]
    fn visible_foreign_silver_still_leaves_definitely() {
        let report = [
            "Foo (1) Report",
            "",
            "mountain (2,2) in Nowhere, 5 dwarves (dwarves), $3.",
            "",
            "* Quartermaster (6857), Foo (1), leader [LEAD], 15 stone [STON], 20 silver [SILV], \
             unfinished Cog [COG] (needs 15), \
             Weight: 10. Capacity: 0/0/15/0.",
            "- Stranger (7001), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(&report, "unit 6857\nGIVE 7001 20 SILV\n");
        let giver = only_unit(&response);

        assert!(
            !giver
                .unit
                .items
                .iter()
                .any(|item| item.tag == "SILV" && item.amount > 0),
            "the five silver left: {:?}",
            giver.unit.items
        );
        assert!(giver.uncounted.is_empty(), "{:?}", giver.uncounted);
    }

    /// A unit number the *whole report* never prints. The engine finds no such unit in the
    /// region and errors "Nonexistant target" before anything moves (`Game::DoGiveOrder`,
    /// ../Atlantis `runorders.cpp`), so the stone stays and the unchanged row is dropped from the
    /// response, exactly as for a unit shown elsewhere (`ah-xaem`). `give-target-not-here` still
    /// names the number.
    #[test]
    fn a_gift_to_an_unshown_number_moves_nothing() {
        let response = two_hex_preview("unit 6857\nGIVE 9999 10 STON\n");

        assert!(row(&response, "1:2,2", "6857").is_none());
    }

    /// The control that keeps the case above narrow: `5530` is a unit our own report shows, in the
    /// *other* hex. Gifts settle in phase 4 and nothing moves until phase 9
    /// (`rules/sequenceofevents`), so that target really is not here - today's definite no-op, and
    /// an unchanged row is dropped from the response entirely.
    #[test]
    fn a_gift_to_a_unit_the_report_shows_elsewhere_moves_nothing() {
        let response = two_hex_preview("unit 6857\nGIVE 5530 10 STON\n");

        assert!(row(&response, "1:2,2", "6857").is_none());
    }

    /// `ALL ITEMS` across the same visible foreign target: `rules/give` settles the silver and
    /// cannot settle the stone, so the known half moves and the rest keeps its count with the
    /// order admitted once (`ah-66yi`).
    #[test]
    fn a_mixed_gift_moves_the_silver_and_leaves_the_rest_uncertain() {
        let report = [
            "Foo (1) Report",
            "",
            "mountain (2,2) in Nowhere, 5 dwarves (dwarves), $3.",
            "",
            "* Quartermaster (6857), Foo (1), leader [LEAD], 15 stone [STON], 20 silver [SILV]. \
             Weight: 10. Capacity: 0/0/15/0.",
            "- Stranger (7001), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(&report, "unit 6857\nGIVE 7001 ALL ITEMS\n");
        let giver = only_unit(&response);

        assert!(
            !giver
                .unit
                .items
                .iter()
                .any(|item| item.tag == "SILV" && item.amount > 0),
            "the silver is definite and goes: {:?}",
            giver.unit.items
        );
        assert_eq!(
            giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map(|item| item.amount),
            Some(15),
            "the stone's permission is unresolved, so its count stands"
        );
        assert_eq!(
            giver.uncounted,
            vec!["GIVE 7001 ALL ITEMS".to_string()],
            "one order, one line in the hover, however many tags it named"
        );
    }

    #[test]
    fn give_beyond_the_hex_or_the_stock_changes_nothing_wrong() {
        // Unit 555 is nowhere in the report at all, so the engine finds no target and the sword
        // stays (`ah-xaem`): nothing changes, and no row is answered at all.
        let missing = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report(),
            "[]",
            "unit 900\nGIVE 555 1 SWOR\n",
        )
        .expect("the ruleset loads");
        assert!(
            missing
                .regions
                .iter()
                .flat_map(|region| &region.units)
                .all(|unit| unit.unit.unit_id != "900"),
            "{missing:?}"
        );

        // Giving more than the unit holds empties the stock rather than going negative.
        let drained = preview("unit 900\nGIVE 901 99 SWOR\n");
        let giver = drained.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "900")
            .expect("the giver changed");
        assert!(
            !giver.unit.items.iter().any(|item| item.tag == "SWOR"),
            "an emptied stock disappears from the list"
        );
    }

    #[test]
    fn a_move_order_departs_here_and_arrives_there() {
        let response = preview("unit 900\nMOVE SE\n");

        let origin = response
            .regions
            .iter()
            .find(|region| region.region_id == "1:1,1")
            .expect("the origin changed");
        let destination = response
            .regions
            .iter()
            .find(|region| region.region_id == "1:2,2")
            .expect("the destination changed");

        let departing = &origin.units[0];
        assert_eq!(departing.status, UnitPreviewStatus::Departing);
        assert_eq!(departing.departing_to.as_deref(), Some("1:2,2"));

        let arriving = &destination.units[0];
        assert_eq!(arriving.status, UnitPreviewStatus::Arriving);
        assert_eq!(arriving.arriving_from.as_deref(), Some("1:1,1"));
        assert_eq!(arriving.unit.unit_id, "900");
        assert_eq!(arriving.unit.region_id, "1:2,2");
    }

    #[test]
    fn a_sail_order_departs_here_and_arrives_there() {
        // SAIL is a movement word like MOVE and ADVANCE; the preview reads it from the one list
        // rather than spelling the words itself, so it cannot fall out of step with the trace
        // again (ah-p1p).
        let response = preview("unit 900\nSAIL SE\n");

        let origin = response
            .regions
            .iter()
            .find(|region| region.region_id == "1:1,1")
            .expect("the origin changed");
        let destination = response
            .regions
            .iter()
            .find(|region| region.region_id == "1:2,2")
            .expect("the destination changed");

        let departing = &origin.units[0];
        assert_eq!(departing.status, UnitPreviewStatus::Departing);
        assert_eq!(departing.departing_to.as_deref(), Some("1:2,2"));

        let arriving = &destination.units[0];
        assert_eq!(arriving.status, UnitPreviewStatus::Arriving);
        assert_eq!(arriving.arriving_from.as_deref(), Some("1:1,1"));
        assert_eq!(arriving.unit.unit_id, "900");
        assert_eq!(arriving.unit.region_id, "1:2,2");
    }

    #[test]
    fn an_advance_order_still_departs() {
        // The word that already worked, kept working: the list replaced two hand-spelt words,
        // not one.
        let response = preview("unit 900\nADVANCE SE\n");
        let origin = response
            .regions
            .iter()
            .find(|region| region.region_id == "1:1,1")
            .expect("the origin changed");
        assert_eq!(origin.units[0].status, UnitPreviewStatus::Departing);
    }

    #[test]
    fn a_sail_order_with_no_direction_changes_nothing() {
        // "SAIL" alone is a form of its own and parse_move refuses it - "an order that goes
        // nowhere is not one". So move_steps stays unset, the unit is Present with no changes,
        // and no region is entered into the response at all.
        let response = preview("unit 900\nSAIL\n");
        assert!(
            response.regions.is_empty(),
            "regions were: {:?}",
            response.regions
        );
    }

    #[test]
    fn the_arriving_row_carries_the_other_changes_but_not_the_structure() {
        let response = preview("unit 900\nNAME UNIT \"Wanderer\"\nENTER 4\nMOVE SE\n");

        let arriving = response
            .regions
            .iter()
            .find(|region| region.region_id == "1:2,2")
            .expect("the destination changed")
            .units
            .first()
            .expect("an arriving unit");
        assert_eq!(arriving.unit.name, "Wanderer");
        assert_eq!(
            arriving.unit.structure_id, None,
            "structures do not travel with a walker"
        );
    }

    #[test]
    fn a_unit_whose_speed_is_unknown_departs_to_nowhere_nameable() {
        // No Capacity section, so the report never said how it travels: the trace cannot split
        // months and the destination cannot be named.
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Mystery (900), Foo (1), leader [LEAD].",
            "",
        ]
        .join("\n");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nMOVE SE\n",
        )
        .expect("the ruleset loads");

        let unit = only_unit(&response);
        assert_eq!(unit.status, UnitPreviewStatus::Departing);
        assert_eq!(unit.departing_to, None);
        assert!(
            !response
                .regions
                .iter()
                .any(|region| region.region_id == "1:2,2"),
            "an unknowable arrival is not drawn"
        );
    }

    #[test]
    fn a_round_trip_is_not_a_departure() {
        let response = preview("unit 900\nMOVE SE NW\n");
        assert!(
            response.regions.is_empty(),
            "back where it started, nothing to say: {:?}",
            response.regions
        );
    }

    /// `rules/move`: "Multiple MOVE orders given by one unit will chain together."
    #[test]
    fn movement_lines_chain_into_one_route_in_the_preview() {
        let chained = preview("unit 900\nMOVE NW\nMOVE SE\n");
        assert_eq!(
            chained,
            preview("unit 900\nMOVE NW SE\n"),
            "two lines preview exactly as the one line they chain into"
        );
        let southeast = preview("unit 900\nMOVE SE\n");
        let origin = southeast
            .regions
            .iter()
            .find(|region| region.region_id == "1:1,1")
            .expect("the origin changed");
        assert_eq!(origin.units[0].departing_to.as_deref(), Some("1:2,2"));
        assert_ne!(chained, southeast, "the earlier line is not thrown away");
    }

    /// Two sea hexes, and in the first a named, priceable hull with two own units aboard, a
    /// second hull with a third, and a fourth unit standing outside any structure. Everything a
    /// sail trace needs is stated - `Load`, `Sailors` and `MaxSpeed` - because an unpriceable
    /// fleet is traced as a walker instead, which is a different test.
    fn fleet_report(first_hull: &str) -> String {
        let mut text = String::from("Foo (1) Report\n\n");
        text.push_str("ocean (1,1) in Sea.\n\n");
        text.push_str("Exits:\n  Southeast : ocean (2,2) in Sea.\n\n");
        text.push_str("* Ashore (903), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n");
        text.push_str(&format!("+ {first_hull}\n"));
        text.push_str(
            "  * Sailors (900), Foo (1), leader [LEAD], sharing, centaur [CTAU]. Weight: 50. \
             Capacity: 0/70/70/0. Skills: sailing [SAIL] 2 (90).\n",
        );
        text.push_str(
            "  * Passengers (901), Foo (1), sharing, centaur [CTAU]. Weight: 50. \
             Capacity: 0/70/70/0.\n",
        );
        text.push_str("+ Seagull [330] : Longship; Load: 0/150; Sailors: 4/4; MaxSpeed: 4.\n");
        text.push_str(
            "  * Idlers (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n",
        );
        text.push_str("\nocean (2,2) in Sea.\n\n");
        text.push_str("Exits:\n  Northwest : ocean (1,1) in Sea.\n");
        text
    }

    /// The hull the passengers ride in: named, so the marker can name it, and priceable, so the
    /// trace calls the mode Sail.
    const WAVECREST: &str = "Wavecrest [329] : Longship; Load: 110/150; Sailors: 4/4; MaxSpeed: 4.";

    fn fleet_preview(hull: &str, orders: &str) -> OrdersPreviewResponse {
        preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &fleet_report(hull),
            "[]",
            orders,
        )
        .expect("the ruleset loads")
    }

    fn region_of<'a>(
        response: &'a OrdersPreviewResponse,
        region_id: &str,
    ) -> Option<&'a RegionPreview> {
        response
            .regions
            .iter()
            .find(|region| region.region_id == region_id)
    }

    fn row<'a>(
        response: &'a OrdersPreviewResponse,
        region_id: &str,
        unit_id: &str,
    ) -> Option<&'a UnitPreview> {
        region_of(response, region_id).and_then(|region| {
            region
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == unit_id)
        })
    }

    /// [`fleet_report`] with a third unit aboard the first hull. A new builder rather than an
    /// edit to that one, whose two-unit shape several tests above assert positionally.
    fn fleet_report_with_a_passenger(first_hull: &str) -> String {
        let mut text = String::from("Foo (1) Report\n\n");
        text.push_str("ocean (1,1) in Sea.\n\n");
        text.push_str("Exits:\n  Southeast : ocean (2,2) in Sea.\n\n");
        text.push_str("* Ashore (903), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n");
        text.push_str(&format!("+ {first_hull}\n"));
        text.push_str(
            "  * Sailors (900), Foo (1), leader [LEAD], sharing, centaur [CTAU]. Weight: 50. \
             Capacity: 0/70/70/0. Skills: sailing [SAIL] 2 (90).\n",
        );
        text.push_str(
            "  * Deckhands (901), Foo (1), sharing, centaur [CTAU]. Weight: 50. \
             Capacity: 0/70/70/0. Skills: sailing [SAIL] 2 (90).\n",
        );
        text.push_str(
            "  * Marines (902), Foo (1), sharing, centaur [CTAU]. Weight: 50. \
             Capacity: 0/70/70/0.\n",
        );
        text.push_str("\nocean (2,2) in Sea.\n\n");
        text.push_str("Exits:\n  Northwest : ocean (1,1) in Sea.\n");
        text
    }

    fn passenger_preview(orders: &str) -> OrdersPreviewResponse {
        preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &fleet_report_with_a_passenger(WAVECREST),
            "[]",
            orders,
        )
        .expect("the ruleset loads")
    }

    /// A fleet takes its course from its owner alone, and the preview must say what the map says
    /// (`ah-ofra`). `Deckhands (901)` is the second unit listed under Wavecrest [329], so its
    /// `SAIL` lends a pair of hands and never a direction.
    #[test]
    fn a_course_from_a_unit_that_does_not_own_the_fleet_moves_nobody() {
        let response = passenger_preview("unit 901\nSAIL SE\n");

        for region in &response.regions {
            for unit in &region.units {
                assert_eq!(
                    unit.status,
                    UnitPreviewStatus::Present,
                    "{} stays put",
                    unit.unit.unit_id
                );
            }
        }
        assert!(
            region_of(&response, "1:2,2").is_none(),
            "nobody arrives, so the destination hex is not in the preview"
        );
    }

    /// `ah-877p` (gh-1491): every unit listed under Wavecrest [329] LEAVEs on the coast, and a
    /// unit formed ashore this month ENTERs it and sails. LEAVE and ENTER run before movement
    /// (`rules/sequenceofevents`) and the engine's owner is the first unit aboard when the fleet
    /// moves (`Object::GetOwner`), so the new unit owns the hull and departs on its own course -
    /// while the units that stepped ashore stay behind.
    #[test]
    fn a_formed_unit_that_boards_a_hull_its_crew_left_sails_it() {
        // Ashore's leader is a level-4 sailor, so the new unit alone is the four sailing levels a
        // Longship needs: short of them the fleet "will not go anywhere" (`rules/movement_sailing`,
        // `ah-zbtx`), which is not what this test is about.
        let report = fleet_report_with_a_passenger(WAVECREST)
            .replace("ocean (1,1) in Sea", "plain (1,1) in Shire")
            .replace(
                "leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. Skills: sailing [SAIL] 4 (300).",
            );
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nLEAVE\nunit 901\nLEAVE\nunit 902\nLEAVE\n\
             unit 903\nFORM 1\nENTER 329\nSAIL SE\nEND\nGIVE NEW 1 1 LEAD\n",
        )
        .expect("the ruleset loads");

        let sailor = row(&response, "1:1,1", "new-1").expect("the formed unit has a row");
        assert_eq!(sailor.status, UnitPreviewStatus::Departing, "{sailor:?}");
        assert_eq!(sailor.departing_to.as_deref(), Some("1:2,2"));
        for unit_id in ["900", "901", "902"] {
            assert_eq!(
                row(&response, "1:1,1", unit_id).map(|unit| unit.status),
                Some(UnitPreviewStatus::Present),
                "{unit_id} stepped ashore and stays"
            );
        }
    }

    /// `ah-877p`: new 1 is given nobody, so `rules/form` dissolves it and the engine deletes it
    /// before anything moves (`Game::DeleteEmptyUnits`). New 2, given a leader, owns the hull and
    /// writes a bare SAIL, which sets no course - so nobody sails, new 1's SE included.
    #[test]
    fn a_formed_unit_given_nobody_does_not_sail_the_hull() {
        let report = fleet_report_with_a_passenger(WAVECREST)
            .replace("ocean (1,1) in Sea", "plain (1,1) in Shire");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nLEAVE\nunit 901\nLEAVE\nunit 902\nLEAVE\n\
             unit 903\nFORM 1\nENTER 329\nSAIL SE\nEND\nFORM 2\nENTER 329\nSAIL\nEND\n\
             GIVE NEW 2 1 LEAD\n",
        )
        .expect("the ruleset loads");

        let owner = row(&response, "1:1,1", "new-2").expect("new 2 has a row");
        assert_eq!(owner.status, UnitPreviewStatus::Present, "{owner:?}");
        assert!(
            region_of(&response, "1:2,2").is_none(),
            "nobody arrives, so the destination hex is not in the preview"
        );
    }

    /// `ah-g0fk`: a SAIL the checks refuse moves nothing. Both hexes here are land, and
    /// `rules/movement_sailing` gives a fleet only steps with water at one end ("A fleet can move
    /// from an ocean region to another ocean region, or from a coastal region to an ocean region,
    /// or from an ocean region to a coastal region") - the game stops the fleet at that step, so
    /// neither the owner nor anybody aboard departs, and nobody arrives in the forest.
    #[test]
    fn a_fleet_whose_sail_is_refused_land_to_land_departs_nobody() {
        let report = fleet_report_with_a_passenger(WAVECREST)
            .replace("ocean (1,1) in Sea", "plain (1,1) in Shire")
            .replace("ocean (2,2) in Sea", "forest (2,2) in Shire");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nSAIL SE\n",
        )
        .expect("the ruleset loads");

        for region in &response.regions {
            for unit in &region.units {
                assert_eq!(
                    unit.status,
                    UnitPreviewStatus::Present,
                    "{} stays put",
                    unit.unit.unit_id
                );
            }
        }
        assert!(
            region_of(&response, "1:2,2").is_none(),
            "nobody arrives, so the forest is not in the preview"
        );
    }

    /// `ah-g0fk`, a step further on: the game takes every step up to the refused one, so a fleet
    /// that sails from the sea onto the plain (2,2) and then on to the forest (3,3) stops on the
    /// plain - the second step is land to land (`rules/movement_sailing`).
    #[test]
    fn a_fleet_refused_part_way_stops_before_the_refused_step() {
        let report = fleet_report_with_a_passenger(WAVECREST)
            .replace(
                "\nocean (2,2) in Sea.\n\nExits:\n  Northwest : ocean (1,1) in Sea.\n",
                "\nplain (2,2) in Shire.\n\nExits:\n  Northwest : ocean (1,1) in Sea.\n  \
                 Southeast : forest (3,3) in Shire.\n\nforest (3,3) in Shire.\n\nExits:\n  \
                 Northwest : plain (2,2) in Shire.\n",
            )
            .replace(
                "Southeast : ocean (2,2) in Sea.",
                "Southeast : plain (2,2) in Shire.",
            );
        assert!(report.contains("forest (3,3)"), "the fixture was rewritten");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nSAIL SE SE\n",
        )
        .expect("the ruleset loads");

        for unit_id in ["900", "901", "902"] {
            let departing =
                row(&response, "1:1,1", unit_id).unwrap_or_else(|| panic!("{unit_id} departs"));
            assert_eq!(
                departing.departing_to.as_deref(),
                Some("1:2,2"),
                "{unit_id}"
            );
        }
        assert!(
            region_of(&response, "1:3,3").is_none(),
            "nobody reaches the forest"
        );
    }

    /// `ah-g0fk`'s other half: a step only the trace's guess calls land to land is no refusal.
    /// The plain at (2,2) is known only by name, so the trace guesses the unnamed hex beyond it is
    /// plain too; the Problems panel judges no step it cannot see and warns of nothing, so the
    /// preview does not stop the fleet there either.
    #[test]
    fn a_step_into_country_nobody_has_described_does_not_stop_the_fleet() {
        let report = fleet_report_with_a_passenger(WAVECREST)
            .replace(
                "\nocean (2,2) in Sea.\n\nExits:\n  Northwest : ocean (1,1) in Sea.\n",
                "",
            )
            .replace(
                "Southeast : ocean (2,2) in Sea.",
                "Southeast : plain (2,2) in Shire.",
            );
        assert!(
            !report.contains("ocean (2,2)"),
            "the fixture was rewritten: {report}"
        );
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nSAIL SE SE\n",
        )
        .expect("the ruleset loads");

        let departing = row(&response, "1:1,1", "900").expect("900 departs");
        assert_eq!(departing.departing_to.as_deref(), Some("1:3,3"));
    }

    /// `ah-g0fk`: the preview stops a fleet on the map the Problems panel judges, the report's
    /// own. This report names the plain (2,2) only as an exit, so Problems can judge no step out of
    /// it and warns of nothing; a remembered turn that describes (2,2), with its exit to the
    /// forest (3,3), must not make the preview stop the fleet where no warning says it will.
    #[test]
    fn a_step_only_memory_describes_does_not_stop_the_fleet() {
        let report = fleet_report_with_a_passenger(WAVECREST)
            .replace(
                "\nocean (2,2) in Sea.\n\nExits:\n  Northwest : ocean (1,1) in Sea.\n",
                "",
            )
            .replace(
                "Southeast : ocean (2,2) in Sea.",
                "Southeast : plain (2,2) in Shire.",
            );
        let earlier = crate::report::parse_report_full(
            "Foo (1) Report\n\nplain (2,2) in Shire, 10 peasants (orcs), $5.\n\nExits:\n  \
             Northwest : ocean (1,1) in Sea.\n  Southeast : forest (3,3) in Shire.\n\n",
        );
        let remembered = serde_json::to_string(&[crate::movement::graph::RememberedRegion {
            region: earlier.regions[0].clone(),
            last_seen_turn: 1,
        }])
        .expect("memory serialises");
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &report,
            &remembered,
            "unit 900\nSAIL SE SE\n",
        )
        .expect("the ruleset loads");

        let departing = row(&response, "1:1,1", "900").expect("900 departs");
        assert_eq!(departing.departing_to.as_deref(), Some("1:3,3"));
    }

    /// The owner's own course still departs everyone aboard, unchanged.
    #[test]
    fn the_owners_course_departs_everyone_aboard() {
        let response = passenger_preview("unit 900\nSAIL SE\n");

        for unit_id in ["900", "901", "902"] {
            let departing =
                row(&response, "1:1,1", unit_id).unwrap_or_else(|| panic!("{unit_id} departs"));
            assert_eq!(departing.status, UnitPreviewStatus::Departing);
            assert_eq!(departing.departing_to.as_deref(), Some("1:2,2"));
        }
    }

    #[test]
    fn units_aboard_a_sailing_fleet_depart_with_it() {
        // The passenger wrote no order of its own; it goes where the ship goes, so the origin hex
        // must not keep men the fleet is taking away.
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        for unit_id in ["900", "901"] {
            let departing =
                row(&response, "1:1,1", unit_id).unwrap_or_else(|| panic!("{unit_id} departs"));
            assert_eq!(departing.status, UnitPreviewStatus::Departing);
            assert_eq!(departing.departing_to.as_deref(), Some("1:2,2"));

            let arriving =
                row(&response, "1:2,2", unit_id).unwrap_or_else(|| panic!("{unit_id} arrives"));
            assert_eq!(arriving.status, UnitPreviewStatus::Arriving);
            assert_eq!(arriving.arriving_from.as_deref(), Some("1:1,1"));
        }
    }

    #[test]
    fn a_carried_unit_names_the_fleet_that_takes_it() {
        // Name plus id, from the report's own structure: two hulls of one kind read alike, so the
        // name the player gave is the half worth showing.
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        let carried = row(&response, "1:1,1", "901").expect("the passenger departs");
        assert_eq!(carried.aboard.as_deref(), Some("Wavecrest [329]"));
    }

    #[test]
    fn the_unit_that_wrote_the_order_carries_no_aboard_marker() {
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        let sailor = row(&response, "1:1,1", "900").expect("the sailing unit departs");
        assert_eq!(sailor.aboard, None, "it wrote the order; it is not cargo");
    }

    #[test]
    fn an_arriving_row_carries_no_aboard_marker() {
        // An arrival says only where the unit came from.
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        let arrived = row(&response, "1:2,2", "901").expect("the passenger arrives");
        assert_eq!(arrived.aboard, None);
    }

    #[test]
    fn a_passengers_own_move_order_wins() {
        // Overwriting what the player deliberately typed was the rejected alternative.
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\nunit 901\nMOVE NW\n");

        let passenger = row(&response, "1:1,1", "901").expect("the passenger departs");
        assert_eq!(passenger.status, UnitPreviewStatus::Departing);
        assert_eq!(passenger.aboard, None, "it goes under its own order");
        assert_ne!(
            passenger.departing_to.as_deref(),
            Some("1:2,2"),
            "its own destination, not the ship's"
        );
    }

    #[test]
    fn passengers_follow_an_untraceable_ship() {
        // `SAIL OUT` names no hex to enter, so the trace can price the fleet but cannot say where
        // the month ends: the passengers depart to nowhere nameable, and appear in no destination.
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL OUT\n");

        let carried = row(&response, "1:1,1", "901").expect("the passenger departs");
        assert_eq!(carried.status, UnitPreviewStatus::Departing);
        assert_eq!(carried.departing_to, None);
        assert_eq!(carried.aboard.as_deref(), Some("Wavecrest [329]"));
        assert!(
            region_of(&response, "1:2,2").is_none(),
            "an unknowable arrival is not drawn"
        );
    }

    #[test]
    fn a_unit_ashore_is_not_carried() {
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        assert!(
            row(&response, "1:1,1", "903").is_none() && row(&response, "1:2,2", "903").is_none(),
            "a unit outside the hull is untouched, so it is not in the answer at all"
        );
    }

    #[test]
    fn a_unit_in_a_different_structure_is_not_carried() {
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        assert!(
            row(&response, "1:1,1", "902").is_none() && row(&response, "1:2,2", "902").is_none(),
            "the other hull is not sailing"
        );
    }

    #[test]
    fn a_unit_aboard_a_fleet_that_walks_is_not_carried() {
        // An unknown hull cannot be priced, so the trace falls back to the ordering unit's own
        // land mobility: no Sail, nobody carried.
        let response = fleet_preview("Dinghy [329] : Skiff.", "unit 900\nSAIL SE\n");

        let passenger = row(&response, "1:1,1", "901");
        assert!(
            passenger.is_none(),
            "the passenger is untouched: {passenger:?}"
        );
    }

    #[test]
    fn a_sailing_fleet_arrives_with_its_hull() {
        // The hull is what is moving, so the unit that wrote the order is still standing in it
        // when it gets there: the destination's `in` column reads the ship, not a dash.
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        let arrived = row(&response, "1:2,2", "900").expect("the sailing unit arrives");
        assert_eq!(arrived.unit.structure_id.as_deref(), Some("329"));
    }

    #[test]
    fn everyone_aboard_arrives_still_aboard() {
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        let arrived = row(&response, "1:2,2", "901").expect("the passenger arrives");
        assert_eq!(arrived.unit.structure_id.as_deref(), Some("329"));
    }

    #[test]
    fn a_walker_leaving_a_fort_arrives_outside_it() {
        // A building never travels, so a unit standing in one arrives ashore.
        let response = preview("unit 901\nENTER 5\nMOVE SE\n");

        let arrived = row(&response, "1:2,2", "901").expect("the walker arrives");
        assert_eq!(arrived.unit.structure_id, None);
    }

    #[test]
    fn a_unit_that_left_the_ship_before_moving_arrives_outside() {
        // `LEAVE` runs before movement is resolved, so there is no hull to carry. On a coast: at
        // sea a centaur's LEAVE is refused and it stays aboard (`rules/leave`, `ah-djst`).
        let response = preview_orders_for_remembered_report(
            &mut ReportCache::new(),
            RULESET,
            &fleet_report(WAVECREST).replace("ocean (1,1) in Sea", "plain (1,1) in Sea"),
            "[]",
            "unit 900\nLEAVE\nSAIL SE\n",
        )
        .expect("the ruleset loads");
        assert!(
            row(&response, "1:1,1", "900").is_some() || row(&response, "1:2,2", "900").is_some(),
            "900 has a row"
        );

        for region_id in ["1:1,1", "1:2,2"] {
            if let Some(unit) = row(&response, region_id, "900") {
                assert_eq!(
                    unit.unit.structure_id, None,
                    "it left the hull before moving ({region_id})"
                );
            }
        }
    }

    /// Like `report()`, but with a fort in the hex and the walker standing inside it - the case
    /// every structure change needs, and one neither `report()` nor `fleet_report` can serve.
    fn report_with_a_fort() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "+ Odds and Ends [12] : Fort.",
            "  * Walker (900), Foo (1), behind, leader [LEAD], 3 swords [SWOR]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n")
    }

    #[test]
    fn a_move_out_takes_the_unit_out_of_its_structure() {
        let response = preview_over(&report_with_a_fort(), "unit 900\nMOVE OUT\n");

        let unit = row(&response, "1:1,1", "900").expect("the unit that moved out");
        assert_eq!(unit.unit.structure_id, None);
        let change = change(unit, "structureId");
        assert_eq!(change.original, "12");
        assert_eq!(change.cause.as_deref(), Some("MOVE OUT"));
    }

    #[test]
    fn a_move_to_a_structure_number_boards_it() {
        let response = preview_over(&report_with_a_fort(), "unit 901\nMOVE 12\n");

        let unit = row(&response, "1:1,1", "901").expect("the unit that moved in");
        assert_eq!(unit.unit.structure_id.as_deref(), Some("12"));
        let change = change(unit, "structureId");
        assert_eq!(change.original, "");
        assert_eq!(change.cause.as_deref(), Some("MOVE 12"));
    }

    #[test]
    fn an_enter_names_itself_as_the_cause() {
        let response = preview_over(&report_with_a_fort(), "unit 901\nENTER 12\n");

        let unit = row(&response, "1:1,1", "901").expect("the unit that entered");
        assert_eq!(
            change(unit, "structureId").cause.as_deref(),
            Some("ENTER 12")
        );
    }

    #[test]
    fn a_leave_names_itself_as_the_cause() {
        let response = preview_over(&report_with_a_fort(), "unit 900\nLEAVE\n");

        let unit = row(&response, "1:1,1", "900").expect("the unit that left");
        assert_eq!(change(unit, "structureId").cause.as_deref(), Some("LEAVE"));
    }

    #[test]
    fn a_walker_arriving_says_which_structure_it_left() {
        let response = preview_over(&report_with_a_fort(), "unit 900\nMOVE SE\n");

        let arrived = row(&response, "1:2,2", "900").expect("the walker arrives");
        assert_eq!(arrived.unit.structure_id, None);
        let change = change(arrived, "structureId");
        assert_eq!(change.original, "12");
        assert_eq!(change.cause.as_deref(), Some("MOVE SE"));

        let departing = row(&response, "1:1,1", "900").expect("the walker departs");
        assert!(
            departing
                .changes
                .iter()
                .all(|change| change.field != "structureId"),
            "it is still in the fort until it goes: {:?}",
            departing.changes
        );
    }

    #[test]
    fn a_sailing_passenger_arrives_with_no_structure_change() {
        let response = fleet_preview(WAVECREST, "unit 900\nSAIL SE\n");

        for unit_id in ["900", "901"] {
            let arrived =
                row(&response, "1:2,2", unit_id).unwrap_or_else(|| panic!("{unit_id} arrives"));
            assert!(
                arrived
                    .changes
                    .iter()
                    .all(|change| change.field != "structureId"),
                "a hull carries its passengers and their structure: {:?}",
                arrived.changes
            );
        }
    }

    #[test]
    fn a_move_that_ends_in_a_structure_arrives_inside_it() {
        let response = preview("unit 901\nMOVE SE 5\n");

        let arrived = row(&response, "1:2,2", "901").expect("the walker arrives");
        assert_eq!(arrived.unit.structure_id.as_deref(), Some("5"));
        assert_eq!(
            change(arrived, "structureId").cause.as_deref(),
            Some("MOVE 5")
        );

        let departing = row(&response, "1:1,1", "901").expect("the walker departs");
        assert!(
            departing
                .changes
                .iter()
                .all(|change| change.field != "structureId"),
            "it was outdoors where it started: {:?}",
            departing.changes
        );
    }

    /// Every order this module applies must be one the grammar recognises, so the two cannot
    /// drift apart: an order the validator rejects must never silently change the preview.
    #[test]
    fn every_effect_order_is_in_the_grammar() {
        // The movement words are derived from the one list, so a fourth one can never be
        // forgotten here.
        for keyword in [
            "name",
            "guard",
            "avoid",
            "behind",
            "enter",
            "leave",
            "form",
            "give",
            "turn",
            "endturn",
            "transport",
            "distribute",
        ]
        .iter()
        .copied()
        .chain(
            crate::movement::orders::MOVEMENT_ORDER_COMMANDS
                .iter()
                .copied(),
        ) {
            assert!(
                crate::orders::grammar::find_order(keyword, None).is_some(),
                "{keyword} is not in the grammar"
            );
        }
    }

    /// `ah-agbm`. The seam onto `semantics::item_effects`, and what the preview does with it:
    /// `BUY`, `SELL`, `WITHDRAW` and `TAKE` reach `unit.items` exactly as `GIVE` already does, and
    /// the two new fields cross the boundary.
    mod item_effects {
        use super::*;

        #[test]
        fn a_bought_item_reaches_the_previewed_unit() {
            let response = preview_over(&report_with_market(), "unit 900\nBUY 5 horse\n");
            let unit = only_unit(&response);

            let bought = unit
                .unit
                .items
                .iter()
                .find(|item| item.tag == "HORS")
                .expect("the bought horses are in the previewed list");
            assert_eq!(bought.amount, 5);
            change(unit, "items");
        }

        /// `ah-rgkk.3.1`, increment 4. The preview says *why* each item moved, not merely what the
        /// unit ends up holding.
        #[test]
        fn a_bought_item_reaches_the_preview_with_its_cause() {
            let response = preview_over(&report_with_market(), "unit 900\nBUY 5 horse\n");
            let unit = only_unit(&response);

            assert_eq!(
                unit.item_changes,
                vec![ItemChange {
                    tag: "HORS".to_string(),
                    name: "horse".to_string(),
                    delta: 5,
                    cause: ItemChangeCause::Bought,
                    line: Some(2),
                    unit_price: Some(10),
                    other: None,
                    borrower: None,
                    is_man: false,
                    plural: Some("horses".to_string()),
                }]
            );
        }

        /// `ah-yvgi`: the silver popup counted `114 livestocks`, adding an `s` to the catalogue's
        /// singular. The report prints the game's own plural (`114 livestock [LIVE]`), so each
        /// change carries it for whoever has to count the goods.
        #[test]
        fn an_item_change_carries_the_plural_the_report_prints() {
            let report = [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "  For Sale: 12 horses [HORS] at $10.",
                "  Wanted: 200 livestock [LIVE] at $21.",
                "",
                "* Farmers (900), Foo (1), behind, leader [LEAD], 114 livestock [LIVE], 100 \
                 silver [SILV]. Weight: 20. Capacity: 0/0/15/0.",
                "",
            ]
            .join("\n");
            let response = preview_over(&report, "unit 900\nSELL 114 LIVE\nBUY 2 HORS\n");
            let unit = only_unit(&response);
            let plural_of = |tag: &str| {
                unit.item_changes
                    .iter()
                    .find(|change| change.tag == tag)
                    .unwrap_or_else(|| panic!("no {tag} change: {:?}", unit.item_changes))
                    .plural
                    .clone()
            };

            assert_eq!(plural_of("LIVE"), Some("livestock".to_string()));
            assert_eq!(plural_of("HORS"), Some("horses".to_string()));
        }

        /// `ah-rgkk.4.1`, increment 1. A race is people, and the ledger site must ask the ruleset
        /// rather than guess: `rules/give` lists `MAN or MEN` among the item classes a GIVE
        /// accepts, and `data/HUMN` is an item entry like any other.
        #[test]
        fn a_bought_race_reaches_the_preview_marked_as_people() {
            let response = preview_over(
                &report_with_market_selling_people(),
                "unit 900\nBUY 5 HUMN\n",
            );
            let unit = only_unit(&response);

            let change = unit
                .item_changes
                .iter()
                .find(|change| change.tag == "HUMN")
                .expect("the bought race reaches the preview");
            assert!(change.is_man, "{change:?}");
        }

        /// `ah-rgkk.4.1`, increment 1. The pair is the discriminator: a mount is not people, so an
        /// implementation that hardcodes the field fails one of the two. `data/horse` is a mount.
        #[test]
        fn a_bought_mount_is_not_marked_as_people() {
            let response = preview_over(&report_with_market(), "unit 900\nBUY 5 horse\n");
            let unit = only_unit(&response);

            let change = unit
                .item_changes
                .iter()
                .find(|change| change.tag == "HORS")
                .expect("the bought mount reaches the preview");
            assert!(!change.is_man, "{change:?}");
        }

        /// `ah-rgkk.4.1`, increment 2. `Working::apply_transfers` is a different method from the
        /// ledger's, so men *leaving* a unit need their own test. `GIVE 0` discards, which needs
        /// no second unit and no visibility rule (`rules/give`: "If 0 is specified as the unit
        /// number, then the items are discarded").
        #[test]
        fn a_race_given_away_is_marked_as_people() {
            let response = preview_over(
                &report_with_market_selling_people(),
                "unit 900\nGIVE 0 5 HUMN\n",
            );
            let unit = only_unit(&response);

            let change = unit
                .item_changes
                .iter()
                .find(|change| change.tag == "HUMN")
                .expect("the discarded race reaches the preview");
            assert_eq!(change.delta, -5, "{change:?}");
            assert!(change.is_man, "{change:?}");
        }

        /// `ah-rgkk.3.1`, increment 4. A month that nets to nothing still has something to say:
        /// the row must survive so the popup can explain why the stock is unchanged.
        #[test]
        fn a_unit_that_buys_and_sells_the_same_goods_keeps_its_row() {
            let response = preview_over(
                &report_with_market(),
                "unit 900\nSELL 5 fur\nWITHDRAW 5 FUR\n",
            );
            let unit = only_unit(&response);

            assert_eq!(
                unit.item_changes
                    .iter()
                    .map(|change| change.cause)
                    .collect::<Vec<_>>(),
                vec![ItemChangeCause::Sold, ItemChangeCause::Withdrawn],
                "{:?}",
                unit.item_changes
            );
        }

        /// `ah-rgkk.3.1`. A cast is charged its materials at the ceiling whether or not the mage
        /// holds them (`ah-ofpb.5`), but an enchantment that makes none records no change at all
        /// (`ah-ryry`), so a mage holding none has nothing to show and earns no row.
        #[test]
        fn a_cast_charged_for_materials_the_mage_has_not_got_earns_no_row() {
            let empty_handed = report_with_an_empty_handed_enchanter();
            let response = preview_over(&empty_handed, "unit 900\nCAST Enchant_Swords\n");

            assert!(
                !response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .any(|unit| unit.unit.unit_id == "900"),
                "nothing moved, so nothing is previewed: {:?}",
                response.regions
            );

            // The control: the same cast by a mage who does hold the swords is previewed, and its
            // materials are among the changes.
            let response = preview_over(&report_with_a_mage(), "unit 900\nCAST Enchant_Swords\n");
            let unit = only_unit(&response);
            assert!(
                unit.item_changes.iter().any(
                    |change| change.cause == ItemChangeCause::CastSpent && change.tag == "SWOR"
                ),
                "{:?}",
                unit.item_changes
            );
        }

        /// `ah-ryry`. `data/EARM` makes mithril armor "at a cost of plate armor", and
        /// `RunEnchant` (`spells.cpp`) makes as many as the shared stock allows and consumes
        /// exactly that many - none, from none. A mage whose row is on the table for another
        /// reason must not be shown spending plate armor it never had.
        #[test]
        fn an_enchantment_with_nothing_to_enchant_consumes_nothing_on_a_shown_row() {
            let report = [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "* Enchanter (900), Foo (1), behind, leader [LEAD], 10 fur [FUR]. Weight: 10. \
                 Capacity: 0/0/15/0. Skills: enchant armor [EARM] 1 (30).",
                "* Bystander (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "",
            ]
            .join("\n");
            let response = preview_over(&report, "unit 900\nCAST Enchant_Armor\nGIVE 901 5 FUR\n");
            let mage = response.regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the gift keeps the mage's row");

            assert!(
                !mage.item_changes.iter().any(|change| change.tag == "PARM"),
                "no plate armor was there to consume: {:?}",
                mage.item_changes
            );
        }

        /// `ah-ryry`, the control: with plate armor to hand the enchantment consumes one per
        /// item it makes (`RunEnchant`), here all three of the mage's.
        #[test]
        fn an_enchantment_consumes_one_plate_armor_per_mithril_armor_made() {
            let report = [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "* Enchanter (900), Foo (1), behind, leader [LEAD], 3 plate armor [PARM]. \
                 Weight: 13. Capacity: 0/0/15/0. Skills: enchant armor [EARM] 1 (30).",
                "",
            ]
            .join("\n");
            let response = preview_over(&report, "unit 900\nCAST Enchant_Armor\n");
            let mage = only_unit(&response);
            let spent: Vec<i64> = mage
                .item_changes
                .iter()
                .filter(|change| change.tag == "PARM")
                .map(|change| change.delta)
                .collect();

            assert_eq!(spent, vec![-3], "{:?}", mage.item_changes);
        }

        /// Q4's rule, via the existing `take_item`.
        #[test]
        fn a_sold_out_stock_disappears_from_the_previewed_list() {
            let response = preview_over(&report_with_market(), "unit 900\nSELL ALL FUR\n");
            let unit = only_unit(&response);

            assert!(
                !unit.unit.items.iter().any(|item| item.tag == "FUR"),
                "an emptied stock must not be shown, even as zero: {:?}",
                unit.unit.items
            );
            change(unit, "items");
        }

        /// A unit ordered `sell 8 FUR` and then `give 901 5 FUR` out of a stock of 10 is
        /// overdrawn: the ledger's `SELL` movement is computed against the report's original 10,
        /// but the `GIVE` has already taken 5 off the previewed list by the time it applies. The
        /// column must not render `-3 FUR`.
        #[test]
        fn an_overdrawn_stock_is_never_negative() {
            let response = preview_over(
                &report_with_market(),
                "unit 900\nSELL 8 FUR\nGIVE 901 5 FUR\n",
            );
            let giver = response.regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the giver changed");

            assert!(
                !giver.unit.items.iter().any(|item| item.tag == "FUR"),
                "an overdrawn stock must be dropped, not shown negative: {:?}",
                giver.unit.items
            );
        }

        /// The guard on double-application: `GIVE` records no movement in the ledger, so a unit
        /// ordered to give 2 swords loses exactly 2, not 4.
        #[test]
        fn a_gift_is_still_applied_exactly_once() {
            let response = preview("unit 900\nGIVE 901 2 SWOR\n");
            let giver = response.regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the giver changed");

            let swords = giver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .map_or(0, |item| item.amount);
            assert_eq!(swords, 1, "3 swords less 2 given, not less 4");
        }

        // `report_with_market()`'s hex sells horses, so a `BUY ALL` of them is settled rather
        // than uncounted since `ah-jown` - these two now name a good the market does not carry
        // (`SWOR`, not on its `For Sale` line) to stay examples of an order that really cannot
        // be counted at all.
        #[test]
        fn an_uncounted_order_reaches_the_preview_verbatim() {
            let response = preview_over(
                &report_with_market(),
                "unit 900\nbuy all SWOR ; testing\nSELL 1 FUR\n",
            );
            let unit = only_unit(&response);

            assert_eq!(unit.uncounted, vec!["buy all SWOR".to_string()]);
        }

        /// The navigator's S1 state: a unit whose only order cannot be counted still reaches the
        /// response, with `changes` empty and `uncounted` naming the order - the filter at the
        /// bottom of `preview_orders_on_map` gains `&& uncounted.is_empty()` for exactly this.
        #[test]
        fn a_unit_whose_only_order_cannot_be_counted_is_still_sent() {
            let response = preview_over(&report_with_market(), "unit 900\nBUY ALL SWOR\n");
            let unit = only_unit(&response);

            assert!(unit.changes.is_empty(), "{:?}", unit.changes);
            assert_eq!(unit.uncounted, vec!["BUY ALL SWOR".to_string()]);
        }

        #[test]
        fn a_take_from_a_unit_not_shown_here_names_its_source() {
            let response = preview_over(&report_with_market(), "unit 901\nTAKE FROM 999 5 GRAI\n");
            let unit = only_unit(&response);

            assert_eq!(
                unit.taken_unshown,
                vec![TakenUnshown {
                    amount: 5,
                    tag: "GRAI".to_string(),
                    from: "999".to_string(),
                }]
            );
        }

        /// `ah-6m7b.5.1`, finding 1: `take`'s unshown-source branch bypasses `move_between`, so
        /// the row survives on the log's `moved_stock` alone once the `items` change is silver-blind.
        #[test]
        fn a_take_of_silver_from_an_unshown_unit_keeps_its_row() {
            let response = preview_over(&report_with_market(), "unit 901\nTAKE FROM 999 5 SILV\n");
            let unit = only_unit(&response);

            assert!(
                !unit.changes.iter().any(|change| change.field == "items"),
                "silver alone marks no ITEMS projection: {:?}",
                unit.changes
            );
            assert_eq!(
                unit.taken_unshown,
                vec![TakenUnshown {
                    amount: 5,
                    tag: "SILV".to_string(),
                    from: "999".to_string(),
                }]
            );
        }

        /// `ah-6m7b.5.1`, finding 2: the receiving row of a silver gift has no `items` change
        /// either, so it too survives on the log's `moved_stock`.
        #[test]
        fn the_receiver_of_a_gift_of_silver_keeps_its_row() {
            let response = preview_over(
                &report_with_a_smith_holding_silver(),
                "unit 900\nGIVE 901 100 SILV\n",
            );
            let receiver = response.regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "901")
                .expect("the receiver keeps its row");
            assert!(
                !receiver
                    .changes
                    .iter()
                    .any(|change| change.field == "items"),
                "silver alone marks no ITEMS projection: {:?}",
                receiver.changes
            );
            assert_eq!(
                receiver
                    .unit
                    .items
                    .iter()
                    .find(|item| item.tag == "SILV")
                    .map_or(0, |item| item.amount),
                100,
                "the gift reached it"
            );
        }

        #[test]
        fn a_take_from_a_visible_foreign_unit_changes_no_previewed_items() {
            let response = two_hex_preview("unit 6857\nTAKE FROM 7001 1 LEAD\n");
            assert!(
                response.regions.is_empty(),
                "a refused TAKE must not create an item preview: {response:?}"
            );
        }

        /// `ah-6m7b.5.1`: silver is answered for by the SILVER column alone, so a month that
        /// only moved money leaves the ITEMS cell unmarked.
        fn report_with_a_smith_holding_silver() -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "* Smiths (900), Foo (1), behind, 8 orcs [ORC], 20 iron [IRON], 500 silver [SILV]. Weight: 180. Capacity: 0/0/120/0. Skills: weaponsmith [WEAP] 1 (30).",
                "* Hands (901), Foo (1), orc [ORC]. Weight: 10. Capacity: 0/0/15/0.",
                "",
            ]
            .join("\n")
        }

        #[test]
        fn a_gift_of_silver_records_no_items_change() {
            let response = preview_over(
                &report_with_a_smith_holding_silver(),
                "unit 900\nGIVE 901 100 SILV\n",
            );
            let giver = response.regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the giver is previewed");
            assert!(
                !giver.changes.iter().any(|change| change.field == "items"),
                "a month that only moved silver must leave the ITEMS cell unmarked: {:?}",
                giver.changes
            );
        }

        #[test]
        fn an_items_change_never_lists_silver_in_its_original() {
            let response = preview_over(
                &report_with_a_smith_holding_silver(),
                "unit 900\nGIVE 901 100 SILV\nPRODUCE sword\n",
            );
            let smith = response.regions[0]
                .units
                .iter()
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the smith is previewed");
            let items: Vec<_> = smith
                .changes
                .iter()
                .filter(|change| change.field == "items")
                .collect();
            assert_eq!(items.len(), 1, "one items change: {:?}", smith.changes);
            assert!(
                !items[0].original.contains("SILV"),
                "the items change's original must not name silver: {}",
                items[0].original
            );
        }

        #[test]
        fn a_produced_item_reaches_the_previewed_unit() {
            let response = preview_over(&report_with_a_smith(), "unit 900\nPRODUCE sword\n");
            let unit = only_unit(&response);

            let swords = unit
                .unit
                .items
                .iter()
                .find(|item| item.tag == "SWOR")
                .expect("the produced swords are in the previewed list");
            assert_eq!(swords.amount, 8);
            let iron = unit
                .unit
                .items
                .iter()
                .find(|item| item.tag == "IRON")
                .expect("the remaining iron is in the previewed list");
            assert_eq!(iron.amount, 12);
            change(unit, "items");
        }

        /// `ah-agbm`'s Q4 rule, through the existing `take_item`: a stock a `PRODUCE` consumes
        /// entirely disappears rather than showing zero.
        #[test]
        fn a_consumed_stock_that_empties_disappears_from_the_previewed_list() {
            let hex_region = [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "* Smiths (900), Foo (1), behind, 8 orcs [ORC], 8 iron [IRON]. Weight: 180. \
                 Capacity: 0/0/120/0. Skills: weaponsmith [WEAP] 1 (30).",
                "",
            ]
            .join("\n");
            let response = preview_over(&hex_region, "unit 900\nPRODUCE sword\n");
            let unit = only_unit(&response);

            assert!(
                !unit.unit.items.iter().any(|item| item.tag == "IRON"),
                "an emptied stock must not be shown, even as zero: {:?}",
                unit.unit.items
            );
        }

        #[test]
        fn a_produced_item_is_named_on_the_preview() {
            let response = preview_over(&report_with_a_smith(), "unit 900\nPRODUCE sword\n");
            let unit = only_unit(&response);

            assert_eq!(
                unit.produced,
                vec![ProducedItem {
                    amount: 8,
                    tag: "SWOR".to_string(),
                }]
            );
        }

        /// A hex whose one own unit stands in an unfinished Stockade, for the `BUILD` cases
        /// (`ah-ofpb.2`).
        ///
        /// The men must be the *first* item on the line: `count_men` reads the headcount off
        /// `items.first()`, which is the report's own convention.
        fn report_with_a_builder() -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "+ Building [4] : Stockade, needs 45.",
                "  * Builders (900), Foo (1), behind, 10 humans [HUMN], 120 wood [WOOD]. Weight: \
                 1300. Capacity: 0/0/120/0. Skills: building [BUIL] 3 (250).",
                "",
            ]
            .join("\n")
        }

        #[test]
        fn a_built_material_leaves_the_previewed_unit() {
            let response = preview_over(&report_with_a_builder(), "unit 900\nBUILD\n");
            let unit = only_unit(&response);

            let wood = unit
                .unit
                .items
                .iter()
                .find(|item| item.tag == "WOOD")
                .expect("the remaining wood is in the previewed list");
            assert_eq!(wood.amount, 90);
            change(unit, "items");
        }

        /// A hex that `SHARE`s settles a BUILD's material as one pool, and the goods leave the
        /// rows that actually held them - so no projected inventory still shows stock the month
        /// has already consumed (`ah-728m.2.2`, `docs/ui/ah-728m.2.2-attribution.html`).
        fn a_sharing_hex_with_a_builder(first: i64, second: i64) -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "+ Building [4] : Stockade, needs 45.",
                "  * Builders (900), Foo (1), behind, 10 humans [HUMN], 5 wood [WOOD]. \
                 Weight: 1050. Capacity: 0/0/120/0. Skills: building [BUIL] 3 (250).",
                "",
                &format!(
                    "* Stores (901), Foo (1), sharing, 1 humans [HUMN], {first} wood [WOOD]. \
                     Weight: 10. Capacity: 0/0/15/0. Skills: none."
                ),
                &format!(
                    "* Reserve (902), Foo (1), sharing, 1 humans [HUMN], {second} wood [WOOD]. \
                     Weight: 10. Capacity: 0/0/15/0. Skills: none."
                ),
                "",
            ]
            .join("\n")
        }

        fn wood_of(response: &OrdersPreviewResponse, unit_id: &str) -> i64 {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == unit_id)
                .map_or(0, |unit| {
                    unit.unit
                        .items
                        .iter()
                        .find(|item| item.tag == "WOOD")
                        .map_or(0, |item| item.amount)
                })
        }

        #[test]
        fn shared_build_material_leaves_the_supplying_rows() {
            let response = preview_over(&a_sharing_hex_with_a_builder(20, 25), "unit 900\nBUILD\n");

            assert_eq!(
                wood_of(&response, "900"),
                0,
                "the builder spends its own five before borrowing anything"
            );
            assert_eq!(
                wood_of(&response, "901"),
                0,
                "the higher supplying row is emptied next"
            );
            assert_eq!(
                wood_of(&response, "902"),
                20,
                "the last row gives only the exact remainder of the thirty"
            );
            let builder = response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the builder is previewed");
            assert_eq!(
                builder.built.iter().map(|spend| spend.amount).sum::<i64>(),
                30,
                "the work itself stays on the unit that ordered it"
            );
            assert_eq!(
                wood_of(&response, "900")
                    + wood_of(&response, "901")
                    + wood_of(&response, "902")
                    + 30,
                50,
                "nothing is created or lost: what is left plus what was spent is what was held"
            );
        }

        #[test]
        fn shared_production_material_leaves_the_supplying_rows() {
            let report = [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "* Carpenters (900), Foo (1), 15 humans [HUMN], 3 wood [WOOD]. Weight: 1530. \
                 Capacity: 0/0/225/0. Skills: carpenter [CARP] 1 (30).",
                "* Stores (901), Foo (1), sharing, 1 humans [HUMN], 10 wood [WOOD]. Weight: 110. \
                 Capacity: 0/0/15/0. Skills: none.",
                "* Reserve (902), Foo (1), sharing, 1 humans [HUMN], 10 wood [WOOD]. Weight: 110. \
                 Capacity: 0/0/15/0. Skills: none.",
                "",
            ]
            .join("\n");
            let response = preview_over(&report, "unit 900\nPRODUCE wagon\n");

            assert_eq!(wood_of(&response, "900"), 0, "its own three go first");
            assert_eq!(wood_of(&response, "901"), 0, "then the higher sharing row");
            assert_eq!(
                wood_of(&response, "902"),
                8,
                "the last row gives only the two the run still needed"
            );
            let maker = response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the producer is previewed");
            assert_eq!(
                maker
                    .unit
                    .items
                    .iter()
                    .find(|item| item.tag == "WAGO")
                    .map(|item| item.amount),
                Some(15),
                "what was made stays on the unit that made it"
            );
        }

        #[test]
        fn a_material_spent_to_nothing_disappears_from_the_previewed_list() {
            let hex_region = [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "+ Building [4] : Stockade, needs 45.",
                "  * Builders (900), Foo (1), behind, 10 humans [HUMN], 30 wood [WOOD]. Weight: \
                 1300. Capacity: 0/0/120/0. Skills: building [BUIL] 3 (250).",
                "",
            ]
            .join("\n");
            let response = preview_over(&hex_region, "unit 900\nBUILD\n");
            let unit = only_unit(&response);

            assert!(
                !unit.unit.items.iter().any(|item| item.tag == "WOOD"),
                "an emptied stock must not be shown, even as zero: {:?}",
                unit.unit.items
            );
        }

        #[test]
        fn a_build_is_named_on_the_preview() {
            let response = preview_over(&report_with_a_builder(), "unit 900\nBUILD\n");
            let unit = only_unit(&response);

            assert_eq!(
                unit.built,
                vec![BuildSpend {
                    materials: vec![BuildMaterialShare {
                        amount: 30,
                        tag: "WOOD".to_string(),
                        name: "wood".to_string(),
                    }],
                    amount: 30,
                    place: "Building 4".to_string(),
                    founding: false,
                    helping: None,
                    could_do: 30,
                    capped_by: None,
                    finishes: None,
                }]
            );
            assert_eq!(
                unit.built[0].finishes, None,
                "thirty of the forty-five the Stockade needs leaves it unfinished"
            );
        }

        /// `ah-2ql5`: the spend that lays a structure's last work names it, so the units pane can
        /// drop its unfinished mark for the coming month.
        #[test]
        fn a_build_that_lays_the_last_work_names_the_structure() {
            let hex_region = report_with_a_builder().replace("needs 45", "needs 30");
            let response = preview_over(&hex_region, "unit 900\nBUILD\n");
            let unit = only_unit(&response);

            assert_eq!(unit.built.len(), 1, "{:?}", unit.built);
            assert_eq!(unit.built[0].finishes.as_deref(), Some("4"));
        }

        /// `ah-2ql5`: of two builders, only the one whose work completes the structure says so -
        /// the later one is priced against what the earlier left (`ah-d60n`).
        #[test]
        fn of_two_builders_only_the_one_that_completes_it_finishes() {
            let hex_region = [
                report_with_a_builder()
                    .replace("needs 45", "needs 50")
                    .trim_end()
                    .to_string(),
                "  * Masons (901), Foo (1), behind, 10 humans [HUMN], 120 wood [WOOD]. Weight: \
                 1300. Capacity: 0/0/120/0. Skills: building [BUIL] 3 (250)."
                    .to_string(),
                String::new(),
            ]
            .join("\n");
            let response = preview_over(&hex_region, "unit 900\nBUILD\nunit 901\nBUILD\n");
            let finishes = |id: &str| {
                response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .find(|unit| unit.unit.unit_id == id)
                    .expect("the builder is previewed")
                    .built
                    .iter()
                    .map(|spend| spend.finishes.clone())
                    .collect::<Vec<_>>()
            };

            assert_eq!(
                finishes("900"),
                vec![None],
                "thirty of fifty is not the end"
            );
            assert_eq!(
                finishes("901"),
                vec![Some("4".to_string())],
                "the last twenty is"
            );
        }

        /// A hex with a Shipbuilders unit carrying an unfinished Galleon that still needs `needs`
        /// (`ah-uxmh`): 10 humans at `shipbuilding [SHIP] 3` do 30 units of work a month
        /// (`rules/economy_ships`: ships "are constructed similarly to buildings").
        fn report_with_a_shipbuilder(needs: &str, extra: &str) -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                &format!(
                    "* Shipbuilders (900), Foo (1), behind, 10 humans [HUMN], 120 wood [WOOD], \
                     unfinished Galleon [GALL]{needs}. Weight: 1300. Capacity: 0/0/120/0. \
                     Skills: shipbuilding [SHIP] 3 (250)."
                ),
                extra,
                "",
            ]
            .join("\n")
        }

        fn ship_row<'a>(response: &'a OrdersPreviewResponse, id: &str) -> &'a UnitPreview {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == id)
                .unwrap_or_else(|| panic!("unit {id} is previewed"))
        }

        fn holds(unit: &UnitPreview, tag: &str) -> Option<i64> {
            unit.unit
                .items
                .iter()
                .find(|item| item.tag == tag)
                .map(|item| item.amount)
        }

        /// `rules/build`: a bare BUILD "causes the unit to perform work on an unfinished ship it
        /// possesses". Thirty units of work on a ship needing 25 finish it: the ship leaves Items
        /// and the wood it took is spent, as a building's is (`ah-uxmh`).
        #[test]
        fn a_bare_build_that_meets_the_needs_finishes_the_ship() {
            let response = preview_over(
                &report_with_a_shipbuilder(" (needs 25)", ""),
                "unit 900\nBUILD\n",
            );
            let unit = ship_row(&response, "900");

            assert_eq!(holds(unit, "GALL"), None, "{:?}", unit.unit.items);
            assert_eq!(holds(unit, "WOOD"), Some(95));
            assert!(unit.uncounted.is_empty(), "{:?}", unit.uncounted);
            let finished: Vec<_> = unit
                .item_changes
                .iter()
                .filter(|change| change.cause == ItemChangeCause::ShipFinished)
                .collect();
            assert_eq!(finished.len(), 1, "{:?}", unit.item_changes);
            assert_eq!(
                (
                    finished[0].tag.as_str(),
                    finished[0].delta,
                    finished[0].line
                ),
                ("GALL", -1, Some(2))
            );
            assert_eq!(unit.built[0].amount, 25);
            assert_eq!(unit.built[0].place, "the unfinished Galleon");
            assert_eq!(unit.built[0].finishes, None, "a ship is no structure");
        }

        /// The work is not enough: the wood is spent and the ship stays (`ah-uxmh`).
        #[test]
        fn a_bare_build_short_of_the_needs_keeps_the_ship() {
            let response = preview_over(
                &report_with_a_shipbuilder(" (needs 33)", ""),
                "unit 900\nBUILD\n",
            );
            let unit = ship_row(&response, "900");

            assert_eq!(holds(unit, "GALL"), Some(1));
            assert_eq!(holds(unit, "WOOD"), Some(90));
            assert!(unit.uncounted.is_empty(), "{:?}", unit.uncounted);
            assert!(!unit
                .item_changes
                .iter()
                .any(|change| change.cause == ItemChangeCause::ShipFinished));
        }

        /// Helpers' work counts with the builder's, the way a building's does: 30 of 33, and the
        /// helper's 3 finish it. The ship leaves its owner, said by the helper's order
        /// (`ah-uxmh`; `rules/build`, "assist the target unit in its current building task").
        /// Who pays what, and whose order finishes it, follow the preview's existing building
        /// attribution (orders in report order), not the engine, which runs helpers first.
        #[test]
        fn a_helper_that_lays_the_last_work_finishes_the_owners_ship() {
            let response = preview_over(
                &report_with_a_shipbuilder(
                    " (needs 33)",
                    "* Helpers (901), Foo (1), behind, 5 humans [HUMN], 20 wood [WOOD]. Weight: \
                     600. Capacity: 0/0/75/0. Skills: shipbuilding [SHIP] 3 (180).",
                ),
                "unit 900\nBUILD\nunit 901\nBUILD HELP 900\n",
            );
            let owner = ship_row(&response, "900");
            let helper = ship_row(&response, "901");

            assert_eq!(holds(owner, "GALL"), None, "{:?}", owner.unit.items);
            assert_eq!(holds(owner, "WOOD"), Some(90));
            assert_eq!(holds(helper, "WOOD"), Some(17));
            let finished: Vec<_> = owner
                .item_changes
                .iter()
                .filter(|change| change.cause == ItemChangeCause::ShipFinished)
                .collect();
            assert_eq!(finished.len(), 1, "{:?}", owner.item_changes);
            assert_eq!(finished[0].line, Some(4));
            assert_eq!(
                finished[0]
                    .other
                    .as_ref()
                    .map(|party| party.unit_id.as_str()),
                Some("901")
            );
        }

        /// The first builder alone finishes the ship, so the second one's work has nothing left to
        /// do: a known zero, as for a finished building, never "cannot tell" - and the owner's row
        /// stays clean in the month its ship is finished (`ah-uxmh`).
        #[test]
        fn a_build_after_the_ship_is_finished_is_a_known_zero() {
            let helper =
                "* Helpers (901), Foo (1), behind, 5 humans [HUMN], 20 wood [WOOD]. Weight: \
                          600. Capacity: 0/0/75/0. Skills: shipbuilding [SHIP] 3 (180).";
            for orders in [
                "unit 900\nBUILD\nunit 901\nBUILD HELP 900\n",
                "unit 901\nBUILD HELP 900\nunit 900\nBUILD\n",
            ] {
                let report = report_with_a_shipbuilder(" (needs 12)", helper);
                let response = preview_over(&report, orders);
                let owner = ship_row(&response, "900");

                assert_eq!(holds(owner, "GALL"), None, "{orders}");
                assert!(
                    owner.uncounted.is_empty(),
                    "{orders}: {:?}",
                    owner.uncounted
                );
                if let Some(helper) = response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .find(|unit| unit.unit.unit_id == "901")
                {
                    assert!(
                        helper.uncounted.is_empty(),
                        "{orders}: {:?}",
                        helper.uncounted
                    );
                }
                assert_eq!(
                    owner
                        .item_changes
                        .iter()
                        .filter(|change| change.cause == ItemChangeCause::ShipFinished)
                        .count(),
                    1,
                    "{orders}: {:?}",
                    owner.item_changes
                );
            }
        }

        /// Men taken from a unit the report does not show leave the builder's skills unknowable,
        /// so how much work it does cannot be told - never "none" (`ah-uxmh`).
        #[test]
        fn a_builder_whose_skills_cannot_be_told_cannot_be_counted() {
            let response = preview_over(
                &report_with_a_shipbuilder(" (needs 25)", ""),
                "unit 900\nTAKE FROM 999 5 HUMN\nBUILD\n",
            );
            let unit = ship_row(&response, "900");

            assert_eq!(holds(unit, "GALL"), Some(1));
            assert!(!unit.uncounted.is_empty(), "{:?}", unit.uncounted);
        }

        /// The forecast cannot tell when the report does not say what is left: the mark stays,
        /// which is today's behaviour (`ah-uxmh`).
        #[test]
        fn a_ship_whose_needs_the_report_omits_cannot_be_counted() {
            let response = preview_over(&report_with_a_shipbuilder("", ""), "unit 900\nBUILD\n");
            let unit = ship_row(&response, "900");

            assert_eq!(holds(unit, "GALL"), Some(1));
            assert_eq!(holds(unit, "WOOD"), Some(120));
            assert!(!unit.uncounted.is_empty());
        }

        /// `data/shipbuilding` 3: a Galleon is built at level 3, and the engine's
        /// `ShipConstruction` refuses a unit below that - a known zero, so the ship stays and the
        /// row is not marked uncounted (`ah-uxmh`).
        #[test]
        fn a_builder_below_the_ships_level_does_no_work() {
            let report = report_with_a_shipbuilder(" (needs 25)", "")
                .replace("shipbuilding [SHIP] 3 (250)", "shipbuilding [SHIP] 2 (90)");
            let response = preview_over(&report, "unit 900\nBUILD\n");

            // A BUILD that does nothing changes nothing, so the row is left out of the preview
            // altogether - which is itself the claim: no wood spent, the ship held, no mark.
            assert!(
                !response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .any(|unit| unit.unit.unit_id == "900"),
                "{:?}",
                response.regions
            );
        }

        /// `data/shipbuilding` 5: an Airship takes "60 floater hides [FLOA] and 60 wood [WOOD]",
        /// and the rules do not say how a month's work splits over two materials - the forecast
        /// cannot tell, and the ship keeps its mark (`ah-uxmh`).
        #[test]
        fn an_airship_cannot_be_counted() {
            let report = report_with_a_shipbuilder(" (needs 25)", "")
                .replace("unfinished Galleon [GALL]", "unfinished Airship [AIRS]")
                .replace("shipbuilding [SHIP] 3 (250)", "shipbuilding [SHIP] 5 (900)");
            let response = preview_over(&report, "unit 900\nBUILD\n");
            let unit = ship_row(&response, "900");

            assert_eq!(holds(unit, "AIRS"), Some(1));
            assert!(!unit.uncounted.is_empty());
        }

        /// A ship carried with no order is no change: reading what it needs must not make the
        /// month-end row differ from the report's (`ah-uxmh`).
        #[test]
        fn a_carried_ship_with_no_order_changes_nothing() {
            let response =
                preview_over(&report_with_a_shipbuilder(" (needs 25)", ""), "unit 900\n");
            assert!(
                response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .all(|unit| unit.changes.is_empty() && unit.item_changes.is_empty()),
                "{:?}",
                response.regions
            );
        }

        #[test]
        fn a_cast_creation_reaches_the_previewed_unit() {
            let response = preview_over(&report_with_a_mage(), "unit 900\nCAST Enchant_Swords\n");
            let unit = only_unit(&response);

            let swords = unit
                .unit
                .items
                .iter()
                .find(|item| item.tag == "MSWO")
                .expect("the enchanted mithril swords are in the previewed list");
            assert_eq!(
                swords.amount, 15,
                "unit.items carries the most, which is what the ledger charged for"
            );
            assert_eq!(
                unit.created,
                vec![CreatedItem {
                    fewest: 15,
                    most: 15,
                    tag: "MSWO".to_string(),
                    summoned: false,
                }]
            );
            change(unit, "items");
        }
    }

    /// `ah-ywyf`: `BUILD <ship>` by a unit carrying no unfinished ship begins a new one
    /// (`rules/build`: "BUILD given with an [object type] (such as "Tower" or "Galleon") instructs
    /// the unit to begin work on a new object"). The engine's `RunBuildShipOrder` then either
    /// leaves the half-built ship in the builder's items or, finished, `CreateShip` puts it in a
    /// fleet (`rules/economy_ships`).
    mod new_ships {
        use super::*;

        /// A coastal plain - one exit is ocean - with Drones (900), 10 goblins at shipbuilding 3
        /// and no wood, and Unit (901), who shares and holds 120 wood: the bead's Lonthax shape.
        /// `extra` is placed in front of the builder's line, for a structure to stand in.
        fn coast(builder: &str, extra: &str) -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  North : ocean (1,0) in Atlantis Ocean.",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                extra,
                builder,
                "",
                "* Unit (901), Foo (1), behind, sharing, 1 goblin [GBLN], 120 wood [WOOD]. \
                 Weight: 610. Capacity: 0/0/15/0. Skills: none.",
                "",
            ]
            .join("\n")
        }

        const DRONES: &str = "* Drones (900), Foo (1), behind, 10 goblins [GBLN]. Weight: 100. \
             Capacity: 0/0/150/0. Skills: shipbuilding [SHIP] 3 (180).";

        fn unit<'a>(response: &'a OrdersPreviewResponse, id: &str) -> &'a UnitPreview {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == id && unit.status != UnitPreviewStatus::Arriving)
                .unwrap_or_else(|| panic!("unit {id} is previewed: {:?}", response.regions))
        }

        fn holds(unit: &UnitPreview, tag: &str) -> Option<i64> {
            unit.unit
                .items
                .iter()
                .find(|item| item.tag == tag)
                .map(|item| item.amount)
        }

        /// `data/shipbuilding` 1: a Longship is built "from 10 wood [WOOD]"; 10 goblins at level 3
        /// could do 30, so the ship is finished with the sharer's wood and the builder is aboard a
        /// new fleet.
        #[test]
        fn a_new_longship_is_finished_and_spends_the_sharers_wood() {
            let response = preview_over(&coast(DRONES, ""), "unit 900\nBUILD LONGSHIP\n");
            let drones = unit(&response, "900");
            let sharer = unit(&response, "901");

            assert!(drones.uncounted.is_empty(), "{:?}", drones.uncounted);
            assert_eq!(holds(sharer, "WOOD"), Some(110));
            assert_eq!(
                drones.built,
                vec![BuildSpend {
                    materials: vec![BuildMaterialShare {
                        amount: 10,
                        tag: "WOOD".to_string(),
                        name: "wood".to_string(),
                    }],
                    amount: 10,
                    place: "Longship".to_string(),
                    founding: true,
                    helping: None,
                    could_do: 30,
                    capped_by: Some(BuildCap::Needs),
                    finishes: None,
                }]
            );
            assert_eq!(
                drones.new_ship,
                Some(NewShip {
                    name: "Longship".to_string(),
                    tag: "LONG".to_string(),
                    outcome: NewShipOutcome::NewFleet,
                })
            );
            assert_eq!(holds(drones, "LONG"), None, "a finished ship is no item");
        }

        /// `data/shipbuilding` 3: a Galleon takes "75 wood [WOOD]". 30 units of work leave it
        /// unfinished, and `RunBuildShipOrder` keeps it in the founder's items.
        #[test]
        fn a_new_galleon_short_of_its_work_is_held_unfinished() {
            let response = preview_over(&coast(DRONES, ""), "unit 900\nBUILD Galleon\n");
            let drones = unit(&response, "900");
            let sharer = unit(&response, "901");

            assert!(drones.uncounted.is_empty(), "{:?}", drones.uncounted);
            assert_eq!(holds(sharer, "WOOD"), Some(90));
            assert_eq!(holds(drones, "GALL"), Some(1), "{:?}", drones.unit.items);
            let ship = drones
                .unit
                .items
                .iter()
                .find(|item| item.tag == "GALL")
                .expect("the ship is held");
            assert_eq!(ship.name, "unfinished Galleon");
            let started: Vec<_> = drones
                .item_changes
                .iter()
                .filter(|change| change.cause == ItemChangeCause::ShipStarted)
                .collect();
            assert_eq!(started.len(), 1, "{:?}", drones.item_changes);
            assert_eq!((started[0].delta, started[0].line), (1, Some(2)));
            assert_eq!(drones.built[0].place, "Galleon");
            assert_eq!(drones.built[0].amount, 30);
            assert_eq!(
                drones.new_ship.as_ref().map(|ship| ship.outcome),
                Some(NewShipOutcome::Unfinished)
            );
        }

        fn outcome(structure: &str, orders: &str) -> (Option<NewShipOutcome>, Vec<String>) {
            let builder = format!("  {DRONES}");
            let response = preview_over(&coast(&builder, structure), orders);
            let drones = unit(&response, "900");
            (
                drones.new_ship.as_ref().map(|ship| ship.outcome),
                drones.uncounted.clone(),
            )
        }

        /// `CreateShip`: a builder aboard a fleet that sails, finishing a ship that sails, adds it
        /// to that fleet and stays where it is.
        #[test]
        fn a_new_longship_joins_the_sailing_fleet_its_builder_is_aboard() {
            assert_eq!(
                outcome("+ Ship [250] : Longship.", "unit 900\nBUILD Longship\n"),
                (Some(NewShipOutcome::JoinsFleet), vec![])
            );
        }

        /// `CreateShip`: a sailing fleet cannot take a flying ship (`data/BALL`, "a flying
        /// 'ship'"), so the finished Balloon is a fleet of its own. A Balloon takes 20 floater
        /// hides at shipbuilding 4.
        #[test]
        fn a_new_balloon_built_aboard_a_sailing_fleet_gets_a_fleet_of_its_own() {
            let builder = format!("  {DRONES}")
                .replace("shipbuilding [SHIP] 3 (180)", "shipbuilding [SHIP] 4 (300)")
                .replace(
                    "10 goblins [GBLN].",
                    "10 goblins [GBLN], 20 floater hides [FLOA].",
                );
            let response = preview_over(
                &coast(&builder, "+ Ship [250] : Longship."),
                "unit 900\nBUILD Balloon\n",
            );
            let drones = unit(&response, "900");
            assert!(drones.uncounted.is_empty(), "{:?}", drones.uncounted);
            assert_eq!(
                drones.new_ship.as_ref().map(|ship| ship.outcome),
                Some(NewShipOutcome::NewFleet)
            );
        }

        /// `CreateShip` makes a new fleet for a builder standing in a building, and moves it in.
        #[test]
        fn a_builder_in_a_building_leaves_for_its_new_ship() {
            assert_eq!(
                outcome("+ Building [4] : Tower.", "unit 900\nBUILD Longship\n"),
                (Some(NewShipOutcome::NewFleet), vec![])
            );
        }

        /// A structure whose hulls the catalogue does not carry cannot say whether the ship joins.
        #[test]
        fn a_builder_in_an_unknown_hull_cannot_be_counted() {
            let (ship, uncounted) =
                outcome("+ Ship [250] : Dreadnought.", "unit 900\nBUILD Longship\n");
            assert_eq!(ship, None);
            assert_eq!(uncounted.len(), 1, "{uncounted:?}");
        }

        /// `RunBuildHelpers` runs every helper first; their work counts toward the founder's new
        /// ship, which only the founder holds or boards. The helper does 3 (one goblin at 3) of
        /// the Longship's 10, the founder the other 7 - whichever order the units are written in.
        #[test]
        fn helpers_and_founder_finish_a_new_ship_together() {
            let helper = "* Helper (902), Foo (1), behind, 1 goblin [GBLN], 10 wood [WOOD]. \
                          Weight: 110. Capacity: 0/0/15/0. Skills: shipbuilding [SHIP] 3 (180).";
            for orders in [
                "unit 900\nBUILD Longship\nunit 902\nBUILD HELP 900\n",
                "unit 902\nBUILD HELP 900\nunit 900\nBUILD Longship\n",
            ] {
                let response = preview_over(&coast(DRONES, helper), orders);
                let drones = unit(&response, "900");
                let helped = unit(&response, "902");
                let sharer = unit(&response, "901");
                assert_eq!(
                    drones.new_ship.as_ref().map(|ship| ship.outcome),
                    Some(NewShipOutcome::NewFleet),
                    "{orders}"
                );
                assert_eq!(helped.new_ship, None, "{orders}");
                assert!(
                    helped.uncounted.is_empty(),
                    "{orders}: {:?}",
                    helped.uncounted
                );
                let laid: i64 = [drones, helped]
                    .iter()
                    .flat_map(|unit| unit.built.iter())
                    .map(|spend| spend.amount)
                    .sum();
                assert_eq!(laid, 10, "{orders}");
                assert_eq!(
                    holds(helped, "WOOD").unwrap_or(0) + holds(sharer, "WOOD").unwrap_or(0),
                    120,
                    "{orders}"
                );
            }
        }

        /// `ShipConstruction`: "BUILD: Can't build that." below the ship's level - a Galleon wants
        /// shipbuilding 3 (`data/shipbuilding`). Nothing is spent, and the row is not marked.
        #[test]
        fn a_shipbuilder_below_the_ships_level_builds_nothing() {
            let builder =
                DRONES.replace("shipbuilding [SHIP] 3 (180)", "shipbuilding [SHIP] 2 (90)");
            let response = preview_over(&coast(&builder, ""), "unit 900\nBUILD Galleon\n");
            assert!(
                response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .all(|unit| unit.uncounted.is_empty()
                        && unit.new_ship.is_none()
                        && unit.built.is_empty()),
                "{:?}",
                response.regions
            );
        }

        /// `ShipConstruction`: "BUILD: Don't have the required materials." - no wood to hand.
        #[test]
        fn a_new_ship_with_no_wood_to_hand_builds_nothing() {
            let report = coast(DRONES, "").replace("120 wood [WOOD]", "120 iron [IRON]");
            let response = preview_over(&report, "unit 900\nBUILD Longship\n");
            assert!(
                response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .all(|unit| unit.uncounted.is_empty()
                        && unit.new_ship.is_none()
                        && unit.built.is_empty()),
                "{:?}",
                response.regions
            );
        }

        /// `ProcessBuildOrder`: "BUILD: Can't build ship in non-coastal or lakeside region." A
        /// known refusal, so nothing is spent and the row is not marked.
        #[test]
        fn a_sailing_ship_inland_builds_nothing() {
            let report = coast(DRONES, "").replace(
                "  North : ocean (1,0) in Atlantis Ocean.",
                "  North : forest (1,0) in Nowhere.",
            );
            let response = preview_over(&report, "unit 900\nBUILD Longship\n");
            assert!(
                response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .all(|unit| unit.uncounted.is_empty()
                        && unit.new_ship.is_none()
                        && unit.built.is_empty()),
                "{:?}",
                response.regions
            );
        }

        /// `data/shipbuilding` 5: an Airship takes two materials, whose split the rules do not
        /// state - the order stays "cannot be counted", as it was.
        #[test]
        fn a_new_airship_stays_uncounted() {
            let builder =
                DRONES.replace("shipbuilding [SHIP] 3 (180)", "shipbuilding [SHIP] 5 (900)");
            let response = preview_over(&coast(&builder, ""), "unit 900\nBUILD Airship\n");
            let drones = unit(&response, "900");
            assert_eq!(drones.uncounted.len(), 1, "{:?}", drones.uncounted);
            assert_eq!(drones.new_ship, None);
        }

        /// `ProcessBuildOrder` continues an unfinished ship the founder already holds, which this
        /// bead leaves as it was: "cannot be counted".
        #[test]
        fn a_new_ship_founded_by_a_unit_carrying_an_unfinished_one_stays_uncounted() {
            let builder = DRONES.replace(
                "10 goblins [GBLN].",
                "10 goblins [GBLN], unfinished Galleon [GALL] (needs 40).",
            );
            let response = preview_over(&coast(&builder, ""), "unit 900\nBUILD Longship\n");
            let drones = unit(&response, "900");
            assert_eq!(drones.uncounted.len(), 1, "{:?}", drones.uncounted);
            assert_eq!(drones.new_ship, None);
        }

        /// The engine's fleet flies only when every hull does (`../Atlantis/object.cpp`
        /// `Object::FleetCapacity`: "Fleets are assumed to be flying, at least until we find any
        /// non-flying vessels in them"), and `CreateShip` compares the new ship against that. So a
        /// Longship joins a fleet of a Longship and a Balloon, and a Balloon does not.
        #[test]
        fn a_mixed_fleet_takes_a_sailing_ship_and_not_a_flying_one() {
            let mixed = "+ Ship [250] : Fleet, 1 Longship, 1 Balloon.";
            assert_eq!(
                outcome(mixed, "unit 900\nBUILD Longship\n"),
                (Some(NewShipOutcome::JoinsFleet), vec![])
            );
            let builder = format!("  {DRONES}")
                .replace("shipbuilding [SHIP] 3 (180)", "shipbuilding [SHIP] 4 (300)")
                .replace(
                    "10 goblins [GBLN].",
                    "10 goblins [GBLN], 20 floater hides [FLOA].",
                );
            let response = preview_over(&coast(&builder, mixed), "unit 900\nBUILD Balloon\n");
            assert_eq!(
                unit(&response, "900")
                    .new_ship
                    .as_ref()
                    .map(|ship| ship.outcome),
                Some(NewShipOutcome::NewFleet)
            );
        }

        const HELPER: &str = "* Helper (902), Foo (1), behind, 4 goblins [GBLN], 10 wood [WOOD]. \
             Weight: 140. Capacity: 0/0/60/0. Skills: shipbuilding [SHIP] 3 (180).";

        /// `RunBuildShipOrder`'s `maxbuild < 1` branch: helpers that laid all the work leave the
        /// founder only "the finishing touches", and `CreateShip` runs whatever the founder's own
        /// level - so a founder below it still ends the month aboard the new ship. The helper's
        /// 12 units of work cover the Longship's 10.
        #[test]
        fn a_founder_below_the_level_boards_the_ship_its_helpers_finish() {
            let builder =
                DRONES.replace("shipbuilding [SHIP] 3 (180)", "shipbuilding [SHIP] 0 (0)");
            for orders in [
                "unit 900\nBUILD Longship\nunit 902\nBUILD HELP 900\n",
                "unit 902\nBUILD HELP 900\nunit 900\nBUILD Longship\n",
            ] {
                let response = preview_over(&coast(&builder, HELPER), orders);
                let drones = unit(&response, "900");
                assert!(drones.built.is_empty(), "{orders}: {:?}", drones.built);
                assert_eq!(
                    drones.new_ship.as_ref().map(|ship| ship.outcome),
                    Some(NewShipOutcome::NewFleet),
                    "{orders}"
                );
            }
        }

        /// The same, with the helpers' work short of the Galleon's 75: the founder holds it
        /// unfinished, though it laid none of the work itself.
        #[test]
        fn a_founder_below_the_level_holds_the_ship_its_helpers_begin() {
            let builder =
                DRONES.replace("shipbuilding [SHIP] 3 (180)", "shipbuilding [SHIP] 0 (0)");
            let response = preview_over(
                &coast(&builder, HELPER),
                "unit 900\nBUILD Galleon\nunit 902\nBUILD HELP 900\n",
            );
            let drones = unit(&response, "900");
            assert_eq!(holds(drones, "GALL"), Some(1), "{:?}", drones.unit.items);
            assert_eq!(
                drones.new_ship.as_ref().map(|ship| ship.outcome),
                Some(NewShipOutcome::Unfinished)
            );
        }

        /// A helper walked after the founder whose skills this month's gifts leave unknowable
        /// leaves how much work the ship got unknown: the founder's row says it cannot be counted
        /// rather than silently showing no ship.
        #[test]
        fn a_doubted_helper_leaves_the_founders_ship_uncounted() {
            let builder =
                DRONES.replace("10 goblins [GBLN].", "10 goblins [GBLN], 75 wood [WOOD].");
            // The founder first in the report, so the walk prices it before the helper doubts.
            let report =
                coast(&format!("{builder}\n{HELPER}"), "").replace("behind, sharing,", "behind,");
            let response = preview_over(
                &report,
                "unit 900\nBUILD Galleon\nunit 902\nTAKE FROM 999 5 GBLN\nBUILD HELP 900\n",
            );
            let drones = unit(&response, "900");
            assert_eq!(drones.new_ship, None);
            assert_eq!(
                drones.uncounted,
                vec!["BUILD Galleon".to_string()],
                "{:?}",
                drones.uncounted
            );
        }
    }

    /// The catalogue calls a leader "leader"; the report calls eight of them "leaders" and tags
    /// them `LEAD`. All three are legal spellings and only this one moved nothing (`ah-vcp8.1`).
    #[test]
    fn a_gift_written_with_the_catalogues_own_name_empties_the_unit() {
        let response = preview_over(&report_with_leaders(), "unit 900\nGIVE 901 ALL LEADER\n");
        let giver = row(&response, "1:1,1", "900").expect("the giver's row is previewed");

        assert_eq!(giver.unit.men, 0, "every leader left this unit");
    }

    /// `ah-qct4`. `rules/sequenceofevents` settles "Give orders. GIVE and TAKE orders are
    /// processed." nine phases before "Primary PRODUCE orders ... are processed", so the men who
    /// work this month and the materials they work with are the ones the month's gifts leave
    /// behind - not the ones the report printed.
    mod production_after_a_gift {
        use super::*;

        fn preview_gift(orders: &str) -> OrdersPreviewResponse {
            preview_over(
                &report_with_a_smith_and_a_neighbour(),
                &format!("unit 900\n{orders}\n"),
            )
        }

        fn giver(response: &OrdersPreviewResponse) -> &UnitPreview {
            row(response, "1:1,1", "900").expect("the giver's row is previewed")
        }

        fn held(unit: &UnitPreview, tag: &str) -> i64 {
            unit.unit
                .items
                .iter()
                .find(|item| item.tag == tag)
                .map_or(0, |item| item.amount)
        }

        /// The report prints `8 orcs [ORC]`, so `ALL ORCS` is the first thing anyone would type -
        /// and until `item_spellings` folded case it resolved to nothing at all.
        #[test]
        fn an_upper_case_plural_gift_of_men_empties_the_unit() {
            let response = preview_gift("GIVE 901 ALL ORCS");
            let giver = giver(&response);

            assert_eq!(giver.unit.men, 0, "every orc left this unit");
            assert_eq!(held(giver, "ORC"), 0, "no orcs remain in the item list");
        }

        /// `rules/tableiteminfo` pays production in man-months - "The higher the skill of the unit,
        /// the more productive each man-month of work will be" - so a unit with no men left at
        /// PRODUCE time makes nothing, and its materials stay where they are.
        #[test]
        fn a_unit_that_gives_its_men_away_produces_nothing() {
            let response = preview_gift("GIVE 901 ALL MEN\nPRODUCE sword");
            let giver = giver(&response);

            assert!(
                giver.produced.is_empty(),
                "no men, no production: {:?}",
                giver.produced
            );
            assert_eq!(held(giver, "SWOR"), 0, "no phantom swords in the item list");
            assert_eq!(held(giver, "IRON"), 20, "the iron was never spent");
        }

        /// Half the men leave, so half the month's work does.
        #[test]
        fn a_unit_that_gives_half_its_men_away_produces_half() {
            let response = preview_gift("GIVE 901 4 ORC\nPRODUCE sword");

            assert_eq!(
                giver(&response).produced,
                vec![ProducedItem {
                    amount: 4,
                    tag: "SWOR".to_string(),
                }]
            );
        }

        /// `rules/tableiteminfo`: "Producing items will always produce as many items as during a
        /// month up to the limit of the supplies carried by the producing unit" - and a unit that
        /// gave its supplies away in the Give phase carries none.
        #[test]
        fn a_unit_that_gives_its_materials_away_produces_nothing() {
            let response = preview_gift("GIVE 901 ALL IRON\nPRODUCE sword");
            let giver = giver(&response);

            assert!(
                giver.produced.is_empty(),
                "no iron, no swords: {:?}",
                giver.produced
            );
            assert_eq!(giver.unit.men, 8, "the men are all still here");
        }

        /// Fifteen of the twenty iron leave, so five swords are all the month can make.
        #[test]
        fn a_unit_that_gives_some_materials_away_produces_what_is_left() {
            let response = preview_gift("GIVE 901 15 IRON\nPRODUCE sword");

            assert_eq!(
                giver(&response).produced,
                vec![ProducedItem {
                    amount: 5,
                    tag: "SWOR".to_string(),
                }]
            );
        }

        /// The regression that must not move: giving away the *goods* changes nothing about the
        /// month's run, because the swords leave in the Give phase and the new ones are made in
        /// the last one.
        #[test]
        fn a_gift_of_the_goods_it_makes_leaves_this_months_production_behind() {
            let report = report_with_a_smith_and_a_neighbour().replace(
                "8 orcs [ORC], 20 iron [IRON]",
                "8 orcs [ORC], 20 iron [IRON], 5 swords [SWOR]",
            );
            let response = preview_over(&report, "unit 900\nGIVE 901 ALL SWOR\nPRODUCE sword\n");

            assert_eq!(
                held(giver(&response), "SWOR"),
                8,
                "the month's eight swords stay with the giver"
            );
            assert_eq!(
                held(
                    row(&response, "1:1,1", "901").expect("the receiver's row is previewed"),
                    "SWOR"
                ),
                5,
                "the five it already had are what the receiver gets"
            );
        }
    }

    /// `ah-bxgs`. `TRANSPORT`/`DISTRIBUTE` moves goods between units that need not share a hex,
    /// routed through quartermasters, resolved after everything else `rules/sequenceofevents`
    /// runs first.
    mod transport {
        use super::*;

        fn sender_row(response: &OrdersPreviewResponse) -> &UnitPreview {
            row(response, "1:1,1", "5530").expect("the sender's row is previewed")
        }

        fn receiver_row(response: &OrdersPreviewResponse) -> Option<&UnitPreview> {
            row(response, "1:2,2", "6857")
        }

        #[test]
        fn a_transport_moves_goods_across_hexes() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 6857 30 STON\n");

            let sender = sender_row(&response);
            let sent_stone = sender
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map(|item| item.amount);
            assert_eq!(sent_stone, Some(10), "40 held, 30 sent, 10 left");
            assert!(sender.changes.iter().any(|change| change.field == "items"));

            let receiver = receiver_row(&response).expect("the receiver is previewed");
            let held_stone = receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map(|item| item.amount);
            assert_eq!(held_stone, Some(45), "15 held, 30 arrived");
            assert!(receiver
                .changes
                .iter()
                .any(|change| change.field == "items"));
        }

        /// `ah-rgkk.3.1`, increment 5. A transport is an item change on both ends, and it is the
        /// month's last item phase (`rules/sequenceofevents`), so it comes last.
        #[test]
        fn a_transport_reaches_both_units_as_an_item_change() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 6857 30 STON\n");

            let sender = sender_row(&response);
            let sent = sender
                .item_changes
                .iter()
                .find(|change| change.tag == "STON")
                .expect("the sender records what left");
            assert_eq!(sent.cause, ItemChangeCause::TransportedOut);
            assert_eq!(sent.delta, -30);
            assert_eq!(
                sent.other.as_ref().map(|other| other.unit_id.as_str()),
                Some("6857")
            );

            let receiver = receiver_row(&response).expect("the receiver is previewed");
            let arrived = receiver
                .item_changes
                .iter()
                .find(|change| change.tag == "STON")
                .expect("the receiver records what arrived");
            assert_eq!(arrived.cause, ItemChangeCause::TransportedIn);
            assert_eq!(arrived.delta, 30);
            assert_eq!(
                arrived.other.as_ref().map(|other| other.unit_id.as_str()),
                Some("5530")
            );
        }

        /// `ah-rgkk.3.1`, increment 5. A refused line moves nothing, so it explains nothing here -
        /// `transport_sent` already speaks for it (`ah-64wm`).
        #[test]
        fn a_refused_transport_records_no_item_change() {
            let response = two_hex_preview("unit 6857\nTRANSPORT 5531 1 LEAD\n");

            let unit = row(&response, "1:2,2", "6857").expect("the refusal is still reported");
            assert!(unit.item_changes.is_empty(), "{:?}", unit.item_changes);
        }

        #[test]
        fn a_transport_within_one_hex_moves_goods_too() {
            // `5531` opens the Caravanserai in the sender's own hex, so this is a full transport
            // that never crosses an exit.
            let response = two_hex_preview("unit 5530\nTRANSPORT 5531 5 FUR\n");

            let sender = only_unit_by_id(&response, "5530");
            let fur = sender
                .unit
                .items
                .iter()
                .find(|item| item.tag == "FUR")
                .map(|item| item.amount);
            assert_eq!(fur, None, "5 held, 5 sent");

            let receiver = only_unit_by_id(&response, "5531");
            let fur = receiver
                .unit
                .items
                .iter()
                .find(|item| item.tag == "FUR")
                .map(|item| item.amount);
            assert_eq!(fur, Some(5), "0 held, 5 arrived, within the same hex");
        }

        /// `rules/transport` calls DISTRIBUTE a synonym of TRANSPORT, but `CheckTransportOrders`
        /// (`../Atlantis/runorders.cpp`) asks a DISTRIBUTE's issuer for the quartermaster skill and
        /// refuses one from Sender, who has none, whoever the target is (`ah-lis2`).
        #[test]
        fn a_distribute_from_a_unit_that_is_no_quartermaster_moves_nothing() {
            let response = two_hex_preview("unit 5530\nDISTRIBUTE 6857 30 STON\n");

            let sender = sender_row(&response);
            assert_eq!(held(sender, "STON"), Some(40), "the stone stays");
            assert!(sender.transport_sent.is_empty());
            assert_eq!(
                sender
                    .transport_target_issues
                    .iter()
                    .map(|issue| (issue.to.as_str(), issue.reason, issue.distribute))
                    .collect::<Vec<_>>(),
                vec![("6857", TransportTargetReason::SenderNotQuartermaster, true)]
            );
            assert!(
                receiver_row(&response).is_none_or(|receiver| held(receiver, "STON") == Some(15)),
                "nothing arrives"
            );
        }

        #[test]
        fn the_game_will_not_transport_a_mount_so_it_stays_put() {
            let response =
                two_hex_preview("unit 5530\nTRANSPORT 6857 30 STON\nTRANSPORT 6857 2 HORS\n");

            let sender = sender_row(&response);
            let horses = sender
                .unit
                .items
                .iter()
                .find(|item| item.tag == "HORS")
                .map(|item| item.amount);
            assert_eq!(
                horses,
                Some(2),
                "the horses stay: the game will not carry them"
            );

            assert_eq!(
                sender.transport_sent,
                vec![
                    TransportSent {
                        amount: 30,
                        tag: "STON".to_string(),
                        to: "6857".to_string(),
                        to_unshown: false,
                        refused: false,
                        order_index: 0,
                    },
                    TransportSent {
                        amount: 0,
                        tag: "HORS".to_string(),
                        to: String::new(),
                        to_unshown: false,
                        refused: true,
                        order_index: 1,
                    },
                ]
            );
        }

        #[test]
        fn a_transport_of_men_moves_nothing_and_leaves_the_headcount_alone() {
            // `5531` is an eligible target, so nothing but the item class can refuse this.
            let response = two_hex_preview("unit 6857\nTRANSPORT 5531 1 LEAD\n");

            // The row is still previewed (the refusal itself is news), but nothing about the
            // unit's items or headcount changed - `can_be_transported` refuses every `MAN` tag,
            // so `apply_transports` never touches `unit.men`, `men_by_race` or `skills`.
            let unit = row(&response, "1:2,2", "6857").expect("the refusal is still reported");
            assert_eq!(unit.unit.men, 1);
            assert!(unit.changes.iter().all(|change| change.field != "items"));
            assert!(unit.changes.iter().all(|change| change.field != "men"));
            assert_eq!(
                unit.transport_sent,
                vec![TransportSent {
                    amount: 0,
                    tag: "LEAD".to_string(),
                    to: String::new(),
                    to_unshown: false,
                    refused: true,
                    order_index: 0,
                }]
            );
        }

        #[test]
        fn a_refusal_of_goods_the_unit_holds_none_of_says_what_the_warning_says() {
            let orders = "unit 6857\nTRANSPORT 5530 2 HORS\n";
            let response = two_hex_preview(orders);

            // `6857` holds no horses, so nothing moves - but the order's warning still reports
            // the refusal, and the hover says it alike (`ah-19f7`, "hover matches every
            // refusal").
            let sender = row(&response, "1:2,2", "6857").expect("the refusal is reported");
            assert!(sender.transport_sent.is_empty());
            let said: Vec<String> = sender
                .transport_target_issues
                .iter()
                .map(|issue| issue.sentence.clone())
                .collect();
            assert_eq!(
                said,
                vec!["Unit 5530 is not a quartermaster, so this TRANSPORT moves nothing."]
            );
            let problems: Vec<String> = super::super::super::semantics::check_turn(
                &ReportCache::new().classified(&report_across_two_hexes(), RULESET),
                orders,
                Some(&Ruleset::from_json(RULESET).expect("the ruleset loads")),
                super::super::super::semantics::CheckOptions::default(),
            )
            .into_iter()
            .filter(|finding| {
                finding.code == super::super::super::semantics::codes::TRANSPORT_TARGET_REFUSED
            })
            .map(|finding| finding.message)
            .collect();
            assert_eq!(said, problems);
        }

        #[test]
        fn a_sale_takes_its_goods_before_a_transport_can() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 6857 30 STON\nSELL 40 STON\n");

            let sender = sender_row(&response);
            let stone = sender
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map(|item| item.amount);
            assert_eq!(
                stone, None,
                "the sale took all 40 before transport could run"
            );
            assert!(
                sender.transport_sent.is_empty(),
                "transport had nothing left to send"
            );

            assert!(
                receiver_row(&response).is_none(),
                "the receiver gets nothing: the sale emptied the stock first"
            );
        }

        #[test]
        fn what_a_produce_makes_can_be_transported() {
            let response = preview_orders_for_remembered_report(
                &mut ReportCache::new(),
                RULESET,
                &report_with_a_smith_and_a_quartermaster(),
                "[]",
                "unit 900\nPRODUCE SWOR\nTRANSPORT 901 ALL SWOR\n",
            )
            .expect("the ruleset loads");

            let sender = only_unit_by_id(&response, "900");
            assert!(
                sender
                    .transport_sent
                    .iter()
                    .any(|sent| sent.tag == "SWOR" && sent.amount > 0),
                "what PRODUCE made this month is there to be sent"
            );
        }

        #[test]
        fn more_ordered_away_than_the_unit_holds_sends_what_is_there() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 6857 90 STON\n");

            let sender = sender_row(&response);
            let stone = sender
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map(|item| item.amount);
            assert_eq!(stone, None, "all 40 emptied");
            assert_eq!(
                sender.transport_sent,
                vec![TransportSent {
                    amount: 40,
                    tag: "STON".to_string(),
                    to: "6857".to_string(),
                    to_unshown: false,
                    refused: false,
                    order_index: 0,
                }]
            );
        }

        /// What the sender still holds of one tag, or `None` once its stock is gone.
        fn held(unit: &UnitPreview, tag: &str) -> Option<i64> {
            unit.unit
                .items
                .iter()
                .find(|item| item.tag == tag)
                .map(|item| item.amount)
        }

        /// The sender's row after one order, asserted to have moved nothing at all.
        fn kept_everything(orders: &str) -> UnitPreview {
            let response = two_hex_preview(orders);
            let sender = sender_row(&response).clone();
            assert_eq!(held(&sender, "STON"), Some(40), "the stone stayed put");
            assert!(
                sender.transport_sent.is_empty(),
                "a refused target sends nothing"
            );
            sender
        }

        /// One target issue, for the tests whose order writes exactly one.
        fn only_issue(unit: &UnitPreview) -> &TransportTargetIssue {
            assert_eq!(
                unit.transport_target_issues.len(),
                1,
                "one target issue: {:?}",
                unit.transport_target_issues
            );
            &unit.transport_target_issues[0]
        }

        /// `ah-o9t1`: an `ALL` that finds nothing to move - the stock discarded first
        /// (`rules/give`: "If 0 is specified as the unit number, then the items are discarded."),
        /// or never held - is explained only where the order's warning explains it. A target
        /// whose eligibility the report does not show, or a foreign unit the month may still
        /// change, gets no warning, so the hover says nothing either.
        #[test]
        fn an_all_that_finds_nothing_says_nothing_of_an_unknown_or_unsettled_target() {
            for orders in [
                "unit 5530\nGIVE 0 ALL STON\nTRANSPORT 7004 ALL STON\n",
                "unit 5530\nTRANSPORT 7004 ALL WOOD\n",
                "unit 5530\nGIVE 0 ALL STON\nTRANSPORT 7001 ALL STON\n",
                "unit 5530\nTRANSPORT 7001 ALL WOOD\n",
                // `ah-19f7`: an exact amount the sender holds none of, and a name nothing knows.
                "unit 5530\nGIVE 0 ALL STON\nTRANSPORT 7004 5 STON\n",
                "unit 5530\nGIVE 0 ALL STON\nTRANSPORT 7001 5 STON\n",
                "unit 5530\nTRANSPORT 7004 ALL FOOBAR\n",
                "unit 5530\nTRANSPORT 7001 5 FOOBAR\n",
            ] {
                let response = two_hex_preview(orders);
                // A unit with nothing to show has no row at all, which says nothing too.
                let said: Vec<String> = row(&response, "1:1,1", "5530")
                    .map(|sender| {
                        assert!(sender.transport_sent.is_empty(), "{orders}");
                        sender
                            .transport_target_issues
                            .iter()
                            .map(|issue| issue.sentence.clone())
                            .collect()
                    })
                    .unwrap_or_default();
                assert!(said.is_empty(), "{orders}: {said:?}");
            }
        }

        // A quartermaster owning a Caravanserai may DISTRIBUTE to any unit within two hexes:
        // `CheckTransportOrders` (`../Atlantis/runorders.cpp`) never asks a DISTRIBUTE's target
        // about skill or structure. A TRANSPORT's target it always asks, whoever sends it, so the
        // same shipment as a TRANSPORT stays with the quartermaster (`ah-1d3i`).
        #[test]
        fn an_own_ordinary_target_receives_goods_a_quartermaster_distributes() {
            let response = two_hex_preview("unit 6857\nTRANSPORT 5530 5 STON\n");
            let refused = row(&response, "1:2,2", "6857").expect("the sender is shown");
            assert_eq!(
                held(refused, "STON"),
                Some(15),
                "the stone stayed with 6857"
            );
            assert_eq!(
                only_issue(refused).reason,
                TransportTargetReason::NotQuartermaster
            );
            // The same line as a DISTRIBUTE delivers, so the refusal says so (`ah-7j90`).
            assert!(only_issue(refused).distribute_delivers);
            assert!(
                row(&response, "1:1,1", "5530").is_none(),
                "nothing arrived at 5530, so its row is unchanged"
            );

            let response = two_hex_preview("unit 6857\nDISTRIBUTE 5530 5 STON\n");

            let sender = row(&response, "1:2,2", "6857").expect("the sender is shown");
            assert_eq!(held(sender, "STON"), Some(10), "five left 6857");
            assert!(sender.transport_target_issues.is_empty());
            let receiver = row(&response, "1:1,1", "5530").expect("the receiver is shown");
            assert_eq!(held(receiver, "STON"), Some(45), "five arrived at 5530");
        }

        /// `ah-4kcg`: the refusal above is New Origins' engine alone. `newage trident
        /// rules/economy_transport` reads "Quartermasters may also TRANSPORT items to any unit
        /// within 2 hexes" (and `newage arcanum`'s page the same), and the navigator ruled the New
        /// Age worlds behave as written: the same TRANSPORT moves the stone and the item preview
        /// raises no issue.
        #[test]
        fn a_quartermasters_transport_to_an_ordinary_unit_goes_in_the_new_age_worlds() {
            for (world, json) in [
                (
                    "Trident",
                    atlantis_hud_fixtures::NEWAGE_TRIDENT_RULESET_JSON,
                ),
                (
                    "Arcanum",
                    atlantis_hud_fixtures::NEWAGE_ARCANUM_RULESET_JSON,
                ),
            ] {
                let response = preview_orders_for_remembered_report(
                    &mut ReportCache::new(),
                    json,
                    &report_across_two_hexes(),
                    "[]",
                    "unit 6857\nTRANSPORT 5530 5 STON\n",
                )
                .expect("the New Age ruleset loads");

                let sender = row(&response, "1:2,2", "6857").expect("the sender is shown");
                assert_eq!(held(sender, "STON"), Some(10), "{world}: five left 6857");
                assert!(sender.transport_target_issues.is_empty(), "{world}");
                let receiver = row(&response, "1:1,1", "5530").expect("the receiver is shown");
                assert_eq!(
                    held(receiver, "STON"),
                    Some(45),
                    "{world}: five arrived at 5530"
                );
            }
        }

        /// `ah-iidht`: an exact TRANSPORT is cut to, and spent from, `Unit::GetSharedNum` - the
        /// sender's own stock and every sharing faction-mate's in the region - with
        /// `Unit::ConsumeShared` drawing what the sender lacks on the sharers (../Atlantis
        /// `runorders.cpp`, `RunTransportOrders`; `rules/share`: a sharing unit shares its
        /// possessions "with any other unit of your faction that needs them"). So a quartermaster
        /// holding no picks beside a sharer holding ten ships five of them: the sharer's row lends
        /// them for the shipment, the quartermaster's draws them and sends them on, and the
        /// receiver ends the month with them.
        #[test]
        fn a_quartermasters_exact_transport_draws_what_it_lacks_on_a_sharer() {
            let report = report_across_two_hexes().replace(
                "  * Hauler (6858), Foo (1), leader [LEAD].",
                "  * Hauler (6858), Foo (1), sharing, leader [LEAD], 10 picks [PICK].",
            );
            assert!(
                report.contains("10 picks [PICK]"),
                "the fixture gained its sharer"
            );
            let response = trident_preview_over(&report, "unit 6857\nTRANSPORT 5530 5 PICK\n");

            let sharer = row(&response, "1:2,2", "6858")
                .expect("the sharer's row is previewed: its picks leave it");
            assert_eq!(
                held(sharer, "PICK"),
                Some(5),
                "five of the ten left the sharer"
            );
            let lent = sharer
                .item_changes
                .iter()
                .find(|change| change.tag == "PICK")
                .expect("the sharer's row says where its picks went");
            assert_eq!(lent.cause, ItemChangeCause::LentForTransport);
            assert_eq!(lent.delta, -5);
            assert_eq!(
                lent.borrower.as_ref().map(|party| party.unit_id.as_str()),
                Some("6857"),
                "lent for the quartermaster's TRANSPORT"
            );
            assert_eq!(
                lent.other.as_ref().map(|party| party.unit_id.as_str()),
                Some("5530"),
                "to the shipment's receiver"
            );

            let sender = row(&response, "1:2,2", "6857").expect("the sender is shown");
            let picks: Vec<(ItemChangeCause, i64, Option<&str>)> = sender
                .item_changes
                .iter()
                .filter(|change| change.tag == "PICK")
                .map(|change| {
                    (
                        change.cause,
                        change.delta,
                        change.other.as_ref().map(|party| party.unit_id.as_str()),
                    )
                })
                .collect();
            assert_eq!(
                picks,
                vec![
                    (ItemChangeCause::DrawnFromSharer, 5, Some("6858")),
                    (ItemChangeCause::TransportedOut, -5, Some("5530")),
                ],
                "the picks pass through the quartermaster"
            );
            assert_eq!(
                held(sender, "PICK"),
                None,
                "the quartermaster still holds none"
            );
            assert!(sender.transport_target_issues.is_empty());

            let receiver = row(&response, "1:1,1", "5530").expect("the receiver is shown");
            assert_eq!(
                held(receiver, "PICK"),
                Some(5),
                "five picks arrived at 5530"
            );
        }

        /// `ah-iidht`: `Unit::ConsumeShared` spends the sender's own stock first, so a
        /// quartermaster holding two picks draws only three of an exact five on the sharer; and
        /// `ALL` ships the sender's own alone (`amt = u->items.GetNum`, ../Atlantis
        /// `runorders.cpp`), so it draws nothing.
        #[test]
        fn a_transport_spends_the_senders_own_stock_first_and_all_draws_on_nobody() {
            let report = report_across_two_hexes()
                .replace(
                    "  * Hauler (6858), Foo (1), leader [LEAD].",
                    "  * Hauler (6858), Foo (1), sharing, leader [LEAD], 10 picks [PICK].",
                )
                .replace(
                    "leader [LEAD], 15 stone [STON],",
                    "leader [LEAD], 15 stone [STON], 2 picks [PICK],",
                );
            assert!(
                report.contains("2 picks [PICK]"),
                "the sender gained its picks"
            );

            let exact = trident_preview_over(&report, "unit 6857\nTRANSPORT 5530 5 PICK\n");
            let sharer = row(&exact, "1:2,2", "6858").expect("the sharer lends");
            assert_eq!(held(sharer, "PICK"), Some(7), "three of the ten were lent");
            let sender = row(&exact, "1:2,2", "6857").expect("the sender is shown");
            assert_eq!(held(sender, "PICK"), None, "its own two went first");
            let receiver = row(&exact, "1:1,1", "5530").expect("the receiver is shown");
            assert_eq!(held(receiver, "PICK"), Some(5));

            let all = trident_preview_over(&report, "unit 6857\nTRANSPORT 5530 ALL PICK\n");
            assert!(
                row(&all, "1:2,2", "6858").is_none_or(|sharer| held(sharer, "PICK") == Some(10)),
                "ALL leaves the sharer's picks alone"
            );
            let receiver = row(&all, "1:1,1", "5530").expect("the receiver is shown");
            assert_eq!(held(receiver, "PICK"), Some(2), "only the sender's own two");
        }

        /// `ah-iidht` review, finding 1: `Unit::ConsumeShared` walks the sharers in turn, so a
        /// shortfall one sharer cannot cover is made up by the next - three picks from the porter
        /// listed first, the other two from the hauler.
        #[test]
        fn a_transport_draws_across_two_sharers_in_report_order() {
            let report = report_across_two_hexes()
                .replace(
                    "  * Hauler (6858), Foo (1), leader [LEAD].",
                    "  * Hauler (6858), Foo (1), sharing, leader [LEAD], 10 picks [PICK].",
                )
                .replace(
                    "+ Trade Post [1] : Caravanserai.",
                    "* Porter (6859), Foo (1), sharing, leader [LEAD], 3 picks [PICK]. \
                     Weight: 13. Capacity: 0/0/15/0.\n+ Trade Post [1] : Caravanserai.",
                );
            assert!(
                report.contains("Porter (6859)"),
                "the fixture gained its porter"
            );

            let response = trident_preview_over(&report, "unit 6857\nTRANSPORT 5530 5 PICK\n");
            let porter = row(&response, "1:2,2", "6859").expect("the porter lends");
            assert_eq!(held(porter, "PICK"), None, "all three of the porter's");
            let hauler = row(&response, "1:2,2", "6858").expect("the hauler lends");
            assert_eq!(held(hauler, "PICK"), Some(8), "and two of the hauler's");
            let receiver = row(&response, "1:1,1", "5530").expect("the receiver is shown");
            assert_eq!(held(receiver, "PICK"), Some(5));
        }

        /// `ah-iidht` review, finding 1: a sharer's goods move once in a phase like anybody's, so
        /// two senders drawing on one sharer in the same phase share its ten picks - the porter,
        /// higher on the report, takes its six, and the packer's six is cut to the four left
        /// (`rules/sequenceofevents`; `runorders.cpp`, `amt = u->GetSharedNum`).
        #[test]
        fn two_senders_drawing_on_one_sharer_share_what_it_holds() {
            let report = report_across_two_hexes()
                .replace(
                    "  * Hauler (6858), Foo (1), leader [LEAD].",
                    "  * Hauler (6858), Foo (1), sharing, leader [LEAD], 10 picks [PICK].",
                )
                .replace(
                    "+ Trade Post [1] : Caravanserai.",
                    "* Porter (6859), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n\
                     * Packer (6860), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n\
                     + Trade Post [1] : Caravanserai.",
                );
            assert!(
                report.contains("Packer (6860)"),
                "the fixture gained its senders"
            );

            let response = trident_preview_over(
                &report,
                "unit 6859\nTRANSPORT 6857 6 PICK\nunit 6860\nTRANSPORT 6857 6 PICK\n",
            );
            let hauler = row(&response, "1:2,2", "6858").expect("the hauler lends");
            assert_eq!(held(hauler, "PICK"), None, "all ten lent, none twice");
            let quartermaster = row(&response, "1:2,2", "6857").expect("the target is shown");
            assert_eq!(
                held(quartermaster, "PICK"),
                Some(10),
                "six and four arrived"
            );
            let packer = row(&response, "1:2,2", "6860").expect("the packer is shown");
            let sent: i64 = packer
                .item_changes
                .iter()
                .filter(|change| change.cause == ItemChangeCause::TransportedOut)
                .map(|change| -change.delta)
                .sum();
            assert_eq!(sent, 4, "the packer's six cut to the four left");
        }

        /// `ah-7j90`: a DISTRIBUTE carries only what the game transports (`rules/economy_transport`),
        /// so a refused TRANSPORT of goods it would not carry anyway says nothing of DISTRIBUTE.
        #[test]
        fn a_refused_transport_of_goods_no_shipment_carries_names_no_distribute() {
            let response = two_hex_preview("unit 6857\nTRANSPORT 5530 1 LEAD\n");
            let refused = row(&response, "1:2,2", "6857").expect("the sender is shown");
            let issue = only_issue(refused);
            assert_eq!(issue.reason, TransportTargetReason::NotQuartermaster);
            assert_eq!(
                issue.tag, "",
                "no claim about goods the game would not carry"
            );
            assert!(!issue.distribute_delivers);
        }

        #[test]
        fn a_quartermaster_distributes_goods_to_a_formed_unit() {
            let report = report_across_two_hexes()
                .replace(
                    "Hauler (6858), Foo (1), leader [LEAD]",
                    "Hauler (6858), Foo (1), 2 leaders [LEAD]",
                )
                .replace(
                    "Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 1 (30).",
                    "Capacity: 0/0/15/0.",
                );
            let response = preview_over(
                &report,
                "unit 6858\nGIVE NEW 1 1 LEAD\n\
                 unit 6857\nFORM 1\nEND\nDISTRIBUTE NEW 1 5 STON\n",
            );

            let sender = row(&response, "1:2,2", "6857").expect("the sender is shown");
            assert_eq!(held(sender, "STON"), Some(10), "five left 6857");
            let receiver = row(&response, "1:2,2", "new-1").expect("the formed unit is shown");
            assert_eq!(
                held(receiver, "STON"),
                Some(5),
                "five arrived at the formed unit"
            );
        }

        /// `ah-s79p`: one report, one order set, through both engines. Whether a formed unit may
        /// receive a quartermaster's DISTRIBUTE is decided once, by
        /// `transport::Shipping::judge_formed`; if that one place changes, the effects walk and the
        /// silver forecast both stop delivering here. A quartermaster owning a Caravanserai may
        /// DISTRIBUTE to any unit within two hexes (`CheckTransportOrders`, `ah-1d3i`).
        #[test]
        fn a_quartermaster_distributes_to_a_formed_unit_in_both_engines() {
            let report = report_across_two_hexes()
                .replace(
                    "Hauler (6858), Foo (1), leader [LEAD]",
                    "Hauler (6858), Foo (1), 2 leaders [LEAD]",
                )
                .replace(
                    "Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 1 (30).",
                    "Capacity: 0/0/15/0.",
                );
            let formed = "unit 6858\nGIVE NEW 1 1 LEAD\nunit 6857\nFORM 1\nEND\n";
            let distributed = format!("{formed}DISTRIBUTE NEW 1 200 SILV\n");

            // The effects walk: the silver arrives at the formed unit.
            let response = preview_over(&report, &distributed);
            let receiver = row(&response, "1:2,2", "new-1").expect("the formed unit is shown");
            assert_eq!(
                held(receiver, "SILV"),
                Some(200),
                "the effects walk delivers the silver to the formed unit"
            );

            // The silver forecast: the formed unit's month end grows by what was sent.
            let parsed = crate::report::parse_report_full(&report);
            let ruleset = Ruleset::from_json(RULESET).expect("the ruleset loads");
            let month_end = |orders: &str| {
                crate::orders::semantics::review_turn(
                    &parsed,
                    orders,
                    Some(&ruleset),
                    crate::orders::semantics::CheckOptions::default(),
                )
                .silver
                .into_iter()
                .find(|forecast| forecast.unit_id == "new-1")
                .expect("the formed unit is forecast")
                .at_month_end
            };
            assert_eq!(
                month_end(&distributed),
                month_end(formed).map(|silver| silver + 200),
                "the silver forecast credits the formed unit"
            );
        }

        /// `ah-s79p`: a formed unit given a quartermaster's man holds the skill, so it is judged as
        /// a quartermaster target - which `rules/economy_transport` requires to own a
        /// Caravanserai, and a unit formed this month owns none.
        #[test]
        fn a_formed_quartermaster_target_is_refused_as_owning_no_caravanserai() {
            let report = report_across_two_hexes().replace(
                "Hauler (6858), Foo (1), leader [LEAD]",
                "Hauler (6858), Foo (1), 2 leaders [LEAD]",
            );
            let response = preview_over(
                &report,
                "unit 6858\nGIVE NEW 1 1 LEAD\n\
                 unit 6857\nFORM 1\nEND\nDISTRIBUTE NEW 1 5 STON\n",
            );

            let sender = row(&response, "1:2,2", "6857").expect("the sender is shown");
            assert_eq!(held(sender, "STON"), Some(15), "the stone stayed put");
            assert_eq!(
                only_issue(sender).reason,
                TransportTargetReason::NotCaravanseraiOwner
            );
        }

        #[test]
        fn an_unformed_alias_does_not_shift_a_following_transport() {
            let response =
                two_hex_preview("unit 5530\nDISTRIBUTE NEW 5 10 STON\nTRANSPORT 6857 5 STON\n");

            let sender = sender_row(&response);
            assert_eq!(
                sender.transport_sent,
                vec![TransportSent {
                    amount: 5,
                    tag: "STON".to_string(),
                    to: "6857".to_string(),
                    to_unshown: false,
                    refused: false,
                    order_index: 0,
                }]
            );
        }

        // `rules/economy_transport`: "a quartermaster must be the owner of a structure which allows
        // transportation of items. The structures which allow this are: Caravanserai."
        #[test]
        fn an_own_quartermaster_owning_no_caravanserai_keeps_the_goods_here() {
            let sender = kept_everything("unit 5530\nTRANSPORT 5532 5 STON\n");

            assert_eq!(
                only_issue(&sender),
                &TransportTargetIssue {
                    to: "5532".to_string(),
                    amount: 5,
                    tag: "STON".to_string(),
                    reason: TransportTargetReason::NotCaravanseraiOwner,
                    order_index: 0,
                    reach: None,
                    to_unshown: false,
                    unsettled: false,
                    distribute: false,
                    distribute_delivers: false,
                    all: false,
                    sentence:
                        "Unit 5532 does not own a Caravanserai, so 5 STON stay with this unit."
                            .to_string(),
                    silver_working: None,
                }
            );
        }

        // `rules/world_structures`: the owner "is the first unit listed under the object". `6858`
        // is a quartermaster standing in the Caravanserai `6857` opened, and owns nothing.
        #[test]
        fn a_quartermaster_listed_after_the_owner_owns_no_caravanserai() {
            let sender = kept_everything("unit 5530\nTRANSPORT 6858 5 STON\n");

            assert_eq!(
                only_issue(&sender).reason,
                TransportTargetReason::NotCaravanseraiOwner
            );
        }

        // `CheckTransportOrders` refuses every DISTRIBUTE whose issuer owns no transport
        // structure, whatever the target ("DISTRIBUTE: Unit does not own transport structure.",
        // `../Atlantis/runorders.cpp`), and a TRANSPORT only beyond `LOCAL_TRANSPORT`. `6858` is
        // a quartermaster listed second in `6857`'s Caravanserai, and `6857` owns it (`ah-g4bz`).
        #[test]
        fn a_distribute_from_a_quartermaster_owning_no_caravanserai_keeps_the_goods_here() {
            let report = report_across_two_hexes().replace(
                "Hauler (6858), Foo (1), leader [LEAD].",
                "Hauler (6858), Foo (1), leader [LEAD], 20 stone [STON].",
            );

            let distributed = preview_over(&report, "unit 6858\nDISTRIBUTE 6857 5 STON\n");
            let hauler = row(&distributed, "1:2,2", "6858").expect("the sender is shown");
            assert_eq!(held(hauler, "STON"), Some(20), "the stone stayed put");
            assert!(
                hauler.transport_sent.is_empty(),
                "{:?}",
                hauler.transport_sent
            );
            assert_eq!(
                only_issue(hauler).reason,
                TransportTargetReason::SenderOwnsNoCaravanserai
            );

            // TRANSPORT is unchanged: the target is a quartermaster owning a Caravanserai.
            let transported = preview_over(&report, "unit 6858\nTRANSPORT 6857 5 STON\n");
            let hauler = row(&transported, "1:2,2", "6858").expect("the sender is shown");
            assert_eq!(held(hauler, "STON"), Some(15), "five left 6858");
            assert!(hauler.transport_target_issues.is_empty());
        }

        #[test]
        fn a_transport_to_a_unit_the_report_does_not_show_keeps_the_goods_here() {
            let sender = kept_everything("unit 5530\nTRANSPORT 99999 5 STON\n");

            assert_eq!(
                only_issue(&sender),
                &TransportTargetIssue {
                    to: "99999".to_string(),
                    amount: 5,
                    tag: "STON".to_string(),
                    reason: TransportTargetReason::EligibilityUnknown,
                    order_index: 0,
                    reach: None,
                    to_unshown: true,
                    unsettled: false,
                    distribute: false,
                    distribute_delivers: false,
                    all: false,
                    sentence: "Could not count 5 STON for unit 99999 because your report does not show whether it is an eligible transport target.".to_string(),
                    silver_working: None,
                }
            );
        }

        // Both an absent unit and a foreign Caravanserai owner whose skills are never disclosed are
        // `EligibilityUnknown`, and the SILVER working words the two apart (`ah-9qzs`): the issue
        // says which, as `TransportSent::to_unshown` already does for a shipment.
        #[test]
        fn a_target_issue_says_whether_the_report_shows_the_target() {
            let unshown = |orders: &str| only_issue(&kept_everything(orders)).to_unshown;

            assert!(unshown("unit 5530\nTRANSPORT 99999 5 STON\n"));
            // 7004 is shown, and reaches the interface as `EligibilityUnknown` exactly as 99999
            // does: the flag is all that tells the two apart.
            let shown = kept_everything("unit 5530\nTRANSPORT 7004 5 STON\n");
            assert_eq!(
                only_issue(&shown).reason,
                TransportTargetReason::EligibilityUnknown
            );
            assert!(!only_issue(&shown).to_unshown);
            assert!(!unshown("unit 5530\nTRANSPORT 7003 5 STON\n"));
            assert!(!unshown("unit 5530\nTRANSPORT 7001 5 STON\n"));
        }

        // `rules/com_attitudes` prints the attitudes we declare toward other factions, never
        // theirs toward us - and `rules/economy_transport` needs the target "at least FRIENDLY to
        // the unit which issues the order". Structurally eligible, and still unknowable.
        #[test]
        fn a_foreign_quartermaster_owning_a_caravanserai_is_unknowable() {
            let sender = kept_everything("unit 5530\nTRANSPORT 7003 5 STON\n");

            assert_eq!(
                only_issue(&sender),
                &TransportTargetIssue {
                    to: "7003".to_string(),
                    amount: 5,
                    tag: "STON".to_string(),
                    reason: TransportTargetReason::AcceptanceUnknown,
                    order_index: 0,
                    reach: None,
                    to_unshown: false,
                    unsettled: false,
                    distribute: false,
                    distribute_delivers: false,
                    all: false,
                    sentence: "Could not count 5 STON for unit 7003 because your report does not show whether its faction accepts transports from yours.".to_string(),
                    silver_working: None,
                }
            );
        }

        // `ah-kjjv`: a refusal of our own unit is settled only while nothing this month can make
        // it eligible. Ownership once ENTER, LEAVE, PROMOTE and movement have run is settled by
        // `transport::Shipping::read_owners` (`ah-1jl9`), so only what it cannot follow - a BUILD, or a
        // walk with no month end - leaves a refusal unsettled.
        #[test]
        fn a_refusal_this_months_orders_may_undo_is_marked_unsettled() {
            let settled = kept_everything("unit 5530\nTRANSPORT 5532 5 STON\n");
            assert_eq!(
                only_issue(&settled).reason,
                TransportTargetReason::NotCaravanseraiOwner
            );
            assert!(!only_issue(&settled).unsettled);

            // Entering the Waystation queues it behind Broker (5531), who still owns it
            // (`Unit::MoveUnit` appends, `Object::GetOwner` reads the first): settled.
            let enters = kept_everything("unit 5530\nTRANSPORT 5532 5 STON\nunit 5532\nENTER 1\n");
            assert_eq!(
                only_issue(&enters).reason,
                TransportTargetReason::NotCaravanseraiOwner
            );
            assert!(!only_issue(&enters).unsettled);

            // A BUILD may found a structure it ends the month owning.
            let builds = kept_everything(
                "unit 5530\nTRANSPORT 5532 5 STON\nunit 5532\nBUILD Caravanserai\n",
            );
            assert!(only_issue(&builds).unsettled);
        }

        // When the owner walks off, the next unit listed inside owns the Caravanserai by the time
        // the shipments run, so it receives (`rules/world_structures`, `ah-1jl9`).
        #[test]
        fn the_heir_to_a_caravanserai_its_owner_walks_off_receives() {
            let response =
                two_hex_preview("unit 5530\nTRANSPORT 6858 5 STON\nunit 6857\nMOVE NW\n");
            let sender = sender_row(&response);
            assert!(
                sender.transport_target_issues.is_empty(),
                "{:?}",
                sender.transport_target_issues
            );
            assert_eq!(held(sender, "STON"), Some(35));
        }

        // A foreign unit's skills are never disclosed, so an empty list is missing evidence rather
        // than proof that the owner is no quartermaster.
        #[test]
        fn a_foreign_caravanserai_owner_with_undisclosed_skills_is_unknowable() {
            let sender = kept_everything("unit 5530\nTRANSPORT 7004 5 STON\n");

            assert_eq!(
                only_issue(&sender).reason,
                TransportTargetReason::EligibilityUnknown
            );
        }

        // The structure the report draws is evidence, though: a foreign unit standing in no
        // Caravanserai owns none, whatever its skills turn out to be.
        #[test]
        fn a_foreign_unit_owning_no_caravanserai_is_refused_outright() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 7001 5 STON\n");

            let sender = sender_row(&response);
            assert_eq!(held(sender, "STON"), Some(40));
            assert!(sender.transport_sent.is_empty());
            assert_eq!(
                only_issue(sender),
                &TransportTargetIssue {
                    to: "7001".to_string(),
                    amount: 5,
                    tag: "STON".to_string(),
                    reason: TransportTargetReason::NotCaravanseraiOwner,
                    order_index: 0,
                    reach: None,
                    to_unshown: false,
                    unsettled: true,
                    distribute: false,
                    distribute_delivers: false,
                    all: false,
                    sentence: "Could not count 5 STON for unit 7001 because it does not own a Caravanserai now, but this month's orders may change that before TRANSPORT runs.".to_string(),
                    silver_working: None,
                }
            );
            // No row of ours gains anything: 7001 is not our unit.
            assert!(row(&response, "1:2,2", "7001").is_none());
        }

        /// `ah-7j90`: from a quartermaster owning a Caravanserai, the same refusal of a foreign unit
        /// owning none is one a DISTRIBUTE would deliver - if that faction accepts - and the issue
        /// carries the hint, unsettled since another faction's month is never ours to read.
        #[test]
        fn a_caravanserai_owners_refused_transport_to_a_foreign_unit_names_distribute() {
            let response = two_hex_preview("unit 6857\nTRANSPORT 7001 5 STON\n");
            let refused = row(&response, "1:2,2", "6857").expect("the sender is shown");
            let issue = only_issue(refused);
            assert_eq!(issue.reason, TransportTargetReason::NotCaravanseraiOwner);
            assert!(issue.unsettled);
            assert!(issue.distribute_delivers);
        }

        /// The two-hex report with one more Caravanserai in the mountain hex, owned by our Clerk
        /// (6859), who has no quartermaster skill (`ah-pi5b`).
        fn preview_with_an_unskilled_caravanserai_owner(orders: &str) -> OrdersPreviewResponse {
            let report = report_across_two_hexes().replace(
                "  - Camel Master (7004), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n",
                "  - Camel Master (7004), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n\
                 + Depot [4] : Caravanserai.\n  \
                 * Clerk (6859), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n",
            );
            assert!(report.contains("Clerk (6859)"), "the Clerk was added");
            preview_over(&report, orders)
        }

        /// `ah-pi5b`: ah-7j90's own-target "either way" hint is reachable after `ah-xbnu`. Our Clerk
        /// already owns a Caravanserai and studies the quartermaster skill, and `rules/transport`
        /// asks the target for exactly those two, while `rules/sequenceofevents` runs STUDY before
        /// TRANSPORT. So the refusal is unsettled, and the same line as DISTRIBUTE delivers.
        #[test]
        fn an_own_caravanserai_owner_studying_quartermaster_gets_the_either_way_hint() {
            let response = preview_with_an_unskilled_caravanserai_owner(
                "unit 6859\nSTUDY QUAM\nunit 6857\nTRANSPORT 6859 5 STON\n",
            );
            let refused = row(&response, "1:2,2", "6857").expect("the sender is shown");
            let issue = only_issue(refused);
            assert_eq!(issue.reason, TransportTargetReason::NotQuartermaster);
            assert!(
                issue.unsettled,
                "the Clerk's STUDY may make it a quartermaster"
            );
            assert!(issue.distribute_delivers);
        }

        /// `ah-pi5b`: the same Clerk without the STUDY is refused for certain, with the plain hint.
        #[test]
        fn an_own_caravanserai_owner_not_studying_gets_the_plain_hint() {
            let response =
                preview_with_an_unskilled_caravanserai_owner("unit 6857\nTRANSPORT 6859 5 STON\n");
            let refused = row(&response, "1:2,2", "6857").expect("the sender is shown");
            let issue = only_issue(refused);
            assert_eq!(issue.reason, TransportTargetReason::NotQuartermaster);
            assert!(
                !issue.unsettled,
                "nothing in the Clerk's month gives it the skill"
            );
            assert!(issue.distribute_delivers);
        }

        /// The target 7001 would refuse a TRANSPORT, but a DISTRIBUTE is refused for its sender
        /// before the target is asked anything (`ah-lis2`, `CheckTransportOrders`): Sender is no
        /// quartermaster, which its own month alone could change.
        #[test]
        fn a_distribute_is_refused_for_its_sender_before_its_target_is_asked() {
            let sender = kept_everything("unit 5530\nDISTRIBUTE 7001 5 STON\n");

            assert_eq!(
                only_issue(&sender),
                &TransportTargetIssue {
                    to: "7001".to_string(),
                    amount: 5,
                    tag: "STON".to_string(),
                    reason: TransportTargetReason::SenderNotQuartermaster,
                    order_index: 0,
                    reach: None,
                    to_unshown: false,
                    unsettled: false,
                    distribute: true,
                    distribute_delivers: false,
                    all: false,
                    sentence: "This unit is not a quartermaster, so 5 STON stay with this unit."
                        .to_string(),
                    silver_working: None,
                }
            );
        }

        // The target gate is an order-level one and runs first, so an order that fails both tests
        // is explained by its target alone - and, having no claim to make about goods the game
        // would not have carried anyway, names none.
        #[test]
        fn a_refused_target_explains_an_order_that_also_names_an_untransportable_item() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 7001 2 HORS\n");

            let sender = sender_row(&response);
            assert_eq!(held(sender, "HORS"), Some(2));
            assert!(
                sender.transport_sent.is_empty(),
                "the target reason replaces the item refusal rather than joining it"
            );
            assert_eq!(
                only_issue(sender),
                &TransportTargetIssue {
                    to: "7001".to_string(),
                    amount: 0,
                    tag: String::new(),
                    reason: TransportTargetReason::NotCaravanseraiOwner,
                    order_index: 0,
                    reach: None,
                    to_unshown: false,
                    unsettled: true,
                    distribute: false,
                    distribute_delivers: false,
                    all: false,
                    sentence: "Could not count this TRANSPORT for unit 7001 because it does not own a Caravanserai now, but this month's orders may change that before TRANSPORT runs.".to_string(),
                    silver_working: None,
                }
            );
        }

        #[test]
        fn a_refused_target_is_silent_when_the_sender_holds_none_of_it() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 99999 5 SWOR\n");

            // Nothing to retain and nothing to explain: 5530 holds no swords.
            assert!(row(&response, "1:1,1", "5530").is_none());
        }

        #[test]
        fn a_sent_order_and_a_refused_one_are_kept_in_document_order() {
            let response =
                two_hex_preview("unit 5530\nTRANSPORT 6857 30 STON\nTRANSPORT 7001 5 FUR\n");

            let sender = sender_row(&response);
            assert_eq!(held(sender, "STON"), Some(10), "30 of the 40 left");
            assert_eq!(held(sender, "FUR"), Some(5), "the fur stayed");
            assert_eq!(
                sender.transport_sent,
                vec![TransportSent {
                    amount: 30,
                    tag: "STON".to_string(),
                    to: "6857".to_string(),
                    to_unshown: false,
                    refused: false,
                    order_index: 0,
                }]
            );
            assert_eq!(
                sender.transport_target_issues,
                vec![TransportTargetIssue {
                    to: "7001".to_string(),
                    amount: 5,
                    tag: "FUR".to_string(),
                    reason: TransportTargetReason::NotCaravanseraiOwner,
                    order_index: 1,
                    reach: None,
                    to_unshown: false,
                    unsettled: true,
                    distribute: false,
                    distribute_delivers: false,
                    all: false,
                    sentence: "Could not count 5 FUR for unit 7001 because it does not own a Caravanserai now, but this month's orders may change that before TRANSPORT runs.".to_string(),
                    silver_working: None,
                }]
            );
        }

        // The two lists are halves of one document, so the counter has to survive a block whose
        // refused order comes *first* - the case a list-after-list hover would put backwards.
        #[test]
        fn a_refused_order_written_before_a_sent_one_keeps_its_place() {
            let response =
                two_hex_preview("unit 5530\nTRANSPORT 7001 5 FUR\nTRANSPORT 6857 30 STON\n");

            let sender = sender_row(&response);
            assert_eq!(
                sender.transport_target_issues,
                vec![TransportTargetIssue {
                    to: "7001".to_string(),
                    amount: 5,
                    tag: "FUR".to_string(),
                    reason: TransportTargetReason::NotCaravanseraiOwner,
                    order_index: 0,
                    reach: None,
                    to_unshown: false,
                    unsettled: true,
                    distribute: false,
                    distribute_delivers: false,
                    all: false,
                    sentence: "Could not count 5 FUR for unit 7001 because it does not own a Caravanserai now, but this month's orders may change that before TRANSPORT runs.".to_string(),
                    silver_working: None,
                }]
            );
            assert_eq!(
                sender.transport_sent,
                vec![TransportSent {
                    amount: 30,
                    tag: "STON".to_string(),
                    to: "6857".to_string(),
                    to_unshown: false,
                    refused: false,
                    order_index: 1,
                }]
            );
        }

        // One order selecting several tags writes several lines, all under its own index - so an
        // order after it still sorts after every one of them.
        #[test]
        fn every_line_one_order_writes_shares_that_order_s_place() {
            let response = two_hex_preview(
                "unit 5530\nTRANSPORT 6857 30 STON\nTRANSPORT 6857 2 HORS\nTRANSPORT 6857 5 FUR\n",
            );

            let sender = sender_row(&response);
            let places: Vec<(&str, i64)> = sender
                .transport_sent
                .iter()
                .map(|sent| (sent.tag.as_str(), sent.order_index))
                .collect();
            assert_eq!(
                places,
                vec![("STON", 0), ("HORS", 1), ("FUR", 2)],
                "each line carries the place of the order that wrote it"
            );
        }

        // A quartermaster sender splits its own orders across two phases - the eligible target is
        // a quartermaster (phase 2), the ineligible one is not (phase 3) - and the places still
        // read as the document wrote them. A counter kept per phase would call both the first
        // (`ah-64wm`, `ah-d0ku`).
        #[test]
        fn one_sender_s_places_survive_being_split_across_phases() {
            let response =
                two_hex_preview("unit 6857\nTRANSPORT 7001 5 STON\nTRANSPORT 5531 10 STON\n");

            let sender = only_unit_by_id(&response, "6857");
            assert_eq!(
                sender
                    .transport_target_issues
                    .iter()
                    .map(|issue| (issue.to.as_str(), issue.order_index))
                    .collect::<Vec<_>>(),
                vec![("7001", 0)],
                "the refused order keeps the place it was written in"
            );
            assert_eq!(
                sender
                    .transport_sent
                    .iter()
                    .map(|sent| (sent.to.as_str(), sent.order_index))
                    .collect::<Vec<_>>(),
                vec![("5531", 1)],
                "the order written after it sorts after it, though it settles a phase earlier"
            );
        }

        // A catalogue that names no quartermaster skill leaves nothing to resolve, so the report
        // was never asked whether the target holds it. That is missing evidence, not a missing
        // skill, and the interface must not state a catalogue fault as a fact about the player's
        // own units (`ah-64wm`, `ah-d0ku`).
        #[test]
        fn an_unresolvable_quartermaster_skill_is_missing_evidence() {
            let renamed = RULESET.replace("\"quartermaster\"", "\"quartermistress\"");
            let response = preview_orders_for_remembered_report(
                &mut ReportCache::new(),
                &renamed,
                &report_across_two_hexes(),
                "[]",
                "unit 6857\nTRANSPORT 5531 5 STON\n",
            )
            .expect("the ruleset loads");

            let sender = only_unit_by_id(&response, "6857");
            assert_eq!(
                sender
                    .transport_target_issues
                    .iter()
                    .map(|issue| issue.reason)
                    .collect::<Vec<_>>(),
                vec![TransportTargetReason::EligibilityUnknown],
                "a target eligible under a working catalogue is not called a non-quartermaster"
            );
        }

        // A hex remembered before `Structure.base_kind` existed reads it back empty, and the kind
        // before its first comma is the same answer the parser would have derived (`ah-64wm`).
        #[test]
        fn a_caravanserai_is_recognised_without_a_base_kind() {
            use crate::report::model::Structure;

            let remembered = Structure {
                kind: "Caravanserai, needs 40".to_string(),
                ..Structure::default()
            };
            assert!(crate::orders::transport::is_caravanserai(&remembered));

            let parsed = Structure {
                kind: "caravanserai".to_string(),
                base_kind: "caravanserai".to_string(),
                ..Structure::default()
            };
            assert!(
                crate::orders::transport::is_caravanserai(&parsed),
                "the kind is matched by word"
            );

            let other = Structure {
                kind: "Magical Citadel".to_string(),
                base_kind: "Magical Citadel".to_string(),
                ..Structure::default()
            };
            assert!(!crate::orders::transport::is_caravanserai(&other));
        }

        #[test]
        fn a_transport_to_nobody_in_particular_moves_nothing() {
            for orders in [
                "unit 5530\nTRANSPORT 0 30 STON\n",
                "unit 5530\nTRANSPORT NEW 1 30 STON\n",
                "unit 5530\nTRANSPORT FACTION 15 NEW 1 30 STON\n",
                "unit 5530\nTRANSPORT 5530 30 STON\n",
                "unit 5530\nTRANSPORT 6857 ALL WEAPONS\n",
            ] {
                let response = two_hex_preview(orders);
                let sender = row(&response, "1:1,1", "5530");
                let stone_untouched = sender.is_none_or(|unit| {
                    let stone = unit
                        .unit
                        .items
                        .iter()
                        .find(|item| item.tag == "STON")
                        .map(|item| item.amount);
                    stone == Some(40)
                        && unit.transport_sent.is_empty()
                        && unit.transport_target_issues.is_empty()
                });
                assert!(stone_untouched, "orders {orders:?} moved nothing");
            }
        }

        #[test]
        fn a_unit_whose_transports_net_to_nothing_is_still_sent() {
            // 6857 starts holding 15 stone, receives 30 more, then forwards the same 30 on -
            // ending exactly where the report found it.
            let response = two_hex_preview(
                "unit 5530\nTRANSPORT 6857 30 STON\nunit 6857\nTRANSPORT 5531 30 STON\n",
            );
            let receiver = receiver_row(&response).expect("6857 is still sent");
            assert!(
                receiver
                    .changes
                    .iter()
                    .all(|change| change.field != "items"),
                "30 arrived and 30 left again, netting to the reported 15 - no items change"
            );
            assert!(!receiver.transport_received.is_empty());
            assert!(!receiver.transport_sent.is_empty());
        }

        #[test]
        fn a_unit_whose_only_transport_was_refused_is_still_sent() {
            let response = two_hex_preview("unit 5530\nTRANSPORT 6857 1 HORS\n");
            let sender = sender_row(&response);
            assert!(sender.changes.iter().all(|change| change.field != "items"));
            assert_eq!(
                sender.transport_sent,
                vec![TransportSent {
                    amount: 0,
                    tag: "HORS".to_string(),
                    to: String::new(),
                    to_unshown: false,
                    refused: true,
                    order_index: 0,
                }]
            );
        }

        /// Four own units in one hex, so the chain is about the phases and not about range: an
        /// ordinary source and three quartermasters, each owning a Caravanserai. Every target has
        /// to be a quartermaster owning a transport structure for the goods to move at all
        /// (`rules/transport`, `ah-64wm`), so the phases are exercised with eligible targets
        /// throughout (`ah-d0ku`).
        fn quartermaster_chain_report() -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "* Source (900), Foo (1), leader [LEAD], 10 stone [STON]. Weight: 510. \
                 Capacity: 0/0/15/0.",
                "+ Post One [1] : Caravanserai.",
                // The two forwarding quartermasters hold silver: a hop between quartermasters is
                // priced, and one its month cannot pay for ships nothing (`ah-7ale.4`).
                "  * Quarterone (901), Foo (1), leader [LEAD], 100000 silver [SILV]. Weight: 10. \
                 Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 1 (30).",
                "+ Post Two [2] : Caravanserai.",
                "  * Quartertwo (902), Foo (1), leader [LEAD], 100000 silver [SILV]. Weight: 10. \
                 Capacity: 0/0/15/0. \
                 Skills: quartermaster [QUAM] 1 (30).",
                "+ Post Three [3] : Caravanserai.",
                "  * Destination (903), Foo (1), leader [LEAD]. Weight: 10. \
                 Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 1 (30).",
                "",
            ]
            .join("\n")
        }

        fn chain_preview(orders: &str) -> OrdersPreviewResponse {
            preview_orders_for_remembered_report(
                &mut ReportCache::new(),
                RULESET,
                &quartermaster_chain_report(),
                "[]",
                orders,
            )
            .expect("the ruleset loads")
        }

        fn stone_of(response: &OrdersPreviewResponse, unit_id: &str) -> i64 {
            only_unit_by_id(response, unit_id)
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map_or(0, |item| item.amount)
        }

        #[test]
        fn transports_settle_by_phase_rather_than_by_document_order() {
            // `rules/sequenceofevents`: non-quartermaster to quartermaster first, then
            // quartermaster to quartermaster - each phase run over every unit before the next
            // begins. The document is written in the opposite order on purpose: document order
            // must not decide where the goods end up (`ah-d0ku`).
            //
            // Every target here is a quartermaster owning a Caravanserai, so the fixture isolates
            // the sequence's first two transport phases.
            let response = chain_preview(
                "unit 902\nTRANSPORT 903 10 STON\n\
                 unit 901\nTRANSPORT 902 10 STON\n\
                 unit 900\nTRANSPORT 901 10 STON\n",
            );

            assert_eq!(stone_of(&response, "900"), 0, "the source sent everything");
            assert_eq!(
                stone_of(&response, "901"),
                0,
                "what arrived in the first phase left again in the second"
            );
            assert_eq!(
                stone_of(&response, "902"),
                10,
                "the second hop received in the phase its own line had already been resolved in"
            );
            assert!(
                response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .all(|unit| unit.unit.unit_id != "903"),
                "902 held nothing when the phase it sends in opened, so nothing reached 903"
            );
        }

        #[test]
        fn an_item_moves_only_once_in_a_transport_phase() {
            // "Items may move in each of the phases but only once in each phase". 901 receives in
            // phase 1 and forwards in phase 2, which is allowed; 902 receives in phase 2 and its
            // own phase-2 line therefore has nothing it may move (`ah-d0ku`).
            let response = chain_preview(
                "unit 900\nTRANSPORT 901 10 STON\n\
                 unit 901\nTRANSPORT 902 10 STON\n\
                 unit 902\nTRANSPORT 901 10 STON\n",
            );

            assert_eq!(
                stone_of(&response, "902"),
                10,
                "what arrived in this phase cannot leave again in the same phase"
            );
            assert_eq!(stone_of(&response, "900"), 0, "the source sent its stone");
        }

        #[test]
        fn transport_annotations_remain_in_document_order() {
            // The quartermaster-to-quartermaster line settles a phase before the line written
            // above it, and the annotations still read in the order the player wrote them: the
            // navigator chose document order for this column (`ah-d0ku`).
            let response = chain_preview(
                "unit 900\nTRANSPORT 901 10 STON\n\
                 unit 901\nTRANSPORT 903 4 STON\nTRANSPORT 902 6 STON\n",
            );

            let hop = only_unit_by_id(&response, "901");
            let targets: Vec<&str> = hop
                .transport_sent
                .iter()
                .map(|sent| sent.to.as_str())
                .collect();
            assert_eq!(targets, vec!["903", "902"], "document order is kept");
        }

        fn only_unit_by_id<'a>(
            response: &'a OrdersPreviewResponse,
            unit_id: &str,
        ) -> &'a UnitPreview {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == unit_id)
                .unwrap_or_else(|| panic!("unit {unit_id} is previewed"))
        }
    }

    /// `rules/sequenceofevents` runs GIVE and TAKE in one Give phase and processes units "in the
    /// order they appear on the report", so the preview settles them that way too - the same
    /// answer `semantics::apply_transfers` gives the Problems and SILVER columns beside it
    /// (`ah-3mwm`).
    mod report_ordered_transfers {
        use super::*;

        /// Three own units in report order - the source first, then the taker, then the unit the
        /// source gives to. The source holds exactly what the other two compete for.
        fn report_with_three() -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "* Source (900), Foo (1), 10 humans [HUMN], 10 swords [SWOR]. Weight: 150. \
                 Capacity: 0/0/150/0. Skills: lumberjack [LUMB] 3 (180).",
                "* Taker (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "* Recipient (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "",
            ]
            .join("\n")
        }

        /// The previewed row for `id`, wherever it sits in the response.
        fn row_of<'a>(response: &'a OrdersPreviewResponse, id: &str) -> &'a UnitPreview {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == id)
                .unwrap_or_else(|| panic!("unit {id} is previewed"))
        }

        /// `rules/form` puts a formed unit "in the same structure if any" as its former, and the
        /// engine appends it to that structure's units (`ProcessFormOrder`, `Unit::MoveUnit`), so
        /// a unit formed outside any structure gives before the units inside one in the Give
        /// phase's report order (`rules/sequenceofevents`) - not after every unit in the hex
        /// (`ah-qzxe`).
        #[test]
        fn a_unit_formed_outside_any_structure_gives_before_the_units_inside_one() {
            let report = report_with_a_former_outside_a_tower();
            let response = preview_over(
                &report,
                "unit 900\nGIVE NEW 1 10 SWOR\nFORM 1\nGIVE 901 ALL SWOR\nEND\n\
                 unit 901\nGIVE 902 ALL SWOR\n",
            );

            assert_eq!(amount_of(row_of(&response, "901"), "SWOR"), 0);
            assert_eq!(
                amount_of(row_of(&response, "902"), "SWOR"),
                10,
                "the formed unit's gift landed before the keeper gave everything on"
            );
        }

        /// A former outside any structure above a tower holding a keeper and a recipient.
        fn report_with_a_former_outside_a_tower() -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "* Former (900), Foo (1), leader [LEAD], 10 swords [SWOR]. Weight: 20. \
                 Capacity: 0/0/15/0.",
                "",
                "+ Tower [4] : Tower.",
                "  * Keeper (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "  * Recipient (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "",
            ]
            .join("\n")
        }

        /// A formed unit inherits its former's `SHARE` flag and stands at the end of its former's
        /// structure (`rules/form`), and `Unit::ConsumeShared` drains sharers in that order - so a
        /// sharer formed outside any structure lends a tower unit's overdrawn GIVE before the
        /// tower's own sharer (`ah-k1ue`).
        #[test]
        fn a_sharer_formed_outside_any_structure_lends_before_a_towers_sharer() {
            let report = [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "* Former (900), Foo (1), sharing, 2 leaders [LEAD], 5 swords [SWOR]. Weight: 25. \
                 Capacity: 0/0/30/0.",
                "",
                "+ Tower [4] : Tower.",
                "  * Sharer (901), Foo (1), sharing, leader [LEAD], 5 swords [SWOR]. Weight: 15. \
                 Capacity: 0/0/15/0.",
                "  * Giver (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "  * Recipient (903), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "",
            ]
            .join("\n");
            let response = preview_over(
                &report,
                // The leader keeps the formed unit from dissolving (`rules/form`).
                "unit 900\nGIVE NEW 1 1 LEAD\nGIVE NEW 1 5 SWOR\nFORM 1\nEND\n\
                 unit 902\nGIVE 903 5 SWOR\n",
            );

            // A unit nothing changed is not previewed, and holds what the report gave it.
            let sharer_left = response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == "901")
                .map_or(5, |row| amount_of(row, "SWOR"));
            assert_eq!(
                (amount_of(row_of(&response, "new-1"), "SWOR"), sharer_left),
                (0, 5),
                "the formed sharer lends the swords, the tower's keeps its own"
            );
        }

        /// A sharer above a borrower holding 4 swords, an own recipient, and another faction's
        /// unit standing in the hex. Every unit of the hex is `sharing`'s neighbour, so the
        /// borrower's overdrawn GIVE draws on the sharer (newage trident `rules/share`;
        /// `Unit::ConsumeShared`, `ah-0mch`).
        fn report_with_a_lender() -> String {
            [
                "Foo (1) Report",
                "",
                "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
                "",
                "Exits:",
                "  Southeast : plain (2,2) in Nowhere.",
                "",
                "* Sharer (900), Foo (1), sharing, leader [LEAD], 20 swords [SWOR], 100 silver \
                 [SILV]. Weight: 30. \
                 Capacity: 0/0/15/0.",
                "* Borrower (901), Foo (1), leader [LEAD], 4 swords [SWOR], 4 silver [SILV]. \
                 Weight: 14. \
                 Capacity: 0/0/15/0.",
                "* Recipient (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "- Stranger (7001), Bar (2), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
                "",
            ]
            .join("\n")
        }

        /// The sharer's changes of `tag` as `(cause, delta, receiver, borrower)`.
        fn loans(
            response: &OrdersPreviewResponse,
            tag: &str,
        ) -> Vec<(
            ItemChangeCause,
            i64,
            Option<ItemChangeParty>,
            Option<String>,
        )> {
            row_of(response, "900")
                .item_changes
                .iter()
                .filter(|change| change.tag == tag)
                .map(|change| {
                    (
                        change.cause,
                        change.delta,
                        change.other.clone(),
                        change.borrower.as_ref().map(|party| party.unit_id.clone()),
                    )
                })
                .collect()
        }

        /// Only what the borrower lacked is lent: it spends its own 4 first (`ah-49is`).
        #[test]
        fn a_partly_funded_give_lends_only_what_the_borrower_lacked() {
            let response = preview_over(&report_with_a_lender(), "unit 901\nGIVE 902 14 SWOR\n");

            assert_eq!(
                loans(&response, "SWOR"),
                [(
                    ItemChangeCause::LentForGive,
                    -10,
                    Some(ItemChangeParty {
                        unit_id: "902".to_string(),
                        name: Some("Recipient".to_string()),
                        formed_by: None,
                    }),
                    Some("901".to_string()),
                )]
            );
            let borrower: Vec<_> = row_of(&response, "901")
                .item_changes
                .iter()
                .map(|change| (change.cause, change.delta, change.borrower.clone()))
                .collect();
            assert_eq!(borrower, [(ItemChangeCause::GivenAway, -4, None)]);
        }

        /// A receiver the report never prints receives nothing, so nobody lends for the gift
        /// either (`ah-xaem`; it was a loan naming the number alone under `ah-49is`).
        #[test]
        fn a_give_to_an_unshown_unit_borrows_nothing() {
            let response = preview_over(&report_with_a_lender(), "unit 901\nGIVE 4840 14 SWOR\n");

            assert!(
                response
                    .regions
                    .iter()
                    .flat_map(|region| &region.units)
                    .all(|unit| unit.unit.unit_id != "900" && unit.unit.unit_id != "901"),
                "neither the lender nor the giver changes: {response:?}"
            );
        }

        /// Another faction's unit is not named as a receiver at all: the hover says "another
        /// faction" (`ah-49is`). Silver, because `rules/give` lets silver go to any unit, while
        /// other goods need a Friendly declaration no report shows.
        #[test]
        fn a_loan_for_a_give_to_a_foreign_unit_names_no_receiver() {
            let response = preview_over(&report_with_a_lender(), "unit 901\nGIVE 7001 14 SILV\n");

            assert_eq!(
                loans(&response, "SILV"),
                [(
                    ItemChangeCause::LentForGive,
                    -10,
                    None,
                    Some("901".to_string())
                )]
            );
        }

        /// The wire carries no `borrower` key on a change that has none, so the TypeScript's
        /// `borrower?:` is true of what is sent (`ah-49is`).
        #[test]
        fn a_change_without_a_borrower_writes_no_borrower_key() {
            let response = preview_over(&report_with_three(), "unit 900\nGIVE 902 4 SWOR\n");
            let wire = serde_json::to_value(&row_of(&response, "900").item_changes[0])
                .expect("an item change serialises");
            assert!(wire.get("borrower").is_none(), "{wire}");
        }

        /// `rules/sequenceofevents` processes FORM before LEAVE and ENTER, so an ENTER the former
        /// wrote above its FORM does not move where the formed unit stands (`ah-qzxe`).
        #[test]
        fn a_formers_enter_above_its_form_does_not_move_the_formed_unit_down_the_report() {
            let response = preview_over(
                &report_with_a_former_outside_a_tower(),
                "unit 900\nENTER 4\nGIVE NEW 1 10 SWOR\nFORM 1\nGIVE 901 ALL SWOR\nEND\n\
                 unit 901\nGIVE 902 ALL SWOR\n",
            );

            assert_eq!(amount_of(row_of(&response, "901"), "SWOR"), 0);
            assert_eq!(amount_of(row_of(&response, "902"), "SWOR"), 10);
        }

        /// A gift is one movement seen from two sides, so both rows carry it - `rules/give`.
        #[test]
        fn a_gift_reaches_both_units_as_an_item_change() {
            let response = preview_over(&report_with_three(), "unit 900\nGIVE 902 4 SWOR\n");

            let giver = row_of(&response, "900");
            assert_eq!(
                giver.item_changes,
                vec![ItemChange {
                    tag: "SWOR".to_string(),
                    name: "swords".to_string(),
                    delta: -4,
                    cause: ItemChangeCause::GivenAway,
                    line: Some(2),
                    unit_price: None,
                    other: Some(ItemChangeParty {
                        unit_id: "902".to_string(),
                        name: Some("Recipient".to_string()),
                        formed_by: None,
                    }),
                    borrower: None,
                    is_man: false,
                    plural: Some("swords".to_string()),
                }],
            );

            let recipient = row_of(&response, "902");
            assert_eq!(
                recipient.item_changes,
                vec![ItemChange {
                    tag: "SWOR".to_string(),
                    name: "swords".to_string(),
                    delta: 4,
                    cause: ItemChangeCause::WasGiven,
                    line: Some(2),
                    unit_price: None,
                    other: Some(ItemChangeParty {
                        unit_id: "900".to_string(),
                        name: Some("Source".to_string()),
                        formed_by: None,
                    }),
                    borrower: None,
                    is_man: false,
                    plural: Some("swords".to_string()),
                }],
            );
        }

        /// No transfer is priced: `rules/give` names no payment, and the market is a different
        /// phase of `rules/sequenceofevents`. The one invariant a reader cannot see from any
        /// single push site.
        #[test]
        fn no_transfer_change_carries_a_unit_price() {
            let response = preview_over(
                &report_with_market(),
                "unit 900\nBUY 2 HORS\nGIVE 901 3 SWOR\nunit 901\nTAKE FROM 900 2 FUR\n",
            );

            let transfer_causes = [
                ItemChangeCause::GivenAway,
                ItemChangeCause::WasGiven,
                ItemChangeCause::Took,
                ItemChangeCause::WasTakenFrom,
                ItemChangeCause::Discarded,
                ItemChangeCause::GiftReverted,
            ];
            let changes: Vec<_> = ["900", "901"]
                .iter()
                .flat_map(|id| row_of(&response, id).item_changes.clone())
                .collect();
            let seen: Vec<_> = transfer_causes
                .iter()
                .copied()
                .filter(|cause| changes.iter().any(|change| change.cause == *cause))
                .collect();
            assert_eq!(
                seen,
                vec![
                    ItemChangeCause::GivenAway,
                    ItemChangeCause::WasGiven,
                    ItemChangeCause::Took,
                    ItemChangeCause::WasTakenFrom,
                ],
                "exactly the four this fixture reaches, so one going missing is noticed: \
                 {changes:?}",
            );
            for change in &changes {
                if transfer_causes.contains(&change.cause) {
                    assert!(change.unit_price.is_none(), "{change:?}");
                } else if change.cause == ItemChangeCause::Bought {
                    assert!(change.unit_price.is_some(), "{change:?}");
                }
            }
        }

        /// `rules/give`: "If 0 is specified as the unit number, then the items are discarded."
        /// Nothing receives them, so this is not a gift to somebody unnamed.
        #[test]
        fn giving_to_unit_zero_records_a_discard_with_no_other_unit() {
            let response = preview_over(&report_with_three(), "unit 900\nGIVE 0 4 SWOR\n");

            let giver = row_of(&response, "900");
            assert_eq!(
                giver.item_changes,
                vec![ItemChange {
                    tag: "SWOR".to_string(),
                    name: "swords".to_string(),
                    delta: -4,
                    cause: ItemChangeCause::Discarded,
                    line: Some(2),
                    unit_price: None,
                    other: None,
                    borrower: None,
                    is_man: false,
                    plural: Some("swords".to_string()),
                }],
            );
        }

        /// Silver is the one item `rules/give` exempts from the factional rule, so this is the
        /// foreign gift that moves - and `GivenAway` with no other unit is what says so, which is
        /// why a discard is a cause of its own.
        #[test]
        fn giving_silver_to_another_factions_new_unit_names_no_other_unit() {
            let response = preview_over(
                &report_with_market(),
                "unit 900\nGIVE FACTION 14 NEW 2 3 SILV\n",
            );

            let giver = row_of(&response, "900");
            assert_eq!(
                giver.item_changes,
                vec![ItemChange {
                    tag: "SILV".to_string(),
                    name: "silver".to_string(),
                    delta: -3,
                    cause: ItemChangeCause::GivenAway,
                    line: Some(2),
                    unit_price: None,
                    other: None,
                    borrower: None,
                    is_man: false,
                    plural: Some("silver".to_string()),
                }],
            );
        }

        /// The change records what moved, not what was asked for: `tags_moved` clamps a gift to
        /// the stock the giver holds.
        #[test]
        fn a_gift_clamped_by_what_the_giver_holds_records_what_actually_moved() {
            let response = preview_over(&report_with_three(), "unit 900\nGIVE 902 99 SWOR\n");

            let giver = row_of(&response, "900");
            assert_eq!(
                giver
                    .item_changes
                    .iter()
                    .map(|change| (change.tag.as_str(), change.delta))
                    .collect::<Vec<_>>(),
                vec![("SWOR", -10)],
            );
        }

        /// `rules/give`'s `ALL [item class]` form is one order, so every tag it moves carries the
        /// one document line that ordered it.
        #[test]
        fn giving_a_whole_class_records_one_change_per_tag_on_one_line() {
            let response = preview_over(&report_with_three(), "unit 900\nGIVE 902 ALL ITEMS\n");

            let giver = row_of(&response, "900");
            assert_eq!(
                giver
                    .item_changes
                    .iter()
                    .map(|change| (change.tag.as_str(), change.delta, change.line))
                    .collect::<Vec<_>>(),
                vec![("HUMN", -10, Some(2)), ("SWOR", -10, Some(2))],
                "`rules/give`: ITEMS is the combination of every class, men included",
            );

            // The receiver's side of the same order, men included: moving a race tag also merges
            // skills and headcounts, and that branch must record the arrival like any other.
            let recipient = row_of(&response, "902");
            assert_eq!(
                recipient
                    .item_changes
                    .iter()
                    .map(|change| (change.tag.as_str(), change.delta, change.cause, change.line))
                    .collect::<Vec<_>>(),
                vec![
                    ("HUMN", 10, ItemChangeCause::WasGiven, Some(2)),
                    ("SWOR", 10, ItemChangeCause::WasGiven, Some(2)),
                ],
            );
        }

        /// `GIVE [unit] UNIT` moves no items at all (`rules/give` hands over the whole unit), and
        /// `uncounted` already tells the player so - this pins that it is not reported twice.
        #[test]
        fn giving_the_unit_itself_records_no_item_change() {
            let response = preview_over(
                &report_with_three(),
                "unit 900\nGIVE FACTION 14 NEW 2 UNIT\n",
            );

            // 901 is not previewed at all: nothing about it changed, which is the same answer.
            let giver = row_of(&response, "900");
            assert!(giver.item_changes.is_empty(), "{:?}", giver.item_changes);
            assert!(
                !giver.uncounted.is_empty(),
                "and the order still reaches the player through `uncounted`",
            );
        }

        /// `GiveVerdict::of` answers `NoTarget` for a unit the report never prints, as the engine
        /// finds no target and moves nothing (`ah-xaem`): the giver's row is not answered at all.
        #[test]
        fn a_gift_to_an_unshown_unit_records_no_item_change() {
            let response = preview_over(&report_with_three(), "unit 900\nGIVE 7777 4 SWOR\n");

            assert!(
                response
                    .regions
                    .iter()
                    .flat_map(|region| &region.units)
                    .all(|unit| unit.unit.unit_id != "900"),
                "{response:?}"
            );
        }

        /// `rules/take`: a TAKE is a GIVE with the direction reversed, so the same movement is
        /// seen from two sides - the taker took, the source was taken from.
        #[test]
        fn a_take_reaches_both_units_as_an_item_change() {
            let response = preview_over(&report_with_three(), "unit 901\nTAKE FROM 900 4 SWOR\n");

            let taker = row_of(&response, "901");
            assert_eq!(
                taker.item_changes,
                vec![ItemChange {
                    tag: "SWOR".to_string(),
                    name: "swords".to_string(),
                    delta: 4,
                    cause: ItemChangeCause::Took,
                    line: Some(2),
                    unit_price: None,
                    other: Some(ItemChangeParty {
                        unit_id: "900".to_string(),
                        name: Some("Source".to_string()),
                        formed_by: None,
                    }),
                    borrower: None,
                    is_man: false,
                    plural: Some("swords".to_string()),
                }],
            );

            let source = row_of(&response, "900");
            assert_eq!(
                source.item_changes,
                vec![ItemChange {
                    tag: "SWOR".to_string(),
                    name: "swords".to_string(),
                    delta: -4,
                    cause: ItemChangeCause::WasTakenFrom,
                    line: Some(2),
                    unit_price: None,
                    other: Some(ItemChangeParty {
                        unit_id: "901".to_string(),
                        name: Some("Taker".to_string()),
                        formed_by: None,
                    }),
                    borrower: None,
                    is_man: false,
                    plural: Some("swords".to_string()),
                }],
            );
        }

        /// `ah-agbm`'s bounded optimism has its own exit from `take`, which never reaches
        /// `move_between` - so the change is pushed there too, and `taken_unshown` is left alone
        /// for the sentences that already read it.
        #[test]
        fn taking_from_a_unit_the_report_does_not_show_records_the_change_on_the_taker() {
            let response = preview_over(&report_with_three(), "unit 901\nTAKE FROM 7777 3 SWOR\n");

            let taker = row_of(&response, "901");
            assert_eq!(
                taker.item_changes,
                vec![ItemChange {
                    tag: "SWOR".to_string(),
                    // The catalogue's own spelling, which is what this path adds to the item
                    // list as well - no report row was there to supply the plural.
                    name: "sword".to_string(),
                    delta: 3,
                    cause: ItemChangeCause::Took,
                    line: Some(2),
                    unit_price: None,
                    other: Some(ItemChangeParty {
                        unit_id: "7777".to_string(),
                        name: None,
                        formed_by: None,
                    }),
                    borrower: None,
                    is_man: false,
                    plural: Some("swords".to_string()),
                }],
            );
            assert_eq!(
                taker
                    .taken_unshown
                    .iter()
                    .map(|taken| (taken.tag.as_str(), taken.amount, taken.from.as_str()))
                    .collect::<Vec<_>>(),
                vec![("SWOR", 3, "7777")],
                "the list `ah-64wm`'s and `ah-agbm`'s sentences read is untouched",
            );
        }

        /// `rules/sequenceofevents` settles the Give phase before the market, and nothing sorts
        /// this list: the phases append to it in the order the month runs them.
        #[test]
        fn a_gift_is_listed_before_the_months_market_changes() {
            let response = preview_over(
                &report_with_market(),
                "unit 900\nSELL 5 FUR\nGIVE 901 3 SWOR\n",
            );

            let walker = row_of(&response, "900");
            assert_eq!(
                walker.item_changes.first().map(|change| change.cause),
                Some(ItemChangeCause::GivenAway),
                "the gift leads, though the sale is written first: {:?}",
                walker.item_changes,
            );
        }

        fn amount_of(unit: &UnitPreview, tag: &str) -> i64 {
            unit.unit
                .items
                .iter()
                .find(|item| item.tag == tag)
                .map_or(0, |item| item.amount)
        }

        #[test]
        fn competing_give_and_take_transfers_follow_report_order_in_preview() {
            let taker_block = "unit 901\nTAKE FROM 900 10 SWOR\nTAKE FROM 900 10 HUMN\n";
            let giver_block = "unit 900\nGIVE 902 10 SWOR\nGIVE 902 10 HUMN\n";

            for (label, orders) in [
                (
                    "the take written first",
                    format!("{taker_block}{giver_block}"),
                ),
                (
                    "the give written first",
                    format!("{giver_block}{taker_block}"),
                ),
            ] {
                let response = preview_over(&report_with_three(), &orders);
                let of = |id: &str| {
                    response
                        .regions
                        .iter()
                        .flat_map(|region| region.units.iter())
                        .find(|unit| unit.unit.unit_id == id)
                        .unwrap_or_else(|| panic!("{label}: unit {id} is previewed"))
                };

                let recipient = of("902");
                assert_eq!(amount_of(recipient, "SWOR"), 10, "{label}");
                assert_eq!(amount_of(recipient, "HUMN"), 10, "{label}");
                assert_eq!(
                    recipient.unit.men, 11,
                    "{label}: its own leader and the ten arrivals"
                );
                assert_eq!(
                    recipient
                        .unit
                        .skills
                        .iter()
                        .find(|skill| skill.tag == "LUMB")
                        .map(|skill| skill.level),
                    Some(2),
                    "{label}: ten lumberjack-3 men diluted across the leader they join"
                );

                let taker = response
                    .regions
                    .iter()
                    .flat_map(|region| region.units.iter())
                    .find(|unit| unit.unit.unit_id == "901");
                assert!(
                    taker.is_none_or(
                        |taker| amount_of(taker, "SWOR") == 0 && amount_of(taker, "HUMN") == 0
                    ),
                    "{label}: the losing TAKE moved nothing"
                );
            }
        }

        /// `ah-agbm`'s bounded optimism, kept where the preview now owns TAKE outright: an exact
        /// take of a named item from a unit the report does not show still reaches the taker, and
        /// still says where it came from.
        #[test]
        fn an_unseen_exact_take_still_reaches_the_preview_after_report_ordering() {
            let response = preview_over(&report_with_three(), "unit 901\nTAKE FROM 999 5 GRAI\n");
            let unit = only_unit(&response);

            // The taker has no silver, so maintenance eats some of what it took (`ah-q490`).
            let eaten: i64 = unit
                .item_changes
                .iter()
                .filter(|change| change.cause == ItemChangeCause::EatenForUpkeep)
                .map(|change| change.delta)
                .sum();
            assert_eq!(amount_of(unit, "GRAI"), 5 + eaten);
            assert!(unit
                .item_changes
                .iter()
                .any(|change| change.cause == ItemChangeCause::Took && change.delta == 5));
            assert_eq!(
                unit.taken_unshown,
                vec![TakenUnshown {
                    amount: 5,
                    tag: "GRAI".to_string(),
                    from: "999".to_string(),
                }]
            );
        }
    }

    /// Two own crews of men, the first with a skill, so a gift of men re-averages the second's.
    fn report_with_two_crews() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Crew (900), Foo (1), 10 humans [HUMN], 400 silver [SILV]. Weight: 100. \
             Capacity: 0/0/150/0. Skills: lumberjack [LUMB] 3 (180).",
            "* Hands (901), Foo (1), 10 humans [HUMN]. Weight: 100. Capacity: 0/0/150/0.",
            "",
        ]
        .join("\n")
    }

    fn unit_by_id<'a>(response: &'a OrdersPreviewResponse, id: &str) -> &'a UnitPreview {
        response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.unit.unit_id == id)
            .unwrap_or_else(|| panic!("no previewed unit {id}"))
    }

    #[test]
    fn a_gift_of_men_records_the_merge_that_diluted_the_receiver() {
        let response = preview_over(&report_with_two_crews(), "unit 900\nGIVE 901 5 HUMN\n");

        let receiver = unit_by_id(&response, "901");
        assert_eq!(
            receiver.skill_merges.len(),
            1,
            "{:?}",
            receiver.skill_merges
        );
        let merge = &receiver.skill_merges[0];
        assert_eq!(merge.cause, SkillMergeCause::Given);
        assert_eq!(merge.from, "900");
        assert_eq!(merge.men, 5);
        assert_eq!(merge.men_before, 10);
        assert!(!merge.count_inferred);
        assert_eq!(merge.men_arriving.len(), 1, "{:?}", merge.men_arriving);
        assert_eq!(merge.men_arriving[0].amount, 5);
        assert_eq!(merge.men_arriving[0].tag, "HUMN");
        assert_eq!(merge.arriving_skills, vec![lumberjack(180)]);
        // (10 * 0 + 5 * 180) / 15 = 60, level 1.
        assert_eq!(merge.skills, vec![lumberjack(60)]);
        assert_eq!(receiver.unit.skills, vec![lumberjack(60)]);

        // `rules/give`: dividing evenly among people leaves the giver's points per man alone.
        let giver = unit_by_id(&response, "900");
        assert!(giver.skill_merges.is_empty(), "{:?}", giver.skill_merges);
    }

    #[test]
    fn a_take_of_men_records_the_merge_as_taken() {
        let response = preview_over(&report_with_two_crews(), "unit 901\nTAKE FROM 900 5 HUMN\n");

        let receiver = unit_by_id(&response, "901");
        assert_eq!(
            receiver.skill_merges.len(),
            1,
            "{:?}",
            receiver.skill_merges
        );
        let merge = &receiver.skill_merges[0];
        assert_eq!(merge.cause, SkillMergeCause::Taken);
        assert_eq!(merge.from, "900");
        assert_eq!(merge.men, 5);
        assert_eq!(merge.men_before, 10);
        assert_eq!(merge.skills, vec![lumberjack(60)]);
    }

    #[test]
    fn recruits_record_the_merge_that_diluted_the_unit() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nBUY 5 HUMN\n",
        );

        let unit = only_unit(&response);
        assert_eq!(unit.skill_merges.len(), 1, "{:?}", unit.skill_merges);
        let merge = &unit.skill_merges[0];
        assert_eq!(merge.cause, SkillMergeCause::Recruited);
        assert_eq!(merge.from, "");
        assert_eq!(merge.men, 5);
        assert_eq!(merge.men_before, 10);
        assert!(!merge.count_inferred);
        assert_eq!(merge.men_arriving.len(), 1, "{:?}", merge.men_arriving);
        assert_eq!(merge.men_arriving[0].amount, 5);
        assert_eq!(merge.men_arriving[0].tag, "HUMN");
        assert!(merge.arriving_skills.is_empty());
        // (10 * 180 + 5 * 0) / 15 = 120, level 2.
        assert_eq!(merge.skills, vec![lumberjack(120)]);
    }

    /// Since `ah-4b6n` a `BUY ALL` of a race settles an exact list through `Ledger::bought`, just
    /// as a bounded `BUY n` does, so the count is read rather than inferred and the race
    /// breakdown can be named.
    #[test]
    fn a_buy_all_records_an_exact_recruit_count() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nBUY ALL HUMN\n",
        );

        let unit = only_unit(&response);
        assert_eq!(unit.skill_merges.len(), 1, "{:?}", unit.skill_merges);
        let merge = &unit.skill_merges[0];
        assert_eq!(merge.cause, SkillMergeCause::Recruited);
        assert!(!merge.count_inferred);
        assert_eq!(merge.men_arriving.len(), 1, "{:?}", merge.men_arriving);
        assert_eq!(merge.men_arriving[0].tag, "HUMN");
        // Stated against the settled headcount rather than a literal, so the assertion does not
        // restate the market arithmetic.
        assert_eq!(merge.men, unit.unit.men - 10);
        assert_eq!(merge.men_arriving[0].amount, merge.men);
        assert_eq!(merge.men_before, 10);
    }

    /// [`report_with_market_selling_people`], plus an item no catalogue knows - which is what
    /// leaves `men_estimated` set and makes `settle_headcounts` skip the unit.
    fn report_with_an_unreadable_item() -> String {
        [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 20 humans [HUMN] at $38.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Crew (900), Foo (1), 10 humans [HUMN], 3 widgets [WDGT], 400 silver [SILV]. \
             Weight: 100. Capacity: 0/0/150/0. Skills: lumberjack [LUMB] 3 (180).",
            "",
        ]
        .join("\n")
    }

    #[test]
    fn recruits_are_not_merged_into_a_unit_whose_headcount_was_estimated() {
        let response = preview_over(&report_with_an_unreadable_item(), "unit 900\nBUY 5 HUMN\n");

        let unit = only_unit(&response);
        // Asserted so a fixture that stops being estimated fails loudly rather than quietly
        // asserting nothing.
        assert!(unit.unit.men_estimated, "the fixture must stay estimated");
        assert!(unit.recruits_unmerged);
        assert!(unit.skill_merges.is_empty(), "{:?}", unit.skill_merges);
        assert_eq!(unit.unit.skills, vec![lumberjack(180)]);
    }

    #[test]
    fn men_taken_from_a_unit_the_report_does_not_show_are_left_out_of_the_merge() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nTAKE FROM 1234 5 HUMN\n",
        );

        let unit = only_unit(&response);
        assert_eq!(
            unit.men_of_unknown_skill,
            vec![TakenUnshown {
                amount: 5,
                tag: "HUMN".to_string(),
                from: "1234".to_string(),
            }]
        );
        assert!(unit.skill_merges.is_empty(), "{:?}", unit.skill_merges);
        assert_eq!(unit.unit.skills, vec![lumberjack(180)]);
    }

    #[test]
    fn the_preview_carries_the_reports_own_skill_list_typed() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nBUY 5 HUMN\n",
        );

        let unit = only_unit(&response);
        assert_eq!(unit.reported_skills, vec![lumberjack(180)]);
        assert_eq!(unit.unit.skills, vec![lumberjack(120)]);
    }

    #[test]
    fn a_formed_unit_has_no_reported_skills() {
        // The report never showed a unit this month's FORM creates, so it printed no skills for
        // it - which `original: None` is exactly what says.
        let response = preview("unit 900\nFORM 1\nEND\nGIVE NEW 1 1 LEAD\n");

        let formed = unit_by_id(&response, "new-1");
        assert!(formed.formed);
        assert!(
            formed.reported_skills.is_empty(),
            "{:?}",
            formed.reported_skills
        );
    }

    #[test]
    fn the_new_preview_fields_cross_the_wire_in_their_camel_case_spelling() {
        // The `UnitPreview` mirrors in `packages/core-client/src/index.ts` are hand-written and
        // nothing compares them to this struct. This pins only the Rust half - the spelling the
        // wire actually carries - so a mirror written against it has a fixed target. A typo on the
        // TypeScript side still fails nothing here: that gap is real and uncovered.
        let response = preview_over(&report_with_two_crews(), "unit 900\nGIVE 901 5 HUMN\n");
        let receiver = unit_by_id(&response, "901");
        let json = serde_json::to_value(receiver).expect("a preview serializes");

        let object = json.as_object().expect("an object");
        for field in [
            "skillMerges",
            "reportedSkills",
            "recruitsUnmerged",
            "menOfUnknownSkill",
        ] {
            assert!(object.contains_key(field), "no {field} on the wire: {json}");
        }

        let merge = json["skillMerges"][0]
            .as_object()
            .expect("one merge on the wire");
        assert_eq!(merge["cause"], "given");
        for field in [
            "from",
            "men",
            "menBefore",
            "menArriving",
            "countInferred",
            "arrivingSkills",
            "skills",
        ] {
            assert!(merge.contains_key(field), "no {field} on a merge: {json}");
        }
    }

    #[test]
    fn a_unit_given_men_and_recruiting_records_both_merges_in_the_order_they_ran() {
        // `rules/sequenceofevents` runs the Give phase before the market, and the popup's chain
        // (`ah-rgkk.2`, decision N2) reads the records in that order without re-deriving any of
        // it - so the order, and the join between one record and the next, are the properties
        // this feature actually rests on.
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 20 humans [HUMN] at $38.",
            "",
            "* Crew (900), Foo (1), 10 humans [HUMN], 400 silver [SILV]. Weight: 100. \
             Capacity: 0/0/150/0. Skills: lumberjack [LUMB] 3 (180).",
            "* Hands (901), Foo (1), 6 humans [HUMN]. Weight: 60. Capacity: 0/0/90/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(&report, "unit 901\nGIVE 900 6 HUMN\nunit 900\nBUY 4 HUMN\n");

        let unit = unit_by_id(&response, "900");
        assert_eq!(unit.skill_merges.len(), 2, "{:?}", unit.skill_merges);
        assert_eq!(unit.skill_merges[0].cause, SkillMergeCause::Given);
        assert_eq!(unit.skill_merges[1].cause, SkillMergeCause::Recruited);
        // The chain joins up: the recruits weigh against the headcount the gift left behind.
        assert_eq!(unit.skill_merges[0].men_before, 10);
        assert_eq!(
            unit.skill_merges[1].men_before,
            unit.skill_merges[0].men_before + unit.skill_merges[0].men
        );
        // ... and the last record's list is the unit's own, so the popup reads rather than merges.
        assert_eq!(unit.skill_merges[1].skills, unit.unit.skills);
    }

    #[test]
    fn a_merge_that_moved_no_figure_is_recorded_like_any_other() {
        // Men joining and nothing moving is a fact about the month. Leaving the record out would
        // make it indistinguishable from no arrival at all.
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "* Crew (900), Foo (1), 10 humans [HUMN]. Weight: 100. Capacity: 0/0/150/0.",
            "* Hands (901), Foo (1), 10 humans [HUMN]. Weight: 100. Capacity: 0/0/150/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(&report, "unit 900\nGIVE 901 5 HUMN\n");

        let receiver = unit_by_id(&response, "901");
        assert!(
            receiver.unit.skills.is_empty(),
            "neither side has a skill, so no figure can move"
        );
        assert_eq!(
            receiver.skill_merges.len(),
            1,
            "{:?}",
            receiver.skill_merges
        );
        assert_eq!(receiver.skill_merges[0].men, 5);
        assert!(receiver.skill_merges[0].skills.is_empty());
    }

    #[test]
    fn an_estimated_unit_that_buys_all_of_a_race_says_its_recruits_are_unmerged() {
        // Since `ah-4b6n` a `BUY ALL` of a race settles an exact list, so this unit is in exactly
        // the position `recruits_are_not_merged_into_a_unit_whose_headcount_was_estimated`
        // describes: real recruits the merge cannot weight, because the headcount they would be
        // weighted against is only a guess. It is told so rather than left silent.
        let response = preview_over(
            &report_with_an_unreadable_item(),
            "unit 900\nBUY ALL HUMN\n",
        );

        let unit = only_unit(&response);
        assert!(unit.unit.men_estimated, "the fixture must stay estimated");
        assert!(unit.recruits_unmerged);
        assert!(unit.skill_merges.is_empty(), "{:?}", unit.skill_merges);
    }

    /// A unit whose only order is `STUDY` changes nothing this month - `rules/sequenceofevents`
    /// runs `STUDY` after the market - so its row exists only because the forecast does
    /// (`ah-rgkk.2.2`).
    #[test]
    fn a_studying_unit_gets_a_preview_row_even_though_nothing_changed_this_month() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nSTUDY lumberjack\n",
        );

        let unit = only_unit(&response);
        assert!(unit.changes.is_empty(), "{:?}", unit.changes);
        assert_eq!(unit.status, UnitPreviewStatus::Present);
        assert!(unit.study.is_some(), "{:?}", unit.study);
    }

    /// A STUDY written after a MOVE replaces it ("STUDY replaces this MOVE as the unit's
    /// month-long order, so this MOVE will not run"), so the unit stays: one row, which carries the
    /// study forecast (`ah-rgkk.2.2`, `ah-osny`).
    #[test]
    fn a_unit_whose_move_a_study_replaced_studies_where_it_stands() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nMOVE SE\nSTUDY lumberjack\n",
        );

        let rows: Vec<_> = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .filter(|unit| unit.unit.unit_id == "900")
            .collect();
        assert_eq!(rows.len(), 1, "no departure and no arrival: {rows:?}");
        assert_eq!(rows[0].status, UnitPreviewStatus::Present);
        assert!(rows[0].study.is_some(), "{:?}", rows[0].study);
    }

    /// A unit `rules/form` dissolves never exists, so it studies nothing.
    #[test]
    fn a_dissolving_unit_forecasts_no_study() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "  For Sale: 0 humans [HUMN] at $38.",
            "",
            "* Receiver (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "* Former (902), Foo (1), leader [LEAD], 100 silver [SILV]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = preview_over(
            &report,
            "unit 902\nFORM 1\nBUY 1 humans\nSTUDY combat\nEND\n",
        );

        let dissolving = response.regions[0]
            .units
            .iter()
            .find(|unit| unit.unit.unit_id == "new-1")
            .expect("the dissolving row is drawn");
        assert!(dissolving.study.is_none(), "{:?}", dissolving.study);
    }

    /// The two mirrors of these types are hand-written, and nothing else compares them: this is
    /// what stands between a misspelled field and a runtime `undefined` (`ah-rgkk.2.2`).
    #[test]
    fn the_study_forecast_crosses_the_wire_in_its_camel_case_spelling() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nSTUDY lumberjack\n",
        );
        let value = serde_json::to_value(only_unit(&response)).expect("the row serialises");
        let study = value
            .get("study")
            .and_then(serde_json::Value::as_object)
            .expect("the forecast is on the wire under `study`");

        for field in [
            "tag",
            "name",
            "levelBefore",
            "pointsBefore",
            "monthsNumerator",
            "monthsDenominator",
            "teachers",
            "halvedOutsideABuilding",
            "pointsAfter",
            "levelAfter",
            "ceilingLevel",
            "limitingRaces",
            "cannotRaiseTheLevel",
            "doubts",
        ] {
            assert!(study.contains_key(field), "{field} is missing: {study:?}");
        }

        let doubt = serde_json::to_value(StudyDoubt {
            reason: StudyDoubtReason::FeeShort,
            fee: 200,
            short_by: 160,
            teacher: String::new(),
        })
        .expect("a doubt serialises");
        assert_eq!(
            doubt.get("reason").and_then(serde_json::Value::as_str),
            Some("feeShort")
        );
        assert_eq!(
            doubt.get("shortBy").and_then(serde_json::Value::as_i64),
            Some(160)
        );
    }

    /// The forecast's starting figures come from `semantics`'s own skill merge and the popup's
    /// last this-month step from the preview's; two models, one answer required (`ah-rgkk.2.2`).
    #[test]
    fn the_forecast_starts_from_the_same_figures_the_preview_shows() {
        let response = preview_over(
            &report_with_market_selling_people(),
            "unit 900\nBUY 5 HUMN\nSTUDY lumberjack\n",
        );

        let unit = only_unit(&response);
        let study = unit.study.as_ref().expect("the study is forecast");
        // `(10 * 180 + 5 * 0) / 15`, which `merge_skills` truncates.
        assert_eq!(study.points_before, 120);
        let shown = unit
            .unit
            .skills
            .iter()
            .find(|skill| skill.tag.eq_ignore_ascii_case("LUMB"))
            .expect("the row shows the skill");
        assert_eq!(study.points_before, shown.points);
    }

    #[test]
    fn a_trident_comment_still_leaves_the_guard_and_the_give_applied() {
        let report = [
            "Foo (1) Report",
            "",
            "mountain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            // Combat 1, so it can tax and its guard is not refused (`ah-pf4xo`).
            "* Giver (900), Foo (1), 10 humans [HUMN], 100 silver [SILV]. Weight: 100. Capacity: 0/0/150/0. Skills: combat [COMB] 1 (30).",
            "* Taker (901), Foo (1), 1 humans [HUMN]. Weight: 10. Capacity: 0/0/15/0. Skills: none.",
            "",
        ]
        .join("\n");

        let commented = trident_preview_over(
            &report,
            "unit 900\nGUARD 1;keep the hex\nGIVE 901 40 SILV;a tip\n",
        );
        let plain = trident_preview_over(&report, "unit 900\nGUARD 1\nGIVE 901 40 SILV\n");

        let silver = |response: &OrdersPreviewResponse, id: &str| {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == id)
                .and_then(|unit| unit.unit.items.iter().find(|item| item.tag == "SILV"))
                .map_or(0, |item| item.amount)
        };
        let guarding = |response: &OrdersPreviewResponse| {
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .find(|unit| unit.unit.unit_id == "900")
                .expect("the giver is previewed")
                .unit
                .on_guard
        };

        assert!(
            guarding(&commented),
            "the comment must not cancel the guard"
        );
        assert_eq!(silver(&commented, "900"), silver(&plain, "900"));
        assert_eq!(silver(&commented, "901"), silver(&plain, "901"));
        assert_eq!(silver(&commented, "901"), 40, "the transfer is applied");
    }

    /// `ah-7ale.2.1` increment 1: the map's own shape has to reach the settlement, because the
    /// reach of a `TRANSPORT` is measured across it.
    #[test]
    fn a_preview_carries_the_maps_shape_into_the_transports() {
        let report = report_across_two_hexes();
        let ruleset = ReportCache::new()
            .ruleset(RULESET)
            .expect("the ruleset loads")
            .clone();
        let parsed = ReportCache::new().classified(&report, RULESET);
        let geometry = crate::movement::graph::MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: false,
            levels: None,
        };

        let working = Working::over_own_units(
            &parsed,
            ruleset,
            Some(geometry),
            super::super::semantics::CheckOptions::default(),
        );

        assert_eq!(working.shipping.geometry, Some(geometry));
    }

    /// `ah-7ale.2.1` increment 2: both ends of a shipment need the hex the report shows them in.
    #[test]
    fn a_transport_target_carries_the_hex_the_report_shows_it_in() {
        let parsed = ReportCache::new().classified(&report_across_two_hexes(), RULESET);
        let ruleset = ReportCache::new()
            .ruleset(RULESET)
            .expect("the ruleset loads")
            .clone();

        let working = Working::over_own_units(
            &parsed,
            ruleset,
            None,
            super::super::semantics::CheckOptions::default(),
        );

        let hex = |unit_id: &str| {
            working
                .shipping
                .targets
                .get(unit_id)
                .expect("the report shows the unit")
                .coordinate
        };
        assert_eq!(
            hex("5530"),
            crate::report::model::Coordinate { x: 1, y: 1, z: 1 }
        );
        assert_eq!(
            hex("6857"),
            crate::report::model::Coordinate { x: 2, y: 2, z: 1 }
        );

        // The sending end is looked up by region, because a `FORM`ed sender has no unit row in
        // the report at all - only its parent's `region_id`.
        let sender_region = parsed
            .regions
            .iter()
            .find(|region| region.units.iter().any(|unit| unit.unit_id == "5530"))
            .expect("the sender's region")
            .region_id
            .clone();
        assert_eq!(
            working.hex_of_region.get(&sender_region).copied(),
            Some(crate::report::model::Coordinate { x: 1, y: 1, z: 1 })
        );
    }

    /// `ah-7ale.2.1` increment 3: `Reach::BetweenQuartermasters` takes the *sender's* own level.
    #[test]
    fn a_quartermasters_level_is_read_beside_its_skill() {
        let parsed = ReportCache::new().classified(&report_across_two_hexes(), RULESET);
        let ruleset = ReportCache::new()
            .ruleset(RULESET)
            .expect("the ruleset loads")
            .clone();

        let working = Working::over_own_units(
            &parsed,
            ruleset,
            None,
            super::super::semantics::CheckOptions::default(),
        );

        assert_eq!(working.shipping.quartermasters.level("5531"), 3);
        assert_eq!(working.shipping.quartermasters.level("6857"), 5);
        assert!(working.shipping.quartermasters.contains("5531"));
        // A unit with no quartermaster skill holds no level and is not in the set.
        assert_eq!(working.shipping.quartermasters.level("5530"), 0);
        assert!(!working.shipping.quartermasters.contains("5530"));
    }

    /// `ah-7ale.2.1`: an ordinary source and its own quartermaster, each in a hex of its own, for
    /// the reaches `rules/economy_transport` states. `Source` carries enough stone for the weight
    /// assertion to have something to say.
    fn reach_report(source_hex: (i32, i32), target_hex: (i32, i32), levels: (u32, u32)) -> String {
        let (sx, sy) = source_hex;
        let (tx, ty) = target_hex;
        let (source_level, target_level) = levels;
        // A quartermaster ships *between transport structures* (`data/quartermaster`), so a
        // quartermaster sender is the first unit listed inside a Caravanserai of its own; an
        // ordinary sender needs no structure at all (`rules/economy_transport`).
        let (source_skills, source_post, source_indent) = if source_level == 0 {
            (String::new(), String::new(), "")
        } else {
            (
                format!(" Skills: quartermaster [QUAM] {source_level} (450)."),
                "+ Post Zero [9] : Caravanserai.".to_string(),
                "  ",
            )
        };
        [
            "Foo (1) Report".to_string(),
            String::new(),
            format!("plain ({sx},{sy}) in Nowhere, 10 peasants (orcs), $5."),
            String::new(),
            "Exits:".to_string(),
            format!("  Southeast : plain ({},{}) in Nowhere.", sx + 1, sy + 1),
            String::new(),
            source_post,
            format!(
                "{source_indent}* Source (900), Foo (1), leader [LEAD], 5 stone [STON], \
                 1 iron [IRON]. Weight: 61. Capacity: 0/0/15/0.{source_skills}"
            ),
            String::new(),
            format!("plain ({tx},{ty}) in Nowhere, 10 peasants (orcs), $5."),
            String::new(),
            "Exits:".to_string(),
            format!("  Southeast : plain ({},{}) in Nowhere.", tx + 1, ty + 1),
            String::new(),
            "+ Post One [1] : Caravanserai.".to_string(),
            format!(
                "  * Quarterone (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
                 Skills: quartermaster [QUAM] {target_level} (450)."
            ),
            String::new(),
        ]
        .join("\n")
    }

    fn reach_report_to_underworld(
        source_hex: (i32, i32),
        target_hex: (i32, i32),
        levels: (u32, u32),
    ) -> String {
        let (sx, sy) = source_hex;
        let (tx, ty) = target_hex;
        let (source_level, target_level) = levels;
        let (source_skills, source_post, source_indent) = if source_level == 0 {
            (String::new(), String::new(), "")
        } else {
            (
                format!(" Skills: quartermaster [QUAM] {source_level} (450)."),
                "+ Post Zero [9] : Caravanserai.".to_string(),
                "  ",
            )
        };
        [
            "Foo (1) Report".to_string(),
            String::new(),
            format!("plain ({sx},{sy}) in Nowhere, 10 peasants (orcs), $5."),
            String::new(),
            "Exits:".to_string(),
            format!("  Southeast : plain ({},{}) in Nowhere.", sx + 1, sy + 1),
            String::new(),
            source_post,
            format!(
                "{source_indent}* Source (900), Foo (1), leader [LEAD], 9 fur [FUR]. \
                 Weight: 45. Capacity: 0/0/15/0.{source_skills}"
            ),
            String::new(),
            format!("cavern ({tx},{ty},underworld) in Nowhere, 10 peasants (orcs), $5."),
            String::new(),
            "Exits:".to_string(),
            format!(
                "  Southeast : cavern ({},{},underworld) in Nowhere.",
                tx + 1,
                ty + 1
            ),
            String::new(),
            "+ Post One [1] : Caravanserai.".to_string(),
            format!(
                "  * Quarterone (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
                 Skills: quartermaster [QUAM] {target_level} (450)."
            ),
            String::new(),
        ]
        .join("\n")
    }

    /// A map that never wraps, so every distance in these tests is settled exactly.
    const FLAT_MAP: &str = r#"{"width":72,"height":96,"wrapX":false,"wrapY":false}"#;

    fn reach_preview(report: &str, orders: &str, map_json: &str) -> OrdersPreviewResponse {
        preview_orders_on_map(
            &mut ReportCache::new(),
            RULESET,
            report,
            "[]",
            orders,
            map_json,
            "",
            super::super::semantics::CheckOptions::default(),
        )
        .expect("the ruleset loads")
    }

    /// The same, with the advisory checks the caller names - increment 2's silenced case.
    fn reach_preview_with_options(
        report: &str,
        orders: &str,
        map_json: &str,
        options: super::super::semantics::CheckOptions,
    ) -> OrdersPreviewResponse {
        preview_orders_on_map(
            &mut ReportCache::new(),
            RULESET,
            report,
            "[]",
            orders,
            map_json,
            "",
            options,
        )
        .expect("the ruleset loads")
    }

    fn reach_drawn<'a>(
        response: &'a OrdersPreviewResponse,
        unit_id: &str,
    ) -> Option<&'a UnitPreview> {
        response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.unit.unit_id == unit_id)
    }

    fn reach_unit<'a>(response: &'a OrdersPreviewResponse, unit_id: &str) -> &'a UnitPreview {
        reach_drawn(response, unit_id).expect("the unit is previewed")
    }

    /// What the unit holds once the month is forecast. A unit the orders leave alone is absent
    /// from the response entirely (see [`OrdersPreviewResponse`]), so it still holds exactly what
    /// the report gave it - which for a target that received nothing is no stone at all.
    fn reach_held(response: &OrdersPreviewResponse, unit_id: &str, tag: &str) -> i64 {
        reach_drawn(response, unit_id).map_or(0, |unit| {
            unit.unit
                .items
                .iter()
                .find(|item| item.tag == tag)
                .map_or(0, |item| item.amount)
        })
    }

    /// `reach_report` with every hex from `(0, 0)` to `(0, 10)` described, both units able to
    /// walk, so a MOVE ends its month where the order says (`ah-b6fz`). `target_speed: false`
    /// leaves the quartermaster's weight and capacity unstated, so its month end cannot be named.
    fn moving_reach_report(
        source_hex: (i32, i32),
        target_hex: (i32, i32),
        target_speed: bool,
    ) -> String {
        let mut lines = vec!["Foo (1) Report".to_string(), String::new()];
        for y in (0..=10).step_by(2) {
            lines.push(format!("plain (0,{y}) in Nowhere, 10 peasants (orcs), $5."));
            lines.push(String::new());
            lines.push("Exits:".to_string());
            if y > 0 {
                lines.push(format!("  North : plain (0,{}) in Nowhere.", y - 2));
            }
            if y < 10 {
                lines.push(format!("  South : plain (0,{}) in Nowhere.", y + 2));
            }
            lines.push(String::new());
            if (0, y) == source_hex {
                lines.push(
                    "* Source (900), Foo (1), leader [LEAD], 5 stone [STON], 1 iron [IRON]. \
                     Weight: 61. Capacity: 0/0/70/0."
                        .to_string(),
                );
                lines.push(String::new());
            }
            if (0, y) == target_hex {
                lines.push("+ Post One [1] : Caravanserai.".to_string());
                let speed = if target_speed {
                    " Weight: 10. Capacity: 0/0/15/0."
                } else {
                    ""
                };
                lines.push(format!(
                    "  * Quarterone (901), Foo (1), leader [LEAD].{speed} \
                     Skills: quartermaster [QUAM] 1 (450)."
                ));
                lines.push(String::new());
            }
        }
        lines.join("\n")
    }

    /// `ah-n3qb`: a penniless leader in (0,0) walks south to (0,2), where a penniless faction-mate
    /// holds six grain. Maintenance is assessed after MOVE (`rules/sequenceofevents`) and step 6
    /// feeds a unit from "faction units in the same region" (`rules/economy_maintenance`), so the
    /// holder's ITEMS lose the walker's meal as well as its own.
    #[test]
    fn a_walker_eats_the_grain_held_where_it_arrives_in_the_preview() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (0,0) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  South : plain (0,2) in Nowhere.",
            "",
            "* Walker (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
            "plain (0,2) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  North : plain (0,0) in Nowhere.",
            "",
            "* Holder (900), Foo (1), leader [LEAD], 6 grain [GRAI].",
            "",
        ]
        .join("\n");
        let grain_eaten_by_holder = |orders: &str| -> i64 {
            let response = reach_preview(&report, orders, FLAT_MAP);
            response
                .regions
                .iter()
                .flat_map(|region| region.units.iter())
                .filter(|unit| unit.unit.unit_id == "900")
                .flat_map(|unit| unit.item_changes.iter())
                .filter(|change| {
                    change.cause == ItemChangeCause::EatenForUpkeep && change.tag == "GRAI"
                })
                .map(|change| -change.delta)
                .sum()
        };
        assert_eq!(grain_eaten_by_holder("unit 901\nWORK\nunit 900\n"), 1);
        assert_eq!(
            grain_eaten_by_holder("unit 901\nMOVE S\nunit 900\n"),
            2,
            "its own fee and the walker's"
        );
    }

    /// The level the reach fixtures are written on, read rather than assumed.
    fn reach_z(report: &str) -> u32 {
        ReportCache::new()
            .classified(report, RULESET)
            .regions
            .first()
            .expect("the report has a region")
            .coordinate
            .z
    }

    fn departing_to(response: &OrdersPreviewResponse, unit_id: &str) -> Option<String> {
        response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| {
                unit.unit.unit_id == unit_id && unit.status == UnitPreviewStatus::Departing
            })
            .unwrap_or_else(|| panic!("{unit_id} departs: {response:?}"))
            .departing_to
            .clone()
    }

    fn too_far(away: i64, limit: i64) -> Option<TransportReach> {
        Some(TransportReach {
            away: Some(away),
            limit: Some(limit),
            from_level: None,
            to_level: None,
        })
    }

    /// `ah-b6fz`: the reader measures from the month-end hexes it is handed.
    #[test]
    fn a_shipment_is_forecast_from_the_month_end_hexes_it_is_given() {
        let report = reach_report((0, 0), (0, 4), (0, 1));
        let z = reach_z(&report);
        let options = super::super::semantics::CheckOptions {
            // The sender, not the quartermaster: one that ends the month in another hex has left
            // its Caravanserai and is refused for that before any distance is measured
            // (`CheckTransportOrders`, `ah-1jl9`).
            month_end: std::iter::once((
                "900".to_string(),
                crate::report::model::Coordinate { x: 0, y: 10, z },
            ))
            .collect(),
            ..super::super::semantics::CheckOptions::default()
        };
        let response = reach_preview_with_options(
            &report,
            "unit 900\nTRANSPORT 901 5 STON\n",
            FLAT_MAP,
            options,
        );

        assert_eq!(reach_held(&response, "900", "STON"), 5);
        let issues = &reach_unit(&response, "900").transport_target_issues;
        assert_eq!(issues.len(), 1, "{issues:?}");
        assert_eq!(issues[0].reach, too_far(3, 2));
    }

    /// Both surfaces read `transport::Shipping::judge`, so a shipment one refuses the other refuses
    /// (`ah-t6fq`).
    #[test]
    fn the_preview_and_the_problems_panel_refuse_one_month_end_shipment_alike() {
        let report = reach_report((0, 0), (0, 4), (0, 1));
        let z = reach_z(&report);
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";
        let options = super::super::semantics::CheckOptions {
            // The sender, not the quartermaster: one that ends the month in another hex has left
            // its Caravanserai and is refused for that before any distance is measured
            // (`CheckTransportOrders`, `ah-1jl9`).
            month_end: std::iter::once((
                "900".to_string(),
                crate::report::model::Coordinate { x: 0, y: 10, z },
            ))
            .collect(),
            ..super::super::semantics::CheckOptions::default()
        };

        let response = reach_preview_with_options(&report, orders, FLAT_MAP, options.clone());
        assert_eq!(reach_held(&response, "900", "STON"), 5);
        let issues = &reach_unit(&response, "900").transport_target_issues;
        assert_eq!(issues.len(), 1, "{issues:?}");
        assert_eq!(issues[0].reason, TransportTargetReason::TooFarToAccept);
        assert_eq!(issues[0].reach, too_far(3, 2));

        let mut cache = ReportCache::new();
        let ruleset = cache.ruleset(RULESET).expect("the ruleset loads");
        let parsed = cache.classified(&report, RULESET);
        let review = super::super::semantics::review_turn(
            &parsed,
            orders,
            Some(ruleset.as_ref()),
            super::super::semantics::CheckOptions {
                geometry: crate::movement::graph::geometry_from_json(FLAT_MAP)
                    .expect("the map reads"),
                ..options
            },
        );
        let refused: Vec<_> = review
            .findings
            .iter()
            .filter(|finding| {
                finding.code == super::super::semantics::codes::TRANSPORT_OUT_OF_REACH
            })
            .collect();
        assert_eq!(refused.len(), 1, "{refused:?}");
        assert_eq!(
            refused[0].message,
            "Unit 901 is 3 hexes away and takes goods from 2 hexes, so 5 STON stay with this unit."
        );
    }

    /// `rules/sequenceofevents`: movement before TRANSPORT, so a quartermaster walking away
    /// leaves the goods with the sender. Not for the distance: a walker has left its Caravanserai,
    /// and `CheckTransportOrders` refuses a target that "does not own a transport structure"
    /// before it measures anything (`ah-1jl9`).
    #[test]
    fn a_quartermaster_walking_away_leaves_the_goods_with_the_sender() {
        let report = moving_reach_report((0, 0), (0, 4), true);
        let orders = "unit 900\nTRANSPORT 901 5 STON\nunit 901\nMOVE S\n";
        let response = reach_preview(&report, orders, FLAT_MAP);
        let z = reach_z(&report);

        assert_eq!(departing_to(&response, "901"), Some(format!("{z}:0,6")));
        assert_eq!(reach_held(&response, "900", "STON"), 5);
        let issues = &reach_unit(&response, "900").transport_target_issues;
        assert_eq!(issues.len(), 1, "{issues:?}");
        assert_eq!(
            issues[0].reason,
            TransportTargetReason::NotCaravanseraiOwner
        );
        assert_eq!(issues[0].reach, None);
    }

    #[test]
    fn a_sender_walking_closer_delivers_the_goods() {
        let report = moving_reach_report((0, 0), (0, 6), true);
        let orders = "unit 900\nMOVE S\nTRANSPORT 901 5 STON\n";
        let response = reach_preview(&report, orders, FLAT_MAP);
        let z = reach_z(&report);

        assert_eq!(departing_to(&response, "900"), Some(format!("{z}:0,2")));
        assert_eq!(reach_held(&response, "901", "STON"), 5);
        assert_eq!(reach_held(&response, "900", "STON"), 0);
        assert!(reach_unit(&response, "900")
            .transport_target_issues
            .is_empty());
    }

    /// `ah-osny`: a STUDY after the MOVE replaces it ("STUDY replaces this MOVE as the unit's
    /// month-long order, so this MOVE will not run"), so the sender ships from the hex it is
    /// listed in - two hexes from the quartermaster, in reach - and the map draws no walk.
    #[test]
    fn a_sender_whose_move_a_study_replaced_ships_from_where_it_stands() {
        let report = moving_reach_report((0, 2), (0, 6), true);
        let orders = "unit 900\nMOVE N\nSTUDY COMB\nTRANSPORT 901 5 STON\n";
        let response = reach_preview(&report, orders, FLAT_MAP);

        assert_eq!(
            reach_unit(&response, "900").status,
            UnitPreviewStatus::Present
        );
        assert_eq!(reach_unit(&response, "900").departing_to, None);
        assert!(
            reach_unit(&response, "900")
                .transport_target_issues
                .is_empty(),
            "{:?}",
            reach_unit(&response, "900").transport_target_issues
        );
        assert_eq!(reach_held(&response, "901", "STON"), 5);
        assert!(month_end_for(&report, orders).is_empty());
    }

    /// `ah-0x6x`: a TEACH spends the month only for a unit that can teach - `rules/skills_teaching`:
    /// "Only leaders may use the TEACH order." - and the last month-long order is the one that runs, so for a
    /// leader `MOVE N` then `TEACH` the MOVE will not run. The sender ships from the hex it is
    /// listed in, the preview has it stay, and the map traces no walk. A human's TEACH spends
    /// nothing, so with the same orders it still walks north.
    #[test]
    fn a_sender_whose_move_an_eligible_teach_replaced_ships_from_where_it_stands() {
        let leader = moving_reach_report((0, 2), (0, 6), true);
        let human = leader.replace(
            "* Source (900), Foo (1), leader [LEAD]",
            "* Source (900), Foo (1), human [HUMN]",
        );
        let orders = "unit 900\nMOVE N\nTEACH 901\nTRANSPORT 901 5 STON\n";
        let trace = |report: &str| {
            crate::movement::request::trace_orders_for_remembered_report(
                &mut ReportCache::new(),
                RULESET,
                report,
                "[]",
                "900",
                orders,
            )
            .expect("the ruleset loads")
            .path
        };

        let response = reach_preview(&leader, orders, FLAT_MAP);
        assert_eq!(
            reach_unit(&response, "900").status,
            UnitPreviewStatus::Present
        );
        assert_eq!(reach_unit(&response, "900").departing_to, None);
        assert!(
            reach_unit(&response, "900")
                .transport_target_issues
                .is_empty(),
            "{:?}",
            reach_unit(&response, "900").transport_target_issues
        );
        assert_eq!(reach_held(&response, "901", "STON"), 5);
        assert!(month_end_for(&leader, orders).is_empty());
        assert_eq!(trace(&leader), None, "the map traces no walk");

        let z = reach_z(&human);
        let response = reach_preview(&human, orders, FLAT_MAP);
        assert_eq!(departing_to(&response, "900"), Some(format!("{z}:0,0")));
        assert_eq!(
            month_end_for(&human, orders).get("900"),
            Some(&crate::report::model::Coordinate { x: 0, y: 0, z })
        );
        assert!(trace(&human).is_some(), "the human's walk is traced");
    }

    /// `ah-r3rv`: the formed case of `ah-0x6x`. A unit this month's FORM creates and makes a
    /// leader can teach (`rules/skills_teaching`: "Only leaders may use the TEACH order."), so its
    /// TEACH is the month-long order that runs and the `MOVE N` before it in its FORM block does
    /// not: the preview keeps it where it is formed. Formed a human instead, its TEACH spends
    /// nothing and it still walks north.
    #[test]
    fn a_formed_unit_whose_move_an_eligible_teach_replaced_stands_where_it_is_formed() {
        let leader = moving_reach_report((0, 2), (0, 6), true).replace(
            "* Source (900), Foo (1), leader [LEAD]",
            "* Source (900), Foo (1), 2 leaders [LEAD]",
        );
        let human = leader.replace("2 leaders [LEAD]", "2 humans [HUMN]");
        let orders =
            |tag: &str| format!("unit 900\nFORM 1\nMOVE N\nTEACH 900\nEND\nGIVE NEW 1 1 {tag}\n");
        let trace = |report: &str, tag: &str| {
            crate::movement::request::trace_orders_for_remembered_report(
                &mut ReportCache::new(),
                RULESET,
                report,
                "[]",
                "new-1",
                &orders(tag),
            )
            .expect("the ruleset loads")
            .path
        };

        let z = reach_z(&leader);
        let response = reach_preview(&leader, &orders("LEAD"), FLAT_MAP);
        let drawn: Vec<(&str, UnitPreviewStatus)> = response
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .filter(|unit| unit.unit.unit_id == "new-1")
            .map(|unit| (unit.unit.region_id.as_str(), unit.status))
            .collect();
        let formed_at = format!("{z}:0,2");
        assert_eq!(
            drawn,
            vec![(formed_at.as_str(), UnitPreviewStatus::Present)],
            "drawn only where it is formed"
        );
        assert_eq!(trace(&leader, "LEAD"), None, "the map traces no walk");

        let response = reach_preview(&human, &orders("HUMN"), FLAT_MAP);
        assert_eq!(departing_to(&response, "new-1"), Some(format!("{z}:0,0")));
        assert!(
            trace(&human, "HUMN").is_some(),
            "the human's walk is traced"
        );
    }

    /// `ah-osny` review: the sharing case of `ah-wyj8` through the month end production measures
    /// with. A sharer whose MOVE S a STUDY replaced stays in (0,0) and lends its hex-mate the
    /// silver for its own STUDY (`rules/share`).
    #[test]
    fn a_sharer_whose_move_a_study_replaced_lends_where_it_stands() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (0,0) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  South : plain (0,2) in Nowhere.",
            "",
            "* Student (5), Foo (1), 2 leaders [LEAD]. Weight: 20. Capacity: 0/0/30/0.",
            "* Sharer (7), Foo (1), sharing, leader [LEAD], 500 silver [SILV]. Weight: 10. \
             Capacity: 0/0/15/0.",
            "",
            "plain (0,2) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  North : plain (0,0) in Nowhere.",
            "",
        ]
        .join("\n");
        let short_of_silver = |orders: &str| -> Vec<String> {
            let mut cache = ReportCache::new();
            let ruleset = cache.ruleset(RULESET).expect("the ruleset loads");
            let parsed = cache.classified(&report, RULESET);
            let month_end = month_end_for(&report, orders);
            super::super::semantics::review_turn(
                &parsed,
                orders,
                Some(ruleset.as_ref()),
                super::super::semantics::CheckOptions {
                    geometry: crate::movement::graph::geometry_from_json(FLAT_MAP)
                        .expect("the map reads"),
                    month_end,
                    ..super::super::semantics::CheckOptions::default()
                },
            )
            .findings
            .iter()
            .filter(|finding| finding.code == super::super::semantics::codes::NOT_ENOUGH_SILVER)
            .filter_map(|finding| finding.unit_id.clone())
            .collect()
        };

        assert_eq!(
            short_of_silver("unit 5\nSTUDY COMB\nunit 7\nMOVE S\nSTUDY COMB\n"),
            Vec::<String>::new()
        );
        // The control: the sharer that does walk away leaves the student short.
        assert_eq!(
            short_of_silver("unit 5\nSTUDY COMB\nunit 7\nMOVE S\n"),
            vec!["5".to_string()]
        );
    }

    /// `ah-qrlx`: Maurice de Bracy (1160) of `neworigins-3.0.0-g3-f42-t82.rep` holds a balrog and
    /// an illusory one, written `balrog [BALR] (illusion)`, and printed `Weight: 261`. Silver weighs
    /// nothing (`data/SILV`, weight 0), so giving it away leaves the weight where it was. The
    /// illusion was read as a second real balrog, one more than the ledger's balance, and a
    /// balrog's weight (`data/BALR`, weight 250) came off per line: -239. It is `illusory balrog
    /// [IBALR]` (`data/IBALR`, weight 1).
    #[test]
    fn giving_silver_away_leaves_the_weight_of_a_unit_holding_an_illusion() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (1,1) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  Southeast : plain (2,2) in Nowhere.",
            "",
            "* Maurice (1160), Foo (1), behind, leader [LEAD], balrog [BALR], balrog [BALR] \
             (illusion), 304 silver [SILV]. Weight: 261. Capacity: 316/316/331/15.",
            "* Ivanhoe (683), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            "",
        ]
        .join("\n");
        let response = reach_preview(&report, "unit 1160\nGIVE 683 290 SILV\n", FLAT_MAP);

        assert_eq!(reach_held(&response, "1160", "SILV"), 14);
        assert_eq!(
            reach_unit(&response, "1160")
                .unit
                .movement
                .map(|movement| movement.load),
            Some(261)
        );
    }

    /// The report's own row for a unit, which a unit weighed as it steps off still matches.
    fn reported_unit(report: &str, unit_id: &str) -> ReportUnit {
        ReportCache::new()
            .classified(report, RULESET)
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.unit_id == unit_id)
            .expect("the report shows the unit")
            .clone()
    }

    /// A walk out of the hex and back is still a walk: every step stands the walker in the open of
    /// the hex it enters (`monthorders.cpp` `DoAMoveOrder`, `Unit::MoveUnit(newreg->GetDummy())`),
    /// so it comes home owning no Caravanserai and is shipped nothing (`ah-1jl9`).
    #[test]
    fn a_quartermaster_that_walks_out_and_back_owns_its_caravanserai_no_longer() {
        let report = moving_reach_report((0, 0), (0, 4), true);
        let orders = "unit 900\nTRANSPORT 901 5 STON\nunit 901\nMOVE S N\n";
        let response = reach_preview(&report, orders, FLAT_MAP);

        assert_eq!(reach_held(&response, "900", "STON"), 5);
        let issues = &reach_unit(&response, "900").transport_target_issues;
        assert_eq!(issues.len(), 1, "{issues:?}");
        assert_eq!(
            issues[0].reason,
            TransportTargetReason::NotCaravanseraiOwner
        );
    }

    /// A walker entering a Caravanserai somebody already stands in is appended behind them
    /// (`Unit::MoveUnit`), so the first unit there still owns it (`Object::GetOwner`, `ah-1jl9`).
    #[test]
    fn a_quartermaster_that_walks_into_an_owned_caravanserai_owns_nothing() {
        let report = moving_reach_report((0, 0), (0, 2), true).replace(
            "  South : plain (0,6) in Nowhere.\n\n",
            "  South : plain (0,6) in Nowhere.\n\n+ Post Two [2] : Caravanserai.\n  \
             * Keeper (902), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: quartermaster [QUAM] 1 (450).\n\n",
        );
        assert!(report.contains("Keeper (902)"), "the destination is owned");
        let orders = "unit 900\nTRANSPORT 901 5 STON\nunit 901\nMOVE S 2\n";
        let response = reach_preview(&report, orders, FLAT_MAP);

        assert_eq!(reach_held(&response, "900", "STON"), 5);
        let issues = &reach_unit(&response, "900").transport_target_issues;
        assert_eq!(issues.len(), 1, "{issues:?}");
        assert_eq!(
            issues[0].reason,
            TransportTargetReason::NotCaravanseraiOwner
        );
    }

    /// `rules/sequenceofevents` moves every unit before TRANSPORT, so a quartermaster that walks
    /// and stays in reach is weighed without the goods that reach it after it has gone (`ah-ol1d`).
    /// It walks into the empty Caravanserai where it arrives (`rules/move`: "A structure number"),
    /// which it owns by the time the shipment runs - a walker that ends the month outdoors owns
    /// nothing and is shipped nothing (`ah-1jl9`).
    #[test]
    fn a_quartermaster_in_reach_walks_off_before_the_goods_arrive() {
        let report = moving_reach_report((0, 0), (0, 2), true).replace(
            "  South : plain (0,6) in Nowhere.\n\n",
            "  South : plain (0,6) in Nowhere.\n\n+ Post Two [2] : Caravanserai.\n\n",
        );
        assert!(
            report.contains("Post Two"),
            "the destination has a Caravanserai"
        );
        let orders = "unit 900\nTRANSPORT 901 5 STON\nunit 901\nMOVE S 2\n";
        let response = reach_preview(&report, orders, FLAT_MAP);
        let z = reach_z(&report);

        assert_eq!(departing_to(&response, "901"), Some(format!("{z}:0,4")));
        assert_eq!(reach_held(&response, "901", "STON"), 5);
        assert!(reach_unit(&response, "900")
            .transport_target_issues
            .is_empty());
        let quartermaster = reach_unit(&response, "901");
        assert_eq!(
            quartermaster.unit.movement,
            reported_unit(&report, "901").movement
        );
        assert!(!quartermaster
            .changes
            .iter()
            .any(|change| change.field == "movement"));
    }

    /// `ah-i6d0`: a sharer walking into a builder's hex lends it stone there, but
    /// `rules/sequenceofevents` processes "ADVANCE, MOVE and SAIL orders" before "BUILD orders",
    /// so the walk is made carrying every stone it set out with. A Tower is built of stone at
    /// building 1 (`rules/tablebuildings`).
    #[test]
    fn a_sharer_is_weighed_for_its_walk_before_a_build_spends_its_stone() {
        let report = [
            "Foo (1) Report",
            "",
            "plain (0,0) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  South : plain (0,2) in Nowhere.",
            "",
            "* Carrier (901), Foo (1), sharing, leader [LEAD], 1 stone [STON]. Weight: 60. \
             Capacity: 0/0/70/0.",
            "",
            "plain (0,2) in Nowhere, 10 peasants (orcs), $5.",
            "",
            "Exits:",
            "  North : plain (0,0) in Nowhere.",
            "",
            "* Builder (900), Foo (1), leader [LEAD]. Skills: building [BUIL] 1 (30).",
            "",
        ]
        .join("\n");
        let response = reach_preview(
            &report,
            "unit 901\nMOVE S\nunit 900\nBUILD Tower\n",
            FLAT_MAP,
        );

        assert_eq!(
            build_spent(reach_unit(&response, "901"), "STON"),
            Some(-1),
            "the builder spends the stone the sharer carried in: {response:?}"
        );
        let carrier = reach_unit(&response, "901");
        assert_eq!(
            carrier.unit.movement,
            reported_unit(&report, "901").movement,
            "{:?}",
            carrier.changes
        );
    }

    /// The same rule the other way: a sender that walks carries the goods it ships on its walk.
    #[test]
    fn a_sender_walking_while_shipping_carries_the_goods_on_its_walk() {
        let report = moving_reach_report((0, 0), (0, 6), true);
        let orders = "unit 900\nMOVE S\nTRANSPORT 901 5 STON\n";
        let response = reach_preview(&report, orders, FLAT_MAP);

        assert_eq!(reach_held(&response, "900", "STON"), 0);
        assert_eq!(
            reach_unit(&response, "900").unit.movement,
            reported_unit(&report, "900").movement
        );
    }

    /// Neither end moves: the receiver is weighed with its delivery, exactly as before.
    #[test]
    fn a_receiver_that_does_not_move_is_weighed_at_month_end() {
        let report = moving_reach_report((0, 0), (0, 4), true);
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";
        let response = reach_preview(&report, orders, FLAT_MAP);

        assert_eq!(reach_held(&response, "901", "STON"), 5);
        assert_eq!(
            reach_unit(&response, "901")
                .unit
                .movement
                .map(|movement| movement.status),
            Some(UnitMovementStatus::Overloaded)
        );
    }

    /// The agreed record: a unit whose month end the forecast cannot name (`→ …`) is measured from
    /// where the report shows it, and nothing extra is said.
    #[test]
    fn a_mover_whose_month_end_cannot_be_named_is_measured_from_the_report() {
        let report = moving_reach_report((0, 0), (0, 4), false);
        let orders = "unit 900\nTRANSPORT 901 5 STON\nunit 901\nMOVE S\n";
        let response = reach_preview(&report, orders, FLAT_MAP);

        assert_eq!(departing_to(&response, "901"), None);
        assert_eq!(reach_held(&response, "900", "STON"), 0);
        assert!(reach_unit(&response, "900")
            .transport_target_issues
            .is_empty());
    }

    #[test]
    fn the_map_is_drawn_from_the_first_settle() {
        let report = moving_reach_report((0, 0), (0, 4), true);
        let shipping = reach_preview(
            &report,
            "unit 900\nTRANSPORT 901 5 STON\nunit 901\nMOVE S\n",
            FLAT_MAP,
        );
        let walking = reach_preview(&report, "unit 901\nMOVE S\n", FLAT_MAP);

        assert_eq!(
            departing_to(&shipping, "901"),
            departing_to(&walking, "901")
        );
    }

    fn month_end_for(report: &str, orders: &str) -> super::super::transport::MonthEndHexes {
        shipment_measures(
            &mut ReportCache::new(),
            RULESET,
            report,
            "[]",
            orders,
            FLAT_MAP,
            super::super::semantics::CheckOptions::default(),
        )
        .expect("the ruleset loads")
        .month_end
    }

    /// `ah-n3qb`: upkeep is shared where a unit ends the month (`rules/sequenceofevents`,
    /// `rules/economy_maintenance`), so validation needs a walker's month end even when nothing
    /// ships.
    #[test]
    fn shipment_measures_name_a_walker_when_nothing_ships() {
        let report = moving_reach_report((0, 0), (0, 4), true);
        let z = reach_z(&report);
        assert_eq!(
            month_end_for(&report, "unit 901\nMOVE S\n"),
            std::iter::once((
                "901".to_string(),
                crate::report::model::Coordinate { x: 0, y: 6, z }
            ))
            .collect()
        );
    }

    /// Three plains on a diagonal, each listing exactly the exits the wall tests rely on: by the
    /// wall rule (`ah-wq2e.1`), (1,1) Northeast and (2,2) North are walls, while (1,1) North is the
    /// map's edge. Do not add exits.
    fn walled_report() -> String {
        "Foo (1) Report\n\
         \n\
         plain (1,1) in Nowhere, 10 peasants (orcs), $5.\n\
         \n\
         Exits:\n  \
           Southeast : plain (2,2) in Nowhere.\n\
         \n\
         * Walker (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n\
         \n\
         plain (2,2) in Nowhere, contains Harrowby [village], 10 peasants (orcs), $5.\n\
         \n\
         Exits:\n  \
           Northwest : plain (1,1) in Nowhere.\n  \
           Southeast : plain (3,3) in Nowhere.\n\
         \n\
         plain (3,3) in Nowhere, 10 peasants (orcs), $5.\n\
         \n\
         Exits:\n  \
           Northwest : plain (2,2) in Nowhere.\n\
         \n"
        .to_string()
    }

    fn walled_for(orders: &str) -> super::super::walls::WalledMoves {
        walled_moves(
            &mut ReportCache::new(),
            RULESET,
            &walled_report(),
            "[]",
            orders,
            None,
        )
        .expect("the ruleset loads")
    }

    /// `ah-0x6x` review: Walker (900) is a leader, whose TEACH spends the month (`rules/
    /// skills_teaching`: "Only leaders may use the TEACH order."), so a `MOVE NE` before it does not
    /// run and meets no wall.
    #[test]
    fn a_move_an_eligible_teach_replaced_meets_no_wall() {
        assert!(walled_for("unit 900\nMOVE NE\nTEACH 901\n").is_empty());
        assert!(!walled_for("unit 900\nMOVE NE\n").is_empty());
    }

    #[test]
    fn a_move_into_a_wall_names_the_hex_the_side_and_the_step() {
        use super::super::walls::WalledMove;
        use crate::movement::graph::Direction;
        use crate::report::model::Coordinate;

        let z = reach_z(&walled_report());
        let first = walled_for("unit 900\nMOVE NE\n");
        assert_eq!(
            first,
            std::iter::once((
                "900".to_string(),
                WalledMove {
                    go_step: 0,
                    from: Coordinate { x: 1, y: 1, z },
                    direction: Direction::Northeast,
                    place: "plain".to_string(),
                }
            ))
            .collect()
        );

        let second = walled_for("unit 900\nMOVE SE N\n");
        assert_eq!(
            second.get("900"),
            Some(&WalledMove {
                go_step: 1,
                from: Coordinate { x: 2, y: 2, z },
                direction: Direction::North,
                place: "Harrowby".to_string(),
            })
        );
    }

    #[test]
    fn a_chained_move_counts_its_steps_across_lines() {
        assert_eq!(
            walled_for("unit 900\nMOVE SE\nMOVE N\n")
                .get("900")
                .map(|walled| walled.go_step),
            Some(1)
        );
    }

    #[test]
    fn a_move_along_stated_exits_is_not_walled() {
        assert!(walled_for("unit 900\nMOVE SE SE\n").is_empty());
    }

    #[test]
    fn orders_that_move_nowhere_build_no_map() {
        assert!(walled_for("unit 900\nWORK\n").is_empty());
    }

    #[test]
    fn a_sail_course_is_never_a_walled_move() {
        assert!(walled_for("unit 900\nSAIL NE\n").is_empty());
    }

    #[test]
    fn shipment_measures_are_empty_for_orders_that_neither_ship_nor_walk() {
        let report = moving_reach_report((0, 0), (0, 4), true);
        assert_eq!(
            shipment_measures(
                &mut ReportCache::new(),
                RULESET,
                &report,
                "[]",
                "unit 901\nWORK\n",
                FLAT_MAP,
                super::super::semantics::CheckOptions::default(),
            ),
            Ok(ShipmentMeasures::default())
        );
    }

    #[test]
    fn shipment_measures_name_a_quartermaster_that_walks_away() {
        let report = moving_reach_report((0, 0), (0, 4), true);
        let z = reach_z(&report);
        let month_end = month_end_for(
            &report,
            "unit 900\nTRANSPORT 901 5 STON\nunit 901\nMOVE S\n",
        );
        assert_eq!(
            month_end,
            std::iter::once((
                "901".to_string(),
                crate::report::model::Coordinate { x: 0, y: 6, z }
            ))
            .collect()
        );
    }

    /// `rules/economy_transport`: "A Quartermaster unit may accept TRANSPORTed items from any unit
    /// within 2 hexes distance". Three hexes away, the goods - and their weight - stay put.
    #[test]
    fn a_shipment_further_than_two_hexes_stays_with_the_sender() {
        let report = reach_report((0, 0), (0, 6), (0, 1));
        let response = reach_preview(&report, "unit 900\nTRANSPORT 901 5 STON\n", FLAT_MAP);

        assert_eq!(reach_held(&response, "900", "STON"), 5, "the stone stayed");
        assert_eq!(reach_held(&response, "901", "STON"), 0, "and never arrived");
        let sender = reach_unit(&response, "900");
        assert!(sender.transport_sent.is_empty(), "nothing was sent");
        assert_eq!(
            sender.transport_target_issues,
            vec![TransportTargetIssue {
                to: "901".to_string(),
                amount: 5,
                tag: "STON".to_string(),
                reason: TransportTargetReason::TooFarToAccept,
                order_index: 0,
                reach: Some(TransportReach {
                    away: Some(3),
                    limit: Some(2),
                    from_level: None,
                    to_level: None
                }),
                to_unshown: false,
                unsettled: false,
                distribute: false,
                distribute_delivers: false,
                all: false,
                sentence: "Unit 901 is 3 hexes away and takes goods from 2 hexes, so 5 STON stay with this unit.".to_string(),
                silver_working: None,
            }]
        );
        // The agreed record: "the forecast keeps the goods *and their weight*", so what the sender
        // can carry this month reads exactly as the report left it - the row the preview would
        // have re-worked had the stone gone.
        let reported = ReportCache::new()
            .classified(&report, RULESET)
            .regions
            .iter()
            .flat_map(|region| region.units.iter())
            .find(|unit| unit.unit_id == "900")
            .expect("the report shows the sender")
            .clone();
        assert_eq!(sender.unit.weight, reported.weight, "the weight stayed too");
        assert_eq!(sender.unit.capacity, reported.capacity);
    }

    /// `ah-9lyr` (review, finding 1): the reach path of "worded once" - the hover's sentence and
    /// the order's `transport-out-of-reach` warning read alike for the same refused shipment.
    #[test]
    fn a_reach_refusal_reads_the_same_in_the_hover_and_the_problem() {
        let report = reach_report((0, 0), (0, 6), (0, 1));
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";
        let hover: Vec<String> = reach_unit(&reach_preview(&report, orders, FLAT_MAP), "900")
            .transport_target_issues
            .iter()
            .map(|issue| issue.sentence.clone())
            .collect();

        let parsed = ReportCache::new().classified(&report, RULESET);
        let ruleset = Ruleset::from_json(RULESET).expect("the ruleset loads");
        let options = super::super::semantics::CheckOptions {
            geometry: crate::movement::graph::geometry_from_json(FLAT_MAP).expect("the map reads"),
            ..super::super::semantics::CheckOptions::default()
        };
        let problems: Vec<String> =
            super::super::semantics::check_turn(&parsed, orders, Some(&ruleset), options)
                .into_iter()
                .filter(|finding| {
                    finding.code == super::super::semantics::codes::TRANSPORT_OUT_OF_REACH
                })
                .map(|finding| finding.message)
                .collect();

        assert_eq!(
            hover,
            vec!["Unit 901 is 3 hexes away and takes goods from 2 hexes, so 5 STON stay with this unit."
                .to_string()]
        );
        assert_eq!(hover, problems);
    }

    /// `ah-7ale.5`: with no map shape five hexes is only an upper bound, which the two-hex reach
    /// can neither accept nor refuse - so the goods stay listed and the list is marked.
    #[test]
    fn a_shipment_too_far_to_measure_keeps_its_goods_and_marks_the_list() {
        let report = reach_report((0, 0), (0, 10), (0, 1));
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";
        let response = reach_preview(&report, orders, "");

        assert_eq!(
            reach_held(&response, "900", "STON"),
            5,
            "the stone is still listed"
        );
        assert_eq!(reach_held(&response, "901", "STON"), 0, "and not credited");
        let sender = reach_unit(&response, "900");
        assert!(sender.shipment_unmeasured);
        assert!(sender.transport_sent.is_empty());
        assert_eq!(
            sender.transport_target_issues,
            vec![TransportTargetIssue {
                to: "901".to_string(),
                amount: 5,
                tag: "STON".to_string(),
                reason: TransportTargetReason::DistanceUnmeasured,
                order_index: 0,
                reach: None,
                to_unshown: false,
                unsettled: false,
                distribute: false,
                distribute_delivers: false,
                all: false,
                sentence: "Could not count 5 STON for unit 901 because your report does not show how far the world reaches around, so the distance cannot be worked out. Enter the map's width under Settings › Per game › Map to count it.".to_string(),
                silver_working: None,
            }]
        );

        // The same hexes on a map whose shape is known: a settled refusal, and no mark.
        let settled = reach_preview(&report, orders, FLAT_MAP);
        let sender = reach_unit(&settled, "900");
        assert!(!sender.shipment_unmeasured);
        assert_eq!(
            sender
                .transport_target_issues
                .iter()
                .map(|issue| (issue.reason, issue.reach.is_some()))
                .collect::<Vec<_>>(),
            vec![(TransportTargetReason::TooFarToAccept, true)]
        );
    }

    /// `ah-o9t1`: with the stone discarded first (`rules/give`: "If 0 is specified as the unit
    /// number, then the items are discarded."; `rules/sequenceofevents` runs GIVE before
    /// TRANSPORT), a too-far `ALL` reads the moves-nothing sentence the order's warning reads,
    /// and an unmeasured one neither marks the list nor explains anything.
    #[test]
    fn an_all_that_finds_nothing_is_explained_only_where_the_distance_is_settled() {
        let report = reach_report((0, 0), (0, 10), (0, 1));
        let orders = "unit 900\nGIVE 0 ALL STON\nTRANSPORT 901 ALL STON\n";

        let unmeasured = reach_preview(&report, orders, "");
        let sender = reach_unit(&unmeasured, "900");
        assert!(!sender.shipment_unmeasured);
        assert!(sender.transport_target_issues.is_empty());
        assert!(sender.transport_sent.is_empty());

        let settled = reach_preview(&report, orders, FLAT_MAP);
        let sender = reach_unit(&settled, "900");
        assert!(sender.transport_sent.is_empty());
        let hover: Vec<String> = sender
            .transport_target_issues
            .iter()
            .map(|issue| issue.sentence.clone())
            .collect();

        let parsed = ReportCache::new().classified(&report, RULESET);
        let ruleset = Ruleset::from_json(RULESET).expect("the ruleset loads");
        let options = super::super::semantics::CheckOptions {
            geometry: crate::movement::graph::geometry_from_json(FLAT_MAP).expect("the map reads"),
            ..super::super::semantics::CheckOptions::default()
        };
        let problems: Vec<String> =
            super::super::semantics::check_turn(&parsed, orders, Some(&ruleset), options)
                .into_iter()
                .filter(|finding| {
                    finding.code == super::super::semantics::codes::TRANSPORT_OUT_OF_REACH
                })
                .map(|finding| finding.message)
                .collect();

        assert_eq!(
            hover,
            vec!["Unit 901 is 5 hexes away and takes goods from 2 hexes, so this TRANSPORT moves nothing."
                .to_string()]
        );
        assert_eq!(hover, problems);
    }

    /// The too-far sentence the hover and the order's warning give `orders` from Source (900) on
    /// `reach_report`'s flat map, five hexes from its target: `(hover, problems)`.
    fn too_far_sentences(orders: &str) -> (Vec<String>, Vec<String>) {
        let report = reach_report((0, 0), (0, 10), (0, 1));
        let settled = reach_preview(&report, orders, FLAT_MAP);
        let hover = reach_unit(&settled, "900")
            .transport_target_issues
            .iter()
            .map(|issue| issue.sentence.clone())
            .collect();
        let parsed = ReportCache::new().classified(&report, RULESET);
        let ruleset = Ruleset::from_json(RULESET).expect("the ruleset loads");
        let options = super::super::semantics::CheckOptions {
            geometry: crate::movement::graph::geometry_from_json(FLAT_MAP).expect("the map reads"),
            ..super::super::semantics::CheckOptions::default()
        };
        let problems =
            super::super::semantics::check_turn(&parsed, orders, Some(&ruleset), options)
                .into_iter()
                .filter(|finding| {
                    finding.code == super::super::semantics::codes::TRANSPORT_OUT_OF_REACH
                })
                .map(|finding| finding.message)
                .collect();
        (hover, problems)
    }

    /// `ah-19f7`: a too-far exact amount reads as the order's warning reads it - the ordered
    /// figure while the sender holds any of the goods, even fewer than ordered, and "moves
    /// nothing" once it holds none (`rules/give`: "If 0 is specified as the unit number, then the
    /// items are discarded."; `rules/sequenceofevents` runs GIVE before TRANSPORT).
    #[test]
    fn a_too_far_exact_amount_reads_alike_in_both_places() {
        for (orders, expected) in [
            (
                "unit 900\nTRANSPORT 901 9 STON\n",
                "Unit 901 is 5 hexes away and takes goods from 2 hexes, so 9 STON stay with this unit.",
            ),
            (
                "unit 900\nGIVE 0 ALL STON\nTRANSPORT 901 5 STON\n",
                "Unit 901 is 5 hexes away and takes goods from 2 hexes, so this TRANSPORT moves nothing.",
            ),
            (
                "unit 900\nTRANSPORT 901 5 FOOBAR\n",
                "Unit 901 is 5 hexes away and takes goods from 2 hexes, so this TRANSPORT moves nothing.",
            ),
        ] {
            let (hover, problems) = too_far_sentences(orders);
            assert_eq!(hover, vec![expected.to_string()], "{orders}");
            assert_eq!(hover, problems, "{orders}");
        }
    }

    /// `ah-19f7`: an unmeasured distance is no warning, so an exact amount the sender holds none
    /// of neither marks the list nor explains anything.
    #[test]
    fn an_exact_amount_holding_none_says_nothing_of_an_unmeasured_distance() {
        let report = reach_report((0, 0), (0, 10), (0, 1));
        let unmeasured = reach_preview(
            &report,
            "unit 900\nGIVE 0 ALL STON\nTRANSPORT 901 5 STON\n",
            "",
        );
        let sender = reach_unit(&unmeasured, "900");
        assert!(!sender.shipment_unmeasured);
        assert!(sender.transport_target_issues.is_empty());
        assert!(sender.transport_sent.is_empty());
    }

    /// `ah-hc7z`: with no map shape, a report that shows rows well past twice the gap settles the
    /// distance, and the shipment is answered exactly as on a map whose shape is known.
    #[test]
    fn a_shipment_the_reports_settle_is_measured_with_no_map_shape() {
        let report = reach_report((0, 0), (0, 6), (0, 1))
            + "\nplain (0,20) in Nowhere, 10 peasants (orcs), $5.\n\nExits:\n  Southeast : plain (1,21) in Nowhere.\n";
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";

        let response = reach_preview(&report, orders, "");
        let sender = reach_unit(&response, "900");
        assert!(!sender.shipment_unmeasured);
        assert_eq!(reach_held(&response, "900", "STON"), 5);
        assert_eq!(
            sender
                .transport_target_issues
                .iter()
                .map(|issue| (issue.reason, issue.reach.is_some()))
                .collect::<Vec<_>>(),
            vec![(TransportTargetReason::TooFarToAccept, true)]
        );

        let flat = reach_preview(&report, orders, FLAT_MAP);
        assert_eq!(
            sender.transport_target_issues,
            reach_unit(&flat, "900").transport_target_issues
        );
    }

    /// Merging the two measures must not lose the shown extent when only the map's shape is bad.
    #[test]
    fn an_unreadable_map_shape_still_measures_what_the_reports_have_shown() {
        let report = reach_report((0, 0), (0, 10), (0, 1));
        let z = crate::report::parse_report_full(&report).regions[0]
            .coordinate
            .z;
        let measures = shipment_measures(
            &mut ReportCache::new(),
            RULESET,
            &report,
            "[]",
            "unit 900\nTRANSPORT 901 5 STON\n",
            "not json",
            super::super::semantics::CheckOptions::default(),
        )
        .expect("an unreadable shape is not an error");
        assert_eq!(measures.shown.rows(z), 12);
        assert!(measures.month_end.is_empty());
    }

    /// `ah-hc7z`: the validation path's bound builds the known map only when something ships.
    #[test]
    fn shipment_measures_read_the_map_only_when_something_ships() {
        let report = reach_report((0, 0), (0, 10), (0, 1));
        let z = crate::report::parse_report_full(&report).regions[0]
            .coordinate
            .z;
        let measure = |remembered: &str, orders: &str| {
            shipment_measures(
                &mut ReportCache::new(),
                RULESET,
                &report,
                remembered,
                orders,
                FLAT_MAP,
                super::super::semantics::CheckOptions::default(),
            )
        };

        assert_eq!(
            measure("[]", "unit 900\nWORK\n").map(|measures| measures.shown),
            Ok(crate::movement::graph::ShownExtent::default())
        );
        let shipping = "unit 900\nTRANSPORT 901 5 STON\n";
        let extent = measure("[]", shipping).expect("readable").shown;
        assert_eq!(extent.rows(z), 12, "(1,11) is the furthest hex named");
        assert!(measure("not json", shipping).is_err());
    }

    /// `ah-7ale.5`: the switch takes the sentence away and leaves the mark and the goods.
    #[test]
    fn silencing_the_transport_warning_leaves_an_unmeasured_shipment_marked() {
        let report = reach_report((0, 0), (0, 10), (0, 1));
        let response = reach_preview_with_options(
            &report,
            "unit 900\nTRANSPORT 901 5 STON\n",
            "",
            super::super::semantics::CheckOptions {
                disabled: ["transport-out-of-reach".to_string()].into_iter().collect(),
                ..super::super::semantics::CheckOptions::default()
            },
        );

        assert_eq!(reach_held(&response, "900", "STON"), 5);
        let sender = reach_unit(&response, "900");
        assert!(sender.shipment_unmeasured);
        assert!(sender.transport_target_issues.is_empty());
    }

    /// `ah-7ale.2.2.2`: with `Settings > Warnings > Transport` off the reach check is not made at
    /// all, so the shipment is forecast as going through - goods gone, the target credited, and
    /// nothing left in the problem list.
    /// `ah-7ale.4`: a shipment is all or nothing, so a sender whose month cannot pay the bill
    /// keeps the goods - four hexes is inside a Quartermaster-5's reach of `3 + (5+1)/3` and
    /// outside any free range (`data/quartermaster`, `rules/economy_transport`).
    #[test]
    fn a_shipment_nobody_can_pay_for_moves_nothing() {
        let report = reach_report((0, 0), (0, 8), (5, 1));
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";

        let refused = reach_preview(&report, orders, FLAT_MAP);
        // A unit the orders leave unchanged is absent from the response and holds what the
        // report gave it (see [`OrdersPreviewResponse`]) - which is the whole point here.
        assert_eq!(
            reach_drawn(&refused, "900").map_or(5, |unit| unit
                .unit
                .items
                .iter()
                .find(|item| item.tag == "STON")
                .map_or(0, |item| item.amount)),
            5,
            "the stone stayed"
        );
        assert_eq!(reach_held(&refused, "901", "STON"), 0, "and never arrived");
        assert!(
            reach_drawn(&refused, "900").is_none_or(|unit| unit.transport_target_issues.is_empty())
        );

        let paid_report =
            report.replace(" 5 stone [STON],", " 5 stone [STON], 100000 silver [SILV],");
        assert_ne!(paid_report, report, "the sender was given silver");
        let paid = reach_preview(&paid_report, orders, FLAT_MAP);
        assert_eq!(reach_held(&paid, "900", "STON"), 0, "the stone left");
        assert_eq!(reach_held(&paid, "901", "STON"), 5, "and arrived");
    }

    /// `ah-b7g4d`: an exact shipment spends its goods with `Unit::ConsumeShared` before the fee is
    /// judged, and a fee the shared money cannot pay puts every one back on the *sender*, not on
    /// the sharers it drew them from (../Atlantis `runorders.cpp`, `RunTransportOrders`:
    /// `u->items.SetNum(t->item, u->items.GetNum(t->item)+amt)`; `rules/share`). So in a penniless
    /// hex, a Quartermaster-5 holding five stone beside a sharer holding four, ordering an exact
    /// nine, ends the month with all nine and the sharer with none.
    #[test]
    fn a_shipment_refused_for_its_fee_leaves_the_sharers_goods_on_the_sender() {
        let report = reach_report((0, 0), (0, 8), (5, 1)).replace(
            "1 iron [IRON]. Weight: 61. Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 5 (450).",
            "1 iron [IRON]. Weight: 61. Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 5 (450).\n  \
             * Sharer (902), Foo (1), sharing, leader [LEAD], 4 stone [STON]. Weight: 50. \
             Capacity: 0/0/15/0.",
        );
        assert!(
            report.contains("Sharer (902)"),
            "the fixture gained its sharer"
        );

        let response = reach_preview(&report, "unit 900\nTRANSPORT 901 9 STON\n", FLAT_MAP);

        assert_eq!(reach_held(&response, "901", "STON"), 0, "nothing arrived");
        // An absent row holds what the report gave it, so the row is taken first.
        let sharer = reach_drawn(&response, "902")
            .expect("the sharer's row is previewed: its stone leaves it");
        assert_eq!(
            reach_held(&response, "902", "STON"),
            0,
            "the sharer's four were drawn for the shipment"
        );
        // `ah-w5yu0`: the loan is the refused shipment's, so the hover can say it was not sent.
        let lent: Vec<(ItemChangeCause, i64, Option<&str>, Option<&str>)> = sharer
            .item_changes
            .iter()
            .filter(|change| change.tag == "STON")
            .map(|change| {
                (
                    change.cause,
                    change.delta,
                    change.borrower.as_ref().map(|party| party.unit_id.as_str()),
                    change.other.as_ref().map(|party| party.unit_id.as_str()),
                )
            })
            .collect();
        assert_eq!(
            lent,
            vec![(
                ItemChangeCause::LentForRefusedTransport,
                -4,
                Some("900"),
                Some("901")
            )]
        );
        assert_eq!(
            reach_held(&response, "900", "STON"),
            9,
            "the refused shipment's goods end on the sender"
        );
        let sender = reach_unit(&response, "900");
        let drawn: Vec<(ItemChangeCause, i64)> = sender
            .item_changes
            .iter()
            .filter(|change| change.tag == "STON")
            .map(|change| (change.cause, change.delta))
            .collect();
        assert_eq!(
            drawn,
            vec![(ItemChangeCause::DrawnFromSharer, 4)],
            "drawn on the sharer, and never sent"
        );
        assert!(sender.transport_sent.is_empty(), "nothing shipped");
    }

    /// `ah-653s5`, on the real report: who lends a shipment what is the ledger's answer alone, and
    /// the ITEMS preview applies it. In g3-f42-t82's mountain (36,4) Transporter (5480), holding no
    /// wood, ships an exact 100 to Njosn (4670), the Quartermaster owning the Caravanserai there.
    /// `Unit::ConsumeShared` spends what the sender lacks from each sharer in report order
    /// (../Atlantis `runorders.cpp`, `RunTransportOrders`; `rules/share`): all 78 of Lone Rider
    /// 35,1 (16578), then 22 of Lone Rider 38,0 (16340)'s 60. Every loan the preview shows is the
    /// ledger's draw for that sharer, so the two walks cannot disagree.
    #[test]
    fn the_preview_lends_exactly_what_the_ledger_draws_on_a_real_turn() {
        let text = atlantis_hud_fixtures::G3_F42_T82.text;
        let orders = "unit 5480\nTRANSPORT 4670 100 WOOD\n";

        let mut cache = ReportCache::new();
        let ruleset = cache.ruleset(RULESET).expect("the ruleset loads");
        let parsed = cache.classified(text, RULESET);
        let effects = super::super::semantics::item_effects(
            &parsed,
            orders,
            Some(ruleset.as_ref()),
            &super::super::semantics::CheckOptions::default(),
        );
        let drawn: Vec<(String, i64)> = effects
            .iter()
            .find(|(key, _)| key.unit_id == "5480")
            .and_then(|(_, unit)| unit.shipment_draws.get(&2))
            .map(|draw| draw.sharers.clone())
            .unwrap_or_default();
        assert_eq!(
            drawn,
            vec![("16578".to_string(), 78), ("16340".to_string(), 22)],
            "the ledger's draw"
        );

        let response =
            preview_orders_for_remembered_report(&mut cache, RULESET, text, "[]", orders)
                .expect("the ruleset loads");
        let lent: Vec<(String, i64)> = ["16578", "16340"]
            .into_iter()
            .map(|sharer| {
                let loan: i64 = reach_unit(&response, sharer)
                    .item_changes
                    .iter()
                    .filter(|change| {
                        change.tag == "WOOD" && change.cause == ItemChangeCause::LentForTransport
                    })
                    .map(|change| -change.delta)
                    .sum();
                (sharer.to_string(), loan)
            })
            .collect();
        assert_eq!(lent, drawn, "the preview lends what the ledger draws");
        assert_eq!(reach_held(&response, "16578", "WOOD"), 0);
        assert_eq!(reach_held(&response, "16340", "WOOD"), 38);
        let sent: Vec<(i64, &str)> = reach_unit(&response, "5480")
            .transport_sent
            .iter()
            .map(|sent| (sent.amount, sent.tag.as_str()))
            .collect();
        assert_eq!(sent, vec![(100, "WOOD")]);
    }

    #[test]
    fn a_silenced_reach_warning_forecasts_the_shipment_as_going_through() {
        let report = reach_report((0, 0), (0, 6), (0, 1));
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";

        // The control, and `ah-7ale.2.1`'s own behaviour: with every check on, the goods stay.
        let refused = reach_preview(&report, orders, FLAT_MAP);
        assert_eq!(reach_held(&refused, "900", "STON"), 5, "the stone stayed");
        assert_eq!(reach_held(&refused, "901", "STON"), 0, "and never arrived");
        assert_eq!(
            reach_unit(&refused, "900")
                .transport_target_issues
                .iter()
                .map(|issue| issue.reason)
                .collect::<Vec<_>>(),
            vec![TransportTargetReason::TooFarToAccept],
        );

        let silenced = reach_preview_with_options(
            &report,
            orders,
            FLAT_MAP,
            super::super::semantics::CheckOptions {
                disabled: ["transport-out-of-reach".to_string()].into_iter().collect(),
                ..super::super::semantics::CheckOptions::default()
            },
        );

        assert_eq!(
            reach_held(&silenced, "900", "STON"),
            0,
            "a check that is not made cannot keep the goods with the sender"
        );
        assert_eq!(
            reach_held(&silenced, "901", "STON"),
            5,
            "the target is credited"
        );
        let sender = reach_unit(&silenced, "900");
        assert!(
            sender.transport_target_issues.is_empty(),
            "nothing is left to explain: {:?}",
            sender.transport_target_issues
        );
        assert_eq!(
            sender
                .transport_sent
                .iter()
                .map(|sent| (sent.to.clone(), sent.amount, sent.tag.clone()))
                .collect::<Vec<_>>(),
            vec![("901".to_string(), 5, "STON".to_string())],
            "the shipment is drawn as going through"
        );
    }

    /// The control: without it the test above would pass on a build that refuses every shipment.
    #[test]
    fn a_shipment_of_two_hexes_is_delivered_and_reported_nowhere() {
        let response = reach_preview(
            &reach_report((0, 0), (0, 4), (0, 1)),
            "unit 900\nTRANSPORT 901 5 STON\n",
            FLAT_MAP,
        );

        assert_eq!(reach_held(&response, "900", "STON"), 0, "the stone left");
        assert_eq!(reach_held(&response, "901", "STON"), 5, "and arrived");
        assert!(reach_unit(&response, "900")
            .transport_target_issues
            .is_empty());
    }

    /// `data/quartermaster`: "Items may be shipped between two transport structures which are up to
    /// 3 plus (level+1)/3 hexes distant from each other" - the *sender's* own level.
    /// `ah-nzb0`: a quartermaster distributing to an ordinary unit passes its own distribution
    /// range (`CheckTransportOrders` gives a DISTRIBUTE `LOCAL_TRANSPORT`, `ah-1d3i`), so the
    /// hover's reason blames the sender, not the recipient.
    #[test]
    fn a_quartermaster_distributing_too_far_is_refused_on_its_own_range() {
        let target =
            "+ Post One [1] : Caravanserai.\n  * Quarterone (901), Foo (1), leader [LEAD]. \
                      Weight: 10. Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 1 (450).";
        let report = reach_report((0, 0), (0, 6), (1, 1));
        assert!(
            report.contains(target),
            "the fixture's target is a quartermaster"
        );
        let report = report.replace(
            target,
            "* Plain (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
        );
        let too_far = reach_preview(&report, "unit 900\nDISTRIBUTE 901 1 IRON\n", FLAT_MAP);
        assert_eq!(reach_held(&too_far, "900", "IRON"), 1, "the iron stayed");
        let issues = &reach_unit(&too_far, "900").transport_target_issues;
        assert_eq!(issues.len(), 1, "{issues:?}");
        assert_eq!(issues[0].reason, TransportTargetReason::TooFarToDistribute);
        assert_eq!(
            issues[0].reach,
            Some(TransportReach {
                away: Some(3),
                limit: Some(2),
                from_level: None,
                to_level: None
            })
        );
    }

    /// `ah-4kcg` review, finding 2: in the New Age worlds a quartermaster owning a Caravanserai may
    /// TRANSPORT to an ordinary unit, but only "within 2 hexes" (`newage trident
    /// rules/economy_transport`, the same in `newage arcanum`). Two hexes away the iron goes;
    /// three away it stays, refused on the sender's own range rather than on the target.
    #[test]
    fn a_new_age_quartermasters_transport_to_an_ordinary_unit_stops_at_two_hexes() {
        let target =
            "+ Post One [1] : Caravanserai.\n  * Quarterone (901), Foo (1), leader [LEAD]. \
                      Weight: 10. Capacity: 0/0/15/0. Skills: quartermaster [QUAM] 1 (450).";
        let ordinary = |target_hex| {
            let report = reach_report((0, 0), target_hex, (1, 1));
            assert!(report.contains(target), "the fixture's target is replaced");
            report.replace(
                target,
                "* Plain (901), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.",
            )
        };
        for (world, json) in [
            (
                "Trident",
                atlantis_hud_fixtures::NEWAGE_TRIDENT_RULESET_JSON,
            ),
            (
                "Arcanum",
                atlantis_hud_fixtures::NEWAGE_ARCANUM_RULESET_JSON,
            ),
        ] {
            let preview = |report: &str| {
                preview_orders_on_map(
                    &mut ReportCache::new(),
                    json,
                    report,
                    "[]",
                    "unit 900\nTRANSPORT 901 1 IRON\n",
                    FLAT_MAP,
                    "",
                    super::super::semantics::CheckOptions::default(),
                )
                .expect("the New Age ruleset loads")
            };

            let near = preview(&ordinary((0, 4)));
            assert_eq!(
                reach_held(&near, "900", "IRON"),
                0,
                "{world}: the iron went"
            );
            assert!(
                reach_unit(&near, "900").transport_target_issues.is_empty(),
                "{world}"
            );

            let far = preview(&ordinary((0, 6)));
            assert_eq!(
                reach_held(&far, "900", "IRON"),
                1,
                "{world}: the iron stayed"
            );
            let issues = &reach_unit(&far, "900").transport_target_issues;
            assert_eq!(issues.len(), 1, "{world}: {issues:?}");
            assert_eq!(issues[0].reason, TransportTargetReason::TooFarToDistribute);
            assert_eq!(
                issues[0].reach,
                Some(TransportReach {
                    away: Some(3),
                    limit: Some(2),
                    from_level: None,
                    to_level: None
                })
            );
        }
    }

    #[test]
    fn a_quartermaster_ships_as_far_as_its_own_skill_allows() {
        let orders = "unit 900\nTRANSPORT 901 1 IRON\n";

        let too_far = reach_preview(&reach_report((0, 0), (0, 8), (1, 1)), orders, FLAT_MAP);
        assert_eq!(reach_held(&too_far, "900", "IRON"), 1, "the iron stayed");
        assert_eq!(
            reach_unit(&too_far, "900").transport_target_issues,
            vec![TransportTargetIssue {
                to: "901".to_string(),
                amount: 1,
                tag: "IRON".to_string(),
                reason: TransportTargetReason::TooFarToShip,
                order_index: 0,
                reach: Some(TransportReach {
                    away: Some(4),
                    limit: Some(3),
                    from_level: None,
                    to_level: None
                }),
                to_unshown: false,
                unsettled: false,
                distribute: false,
                distribute_delivers: false,
                all: false,
                sentence: "Unit 901 is 4 hexes away and this unit can ship 3 hexes, so 1 IRON stays with this unit.".to_string(),
                silver_working: None,
            }]
        );

        // A shipment in reach is priced, and one nobody can pay for ships nothing (`ah-7ale.4`),
        // so the sender holds silver wherever the shipment is meant to go.
        let paying = |report: String| {
            let paid = report.replace(" 5 stone [STON],", " 5 stone [STON], 1000 silver [SILV],");
            assert_ne!(paid, report, "the sender was given silver");
            paid
        };
        let in_reach = reach_preview(
            &paying(reach_report((0, 0), (0, 6), (1, 1))),
            orders,
            FLAT_MAP,
        );
        assert_eq!(
            reach_held(&in_reach, "901", "IRON"),
            1,
            "three hexes is fine"
        );
        assert!(reach_unit(&in_reach, "900")
            .transport_target_issues
            .is_empty());

        // `Reach::hexes` at level 5 is 3 + 6/3 = 5, so the four-hex shipment now goes.
        let skilled = reach_preview(
            &paying(reach_report((0, 0), (0, 8), (5, 1))),
            orders,
            FLAT_MAP,
        );
        assert_eq!(
            reach_held(&skilled, "901", "IRON"),
            1,
            "a better shipper reaches"
        );
        assert!(reach_unit(&skilled, "900")
            .transport_target_issues
            .is_empty());
    }

    /// A distance the map's own shape leaves unsettled refuses nothing and delivers nothing: the real
    /// distance may be anything down to zero, so the goods stay listed and the list is marked
    /// (`ah-7ale.5`). No map at all and a wrapping axis of unrecorded span are the same case.
    #[test]
    fn a_shipment_whose_distance_cannot_be_worked_out_is_marked_rather_than_guessed() {
        let orders = "unit 900\nTRANSPORT 901 5 STON\n";
        let far = reach_report((0, 0), (0, 6), (0, 1));

        // The wrapping axis is the one the shipment crosses: a gap of zero on the other axis could
        // never be shortened by a seam, so wrapping there would settle nothing open (`ah-hc7z`).
        for map_json in ["", r#"{"width":72,"height":0,"wrapX":false,"wrapY":true}"#] {
            let response = reach_preview(&far, orders, map_json);
            assert_eq!(reach_held(&response, "900", "STON"), 5, "kept: {map_json}");
            assert_eq!(reach_held(&response, "901", "STON"), 0, "not credited");
            let sender = reach_unit(&response, "900");
            assert!(sender.shipment_unmeasured, "marked: {map_json}");
            assert_eq!(
                sender
                    .transport_target_issues
                    .iter()
                    .map(|issue| issue.reason)
                    .collect::<Vec<_>>(),
                vec![TransportTargetReason::DistanceUnmeasured]
            );
        }

        // An `AtMost` bound *inside* the limit settles the question the other way: delivered, no
        // issue and no mark.
        let near = reach_preview(&reach_report((0, 0), (0, 4), (0, 1)), orders, "");
        assert_eq!(reach_held(&near, "901", "STON"), 5);
        let sender = reach_unit(&near, "900");
        assert!(sender.transport_target_issues.is_empty());
        assert!(!sender.shipment_unmeasured);
    }

    /// A `FORM`ed sender is why the sending end is looked up by region rather than by unit: its
    /// `unit_id` is `new-<alias>`, which the report never printed, and only its parent's
    /// `region_id` says where it stands. Without this the reach gate would fail open for every
    /// unit this document creates.
    #[test]
    fn a_shipment_from_a_unit_this_document_forms_is_measured_too() {
        let response = reach_preview(
            &reach_report((0, 0), (0, 6), (0, 1)),
            "unit 900\nFORM 1\nTRANSPORT 901 5 STON\nEND\nGIVE NEW 1 1 LEAD\nGIVE NEW 1 5 STON\n",
            FLAT_MAP,
        );

        let formed = reach_unit(&response, "new-1");
        assert_eq!(
            reach_held(&response, "new-1", "STON"),
            5,
            "the stone stayed"
        );
        assert_eq!(reach_held(&response, "901", "STON"), 0, "and never arrived");
        assert_eq!(
            formed.transport_target_issues,
            vec![TransportTargetIssue {
                to: "901".to_string(),
                amount: 5,
                tag: "STON".to_string(),
                reason: TransportTargetReason::TooFarToAccept,
                order_index: 0,
                reach: Some(TransportReach {
                    away: Some(3),
                    limit: Some(2),
                    from_level: None,
                    to_level: None
                }),
                to_unshown: false,
                unsettled: false,
                distribute: false,
                distribute_delivers: false,
                all: false,
                sentence: "Unit 901 is 3 hexes away and takes goods from 2 hexes, so 5 STON stay with this unit.".to_string(),
                silver_working: None,
            }]
        );
    }

    #[test]
    fn a_shipment_to_a_target_on_another_level_records_level_reach() {
        let response = reach_preview(
            &reach_report_to_underworld((0, 0), (0, 6), (0, 1)),
            "unit 900\nTRANSPORT 901 9 FUR\n",
            FLAT_MAP,
        );

        let sender = reach_unit(&response, "900");
        assert_eq!(
            sender.transport_target_issues,
            vec![TransportTargetIssue {
                to: "901".to_string(),
                amount: 9,
                tag: "FUR".to_string(),
                reason: TransportTargetReason::TooFarToAccept,
                order_index: 0,
                reach: Some(TransportReach {
                    away: None,
                    limit: None,
                    from_level: Some(1),
                    to_level: Some(2),
                }),
                to_unshown: false,
                unsettled: false,
                distribute: false,
                distribute_delivers: false,
                all: false,
                sentence: "Unit 901 is in the underworld and this unit is on the surface, so 9 FUR stay with this unit.".to_string(),
                silver_working: None,
            }]
        );
        assert_eq!(reach_held(&response, "900", "FUR"), 9);
        assert_eq!(reach_held(&response, "901", "FUR"), 0);
    }
}
