import { renderToStaticMarkup } from "react-dom/server";
import { radii } from "./mapThemes/geometry";
import { afterEach, describe, expect, it } from "vitest";
import { SURFACE_LEVEL, type HexMapModel } from "../hexMapModel";
import type { HexNoteRecord, MapShape, MapWall } from "@atlantis/core-client";
import { MapCanvas } from "./MapCanvas";
import { getMapTheme } from "./mapThemes";
import { NO_MAP_VIEW } from "./mapViewState";
import { useWorkspaceStore } from "../workspaceStore";
import { renderWithStoreState, restoreStoresForTest } from "../testing/storeState";
import type { RouteOverlay } from "./routeOverlay";
import { wallTip } from "./routeWall";
import { CONGESTED_CENTRE, CONGESTED_HEXES, NAMED_ONLY } from "./mapThemes/congestedFixture";
import { DEFAULT_TEXTURE_STYLE, allBadges, type TextureStyle } from "./mapThemes/hexView";
import {
  terrainTextureBrightness,
  terrainTextureRotation,
  textureCoverTransform
} from "./mapHexView";
import { COLUMN_PITCH, ROW_PITCH } from "./mapViewport";
import type { LayerProps, MapTheme } from "./mapThemes/mapTheme";
import type { WaterTerrains } from "./mapThemes/terrain";

/**
 * What the map promises a theme, as opposed to what any one theme does with it.
 *
 * Rendered with a probe theme whose every layer does nothing but announce itself, so the assertions
 * are about composition alone: which layers are called, in what order, over which hexes, and what
 * the map stamps on its own root. `docs/ui/map-themes.md` states all of this to theme authors, and
 * nothing else checks it - the smoke suite exercises the map through whichever theme is the
 * default, which would go on looking right if the contract quietly changed underneath it.
 */
function probe(): MapTheme {
  const mark = (layer: string) => (props: LayerProps) => (
    <g data-layer={layer} data-count={props.views.length} />
  );
  return {
    id: "probe",
    label: "Probe",
    fogDamping: 0.5,
    Defs: () => <linearGradient id="probe-gradient" />,
    TerrainLayer: (props) => (
      // The knowledge of the bucket, so the three calls can be told apart and ordered.
      <g
        data-layer="terrain"
        data-knowledge={props.views[0]?.knowledge ?? "empty"}
        data-fog={props.views[0]?.fogOpacity ?? "none"}
      />
    ),
    RoadLayer: mark("roads"),
    MarkLayer: mark("marks"),
    markFootprint: () => [],
    name: () => null
  };
}

const model: HexMapModel = {
  hexes: CONGESTED_HEXES,
  levels: [SURFACE_LEVEL],
  currentTurn: 71,
  walls: []
};

/** A theme whose mark layer states each hex's battle tone, so the prop can be followed through. */
function battleProbe(): MapTheme {
  return {
    ...probe(),
    MarkLayer: (props: LayerProps) => (
      <g data-layer="marks">
        {props.views
          .filter((view) => view.battle !== null)
          .map((view) => (
            <g key={view.key} data-battle={view.battle} data-region={view.key} />
          ))}
      </g>
    )
  };
}

function draw(
  theme: MapTheme = probe(),
  notes: HexNoteRecord[] = [],
  badges = allBadges(true),
  battles?: ReadonlyMap<string, "own" | "other">,
  showTextures = false,
  textureStyle: TextureStyle = DEFAULT_TEXTURE_STYLE,
  water?: WaterTerrains
): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={theme}
      level={1}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={showTextures}
      textureStyle={textureStyle}
      water={water}
      badges={badges}
      notes={notes}
      battles={battles}
    />
  );
}

const WALL: MapWall = {
  from: { x: 0, y: 0, z: 1 },
  direction: "north",
  to: { x: 0, y: -2, z: 1 },
  provenBy: [{ coordinate: { x: 0, y: 0, z: 1 }, terrain: "cavern" }]
};

/** The same map as `draw` at its defaults, with one wall on the surface. */
function drawWithWalls(level = 1, badges = allBadges(true)): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={{ ...model, walls: [WALL] }}
      theme={probe()}
      level={level}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={badges}
      notes={[]}
    />
  );
}

/** The congested fixture's terrain as a real theme draws it, with the unvisited switch as given. */
function drawUnvisited(showUnvisited: boolean | undefined): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={{ ...model, hexes: [...CONGESTED_HEXES, NAMED_ONLY] }}
      theme={getMapTheme("tactical-hud")}
      level={1}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showUnvisited={showUnvisited}
      showTextures={false}
      badges={allBadges(true)}
      notes={[]}
    />
  );
}

describe("the unvisited switch (ah-7czr)", () => {
  it("rims never-visited ground while it is on, and when nobody says", () => {
    expect(drawUnvisited(true)).toContain('data-rim="unsurveyed"');
    expect(drawUnvisited(undefined)).toContain('data-rim="unsurveyed"');
  });

  it("draws never-visited ground like any other hex when it is off", () => {
    const off = drawUnvisited(false);

    expect(off).not.toContain('data-rim="unsurveyed"');
    expect(off).not.toContain('data-dim="unsurveyed"');
    // Old sightings are the staleness switch's, and stay faded.
    expect(off).toContain('data-dim="stale"');
  });
});

describe("walls", () => {
  it("draws a wall above the hit layer, so it can be pointed at", () => {
    const html = drawWithWalls();

    expect(html.indexOf('data-testid="map-wall"')).toBeGreaterThan(html.lastIndexOf("data-region-id="));
  });

  it("draws a wall over the province border", () => {
    const html = drawWithWalls();

    expect(html).toContain("region-outline");
    expect(html.indexOf('data-testid="map-wall"')).toBeGreaterThan(html.lastIndexOf("region-outline"));
  });

  it("keeps a wall screen-constant, ticks included", () => {
    const html = drawWithWalls();

    for (const part of ["map-wall-halo", "map-wall-bar", "map-wall-ticks"]) {
      const tag = html.match(new RegExp(`<path[^>]*class="${part}"[^>]*>`));
      expect(tag, part).not.toBeNull();
      expect(tag![0]).toContain('vector-effect="non-scaling-stroke"');
    }
  });

  it("explains each side of a wall with its own title", () => {
    const html = drawWithWalls();
    const titles = html.match(/<title>No way through: cavern \(0,0,1\) has no exit to the north\.<\/title>/g);

    expect(titles).toHaveLength(2);
  });

  it("draws walls whatever the marks list says", () => {
    expect(drawWithWalls(1, allBadges(false))).toContain('data-testid="map-wall"');
  });

  it("draws no wall on another level", () => {
    expect(drawWithWalls(2)).not.toContain('data-testid="map-wall"');
  });
});

