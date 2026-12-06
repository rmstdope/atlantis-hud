import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HexNode } from "../../../hexMapModel";
import { TERRAIN_KINDS } from "../terrain";
import { CONGESTED_CENTRE, CONGESTED_HEXES, NAMED_ONLY } from "../congestedFixture";
import { allBadges, buildHexViews, type HexView, type HexViewOptions } from "../hexView";
import { miniatureWorld } from "./index";
import { decorationFor, figureCount, GROUNDS, roofCluster, unitStand } from "./paint";
import { SettlementNameLayer } from "../settlementNames";

const ALL_ON: HexViewOptions = {
  showStaleness: true,
  showTextures: false,
  badges: allBadges(true)
};

function draw(
  Layer: typeof miniatureWorld.TerrainLayer,
  hexes: HexNode[],
  options: Partial<HexViewOptions> = {}
): string {
  const views = buildHexViews(hexes, { ...ALL_ON, ...options });
  return renderToStaticMarkup(
    <svg>
      <Layer views={views} />
    </svg>
  );
}

function viewWith(changes: Partial<HexView>): HexView {
  const [base] = buildHexViews([CONGESTED_CENTRE], ALL_ON);
  return { ...base, ...changes };
}

/** The battle group alone, so a class assertion cannot pass on some other mark's class. */
function battleGroup(svg: string, involvement: string): string {
  const start = svg.indexOf(`data-battle="${involvement}"`);
  expect(start).toBeGreaterThan(-1);
  return svg.slice(svg.lastIndexOf("<g", start), svg.indexOf("</g>", start));
}

function marks(views: HexView[]): string {
  return renderToStaticMarkup(
    <svg>
      <miniatureWorld.MarkLayer views={views} />
      <SettlementNameLayer views={views} name={miniatureWorld.name} />
    </svg>
  );
}

describe("the diorama's own conventions", () => {
  it("names itself for the picker and the persisted setting", () => {
    expect(miniatureWorld.id).toBe("miniature-world");
    expect(miniatureWorld.label).toBe("Miniature World");
  });

  /**
   * A scene composed like a painting: every piece has a ground it stands on, and the grounds are
   * fixed so a full hex reads as a rich scene rather than as overlapping icons.
   */
  it("gives every piece of the scene a fixed ground", () => {
    expect(GROUNDS.guard.x).toBeLessThan(0); // the NW approach
    expect(GROUNDS.guard.y).toBeLessThan(0);
    expect(GROUNDS.battle.x).toBeGreaterThan(0); // smoke over the settlement, upper right
    expect(GROUNDS.battle.y).toBeLessThan(0);
    expect(GROUNDS.gate.x).toBeLessThan(0); // the arch rises in the west
    expect(GROUNDS.monsters.x).toBeGreaterThan(0); // prowling the eastern rim
    expect(GROUNDS.shaft.x).toBeLessThan(0); // the pit sinks SW
    expect(GROUNDS.shaft.y).toBeGreaterThan(0);
    expect(GROUNDS.cave.x).toBeGreaterThan(0); // cave and harbour share the SE shore
    expect(GROUNDS.cave.y).toBeGreaterThan(0);
    expect(GROUNDS.harbour.y).toBeGreaterThan(0);
    expect(GROUNDS.workshops.x).toBeGreaterThan(0); // NE of the settlement
    expect(GROUNDS.workshops.y).toBeLessThan(0);
    expect(GROUNDS.people.y).toBeGreaterThan(0); // the people gather along the bottom
  });
});

describe("the settlement, read from its roofs alone", () => {
  it("multiplies roofs with the tier", () => {
    // The acceptance criterion for this design: tier legible from the cluster without a label.
    expect(roofCluster("village").roofs).toHaveLength(1);
    expect(roofCluster("town").roofs).toHaveLength(2);
    expect(roofCluster("city").roofs).toHaveLength(6);
  });

  it("gives a city the ground shadow that makes it read as a town of its own", () => {
    expect(roofCluster("city").shadow).toBe(true);
    expect(roofCluster("town").shadow).toBe(false);
    expect(roofCluster("village").shadow).toBe(false);
  });

  it("builds the humblest village when the report never said the tier", () => {
    expect(roofCluster(null).roofs).toHaveLength(1);
  });

  it("draws the cluster and names it", () => {
    const svg = marks(buildHexViews([CONGESTED_CENTRE], ALL_ON));

    expect(svg).toContain('data-scene="settlement"');
    expect(svg).toContain('data-tier="city"');
    expect((svg.match(/data-roof/g) ?? []).length).toBe(6);
    expect(svg).toContain(">Marn<");
  });
});

