//! The committed report fixtures, named once. Every test in the workspace that reads a fixture
//! reads it from here, so renaming or replacing one is an edit to this file and to the file on
//! disk - and `every_fixture_on_disk_is_named_here` fails when the two disagree (ah-v2l).

/// One committed report: its const name, its file name under `tests/fixtures/reports/`, and its
/// text.
pub struct Report {
    pub name: &'static str,
    pub file: &'static str,
    pub text: &'static str,
}

macro_rules! report {
    ($name:ident, $file:literal) => {
        Report {
            name: stringify!($name),
            file: $file,
            text: include_str!(concat!("../../../tests/fixtures/reports/", $file)),
        }
    };
}

pub const G2_F42_T0: Report = report!(G2_F42_T0, "neworigins-3.0.0-g2-f42-t0.rep");
pub const G3_F42_T1: Report = report!(G3_F42_T1, "neworigins-3.0.0-g3-f42-t1.rep");
pub const G3_F42_T40: Report = report!(G3_F42_T40, "neworigins-3.0.0-g3-f42-t40.rep");
pub const G3_F42_T41: Report = report!(G3_F42_T41, "neworigins-3.0.0-g3-f42-t41.rep");
pub const G3_F42_T42: Report = report!(G3_F42_T42, "neworigins-3.0.0-g3-f42-t42.rep");
pub const G3_F42_T82: Report = report!(G3_F42_T82, "neworigins-3.0.0-g3-f42-t82.rep");
pub const G4_F17_T0: Report = report!(G4_F17_T0, "neworigins-3.0.0-g4-f17-t0.rep");
pub const G5_F21_T0: Report = report!(G5_F21_T0, "neworigins-3.0.0-g5-f21-t0.rep");
pub const G5_F21_T23: Report = report!(G5_F21_T23, "neworigins-3.0.0-g5-f21-t23.rep");
pub const G5_F21_T24: Report = report!(G5_F21_T24, "neworigins-3.0.0-g5-f21-t24.rep");
pub const G5_F21_T25: Report = report!(G5_F21_T25, "neworigins-3.0.0-g5-f21-t25.rep");
pub const G5_F21_T39: Report = report!(G5_F21_T39, "neworigins-3.0.0-g5-f21-t39.rep");
pub const G7_F39_T17: Report = report!(G7_F39_T17, "neworigins-3.0.0-g7-f39-t17.rep");
pub const G7_F39_T18: Report = report!(G7_F39_T18, "neworigins-3.0.0-g7-f39-t18.rep");
pub const G7_F62_T0: Report = report!(G7_F62_T0, "neworigins-3.0.0-g7-f62-t0.rep");
pub const G7_F62_T17: Report = report!(G7_F62_T17, "neworigins-3.0.0-g7-f62-t17.rep");
pub const G7_F62_T18: Report = report!(G7_F62_T18, "neworigins-3.0.0-g7-f62-t18.rep");
pub const G7_F62_T20: Report = report!(G7_F62_T20, "neworigins-3.0.0-g7-f62-t20.rep");
pub const G7_F95_T55: Report = report!(G7_F95_T55, "neworigins-3.0.0-g7-f95-t55.rep");
pub const G7_F95_T70: Report = report!(G7_F95_T70, "neworigins-3.0.0-g7-f95-t70.rep");
pub const G7_F95_T71: Report = report!(G7_F95_T71, "neworigins-3.0.0-g7-f95-t71.rep");
pub const G7_F95_T72: Report = report!(G7_F95_T72, "neworigins-3.0.0-g7-f95-t72.rep");
pub const G7_F95_T74: Report = report!(G7_F95_T74, "neworigins-3.0.0-g7-f95-t74.rep");
pub const G8_F73_T1: Report = report!(G8_F73_T1, "neworigins-3.0.0-g8-f73-t1.rep");
pub const G8_F73_T2: Report = report!(G8_F73_T2, "neworigins-3.0.0-g8-f73-t2.rep");
pub const G8_F73_T71: Report = report!(G8_F73_T71, "neworigins-3.0.0-g8-f73-t71.rep");

