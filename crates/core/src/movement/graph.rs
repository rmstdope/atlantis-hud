//! The map a route is planned over.
//!
//! Built from what the faction has actually seen. A report describes far more than the hexes it
//! stood in: every region block names its six neighbours with their terrain and province, which is
//! enough to cost a step into one without ever having been there.
//!
//! Adjacency comes from the coordinates the report states rather than from arithmetic on our own.
//! Atlantis maps wrap east to west, the rules page never says where the seam is, and a computed
//! neighbour would be wrong exactly at the edge - where being wrong matters most. The report simply
//! names the hex on the other side.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::report::model::{Coordinate, ReportRegion, ReportUnit, Structure};
use crate::report::ParsedReport;

/// Whether a fleet that entered a land hex travelling `entered` may leave it travelling `leaving`.
///
/// `newage/trident rules/movement_sailing`: "Ships may not sail through single hex land masses and
/// must leave via the same side they entered or a side adjacent to that one." Entering travelling
/// `entered` means coming in through the side facing back the way it came, so the sides it may
/// leave by are that one and the two beside it - which is every direction except `entered` itself
/// and the two beside `entered`. Three of the six are refused, and only one of those three is the
/// opposite side.
#[must_use]
pub fn may_leave_land(entered: Direction, leaving: Direction) -> bool {
    leaving != entered && !entered.beside().contains(&leaving)
}

/// One of the six ways out of a hex.
///
/// Ordered as a report writes them, which is also clockwise from north.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    North,
    Northeast,
    Southeast,
    South,
    Southwest,
    Northwest,
}

impl Direction {
    /// Every way out of a hex, clockwise from north, as a report writes them.
    pub const ALL: [Self; 6] = [
        Self::North,
        Self::Northeast,
        Self::Southeast,
        Self::South,
        Self::Southwest,
        Self::Northwest,
    ];

    /// The two sides either side of this one.
    ///
    /// Written out rather than computed from [`Direction::ALL`]'s clockwise order, as
    /// [`Direction::opposite`] already is: the arithmetic would be one modulus away from silently
    /// wrong, and a match cannot be.
    #[must_use]
    pub fn beside(self) -> [Self; 2] {
        match self {
            Self::North => [Self::Northwest, Self::Northeast],
            Self::Northeast => [Self::North, Self::Southeast],
            Self::Southeast => [Self::Northeast, Self::South],
            Self::South => [Self::Southeast, Self::Southwest],
            Self::Southwest => [Self::South, Self::Northwest],
            Self::Northwest => [Self::Southwest, Self::North],
        }
    }

    /// The way back.
    #[must_use]
    pub fn opposite(self) -> Self {
        match self {
            Self::North => Self::South,
            Self::Northeast => Self::Southwest,
            Self::Southeast => Self::Northwest,
            Self::South => Self::North,
            Self::Southwest => Self::Northeast,
            Self::Northwest => Self::Southeast,
        }
    }

    /// How a report writes it, as in `Southwest : jungle (9,51) in Maput.`
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::North => "North",
            Self::Northeast => "Northeast",
            Self::Southeast => "Southeast",
            Self::South => "South",
            Self::Southwest => "Southwest",
            Self::Northwest => "Northwest",
        }
    }

    /// How an order writes it, as in `MOVE N NE`.
    #[must_use]
    pub fn abbreviation(self) -> &'static str {
        match self {
            Self::North => "N",
            Self::Northeast => "NE",
            Self::Southeast => "SE",
            Self::South => "S",
            Self::Southwest => "SW",
            Self::Northwest => "NW",
        }
    }

    /// Where one step this way lands on the hex lattice, as `(dx, dy)`.
    ///
    /// The lattice only holds hexes where `x + y` is even, so vertical steps move two rows and
    /// diagonal steps one row and one column.
    #[must_use]
    pub fn offset(self) -> (i32, i32) {
        match self {
            Self::North => (0, -2),
            Self::Northeast => (1, -1),
            Self::Southeast => (1, 1),
            Self::South => (0, 2),
            Self::Southwest => (-1, 1),
            Self::Northwest => (-1, -1),
        }
    }

    /// Reads either form, so `SW`, `Southwest` and `southwest` all mean the same thing.
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        let trimmed = text.trim().trim_end_matches('.');
        [
            Self::North,
            Self::Northeast,
            Self::Southeast,
            Self::South,
            Self::Southwest,
            Self::Northwest,
        ]
        .into_iter()
        .find(|direction| {
            trimmed.eq_ignore_ascii_case(direction.label())
                || trimmed.eq_ignore_ascii_case(direction.abbreviation())
        })
    }
}

/// How far a map runs, and where it joins back onto itself.
///
/// The game server's world rather than the rules: the rules page never states a size, so this
/// arrives from the game the player described rather than from a scrape.
/// TypeScript calls this same shape `MapShape`, in 66 places across 19 files, so the generated
/// binding keeps that name rather than renaming them all: one type, two names, by choice
/// (ah-8z4y.2).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, rename = "MapShape", export_to = "MapShape.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct MapGeometry {
    /// Columns, in coordinate space. A map 72 wide runs `x` from 0 to 71.
    pub width: i32,
    /// Rows, in coordinate space, counting the lattice's empty rows.
    pub height: i32,
    pub wrap_x: bool,
    pub wrap_y: bool,
    /// Every configured level's own size, when the game recorded them (ah-byqe). `width` and
    /// `height` above are then the surface's. `None` is a shape recorded before levels had sizes of
    /// their own, which still applies to every level, exactly as it always did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub levels: Option<LevelSizes>,
}

/// The size of each map level a game configured. A level left `None` was not configured.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "LevelSizes.ts"))]
#[serde(rename_all = "camelCase")]
pub struct LevelSizes {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub surface: Option<LevelSize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub underworld: Option<LevelSize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub underdeep: Option<LevelSize>,
    /// The fourth level down, which New Age reports write as `4 <dungeon>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub dungeon: Option<LevelSize>,
}

/// One level's width and height, in coordinate space.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "LevelSize.ts"))]
#[serde(rename_all = "camelCase")]
pub struct LevelSize {
    pub width: i32,
    pub height: i32,
}

impl LevelSizes {
    /// The size configured for level `z`, numbered as [`crate::report::level`] numbers them.
    #[must_use]
    pub fn at(self, z: u32) -> Option<LevelSize> {
        match z {
            crate::report::level::SURFACE => self.surface,
            crate::report::level::UNDERWORLD => self.underworld,
            crate::report::level::UNDERDEEP => self.underdeep,
            crate::report::level::ABYSS => self.dungeon,
            _ => None,
        }
    }
}

impl MapGeometry {
    /// The shape of level `z` alone, or `None` when that level has no size of its own - which
    /// every caller already reads as "the game never said".
    #[must_use]
    pub fn at_level(self, z: u32) -> Option<MapGeometry> {
        let Some(levels) = self.levels else {
            return Some(self);
        };
        levels.at(z).map(|size| MapGeometry {
            width: size.width,
            height: size.height,
            wrap_x: self.wrap_x,
            wrap_y: self.wrap_y,
            levels: None,
        })
    }

