import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CONGESTED_HEXES } from "./congestedFixture";
import { FADE_LIMIT, NAMED_FOG_OPACITY } from "../mapHexView";
import { HEX_RADIUS, ROW_PITCH } from "../mapViewport";
import { allBadges, buildHexViews, dampFog, type HexView } from "./hexView";
import { aHexView } from "./hexViewFixture";
import type { LayerProps, MapTheme } from "./mapTheme";
import { COORDS_CLEARANCE_PX, COORDS_TOP_INSET, themeWritesName } from "./hexCoords";
import { SettlementNameLayer, themeNameLine } from "./settlementNames";
import {
  DEFAULT_MAP_THEME_ID,
  getMapTheme,
  mapThemeOptions,
  MAP_THEMES,
  isMapThemeId
} from "./index";

const views = buildHexViews(CONGESTED_HEXES, {
  showStaleness: true,
  showTextures: false,
  badges: allBadges(true)
});

/**
 * A theme invented entirely inside this test.
 *
 * It exists to prove the claim the engine is built on: a new theme is one module and one registry
 * entry, needing no change to the map, the settings dialog, or any other theme. Everything below
 * treats it exactly as a shipped theme.
 */
const dummy: MapTheme = {
  id: "dummy",
  label: "Dummy",
  fogDamping: 1,
  TerrainLayer: ({ views }: LayerProps) => (
    <g>
      {views.map((view) => (
        <circle key={view.key} cx={view.at.x} cy={view.at.y} r={3} data-dummy="terrain" />
      ))}
    </g>
  ),
  RoadLayer: () => <g data-dummy="roads" />,
  MarkLayer: () => <g data-dummy="marks" />,
  markFootprint: () => [],
  name: () => null
};

