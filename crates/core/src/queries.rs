//! The core's stateless queries, declared once for both shells (ah-w83n).
//!
//! Each entry below is a query the UI may ask of the core: its name, its parameters, what it
//! answers and how. From this one declaration come
//!
//! - a plain Rust function of the same name, for the core's own callers and tests;
//! - [`QUERY_NAMES`], every declared name;
//! - [`answer`], which decodes a query's arguments from any serde `Deserializer` as a positional
//!   sequence and streams its answer into any serde `Serializer`. The desktop's one `query` Tauri
//!   command and the browser's one `query` wasm export are thin calls into it, so neither shell is
//!   edited when a query is added;
//! - under `cargo test`, the TypeScript signatures in
//!   `packages/core-client/src/generated/CoreQueries.ts`, from which both TypeScript adapters derive
//!   their methods.
//!
//! Adding a query is therefore the core function, one entry here, `cargo test -p atlantis-hud-core
//! --lib export_bindings_` to regenerate the TypeScript, and the caller. A query belongs here when
//! it needs nothing from either shell (no database, no games directory) and its parameter and
//! answer types are ts-rs bindings; anything shell-specific stays a hand-written command.
//!
//! Every body answers `Result<_, String>`: an `Err` is how both shells reject, and one shape keeps
//! the dispatcher uniform. An infallible query writes `Ok(..)`.

use std::sync::Arc;

use serde::Deserializer;

use crate::cache::with_global;
use crate::known_map::KnownMap;
use crate::movement::passages::PassageClaim;
use crate::movement::request::RoutePlanResponse;
use crate::orders::effects::OrdersPreviewResponse;
use crate::orders::request::{PreviewOrdersRequest, ValidateOrdersRequest};
use crate::orders::shelter::ShelterSeat;
use crate::report::battle::RosterSkills;
use crate::report::ParsedReport;
use crate::trade::TradeRoute;
use crate::{EngineInfo, OrderValidationResult};

/// Reads a query's positional arguments through `visitor`, which takes exactly the declared number.
///
/// A query without parameters reads nothing, so whatever a caller sends for it (`[]`, `null`) is
/// fine. Every other query reads a sequence through its own visitor (see `core_queries!`), which
/// refuses too few elements *and* too many itself, rather than trusting each format's tuple support
/// to do so: serde_json refuses a leftover element, but serde-wasm-bindgen reads a tuple as a plain
/// sequence and never checks, so the two shells would disagree about a stray argument.
fn decode<'de, D, V>(args: D, arity: usize, visitor: V) -> Result<V::Value, String>
where
    D: Deserializer<'de>,
    V: serde::de::Visitor<'de>,
{
    let decoded = if arity == 0 {
        drop(args);
        serde::de::value::SeqDeserializer::<_, serde::de::value::Error>::new(
            std::iter::empty::<()>(),
        )
        .deserialize_seq(visitor)
        .map_err(|error| error.to_string())
    } else {
        args.deserialize_seq(visitor)
            .map_err(|error| error.to_string())
    };
    decoded.map_err(|error| format!("arguments could not be read: {error}"))
}