it("renders only hexes on the selected level", () => {
  const surface = CONGESTED_CENTRE;
  const underworld = {
    ...CONGESTED_CENTRE,
    regionId: "2:7,53",
    coordinate: { ...CONGESTED_CENTRE.coordinate, z: 2 },
    label: "cavern (7,53) in Underworld"
  };
  const twoLevelModel: HexMapModel = {
    ...model,
    hexes: [surface, underworld],
    levels: [
      SURFACE_LEVEL,
      { z: 2, name: "underworld" }
    ]
  };
  const drawLevel = (level: number) =>
    renderToStaticMarkup(
      <MapCanvas
        gameId={null}
        model={twoLevelModel}
        theme={probe()}
        level={level}
        selectedRegionId={null}
        selectionEpoch={0}
        pickEpoch={0}
        onSelectRegion={() => {}}
        showStaleness
        showTextures={false}
        badges={allBadges(true)}
      />
    );

  const surfaceSvg = drawLevel(1);
  expect(surfaceSvg).toContain('data-region-id="1:7,53"');
  expect(surfaceSvg).not.toContain('data-region-id="2:7,53"');

  const underworldSvg = drawLevel(2);
  expect(underworldSvg).toContain('data-region-id="2:7,53"');
  expect(underworldSvg).not.toContain('data-region-id="1:7,53"');
});

function note(overrides: Partial<HexNoteRecord> = {}): HexNoteRecord {
  return {
    id: "note-1",
    gameId: "game-1",
    regionId: "1:7,53",
    text: "an ally named this hex",
    onMap: true,
    turn: 71,
    createdAt: "2026-08-15T00:00:00Z",
    updatedAt: "2026-08-15T00:00:00Z",
    ...overrides
  };
}

/** The same map, with a hex selected - and an epoch, so the pulse-class test can vary it. */
function drawSelected(selectedRegionId: string, selectionEpoch = 0): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={1}
      selectedRegionId={selectedRegionId}
      selectionEpoch={selectionEpoch}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
    />
  );
}

/** The same map, with a hex highlighted the way the faction dossier highlights one (ah-bu2c). */
function drawHighlighted(highlightedRegionId: string | null, selectedRegionId: string | null = null): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={1}
      selectedRegionId={selectedRegionId}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
      highlightedRegionId={highlightedRegionId}
    />
  );
}

/** The same map, with a one-step route drawn across it and the hex entered assessed as risky. */
function drawWithRoute(): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={1}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
      route={{
        origin: { x: 7, y: 53, z: 1 },
        hexes: [{ x: 7, y: 51, z: 1 }],
        solidSteps: 1,
        passage: null,
        beyond: null,
        wall: null
      }}
      routeRisk={[
        {
          coordinate: { x: 7, y: 51, z: 1 },
          level: "high",
          hostileStrength: 6,
          ownStrength: 1,
          foreignUnits: 6,
          monsters: 2,
          guards: 0,
          unknown: false,
          lastSeenTurn: 71,
          reason: "six foreign units and two monsters"
        }
      ]}
    />
  );
}