describe("the map theme registry", () => {
  it("lists every shipped theme, each with an id and a name to show", () => {
    expect(MAP_THEMES.length).toBeGreaterThan(0);
    for (const theme of MAP_THEMES) {
      expect(theme.id).not.toBe("");
      expect(theme.label).not.toBe("");
    }
  });

  it("keeps theme ids unique, since the id is what gets persisted", () => {
    const ids = MAP_THEMES.map((theme) => theme.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("opens on Cartographer's Table, the most map-like of the designs", () => {
    expect(DEFAULT_MAP_THEME_ID).toBe("cartographers-table");
    expect(getMapTheme(DEFAULT_MAP_THEME_ID).id).toBe("cartographers-table");
  });

  it("no longer ships Classic, and sends anyone who still names it to the default", () => {
    // Classic was the map before the designs arrived, and was retired once they had all landed.
    // Its id lives on in hand-editable storage and in settings blobs written by older builds, so
    // the registry has to answer for it rather than merely not know it.
    expect(isMapThemeId("classic")).toBe(false);
    expect(MAP_THEMES.some((theme) => theme.id === "classic")).toBe(false);
    expect(getMapTheme("classic").id).toBe(DEFAULT_MAP_THEME_ID);
  });

  it("finds a theme by the id that was persisted", () => {
    for (const theme of MAP_THEMES) {
      expect(getMapTheme(theme.id)).toBe(theme);
    }
  });

  it("falls back to the default rather than drawing nothing on an id it does not know", () => {
    // Storage is hand-editable, and a build can be downgraded past a theme it once had.
    expect(getMapTheme("no-such-theme").id).toBe(DEFAULT_MAP_THEME_ID);
    expect(getMapTheme("").id).toBe(DEFAULT_MAP_THEME_ID);
    expect(isMapThemeId("no-such-theme")).toBe(false);
    expect(isMapThemeId(DEFAULT_MAP_THEME_ID)).toBe(true);
  });

  it("still answers with a theme when handed a registry holding none", () => {
    // The signature promises a MapTheme, and the map crashes on anything else. An empty registry
    // is not reachable from the shipped one, but the promise has to hold for the argument form
    // too - which is what the tests and the picker use.
    expect(getMapTheme("no-such-theme", []).id).toBe(DEFAULT_MAP_THEME_ID);
    expect(isMapThemeId(DEFAULT_MAP_THEME_ID, [])).toBe(false);
  });
});

describe("what the settings picker offers", () => {
  it("reads its options from the registry rather than from a list of its own", () => {
    expect(mapThemeOptions()).toEqual(MAP_THEMES.map(({ id, label }) => ({ id, label })));
  });

  it("offers a theme it has never heard of as soon as the registry holds it", () => {
    // The picker gains an entry from the registry entry alone - no case, no branch, no edit.
    const options = mapThemeOptions([...MAP_THEMES, dummy]);

    expect(options.at(-1)).toEqual({ id: "dummy", label: "Dummy" });
  });

  it("resolves a theme from an extended registry the same way", () => {
    expect(getMapTheme("dummy", [...MAP_THEMES, dummy])).toBe(dummy);
  });
});

describe("a theme the engine has never seen", () => {
  it("draws through the same layers every shipped theme draws through", () => {
    const svg = renderToStaticMarkup(
      <svg>
        <dummy.TerrainLayer views={views} />
        <dummy.RoadLayer views={views} />
        <dummy.MarkLayer views={views} />
      </svg>
    );

    // One terrain mark per hex, and the two other layers present: the whole contract.
    expect(svg.match(/data-dummy="terrain"/g)).toHaveLength(views.length);
    expect(svg).toContain('data-dummy="roads"');
    expect(svg).toContain('data-dummy="marks"');
  });
});

describe("every shipped theme", () => {
  it.each(MAP_THEMES.map((theme) => [theme.label, theme] as const))(
    "%s draws the congested neighbourhood without throwing",
    (_label, theme) => {
      const svg = renderToStaticMarkup(
        <svg>
          {theme.Defs ? <theme.Defs /> : null}
          <theme.TerrainLayer views={views} />
          <theme.RoadLayer views={views} />
          <theme.MarkLayer views={views} />
        </svg>
      );

      expect(svg.length).toBeGreaterThan(0);
    }
  );

  it("keeps themes isolated, so removing one cannot break another", () => {
    // Nothing about a theme may depend on another theme existing.
    for (const theme of MAP_THEMES) {
      expect(theme.id).not.toBe("");
      expect(typeof theme.TerrainLayer).toBe("function");
      expect(typeof theme.RoadLayer).toBe("function");
      expect(typeof theme.MarkLayer).toBe("function");
    }
  });

  it.each(MAP_THEMES.map((theme) => [theme.label, theme] as const))(
    "%s draws its roads through the shared road layer",
    (_label, theme) => {
      const svg = renderToStaticMarkup(
        <svg>
          <theme.RoadLayer views={views} />
        </svg>
      );

      expect(svg).toContain('data-layer="roads"');
      expect(svg).not.toContain("vector-effect");
      const widths = [...svg.matchAll(/stroke-width="([\d.]+)"/g)].map((match) => Number(match[1]));
      expect(widths.length).toBeGreaterThan(0);
      for (const width of widths) {
        expect(width).toBeLessThan(HEX_RADIUS);
      }
    }
  );

  it.each(MAP_THEMES.map((theme) => [theme.label, theme] as const))(
    "%s declares a fog damping in (0, 1]",
    (_label, theme) => {
      expect(theme.fogDamping).toBeGreaterThan(0);
      expect(theme.fogDamping).toBeLessThanOrEqual(1);
    }
  );
});

/**
 * The one property the unsurveyed treatment rests on, checked across every theme at once.
 *
 * The fade stopped carrying the named/stale distinction when it was lightened to keep terrain
 * legible; the rim carries it now. But a theme that damps the *stale* wash and not the named one
 * lands them on top of each other again - Cartographer's Table did exactly that, at 0.400 against
 * an ancient sighting's 0.384, and told the two states apart by sixteen thousandths of an opacity.
 * Each theme's own suite tests its own wash, so nothing there could have seen it.
 *
 * The fade is damped once now, in `buildHexViews`, from the theme's own `fogDamping` - so a theme
 * can no longer damp one faded state and not the other, because a theme no longer damps at all.
 * This describe's job is now to see that no theme quietly reintroduces a private damping.
 */
describe("what every theme owes the three knowledge states", () => {
  /**
   * Each theme names its own washes - "unsurveyed" in most, "unpainted" on the board - so the
   * marks are given as alternatives rather than assumed to be one word.
   *
   * The whole tag is matched first and the opacity read out of it afterwards, so attribute order
   * does not matter. Reading them in one pass would have quietly stopped matching the day somebody
   * reordered two JSX props, and a registry-wide guard that silently finds nothing is worse than
   * no guard: `toBeDefined` below is what would fire, naming the wrong thing.
   */
  const opacitiesOf = (svg: string, marks: string): number[] =>
    Array.from(svg.matchAll(/<[a-z]+\s[^>]*>/gu))
      .map((match) => match[0])
      .filter((tag) => new RegExp(`data-(?:wash|dim)="(?:${marks})"`, "u").test(tag))
      .map((tag) => Number(/\sopacity="([\d.]+)"/u.exec(tag)?.[1]))
      .filter((opacity) => !Number.isNaN(opacity));

  const render = (theme: MapTheme, view: HexView) =>
    renderToStaticMarkup(
      <svg>
        <theme.TerrainLayer views={[view]} />
      </svg>
    );

  const [base] = buildHexViews(CONGESTED_HEXES, {
    showStaleness: true,
    showTextures: false,
    badges: allBadges(true)
  });

  it.each(MAP_THEMES.map((theme) => [theme.label, theme] as const))(
    "%s paints the fade it is handed, unchanged, for named and stale alike",
    (_label, theme) => {
      const named = render(theme, {
        ...base,
        knowledge: "named",
        unsurveyed: true,
        fogOpacity: 0.5,
        hatched: false
      });
      const stale = render(theme, { ...base, knowledge: "stale", fogOpacity: 0.5, hatched: true });

      const [namedOpacity] = opacitiesOf(named, "unsurveyed|unpainted");
      const [staleOpacity] = opacitiesOf(stale, "stale");

      expect(namedOpacity).toBeCloseTo(0.5, 3);
      expect(staleOpacity).toBeCloseTo(0.5, 3);
    }
  );

  it.each(MAP_THEMES.map((theme) => [theme.label, theme] as const))(
    "%s keeps unsurveyed ground comfortably lighter than the oldest sighting",
    (_label, theme) => {
      const namedOpacity = dampFog(NAMED_FOG_OPACITY, theme.fogDamping);
      const staleOpacity = dampFog(FADE_LIMIT, theme.fogDamping);
      const named = render(theme, {
        ...base,
        knowledge: "named",
        unsurveyed: true,
        fogOpacity: namedOpacity,
        hatched: false
      });
      const ancient = render(theme, {
        ...base,
        knowledge: "stale",
        fogOpacity: staleOpacity,
        hatched: true
      });

      // Comfortably apart, not merely ordered: two washes a hundredth apart are the same wash.
      expect(staleOpacity - namedOpacity).toBeGreaterThan(0.05);
      // And the mark that actually names the state, which the fade no longer does.
      expect(named).toContain('data-rim="unsurveyed"');
      expect(ancient).not.toContain('data-rim="unsurveyed"');
    }
  );
});

/**
 * The unvisited switch, off (ah-7czr): a never-visited hex is drawn exactly like a current one in
 * every theme - no dim, no wash, no dashed rim. The view model says so with `unsurveyed: false`
 * and no fade; this is what checks no theme still reads `knowledge` for the look.
 */
describe("the unvisited switch, off", () => {
  const render = (theme: MapTheme, view: HexView) =>
    renderToStaticMarkup(
      <svg>
        <theme.TerrainLayer views={[view]} />
      </svg>
    );
  const [base] = buildHexViews(CONGESTED_HEXES, {
    showStaleness: true,
    showTextures: false,
    badges: allBadges(true)
  });
  const current = { ...base, knowledge: "current" as const, fogOpacity: 0, hatched: false };

  it.each(MAP_THEMES.map((theme) => [theme.label, theme] as const))(
    "%s draws a named hex it is told not to mark as unvisited like a current one",
    (_label, theme) => {
      const named = render(theme, { ...current, knowledge: "named", unsurveyed: false });

      expect(named).not.toMatch(/data-(?:rim|wash|dim)="(?:unsurveyed|unpainted)"/u);
      expect(named).toBe(render(theme, { ...current, unsurveyed: false }));
    }
  );
});

/** A hex holding nothing at all, for the footprint table below to add one mark to at a time. */
function bareView(overrides: Partial<HexView> = {}): HexView {
  return aHexView({ key: "4,4,1", at: { x: 0, y: 0 }, terrain: "plain", terrainKind: "plain", ...overrides });
}

/**
 * One hex per mark a theme can draw, each holding that mark and nothing else.
 *
 * The guard is not here: three themes draw it as a ring round the rim, outside every symbol spot,
 * so it claims no room there. The two that draw it as a figure inside the hex pin that in their
 * own tests.
 */
const ONE_MARK: Array<[string, Partial<HexView>]> = [
  ["a village", { settlement: { name: "Kharn", tier: "village" } }],
  ["a city", { settlement: { name: "Kharn", tier: "city" } }],
  ["a settlement of unknown size", { settlement: { name: "Kharn", tier: null } }],
  ["own units", { units: { own: 2, foreign: 0, monster: 0 } }],
  ["foreign units", { units: { own: 0, foreign: 3, monster: 0 } }],
  ["monsters", { units: { own: 0, foreign: 1, monster: 1 } }],
  ["a battle", { battle: "own" }],
  ["ships", { ships: 2 }],
  ["buildings", { buildings: 4 }],
  ["a shaft", { shafts: 1 }],
  ["a lair", { lairs: 1 }],
  ["a gate", { gate: true }]
];

describe("where every theme says its marks are, for the biome symbols to keep clear of (ah-d9jb.4)", () => {
  it("claims no room in a hex with nothing in it", () => {
    for (const theme of MAP_THEMES) {
      expect(theme.markFootprint(bareView()), theme.id).toEqual([]);
    }
  });

  it("claims room for every mark it can draw, so no symbol is drawn over one", () => {
    for (const theme of MAP_THEMES) {
      for (const [what, overrides] of ONE_MARK) {
        expect(theme.markFootprint(bareView(overrides)).length, `${theme.id}: ${what}`).toBeGreaterThan(0);
      }
    }
  });

  it("keeps every claim inside the hex, in fractions of its radius", () => {
    for (const theme of MAP_THEMES) {
      for (const [what, overrides] of ONE_MARK) {
        for (const spot of theme.markFootprint(bareView(overrides))) {
          expect(Math.hypot(spot.x, spot.y), `${theme.id}: ${what}`).toBeLessThanOrEqual(1.1);
          expect(spot.r, `${theme.id}: ${what}`).toBeGreaterThan(0);
          expect(spot.r, `${theme.id}: ${what}`).toBeLessThan(1);
        }
      }
    }
  });

  it("leaves roads to the map, which draws them the same way under every theme", () => {
    for (const theme of MAP_THEMES) {
      expect(theme.markFootprint(bareView({ roads: ["n", "se"] })), theme.id).toEqual([]);
    }
  });
});

describe("the coordinates joining a settlement's name, in every theme (ah-ezyg)", () => {
  const NAMED: ReadonlyArray<[string, Partial<HexView>]> = [
    ["a settlement alone", {}],
    ["a settlement with units", { units: { own: 3, foreign: 2, monster: 1 } }],
    ["a settlement with a gate", { gate: true }],
    ["a settlement with a battle", { battle: "own" }],
    ["a settlement with a ship and a building", { ships: 1, buildings: 1 }]
  ];
  const named = (overrides: Partial<HexView>, coords: string | null) =>
    aHexView({ settlement: { name: "Kerrin", tier: "city" }, coords, ...overrides });
  const marks = (theme: MapTheme, view: HexView) =>
    renderToStaticMarkup(
      <svg>
        <theme.MarkLayer views={[view]} />
      </svg>
    );
  /** What the map draws for a hex: the theme's marks, then the shared name layer over them. */
  const map = (theme: MapTheme, view: HexView) =>
    renderToStaticMarkup(
      <svg>
        <theme.MarkLayer views={[view]} />
        <SettlementNameLayer views={[view]} name={theme.name} />
      </svg>
    );

  it("follow the name on its line wherever the theme writes the name, and only there", () => {
    for (const theme of MAP_THEMES) {
      const writesName = themeWritesName(theme);
      for (const [what, overrides] of NAMED) {
        const view = named(overrides, "33,25");
        const markup = map(theme, view);
        const label = `${theme.id}: ${what}`;
        if (writesName(view)) {
          expect(markup, label).toMatch(/Kerrin<tspan[^>]*data-coords-tail[^>]*> 33,25<\/tspan>/i);
        } else {
          expect(markup, label).not.toContain("data-coords-tail");
          expect(markup.toLowerCase(), label).not.toContain("kerrin");
        }
      }
    }
  });

  it("are never placed by a theme itself: no theme's marks write the name (ah-37t4r)", () => {
    for (const theme of MAP_THEMES) {
      for (const [what, overrides] of NAMED) {
        const markup = marks(theme, named(overrides, "33,25")).toLowerCase();
        expect(markup, `${theme.id}: ${what}`).not.toContain("kerrin");
        expect(markup, `${theme.id}: ${what}`).not.toContain("data-coords-tail");
      }
    }
  });

  it("names at least the plain settlement in every theme, so the join is never silently lost", () => {
    for (const theme of MAP_THEMES) {
      expect(themeWritesName(theme)(named({}, "33,25")), theme.id).toBe(true);
    }
  });

  it("add nothing to any name while the switch is off", () => {
    for (const theme of MAP_THEMES) {
      for (const [what, overrides] of NAMED) {
        expect(map(theme, named(overrides, null)), `${theme.id}: ${what}`).not.toContain(
          "data-coords-tail"
        );
      }
    }
  });

  it("never print coordinates on a hex the theme names nothing in", () => {
    for (const theme of MAP_THEMES) {
      expect(map(theme, aHexView({ coords: "33,25" })), theme.id).not.toContain("33,25");
    }
  });
});

describe("every mark in the coordinates' way steps down beneath them (ah-qf24)", () => {
  /**
   * Where the coordinates sit at the closest zoom (scale 4, a hex 72 screen px across its radius),
   * in fractions of the radius: from just inside the top edge down by the clearance, and as wide as
   * a five-character print and its halo (about 22 screen px). A mark whose footprint reaches into
   * this box is in the coordinates' way. A settlement and its name are the hex's own centre-piece
   * and never step down, and a hex with a settlement is written up by name in most looks anyway.
   */
  const CLOSEST_SCALE = 4;
  const top = -(ROW_PITCH / HEX_RADIUS) + COORDS_TOP_INSET;
  const box = {
    left: -11 / (HEX_RADIUS * CLOSEST_SCALE),
    right: 11 / (HEX_RADIUS * CLOSEST_SCALE),
    top,
    bottom: top + COORDS_CLEARANCE_PX / (HEX_RADIUS * CLOSEST_SCALE)
  };
  const inTheWay = (spot: { x: number; y: number; r: number }) => {
    const dx = spot.x - Math.min(box.right, Math.max(box.left, spot.x));
    const dy = spot.y - Math.min(box.bottom, Math.max(box.top, spot.y));
    return Math.hypot(dx, dy) < spot.r;
  };

  /** Everything an unnamed hex can carry, stale, so Blueprint letters its revision note too. */
  const crowded = (coords: string | null) =>
    aHexView({
      coords,
      battle: "own",
      units: { own: 3, foreign: 2, monster: 1 },
      guard: "own",
      ships: 2,
      buildings: 2,
      shafts: 1,
      lairs: 1,
      gate: true,
      knowledge: "stale",
      hatched: true,
      fogOpacity: 0.3,
      ageInTurns: 8
    });
  const drawn = (theme: MapTheme, view: HexView) =>
    renderToStaticMarkup(
      <svg>
        <theme.TerrainLayer views={[view]} />
        <theme.MarkLayer views={[view]} />
      </svg>
    );
  const wrapped = (markup: string) => markup.split("data-steps-down").slice(1);

  /** What steps down in each look, by the attribute that names it. */
  const STEPS_DOWN: Record<string, string[]> = {
    "cartographers-table": [],
    "tactical-hud": ['data-station="battle"'],
    "miniature-world": [],
    "emblem-and-dots": [],
    "beveled-tile": ['data-chip="battle"'],
    collective: ['data-mark="battle"'],
    chronicle: ['data-mark="guard"'],
    blueprint: ['data-note="rev"', 'data-mark="battle"'],
    "stained-glass": ['data-mark="battle"'],
    "eight-bit-quest": ['data-mark="buildings"']
  };

  it("names every look", () => {
    expect(Object.keys(STEPS_DOWN).sort()).toEqual(MAP_THEMES.map((theme) => theme.id).sort());
  });

  it("wraps exactly the marks whose footprint reaches the coordinates at the closest zoom", () => {
    for (const theme of MAP_THEMES) {
      const view = crowded("32,50");
      const steps = wrapped(drawn(theme, view));
      expect(steps.length, theme.id).toBe(theme.markFootprint(view).filter(inTheWay).length);
      expect(steps.length, theme.id).toBe(STEPS_DOWN[theme.id].length);
      STEPS_DOWN[theme.id].forEach((mark, index) => {
        // The wrapper's own first child is the mark it steps down.
        expect(steps[index].slice(0, 400), `${theme.id}: ${mark}`).toContain(mark);
      });
    }
  });

  it("wraps nothing on a hex without coordinates", () => {
    for (const theme of MAP_THEMES) {
      expect(drawn(theme, crowded(null)), theme.id).not.toContain("data-steps-down");
    }
  });

  it("steps Beveled Tile's battle chip down beside a settlement's name as well as centred", () => {
    const theme = getMapTheme("beveled-tile");
    const named = aHexView({
      coords: "33,25",
      battle: "own",
      settlement: { name: "Kerrin", tier: "town" }
    });
    const room = (view: HexView) => /--mark-room:([-\d.]+)px/.exec(drawn(theme, view))?.[1];
    const beside = wrapped(drawn(theme, named));

    expect(beside).toHaveLength(1);
    expect(beside[0].slice(0, 400)).toContain('data-chip="battle"');
    // Both positions share one height, so the chip beside the name has the same room to clear.
    expect(room(named)).toBeDefined();
    expect(room(named)).toBe(room(aHexView({ coords: "33,25", battle: "own" })));
  });

  it("tells the stylesheet which hexes carry their coordinates in their name up close", () => {
    const named = aHexView({
      coords: "33,25",
      battle: "own",
      settlement: { name: "Kerrin", tier: "town" }
    });
    for (const theme of MAP_THEMES) {
      for (const step of wrapped(drawn(theme, named))) {
        // The wrapper's own attributes, up to the end of its opening tag.
        const tag = step.slice(0, step.indexOf(">"));
        if (themeWritesName(theme)(named)) {
          expect(tag, theme.id).toContain('data-named="true"');
        } else {
          expect(tag, theme.id).not.toContain("data-named");
        }
      }
    }
  });
});

describe("where each look letters a settlement's name, for the note pin to clear (ah-qf24)", () => {
  const named = aHexView({ coords: "33,25", settlement: { name: "Kerrin", tier: "town" } });
  const city = aHexView({ coords: "33,25", settlement: { name: "Kerrin", tier: "city" } });
  const unnamed = aHexView({ coords: "33,25" });
  const camel = (id: string) => id.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

  it("is given exactly where the look writes the name", () => {
    for (const theme of MAP_THEMES) {
      for (const view of [named, city, unnamed]) {
        expect(themeNameLine(theme)(view) !== null, theme.id).toBe(themeWritesName(theme)(view));
      }
    }
  });

  it("is the baseline and the lettering size the look draws the name with", () => {
    for (const theme of MAP_THEMES) {
      const css = readFileSync(new URL(`./${camel(theme.id)}/theme.css`, import.meta.url), "utf8");
      for (const view of [named, city]) {
        const line = themeNameLine(theme)(view);
        if (line === null) continue;
        const markup = renderToStaticMarkup(
          <svg>
            <SettlementNameLayer views={[view]} name={theme.name} />
          </svg>
        );
        const text = /<text([^>]*)>Kerrin<tspan/i.exec(markup)?.[1] ?? "";
        expect(text, theme.id).not.toBe("");
        expect(Number(/\by="([-\d.]+)"/.exec(text)?.[1]), theme.id).toBeCloseTo(line.y, 3);
        const sizes = (/class="([^"]*)"/.exec(text)?.[1] ?? "")
          .split(" ")
          .map((name) =>
            new RegExp(`\\.${name}\\s*\\{[^}]*font-size:\\s*calc\\(([\\d.]+)px`).exec(css)?.[1]
          )
          .filter((size): size is string => size !== undefined);
        expect(sizes.length, theme.id).toBeGreaterThan(0);
        expect(line.fontPx, theme.id).toBe(Number(sizes[sizes.length - 1]));
      }
    }
  });
});