/// Every New Origins fixture, for the lockstep test and for anything that walks them all
/// (`parse_real_reports`).
pub const ALL: &[&Report] = &[
    &G2_F42_T0,
    &G3_F42_T1,
    &G3_F42_T40,
    &G3_F42_T41,
    &G3_F42_T42,
    &G3_F42_T82,
    &G4_F17_T0,
    &G5_F21_T0,
    &G5_F21_T23,
    &G5_F21_T24,
    &G5_F21_T25,
    &G5_F21_T39,
    &G7_F39_T17,
    &G7_F39_T18,
    &G7_F62_T0,
    &G7_F62_T17,
    &G7_F62_T18,
    &G7_F62_T20,
    &G7_F95_T55,
    &G7_F95_T70,
    &G7_F95_T71,
    &G7_F95_T72,
    &G7_F95_T74,
    &G8_F73_T1,
    &G8_F73_T2,
    &G8_F73_T71,
];

pub const NEWAGE_ARCANUM_F3_T2: Report = report!(
    NEWAGE_ARCANUM_F3_T2,
    "newage-arcanum/newage-arcanum-f3-t2.rep"
);
pub const NEWAGE_ARCANUM_F3_T83: Report = report!(
    NEWAGE_ARCANUM_F3_T83,
    "newage-arcanum/newage-arcanum-f3-t83.rep"
);
pub const NEWAGE_ARCANUM_F3_T84: Report = report!(
    NEWAGE_ARCANUM_F3_T84,
    "newage-arcanum/newage-arcanum-f3-t84.rep"
);
pub const NEWAGE_ARCANUM_F5_T2: Report = report!(
    NEWAGE_ARCANUM_F5_T2,
    "newage-arcanum/newage-arcanum-f5-t2.rep"
);
pub const NEWAGE_ARCANUM_F5_T83: Report = report!(
    NEWAGE_ARCANUM_F5_T83,
    "newage-arcanum/newage-arcanum-f5-t83.rep"
);
pub const NEWAGE_ARCANUM_F5_T84: Report = report!(
    NEWAGE_ARCANUM_F5_T84,
    "newage-arcanum/newage-arcanum-f5-t84.rep"
);

/// Opt-in Arcanum corpus, kept out of the Origins/default-ruleset sweeps.
/// Names use server API turns, not HUD's date-derived turns; see the fixture README.
pub const ALL_NEWAGE_ARCANUM_REPORTS: &[&Report] = &[
    &NEWAGE_ARCANUM_F3_T2,
    &NEWAGE_ARCANUM_F3_T83,
    &NEWAGE_ARCANUM_F3_T84,
    &NEWAGE_ARCANUM_F5_T2,
    &NEWAGE_ARCANUM_F5_T83,
    &NEWAGE_ARCANUM_F5_T84,
];

/// One committed mage sheet: the report it was exported from, the unit ids it was exported with,
/// and its text.
///
/// The unit-id list is what makes the fixture reproducible: `export_mage_sheet` never asks the
/// ruleset who is a mage, so the ids are the whole definition of what the sheet contains.
pub struct MageSheet {
    pub name: &'static str,
    pub file: &'static str,
    /// The committed report `export_mage_sheet` was run over.
    pub source: &'static Report,
    /// The unit ids it was given, ascending.
    pub mages: &'static [&'static str],
    pub text: &'static str,
}

macro_rules! mage_sheet {
    ($name:ident, $file:literal, $source:expr, $mages:expr) => {
        MageSheet {
            name: stringify!($name),
            file: $file,
            source: &$source,
            mages: &$mages,
            text: include_str!(concat!("../../../tests/fixtures/mage-sheets/", $file)),
        }
    };
}

pub const MAGES_G7_F39_T17: MageSheet = mage_sheet!(
    MAGES_G7_F39_T17,
    "mages-neworigins-3.0.0-g7-f39-t17.txt",
    G7_F39_T17,
    ["1447", "1448", "7310", "7311"]
);
pub const MAGES_G7_F39_T18: MageSheet = mage_sheet!(
    MAGES_G7_F39_T18,
    "mages-neworigins-3.0.0-g7-f39-t18.txt",
    G7_F39_T18,
    ["1447", "1448", "7310", "7311", "7722"]
);
pub const MAGES_G7_F39_T18_TRIMMED: MageSheet = mage_sheet!(
    MAGES_G7_F39_T18_TRIMMED,
    "mages-neworigins-3.0.0-g7-f39-t18-trimmed.txt",
    G7_F39_T18,
    ["7310", "7722"]
);
pub const MAGES_G7_F62_T18: MageSheet = mage_sheet!(
    MAGES_G7_F62_T18,
    "mages-neworigins-3.0.0-g7-f62-t18.txt",
    G7_F62_T18,
    ["916", "1656", "1657", "1658", "1659"]
);