    /// Brings a coordinate back onto the map, on whichever axes this map actually wraps.
    ///
    /// A dimension that is not positive is treated as unknown rather than as an error: a zero
    /// width would otherwise divide by zero, and refusing outright would take away a route the
    /// planner could still draw approximately.
    #[must_use]
    fn wrap(self, coordinate: Coordinate) -> Coordinate {
        let x = if self.wrap_x && self.width > 0 {
            coordinate.x.rem_euclid(self.width)
        } else {
            coordinate.x
        };
        let y = if self.wrap_y && self.height > 0 {
            coordinate.y.rem_euclid(self.height)
        } else {
            coordinate.y
        };
        Coordinate {
            x,
            y,
            z: coordinate.z,
        }
    }
}

/// Reads the map shape a shell passes across the boundary.
///
/// An empty string means the game never recorded one, which is the ordinary state for every game
/// created before the app asked - so it is an answer rather than an error.
///
/// # Errors
///
/// Returns an error when the text is present but unreadable, rather than falling back to no
/// wrapping: a shell sending malformed geometry has a defect worth hearing about, and a silent
/// fallback would draw the seam wrong with nothing to say why.
pub fn geometry_from_json(map_json: &str) -> Result<Option<MapGeometry>, String> {
    if map_json.trim().is_empty() {
        return Ok(None);
    }
    serde_json::from_str(map_json)
        .map_err(|error| format!("the map shape could not be read: {error}"))
}

/// The coordinate a step lands on when the map itself cannot say.
///
/// This is the arithmetic the module header warns against, kept as the deliberate exception: an
/// order marching into unexplored country has no report-stated exit to follow, and drawing the
/// intent roughly right everywhere except across the wrap seam beats drawing nothing. Callers must
/// prefer a stated exit wherever one exists.
///
/// `geometry` is what the seam warning was about. Given the map's size, the step across the seam
/// is exact rather than approximate; given `None` - a game that never recorded one, or a ruleset
/// that declares no default - the arithmetic is exactly what it always was, because a guessed
/// width would put a seam where the map has none.
///
/// **This improves the fallback, not the primary.** A stated exit is still the map's own word and
/// still wins: a player-entered width can be wrong where a reported neighbour cannot.
#[must_use]
pub fn geometric_neighbour(
    from: Coordinate,
    direction: Direction,
    geometry: Option<MapGeometry>,
) -> Coordinate {
    let (dx, dy) = direction.offset();
    let stepped = Coordinate {
        x: from.x + dx,
        y: from.y + dy,
        z: from.z,
    };
    geometry
        .and_then(|map| map.at_level(from.z))
        .map_or(stepped, |map| map.wrap(stepped))
}

/// A hex the faction knows something about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHex {
    pub coordinate: Coordinate,
    pub terrain: String,
    pub province: String,
    /// Whether the faction has actually been here, as opposed to hearing the hex named by a
    /// neighbour's exits. Only a visited hex reports its structures and its units.
    pub visited: bool,
    /// Roads leading out of this hex. Empty for a hex we only know by name, which is not the same
    /// as knowing it has none.
    pub roads: Vec<Direction>,
    /// Every structure standing here, fleets included. Empty unless visited, for the same reason
    /// roads are: a report only lists structures for a hex the faction stood in.
    pub structures: Vec<Structure>,
    /// Every structure any sighting described, however stale - the superset of `structures`, which
    /// only a `Current` sighting fills.
    ///
    /// Named for its only legitimate use: something that can be neither destroyed nor sailed away,
    /// which today means a canal. `structures` is what planning may count on being there *now*,
    /// and a fort in a stale sighting may well have fallen; a canal in one has not.
    #[serde(default)]
    pub structures_ever_seen: Vec<Structure>,
    /// Units standing here, which is what the risk heuristic weighs. Empty unless visited.
    pub units: Vec<ReportUnit>,
    /// The turn this hex was last seen in, once sightings are carried across turns.
    pub last_seen_turn: Option<u32>,
}

/// Everywhere the faction knows about, and how the hexes join up.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MapKnowledge {
    hexes: BTreeMap<String, KnownHex>,
    exits: BTreeMap<String, Vec<(Direction, Coordinate)>>,
    /// The reverse of `exits`: for each hex, the hexes whose own exit lists name it, in the
    /// direction that points back at them. An ocean hex states no exits, and the shore that named
    /// it is the only evidence it has a coast at all.
    #[serde(default)]
    into: BTreeMap<String, Vec<(Direction, Coordinate)>>,
    /// Exits held until every hex is in place, so adjacency can be resolved in either direction.
    #[serde(default, skip)]
    pending_exits: BTreeMap<String, Vec<crate::report::model::Exit>>,
    /// The shape of the map these hexes sit on, when the game has been told one.
    ///
    /// It rides on the map rather than being passed beside it because every caller that computes a
    /// neighbour already holds the map, and a second parameter threaded through each of them is a
    /// second thing to forget. `None` means the game never said, and the arithmetic then behaves
    /// exactly as it did before this field existed.
    #[serde(default)]
    geometry: Option<MapGeometry>,
    /// Every inner passage the faction has proved the far side of, keyed by `entry.id()` and the
    /// structure's number. `#[serde(default)]`, so every stored `MapKnowledge` still reads.
    #[serde(default)]
    passages: BTreeMap<String, crate::movement::passages::KnownPassage>,
    /// How far across each level this map's own hexes reach, for the wall rule's edge test.
    /// Filled by `from_known_map`; skipped by serde, since it is derived from `hexes`.
    #[serde(skip)]
    shown: ShownExtent,
}

/// A side of a hex that a report proves has no way through.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(
    test,
    derive(ts_rs::TS),
    ts(export, rename = "MapWall", export_to = "MapWall.ts")
)]
#[serde(rename_all = "camelCase")]
pub struct Wall {
    /// A hex whose own Exits list proves the wall, and the side it is on, seen from that hex.
    pub from: Coordinate,
    pub direction: Direction,
    /// The hex on the other side of it, which may be one no report has described or named.
    pub to: Coordinate,
    /// Every hex whose own Exits list proves it: `from` always, and `to` as well when its list
    /// leaves out the side facing `from`. In that order.
    pub proven_by: Vec<WallProof>,
}

/// One hex whose Exits list proves a wall, with what the pointing note names it by.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WallProof {
    pub coordinate: Coordinate,
    /// The hex's terrain, as `KnownHex::terrain` holds it (`cavern`).
    pub terrain: String,
}

/// Keys a passage the way the screen's own memory keys one: the hex and the structure's number
/// together, because numbers repeat between hexes.
fn passage_key(entry: Coordinate, structure_id: &str) -> String {
    format!("{}#{structure_id}", entry.id())
}

/// Keys a hex the way the game writes one, so the map is stable and readable in a dump.
fn key(coordinate: Coordinate) -> String {
    coordinate.id()
}