describe("the people along the bottom", () => {
  it("stands more figures for a crowd than for a lone unit, up to three", () => {
    expect(figureCount(1)).toBe(1);
    expect(figureCount(2)).toBe(1);
    expect(figureCount(5)).toBe(2);
    expect(figureCount(40)).toBe(3);
  });

  it("splits the hex into own, other factions and monsters", () => {
    // The view model's foreign tally still holds the monsters inside it.
    expect(unitStand({ own: 12, foreign: 8, monster: 5 }).map((s) => [s.group, s.count])).toEqual([
      ["own", 12],
      ["foreign", 3],
      ["monster", 5]
    ]);
  });

  it("centres the gathering whatever it holds", () => {
    const xs = (n: number) =>
      unitStand({ own: n > 0 ? 1 : 0, foreign: n > 1 ? 2 : 0, monster: n > 2 ? 1 : 0 }).map(
        (stand) => stand.x
      );

    expect(xs(1)).toEqual([0]);
    expect(xs(2)[0]).toBe(-xs(2)[1]);
    expect(xs(3)[1]).toBe(0);
  });

  it("draws figures with their counts beneath", () => {
    const svg = marks(buildHexViews([CONGESTED_CENTRE], ALL_ON));

    expect(svg).toContain('data-people="own"');
    expect(svg).toContain(">12<");
  });
});

describe("the rest of the scene", () => {
  const congested = () => marks(buildHexViews(CONGESTED_HEXES, ALL_ON));

  it("stands a guard at the approach, in the colour of whoever holds the hex", () => {
    expect(congested()).toContain('data-scene="guard"');
    expect(congested()).toContain('data-guard="own"');
  });

  it("sinks a pit, opens a cave, and moors a boat, each on its own ground", () => {
    for (const piece of ["shaft", "cave", "harbour", "monsters", "workshop"]) {
      expect(congested()).toContain(`data-scene="${piece}"`);
    }
  });

  it("gives the battle its own ground, beside the gate no report describes yet", () => {
    const svg = marks([viewWith({ battle: "own", gate: true })]);

    expect(svg).toContain('data-scene="battle"');
    expect(svg).toContain('data-scene="gate"');
    expect(marks(buildHexViews(CONGESTED_HEXES, ALL_ON))).not.toContain('data-scene="battle"');
  });

  it("sharpens the blades of a battle the viewer fought in and dulls one they watched", () => {
    const own = battleGroup(marks([viewWith({ battle: "own" })]), "own");
    const other = battleGroup(marks([viewWith({ battle: "other" })]), "other");

    expect(own).toContain('class="mw-blades"');
    expect(other).toContain('class="mw-blades-other"');
  });

  it("leaves an empty hex an empty landscape", () => {
    const empty = marks([
      viewWith({
        settlement: null,
        units: { own: 0, foreign: 0, monster: 0 },
        guard: null,
        ships: 0,
        buildings: 0,
        shafts: 0,
        lairs: 0
      })
    ]);

    expect(empty).not.toContain("data-scene=");
  });
});