macro_rules! core_queries {
    ($(
        $(#[doc = $doc:literal])*
        $name:ident ( $($arg:ident : $ty:ty),* $(,)? ) -> $ret:ty $body:block
    )*) => {
        $(
            $(#[doc = $doc])*
            ///
            /// # Errors
            ///
            /// Declared in [`crate::queries`]; the error is the query's own refusal.
            pub fn $name($($arg: $ty),*) -> Result<$ret, String> $body
        )*

        /// Every declared query, by the name a shell asks for it under, in declaration order.
        pub const QUERY_NAMES: &[&str] = &[$(stringify!($name)),*];

        /// Answers the query called `name`: its arguments decoded from `args` as a positional
        /// sequence, its answer serialized into `out`.
        ///
        /// # Errors
        ///
        /// `unknown core query "<name>"` for a name nobody declared; `arguments could not be read:
        /// …` for arguments of the wrong number or shape; otherwise the query's own refusal, or the
        /// serializer's.
        pub fn answer<'de, D, S>(name: &str, args: D, out: S) -> Result<S::Ok, String>
        where
            D: Deserializer<'de>,
            S: serde::Serializer,
        {
            match name {
                $(
                    stringify!($name) => {
                        const ARITY: usize = <[&str]>::len(&[$(stringify!($arg)),*]);

                        /// Exactly `ARITY` elements, each as its declared type, and nothing after.
                        struct Positional;

                        impl<'v> serde::de::Visitor<'v> for Positional {
                            type Value = ($($ty,)*);

                            fn expecting(
                                &self,
                                formatter: &mut std::fmt::Formatter,
                            ) -> std::fmt::Result {
                                write!(formatter, "{ARITY} positional arguments")
                            }

                            #[allow(unused_mut, unused_variables)]
                            fn visit_seq<A: serde::de::SeqAccess<'v>>(
                                self,
                                mut seq: A,
                            ) -> Result<Self::Value, A::Error> {
                                let mut read = 0usize;
                                $(
                                    let $arg: $ty = seq.next_element()?.ok_or_else(|| {
                                        serde::de::Error::invalid_length(read, &self)
                                    })?;
                                    read += 1;
                                )*
                                // Count every stray, so the refusal names the length actually sent.
                                let mut sent = read;
                                while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {
                                    sent += 1;
                                }
                                if sent > read {
                                    return Err(serde::de::Error::invalid_length(sent, &self));
                                }
                                Ok(($($arg,)*))
                            }
                        }

                        let ($($arg,)*) = decode(args, ARITY, Positional)?;
                        serde::Serialize::serialize(&$name($($arg),*)?, out)
                            .map_err(|error| error.to_string())
                    }
                )*
                _ => Err(format!("unknown core query \"{name}\"")),
            }
        }

        /// What `CoreQueries.ts` says of each query: read off the declaration's own types by
        /// ts-rs, so the TypeScript signature cannot drift from the Rust one.
        #[cfg(test)]
        pub(crate) fn signatures(cfg: &ts_rs::Config) -> Vec<QuerySignature> {
            vec![$(
                QuerySignature {
                    name: stringify!($name),
                    doc: vec![$($doc),*],
                    params: vec![$((stringify!($arg), <$ty as ts_rs::TS>::name(cfg))),*],
                    result: <$ret as ts_rs::TS>::name(cfg),
                    imports: {
                        let mut imports = Imports { cfg, found: std::collections::BTreeMap::new() };
                        $(ts_rs::TypeVisitor::visit::<$ty>(&mut imports);)*
                        ts_rs::TypeVisitor::visit::<$ret>(&mut imports);
                        imports.found
                    },
                }
            ),*]
        }
    };
}

core_queries! {
    /// Canonical engine metadata.
    get_engine_info() -> EngineInfo {
        Ok(crate::engine_info())
    }

    /// Every combat skill the report's battle rosters disclosed, in report order.
    ///
    /// Deliberately **not** through the cache: the only caller is a scan over many stored turns,
    /// and the cache holds one report, so going through it would evict the player's open turn on
    /// every iteration and make the next order-validation keystroke re-parse it.
    roster_skills(raw_report: String) -> Vec<RosterSkills> {
        Ok(crate::report::battle::roster_skills(
            &crate::report::parse_report_full(&raw_report).battles,
        ))
    }

    /// Every crossing of an inner passage this turn's own orders claim.
    ///
    /// Deliberately **not** through the cache, for the reason `roster_skills` gives. The ruleset is
    /// taken because an orders document is read against a world's own comment syntax
    /// (`ah-g9sf.3`); one that will not parse falls back to `None`.
    ///
    /// A claim, not a fact: only the next turn's report can say where the unit came out.
    passage_claims(raw_report: String, orders_document: String, ruleset_json: String) -> Vec<PassageClaim> {
        let report = crate::report::parse_report_full(&raw_report);
        let ruleset = crate::movement::rules::Ruleset::from_json(&ruleset_json).ok();
        let written =
            crate::movement::fleet::WrittenMovement::from_document(&orders_document, ruleset.as_ref());
        // Whether a TEACH replaces a MOVE IN turns on what the unit is made of, which only a
        // classified report states - unclassified, every headcount is an estimate and every TEACH
        // "cannot say". Classified only then, since this runs over many stored turns (`ah-0x6x`).
        let ordered = match &ruleset {
            Some(rules) if written.waits_on_teachers() => {
                let mut classified = report.clone();
                crate::report::classify_units(&mut classified, rules);
                written.settle(&classified, &orders_document, Some(rules))
            }
            _ => written.settle(&report, &orders_document, ruleset.as_ref()),
        };
        Ok(crate::movement::passages::passage_claims(&report, &ordered))
    }

    /// How many mages each structure in the report seats - the study planner's shelters, from the
    /// one rule the magic-study check reads (ah-29p5). `seats` is null where the catalogue cannot
    /// say. Rejects only when the ruleset cannot be read.
    shelter_seats(raw_report: String, ruleset_json: String) -> Vec<ShelterSeat> {
        with_global(|cache| crate::orders::shelter::shelter_seats_in(cache, &raw_report, &ruleset_json))
    }

    /// Parses a report and counts each unit's men against the catalogue, through the cache every
    /// other query uses, so the planner and the validator that follow re-parse nothing.
    parse_report_classified(raw_report: String, ruleset_json: String) -> Arc<ParsedReport> {
        Ok(with_global(|cache| {
            crate::movement::request::parse_and_classify(cache, &raw_report, &ruleset_json)
        }))
    }

    /// Validates one draft of orders and returns structured diagnostics.
    ///
    /// With the request's report the answer covers the checks that read what each unit holds and
    /// where it stands; without one it is the syntax check alone. The report goes through the
    /// cache, so the whole-map pass this runs on each keystroke re-parses nothing.
    validate_orders(request: ValidateOrdersRequest) -> OrderValidationResult {
        Ok(with_global(|cache| {
            crate::orders::request::validate_orders_request(cache, &request)
        }))
    }

    /// Every order name, so the shell need not keep a copy of its own.
    order_commands(ruleset_json: Option<String>) -> Vec<String> {
        let ruleset =
            with_global(|cache| ruleset_json.as_deref().and_then(|json| cache.ruleset(json).ok()));
        Ok(crate::order_commands(ruleset.as_deref())
            .into_iter()
            .map(str::to_string)
            .collect())
    }

    /// Every word the rules know, uppercase and sorted: the order names, the grammar's own fixed
    /// words, and - when a ruleset is passed - the item and skill tags and the words of their names.
    /// What Order OCD uppercases as the player types.
    order_vocabulary(ruleset_json: Option<String>) -> Vec<String> {
        let ruleset =
            with_global(|cache| ruleset_json.as_deref().and_then(|json| cache.ruleset(json).ok()));
        Ok(crate::order_vocabulary(ruleset.as_deref()))
    }

    /// The known map inside one rectangle, written out as report-shaped text, byte for byte the
    /// same on either shell. Rejects when the remembered regions or the request cannot be read; an
    /// empty rectangle is a header and no regions.
    export_map(raw_report: String, remembered_json: String, request_json: String) -> String {
        with_global(|cache| {
            crate::report::export::export_map_text(cache, &raw_report, &remembered_json, &request_json)
        })
    }

    /// Every named unit written out as a report fragment an ally can read back. The unit ids are a
    /// JSON array; the caller decides who is a mage, so the core never asks the ruleset. Rejects
    /// when the unit ids cannot be read; an empty list is a header and no units.
    export_mage_sheet(raw_report: String, unit_ids_json: String) -> String {
        with_global(|cache| {
            crate::report::export::export_mage_sheet_text(cache, &raw_report, &unit_ids_json)
        })
    }

    /// Plans a route for one unit to `destination` (a hex id, `1:36,2`) over the current report and
    /// the remembered map. A route that cannot be planned resolves with a named `problem`; only an
    /// unusable ruleset or unreadable memory rejects.
    ///
    /// `map_json` is the game's own map shape - `{"width":..,"height":..,"wrapX":..,"wrapY":..}` -
    /// or the empty string for a game that never recorded one. It is what lets a route into
    /// unexplored country cross the wrap seam rather than walking off the map; empty leaves the
    /// arithmetic as it was, because a guessed width would put a seam where there is none.
    ///
    /// `carrying_json` is the empty string, or a JSON object of item tag to how many the unit will
    /// hold when it moves (`{"HORS":40}`): the route is planned for the unit as this month's GIVE
    /// and TAKE leave it. Each tag named replaces the report's amount; the rest stay as reported.
    /// The Movement panel passes none; an assistant planning a unit it is about to load passes one
    /// (ah-a97xg.3).
    plan_route(
        ruleset_json: String,
        raw_report: String,
        remembered_json: String,
        unit_id: String,
        destination: String,
        map_json: String,
        carrying_json: String,
    ) -> RoutePlanResponse {
        with_global(|cache| {
            crate::movement::request::plan_on_map(
                cache,
                &ruleset_json,
                &raw_report,
                &remembered_json,
                &unit_id,
                &destination,
                &map_json,
                &carrying_json,
            )
        })
    }

    /// Everything the faction knows about the map, resolved once by the core - the rules the
    /// planner and the risk heuristic use, so a display built over it cannot disagree with them
    /// about who is in a hex.
    ///
    /// Pass the ruleset when it is to hand so units carry exact men counts (a classified parse),
    /// `null` for the unclassified parse. Rejects only when the remembered regions cannot be read.
    known_map(raw_report: String, ruleset_json: Option<String>, remembered_json: String) -> KnownMap {
        with_global(|cache| {
            crate::known_map::known_map_json(
                cache,
                &raw_report,
                ruleset_json.as_deref(),
                &remembered_json,
            )
        })
    }

    /// Every trade worth making in the map the faction has seen, best first. Rejects only when the
    /// ruleset cannot be used or the remembered regions cannot be read; nothing to trade is an
    /// empty list.
    trade_routes(
        ruleset_json: String,
        raw_report: String,
        remembered_json: String,
        map_json: String,
    ) -> Vec<TradeRoute> {
        with_global(|cache| {
            crate::trade::trade_routes_on_map(
                cache,
                &ruleset_json,
                &raw_report,
                &remembered_json,
                &map_json,
            )
        })
    }

    /// What the orders document makes of the faction's units, region by region. Rejects only when
    /// the ruleset or the remembered regions cannot be read; orders that change nothing are an
    /// empty answer.
    preview_orders(request: PreviewOrdersRequest) -> OrdersPreviewResponse {
        with_global(|cache| crate::orders::request::preview_orders_request(cache, &request))
    }
}

/// One query as `CoreQueries.ts` declares it.
#[cfg(test)]
pub(crate) struct QuerySignature {
    name: &'static str,
    /// The declaration's doc comment, one literal per line, as rustdoc hands it over.
    doc: Vec<&'static str>,
    /// Each parameter's Rust name and TypeScript type.
    params: Vec<(&'static str, String)>,
    result: String,
    /// Import path to the one type each generated file exports.
    imports: std::collections::BTreeMap<String, String>,
}

/// Collects the generated types a signature names, together with their import paths.
#[cfg(test)]
struct Imports<'a> {
    cfg: &'a ts_rs::Config,
    found: std::collections::BTreeMap<String, String>,
}

#[cfg(test)]
impl ts_rs::TypeVisitor for Imports<'_> {
    fn visit<T: ts_rs::TS + 'static + ?Sized>(&mut self) {
        if let Some(dependency) = ts_rs::Dependency::from_ty::<T>(self.cfg) {
            // Relative to the export directory, which is where `CoreQueries.ts` itself is written.
            let path = dependency.output_path.to_string_lossy().replace('\\', "/");
            let path = path.trim_end_matches(".ts");
            let path = if path.starts_with("../") {
                path.to_owned()
            } else {
                format!("./{path}")
            };
            self.found.insert(path, dependency.ts_name);
        }
        T::visit_generics(self);
    }
}

