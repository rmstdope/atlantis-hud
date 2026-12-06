import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aHexView } from "./hexViewFixture";
import type { SettlementName } from "./mapTheme";
import { themeWritesName } from "./hexCoords";
import { SettlementNameLayer, themeNameLine } from "./settlementNames";
import type { HexView } from "./hexView";

const NAMED = aHexView({
  key: "1:31,23",
  at: { x: 837, y: 358.5 },
  coords: "31,23",
  settlement: { name: "Kerrin", tier: "city" }
});
const PLAIN = aHexView({ key: "1:33,25", coords: "33,25" });

const SPEC: SettlementName = { y: 14, fontPx: 10, className: "xx-label xx-name" };
const bySettlement =
  (spec: SettlementName) =>
  (view: HexView): SettlementName | null =>
    view.settlement ? spec : null;

const draw = (views: HexView[], name: (view: HexView) => SettlementName | null) =>
  renderToStaticMarkup(
    <svg>
      <SettlementNameLayer views={views} name={name} />
    </svg>
  );

describe("the shared settlement name layer (ah-37t4r)", () => {
  it("letters the name where the theme says, in the theme's own classes, about the hex's centre", () => {
    const markup = draw([NAMED], bySettlement(SPEC));
    expect(markup).toContain(`transform="translate(${NAMED.at.x},${NAMED.at.y})"`);
    expect(markup).toMatch(/<text class="xx-label xx-name" x="0" y="14" text-anchor="middle"/);
    expect(markup).toContain('data-name="settlement"');
    expect(markup).toMatch(/>Kerrin<tspan/);
  });

  it("follows the name with the hex's coordinates on its line", () => {
    expect(draw([NAMED], bySettlement(SPEC))).toMatch(
      /Kerrin<tspan[^>]*data-coords-tail[^>]*> 31,23<\/tspan>/
    );
  });

  it("adds nothing to the name while the coordinates are off", () => {
    const markup = draw([{ ...NAMED, coords: null }], bySettlement(SPEC));
    expect(markup).toContain("Kerrin");
    expect(markup).not.toContain("data-coords-tail");
  });

  it("writes capitals and an offset where the theme asks for them", () => {
    const markup = draw([NAMED], bySettlement({ ...SPEC, x: 6, upper: true }));
    expect(markup).toContain('x="6"');
    expect(markup).toContain(">KERRIN<tspan");
  });

  it("writes nothing for a hex the theme names nothing in, and no layer when none is named", () => {
    expect(draw([NAMED, PLAIN], bySettlement(SPEC)).match(/<text/g)).toHaveLength(1);
    expect(draw([PLAIN], bySettlement(SPEC))).toBe("<svg></svg>");
    expect(draw([NAMED], () => null)).toBe("<svg></svg>");
  });
});

describe("the name line a theme's declaration gives the note pin", () => {
  it("is the declared baseline and lettering size, and null exactly where no name is written", () => {
    const theme = { name: bySettlement({ ...SPEC, x: 3, upper: true }) };
    expect(themeNameLine(theme)(NAMED)).toEqual({ y: 14, fontPx: 10 });
    expect(themeNameLine(theme)(PLAIN)).toBeNull();
  });

  it("is null on a hex without a settlement even where the theme would name every hex", () => {
    const greedy = { name: () => SPEC };
    expect(themeNameLine(greedy)(PLAIN)).toBeNull();
    expect(themeWritesName(greedy)(PLAIN)).toBe(false);
    expect(draw([PLAIN], greedy.name)).toBe("<svg></svg>");
  });
});
