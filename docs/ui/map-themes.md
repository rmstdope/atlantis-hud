# Map Themes

How the world map's hex rendering is made pluggable, and how to add or remove a theme.

The design each theme implements is in [`hex-design-proposals.html`](hex-design-proposals.html);
the shared layers, and the vocabulary every theme draws from, are in
[`hex-rendering.md`](hex-rendering.md).

## The split

**A theme decides *how* a hex is drawn. Shared code decides *what* there is to draw.**

Everything that is not paint stays in `MapCanvas.tsx` and is written once: hex geometry, the
unexplored lattice, panning and zooming, the route overlay and its risk tint, the selection and
keyboard focus rings, the hit and accessibility layer, and the rulers. A theme never sees a
`HexNode`, a settings store, or a layer toggle.

| Shared — `MapCanvas.tsx`                    | Theme                            |
| ------------------------------------------- | -------------------------------- |
| fog lattice, the biome patterns             | terrain fill + texture treatment |
| route line, risk tint                       | knowledge / staleness overlays   |
| selection ring, focus ring                  | road colours                     |
| hit + accessibility layer, rulers, pan/zoom | marks and labels                 |
| roads (the milestone network)               |                                  |

Roads are drawn by the map for every theme, as one milestone network (`MilestoneRoadLayer`,
`mapThemes/milestoneRoads.ts`): a line on a casing, a milestone where a road crosses a hex edge
(filled when the next hex has the matching road back, hollow when it stops), a ringed disc at a
junction, two roads in a hex joined by a curve, and a road whose structure still `needs` work drawn
dotted. It keeps its own layer *beneath* the route overlay, so a movement path crosses a road the way
a traveller would, and its widths follow the width rule - fractions of `HEX_RADIUS` through
`radii(...)`, never `vector-effect` - so a road shrinks with the hex it belongs to.

A theme only colours it, by declaring `--map-road-line` and `--map-road-casing` on its own
`.map-theme-<id>` rule, next to the border and wall inks below; without them the chrome's ink and
ground are used. A theme still exports a `RoadLayer` built with `roadLayer(style)`
(`mapThemes/roadLayer.tsx`) - the contract has not changed - but the map does not draw it.

## What a theme receives

`buildHexViews` (`mapThemes/hexView.ts`) turns the hexes of one knowledge bucket into `HexView`s.
It is pure, and it applies the badge toggles **before** a theme sees anything — a view built with
the own-units badge off has no own units in it at all, so a theme cannot forget to honour a toggle.

There is one toggle per mark, listed in `BADGES` (`mapThemes/hexView.ts`) and stored in the
workspace store: settlements, own units, foreign units, monsters, guard, ships, buildings, shafts,
lairs and roads. A theme neither reads them nor needs to know they exist — it draws exactly what the
view model says, and an unwanted mark simply is not in it.

```ts
type HexView = {
  key: string;                      // regionId, and the React key
  at: { x: number; y: number };     // world position: a theme needs no geometry of its own
  terrain: string;
  terrainKind: TerrainPaint;        // what to paint: resolved against the ruleset's water terrains
  texture: { url; patternId } | null;   // null when textures are off
  fogOpacity: number;               // age already resolved into a fade
  hatched: boolean;
  knowledge: HexKnowledge;
  ageInTurns: number | null;
  roads: RoadDirection[];           // [] when the roads badge is off
  settlement: { name: string; tier: "village" | "town" | "city" | null } | null;
  units: { own: number; foreign: number; monster: number };
  guard: "own" | "foreign" | null;
  ships: number; buildings: number; shafts: number; lairs: number;
  battle: "own" | "other" | null;   // BattleMark - see below
  gate: boolean;
};
```

**There are three knowledge states, not two, and a theme must decide what each looks like.**
`fogOpacity` is non-zero for *both* a hex known only from a neighbour's exits and a hex visited long
ago, so a theme that branches on it alone will draw them identically — and they mean opposite things.
A **named** hex was never visited and has no age: it is ground the survey never reached. A **stale**
hex is data you hold that may have gone out of date, and it is the one that carries `hatched`.
Branch on `knowledge`, and give the two different treatments. Cartographer's Table got this wrong
first time round and painted unvisited ground as an aged page.

