/**
 * Settlement names, drawn once for every theme (ah-37t4r).
 *
 * A theme declares how it letters a name - `MapTheme.name`, a baseline, a size, its own classes -
 * and this layer writes it, followed by the hex's coordinates (`CoordsTail`, ah-ezyg) when they are
 * on. Drawn by MapCanvas directly above the theme's marks, so no mark covers a name. Whatever joins
 * a name later is added here, once, rather than in every theme's index.tsx.
 */

import { CoordsTail, themeName } from "./hexCoords";
import type { HexView } from "./hexView";
import type { MapTheme, NameLine, SettlementName } from "./mapTheme";

/** Every named hex's settlement name, in its theme's lettering. Null when no view is named. */
export function SettlementNameLayer({
  views,
  name
}: {
  views: HexView[];
  name: (view: HexView) => SettlementName | null;
}) {
  const nameOf = themeName({ name });
  const named = views.flatMap((view) => {
    const spec = nameOf(view);
    return spec && view.settlement ? [{ view, spec, text: view.settlement.name }] : [];
  });
  if (named.length === 0) return null;
  return (
    <g pointerEvents="none" data-layer="settlement-names">
      {named.map(({ view, spec, text }) => (
        <g key={view.key} transform={`translate(${view.at.x},${view.at.y})`}>
          <text
            className={spec.className}
            x={spec.x ?? 0}
            y={spec.y}
            textAnchor="middle"
            data-name="settlement"
          >
            {spec.upper ? text.toUpperCase() : text}
            <CoordsTail coords={view.coords} />
          </text>
        </g>
      ))}
    </g>
  );
}

/**
 * Where a theme letters the hex's settlement name, for the note pin to clear (ah-qf24): read off the
 * same declaration the name is drawn from, so the two cannot drift. Null exactly where none is written.
 */
export function themeNameLine(theme: Pick<MapTheme, "name">): (view: HexView) => NameLine | null {
  const nameOf = themeName(theme);
  return (view) => {
    const spec = nameOf(view);
    return spec === null ? null : { y: spec.y, fontPx: spec.fontPx };
  };
}