#[cfg(test)]
fn camel_case(snake: &str) -> String {
    let mut camel = String::with_capacity(snake.len());
    let mut upper = false;
    for character in snake.chars() {
        if character == '_' {
            upper = true;
        } else if upper {
            camel.extend(character.to_uppercase());
            upper = false;
        } else {
            camel.push(character);
        }
    }
    camel
}

/// The text of `CoreQueries.ts`: the type both TypeScript adapters implement, and the name table
/// they build their methods from.
#[cfg(test)]
fn render_typescript(signatures: &[QuerySignature]) -> String {
    let mut imports = std::collections::BTreeMap::new();
    for signature in signatures {
        imports.extend(
            signature
                .imports
                .iter()
                .map(|(path, name)| (path.clone(), name.clone())),
        );
    }

    let mut out = String::from(
        "// This file was generated from crates/core/src/queries.rs. Do not edit this file manually.\n\
         // Regenerate it with: cargo test -p atlantis-hud-core --lib export_bindings_\n",
    );
    for (path, name) in &imports {
        out.push_str(&format!("import type {{ {name} }} from \"{path}\";\n"));
    }
    out.push_str(
        "\n/** The core's stateless queries, one method each, answered alike on both shells. */\n\
         export type CoreQueries = {\n",
    );
    for signature in signatures {
        if !signature.doc.is_empty() {
            out.push_str("  /**\n");
            for line in &signature.doc {
                let line = line.strip_prefix(' ').unwrap_or(line);
                if line.is_empty() {
                    out.push_str("   *\n");
                } else {
                    out.push_str(&format!("   * {line}\n"));
                }
            }
            out.push_str("   */\n");
        }
        let params = signature
            .params
            .iter()
            .map(|(name, ty)| format!("{}: {ty}", camel_case(name)))
            .collect::<Vec<_>>()
            .join(", ");
        out.push_str(&format!(
            "  {}({params}): Promise<{}>;\n",
            camel_case(signature.name),
            signature.result
        ));
    }
    out.push_str(
        "};\n\n/** The name each `CoreQueries` method is asked for under, on either shell. */\n\
         export const CORE_QUERIES = {\n",
    );
    let rows = signatures
        .iter()
        .map(|signature| format!("  {}: \"{}\"", camel_case(signature.name), signature.name))
        .collect::<Vec<_>>()
        .join(",\n");
    out.push_str(&rows);
    out.push_str("\n} as const;\n");
    out
}