And whatever tells the three states apart **must survive the far zoom band**, where every label is
hidden. Tactical HUD first distinguished "old reading" from "never surveyed" by a printed `T-` number
and nothing else, which meant it distinguished them only when zoomed in; it also used a fixed dim, so
a one-turn-old and a forty-turn-old reading were identical once the number went. Carry the
distinction in something the bands keep — an outline, a rim, a hatch — and let the label confirm it
rather than carry it.

**Not in the fade, though.** The fade is legibility, not meaning: `fogOpacity` for a named hex is
deliberately light (0.40, *below* the stale cap of 0.62), so unvisited ground reads lighter than an
old sighting. Every theme therefore draws an **unsurveyed rim** on a named hex — `data-rim`, in its
own colours and dash — and that is what the distinction rests on. This is the reverse of what the
guidance here said for a while: the named fade used to run at 0.78 so that the wash alone would
separate the two, and at that strength a named forest and a named desert were the same pale smudge.
Terrain is the one fact a named hex carries, and the map was throwing it away to make a point the
rim makes better.

The same reasoning is why the shared fade is damped before a theme paints with it, and it applies to
**both** faded states: a fade meant to *hide* ground and a treatment meant to *age* or *reserve* it
are not the same strength. Painting a theme's own wash at the full `fogOpacity` buries the terrain,
and every faded hex comes out the same colour whatever it is made of — a stale ocean has to still
read as ocean, and so does a named one. A theme declares how much it damps, on `MapTheme.fogDamping`
(0 < n <= 1); `buildHexViews` scales `fogOpacity` by it before a theme ever sees the hex, so
`view.fogOpacity` arrives already damped and a theme paints it as it is — never computing its own
opacity from the raw fade. Let the theme's own mark (hatching, a dashed rim, a T-minus number) carry
the meaning the lightened fade no longer can.

Damping is applied to the **same factor** for both states, structurally, because a theme no longer
touches the arithmetic at all. It used to be a theme's own job, and every theme here damped stale and
left named whole, from the days when named was the heavy one — which after the fade was lightened
put unsurveyed ground on top of a long-stale wash instead of clear of it. Cartographer's Table came
out at 0.400 against 0.384, sixteen thousandths apart, and Emblem & Dots and Beveled Tile were not
much better. `mapThemes/index.test.tsx` no longer checks that arithmetic each theme might get wrong;
it checks that no theme reintroduces a private damping, since each theme's own suite only ever sees
its own numbers and none of them could see this.

And do not withhold the terrain paint itself from a named hex. Miniature World did, leaving bare
board — defensible about the *scenery* a modeller adds having been there, which it still withholds,
but not about the ground: a neighbour naming the hex says what terrain is there. Paint it, then say
"nobody has been here" over the top.

**`battle` says two things at once, and a theme must draw both.** It is `"own"` when the viewer's
faction was in the fight, `"other"` when the report only gave them sight of it, and `null` when there
was no battle here or the Battles badge is off - so the condition a theme gates on does not change,
only the colour it picks. Each theme keeps its committed battle tone for `"own"` and has a muted
token of its own for `"other"`, and stamps `data-battle` on the group so a test can scope to it
before asserting a class. Both fields were reserved and always false until their data arrived:
`gate` in ah-lcyn, when the parser read a Gateway, and `battle` in ah-sdw5, when the report's battle
blocks were placed on their hexes. `tier` is `null` for a hex known only from a neighbour's exits,
which gives the town's name but not its size — draw the unknown case rather than guessing a tier.

`units.foreign` is the whole foreign tally and `units.monster` says how many of those belong to the
monster faction, so a theme that does not draw monsters separately still shows everybody present.

## The theme contract