describe("what the map hands a theme", () => {
  it("resolves terrain against the water terrains it is given", () => {
    const kinds: MapTheme = {
      ...probe(),
      TerrainLayer: ({ views }: LayerProps) => (
        <g>
          {views.map((view) => (
            <g key={view.key} data-region={view.key} data-kind={view.terrainKind} />
          ))}
        </g>
      )
    };
    const withWater = (water?: WaterTerrains) =>
      draw(kinds, [], allBadges(true), undefined, false, DEFAULT_TEXTURE_STYLE, water);

    expect(withWater({ ocean: "ocean", alsoWater: ["mountain"] })).toContain(
      'data-region="1:7,51" data-kind="ocean"'
    );
    expect(withWater()).toContain('data-region="1:7,51" data-kind="mountain"');
  });

  it("defines a stable rotated texture pattern for textured ground", () => {
    const svg = draw(probe(), [], allBadges(true), undefined, true);
    const rotation = terrainTextureRotation("1:7,51");
    const brightness = terrainTextureBrightness("1:7,51");
    const tone = Math.round(brightness * 100);

    expect(svg).toMatch(
      new RegExp(
        `<pattern id="biome-texture-mountain-${rotation}-${tone}"[^>]*patternTransform="rotate\\(${rotation} 0.5 0.5\\)"><image[^>]*style="filter:brightness\\(${brightness}\\)"`
      )
    );
    expect(svg).not.toContain('id="biome-texture-nexus-');
  });

  it("leaves biome textures unrotated when rotation is off", () => {
    const svg = draw(probe(), [], allBadges(true), undefined, true, { ...DEFAULT_TEXTURE_STYLE, rotate: false });
    const pattern = svg.match(/<pattern id="biome-texture-mountain-0-\d+"[^>]*>/)?.[0];

    expect(pattern).toBeDefined();
    expect(pattern).not.toContain("patternTransform");
  });

  it("hands no water to the browser's own animation, which repaints every frame (ah-5l9jg)", () => {
    expect(draw(probe(), [], allBadges(true), undefined, true)).not.toContain("<animateTransform");
    expect(
      draw(probe(), [], allBadges(true), undefined, true, { ...DEFAULT_TEXTURE_STYLE, tiles: false })
    ).not.toContain("<animateTransform");
  });

  it("marks water textures to slide along their rotated pattern axis", () => {
    const svg = draw(probe(), [], allBadges(true), undefined, true);

    expect(svg).toMatch(
      /<pattern id="biome-texture-ocean-[^"]+"[^>]*><g data-water-loop="1"><image/
    );
  });

  it("slides mirrored water over two widths, its middle copy reflected", () => {
    const svg = draw(probe(), [], allBadges(true), undefined, true, {
      ...DEFAULT_TEXTURE_STYLE,
      tiles: false
    });
    const pattern = svg.match(/<pattern id="biome-texture-ocean-[^"]+-c-m"[^>]*>.*?<\/pattern>/)?.[0];

    expect(pattern).toBeDefined();
    const images = [...(pattern ?? "").matchAll(/<image[^>]*>/g)].map((match) => match[0]);
    expect(images).toHaveLength(3);
    expect(images[0]).toContain('x="-2"');
    expect(images[1]).toContain('transform="scale(-1 1)"');
    expect(images[1]).toContain('x="0"');
    expect(images[2]).toContain('x="0"');
    expect(images[2]).not.toContain("transform");
    // Standard's speed over a loop two widths long.
    expect(pattern).toContain('<g data-water-loop="2">');
  });

  it("turns a picture that does not tile inside a frame that covers the hex", () => {
    const svg = draw(probe(), [], allBadges(true), undefined, true, {
      ...DEFAULT_TEXTURE_STYLE,
      rotationStep: 60,
      tiles: false
    });
    const rotation = terrainTextureRotation("1:7,51", 60);
    const pattern = svg.match(/<pattern id="biome-texture-mountain-[^"]+-c"[^>]*>.*?<\/pattern>/)?.[0];

    expect(pattern).toBeDefined();
    expect(pattern).not.toContain("patternTransform");
    expect(pattern).toContain(`<g transform="${textureCoverTransform(rotation)}"><image`);
  });

  it("draws a lake's picture through the fresh-water tint, and holds it still while the sea moves (ah-vsjg)", () => {
    const lake = {
      ...CONGESTED_CENTRE,
      regionId: "1:30,30",
      coordinate: { ...CONGESTED_CENTRE.coordinate, x: 30, y: 30 },
      terrain: "lake"
    };
    const drawn = (textureStyle: TextureStyle) =>
      renderToStaticMarkup(
        <MapCanvas
          gameId={null}
          model={{ ...model, hexes: [...CONGESTED_HEXES, lake] }}
          theme={probe()}
          level={1}
          selectedRegionId={null}
          selectionEpoch={0}
          pickEpoch={0}
          onSelectRegion={() => {}}
          showStaleness
          showTextures
          textureStyle={textureStyle}
          badges={allBadges(true)}
          notes={[]}
        />
      );
    const svg = drawn(DEFAULT_TEXTURE_STYLE);
    const pattern = svg.match(/<pattern id="biome-texture-lake-[^"]+"[^>]*>.*?<\/pattern>/)?.[0];
    const sea = svg.match(/<pattern id="biome-texture-ocean-[^"]+"[^>]*>.*?<\/pattern>/)?.[0];

    expect(svg).toMatch(/<filter id="lake-fresh"[^>]*>.*?feColorMatrix.*?<\/filter>/);
    expect(pattern).toContain('<g filter="url(#lake-fresh)"><image href="/biomes/ocean_512.png"');
    expect(pattern).not.toContain("data-water-loop");
    expect(sea).toContain("data-water-loop");
    expect(sea).not.toContain("lake-fresh");

    const covering = drawn({ ...DEFAULT_TEXTURE_STYLE, tiles: false });
    const covered = covering.match(/<pattern id="biome-texture-lake-[^"]+-c"[^>]*>.*?<\/pattern>/)?.[0];
    expect(covered).toContain('filter="url(#lake-fresh)"');
    expect(covered).not.toContain("data-water-loop");
  });

  it("defines the fresh-water tint only while textures are drawn", () => {
    expect(draw()).not.toContain('id="lake-fresh"');
  });

  it("leaves water textures still when their animation is off", () => {
    const svg = draw(probe(), [], allBadges(true), undefined, true, { ...DEFAULT_TEXTURE_STYLE, animateWater: false });

    expect(svg).not.toContain("data-water-loop");
  });

  it("hands a theme the fade already damped by its own factor", () => {
    // CONGESTED_HEXES' one stale hex is eight turns old: 0.46 raw, halved by the probe theme's own
    // 0.5 damping.
    const svg = draw();

    expect(svg).toContain('data-fog="0.23"');
  });

  it("draws terrain weakest-knowledge first, so better knowledge is never buried", () => {
    const order = [...draw().matchAll(/data-layer="terrain" data-knowledge="(\w+)"/g)].map(
      (match) => match[1]
    );

    // The fixture holds current and stale hexes but none known only by name, so the first bucket
    // is empty - it is still drawn, and still drawn first.
    expect(order).toEqual(["empty", "stale", "current"]);
  });

  it("draws roads before marks, and marks over every hex on the level", () => {
    // Roads are the map's own milestone network now (experiment), so the theme's road layer and
    // its count are no longer on the page; the order, and the marks' coverage, still hold.
    const svg = draw();
    const layers = [...svg.matchAll(/data-layer="(roads|marks)"/g)];

    expect(layers.map((match) => match[1])).toEqual(["roads", "marks"]);
    expect(Number(/data-layer="marks" data-count="(\d+)"/.exec(svg)?.[1])).toBe(CONGESTED_HEXES.length);
  });

  it("keeps roads beneath the route overlay, the way a traveller crosses one", () => {
    const svg = draw();

    expect(svg.indexOf('data-layer="roads"')).toBeLessThan(svg.indexOf('data-layer="marks"'));
  });

  it("draws an outline and a name for every piece when the regions badge is on", () => {
    // The whole congested neighbourhood is one connected piece of "Inhead".
    const svg = draw();

    expect(svg).toContain('data-testid="region-decorations"');
    expect((svg.match(/class="region-outline"/g) ?? []).length).toBe(1);
    expect((svg.match(/class="region-outline-halo"/g) ?? []).length).toBe(1);
    // The halo pass draws first, so it never buries an ink path along a shared province boundary.
    expect(svg.indexOf('class="region-outline-halo"')).toBeLessThan(
      svg.indexOf('class="region-outline"')
    );
    expect(svg).toContain("Inhead");

    // The name's size lives in CSS now, not as an inline style per piece.
    const nameTagMatch = /<text[^>]*class="region-name"[^>]*>/.exec(svg);
    expect(nameTagMatch).not.toBeNull();
    const nameTag = nameTagMatch?.[0] ?? "";
    expect(nameTag).not.toContain("font-size");
    expect(nameTag).not.toContain("letter-spacing");
    expect(nameTag).not.toContain("stroke-width");
  });

  it("keeps the province border screen-constant, dashes included", () => {
    const svg = draw();
    const inkTag = /<path[^>]*class="region-outline"[^>]*\/?>/.exec(svg)?.[0] ?? "";
    const haloTag = /<path[^>]*class="region-outline-halo"[^>]*\/?>/.exec(svg)?.[0] ?? "";

    expect(inkTag).toContain('vector-effect="non-scaling-stroke"');
    expect(haloTag).toContain('vector-effect="non-scaling-stroke"');
  });

  it("draws nothing when the regions badge is off", () => {
    const svg = draw();
    const withoutRegions = renderToStaticMarkup(
      <MapCanvas
        gameId={null}
        model={model}
        theme={probe()}
        level={1}
        selectedRegionId={null}
        selectionEpoch={0}
        pickEpoch={0}
        onSelectRegion={() => {}}
        showStaleness
        showTextures={false}
        badges={allBadges(true, { regions: false })}
      />
    );

    expect(svg).toContain('data-testid="region-decorations"');
    expect(withoutRegions).not.toContain('data-testid="region-decorations"');
    expect(withoutRegions).not.toContain("region-outline");
    expect(withoutRegions).not.toContain("region-outline-halo");
  });

  it("sits the region decorations after the roads layer and before the route overlay and marks", () => {
    const svg = draw();

    expect(svg.indexOf('data-layer="roads"')).toBeLessThan(
      svg.indexOf('data-testid="region-decorations"')
    );
    expect(svg.indexOf('data-testid="region-decorations"')).toBeLessThan(
      svg.indexOf('data-layer="marks"')
    );
  });

  it("renders the theme's own defs among the map's", () => {
    const svg = draw();

    // Inside the shared defs, beside the fog lattice rather than loose in the document.
    expect(svg).toContain('id="probe-gradient"');
    expect(svg.indexOf('id="fog-lattice"')).toBeLessThan(svg.indexOf('id="probe-gradient"'));
    expect(svg.indexOf('id="probe-gradient"')).toBeLessThan(svg.indexOf("</defs>"));
  });

  it("names the theme on its root, which is what a theme's stylesheet hangs off", () => {
    expect(draw()).toContain("map-theme-probe");
  });

  it("asks nothing of a theme beyond the three layers, its footprint and its name line, defs being optional", () => {
    const bare: MapTheme = {
      id: "bare",
      label: "Bare",
      fogDamping: 1,
      TerrainLayer: () => null,
      RoadLayer: () => null,
      MarkLayer: () => null,
      markFootprint: () => [],
      name: () => null
    };

    expect(() => draw(bare)).not.toThrow();
  });

  it("measures the route and its risk in the hex's units, as a theme's roads are", () => {
    // The route crosses the same hexes the roads run through, and both are drawn under the world
    // transform. Pinned to screen pixels a 5px casing stops matching the ground as the map zooms
    // out - at minimum zoom a hex is 9px across - and it buries the road it should be read against.
    // 5, 3 and 2 are the weights the map has always drawn: at rest the scale is 1, so this is what
    // it looked like before, and only the zoomed views change.
    const svg = drawWithRoute();
    // The route's own polylines only; the selected hex now carries `stroke-selection-*` classes on
    // polygons, so no polyline shares a class with it.
    const lines = [...svg.matchAll(/<polyline[^>]*>/g)]
      .map((match) => match[0])
      .filter((tag) => /stroke-brass-bright|stroke-spark/.test(tag));
    const risk = /<polygon[^>]*fill-opacity="0\.28"[^>]*>/.exec(svg)?.[0] ?? "";
    const widthOf = (tag: string) => Number(/stroke-width="([\d.]+)"/.exec(tag)?.[1]);

    // The glow, the bright core and the pale thread through it, the route being wholly solid.
    expect(lines).toHaveLength(3);
    for (const tag of [...lines, risk]) {
      expect(tag).not.toContain("vector-effect");
    }
    expect(lines.map(widthOf)).toEqual([radii(0.75), radii(0.22), radii(0.08)]);
    expect(widthOf(risk)).toBeCloseTo(2, 1);
  });

  it("keeps the hit layer and the rulers whatever the theme draws", () => {
    // Shared, and deliberately out of a theme's reach: a theme that drew nothing at all must still
    // leave the map clickable and readable.
    const svg = draw();

    expect(svg).toContain('aria-label="hex 1:7,53"');
    expect(svg).toContain('data-testid="map-ruler-x"');
  });

  it("carries no data-map-insets before the strip has been measured", () => {
    // A static render never runs effects, so useOverlayInsets never measures - the attribute is
    // absent rather than "null", which is what the smoke suite's helper polls for.
    const svg = draw();

    expect(svg).not.toContain("data-map-insets");
  });
});