/// Writes `CoreQueries.ts` beside the ts-rs bindings.
///
/// Named `export_bindings_…` so the one regenerate command (`cargo test -p atlantis-hud-core --lib
/// export_bindings_`) and `scripts/checkGenerated.ts` already cover it; it reads the same
/// `TS_RS_EXPORT_DIR` ts-rs does, which `export_bindings_stay_inside_this_workspace` guards.
#[test]
fn export_bindings_core_queries() {
    let dir = std::env::var("TS_RS_EXPORT_DIR").expect("TS_RS_EXPORT_DIR, from .cargo/config.toml");
    std::fs::create_dir_all(&dir).expect("the export directory");
    let text = render_typescript(&signatures(&ts_rs::Config::from_env()));
    std::fs::write(std::path::Path::new(&dir).join("CoreQueries.ts"), text).expect("written");
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn a_report_with_two_structures() -> String {
        let mut report = String::from("Foo (1) Report\n\n");
        report.push_str("plain (1,1) in Coast, 10 peasants (orcs), $5.\n\n");
        report.push_str("Exits:\n  North : plain (1,-1) in Coast.\n\n");
        report.push_str("+ Keep [1] : Citadel.\n");
        report.push_str("+ Ark [2] : Galleon.\n");
        report
    }

    fn ask(name: &str, args: serde_json::Value) -> Result<serde_json::Value, String> {
        answer(name, args, serde_json::value::Serializer)
    }

    #[test]
    fn answers_a_declared_query_with_what_the_core_function_returns() {
        let report = a_report_with_two_structures();
        let ruleset = atlantis_hud_fixtures::RULESET_JSON;

        let answered = ask("shelter_seats", json!([report, ruleset])).expect("answered");

        let direct = crate::cache::with_global(|cache| {
            crate::orders::shelter::shelter_seats_in(cache, &report, ruleset)
        })
        .expect("a usable ruleset");
        assert_eq!(answered, serde_json::to_value(direct).expect("serializes"));
    }

    /// A turn with one of the faction's own units, `683`, standing in `1:36,4`.
    const REPORT: &str = atlantis_hud_fixtures::G3_F42_T1.text;

    #[test]
    fn answers_trade_routes_as_the_core_function_does() {
        let ruleset = atlantis_hud_fixtures::RULESET_JSON;

        let answered = ask("trade_routes", json!([ruleset, REPORT, "[]", ""])).expect("answered");

        let direct = crate::cache::with_global(|cache| {
            crate::trade::trade_routes_on_map(cache, ruleset, REPORT, "[]", "")
        })
        .expect("a usable ruleset");
        assert_eq!(answered, serde_json::to_value(direct).expect("serializes"));
    }

    #[test]
    fn answers_known_map_as_the_core_function_does_with_or_without_a_ruleset() {
        let ruleset = atlantis_hud_fixtures::RULESET_JSON;

        for given in [Some(ruleset), None] {
            let answered = ask("known_map", json!([REPORT, given, "[]"])).expect("answered");

            let direct = crate::cache::with_global(|cache| {
                crate::known_map::known_map_json(cache, REPORT, given, "[]")
            })
            .expect("readable remembered regions");
            assert_eq!(answered, serde_json::to_value(direct).expect("serializes"));
        }
    }

    #[test]
    fn answers_plan_route_as_the_core_function_does() {
        let ruleset = atlantis_hud_fixtures::RULESET_JSON;
        // Distinct and non-empty, so a body that swapped the last two arguments would disagree
        // with the direct call (or be refused), rather than pass on two empty strings.
        const MAP: &str = r#"{"width":72,"height":96,"wrapX":true,"wrapY":false}"#;
        const CARRYING: &str = r#"{"HORS":1}"#;

        let answered = ask(
            "plan_route",
            json!([ruleset, REPORT, "[]", "683", "1:36,2", MAP, CARRYING]),
        )
        .expect("answered");

        let direct = crate::cache::with_global(|cache| {
            crate::movement::request::plan_on_map(
                cache, ruleset, REPORT, "[]", "683", "1:36,2", MAP, CARRYING,
            )
        })
        .expect("a usable ruleset");
        assert!(direct.plan.is_some() || direct.problem.is_some());
        assert_eq!(answered, serde_json::to_value(direct).expect("serializes"));
    }

    fn corridor(terrain: &str, x: i32, y: i32, exits: &str) -> String {
        format!("{terrain} ({x},{y}) in Nowhere, 10 peasants (orcs), $5.\n\nExits:\n{exits}\n")
    }

    /// The query the interface calls must plan over the memory it is handed.
    ///
    /// Its desktop command once delegated with a hardcoded empty memory, so importing a second
    /// turn grew the drawn map and left the planner's graph untouched - every route stayed one
    /// step long however many turns had been imported. Moved here with the command (ah-9j8ss).
    #[test]
    fn plan_route_plans_over_the_memory_it_is_handed() {
        let ruleset = atlantis_hud_fixtures::RULESET_JSON.to_owned();
        let current = format!(
            "Foo (1) Report\n\n{}\n* Walker (900), Foo (1), leader [LEAD]. Weight: 10. Capacity: 0/0/15/0.\n",
            corridor("plain", 1, 1, "  Southeast : plain (2,2) in Nowhere.")
        );
        let far_side = crate::report::parse_report_full(&format!(
            "Foo (1) Report\n\n{}",
            corridor(
                "plain",
                2,
                2,
                "  Northwest : plain (1,1) in Nowhere.\n  Southeast : plain (3,3) in Nowhere."
            )
        ));
        let remembered = format!(
            "[{{\"region\":{},\"lastSeenTurn\":40}}]",
            serde_json::to_string(&far_side.regions[0]).expect("serializes")
        );
        let plan = |remembered: &str| {
            plan_route(
                ruleset.clone(),
                current.clone(),
                remembered.to_owned(),
                "900".to_owned(),
                "1:3,3".to_owned(),
                String::new(),
                String::new(),
            )
            .expect("the ruleset loads")
        };

        assert!(
            plan("[]")
                .plan
                .expect("the fog is crossed by estimate")
                .steps
                .iter()
                .any(|step| step.estimated),
            "one report cannot describe that far, so part of the route is invented"
        );
        assert_eq!(
            plan(&remembered)
                .plan
                .expect("a route across remembered ground")
                .steps
                .len(),
            2,
            "the memory handed in has to reach the search"
        );
    }

    #[test]
    fn refuses_an_undeclared_query_by_name() {
        assert_eq!(
            ask("no_such_query", json!([])),
            Err("unknown core query \"no_such_query\"".to_owned())
        );
    }

    #[test]
    fn refuses_arguments_of_the_wrong_arity() {
        let error = ask("shelter_seats", json!(["only the report"])).expect_err("refused");
        assert!(!error.starts_with("unknown core query"), "{error}");

        // Valid arguments plus strays: refused for the strays alone, with the length actually sent.
        let report = a_report_with_two_structures();
        let ruleset = atlantis_hud_fixtures::RULESET_JSON;
        let error = ask(
            "shelter_seats",
            json!([report, ruleset, "extra", "more", "again"]),
        )
        .expect_err("refused");
        assert_eq!(
            error,
            "arguments could not be read: invalid length 5, expected 2 positional arguments"
        );
    }

    #[test]
    fn answers_a_query_without_parameters_whatever_args_it_is_given() {
        let expected = serde_json::to_value(crate::engine_info()).expect("serializes");

        assert_eq!(ask("get_engine_info", json!([])), Ok(expected.clone()));
        assert_eq!(ask("get_engine_info", json!(null)), Ok(expected));
    }

    #[test]
    fn passes_a_query_s_own_error_through() {
        let error =
            ask("shelter_seats", json!(["Foo (1) Report\n", "not json"])).expect_err("refused");
        assert!(!error.starts_with("unknown core query"), "{error}");
        assert!(!error.starts_with("arguments"), "{error}");
    }

    #[test]
    fn names_every_declared_query_once() {
        let mut names = QUERY_NAMES.to_vec();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), QUERY_NAMES.len());
        assert!(QUERY_NAMES.contains(&"shelter_seats"));
    }
}