/// A region the faction saw in some earlier turn, recovered from storage.
///
/// Carries the whole region as it was written then, exits included, which is what lets a map
/// accumulated over many turns join up into a graph a route can cross. A single report cannot: its
/// visited hexes name their neighbours, but those neighbours describe no exits of their own, so
/// every route is one step long.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RememberedRegion {
    pub region: ReportRegion,
    pub last_seen_turn: u32,
}

impl MapKnowledge {
    /// The same map, told what shape it is.
    ///
    /// Separate from the constructors so the resolution rules stay in one place and every entry
    /// point gains the geometry the same way.
    #[must_use]
    pub fn with_geometry(mut self, geometry: Option<MapGeometry>) -> Self {
        self.geometry = geometry;
        self
    }

    /// The same map, told where the passages it knows come out.
    ///
    /// A later entry replaces an earlier one under the same key: the screen's memory is keyed the
    /// same way and holds one answer per passage, so a duplicate is a caller's repetition, not two
    /// facts.
    #[must_use]
    pub fn with_passages(mut self, passages: Vec<crate::movement::passages::KnownPassage>) -> Self {
        for passage in passages {
            self.passages
                .insert(passage_key(passage.entry, &passage.structure_id), passage);
        }
        self
    }

    /// Where the passage in this structure comes out, when the faction has proved it.
    #[must_use]
    pub fn passage(
        &self,
        entry: Coordinate,
        structure_id: &str,
    ) -> Option<&crate::movement::passages::KnownPassage> {
        self.passages.get(&passage_key(entry, structure_id))
    }

    /// The shape of this map, or `None` when the game never recorded one.
    #[must_use]
    pub fn geometry(&self) -> Option<MapGeometry> {
        self.geometry
    }

    /// Where one step this way lands, using this map's own shape.
    ///
    /// The fallback for unexplored country only: callers still prefer a stated exit wherever one
    /// exists, and this is the arithmetic they fall back to.
    #[must_use]
    pub fn geometric_neighbour(&self, from: Coordinate, direction: Direction) -> Coordinate {
        geometric_neighbour(from, direction, self.geometry)
    }

    /// Builds the map from one report.
    ///
    /// Visited regions are entered first and exits second, so a hex that is both - named by a
    /// neighbour and stood in - keeps the fuller of the two descriptions.
    ///
    /// This is the no-memory path, and resolving with an empty `remembered` slice describes exactly
    /// the same map (`from_report_agrees_with_from_remembered_given_nothing_remembered`,
    /// `tests/movement/graph/map.rs`) - so it delegates rather than carrying its own copy of the same rules.
    #[must_use]
    pub fn from_report(report: &ParsedReport) -> Self {
        Self::from_remembered(report, &[])
    }

    /// Builds the map from everything the faction has ever seen.
    ///
    /// The precedence rules - current beats remembered, visited beats merely named, a same-turn
    /// ally sighting is as current as anything else on screen - are decided once, in
    /// [`resolve_known_map`](crate::known_map::resolve_known_map). This is that resolution, turned
    /// into the shape the planner and the risk heuristic read.
    #[must_use]
    pub fn from_remembered(current: &ParsedReport, remembered: &[RememberedRegion]) -> Self {
        let known = crate::known_map::resolve_known_map(current, remembered);
        Self::from_known_map(&known)
    }

    /// Turns a resolution into the graph the planner and the risk heuristic read.
    ///
    /// Adjacency and one planning-only rule live here rather than in the resolution itself: a
    /// fleet can sail away, so only a `Current` hex may contribute the structures planning counts
    /// on being there. The resolver decides *who is there*; this decides *what planning may count*.
    #[must_use]
    pub fn from_known_map(known: &crate::known_map::KnownMap) -> Self {
        use crate::known_map::HexKnowledge;

        let mut map = Self::default();

        for hex in &known.hexes {
            let (roads, structures, structures_ever_seen, units) = match &hex.region {
                Some(region) => {
                    let roads = region
                        .structures
                        .iter()
                        .filter_map(|structure| structure.kind.strip_prefix("Road "))
                        .filter_map(Direction::parse)
                        .collect();
                    let structures = if hex.knowledge == HexKnowledge::Current {
                        region.structures.clone()
                    } else {
                        Vec::new()
                    };
                    // Extracted before the `Current` gate, exactly as `roads` is: a canal in a
                    // stale sighting is still there.
                    let ever_seen = region.structures.clone();
                    (roads, structures, ever_seen, region.units.clone())
                }
                None => (Vec::new(), Vec::new(), Vec::new(), Vec::new()),
            };

            map.hexes.insert(
                key(hex.coordinate),
                KnownHex {
                    coordinate: hex.coordinate,
                    terrain: hex.terrain.clone(),
                    province: hex.province.clone(),
                    visited: hex.knowledge != HexKnowledge::Named,
                    roads,
                    structures,
                    structures_ever_seen,
                    units,
                    last_seen_turn: hex.last_seen_turn,
                },
            );
            if let Some(region) = &hex.region {
                map.pending_exits
                    .insert(key(hex.coordinate), region.exits.clone());
            }
        }

        // Exits are gathered after every hex is in place, so a remembered region can point at one
        // the current report describes and vice versa.
        map.rebuild_exits();
        let shown = ShownExtent::from_coordinates(map.coordinates());
        map.shown = shown;
        map
    }

    /// Whether a report proves there is no way out of `from` travelling `direction`.
    ///
    /// Only a hex described with a non-empty Exits list proves anything, and only about a side
    /// that list leaves out. No rule states what the game does with such a side (`rules/move` is
    /// silent), so this reads the report and claims nothing more. A side is never a wall when:
    /// the hex is on the nexus; the step leaves what the level has shown (the outer edge and the
    /// wrap seam, judged unwrapped); or the neighbour's own list names this hex, which is proof of
    /// passage whichever report is newer. A stale sighting counts at full weight.
    #[must_use]
    pub fn wall(&self, from: Coordinate, direction: Direction) -> bool {
        if from.z == crate::report::level::NEXUS {
            return false;
        }
        let Some(list) = self.exits.get(&key(from)) else {
            return false;
        };
        if list.is_empty() || list.iter().any(|(heading, _)| *heading == direction) {
            return false;
        }
        let (dx, dy) = direction.offset();
        let (x, y) = (from.x + dx, from.y + dy);
        if x < 0 || y < 0 || x >= self.shown.columns(from.z) || y >= self.shown.rows(from.z) {
            return false;
        }
        !self
            .into
            .get(&key(from))
            .is_some_and(|reverse| reverse.iter().any(|(heading, _)| *heading == direction))
    }

    /// Every wall on the map, once each, in the order the hexes are keyed.
    #[must_use]
    pub fn walls(&self) -> Vec<Wall> {
        let mut walls: Vec<Wall> = Vec::new();
        let mut index: std::collections::HashMap<(Coordinate, Direction), usize> =
            std::collections::HashMap::new();
        for from in self.exits.keys().filter_map(|k| self.hexes.get(k)) {
            let from_coordinate = from.coordinate;
            for direction in Direction::ALL {
                if !self.wall(from_coordinate, direction) {
                    continue;
                }
                let (dx, dy) = direction.offset();
                let to = Coordinate {
                    x: from_coordinate.x + dx,
                    y: from_coordinate.y + dy,
                    z: from_coordinate.z,
                };
                let proof = WallProof {
                    coordinate: from_coordinate,
                    terrain: from.terrain.clone(),
                };
                if let Some(&existing) = index.get(&(to, direction.opposite())) {
                    walls[existing].proven_by.push(proof);
                } else {
                    index.insert((from_coordinate, direction), walls.len());
                    walls.push(Wall {
                        from: from_coordinate,
                        direction,
                        to,
                        proven_by: vec![proof],
                    });
                }
            }
        }
        walls
    }