describe("the selected hex's double ring", () => {
  it("marks the selected hex with a casing and ring pair", () => {
    const svg = drawSelected("1:7,53");
    const ringGroupMatch = /<g[^>]*data-testid="map-selection-ring"[^>]*>[\s\S]*?<\/g>\s*<\/g>/.exec(
      svg
    );
    expect(ringGroupMatch).not.toBeNull();
    const ringGroup = ringGroupMatch?.[0] ?? "";

    const polygons = [...ringGroup.matchAll(/<polygon[^>]*>/g)].map((match) => match[0]);
    expect(polygons).toHaveLength(2);

    const casing = polygons.find((tag) => tag.includes("stroke-selection-casing"));
    const ring = polygons.find((tag) => tag.includes("stroke-selection-ring"));
    expect(casing).toBeDefined();
    expect(ring).toBeDefined();
    expect(casing).toContain('stroke-width="7"');
    expect(ring).toContain('stroke-width="3"');
    expect(casing).toContain('vector-effect="non-scaling-stroke"');
    expect(ring).toContain('vector-effect="non-scaling-stroke"');
  });

  it("draws nothing when no hex is selected", () => {
    const svg = draw();

    expect(svg).not.toContain('data-testid="map-selection-ring"');
  });

  it("pulses on user selection but not on a restored one", () => {
    const restored = drawSelected("1:7,53", 0);
    expect(restored).not.toContain("map-selection-pulse");

    const selected = drawSelected("1:7,53", 1);
    expect(selected).toContain("map-selection-pulse");
  });
});

