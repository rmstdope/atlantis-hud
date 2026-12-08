//! Parses the unit lines of a region block.
//!
//! A unit line is a sequence of sentences. The first names the unit and lists its faction, flags
//! and items; later ones are labelled, as in `Weight: 10.` or `Skills: stealth [STEA] 5 (450).`
//!
//! ```text
//! * Three of Five (793), Borg (73), behind, revealing faction, leader [LEAD]. Weight: 10.
//!   Capacity: 0/0/15/0. Skills: observation [OBSE] 1 (35), combat [COMB] 3 (180).
//! ```
//!
//! Foreign units are usually terser, and may conceal their faction entirely.

use super::item_text::parse_item_amount;
use super::model::{ItemAmount, ReportUnit, Skill, UnitRead};
use super::scan::{
    next_top_level_field, parse_combat_spell, parse_skill, split_leading_id, split_top_level,
};

/// Labelled sections a unit line may carry after its head, each with the text that ends its label.
///
/// This is a closed set, which is what makes splitting reliable. Splitting on sentence boundaries
/// instead would tear a unit apart at its own name: a real report contains
/// `- Advanced Carpentry Inc. (13762), ...`, whose full stop is not a sentence end at all.
///
/// The set is every sentence `unit.cpp` can write after the items (`Unit::WriteReport`,
/// `Unit::MageReport`, `Unit::ReadyItem`, `Unit::StudyableSkills`). One it lacks used to stick to
/// the section before it and spoil that section's last entry, which is how `Ready weapons` - the
/// plural `Unit::ReadyItem` writes for more than one weapon - cost a unit its last skill
/// (ah-vcdoj). Now [`unknown_sentence_start`] cuts such a sentence off a section and the unit is
/// marked `line_end_unread`, so the next unlisted label shows as a notice rather than a missing
/// skill (ah-qz8y5), without doubting the figures that were read (ah-lykp4). `Has visited` is the
/// one label written without a colon.
const SECTION_LABELS: &[(&str, &str)] = &[
    ("Weight", ":"),
    ("Capacity", ":"),
    ("Skills", ":"),
    ("Can Study", ":"),
    ("Ready item", ":"),
    ("Ready weapon", ":"),
    ("Ready weapons", ":"),
    ("Ready armor", ":"),
    ("Combat spell", ":"),
    ("Has visited", " "),
];

/// Where an engine sentence begins inside a section's text: a `". "` and then a capital letter.
///
/// No section's contents hold that shape - skill and spell names are lower case, the rest are
/// numbers, and the region names after `Has visited` are joined by `, ` and ` and `, never by
/// `". "` (`unit.cpp`, `Unit::WriteReport`) - so one found there is a sentence
/// [`SECTION_LABELS`] does not list. The head is never searched: a unit or faction name may well
/// read `Advanced Carpentry Inc. (13762)`.
fn unknown_sentence_start(section: &str) -> Option<usize> {
    section.match_indices(". ").map(|(at, _)| at).find(|&at| {
        section[at + 2..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_uppercase())
    })
}

/// Splits a unit line into its head and whatever labelled sections follow, and says whether any
/// section carried a sentence it had to cut off (see [`unknown_sentence_start`]).
fn split_sections(body: &str) -> (String, Vec<(String, String)>, bool) {
    // Every position where a known label begins a new section.
    let mut boundaries: Vec<(usize, &str, &str)> = Vec::new();
    for &(label, separator) in SECTION_LABELS {
        let needle = format!(". {label}{separator}");
        let mut from = 0usize;
        while let Some(found) = body[from..].find(&needle) {
            let at = from + found;
            boundaries.push((at, label, separator));
            from = at + needle.len();
        }
    }
    boundaries.sort_unstable_by_key(|(at, _, _)| *at);

    let Some(&(first, _, _)) = boundaries.first() else {
        return (
            body.trim().trim_end_matches('.').to_string(),
            Vec::new(),
            false,
        );
    };

    let head = body[..first].trim().trim_end_matches('.').to_string();

    let mut sections = Vec::new();
    let mut cut_unknown = false;
    for (position, &(at, label, separator)) in boundaries.iter().enumerate() {
        let value_start = at + ". ".len() + label.len() + separator.len();
        let value_end = boundaries
            .get(position + 1)
            .map_or(body.len(), |(next, _, _)| *next);
        if value_start > value_end || value_start > body.len() {
            continue;
        }
        let mut value = &body[value_start..value_end];
        if let Some(cut) = unknown_sentence_start(value) {
            value = &value[..cut];
            cut_unknown = true;
        }
        sections.push((
            label.to_string(),
            value.trim().trim_end_matches('.').to_string(),
        ));
    }

    (head, sections, cut_unknown)
}