```ts
type MapTheme = {
  id: string;                       // stable: it is what gets persisted
  label: string;                    // what the settings picker shows
  fogDamping: number;                // 0 < n <= 1; applied to the fade before a theme sees it
  Defs?: ComponentType;             // gradients, hatches, filters — optional
  TerrainLayer: ComponentType<LayerProps>;
  RoadLayer: ComponentType<LayerProps>;  // usually `roadLayer(style)`
  MarkLayer: ComponentType<LayerProps>;
  markFootprint: (view: HexView) => MarkSpot[];  // where MarkLayer draws, for the biome symbols
  name: (view: HexView) => SettlementName | null; // how the theme letters a settlement's name
  SelectionMark?: ComponentType;    // optional: replaces the map's selection ring
  Overlay?: ComponentType;          // optional: one map-wide effect, drawn only while animating
};

type LayerProps = { views: HexView[] };
type MarkSpot = { x: number; y: number; r: number };  // fractions of HEX_RADIUS from the centre
type SettlementName = { y: number; fontPx: number; className: string; x?: number; upper?: boolean };
```

`TerrainLayer` is rendered three times, once per knowledge bucket, weakest knowledge first.
`RoadLayer` and `MarkLayer` are rendered once each over every hex on the level.

`markFootprint` says where the theme draws its marks and labels inside a hex, as circles, so the
map's biome symbols (ah-d9jb.4) can keep clear of them. Write it in `paint.ts` from the same anchors
`MarkLayer` draws at (`markSpot(at, size, MOCKUP_RADIUS)` turns a mockup point and size into a
`MarkSpot`), so the two cannot drift apart. Leave out the roads, which the map claims itself under
every theme, and any ring round the rim, which lies outside every symbol spot. The table test in
`mapThemes/index.test.tsx` holds every registered theme to claiming room for each mark it can draw.

`name` says how the theme letters a settlement's name - its baseline and lettering size, its own
classes, an offset and capitals if it wants them - and `null` exactly where it writes none (Emblem &
Dots writes a name only under a settlement emblem). **A theme never draws the name itself**: the map
draws every theme's names in one shared layer (`mapThemes/settlementNames.tsx`), directly above the
marks, followed by the hex's coordinates when they are on (ah-ezyg). Whether a hex is named
(`themeWritesName`) and where its name sits for the note pin (`themeNameLine`) are both read off this
one declaration, so they cannot drift from what is drawn (ah-37t4r). `fontPx` must match the font
size the theme's `theme.css` gives the class; a test in `mapThemes/index.test.tsx` reads both.

Two rules a theme may not break: **never import another theme**, and **never import the settings
store**. Everything a theme is allowed to know arrives in its `HexView`s, and the settings store
imports the registry in order to validate the persisted theme id — so a theme reaching back for a
setting closes that loop into an import cycle.

## Adding an overlay

Something every theme should show - a print, a badge, a layer over the hexes - is **one change in
the map, never one per theme** (ah-37t4r; the hex coordinates of ah-ezyg paid an edit per theme
before it). The map already draws its shared layers this way: the hex coordinates (`hexCoords.tsx`),
the settlement names (`settlementNames.tsx`), the blocked rings and labels (`blockedLayer.tsx`), the
biome symbols (`BiomeSymbolLayer.tsx`) and the roads (`MilestoneRoadLayer.tsx`).

1. **Put the fact in the view.** A new field on `HexView`, filled by `buildHexView`, behind a badge in
   `BADGES` if a person can switch it off.
2. **Draw it in a shared layer** of its own under `mapThemes/`, a component taking `views` and drawing
   in shared geometry (`radii(...)`, `view.at`), and render it once in `MapCanvas.tsx` at the depth
   it belongs - under the marks, or over them as the names and coordinates are.
3. **Let each theme colour it without code.** Read the ink from a custom property with a fallback
   (`var(--map-border-ink)`, `var(--map-mark-ground)`, or a new `--map-<overlay>-*` pair), which a
   theme sets on its `.map-theme-<id>` rule only if it wants a different look.
4. **Keep clear of the theme's marks** where it sits inside the hex, by asking `theme.markFootprint`
   as the biome symbols do, rather than asking each theme to make room.

A theme edits its `index.tsx` for an overlay only when it draws that thing as its own art - each look
draws last turn's battle in its own idiom (a medallion emblem, a red-pencil starburst, pixel
sprites), so the battle badge is theme code - or when one of its own marks sits in the overlay's way
and must step aside (`StepsDown`, ah-qf24).

## Adding a theme