describe("terrain, painted rather than filled", () => {
  const tridentTerrains = TERRAIN_KINDS;

  it("paints a lake with its own gradient and the sea's waves (ah-vsjg)", () => {
    const svg = draw(miniatureWorld.TerrainLayer, [{ ...CONGESTED_CENTRE, terrain: "lake" }], {
      showTextures: false,
      water: { ocean: "ocean", alsoWater: ["lake"] }
    });

    expect(svg).toContain("url(#mw-grad-lake)");
    expect(svg).toContain(`data-decoration="waves"`);
  });

  it("decorates the ground with what grows or stands on it", () => {
    expect(decorationFor("mountain")).toBe("peaks");
    expect(decorationFor("forest")).toBe("trees");
    expect(decorationFor("jungle")).toBe("trees");
    expect(decorationFor("ocean")).toBe("waves");
    expect(decorationFor("desert")).toBe("dunes");
    expect(decorationFor("plain")).toBeNull();
  });

  it.each([
    ["hill", "peaks"],
    ["grotto", "waves"],
    ["deepforest", "trees"],
    ["tunnels", null],
    ["chasm", null]
  ] as const)("chooses the planned decoration for Trident's %s terrain", (terrain, decoration) => {
    expect(decorationFor(terrain)).toBe(decoration);
  });

  it.each(tridentTerrains)("gives Trident's %s terrain its ground and texture", (terrain) => {
    const flat = draw(
      miniatureWorld.TerrainLayer,
      [{ ...CONGESTED_CENTRE, terrain }],
      { showTextures: false }
    );
    const textured = draw(
      miniatureWorld.TerrainLayer,
      [{ ...CONGESTED_CENTRE, terrain }],
      { showTextures: true }
    );

    expect(flat).toContain(`url(#mw-grad-${terrain})`);
    expect(textured).toContain(`url(#biome-texture-${terrain}-`);
    expect(textured).not.toContain("data-decoration");
  });

  it("paints the decorations in flat colour", () => {
    const svg = draw(miniatureWorld.TerrainLayer, [
      { ...CONGESTED_CENTRE, terrain: "mountain" }
    ]);

    expect(svg).toContain('data-decoration="peaks"');
  });

  /**
   * With textures on the biome image *replaces* the painted decorations - the miniatures then stand
   * directly on the photograph, with no tint at all. Two painted mountains over a photograph of a
   * mountain is the one thing this design must not do.
   */
  it("drops the decorations when the biome image is doing that job", () => {
    const svg = draw(
      miniatureWorld.TerrainLayer,
      [{ ...CONGESTED_CENTRE, terrain: "mountain" }],
      { showTextures: true }
    );

    expect(svg).toContain("url(#biome-texture-mountain-");
    expect(svg).not.toContain('data-decoration="peaks"');
    expect(svg).not.toContain("data-tint");
  });
});

/**
 * The three knowledge states, designed before anything else was drawn.
 *
 * Staleness is a grey wash, like a fading memory - the scene is still there, just remembered. A hex
 * nobody has visited is not a faded memory at all: it is a part of the board that was never painted,
 * and it has to read that way at every zoom rather than only where a label survives.
 */
describe("how well the scene is remembered", () => {
  it("washes an old sighting grey, and deeper the longer ago it was", () => {
    const wash = (fog: number) => {
      const svg = renderToStaticMarkup(
        <svg>
          <miniatureWorld.TerrainLayer
            views={[viewWith({ knowledge: "stale", fogOpacity: fog, hatched: true })]}
          />
        </svg>
      );
      return Number(/data-wash="stale"[^>]*opacity="([\d.]+)"/.exec(svg)?.[1]);
    };

    expect(wash(0.3)).toBeLessThan(wash(0.62));
  });

  it("leaves unpainted ground unpainted, with none of the scene's own decoration", () => {
    const named = draw(miniatureWorld.TerrainLayer, [
      { ...NAMED_ONLY, terrain: "mountain", knowledge: "named" }
    ]);

    expect(named).toContain('data-wash="unpainted"');
    expect(named).not.toContain('data-wash="stale"');
    // Nobody has been there to see what the ground looks like, so nothing is painted on it.
    expect(named).not.toContain("data-decoration");
  });

  it("keeps the scene painted on a hex held from an earlier turn", () => {
    const stale = draw(miniatureWorld.TerrainLayer, [
      { ...CONGESTED_CENTRE, terrain: "mountain", knowledge: "stale", ageInTurns: 8 }
    ]);

    // A memory of a mountain is still a memory of a mountain.
    expect(stale).toContain('data-decoration="peaks"');
  });

  it("leaves a hex from this turn's report unwashed", () => {
    expect(draw(miniatureWorld.TerrainLayer, [CONGESTED_CENTRE])).not.toContain("data-wash=");
  });
});