/// Every committed mage sheet, for the lockstep test and for anything that walks them all.
pub const ALL_MAGE_SHEETS: &[&MageSheet] = &[
    &MAGES_G7_F39_T17,
    &MAGES_G7_F39_T18,
    &MAGES_G7_F39_T18_TRIMMED,
    &MAGES_G7_F62_T18,
];

/// One committed AtlaClient map export: a map written by AtlaClient, another Atlantis client, in
/// the game's own region syntax with a turn stamp welded onto each region's underline.
///
/// These live in `tests/fixtures/atlaclient/` rather than beside the reports for the same reason
/// the mage sheets do: every guard over `tests/fixtures/reports/` lists `.rep` files only.
pub struct AtlaClientMap {
    pub name: &'static str,
    pub file: &'static str,
    /// The turn the file was written on, as its stamps say.
    pub file_turn: u32,
    pub text: &'static str,
}

macro_rules! atlaclient_map {
    ($name:ident, $file:literal, $file_turn:literal) => {
        AtlaClientMap {
            name: stringify!($name),
            file: $file,
            file_turn: $file_turn,
            text: include_str!(concat!("../../../tests/fixtures/atlaclient/", $file)),
        }
    };
}

pub const ATLACLIENT_T16: AtlaClientMap =
    atlaclient_map!(ATLACLIENT_T16, "atlaclient-map-t16.txt", 16);

/// Every committed AtlaClient map, for the lockstep test and for anything that walks them all.
pub const ALL_ATLACLIENT_MAPS: &[&AtlaClientMap] = &[&ATLACLIENT_T16];

/// A map exported by Atlantis Little Helper (the "AH" client) from its *Export Hexes* dialog, as it
/// writes one by default: the game's own region blocks with no report header and no turn stamp, so
/// it names neither a faction nor a turn (ah-9aa9o). See `tests/fixtures/alh/README.md`.
pub const ALH_EXPORT: &str = include_str!("../../../tests/fixtures/alh/alh-export.txt");

/// The shipped ruleset, `config/public/ruleset.json`, which the tests parse against.
pub const RULESET_JSON: &str = include_str!("../../../config/public/ruleset.json");

/// The committed New Age Arcanum ruleset, `config/public/ruleset-newage-arcanum.json`.
pub const NEWAGE_ARCANUM_RULESET_JSON: &str =
    include_str!("../../../config/public/ruleset-newage-arcanum.json");