    /// Turns every region's exits into adjacency, and enters the hexes they name.
    ///
    /// This is also a defence for a hex the resolution has not already placed: it should not
    /// happen, since every named hex is entered by `from_known_map` above, but `or_insert_with`
    /// costs nothing and a silently-dropped exit target would be worse.
    fn rebuild_exits(&mut self) {
        let pending = std::mem::take(&mut self.pending_exits);
        self.into.clear();

        for (from, exits) in &pending {
            let mut resolved = Vec::new();
            for exit in exits {
                let Some(direction) = Direction::parse(&exit.direction) else {
                    continue;
                };
                resolved.push((direction, exit.coordinate));

                self.hexes
                    .entry(key(exit.coordinate))
                    .or_insert_with(|| KnownHex {
                        coordinate: exit.coordinate,
                        terrain: exit.terrain.clone(),
                        province: exit.province.clone(),
                        visited: false,
                        roads: Vec::new(),
                        structures: Vec::new(),
                        // No region to read here, so a hex known only by an exit has no canal -
                        // which is the agreed reading of an unexplored neck of land.
                        structures_ever_seen: Vec::new(),
                        units: Vec::new(),
                        last_seen_turn: None,
                    });
            }
            if let Some(origin) = self.hexes.get(from).map(|hex| hex.coordinate) {
                for (direction, coordinate) in &resolved {
                    self.into
                        .entry(key(*coordinate))
                        .or_default()
                        .push((direction.opposite(), origin));
                }
            }
            self.exits.insert(from.clone(), resolved);
        }
    }

    /// How many hexes are known at all, visited or merely named.
    #[must_use]
    pub fn len(&self) -> usize {
        self.hexes.len()
    }

    /// Whether nothing is known yet.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.hexes.is_empty()
    }

    /// How many hexes the faction has actually stood in.
    #[must_use]
    pub fn visited_count(&self) -> usize {
        self.hexes.values().filter(|hex| hex.visited).count()
    }

    /// Every hex the faction knows anything about, in no particular order.
    ///
    /// The planner uses this to work out how far its search may wander into unexplored country:
    /// the ground that is known is what bounds the ground that is guessed at.
    pub fn coordinates(&self) -> impl Iterator<Item = Coordinate> + '_ {
        self.hexes.values().map(|hex| hex.coordinate)
    }

    /// What is known about one hex, if anything.
    #[must_use]
    pub fn hex(&self, coordinate: Coordinate) -> Option<&KnownHex> {
        self.hexes.get(&key(coordinate))
    }

    /// The hex a unit is standing in.
    ///
    /// A unit carries its own region id, so this is a lookup rather than a search - but it returns
    /// nothing when the map does not know that hex, which is what a caller has to handle.
    #[must_use]
    pub fn hex_of_unit(&self, unit: &ReportUnit) -> Option<&KnownHex> {
        self.hexes.get(&unit.region_id)
    }

    /// The hexes reachable in one step, as the report names them.
    ///
    /// Empty for a hex known only by name: nothing described *its* exits, so the graph stops there
    /// rather than guessing what lies beyond.
    pub fn neighbours(
        &self,
        coordinate: Coordinate,
    ) -> impl Iterator<Item = (Direction, Coordinate)> + '_ {
        self.exits
            .get(&key(coordinate))
            .into_iter()
            .flat_map(|exits| exits.iter().copied())
    }

    /// Every hex the reports place beside this one, in either direction, one entry per direction.
    ///
    /// [`MapKnowledge::neighbours`] answers only what this hex's own report said, which is nothing
    /// at all for a hex known only by name. That is the ordinary state of an ocean hex - nobody
    /// stood in it - and the land hex whose exits named it is the only evidence there is that it
    /// has a shore. A direction stated from both ends appears once; the hex's own statement wins.
    ///
    /// Stated adjacency only, deliberately. [`MapKnowledge::geometric_neighbour`] would fill the
    /// gaps, but a computed adjacency between two hexes the reports both describe is a crossing
    /// they had every chance to mention and did not - the map wraps and nothing says where the
    /// seam is. The same objection `ways_out` records in `movement::plan`.
    #[must_use]
    pub fn adjacent(&self, coordinate: Coordinate) -> Vec<(Direction, Coordinate)> {
        let mut adjacent: Vec<(Direction, Coordinate)> = self.neighbours(coordinate).collect();
        if let Some(reverse) = self.into.get(&key(coordinate)) {
            for (direction, origin) in reverse {
                if !adjacent.iter().any(|(stated, _)| stated == direction) {
                    adjacent.push((*direction, *origin));
                }
            }
        }
        adjacent
    }

    /// Whether a road runs the whole way between a hex and its neighbour.
    ///
    /// Both sides must carry one facing the other; a road that stops at the hexside is no help. A
    /// report lists structures only for hexes the faction stood in, so the far side is usually
    /// unknowable - and unknowable is not a bonus.
    #[must_use]
    pub fn road_connects(&self, from: Coordinate, direction: Direction) -> bool {
        let Some((_, neighbour)) = self
            .neighbours(from)
            .find(|(heading, _)| *heading == direction)
        else {
            return false;
        };
        self.road_connects_to(from, direction, neighbour)
    }

    /// The same question, asked about a neighbour the caller has already identified.
    ///
    /// Preferred wherever the neighbour is known, because looking it up by direction alone takes
    /// the *first* exit heading that way - and a hex naming two would have a road credited to the
    /// wrong one.
    #[must_use]
    pub fn road_connects_to(
        &self,
        from: Coordinate,
        direction: Direction,
        neighbour: Coordinate,
    ) -> bool {
        let Some(here) = self.hex(from) else {
            return false;
        };
        if !here.roads.contains(&direction) {
            return false;
        }

        self.hex(neighbour)
            .is_some_and(|far| far.roads.contains(&direction.opposite()))
    }
}

/// How far across each level of the map the loaded reports have already shown, which is a floor
/// under the world's real size on that level: a map `width` wide runs `x` from 0 to `width - 1`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ShownExtent {
    /// `(columns, rows)` by level: the largest `x + 1` and `y + 1` seen on it.
    by_level: BTreeMap<u32, (i32, i32)>,
}

impl ShownExtent {
    /// The floor every one of these coordinates proves. A negative coordinate proves nothing and
    /// is skipped, so a malformed row can never widen the world.
    #[must_use]
    pub fn from_coordinates(coordinates: impl IntoIterator<Item = Coordinate>) -> Self {
        let mut by_level = BTreeMap::new();
        for coordinate in coordinates {
            if coordinate.x < 0 || coordinate.y < 0 {
                continue;
            }
            let entry = by_level.entry(coordinate.z).or_insert((0, 0));
            entry.0 = entry.0.max(coordinate.x.saturating_add(1));
            entry.1 = entry.1.max(coordinate.y.saturating_add(1));
        }
        Self { by_level }
    }