Four steps, and none of them touch `MapCanvas.tsx` or any other theme.

1. **Create the directory** `packages/shared/src/workspace/mapThemes/<yourTheme>/` holding:
   - `index.tsx` — the `MapTheme` object and its layer components, including a `ROAD_STYLE` (fed to
     `roadLayer(style)` for `RoadLayer`) and a `fogDamping` factor
   - `paint.ts` — every layout and priority decision, as pure functions, `markFootprint` among them
   - `theme.css` — the theme's own colours and its zoom-band policy
   - `<yourTheme>.test.tsx` — pure tests over `paint.ts`, plus a render test
2. **Register it** — one entry in `MAP_THEMES` in `mapThemes/index.ts`.
3. **Import its stylesheet** — one `@import` line at the top of `packages/shared/src/theme.css`.
4. **Test it** — see below.

### Colours

Never a hex literal in `.ts`/`.tsx` — `theme.test.ts` fails the build on one, because a hard-coded
colour neither follows `data-theme` nor shows up in the parity check. Declare namespaced custom
properties in the theme's own `theme.css`, and give **every one of them** a light counterpart:

```css
:root {
  --ct-parchment: #efe3c2;
  --ct-ink: #4a3a22;
}
:root[data-theme="light"] {
  --ct-parchment: #fbf4e2;
  --ct-ink: #6b5836;
}
.ct-name {
  fill: var(--ct-ink);
}
```

`theme.test.ts` enforces the pairing, and also that the stylesheet is imported at all — a theme
whose CSS nobody imports renders unstyled, and nothing else would say so.

A theme picks terrain paint by `view.terrainKind`, never by the report's raw `terrain` word: through
`terrainClassName(prefix, kind)` from `mapThemes/terrain.ts`, or through `terrainFillClass` from
`mapHexView.ts` for the app's own palette. The kind is already resolved against the ruleset's water
terrains, so a lake the ruleset calls water arrives as `ocean`. Its stylesheet must declare
`.<prefix>-terrain-<kind>` for every kind in `TERRAIN_KINDS` plus `other`, which `theme.test.ts`
enforces. A new terrain is one `TERRAIN_KINDS` entry, one `fill-terrain-*` line in `mapHexView.ts`,
a biome image, and CSS.

Walls a report proves, and province borders, are drawn by MapCanvas itself, not by a theme layer. A
theme gives both their colours by declaring three custom properties once, on its own
`.map-theme-<id>` rule: `--map-border-ink` (the border), `--map-wall-ink` (its strongest ink, for
the wall's bar and ticks) and `--map-mark-ground` (the halo under both). `theme.test.ts` enforces
that every theme declares all three and restates neither mark. The brass a wall turns under the
pointer is shared and needs nothing from the theme.

### Fonts

A theme may bring its own typeface. Fonts are bundled, never fetched, because the app runs offline:
add the `@fontsource/<family>` package to `packages/shared`, and import its latin subset as a
side-effect import at the top of the theme's `index.tsx` (`import "@fontsource/cinzel/latin-700.css";`),
so deleting the theme deletes the import. A browser only downloads a face it actually draws with, so
a theme nobody has selected costs nothing; the web build precaches `woff2` for offline use. Always
give a fallback stack, and keep using the `font-size` longhand (below).

### Selection and animation

A theme may bring its own **selection mark** (`SelectionMark`), drawn about the selected hex's
centre in world units **in place of** the map's white ring, and inside the same group that replays
the lock-on pulse on a fresh selection. Supplying one makes the theme responsible for the selection
being unmistakable on every terrain it paints and at every zoom: give the mark a casing in the
theme's darkest ink, and never let an animation take it away entirely (8-Bit Quest's outline dims
to 40% while only its pointing hand blinks fully). The keyboard focus ring and the dossier's brass
highlight stay the map's.

A theme may also bring one **map-wide effect** (`Overlay`): drawn in screen space above the world
and below the rulers, never taking a pointer, and only while the map may animate. Collective's scan
line and Stained Glass's sliding glint are the two there are.