/// The committed New Age Trident ruleset, `config/public/ruleset-newage-trident.json`.
pub const NEWAGE_TRIDENT_RULESET_JSON: &str =
    include_str!("../../../config/public/ruleset-newage-trident.json");

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::fs;

    /// Parses `neworigins-3.0.0-g<G>-f<F>-t<T>.rep` into its `(G, F, T)` number strings.
    fn parse_gft(file: &str) -> Option<(&str, &str, &str)> {
        let stem = file.strip_suffix(".rep")?;
        let mut parts = stem.rsplitn(3, '-');
        let t = parts.next()?.strip_prefix('t')?;
        let f = parts.next()?.strip_prefix('f')?;
        let g = parts.next()?.rsplit('-').next()?.strip_prefix('g')?;
        Some((g, f, t))
    }

    fn fixtures_dir() -> std::path::PathBuf {
        std::path::Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/fixtures/reports"
        ))
        .to_path_buf()
    }

    #[test]
    fn every_fixture_on_disk_is_named_here() {
        let on_disk: BTreeSet<String> = fs::read_dir(fixtures_dir())
            .expect("tests/fixtures/reports should exist")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".rep"))
            .collect();
        let named: BTreeSet<String> = ALL.iter().map(|report| report.file.to_string()).collect();

        let on_disk_only: Vec<_> = on_disk.difference(&named).collect();
        let named_only: Vec<_> = named.difference(&on_disk).collect();
        assert!(
            on_disk_only.is_empty() && named_only.is_empty(),
            "fixtures on disk but not named: {on_disk_only:?}; named but missing from disk: {named_only:?}"
        );
    }

    #[test]
    fn every_arcanum_report_on_disk_is_named_here() {
        let on_disk: BTreeSet<String> = fs::read_dir(fixtures_dir().join("newage-arcanum"))
            .expect("Arcanum report directory should exist")
            .map(|entry| {
                entry
                    .expect("Arcanum report entry should be readable")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .filter(|name| name.ends_with(".rep"))
            .map(|name| format!("newage-arcanum/{name}"))
            .collect();
        let named: BTreeSet<String> = ALL_NEWAGE_ARCANUM_REPORTS
            .iter()
            .map(|report| report.file.to_string())
            .collect();
        assert_eq!(on_disk, named);
        assert!(!named.is_empty());
    }

    #[test]
    fn arcanum_names_follow_the_file_and_embed_reports() {
        for report in ALL_NEWAGE_ARCANUM_REPORTS {
            let tail = report
                .file
                .strip_prefix("newage-arcanum/newage-arcanum-")
                .and_then(|name| name.strip_suffix(".rep"))
                .expect("Arcanum fixture filename should identify faction and server turn");
            assert_eq!(
                report.name,
                format!("NEWAGE_ARCANUM_{}", tail.to_uppercase().replace('-', "_"))
            );
            assert!(
                report
                    .text
                    .lines()
                    .any(|line| line == "Atlantis Report For:"),
                "{} should contain a report header",
                report.file
            );
        }
    }

    #[test]
    fn names_follow_the_file() {
        for report in ALL {
            let (g, f, t) = parse_gft(report.file).unwrap_or_else(|| {
                panic!(
                    "fixture file name {:?} does not match the expected pattern",
                    report.file
                )
            });
            let expected = format!("G{g}_F{f}_T{t}");
            assert_eq!(
                report.name, expected,
                "const name for {:?} should be {expected}",
                report.file
            );
        }
    }

    fn atlaclient_dir() -> std::path::PathBuf {
        std::path::Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/fixtures/atlaclient"
        ))
        .to_path_buf()
    }

    #[test]
    fn every_atlaclient_map_on_disk_is_named_here() {
        let on_disk: BTreeSet<String> = fs::read_dir(atlaclient_dir())
            .expect("tests/fixtures/atlaclient should exist")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".txt"))
            .collect();
        let named: BTreeSet<String> = ALL_ATLACLIENT_MAPS
            .iter()
            .map(|map| map.file.to_string())
            .collect();

        let on_disk_only: Vec<_> = on_disk.difference(&named).collect();
        let named_only: Vec<_> = named.difference(&on_disk).collect();
        assert!(
            on_disk_only.is_empty() && named_only.is_empty(),
            "AtlaClient maps on disk but not named: {on_disk_only:?}; named but missing from disk: {named_only:?}"
        );
    }

    fn mage_sheets_dir() -> std::path::PathBuf {
        std::path::Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/fixtures/mage-sheets"
        ))
        .to_path_buf()
    }

    #[test]
    fn every_mage_sheet_on_disk_is_named_here() {
        let on_disk: BTreeSet<String> = fs::read_dir(mage_sheets_dir())
            .expect("tests/fixtures/mage-sheets should exist")
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".txt"))
            .collect();
        let named: BTreeSet<String> = ALL_MAGE_SHEETS
            .iter()
            .map(|sheet| sheet.file.to_string())
            .collect();

        let on_disk_only: Vec<_> = on_disk.difference(&named).collect();
        let named_only: Vec<_> = named.difference(&on_disk).collect();
        assert!(
            on_disk_only.is_empty() && named_only.is_empty(),
            "mage sheets on disk but not named: {on_disk_only:?}; named but missing from disk: {named_only:?}"
        );
    }

    /// `mages-neworigins-3.0.0-g7-f39-t18-trimmed.txt` must be named `MAGES_G7_F39_T18_TRIMMED`:
    /// the `g<n>-f<n>-t<n>[-variant]` tail, uppercased, dashes to underscores, prefixed `MAGES_`.
    #[test]
    fn mage_sheet_names_follow_the_file() {
        for sheet in ALL_MAGE_SHEETS {
            let tail = sheet
                .file
                .strip_prefix("mages-")
                .and_then(|rest| rest.strip_suffix(".txt"))
                .and_then(|rest| rest.split_once("-g"))
                .map(|(_, tail)| format!("g{tail}"))
                .unwrap_or_else(|| {
                    panic!(
                        "mage sheet file name {:?} does not match the expected pattern",
                        sheet.file
                    )
                });
            let expected = format!("MAGES_{}", tail.to_uppercase().replace('-', "_"));
            assert_eq!(
                sheet.name, expected,
                "const name for {:?} should be {expected}",
                sheet.file
            );
        }
    }
}