describe("roads, as trodden paths", () => {
  it("runs a tan path to each road's own edge", () => {
    const svg = draw(miniatureWorld.RoadLayer, [CONGESTED_CENTRE]);

    expect((svg.match(/<line /g) ?? []).length).toBe(2);
  });

  it("keeps its width in proportion to the hex, so it shrinks with the map", () => {
    const svg = draw(miniatureWorld.RoadLayer, [CONGESTED_CENTRE]);

    // A stroke pinned to screen pixels keeps its width while the hex around it shrinks, so at the
    // furthest zoom the path is wider than the hex it belongs to. Width in user units, like the
    // spoke's own length, is what makes it fall with the map.
    // 5 is the weight this theme has always drawn: at rest the map's scale is 1, so a road in hex
    // units is the same road it was, and only the zoomed views change. Asserted against the number
    // rather than against `radii(0.278)`, which would only restate the implementation.
    expect(svg).not.toContain("vector-effect");
    expect(Number(/stroke-width="([\d.]+)"/.exec(svg)?.[1])).toBeCloseTo(5, 1);
  });

  it("draws nothing when the roads badge is off", () => {
    expect(
      draw(miniatureWorld.RoadLayer, [CONGESTED_CENTRE], { badges: allBadges(true, { roads: false }) })
    ).not.toContain("<line");
  });
});

/**
 * Unpainted board is washed by the same damped proportion as a remembered scene.
 *
 * It used to take the view model's fade whole, on the grounds that board nobody had painted had
 * nothing underneath worth keeping legible - true while the board was blank, and false now that
 * the terrain is primed onto it. The theme declares the damping now, on `fogDamping`; it is
 * `buildHexViews` that applies it to both faded states alike, which is what keeps them apart:
 * undamped, unsurveyed sat at 0.400 against a long-stale 0.496, close enough to be read as the
 * same wash. The rim is what says which state this is; the wash only has to let the ground show.
 */
describe("how loudly unpainted board is stated", () => {
  it("declares its damping, and paints the fade it is handed", () => {
    const washOf = (fogOpacity: number) => {
      const svg = renderToStaticMarkup(
        <svg>
          <miniatureWorld.TerrainLayer views={[viewWith({ knowledge: "named", unsurveyed: true, fogOpacity })]} />
        </svg>
      );
      return Number(/data-wash="unpainted"[^>]*opacity="([\d.]+)"/.exec(svg)?.[1]);
    };

    expect(miniatureWorld.fogDamping).toBe(0.8);
    // A scale rather than a cap: a heavier fade still washes harder.
    expect(washOf(0.4)).toBeLessThan(washOf(0.75));
  });
});

/**
 * Two faults found in review, both about states that are easy to test only in their happy case.
 */
describe("what unvisited ground and a foreign guard look like", () => {
  /**
   * This asserted the opposite: that a named hex wore no biome image, because a photograph of
   * ground nobody has seen is a claim the board should not make.
   *
   * That reasoning survives for the *scenery* - the trees and peaks a modeller adds having been
   * there - which is still withheld. It did not survive for the ground itself. A neighbour naming
   * the hex says what terrain is there, and suppressing every kind of paint left a named jungle
   * and a named desert identically grey, which is the fault this bead exists to fix. The board
   * still reads as unfinished; the wash and the rim say so over the paint rather than instead
   * of it.
   */
  it("primes unpainted board in its terrain, with the biome images on", () => {
    const svg = draw(
      miniatureWorld.TerrainLayer,
      [{ ...NAMED_ONLY, terrain: "mountain", knowledge: "named" }],
      { showTextures: true }
    );

    expect(svg).toContain("url(#biome-texture-mountain-");
    expect(svg).toContain('data-wash="unpainted"');
    expect(svg).toContain('data-rim="unsurveyed"');
  });

  /**
   * Asserted with the textures **off**, which is the only mode where it means anything: a textured
   * hex has no decoration whatever its knowledge, so the same check with them on would pass
   * against a theme that had stopped withholding scenery altogether.
   */
  it("withholds the scenery a modeller only adds having been there", () => {
    const named = draw(miniatureWorld.TerrainLayer, [{ ...NAMED_ONLY, terrain: "mountain" }], {
      showTextures: false
    });
    const visited = draw(
      miniatureWorld.TerrainLayer,
      [{ ...NAMED_ONLY, terrain: "mountain", knowledge: "current" }],
      { showTextures: false }
    );

    expect(named).not.toContain("data-decoration");
    // The control: the same hex, seen, does get its peaks - so the absence above is the knowledge
    // state talking and not the terrain simply having no decoration to draw.
    expect(visited).toContain('data-decoration="peaks"');
  });

  it("stands a foreign guard in its own colour, not the monsters'", () => {
    // `guard` says who holds the hex, and "somebody else" is not "a wandering monster". Painting
    // both red makes a rival faction's garrison read as wildlife.
    // Scoped to the guard figure itself: the people gathered along the bottom carry these same
    // classes, so a bare `toContain` over the whole hex would pass whatever the guard were painted.
    const figure = (guard: "own" | "foreign") =>
      /<g[^>]*data-scene="guard"[\s\S]*?<\/g>/.exec(marks([viewWith({ guard })]))?.[0] ?? "";

    expect(figure("foreign")).toContain('data-guard="foreign"');
    expect(figure("foreign")).toContain("mw-figure-foreign");
    expect(figure("foreign")).not.toContain("mw-figure-monster");
    expect(figure("own")).toContain("mw-figure-own");
  });
});