Animation answers to two switches, and `theme.test.ts` holds every theme to both: the player's
**Animate map theme** setting, which the map stamps on its root as `map-animate`, and the viewer's
**reduced-motion** preference. So every `animation:` in a theme's sheet is written
`.map-theme-<id>.map-animate .<class>` inside `@media (prefers-reduced-motion: no-preference)`, and a
theme never reads the setting itself. Animate an inner group, never the element carrying the SVG
`transform` that places a mark: a CSS `transform` replaces the attribute rather than adding to it.

### Zoom bands

The band policy is CSS, keyed on the root classes `map-far` / `map-mid` / `map-near` that
`MapCanvas` stamps, so changing band costs one class swap and no re-render.

**Scope every rule to your own theme.** All theme stylesheets are loaded whichever theme is
selected, so an unscoped rule goes on applying under themes that have never heard of yours — and
because the map's shared classes (`map-label`, `map-glyph`) are meant to be reused, an unscoped rule
of yours will hide another theme's labels. `MapCanvas` stamps `map-theme-<id>` on the same element
as the band class, so the two combine without a descendant space:

```css
.map-theme-tactical-hud.map-far .hud-badge,
.map-theme-tactical-hud.map-far .hud-number,
.map-theme-tactical-hud.map-mid .hud-number {
  display: none;
}
```

### Geometry

The design proposals are drawn at hex radius 46; the map runs at `HEX_RADIUS` 18. Take an anchor
from a mockup by dividing by 46 and express it as a fraction of the radius — `radii(0.6)` from
`mapThemes/geometry.ts` — tuning only where legibility at 18 demands it. The layout *rules* are the
contract, not the absolute pixel sizes.

A **stroke's width** is the exception that needs deciding rather than copying, because
`vector-effect: non-scaling-stroke` is the map's habit and most of a theme's strokes keep it. The
line: a mark that stands for something *on the ground* and spans a hex — a road, and the route
above it — is measured in the hex's own units both along and across, so it shrinks with the map.
The outlines of glyphs, pips, chips and rims are ink on a mark rather than the mark itself, and
stay screen-constant like the labels. Roads were on the wrong side of that line until ah-ebv, and
grew wider than their own hexes at far zoom.

By the map's convention, glyphs and pips scale with the world while labels stay screen-constant:
give a label the shared `map-label` class, which divides its font size by `--map-scale`, or divide by
it yourself if the theme wants its own type.

Two things worth copying from Cartographer's Table:

- **Draw the whole hex in the mockup's coordinates and scale it once.** That theme sets
  `SCALE = HEX_RADIUS / 46` and wraps each hex's marks in `scale(SCALE)`, so every number in the
  module can be read straight off the proposal and compared with it. Labels stay *outside* that
  group, because scaling text with the hex is the thing this map left a canvas to avoid.
- **Use `font-size` longhand, never the `font` shorthand.** A `calc()` inside the shorthand is valid
  CSS that some renderers drop, and a label that loses its `calc()` falls back to a default size
  several times the width of the hex. The desktop shell draws in whatever WebKit the system
  provides, so the map does not gamble on shorthand parsing.

### Testing

Vitest runs in plain node with no DOM, so render tests use `renderToStaticMarkup` from
`react-dom/server` — no new dependency, no environment switch:

```tsx
const views = buildHexViews(CONGESTED_HEXES, { showStaleness: true, showTextures: false,
                                               badges: allBadges(true) });
const svg = renderToStaticMarkup(<svg><yourTheme.MarkLayer views={views} /></svg>);
expect(svg).toContain('data-chip="ship"');
```

A theme's settlement name is not in its `MarkLayer` - the map draws it - so a test of the name
renders the shared layer after the marks, as the map does:
`<SettlementNameLayer views={views} name={yourTheme.name} />` (`mapThemes/settlementNames.tsx`).

`mapThemes/congestedFixture.ts` is the deliberately overloaded seven-hex neighbourhood the design
proposals were drawn over — a city with a battle, a guard, three unit groups, works, a ship and two
roads in one hex. Every theme is judged against it, because the real test of a hex design is not the
sparse hex but the full one. Put the characteristic decision (emblem priority, rail assignment, roof
cluster by tier) in `paint.ts` and test it as a pure function; use the render test to prove the
components actually emit what those decisions decided.