    /// Columns shown on this level; 0 when none are.
    #[must_use]
    pub fn columns(&self, level: u32) -> i32 {
        self.by_level.get(&level).map_or(0, |&(columns, _)| columns)
    }

    /// Rows shown on this level; 0 when none are.
    #[must_use]
    pub fn rows(&self, level: u32) -> i32 {
        self.by_level.get(&level).map_or(0, |&(_, rows)| rows)
    }
}

impl MapKnowledge {
    /// What this map has shown of each level (see [`ShownExtent`]).
    #[must_use]
    pub fn shown_extent(&self) -> ShownExtent {
        ShownExtent::from_coordinates(self.coordinates())
    }
}

/// How far apart two hexes are, and how sure the map's own shape lets us be.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HexDistance {
    /// The map settles it: exactly this many hexes.
    Exact(i32),
    /// A route round the far edge cannot be measured, because the game never recorded the width
    /// (or, on a map that wraps north to south, the height), unless the reports have already shown
    /// enough of the map to rule a shorter way out. The real distance is this or less, and may be
    /// anything down to zero.
    AtMost(i32),
}

/// How many hexes apart two hexes are, or `None` when they are on different levels of the map.
///
/// `geometry` is what `geometry_from_json` read: `None` is a game that never recorded its map's
/// shape, which is the ordinary state for every game created before the app asked, and is why the
/// answer is `AtMost` rather than a number - unless the reports have already shown enough of the
/// map to rule a shorter way out, which `shown` carries.
#[must_use]
pub fn hex_distance(
    from: Coordinate,
    to: Coordinate,
    geometry: Option<MapGeometry>,
    shown: &ShownExtent,
) -> Option<HexDistance> {
    if from.z != to.z {
        return None;
    }
    // Each level measures across its own seam (ah-byqe).
    let geometry = geometry.and_then(|map| map.at_level(from.z));

    // A separation, and whether the map's own shape settles it.
    //
    // The separation is brought onto the map with `rem_euclid` before the seam is considered,
    // exactly as `MapGeometry::wrap` does: a map shape is player-entered, so a coordinate outside
    // the width it states is ordinary input rather than a defect, and `span - raw` would otherwise
    // go negative and be chosen as the shorter route.
    //
    // The `(dy - dx) / 2` below relies on `x + y` having the same parity in both hexes. Going
    // round a seam of *odd* span flips that parity, and the division then truncates a step off;
    // no committed world has an odd dimension, and a player-entered one cannot be asserted away.
    let separation = |a: i32, b: i32, wraps: bool, span: i32, shown_span: i32| {
        let raw = (a - b).abs();
        match geometry {
            Some(_) if wraps && span > 0 => {
                let raw = raw.rem_euclid(span);
                (raw.min(span - raw), true)
            }
            Some(_) if !wraps => (raw, true),
            // No geometry at all, or an axis that wraps over a span the game never recorded.
            // A way round the far edge is span - raw long, shorter than raw only when span < 2 * raw; the reports have shown span is at least shown_span.
            _ => (raw, raw.saturating_mul(2) <= shown_span),
        }
    };

    let (wrap_x, width, wrap_y, height) = match geometry {
        Some(map) => (map.wrap_x, map.width, map.wrap_y, map.height),
        None => (false, 0, false, 0),
    };
    let (dx, x_settled) = separation(from.x, to.x, wrap_x, width, shown.columns(from.z));
    let (dy, y_settled) = separation(from.y, to.y, wrap_y, height, shown.rows(from.z));

    // A step east or west also moves one row, so `dx` steps cover `dx` columns and up to `dx`
    // rows; every further row costs half a North/South step. `x + y` has the same parity in every
    // Atlantis coordinate, so `dy - dx` is even and the truncation is exact.
    let steps = if dy <= dx { dx } else { dx + (dy - dx) / 2 };

    Some(if x_settled && y_settled {
        HexDistance::Exact(steps)
    } else {
        HexDistance::AtMost(steps)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn walled_map(text: &str) -> MapKnowledge {
        MapKnowledge::from_report(&crate::report::parse_report_full(text))
    }

    fn c(x: i32, y: i32) -> Coordinate {
        Coordinate { x, y, z: 1 }
    }

    #[test]
    fn a_side_facing_unexplored_ground_is_a_wall() {
        let map = walled_map(concat!(
            "Foo (1) Report\n\n",
            "plain (2,2) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Southeast : plain (3,3) in Nowhere.\n\n",
            "plain (4,4) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Northwest : plain (3,3) in Nowhere.\n\n",
        ));
        assert!(map.hex(c(2, 0)).is_none(), "(2,0) is on no report");
        assert!(map.wall(c(2, 2), Direction::North));
    }

    #[test]
    fn a_side_the_neighbour_names_back_is_no_wall() {
        let map = walled_map(concat!(
            "Foo (1) Report\n\n",
            "plain (2,2) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  North : plain (2,0) in Nowhere.\n\n",
            "plain (3,3) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Northwest : plain (2,2) in Nowhere.\n\n",
        ));
        assert!(!map.wall(c(2, 2), Direction::Southeast));
        assert!(
            map.wall(c(3, 3), Direction::North),
            "an omission elsewhere still counts"
        );
    }

    #[test]
    fn a_hex_only_named_proves_nothing() {
        let map = walled_map(concat!(
            "Foo (1) Report\n\n",
            "plain (2,2) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Southeast : plain (3,3) in Nowhere.\n\n",
            "plain (4,4) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  North : plain (4,2) in Nowhere.\n\n",
        ));
        assert!(map.hex(c(3, 3)).is_some());
        for direction in Direction::ALL {
            assert!(!map.wall(c(3, 3), direction), "{direction:?}");
        }
    }

    #[test]
    fn the_map_edge_is_never_a_wall() {
        let map = walled_map(concat!(
            "Foo (1) Report\n\n",
            "plain (0,0) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Southeast : plain (1,1) in Nowhere.\n\n",
            "plain (1,3) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  North : plain (1,1) in Nowhere.\n\n",
        ));
        assert!(!map.wall(c(0, 0), Direction::North));
        assert!(!map.wall(c(0, 0), Direction::Northwest));
        assert!(!map.wall(c(0, 0), Direction::Southwest));
        // The shown extent is two columns wide, so a step to x == 2 leaves it.
        assert_eq!(map.shown_extent().columns(1), 2);
        assert!(!map.wall(c(1, 3), Direction::Southeast));
        assert!(!map.wall(c(1, 3), Direction::Northeast));
        assert!(
            map.wall(c(0, 0), Direction::South),
            "a side inside the extent still is"
        );
    }

    #[test]
    fn a_region_with_no_exits_listed_proves_nothing() {
        let map = walled_map(concat!(
            "Foo (1) Report\n\n",
            "plain (2,2) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "plain (4,4) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Northwest : plain (3,3) in Nowhere.\n\n",
        ));
        for direction in Direction::ALL {
            assert!(!map.wall(c(2, 2), direction), "{direction:?}");
        }
    }

    #[test]
    fn a_wall_proven_from_both_sides_is_listed_once_with_both_proofs() {
        let map = walled_map(concat!(
            "Foo (1) Report\n\n",
            "plain (2,2) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  North : plain (2,0) in Nowhere.\n",
            "  Northeast : plain (3,1) in Nowhere.\n",
            "  South : plain (2,4) in Nowhere.\n",
            "  Southwest : plain (1,3) in Nowhere.\n",
            "  Northwest : plain (1,1) in Nowhere.\n\n",
            "forest (3,3) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  North : plain (3,1) in Nowhere.\n",
            "  Northeast : plain (4,2) in Nowhere.\n",
            "  Southeast : plain (4,4) in Nowhere.\n",
            "  South : plain (3,5) in Nowhere.\n",
            "  Southwest : plain (2,4) in Nowhere.\n\n",
        ));
        let between: Vec<Wall> = map
            .walls()
            .into_iter()
            .filter(|wall| {
                [wall.from, wall.to].contains(&c(2, 2)) && [wall.from, wall.to].contains(&c(3, 3))
            })
            .collect();
        assert_eq!(between.len(), 1);
        let wall = &between[0];
        assert_eq!(wall.from, c(2, 2), "the key that sorts first");
        assert_eq!(wall.direction, Direction::Southeast);
        assert_eq!(wall.to, c(3, 3));
        assert_eq!(
            wall.proven_by,
            vec![
                WallProof {
                    coordinate: c(2, 2),
                    terrain: "plain".into()
                },
                WallProof {
                    coordinate: c(3, 3),
                    terrain: "forest".into()
                },
            ]
        );
    }

    #[test]
    fn a_stale_sighting_proves_a_wall_as_strongly_as_a_current_one() {
        let older = crate::report::parse_report_full(concat!(
            "Foo (1) Report\n\n",
            "plain (2,2) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Southeast : plain (3,3) in Nowhere.\n\n",
        ));
        let current = crate::report::parse_report_full(concat!(
            "Foo (1) Report\n\n",
            "plain (4,4) in Nowhere, 10 peasants (orcs), $5.\n\n",
            "Exits:\n",
            "  Northwest : plain (3,3) in Nowhere.\n\n",
        ));
        let map = MapKnowledge::from_remembered(
            &current,
            &[RememberedRegion {
                region: older.regions[0].clone(),
                last_seen_turn: 3,
            }],
        );
        assert_eq!(map.hex(c(2, 2)).and_then(|hex| hex.last_seen_turn), Some(3));
        assert!(map.wall(c(2, 2), Direction::North));
    }

    #[test]
    fn the_nexus_has_no_walls() {
        let map = walled_map(concat!(
            "Foo (1) Report\n\n",
            "nexus (2,2,0) in Nowhere.\n\n",
            "Exits:\n",
            "  Southeast : nexus (3,3,0) in Nowhere.\n\n",
            "nexus (4,4,0) in Nowhere.\n\n",
            "Exits:\n",
            "  Northwest : nexus (3,3,0) in Nowhere.\n\n",
        ));
        let here = Coordinate { x: 2, y: 2, z: 0 };
        assert!(map.hex(here).is_some());
        for direction in Direction::ALL {
            assert!(!map.wall(here, direction), "{direction:?}");
        }
    }

    /// A map shape is player-entered, so a coordinate beyond the stated width is ordinary input.
    /// A negative distance would read as *in reach* to every caller in the `ah-7ale` family.
    #[test]
    fn a_hex_distance_beyond_a_stated_width_stays_a_real_distance() {
        let map = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: false,
            levels: None,
        };

        let measured = hex_distance(
            Coordinate { x: 100, y: 0, z: 1 },
            Coordinate { x: 0, y: 0, z: 1 },
            Some(map),
            &ShownExtent::default(),
        );

        assert_eq!(measured, Some(HexDistance::Exact(28)));
    }

    /// `Direction::offset`: a vertical step moves two rows, a diagonal one row and one column.
    #[test]
    fn a_hex_distance_counts_the_steps_a_unit_would_walk() {
        let map = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: false,
            wrap_y: false,
            levels: None,
        };
        let origin = Coordinate { x: 0, y: 0, z: 1 };
        let steps = |x: i32, y: i32| {
            hex_distance(
                origin,
                Coordinate { x, y, z: 1 },
                Some(map),
                &ShownExtent::default(),
            )
        };

        assert_eq!(steps(0, 6), Some(HexDistance::Exact(3)));
        assert_eq!(steps(0, 4), Some(HexDistance::Exact(2)));
        assert_eq!(steps(0, 8), Some(HexDistance::Exact(4)));
        assert_eq!(steps(1, 1), Some(HexDistance::Exact(1)));
        assert_eq!(steps(2, 2), Some(HexDistance::Exact(2)));
        assert_eq!(steps(1, 3), Some(HexDistance::Exact(2)));
        assert_eq!(steps(3, 1), Some(HexDistance::Exact(3)));
    }

    /// Trident's defaults: Surface 64 x 64, Underworld 48 x 48, no Underdeep, Dungeon 128 x 32.
    fn per_level_map() -> MapGeometry {
        MapGeometry {
            width: 64,
            height: 64,
            wrap_x: true,
            wrap_y: false,
            levels: Some(LevelSizes {
                surface: Some(LevelSize {
                    width: 64,
                    height: 64,
                }),
                underworld: Some(LevelSize {
                    width: 48,
                    height: 48,
                }),
                underdeep: None,
                dungeon: Some(LevelSize {
                    width: 128,
                    height: 32,
                }),
            }),
        }
    }

    #[test]
    fn each_level_steps_across_its_own_seam() {
        let map = Some(per_level_map());
        let west_edge = |z| Coordinate { x: 0, y: 2, z };

        let surface = geometric_neighbour(west_edge(1), Direction::Northwest, map);
        let underworld = geometric_neighbour(west_edge(2), Direction::Northwest, map);
        let dungeon = geometric_neighbour(west_edge(4), Direction::Northwest, map);

        assert_eq!((surface.x, surface.z), (63, 1));
        assert_eq!((underworld.x, underworld.z), (47, 2));
        assert_eq!((dungeon.x, dungeon.z), (127, 4));
    }

    #[test]
    fn a_level_with_no_size_wraps_nowhere() {
        let map = Some(per_level_map());

        let underdeep =
            geometric_neighbour(Coordinate { x: 0, y: 2, z: 3 }, Direction::Northwest, map);
        let nexus = geometric_neighbour(Coordinate { x: 0, y: 2, z: 0 }, Direction::Northwest, map);

        assert_eq!(underdeep.x, -1);
        assert_eq!(nexus.x, -1);
    }

    #[test]
    fn a_shape_recorded_without_levels_applies_to_every_level() {
        let map = Some(MapGeometry {
            width: 64,
            height: 64,
            wrap_x: true,
            wrap_y: false,
            levels: None,
        });

        let underworld =
            geometric_neighbour(Coordinate { x: 0, y: 2, z: 2 }, Direction::Northwest, map);

        assert_eq!(underworld.x, 63);
    }

    #[test]
    fn a_hex_distance_measures_across_its_own_levels_seam() {
        let map = Some(per_level_map());
        let across = |z| {
            hex_distance(
                Coordinate { x: 47, y: 1, z },
                Coordinate { x: 0, y: 0, z },
                map,
                &ShownExtent::default(),
            )
        };

        assert_eq!(across(2), Some(HexDistance::Exact(1)));
        assert_eq!(across(1), Some(HexDistance::Exact(17)));
        assert!(matches!(across(3), Some(HexDistance::AtMost(_))));
    }

    #[test]
    fn a_hex_distance_goes_round_the_seam_on_a_map_that_wraps() {
        let wrapping_east = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: false,
            levels: None,
        };
        assert_eq!(
            hex_distance(
                Coordinate { x: 71, y: 1, z: 1 },
                Coordinate { x: 0, y: 0, z: 1 },
                Some(wrapping_east),
                &ShownExtent::default()
            ),
            Some(HexDistance::Exact(1))
        );

        let wrapping_both = MapGeometry {
            wrap_y: true,
            ..wrapping_east
        };
        assert_eq!(
            hex_distance(
                Coordinate { x: 0, y: 94, z: 1 },
                Coordinate { x: 0, y: 0, z: 1 },
                Some(wrapping_both),
                &ShownExtent::default()
            ),
            Some(HexDistance::Exact(1))
        );
    }

    /// A dimension that is not positive is unknown, exactly as `MapGeometry::wrap` treats it.
    #[test]
    fn a_hex_distance_with_no_map_shape_is_only_an_upper_bound() {
        let from = Coordinate { x: 71, y: 1, z: 1 };
        let to = Coordinate { x: 0, y: 0, z: 1 };

        assert_eq!(
            hex_distance(from, to, None, &ShownExtent::default()),
            Some(HexDistance::AtMost(71))
        );
        assert_eq!(
            hex_distance(
                from,
                to,
                Some(MapGeometry {
                    width: 0,
                    height: 0,
                    wrap_x: true,
                    wrap_y: true,
                    levels: None,
                }),
                &ShownExtent::default()
            ),
            Some(HexDistance::AtMost(71))
        );
        // A map that states it does not wrap has no seam to go round, so nothing is unmeasurable.
        assert_eq!(
            hex_distance(
                from,
                to,
                Some(MapGeometry {
                    width: 72,
                    height: 96,
                    wrap_x: false,
                    wrap_y: false,
                    levels: None,
                }),
                &ShownExtent::default()
            ),
            Some(HexDistance::Exact(71))
        );
    }

    fn shown(coordinates: &[(i32, i32, u32)]) -> ShownExtent {
        ShownExtent::from_coordinates(coordinates.iter().map(|&(x, y, z)| Coordinate { x, y, z }))
    }

    /// `ah-hc7z`: a way round the far edge is `span - raw` long, so a span the reports have shown
    /// to be at least `2 * raw` settles the direct distance.
    #[test]
    fn a_hex_distance_the_reports_settle_is_exact_with_no_map_shape() {
        let at = |x, y| Coordinate { x, y, z: 1 };

        assert_eq!(
            hex_distance(at(44, 36), at(41, 35), None, &shown(&[(51, 40, 1)])),
            Some(HexDistance::Exact(3))
        );
        assert_eq!(
            hex_distance(at(0, 0), at(8, 0), None, &shown(&[(15, 0, 1)])),
            Some(HexDistance::Exact(8))
        );
        assert_eq!(
            hex_distance(at(0, 0), at(8, 0), None, &shown(&[(14, 0, 1)])),
            Some(HexDistance::AtMost(8))
        );
        assert_eq!(
            hex_distance(at(0, 0), at(0, 8), None, &shown(&[(0, 15, 1)])),
            Some(HexDistance::Exact(4))
        );
        assert_eq!(
            hex_distance(at(0, 0), at(0, 8), None, &shown(&[(0, 14, 1)])),
            Some(HexDistance::AtMost(4))
        );
        assert_eq!(
            hex_distance(at(0, 0), at(8, 8), None, &shown(&[(15, 14, 1)])),
            Some(HexDistance::AtMost(8))
        );
        assert_eq!(
            hex_distance(at(44, 36), at(41, 35), None, &shown(&[(51, 40, 2)])),
            Some(HexDistance::AtMost(3))
        );
        assert_eq!(
            hex_distance(
                at(44, 36),
                at(41, 35),
                Some(MapGeometry {
                    width: 0,
                    height: 0,
                    wrap_x: true,
                    wrap_y: true,
                    levels: None,
                }),
                &shown(&[(51, 40, 1)])
            ),
            Some(HexDistance::Exact(3))
        );
    }

    /// An axis the shipment does not cross is settled with nothing shown: no way round the far
    /// edge can shorten a gap of zero.
    #[test]
    fn a_gap_of_zero_is_settled_with_nothing_shown() {
        let here = Coordinate { x: 0, y: 0, z: 1 };
        assert_eq!(
            hex_distance(here, here, None, &ShownExtent::default()),
            Some(HexDistance::Exact(0))
        );
    }

    #[test]
    fn shown_extent_is_a_floor_per_level() {
        let extent = shown(&[(3, 7, 1), (10, 2, 1), (4, 4, 2), (-5, 90, 1)]);

        assert_eq!(extent.columns(1), 11);
        assert_eq!(extent.rows(1), 8);
        assert_eq!(extent.columns(2), 5);
        assert_eq!(extent.rows(2), 5);
        assert_eq!(extent.columns(3), 0);

        // A hex named only as an exit was printed by a report too.
        let report = crate::report::parse_report_full(
            "Foo (1) Report\n\nplain (0,0) in Nowhere, 10 peasants (orcs), $5.\n\nExits:\n  \
             Southeast : plain (5,9) in Nowhere.\n",
        );
        let level = report.regions[0].coordinate.z;
        assert_eq!(
            MapKnowledge::from_report(&report)
                .shown_extent()
                .columns(level),
            6
        );
    }

    #[test]
    fn a_hex_distance_between_levels_is_no_distance_at_all() {
        let from = Coordinate { x: 0, y: 0, z: 1 };
        let to = Coordinate { x: 0, y: 0, z: 2 };

        assert_eq!(hex_distance(from, to, None, &ShownExtent::default()), None);
        assert_eq!(
            hex_distance(
                from,
                to,
                Some(MapGeometry {
                    width: 72,
                    height: 96,
                    wrap_x: true,
                    wrap_y: true,
                    levels: None,
                }),
                &ShownExtent::default()
            ),
            None
        );
    }

    #[test]
    fn every_direction_reverses_to_the_one_facing_it() {
        for direction in [
            Direction::North,
            Direction::Northeast,
            Direction::Southeast,
            Direction::South,
            Direction::Southwest,
            Direction::Northwest,
        ] {
            assert_eq!(direction.opposite().opposite(), direction);
            assert_ne!(direction.opposite(), direction);
        }
    }

    #[test]
    fn reads_both_the_long_and_the_short_form() {
        // A report writes `Southwest : ...`; an order writes `MOVE SW`.
        assert_eq!(Direction::parse("Southwest"), Some(Direction::Southwest));
        assert_eq!(Direction::parse("SW"), Some(Direction::Southwest));
        assert_eq!(Direction::parse("sw"), Some(Direction::Southwest));
        assert_eq!(Direction::parse(" South. "), Some(Direction::South));
    }

    /// `S` and `SE` share a prefix, and `N`, `NE`, `NW` share one too. Matching loosely would send
    /// a unit the wrong way, which is worse than refusing to plan.
    #[test]
    fn does_not_confuse_directions_that_share_a_prefix() {
        assert_eq!(Direction::parse("S"), Some(Direction::South));
        assert_eq!(Direction::parse("SE"), Some(Direction::Southeast));
        assert_eq!(Direction::parse("N"), Some(Direction::North));
        assert_eq!(Direction::parse("NE"), Some(Direction::Northeast));
        assert_eq!(Direction::parse("NW"), Some(Direction::Northwest));
    }

    #[test]
    fn refuses_something_that_is_not_a_direction() {
        for text in ["", "IN", "OUT", "up", "Northwestern"] {
            assert_eq!(Direction::parse(text), None, "{text} should be refused");
        }
    }

    /// The lattice puts hexes only where `x + y` is even, so North and South cross two rows while
    /// the diagonals cross one row and one column. Getting one of these wrong draws an order's
    /// path into a hex that does not exist.
    #[test]
    fn each_direction_steps_to_the_adjacent_lattice_point() {
        assert_eq!(Direction::North.offset(), (0, -2));
        assert_eq!(Direction::Northeast.offset(), (1, -1));
        assert_eq!(Direction::Southeast.offset(), (1, 1));
        assert_eq!(Direction::South.offset(), (0, 2));
        assert_eq!(Direction::Southwest.offset(), (-1, 1));
        assert_eq!(Direction::Northwest.offset(), (-1, -1));
    }

    #[test]
    fn a_geometric_step_stays_on_the_lattice_and_on_the_level() {
        let from = Coordinate { x: 7, y: 53, z: 1 };
        for direction in [
            Direction::North,
            Direction::Northeast,
            Direction::Southeast,
            Direction::South,
            Direction::Southwest,
            Direction::Northwest,
        ] {
            let stepped = geometric_neighbour(from, direction, None);
            assert_eq!(
                (stepped.x + stepped.y).rem_euclid(2),
                0,
                "{direction:?} left the lattice at {stepped:?}"
            );
            assert_ne!((stepped.x, stepped.y), (from.x, from.y));
            assert_eq!(stepped.z, from.z, "{direction:?} changed level");
        }
    }

    /// A step and the step back must cancel, or a MOVE N S order would drift.
    #[test]
    fn a_geometric_step_reversed_comes_home() {
        let from = Coordinate { x: 7, y: 53, z: 1 };
        for direction in [
            Direction::North,
            Direction::Northeast,
            Direction::Southeast,
            Direction::South,
            Direction::Southwest,
            Direction::Northwest,
        ] {
            let there = geometric_neighbour(from, direction, None);
            let back = geometric_neighbour(there, direction.opposite(), None);
            assert_eq!(back, from, "{direction:?} then back drifted");
        }
    }

    /// The whole point of the bead: east of the last column is column 0, not a hex off the map.
    #[test]
    fn a_geometric_step_east_of_the_last_column_wraps_to_the_first() {
        let map = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: false,
            levels: None,
        };
        let from = Coordinate { x: 71, y: 41, z: 1 };

        let stepped = geometric_neighbour(from, Direction::Southeast, Some(map));

        assert_eq!(stepped, Coordinate { x: 0, y: 42, z: 1 });
    }

    /// Unknown dimensions must behave exactly as they did before this existed, so every game
    /// created before it - and every backup restored from before it - keeps working unchanged.
    #[test]
    fn a_geometric_step_with_unknown_dimensions_does_not_wrap() {
        let from = Coordinate { x: 71, y: 41, z: 1 };

        let stepped = geometric_neighbour(from, Direction::Southeast, None);

        assert_eq!(stepped, Coordinate { x: 72, y: 42, z: 1 });
    }

    /// A map that runs east to west but not north to south must not wrap the axis it does not.
    #[test]
    fn a_geometric_step_off_the_last_row_does_not_wrap_unless_the_map_says_so() {
        let map = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: false,
            levels: None,
        };
        let from = Coordinate { x: 4, y: 94, z: 1 };

        let stepped = geometric_neighbour(from, Direction::South, Some(map));

        assert_eq!(stepped, Coordinate { x: 4, y: 96, z: 1 });
    }

    /// `wrapY` is honoured, not merely recorded - a control that did nothing would be worse than
    /// no control at all.
    #[test]
    fn a_geometric_step_off_the_last_row_wraps_when_the_map_wraps_north_to_south() {
        let map = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: true,
            levels: None,
        };
        let from = Coordinate { x: 4, y: 94, z: 1 };

        let stepped = geometric_neighbour(from, Direction::South, Some(map));

        assert_eq!(stepped, Coordinate { x: 4, y: 0, z: 1 });
    }

    /// Wrapping must keep the lattice invariant `x + y` even, or a wrapped step lands on a hex the
    /// game does not have.
    #[test]
    fn a_wrapped_step_stays_on_the_lattice() {
        let map = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: true,
            levels: None,
        };
        for (from, direction) in [
            (Coordinate { x: 71, y: 41, z: 1 }, Direction::Southeast),
            (Coordinate { x: 0, y: 40, z: 1 }, Direction::Southwest),
            (Coordinate { x: 4, y: 94, z: 1 }, Direction::South),
            (Coordinate { x: 4, y: 0, z: 1 }, Direction::North),
        ] {
            let stepped = geometric_neighbour(from, direction, Some(map));
            assert_eq!(
                (stepped.x + stepped.y).rem_euclid(2),
                0,
                "{direction:?} from {from:?} left the lattice at {stepped:?}"
            );
        }
    }

    /// A map records its geometry when it is told one, and admits to none when it is not.
    #[test]
    fn a_map_carries_the_geometry_it_was_given() {
        let map = MapKnowledge::default();
        assert_eq!(map.geometry(), None);

        let shape = MapGeometry {
            width: 72,
            height: 96,
            wrap_x: true,
            wrap_y: false,
            levels: None,
        };
        assert_eq!(map.with_geometry(Some(shape)).geometry(), Some(shape));
    }

    #[test]
    fn an_empty_map_knows_nothing() {
        let map = MapKnowledge::default();
        assert!(map.is_empty());
        assert_eq!(map.len(), 0);
        assert_eq!(map.visited_count(), 0);
        assert_eq!(map.neighbours(Coordinate { x: 0, y: 0, z: 1 }).count(), 0);
        assert!(!map.road_connects(Coordinate { x: 0, y: 0, z: 1 }, Direction::North));
    }
}