describe("the notes layer", () => {
  it("pins a hex holding a map-visible note", () => {
    const svg = draw(probe(), [note()]);

    expect(svg).toContain('data-testid="map-notes"');
    const pins = [...svg.matchAll(/data-testid="map-note-pin"/g)];
    expect(pins).toHaveLength(1);
    expect(svg).toContain('aria-label="notes on hex 1:7,53"');
    // A single note draws no count badge - just the glyph.
    expect(svg.slice(svg.indexOf('data-testid="map-notes"'))).not.toContain("<circle");
  });

  it("shows a count badge when a hex holds several map-visible notes", () => {
    const svg = draw(probe(), [note({ id: "newest" }), note({ id: "older" })]);

    expect([...svg.matchAll(/data-testid="map-note-pin"/g)]).toHaveLength(1);
    expect(svg).toContain(">2</text>");
  });

  it("draws nothing for a note that is not shown on the map", () => {
    const svg = draw(probe(), [note({ onMap: false })]);

    expect(svg).not.toContain('data-testid="map-notes"');
  });

  it("draws nothing when the Notes badge is off", () => {
    const svg = draw(probe(), [note()], allBadges(true, { notes: false }));

    expect(svg).not.toContain('data-testid="map-notes"');
  });

  it("opens no tag stack on a static render - nothing is open at mount", () => {
    const svg = draw(probe(), [note()]);

    expect(svg).not.toContain('data-testid="map-note-tags"');
  });
});

/** The same map, with a hovered trade route's arrow across it. */
function drawWithArrow(twoWay: boolean): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={1}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
      arrow={{
        from: { x: 7, y: 53, z: 1 },
        to: { x: 9, y: 51, z: 1 },
        twoWay,
        fromTag: "buy wine $28",
        toTag: "sell wine $51"
      }}
    />
  );
}

describe("MapCanvas trade arrow", () => {
  it("runs a track between the two towns of a hovered route, tagging each", () => {
    const svg = drawWithArrow(false);

    expect(svg).toContain('data-testid="trade-arrow"');
    expect([...svg.matchAll(/class="trade-track"/g)]).toHaveLength(1);
    expect(svg).toContain('data-testid="trade-tag-from"');
    expect(svg).toContain(">buy wine $28</text>");
    expect(svg).toContain(">sell wine $51</text>");
  });

  it("gives a circuit a second lane for the way back", () => {
    expect([...drawWithArrow(true).matchAll(/class="trade-track"/g)]).toHaveLength(2);
  });

  it("draws no arrow when no route is hovered", () => {
    expect(draw()).not.toContain('data-testid="trade-arrow"');
  });
});

describe("the highlighted hex's brass ring", () => {
  it("rings the highlighted hex in brass, distinctly from the selection", () => {
    const svg = drawHighlighted("1:8,54", "1:7,53");
    const ringMatch = /<g[^>]*data-testid="map-highlight-ring"[^>]*>[\s\S]*?<\/g>/.exec(svg);
    expect(ringMatch).not.toBeNull();
    const ring = [...(ringMatch?.[0] ?? "").matchAll(/<polygon[^>]*>/g)].map((match) => match[0]);
    // Brass, never the selection white: a second ring in `--color-selection-ring` would be
    // indistinguishable from a selection, which is the one thing this must not be.
    expect(ring.some((tag) => tag.includes("stroke-brass"))).toBe(true);
    expect(ring.every((tag) => !tag.includes("stroke-selection-ring"))).toBe(true);
    // The same geometry as the selection ring, so the two marks differ in colour and nothing else.
    expect(ring.some((tag) => tag.includes('stroke-width="3"'))).toBe(true);
    expect(svg).toContain('data-testid="map-selection-ring"');
  });

  it("draws no ring for null, and none when the prop is left off entirely", () => {
    expect(drawHighlighted(null)).not.toContain('data-testid="map-highlight-ring"');
    expect(draw()).not.toContain('data-testid="map-highlight-ring"');
  });

  it("rings a highlighted hex that is also the selected one, without dropping either mark", () => {
    const svg = drawHighlighted("1:7,53", "1:7,53");
    expect(svg).toContain('data-testid="map-highlight-ring"');
    expect(svg).toContain('data-testid="map-selection-ring"');
  });
});

describe("a theme's own selection mark and map-wide effect", () => {
  function drawWith(theme: MapTheme, animateTheme: boolean): string {
    return renderToStaticMarkup(
      <MapCanvas
        gameId={null}
        model={model}
        theme={theme}
        level={1}
        selectedRegionId="1:7,53"
        selectionEpoch={1}
        pickEpoch={0}
        onSelectRegion={() => {}}
        showStaleness
        showTextures={false}
        badges={allBadges(true)}
        animateTheme={animateTheme}
      />
    );
  }
  const marked: MapTheme = {
    ...probe(),
    SelectionMark: ({ view }) => <g data-probe="selection" data-view={view?.key ?? "none"} />,
    Overlay: () => <rect data-probe="overlay" />
  };

  it("marks the selection with the theme's own mark in place of the map's ring", () => {
    const svg = drawWith(marked, true);
    const ring = svg.slice(svg.indexOf('data-testid="map-selection-ring"'));

    expect(ring).toContain('data-probe="selection"');
    // Handed the selected hex's own view, so a part in the coordinates' way can step down (ah-qf24).
    expect(ring).toContain('data-view="1:7,53"');
    // Still inside the pulse group, so a fresh selection replays the lock-on with the theme's mark.
    expect(ring.indexOf("map-selection-pulse")).toBeLessThan(ring.indexOf('data-probe="selection"'));
    expect(svg).not.toContain("stroke-selection-ring");
  });

  it("keeps the map's own ring for a theme that brings no mark", () => {
    expect(drawWith(probe(), true)).toContain("stroke-selection-ring");
  });

  it("draws the theme's overlay, and says the map may animate, only while it may", () => {
    const moving = drawWith(marked, true);
    const still = drawWith(marked, false);

    expect(moving).toContain('data-probe="overlay"');
    expect(moving).toMatch(/class="[^"]*\bmap-animate\b/);
    expect(still).not.toContain('data-probe="overlay"');
    expect(still).not.toContain("map-animate");
  });
});

describe("the map's view controls", () => {
  it("are no longer drawn in the map's own corner", () => {
    // ah-ljil moved the zoom buttons up into the overlay strip beside the Badges chip, where the
    // shell's `data-map-overlay="top"` marking and its conditional z-lift already are. The map
    // keeps the actions and exposes them through `MapCanvasHandle`; it no longer draws buttons.
    const markup = draw();

    expect(markup).not.toContain('aria-label="Zoom in"');
    expect(markup).not.toContain('aria-label="Zoom to fit"');
  });
});


/**
 * The world drawn with a map shape, so the ghost copies that make the map repeat can be counted.
 *
 * They are markup - `<use>` elements referencing the one drawn world - which is exactly what a
 * `renderToStaticMarkup` test can see. The camera fold that keeps them enough is an effect, and is
 * pinned in `mapViewport.test.ts` and the smoke suite instead.
 */