/**
 * Board nobody has painted, which this theme took further than any other: a named hex got no
 * terrain at all - no gradient, no biome image - on the reasoning that a photograph of ground
 * nobody has seen is a claim the unpainted board exists to avoid making.
 *
 * The claim was right about the photograph and wrong about the terrain. The report *does* say what
 * is there; a neighbour named it. Painting it as bare primer under the unpainted wash says both
 * things at once - this is jungle, and nobody has been to see it - where blank board said only the
 * second and threw the first away.
 */
describe("unsurveyed board, primed rather than blank", () => {
  it("rims a hex nobody has surveyed", () => {
    expect(draw(miniatureWorld.TerrainLayer, [NAMED_ONLY])).toContain('data-rim="unsurveyed"');
  });

  it("gives an old sighting no unsurveyed rim, however far it has faded", () => {
    const ancient = renderToStaticMarkup(
      <svg>
        <miniatureWorld.TerrainLayer
          views={[viewWith({ knowledge: "stale", fogOpacity: 0.62, hatched: true })]}
        />
      </svg>
    );

    expect(ancient).not.toContain('data-rim="unsurveyed"');
  });

  it("paints a named hex in its terrain's own colours rather than leaving bare board", () => {
    const svg = draw(miniatureWorld.TerrainLayer, [NAMED_ONLY], { showTextures: false });

    expect(svg).toContain("url(#mw-grad-jungle)");
    // Still obviously unfinished: the board wash stays, and stays named as what it is.
    expect(svg).toContain('data-wash="unpainted"');
  });

  it("shows the biome image on a named hex when the textures are on", () => {
    const svg = draw(miniatureWorld.TerrainLayer, [NAMED_ONLY], { showTextures: true });

    expect(svg).toContain("url(#biome-texture-jungle-");
    expect(svg).toContain('data-wash="unpainted"');
  });
});

/** The spots `with` claims that `without` does not: what one mark adds to the footprint. */
function addedSpots(without: HexView, withIt: HexView) {
  const before = miniatureWorld.markFootprint(without);
  return miniatureWorld.markFootprint(withIt).filter(
    (spot) => !before.some((other) => other.x === spot.x && other.y === spot.y && other.r === spot.r)
  );
}

describe("the room this theme's marks take, for the biome symbols to keep clear of (ah-d9jb.4)", () => {
  it("claims the room on the spot where it draws a settlement", () => {
    const added = addedSpots(
      viewWith({ battle: null, settlement: null }),
      viewWith({ battle: null, settlement: { name: "Kharn", tier: "village" } })
    );

    expect(added).toContainEqual(expect.objectContaining({ x: 0, y: -6 / 46 }));
  });

  it("claims room for the guard, which it draws inside the hex rather than round its rim", () => {
    const added = addedSpots(viewWith({ guard: null }), viewWith({ guard: "own" }));

    expect(added).toContainEqual(expect.objectContaining({ x: GROUNDS.guard.x / 46, y: GROUNDS.guard.y / 46 }));
  });
});