/// The unit line with the unit's description, if it has one, cut off - and the description.
///
/// The engine writes a description last, as `; <description>` before the line's closing full stop
/// (`unit.cpp`, `Unit::WriteReport`), so left in place it lands inside whichever section ended the
/// line and the last skill, study entry or item fails to read (ah-2mus1). A description, like a
/// unit or faction name, may contain `;`, `,`, `[`, `.` or `:`, but never a parenthesis
/// (`astring.cpp`, `islegal`), while every unit line carries at least its own `(id)`. So the
/// description is whatever follows the first `; ` after the line's last `)`, less the one closing
/// full stop the engine adds after it (ah-q418s).
fn split_description(body: &str) -> (&str, Option<String>) {
    let after_last_paren = body.rfind(')').map_or(0, |at| at + 1);
    match body[after_last_paren..].find("; ") {
        Some(at) => {
            let cut = after_last_paren + at;
            let text = body[cut + 2..].trim_end();
            let text = text.strip_suffix('.').unwrap_or(text).trim();
            (&body[..cut], (!text.is_empty()).then(|| text.to_string()))
        }
        None => (body, None),
    }
}

/// Reused by `battle.rs` for battle rosters, which are flagged the same way a region's units are.
pub(crate) fn matching_flag(field: &str) -> Option<&'static str> {
    let normalised = field.trim().trim_end_matches('.');
    crate::report::flags::known(normalised)
}

/// Whether a unit's logical line lost its tail to a re-wrap.
///
/// Every one of the 5613 region unit logical lines in `tests/fixtures/reports` ends with `.`; the
/// wrapper always breaks at a space, so a line that lost its tail ends at a comma or mid-word.
fn line_was_cut_short(body: &str) -> bool {
    !body.trim_end().ends_with('.')
}

/// Parses one unit line.
///
/// `own` comes from the line's marker rather than from anything in the text, which is what makes
/// the read-only rule for foreign units exact. `region_id` and `structure_id` are supplied by the
/// caller, which knows the block the line sat in.
#[must_use]
pub fn parse_unit(
    body: &str,
    own: bool,
    region_id: &str,
    structure_id: Option<&str>,
) -> Option<ReportUnit> {
    let without_marker = body
        .strip_prefix("* ")
        .or_else(|| body.strip_prefix("- "))
        .unwrap_or(body);

    let (without_description, description) = split_description(without_marker);
    let (head, sections, cut_unknown) = split_sections(without_description);
    let (name, unit_id, mut rest) = split_leading_id(&head)?;

    let mut bad_field = false;
    let mut unit = ReportUnit {
        unit_id,
        name,
        region_id: region_id.to_string(),
        faction_id: None,
        faction_name: None,
        own,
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
        structure_id: structure_id.map(str::to_string),
        read: UnitRead::Complete,
        line_end_unread: false,
        description,
    };

    // Fields are walked one at a time rather than split up front, because a faction name may
    // itself contain a top-level comma - so the identifier has to be found before the split.
    while let Some((field, after)) = next_top_level_field(rest, ',') {
        if let Some(flag) = matching_flag(field) {
            if crate::report::flags::Setting::Guarding
                .spellings()
                .contains(&flag)
            {
                unit.on_guard = true;
            }
            unit.flags.push(flag.to_string());
            rest = after;
            continue;
        }

        // The faction is the only other field shaped `Something (number)`, and it appears before
        // the items. A concealed faction simply leaves it out. The scan runs over the whole
        // remainder so a comma inside the faction's name is kept; a candidate carrying a `[` is
        // an item or a skill, and rejecting it is what stops the greedy scan running away.
        if unit.faction_id.is_none() && unit.items.is_empty() {
            if let Some((faction_name, faction_id, after_faction)) = split_leading_id(rest) {
                if !faction_name.contains('[') {
                    unit.faction_name = Some(faction_name);
                    unit.faction_id = Some(faction_id);
                    rest = after_faction;
                    continue;
                }
            }
        }

        if let Some(item) = parse_item_amount(field) {
            unit.items.push(item);
        } else if field.contains('[') && field.contains(']') {
            bad_field = true;
        }
        rest = after;
    }

    for (label, value) in sections {
        match label.as_str() {
            "Weight" => unit.weight = value.parse::<i64>().ok(),
            "Capacity" => unit.capacity = Some(value),
            "Skills" => unit.skills = parse_skills(&value),
            "Combat spell" => unit.combat_spell = parse_combat_spell(&value),
            "Can Study" => {
                unit.can_study = split_top_level(&value, ',')
                    .iter()
                    .filter_map(|entry| parse_combat_spell(entry))
                    .collect();
            }
            // The remaining labels - the `Ready ...` preferences and `Has visited` - are
            // recognised only so their contents are not mistaken for the unit's items or glued
            // to its last skill; nothing in the model needs them yet.
            _ => {}
        }
    }

    unit.read = if line_was_cut_short(body) || bad_field {
        if unit.items.is_empty() {
            UnitRead::Nothing
        } else {
            UnitRead::Partial
        }
    } else {
        UnitRead::Complete
    };
    // A sentence cut off a section was not read. Alone, it costs the unit none of its figures; beside
    // a real loss, the loss is what the unit is shown as (ah-lykp4).
    unit.line_end_unread = cut_unknown && unit.read == UnitRead::Complete;

    unit.men = count_men(&unit.items);
    unit.movement = crate::movement::mode::unit_movement(&unit);
    Some(unit)
}