The registry suite renders every shipped theme over the fixture, so a theme that throws is caught
whether or not anyone wrote a test for it.

**Then look at it in the running app, not only in a fixture.** Every fault found in the first theme
was a visual one that a green suite said nothing about: a `calc()` dropped inside a `font` shorthand,
a wash that buried the terrain, unvisited ground drawn as an aged page. The fixture missed the last
two because it happens to contain one stale hex and no named one. Load a real report, switch to the
theme, and look at each knowledge state and both app themes before calling it done.

**A fixture that lacks a dimension cannot test that dimension, however hard you look at it.** This is
the trap behind most of the faults in this epic, and staring harder does not help:

- `congestedFixture.ts` holds no **named** hex, so nothing built on it can show what unsurveyed
  ground looks like. That is how a wash meant for aged pages got applied to unvisited ground.
- Rendering the knowledge states with textures **off** cannot show what they look like with textures
  **on**, and the reverse is just as blind: a textured hex draws no scenery whatever its knowledge,
  so a "withholds the scenery" check written with textures on passes against a theme that withholds
  nothing. Pick the mode in which the behaviour under test can actually differ, and say why.

So: render the knowledge states in both texture modes, and when a check comes back clean, ask what
the input could not have expressed rather than what it proved.

**Scope a class assertion to the element under test.** A hex contains unit marks, guard marks and
settlement marks that share the same group classes, so `expect(svg).toContain("ct-fill-foreign")`
passes whatever the guard is painted. Two tests written exactly that way passed against the bug they
were written to catch. Match the element first (`data-scene="guard"`), then assert inside it — and
mutation-check anything asserting a colour or a class by reverting the fix and watching it fail.

## Removing a theme

Delete the directory, its entry in `MAP_THEMES`, and its `@import` in `theme.css`. Nothing else
refers to it by name: anyone whose persisted setting named it lands on `DEFAULT_MAP_THEME_ID`
instead, by `knownMapTheme` in `settingsStore.ts`.

**Removing the *default* is the case that needs care**, because two things name it outside the
registry list: `DEFAULT_MAP_THEME_ID` itself, and the hard-coded last resort inside `getMapTheme`
that keeps the signature's promise for a caller passing an empty registry. Move both before
deleting the directory, or the build fails on an import that no longer resolves.

Check what the theme was the last user of, too — nothing reports this, and removing Classic
orphaned more than it looked like it would: the shared `#stale-hatch` pattern in `MapCanvas.tsx`,
`unitPipRadius` in `mapHexView.ts`, and three fields of `HexPaint` that were being computed for
every hex on every render with no remaining reader. Those were deleted with the theme.

The shared **palette** was left standing on purpose, and it is the distinction worth drawing: the
twelve `--color-terrain-*` properties, `--color-map-edge`, `--color-unit-*`, `--color-settlement`
and the `.map-label` class are now used by nothing, but they are the offer this document makes to
the next theme, not leftovers. Dead code goes; an unused offer stays, and says so.

## Settings

`mapTheme` (a registry id), `textureSet` (an id from `workspace/textureSets.ts`) and
`biomeTextures` live in `settingsStore.ts`, persist through the same
`localStorage` blob as every other preference, and apply to the open map immediately — the shell
resolves the id with `getMapTheme` on each render, so there is nothing to reload. An id the build
does not know falls back to `DEFAULT_MAP_THEME_ID`, because storage is hand-editable and a build
can be downgraded past a theme it once shipped. A texture set the build does not know falls back
to Standard the same way, at the same two doors. The set reaches the themes as
`TextureStyle` (its directory, rotation step, water wrap and any pictures that failed to load), so
no theme knows a set by name.

That fallback happens at **two** separate doors, and the startup one is easy to miss: `setMapTheme`
runs the id through `knownMapTheme`, but rehydration merges the stored blob straight into state
without ever reaching the setter. What reconciles a returning player's blob is
`applyPersistedSettings`, alongside the same reconciliation every other hand-editable setting gets.
A test that only calls `persist.rehydrate()` is not testing the app's startup path.

The settings picker reads its options from `mapThemeOptions()`, never from a list of its own, which
is what makes step 2 above sufficient.