#[cfg(test)]
mod typescript_tests {
    use super::*;

    fn a_signature() -> QuerySignature {
        QuerySignature {
            name: "shelter_seats",
            doc: vec![
                " How many mages each structure seats.",
                "",
                " `seats` is null.",
            ],
            params: vec![
                ("raw_report", "string".to_owned()),
                ("ruleset_json", "string | null".to_owned()),
            ],
            result: "Array<ShelterSeat>".to_owned(),
            imports: [("./ShelterSeat".to_owned(), "ShelterSeat".to_owned())]
                .into_iter()
                .collect(),
        }
    }

    #[test]
    fn renders_a_query_as_a_typed_promise_and_a_name_row() {
        let rendered = render_typescript(&[a_signature()]);

        assert_eq!(
            rendered,
            [
                "// This file was generated from crates/core/src/queries.rs. Do not edit this file manually.",
                "// Regenerate it with: cargo test -p atlantis-hud-core --lib export_bindings_",
                "import type { ShelterSeat } from \"./ShelterSeat\";",
                "",
                "/** The core's stateless queries, one method each, answered alike on both shells. */",
                "export type CoreQueries = {",
                "  /**",
                "   * How many mages each structure seats.",
                "   *",
                "   * `seats` is null.",
                "   */",
                "  shelterSeats(rawReport: string, rulesetJson: string | null): Promise<Array<ShelterSeat>>;",
                "};",
                "",
                "/** The name each `CoreQueries` method is asked for under, on either shell. */",
                "export const CORE_QUERIES = {",
                "  shelterSeats: \"shelter_seats\"",
                "} as const;",
                "",
            ]
            .join("\n")
        );
    }

    #[test]
    fn imports_every_generated_type_a_signature_names_once() {
        let cfg = ts_rs::Config::from_env();
        let signatures = signatures(&cfg);

        let shelter = signatures
            .iter()
            .find(|signature| signature.name == "shelter_seats")
            .expect("declared");
        assert_eq!(shelter.result, "Array<ShelterSeat>");
        assert_eq!(
            shelter.imports.iter().collect::<Vec<_>>(),
            vec![(&"./ShelterSeat".to_owned(), &"ShelterSeat".to_owned())]
        );

        let classified = signatures
            .iter()
            .find(|signature| signature.name == "parse_report_classified")
            .expect("declared");
        assert_eq!(classified.result, "ParsedReport");
        assert!(classified.imports.contains_key("./ParsedReport"));

        let commands = signatures
            .iter()
            .find(|signature| signature.name == "order_commands")
            .expect("declared");
        assert_eq!(
            commands.params,
            vec![("ruleset_json", "string | null".to_owned())]
        );
        assert!(commands.imports.is_empty());
    }
}