function drawShaped(shape: MapShape | null): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={1}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
      shape={shape}
    />
  );
}

function ghosts(markup: string): string[] {
  return markup.match(/<use[^>]*data-testid="map-world-ghost"[^>]*>/g) ?? [];
}

describe("a map that joins back onto itself", () => {
  it("draws a ghost either side when the map wraps east-west", () => {
    const drawn = ghosts(drawShaped({ width: 72, height: 96, wrapX: true, wrapY: false }));

    // Three slots, of which the one standing where the world itself is drawn hides: `applyView`
    // moves them to the repeats either side of wherever the camera has got to.
    expect(drawn).toHaveLength(3);
    expect(drawn.filter((ghost) => ghost.includes('display="none"'))).toHaveLength(1);
    const span = 72 * COLUMN_PITCH;
    expect(drawn.some((ghost) => ghost.includes(`x="${-span}"`))).toBe(true);
    expect(drawn.some((ghost) => ghost.includes(`x="${span}"`))).toBe(true);
    // A click over a ghost has to fall through to the hit rect underneath it.
    expect(drawn.every((ghost) => ghost.includes('pointer-events="none"'))).toBe(true);
    // One world drawn, cloned - not three worlds.
    expect(drawn.every((ghost) => ghost.includes('href="#map-world-content"'))).toBe(true);
  });

  it("draws no ghosts when the map does not wrap", () => {
    expect(ghosts(drawShaped({ width: 72, height: 96, wrapX: false, wrapY: false }))).toHaveLength(0);
    expect(ghosts(drawShaped(null))).toHaveLength(0);
    expect(ghosts(draw())).toHaveLength(0);
  });

  it("draws eight ghosts when both axes wrap", () => {
    const drawn = ghosts(drawShaped({ width: 72, height: 96, wrapX: true, wrapY: true }));

    // Nine slots for the nine repeats around the camera, less the one it is standing in.
    expect(drawn).toHaveLength(9);
    expect(drawn.filter((ghost) => ghost.includes('display="none"'))).toHaveLength(1);
    expect(drawn.some((ghost) => ghost.includes(`y="${96 * ROW_PITCH}"`))).toBe(true);
  });

  it("draws no ghosts for an odd width", () => {
    // The lattice holds only positions where x + y is even, so an odd width does not join.
    expect(ghosts(drawShaped({ width: 71, height: 96, wrapX: true, wrapY: false }))).toHaveLength(0);
  });
});

describe("the battles of the turn on screen", () => {
  it("marks the hex a battle was fought in, in the tone the prop gives it", () => {
    const svg = draw(battleProbe(), [], allBadges(true), new Map([["1:7,53", "other" as const]]));

    expect(svg).toContain('data-region="1:7,53"');
    expect(svg).toContain('data-battle="other"');
  });

  it("marks nothing when no battles reached it at all", () => {
    expect(draw(battleProbe())).not.toContain("data-battle");
  });
});

/** The same map with a route that stopped at a passage, drawn at `level`. */
function drawWithPassage(level: number, passageLevel: number): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={level}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
      route={{
        origin: { x: 7, y: 53, z: 1 },
        hexes: [],
        solidSteps: 0,
        passage: {
          coordinate: { x: 7, y: 53, z: passageLevel },
          structure: "Shaft [3]",
          stepsAfter: 2,
          terrain: "mountain",
          exit: null
        },
        beyond: null,
        wall: null
      }}
    />
  );
}

describe("the mark where a route ran into an inner passage", () => {
  it("is drawn on the passage's own level, and says why the line stopped", () => {
    const svg = drawWithPassage(1, 1);

    expect(svg).toContain('data-testid="map-passage-ring"');
    expect(svg).toContain("Through the passage in Shaft [3]");
    expect(svg).toContain(
      "Where this passage comes out is not in any report yet, so the rest of the journey"
    );
    expect(svg).toContain("2 more steps");
    // The accessible name carries both sentences, not just the first: a screen reader is told why
    // the line stopped, not only that it did.
    expect(svg).toContain(
      `aria-label="${CONGESTED_CENTRE.label} Through the passage in Shaft [3] Where this passage comes out`
    );
    expect(svg).toContain(`<title>${CONGESTED_CENTRE.label}\n\nThrough the passage in Shaft [3]\n`);
  });

  it("is drawn over the hex hit layer, so the ring and not the hex takes the pointer", () => {
    const svg = drawWithPassage(1, 1);

    expect(svg.indexOf('data-testid="map-passage-ring"')).toBeGreaterThan(svg.lastIndexOf('aria-label="hex '));
  });

  it("is not drawn on another level", () => {
    expect(drawWithPassage(1, 2)).not.toContain('data-testid="map-passage-ring"');
  });
});

/** The same map with a route through a passage the faction has proved, drawn at `level`. */
function drawWithKnownPassage(level: number): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={level}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
      route={{
        origin: { x: 7, y: 53, z: 1 },
        hexes: [],
        solidSteps: 0,
        passage: {
          coordinate: { x: 7, y: 53, z: 1 },
          structure: "Shaft [3]",
          stepsAfter: 0,
          terrain: "mountain",
          exit: {
            coordinate: { x: 12, y: 34, z: 2 },
            terrain: "cavern",
            cost: 2,
            steps: []
          }
        },
        beyond: {
          origin: { x: 12, y: 34, z: 2 },
          hexes: [{ x: 13, y: 34, z: 2 }],
          solidSteps: 0,
          wall: null
        },
        wall: null
      }}
    />
  );
}