fn parse_skills(value: &str) -> Vec<Skill> {
    if value.trim().trim_end_matches('.') == "none" {
        return Vec::new();
    }

    split_top_level(value, ',')
        .iter()
        .filter_map(|entry| parse_skill(entry))
        .collect()
}

/// Size of the unit's leading item group.
///
/// A report lists a unit's composition first and its equipment after, with no marker between them,
/// so `20 hill dwarves [HDWA], 159 silver [SILV]` gives 20 correctly while
/// `50 gnolls [GNOL], 49 orcs [ORC]` gives only 50. Summing everything that is not silver would be
/// worse, because equipment follows men far more often than a second race does.
///
/// This is now only the opening estimate. `classify_units` settles it exactly against the scraped
/// item catalogue and clears `men_estimated`; parsing keeps working without a ruleset, so the
/// estimate is what a unit carries until that pass has run.
fn count_men(items: &[ItemAmount]) -> i64 {
    items
        .first()
        .filter(|item| item.tag != "SILV")
        .map_or(0, |item| item.amount)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::report::model::CombatSpell;

    #[test]
    fn a_unit_line_that_lost_its_tail_is_not_read_completely() {
        let read = |body: &str| {
            parse_unit(body, true, "1:7,53", None)
                .expect("unit should parse")
                .read
        };

        assert_eq!(
            read("* Drones (9498), Borg (21), revealing faction, 100 gnolls"),
            UnitRead::Nothing
        );
        assert_eq!(
            read("* Drones (9498), Borg (21), revealing faction, 100 gnolls [GNOL],"),
            UnitRead::Partial
        );
        assert_eq!(
            read(
                "* Drones (9498), Borg (21), revealing faction, 100 gnolls [GNOL], \
                 170 swords [SWOR]."
            ),
            UnitRead::Complete
        );
        assert_eq!(
            read("* Drones (9498), Borg (21), 100 gnolls [GNOL], [SWOR]."),
            UnitRead::Partial
        );
    }

    /// `ah-9199`: the skills a unit may study, as the report lists them, so a STUDY of a skill the
    /// catalogue lacks but the game offers is not taken for a typo.
    #[test]
    fn reads_what_a_unit_can_study() {
        let unit = parse_unit(
            "* Ivanhoe (683), Knights (42), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: combat [COMB] 1 (30). Can Study: fire [FIRE], blasphemous ritual [BRTL].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(
            unit.can_study,
            vec![
                CombatSpell {
                    name: "fire".to_string(),
                    tag: "FIRE".to_string()
                },
                CombatSpell {
                    name: "blasphemous ritual".to_string(),
                    tag: "BRTL".to_string()
                },
            ]
        );
    }

    #[test]
    fn keeps_the_no_cross_flag() {
        let unit = parse_unit(
            "* Smidrir (9217), The Disinherited Knights (42), avoiding, behind, holding, \
             won't cross water, orc [ORC], 5 mithril [MITH].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(
            unit.flags,
            vec!["avoiding", "behind", "holding", "won't cross water"]
        );
        let tags: Vec<&str> = unit.items.iter().map(|item| item.tag.as_str()).collect();
        assert_eq!(tags, vec!["ORC", "MITH"]);
    }

    #[test]
    fn keeps_the_receiving_no_aid_flag() {
        let unit = parse_unit(
            "* Woodsmen (9431), The Disinherited Knights (42), avoiding, behind, revealing faction, \
             receiving no aid, weightless battle spoils, 10 high elves [HELF], 20 wood [WOOD].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert!(unit.flags.iter().any(|flag| flag == "receiving no aid"));
        let tags: Vec<&str> = unit.items.iter().map(|item| item.tag.as_str()).collect();
        assert_eq!(tags, vec!["HELF", "WOOD"]);
    }

    #[test]
    fn reads_an_own_unit_with_skills_and_weight() {
        let unit = parse_unit(
            "* Three of Five (793), Borg (73), behind, revealing faction, leader [LEAD]. \
             Weight: 10. Capacity: 0/0/15/0. Skills: observation [OBSE] 1 (35), combat [COMB] 3 (180).",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.unit_id, "793");
        assert_eq!(unit.name, "Three of Five");
        assert!(unit.own);
        assert_eq!(unit.faction_id.as_deref(), Some("73"));
        assert_eq!(unit.faction_name.as_deref(), Some("Borg"));
        assert_eq!(unit.flags, vec!["behind", "revealing faction"]);
        assert_eq!(unit.weight, Some(10));
        assert_eq!(unit.capacity.as_deref(), Some("0/0/15/0"));
        assert_eq!(unit.skills.len(), 2);
        assert_eq!(unit.skills[1].tag, "COMB");
        assert_eq!(unit.men, 1);
        assert_eq!(unit.combat_spell, None);
    }

    #[test]
    fn reads_an_own_unit_with_a_combat_spell() {
        let with_skills = parse_unit(
            "* Pyromancer (7954), Borg (73), mage [MAGE]. \
             Skills: fire [FIRE] 3 (180). Combat spell: fire [FIRE].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");
        assert_eq!(
            with_skills.combat_spell,
            Some(CombatSpell {
                name: "fire".to_string(),
                tag: "FIRE".to_string()
            })
        );

        let without_skills = parse_unit(
            "* Pyromancer (7955), Borg (73), mage [MAGE]. Combat spell: summon tornado [STOR].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");
        assert_eq!(
            without_skills.combat_spell,
            Some(CombatSpell {
                name: "summon tornado".to_string(),
                tag: "STOR".to_string()
            })
        );
        assert!(without_skills.skills.is_empty());
    }

    #[test]
    fn reads_a_foreign_unit_and_marks_it_as_such() {
        let unit = parse_unit(
            "- Unit (5812), Wanderers (83), avoiding, behind, hill dwarf [HDWA].",
            false,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert!(!unit.own);
        assert_eq!(unit.faction_name.as_deref(), Some("Wanderers"));
        assert_eq!(unit.items.len(), 1);
        assert_eq!(unit.men, 1);
    }

    #[test]
    fn keeps_a_unit_whose_name_contains_a_comma() {
        let unit = parse_unit(
            "* Smith, Jones (100), Wanderers (29), behind, 10 humans [HUMN].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.name, "Smith, Jones");
        assert_eq!(unit.unit_id, "100");
        assert_eq!(unit.faction_name.as_deref(), Some("Wanderers"));
        assert_eq!(unit.men, 10);
    }

    #[test]
    fn keeps_a_faction_whose_name_contains_a_comma() {
        let unit = parse_unit(
            "- Unit (5812), Wanderers, Inc (83), avoiding, hill dwarf [HDWA].",
            false,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.faction_name.as_deref(), Some("Wanderers, Inc"));
        assert_eq!(unit.faction_id.as_deref(), Some("83"));
        assert_eq!(unit.flags, vec!["avoiding".to_string()]);
        assert_eq!(unit.items.len(), 1);
    }

    #[test]
    fn reads_names_containing_other_punctuation() {
        // The colon row is safe because `split_sections` only cuts at `. <Label>:` for a label in
        // its closed set, and `Note:` is not one - see the module comment on SECTION_LABELS.
        let cases = [
            (
                "- Advanced Carpentry Inc. (13762), Wanderers (29), 1 leader [LEAD].",
                "Advanced Carpentry Inc.",
                "13762",
            ),
            (
                "- -= [0] =- (7323), Wanderers (29), 1 leader [LEAD].",
                "-= [0] =-",
                "7323",
            ),
            (
                "- Ranger (scout) (7323), Wanderers (29), 1 leader [LEAD].",
                "Ranger (scout)",
                "7323",
            ),
            (
                "- Smiley :) (100), Wanderers (29), 1 leader [LEAD].",
                "Smiley :)",
                "100",
            ),
            (
                "- Note: Bob (100), Wanderers (29), 1 leader [LEAD].",
                "Note: Bob",
                "100",
            ),
            (
                "- Bob; Jones (100), Wanderers (29), 1 leader [LEAD].",
                "Bob; Jones",
                "100",
            ),
            (
                "- Bob's & Co (100), Wanderers (29), 1 leader [LEAD].",
                "Bob's & Co",
                "100",
            ),
            (
                "- Sea\tWolf (100), Wanderers (29), 1 leader [LEAD].",
                "Sea\tWolf",
                "100",
            ),
        ];

        for (line, expected_name, expected_id) in cases {
            let unit = parse_unit(line, false, "1:7,53", None)
                .unwrap_or_else(|| panic!("should parse: {line}"));
            assert_eq!(unit.name, expected_name, "name from: {line}");
            assert_eq!(unit.unit_id, expected_id, "id from: {line}");
        }
    }

    #[test]
    fn records_a_guard_flag_that_precedes_the_faction() {
        let unit = parse_unit(
            "- City Guard (89), on guard, The Guardsmen (1), 80 leaders [LEAD], 80 swords [SWOR].",
            false,
            "1:13,63",
            None,
        )
        .expect("unit should parse");

        assert!(unit.on_guard);
        assert_eq!(unit.faction_id.as_deref(), Some("1"));
        assert_eq!(unit.men, 80);
        assert_eq!(unit.items.len(), 2);
    }

    #[test]
    fn keeps_a_unit_whose_faction_is_concealed() {
        let unit = parse_unit(
            "- Sneaker (1691), avoiding, behind, 1 nomad [NOMA].",
            false,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.faction_id, None);
        assert_eq!(unit.items.len(), 1);
    }

    #[test]
    fn does_not_split_a_name_that_contains_punctuation() {
        let unit = parse_unit(
            "- -= 0 =- (7323), The Lord of Drama (29), avoiding, high elf [HELF].",
            false,
            "1:26,52",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.name, "-= 0 =-");
        assert_eq!(unit.unit_id, "7323");
    }

    #[test]
    fn attributes_a_unit_to_the_structure_it_sits_in() {
        let unit = parse_unit(
            "- Eastern Watch (14353), on guard, Elder Tree Forests (32), 120 hill dwarves [HDWA].",
            false,
            "1:7,53",
            Some("1"),
        )
        .expect("unit should parse");

        assert_eq!(unit.structure_id.as_deref(), Some("1"));
        assert_eq!(unit.men, 120);
    }

    #[test]
    fn treats_a_skill_list_of_none_as_empty() {
        let unit = parse_unit(
            "* Unit (1387), Borg (73), behind, 6 hill dwarves [HDWA]. Weight: 60. Skills: none.",
            true,
            "1:13,63",
            None,
        )
        .expect("unit should parse");

        assert!(unit.skills.is_empty());
        assert_eq!(unit.men, 6);
    }

    #[test]
    fn counts_only_the_leading_group_for_a_multi_race_unit() {
        // Documented limitation rather than an accident: without an item reference there is no way
        // to tell where a unit's men end and its equipment begins.
        let unit = parse_unit(
            "- Mixed Company (500), Wanderers (83), 50 leaders [LEAD], 20 nomads [NOMA].",
            false,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.men, 50, "the leading group, not the sum");
        assert_eq!(
            unit.items.len(),
            2,
            "both groups are still available as items"
        );
    }

    #[test]
    fn does_not_count_carried_silver_as_men() {
        let unit = parse_unit(
            "* Unit (1388), Borg (73), behind, 20 hill dwarves [HDWA], 159 silver [SILV].",
            true,
            "1:13,63",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.men, 20);
        assert_eq!(unit.items.len(), 2);
    }

    #[test]
    // Characterisation, not a regression: this line already parses on main (the faction is read
    // by the hardened `split_leading_id`, not by the field walk), contrary to ah-hlqc's plan. It
    // is kept because it is the only test that ties the module's depth model to something a player
    // would notice, and it pins the behaviour against a future change to that path.
    fn reads_the_items_of_a_unit_whose_faction_is_named_with_an_unclosed_bracket() {
        let unit = parse_unit(
            "* Scout (100), Wanderers :( (29), 10 humans [HUMN].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");
        assert_eq!(unit.faction_name.as_deref(), Some("Wanderers :("));
        assert_eq!(unit.faction_id.as_deref(), Some("29"));
        assert_eq!(unit.men, 10);
    }

    #[test]
    fn keeps_a_unit_whose_name_contains_an_unclosed_bracket() {
        let unit = parse_unit(
            "* Smiley :( (100), Wanderers (29), 10 humans [HUMN].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(unit.name, "Smiley :(");
        assert_eq!(unit.unit_id, "100");
        assert_eq!(unit.faction_name.as_deref(), Some("Wanderers"));
        assert_eq!(unit.men, 10);

        let square = parse_unit(
            "* Bob [x (100), Wanderers (29), 10 humans [HUMN].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(square.name, "Bob [x");
        assert_eq!(square.unit_id, "100");
        assert_eq!(square.faction_name.as_deref(), Some("Wanderers"));

        let faction = parse_unit(
            "* Scout (100), Wanderers :( (29), 10 humans [HUMN].",
            true,
            "1:7,53",
            None,
        )
        .expect("unit should parse");

        assert_eq!(faction.faction_name.as_deref(), Some("Wanderers :("));
        assert_eq!(faction.faction_id.as_deref(), Some("29"));
    }

    /// The engine writes a unit's description last, after `; ` and before the closing full stop
    /// (`unit.cpp`, `Unit::WriteReport`), so it lands inside whatever section the line ended with.
    /// ah-2mus1: the last skill then read as `stealth [STEA] 2 (90); Who goes there?` and was
    /// dropped, and a unit with one skill was shown with none.
    #[test]
    fn a_description_after_the_skills_keeps_every_skill() {
        for description in [
            "Who goes there?",
            "Who goes there.",
            "Halt!",
            "Stop; who, goes there",
        ] {
            let line = format!(
                "* Scout (1234), Borg (73), behind, leader [LEAD]. Weight: 10. \
                 Capacity: 0/0/15/0. Skills: combat [COMB] 1 (30), stealth [STEA] 2 (90); \
                 {description}."
            );
            let unit = parse_unit(&line, true, "1:1,1", None).expect("unit should parse");
            let tags: Vec<&str> = unit.skills.iter().map(|skill| skill.tag.as_str()).collect();
            assert_eq!(tags, ["COMB", "STEA"], "description {description:?}");
            assert_eq!(unit.skills[1].level, 2);
            assert_eq!(unit.read, UnitRead::Complete, "description {description:?}");
        }
    }

    #[test]
    fn a_description_after_a_single_skill_keeps_it() {
        let unit = parse_unit(
            "* Scout (1234), Borg (73), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: stealth [STEA] 2 (90); Are we there yet?.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert_eq!(unit.skills.len(), 1);
        assert_eq!(unit.skills[0].tag, "STEA");
    }

    #[test]
    fn a_description_after_can_study_and_combat_spell_is_not_read_as_either() {
        let unit = parse_unit(
            "* Mage (55), Borg (73), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: fire [FIRE] 3 (180). Combat spell: fire [FIRE]. \
             Can Study: earthquake [EQUA], force shield [FSHI]; Burn it [all]?.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        let study: Vec<&str> = unit
            .can_study
            .iter()
            .map(|spell| spell.tag.as_str())
            .collect();
        assert_eq!(study, ["EQUA", "FSHI"]);
        assert_eq!(
            unit.combat_spell.map(|spell| spell.tag),
            Some("FIRE".to_string())
        );
    }

    /// `unit.cpp`, `Unit::WriteReport`: `"; " + describe`, then the line's closing `"."` - so the
    /// description is everything between, verbatim, its own full stop included (ah-q418s).
    #[test]
    fn a_units_description_is_kept_verbatim() {
        for (written, kept) in [
            ("Who goes there?", "Who goes there?"),
            ("Who goes there.", "Who goes there."),
            ("Stop; who, goes [there]", "Stop; who, goes [there]"),
            ("Merlin's_helper", "Merlin's_helper"),
        ] {
            let line = format!(
                "* Scout (1234), Borg (73), behind, leader [LEAD]. Weight: 10. \
                 Capacity: 0/0/15/0. Skills: combat [COMB] 1 (30); {written}."
            );
            let unit = parse_unit(&line, true, "1:1,1", None).expect("unit should parse");
            assert_eq!(
                unit.description.as_deref(),
                Some(kept),
                "written {written:?}"
            );
        }
    }

    #[test]
    fn a_foreign_units_description_is_kept() {
        let unit = parse_unit(
            "- Odd; name (77), Borg; TNG (95), behind, 5 orcs [ORC]; In need [of] help?.",
            false,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert_eq!(unit.description.as_deref(), Some("In need [of] help?"));
    }

    #[test]
    fn a_unit_without_a_description_has_none() {
        for line in [
            "* Scout (1234), Borg (73), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: stealth [STEA] 2 (90).",
            "- Odd; name (77), Borg; TNG (95), behind, 5 orcs [ORC].",
        ] {
            let unit =
                parse_unit(line, line.starts_with('*'), "1:1,1", None).expect("unit should parse");
            assert_eq!(unit.description, None, "{line}");
        }
    }

    /// A foreign unit shows no sections, so the description follows its items; names may carry a
    /// `;` of their own (`astring.cpp`, `islegal`), but never a parenthesis.
    #[test]
    fn a_description_after_a_foreign_units_items_leaves_it_read_completely() {
        let unit = parse_unit(
            "- Odd; name (77), Borg; TNG (95), behind, 5 orcs [ORC]; In need [of] help?.",
            false,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert_eq!(unit.name, "Odd; name");
        assert_eq!(unit.faction_name.as_deref(), Some("Borg; TNG"));
        assert_eq!(unit.items.len(), 1);
        assert_eq!(unit.items[0].tag, "ORC");
        assert_eq!(unit.read, UnitRead::Complete);
    }

    /// ah-vcdoj: `unit.cpp`, `Unit::ReadyItem` writes `Ready weapon` with an `s` when more than one
    /// weapon is readied, and `Unit::WriteReport` puts it straight after the skills. Unrecognised,
    /// it stuck to the last skill - `sword [SWOR] 2 (90). Ready weapons: pike [PIKE]` - which then
    /// failed to read, so a unit with two skills showed one.
    #[test]
    fn a_ready_weapons_line_after_the_skills_keeps_every_skill() {
        let unit = parse_unit(
            "* Pikemen (1234), Borg (73), behind, 10 vikings [VIKI], 10 pikes [PIKE], \
             10 swords [SWOR]. Weight: 150. Capacity: 0/0/150/0. \
             Skills: combat [COMB] 2 (90), endurance [ENDU] 1 (30). \
             Ready weapons: pike [PIKE], sword [SWOR].",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        let tags: Vec<&str> = unit.skills.iter().map(|skill| skill.tag.as_str()).collect();
        assert_eq!(tags, ["COMB", "ENDU"]);
        let items: Vec<&str> = unit.items.iter().map(|item| item.tag.as_str()).collect();
        assert_eq!(items, ["VIKI", "PIKE", "SWOR"]);
        assert_eq!(unit.read, UnitRead::Complete);
    }

    /// Every preference `Unit::ReadyItem` and `Unit::MageReport` can write, in the engine's order,
    /// and the `Has visited` list `Unit::WriteReport` writes after them - which carries no colon -
    /// must each end the section before it rather than join it. Before ah-vcdoj the plural line
    /// joined the combat spell, whose tag then read as the last weapon's.
    #[test]
    fn every_preference_line_leaves_the_skills_and_study_list_whole() {
        let unit = parse_unit(
            "* Mage (55), Borg (73), leader [LEAD], 2 swords [SWOR]. Weight: 12. \
             Capacity: 0/0/15/0. Skills: fire [FIRE] 3 (180), combat [COMB] 1 (30). \
             Combat spell: fire [FIRE]. Ready weapons: sword [SWOR], pike [PIKE]. \
             Ready armor: leather armor [LARM], chain armor [CARM]. \
             Ready item: amulet of protection [AMPR]. \
             Can Study: earthquake [EQUA], force shield [FSHI]. \
             Has visited Ardenne and Valusia.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        let tags: Vec<&str> = unit.skills.iter().map(|skill| skill.tag.as_str()).collect();
        assert_eq!(tags, ["FIRE", "COMB"]);
        let study: Vec<&str> = unit
            .can_study
            .iter()
            .map(|spell| spell.tag.as_str())
            .collect();
        assert_eq!(study, ["EQUA", "FSHI"]);
        assert_eq!(
            unit.combat_spell.map(|spell| spell.tag),
            Some("FIRE".to_string())
        );
        let items: Vec<&str> = unit.items.iter().map(|item| item.tag.as_str()).collect();
        assert_eq!(items, ["LEAD", "SWOR"]);
        assert_eq!(unit.read, UnitRead::Complete);
    }

    /// `quests.cpp` records a visited region by its bare name, and `Unit::WriteReport` lists them
    /// after `. Has visited `, before any description.
    #[test]
    fn a_has_visited_list_after_the_skills_keeps_every_skill() {
        for (line, description) in [
            (
                "* Scout (1234), Borg (73), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
                 Skills: combat [COMB] 1 (30), stealth [STEA] 2 (90). Has visited Ardenne.",
                None,
            ),
            (
                "* Scout (1234), Borg (73), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
                 Skills: combat [COMB] 1 (30), stealth [STEA] 2 (90). \
                 Has visited Ardenne and Valusia; a note.",
                Some("a note"),
            ),
        ] {
            let unit = parse_unit(line, true, "1:1,1", None).expect("unit should parse");
            let tags: Vec<&str> = unit.skills.iter().map(|skill| skill.tag.as_str()).collect();
            assert_eq!(tags, ["COMB", "STEA"], "{line}");
            assert_eq!(unit.description.as_deref(), description, "{line}");
            assert_eq!(unit.read, UnitRead::Complete, "{line}");
        }
    }

    /// `ah-qz8y5`: a sentence the engine starts writing tomorrow, and SECTION_LABELS does not list,
    /// must neither cost the section before it its last entry nor go unnoticed.
    #[test]
    fn an_unknown_sentence_keeps_every_entry_before_it_and_is_reported() {
        let unit = parse_unit(
            "* Scout (1234), Borg (73), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0. \
             Skills: combat [COMB] 1 (30), stealth [STEA] 2 (90). Favourite colour: blue.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        let tags: Vec<&str> = unit.skills.iter().map(|skill| skill.tag.as_str()).collect();
        assert_eq!(tags, ["COMB", "STEA"]);
        // Everything the unit holds was read: only the end of its line was not (ah-lykp4).
        assert_eq!(unit.read, UnitRead::Complete);
        assert!(unit.line_end_unread);
    }

    #[test]
    fn an_unknown_sentence_after_can_study_or_a_combat_spell_is_reported_too() {
        let study = parse_unit(
            "* Mage (1234), Borg (73), leader [LEAD]. Skills: fire [FIRE] 1 (30). \
             Can Study: fire [FIRE], force [FORC]. Favourite colour: blue.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        let tags: Vec<&str> = study.can_study.iter().map(|s| s.tag.as_str()).collect();
        assert_eq!(tags, ["FIRE", "FORC"]);
        assert_eq!(study.read, UnitRead::Complete);
        assert!(study.line_end_unread);

        let spell = parse_unit(
            "* Mage (1234), Borg (73), leader [LEAD]. Skills: fire [FIRE] 1 (30). \
             Combat spell: fire [FIRE]. Favourite colour: blue; a note.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert_eq!(spell.combat_spell.map(|s| s.tag).as_deref(), Some("FIRE"));
        assert_eq!(spell.description.as_deref(), Some("a note"));
        assert_eq!(spell.read, UnitRead::Complete);
        assert!(spell.line_end_unread);
    }

    /// `ah-lykp4`: an unread end beside a real loss is the real loss. The full cut-short treatment
    /// wins, and the quiet marker is not set.
    #[test]
    fn an_unknown_sentence_beside_a_lost_item_keeps_the_full_treatment() {
        let bad_item = parse_unit(
            "* Scout (1234), Borg (73), 3 leaders [LEAD], [SWOR]. \
             Skills: combat [COMB] 1 (30). Favourite colour: blue.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert_eq!(bad_item.read, UnitRead::Partial);
        assert!(!bad_item.line_end_unread);

        let cut_short = parse_unit(
            "* Scout (1234), Borg (73), 3 leaders [LEAD]. Skills: combat [COMB] 1 (30). \
             Favourite colour: blue,",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert_eq!(cut_short.read, UnitRead::Partial);
        assert!(!cut_short.line_end_unread);
    }

    /// Nothing it holds was lost, so a unit with no items at all is read in full too: the unread end
    /// no longer turns it into `Nothing` (ah-lykp4).
    #[test]
    fn a_unit_with_no_items_and_only_an_unread_end_is_read_in_full() {
        let unit = parse_unit(
            "* Scout (1234), Borg (73). Skills: combat [COMB] 1 (30). Favourite colour: blue.",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert!(unit.items.is_empty());
        assert_eq!(unit.read, UnitRead::Complete);
        assert!(unit.line_end_unread);
    }

    #[test]
    fn a_unit_read_in_full_carries_no_unread_end() {
        let unit = parse_unit(
            "* Scout (1234), Borg (73), leader [LEAD]. Skills: combat [COMB] 1 (30).",
            true,
            "1:1,1",
            None,
        )
        .expect("unit should parse");
        assert_eq!(unit.read, UnitRead::Complete);
        assert!(!unit.line_end_unread);
    }
}
