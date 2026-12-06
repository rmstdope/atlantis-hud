/**
 * What a map theme is.
 *
 * A theme decides *how* a hex is drawn; `hexView.ts` decides *what* there is to draw. The split is
 * the whole point: the map's interaction, viewport, route overlay, selection and accessibility
 * layers are written once and shared, and a theme is only the paint.
 *
 * A theme is one directory and one registry entry. It may not import another theme, and adding or
 * removing one may not touch `MapCanvas.tsx` - see `docs/ui/map-themes.md`.
 *
 * A theme must also not import the settings store. Everything a theme is allowed to know arrives in
 * its `HexView`s, and the store imports the registry to validate the persisted theme id - so a
 * theme reaching back for a setting would close that loop into an import cycle.
 */

import type { ComponentType } from "react";
import type { MarkSpot } from "./biomeSymbols";
import type { HexView } from "./hexView";

/**
 * A settlement name's line: its baseline in world units from the hex's centre, and the screen size
 * of its lettering in px (every name is screen-constant, through `--map-scale`).
 */
export type NameLine = { y: number; fontPx: number };

/**
 * How a theme letters a settlement's name (ah-37t4r). The map draws every theme's name in one shared
 * layer from this, followed by the hex's coordinates where they are on, so anything that joins the
 * name is one change rather than one per theme. `y` and `fontPx` are the `NameLine`; the rest is
 * the look.
 */
export type SettlementName = NameLine & {
  /** The theme's own classes for the name's `<text>`, e.g. "ct-label ct-name". */
  className: string;
  /** Horizontal offset in world units from the hex's centre; 0 when absent. */
  x?: number;
  /** Whether the name is written in capitals. */
  upper?: boolean;
};

/** What every theme layer receives: the prepared hexes of one knowledge bucket, and nothing else. */
export type LayerProps = { views: HexView[] };

export type MapTheme = {
  /** Stable, and persisted in the settings store: renaming one resets everybody's choice. */
  id: string;
  /** What the settings picker shows. */
  label: string;
  /**
   * How much of the shared fade this theme lets through, 0 < n <= 1. `buildHexViews` scales
   * `fogOpacity` by it for every faded state alike - a hex known only by name and a stale sighting
   * both - so a theme paints `view.fogOpacity` as it arrives and never damps it itself. Declared
   * here, applied there: the theme owns the number, the shared code owns the rule that both states
   * get the same one (ah-rgp's review found every theme damping one and not the other).
   */
  fogDamping: number;
  /**
   * Gradients, hatches and filters this theme needs, rendered inside the map's own `<defs>`. The
   * twelve biome patterns are shared and always present, so a theme never declares those.
   */
  Defs?: ComponentType;
  /** Terrain fill, the theme's texture treatment, and the knowledge and staleness overlays. */
  TerrainLayer: ComponentType<LayerProps>;
  /** Road spokes. Drawn in a layer of its own, beneath the route overlay. */
  RoadLayer: ComponentType<LayerProps>;
  /** Settlements, units, structures and labels. */
  MarkLayer: ComponentType<LayerProps>;
  /**
   * Where this theme draws its marks in a hex - every mark and label its layers put inside the
   * hex for this view - as circles in fractions of `HEX_RADIUS`, so the biome symbols can keep
   * clear of them (ah-d9jb.4). Worked out from the same anchors the layers draw with, so the two
   * cannot drift. Roads are not declared here: they are the same geometry under every theme, and
   * `roadSpots` covers them. A ring round the rim claims nothing; no symbol reaches it.
   */
  markFootprint: (view: HexView) => MarkSpot[];
  /**
   * How this theme letters the hex's settlement name, or null exactly where it writes none. The map
   * draws the name from this (`SettlementNameLayer`), with the hex's coordinates after it (ah-ezyg),
   * and the note pin drops beneath its line up close (ah-qf24). A theme never draws the name itself.
   * Whether a hex is named is read through `themeWritesName`, its line through `themeNameLine`.
   */
  name: (view: HexView) => SettlementName | null;
  /**
   * What marks the selected hex, drawn about the hex's centre in world units, in place of the map's
   * own selection ring. Optional: without one the map draws its white ring. A theme that supplies
   * one owns making the selection unmistakable on every terrain it paints, at every zoom. `view` is
   * the selected hex's, null for a hex the map holds no view of; a part drawn in the coordinates'
   * way steps down beneath them through `StepsDown` (ah-qf24).
   */
  SelectionMark?: ComponentType<{ view: HexView | null }>;
  /**
   * One effect over the whole visible map - a scan line, a glint - drawn in screen space above the
   * world and never taking a pointer. Optional, and only drawn while the map may animate.
   */
  Overlay?: ComponentType;
};