describe("the matched pair of rings on a passage the faction has proved", () => {
  it("draws each end on its own level, and never the question mark", () => {
    const surface = drawWithKnownPassage(1);

    expect(surface).toContain('data-testid="map-passage-entry-ring"');
    expect(surface).not.toContain('data-testid="map-passage-exit-ring"');
    expect(surface).not.toContain('data-testid="map-passage-ring"');
    expect(surface).toContain("Through the passage in Shaft [3]");
    expect(surface).toContain("Comes out in cavern (12,34), in the underworld.");
    expect(surface).toContain("Costs 2 movement points, the cost of entering that cavern.");

    const underworld = drawWithKnownPassage(2);

    expect(underworld).toContain('data-testid="map-passage-exit-ring"');
    expect(underworld).not.toContain('data-testid="map-passage-entry-ring"');
    expect(underworld).toContain("Out of the passage from Shaft [3]");
    expect(underworld).toContain("On the surface, in mountain (7,53).");
  });

  it("draws the far half on the level it comes out on, and not on the entry level", () => {
    expect(drawWithKnownPassage(2)).toContain('data-testid="route-line-beyond-dotted"');
    expect(drawWithKnownPassage(1)).not.toContain("route-line-beyond");
  });

  it("puts the entry hex's line above the entry ring's words", () => {
    const svg = drawWithKnownPassage(1);

    expect(svg).toContain(
      `<title>${CONGESTED_CENTRE.label}\n\nThrough the passage in Shaft [3]\nComes out in cavern (12,34), in the underworld.`
    );
    expect(svg.indexOf('data-testid="map-passage-entry-ring"')).toBeGreaterThan(
      svg.lastIndexOf('aria-label="hex ')
    );
  });

  it("says the exit ring's words alone where the map holds no hex there", () => {
    expect(drawWithKnownPassage(2)).toContain("<title>Out of the passage from Shaft [3]\n");
  });

  it("draws neither end on a level holding neither", () => {
    const elsewhere = drawWithKnownPassage(3);

    expect(elsewhere).not.toContain("map-passage-entry-ring");
    expect(elsewhere).not.toContain("map-passage-exit-ring");
  });
});

/** The same map with `route` drawn at `level`. */
function drawWithWalledRoute(level: number, route: RouteOverlay): string {
  return renderToStaticMarkup(
    <MapCanvas
      gameId={null}
      model={model}
      theme={probe()}
      level={level}
      selectedRegionId={null}
      selectionEpoch={0}
      pickEpoch={0}
      onSelectRegion={() => {}}
      showStaleness
      showTextures={false}
      badges={allBadges(true)}
      route={route}
    />
  );
}

/** The tag in `svg` holding `testId`, so assertions stay inside the one element they are about. */
function tagWith(svg: string, tag: string, testId: string): string {
  const match = svg.match(new RegExp(`<${tag}\\b[^>]*data-testid="${testId}"[^>]*>`));
  expect(match, `<${tag}> with ${testId}`).not.toBeNull();
  return match![0];
}

const BLOCKED: RouteOverlay = {
  origin: { x: 7, y: 53, z: 1 },
  hexes: [{ x: 7, y: 51, z: 1 }],
  solidSteps: 1,
  passage: null,
  beyond: null,
  wall: { coordinate: { x: 7, y: 51, z: 1 }, direction: "north" }
};

describe("a route that ran into a wall", () => {
  it("ends a route that met a wall in a red bar", () => {
    const bar = tagWith(drawWithWalledRoute(1, BLOCKED), "path", "route-wall-bar");

    expect(bar).toContain("stroke-risk-high");
    expect(bar).toContain(`d="${wallTip(BLOCKED.wall!).bar}"`);
  });

  it("runs the line to the bar's tip", () => {
    const tip = wallTip(BLOCKED.wall!).tail;
    const line = tagWith(drawWithWalledRoute(1, BLOCKED), "polyline", "route-line-solid");

    expect(line).toMatch(new RegExp(`points="[^"]* ${tip.x.toFixed(3)},${tip.y.toFixed(3)}"`));
  });

  it("draws the bar over the line it ends", () => {
    const svg = drawWithWalledRoute(1, BLOCKED);

    expect(svg.indexOf('data-testid="route-wall-bar"')).toBeGreaterThan(
      svg.indexOf('data-testid="route-line-solid"')
    );
  });

  it("draws nothing for a wall on another level", () => {
    expect(drawWithWalledRoute(2, BLOCKED)).not.toContain("route-wall");
  });

  it("draws a wall past a passage on the level it is on", () => {
    const route: RouteOverlay = {
      origin: { x: 7, y: 53, z: 1 },
      hexes: [],
      solidSteps: 0,
      passage: {
        coordinate: { x: 7, y: 53, z: 1 },
        structure: "Shaft [3]",
        stepsAfter: 0,
        terrain: "mountain",
        exit: { coordinate: { x: 12, y: 34, z: 2 }, terrain: "cavern", cost: 2, steps: [] }
      },
      beyond: {
        origin: { x: 12, y: 34, z: 2 },
        hexes: [{ x: 13, y: 35, z: 2 }],
        solidSteps: 0,
        wall: { coordinate: { x: 13, y: 35, z: 2 }, direction: "south" }
      },
      wall: null
    };

    const underworld = drawWithWalledRoute(2, route);
    expect(underworld).toContain('data-testid="route-wall-beyond-bar"');
    expect(underworld).not.toContain('data-testid="route-wall-bar"');
    expect(drawWithWalledRoute(1, route)).not.toContain("route-wall");
  });

  it("draws no bar on a route that met no wall", () => {
    expect(drawWithKnownPassage(2)).not.toContain("route-wall");
  });
});

describe("the mark layer", () => {
  const LAYER = 'data-testid="map-marks"';

  it("is drawn after the hex hit layer, even with no mark to put in it", () => {
    const svg = draw();

    expect(svg).toContain(LAYER);
    expect(svg.indexOf(LAYER)).toBeGreaterThan(svg.lastIndexOf('aria-label="hex '));
  });

  it("sets no pointer-events of its own", () => {
    const tag = /<g[^>]*data-testid="map-marks"[^>]*>/.exec(draw())?.[0];

    expect(tag).toBeDefined();
    expect(tag).not.toContain("pointer-events");
  });

  it("holds the walls, the passage rings and the note pins", () => {
    const cases: [string, string][] = [
      [drawWithWalls(), 'data-testid="map-wall"'],
      [drawWithPassage(1, 1), 'data-testid="map-passage-ring"'],
      [drawWithKnownPassage(1), 'data-testid="map-passage-entry-ring"'],
      [draw(probe(), [note()]), 'data-testid="map-note-pin"']
    ];
    for (const [svg, mark] of cases) {
      expect(svg.indexOf(LAYER), mark).toBeGreaterThan(-1);
      expect(svg.indexOf(mark), mark).toBeGreaterThan(svg.indexOf(LAYER));
    }
  });
});

