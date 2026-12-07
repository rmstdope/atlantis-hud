//! A map exported by **Atlantis Little Helper** (ALH, the "AH" client), another Atlantis client.
//!
//! Its *Export Hexes* dialog (`CAhApp::ExportHexes`, `CAtlaParser::SaveOneHex` in
//! `Atlantis-PBEM/Atlantis-Little-Helper`) writes each hex in the game's own region syntax, with no
//! report header of any kind and, by default, no turn either. So [`super::parse_report_full`]
//! already reads the regions, and the file names neither a faction nor a turn: that absence, with
//! hexes present, is the whole recogniser ([`crate::is_alh_map`]). Ticking ALH's *Include turn no
//! for ACL* welds an AtlaClient stamp onto each underline instead, and such a file is read as an
//! AtlaClient map ([`super::atlaclient`]).
//!
//! Nothing in the file says when a hex was seen, so every hex is added as turn 0 - the age
//! AtlaClient itself writes for a hex it cannot date - which lets it fill only hexes the viewer's
//! map does not already know (ah-9aa9o, the navigator's choice).

/// The `merged_faction_id` a map imported from ALH is filed under.
///
/// A reserved value rather than a faction number, for the reason
/// [`super::atlaclient::ATLACLIENT_SOURCE_ID`] gives: the file names no faction, and the provenance
/// row still has to say where the hexes came from. The shell has its own copy in
/// `packages/shared/src/alhImport.ts`; nothing compiles a check between the two.
pub const ALH_SOURCE_ID: &str = "alh";

/// The name the provenance row is filed under. Unlike AtlaClient's it names no turn, because the
/// file does not carry one.
pub const ALH_SOURCE_NAME: &str = "Atlantis Little Helper";