describe("the biome symbols (ah-d9jb.4)", () => {
  /** The congested fixture's map, through the probe theme, with the symbols as asked. */
  function drawSymbols(biomeSymbols: boolean | undefined, step?: number): string {
    const canvas = (
      <MapCanvas
        gameId={null}
        model={model}
        theme={probe()}
        level={1}
        selectedRegionId={null}
        selectionEpoch={0}
        pickEpoch={0}
        onSelectRegion={() => {}}
        showStaleness
        showTextures={false}
        badges={allBadges(true)}
        biomeSymbols={biomeSymbols}
      />
    );
    if (step === undefined) {
      return renderToStaticMarkup(canvas);
    }
    // The map reads its zoom from the workspace store, so a far step is set there.
    return renderWithStoreState(canvas, useWorkspaceStore, {
      mapView: { ...NO_MAP_VIEW, viewport: { tx: 0, ty: 0, step } }
    });
  }

  afterEach(() => {
    restoreStoresForTest();
  });

  it("draws none while they are off, which is where every player starts", () => {
    expect(drawSymbols(false)).not.toContain('data-testid="biome-symbols"');
    expect(drawSymbols(undefined)).not.toContain('data-testid="biome-symbols"');
    expect(drawSymbols(false)).not.toContain('id="biome-symbol-');
  });

  it("draws them, with their shapes in the defs, once turned on", () => {
    const svg = drawSymbols(true);

    expect(svg).toContain('data-testid="biome-symbols"');
    expect(svg).toContain('id="biome-symbol-forest"');
    expect(svg).toContain("data-biome-symbol=");
  });

  it("draws none far out, where the unit marks and settlement squares go too, though they are on", () => {
    expect(drawSymbols(true, 0)).toContain('data-testid="biome-symbols"');
    const far = drawSymbols(true, -6);

    expect(far).toContain("map-far");
    expect(far).not.toContain('data-testid="biome-symbols"');
    expect(far).not.toContain('id="biome-symbol-');
  });

  it("puts them over the terrain and under the roads, so every road and mark lies on top", () => {
    const svg = drawSymbols(true);
    const lastTerrain = svg.lastIndexOf('data-layer="terrain"');
    const symbols = svg.indexOf('data-testid="biome-symbols"');
    const roads = svg.indexOf('data-layer="roads"');

    expect(lastTerrain).toBeGreaterThan(-1);
    expect(symbols).toBeGreaterThan(lastTerrain);
    expect(roads).toBeGreaterThan(symbols);
  });
});

describe("the hex coordinates (ah-ezyg)", () => {
  /** The congested fixture's map, through the probe theme, with the coordinates as asked. */
  function drawCoords(
    hexCoordinates: boolean | undefined,
    step?: number,
    notes: HexNoteRecord[] = [],
    theme: MapTheme = probe()
  ): string {
    const canvas = (
      <MapCanvas
        gameId={null}
        model={model}
        theme={theme}
        level={1}
        selectedRegionId={null}
        selectionEpoch={0}
        pickEpoch={0}
        onSelectRegion={() => {}}
        showStaleness
        showTextures={false}
        badges={allBadges(true)}
        hexCoordinates={hexCoordinates}
        notes={notes}
      />
    );
    if (step === undefined) {
      return renderToStaticMarkup(canvas);
    }
    return renderWithStoreState(canvas, useWorkspaceStore, {
      mapView: { ...NO_MAP_VIEW, viewport: { tx: 0, ty: 0, step } }
    });
  }

  afterEach(() => {
    restoreStoresForTest();
  });

  it("labels every known hex on the level with its x,y once switched on", () => {
    const svg = drawCoords(true);
    const onLevel = CONGESTED_HEXES.filter((hex) => hex.coordinate.z === 1);

    expect(svg.match(/data-hex-coords=/g)).toHaveLength(onLevel.length);
    expect(svg).toMatch(/data-hex-coords="1:7,53"[^>]*>7,53<\/text>/);
  });

  it("marks a hex whose settlement name the theme writes, so its name carries the coordinates up close", () => {
    const naming: MapTheme = {
      ...probe(),
      name: (view) => (view.settlement ? { y: 12, fontPx: 10, className: "probe-name" } : null)
    };
    const svg = drawCoords(true, undefined, [], naming);
    expect(svg).toMatch(/data-hex-coords="1:7,53"[^>]*data-named="true"/);
    // The map letters the name itself, once, with the coordinates after it (ah-37t4r).
    expect(svg).toMatch(/class="probe-name"[^>]*data-name="settlement">[^<]+<tspan[^>]*data-coords-tail[^>]*> 7,53</);
    // Exactly once per named hex: no second copy from the theme or anywhere else.
    const names = model.hexes.flatMap((hex) => (hex.settlementName ? [hex.settlementName] : []));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(svg.split(`data-name="settlement">${name}<`).length - 1, name).toBe(1);
    }
    expect(drawCoords(true)).not.toMatch(/data-hex-coords="1:7,53"[^>]*data-named="true"/);
  });

  it("drops a note pin beneath the coordinates printed at its hex's top edge (ah-qf24)", () => {
    const pinY = (svg: string) =>
      Number(/translate\([-\d.]+,([-\d.]+)\) scale\([^)]*\)"><g[^>]*data-testid="map-note-pin"/.exec(svg)?.[1]);
    const notes = [note({ id: "newest" }), note({ id: "older" })];
    // Close zoom, where the probe theme letters no name, so the coordinates hold the top edge.
    const on = pinY(drawCoords(true, 4, notes));
    const off = pinY(drawCoords(false, 4, notes));

    expect(Number.isFinite(on) && Number.isFinite(off)).toBe(true);
    expect(on).toBeGreaterThan(off);
    // Far out the coordinates are not printed, and the pin is not drawn either.
    expect(drawCoords(true, -6, notes)).not.toContain("map-note-pin");
  });

  it("draws none while switched off, or when nobody says", () => {
    expect(drawCoords(false)).not.toContain("data-hex-coords");
    expect(drawCoords(undefined)).not.toContain("data-hex-coords");
  });

  it("draws them at close and middle zoom, and none far out though they are on", () => {
    expect(drawCoords(true, 4)).toContain("data-hex-coords");
    expect(drawCoords(true, 0)).toContain("data-hex-coords");
    const far = drawCoords(true, -6);

    expect(far).toContain("map-far");
    expect(far).not.toContain("data-hex-coords");
  });

  it("draws them over the theme's marks, inside the world the wrap's copies repeat", () => {
    const svg = drawCoords(true);
    const world = svg.indexOf('id="map-world-content"');
    const marks = svg.indexOf('data-layer="marks"');
    const coords = svg.indexOf('data-layer="hex-coords"');

    expect(world).toBeGreaterThan(-1);
    expect(marks).toBeGreaterThan(world);
    expect(coords).toBeGreaterThan(marks);
  });
});
