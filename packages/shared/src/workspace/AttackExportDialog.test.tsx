import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AttackExportDialog } from "./AttackExportDialog";
import type { AttackExport } from "../attackExport";
import type { ExportNotice } from "../armyExport";

const EXPORT: AttackExport = {
  attackText: "Raiders (812) attacks Bandits (1203) in Plain (12,4)",
  attackers: {
    line: "4 units · 45 men — the Frontline and Backline",
    notes: ["Will not fight stays out of the file."]
  },
  defenders: {
    line: "3 units · 30 men — Bandit Clan (77)",
    notes: ["Every unit of theirs you can see in Plain (12,4), not only the ones you attack."]
  },
  attackerMembers: [],
  defenderMembers: [],
  fileName: "raiders-812-vs-bandit-clan-77.json",
  status: "exported Raiders (812) vs Bandit Clan (77)"
};

const NOTICES: ExportNotice[] = [
  {
    kind: "foreign",
    text: "3 units belong to another faction. 2 of them go out with combat skills read from battle reports; the other goes out with none."
  },
  { kind: "left-out", text: "Units whose faction you cannot see, and the defenders' allies, are not in the file." }
];

type Props = Parameters<typeof AttackExportDialog>[0];

const markupOf = (extra: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <AttackExportDialog
      exp={EXPORT}
      readiness={{ countText: "7 units will be exported.", waiting: false, notices: NOTICES }}
      busy={false}
      error={null}
      onExport={() => {}}
      onDismiss={() => {}}
      {...extra}
    />
  )
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/** Read out of the markup: the dialog uses hooks, and `packages/shared` has no jsdom (ah-nass). */
const isDisabled = (markup: string, testId: string) => {
  const tag = new RegExp(`<[^>]*data-testid="${testId}"[^>]*>`, "u").exec(markup);
  if (tag === null) {
    throw new Error(`no element with data-testid="${testId}" in the markup`);
  }
  return tag[0].includes(' disabled=""');
};

describe("AttackExportDialog (ah-7iyy0)", () => {
  it("says what the Normal state says, in order", () => {
    const markup = markupOf();
    const order = [
      "Export to battle simulator</h2>",
      "This file opens in both atlantis.pekle.lv and the New Age simulator.",
      "Raiders (812) attacks Bandits (1203) in Plain (12,4)",
      ">Attackers<",
      "4 units · 45 men — the Frontline and Backline",
      "Will not fight stays out of the file.",
      ">Defenders<",
      "3 units · 30 men — Bandit Clan (77)",
      "Every unit of theirs you can see in Plain (12,4), not only the ones you attack.",
      "7 units will be exported.",
      "3 units belong to another faction.",
      "Units whose faction you cannot see, and the defenders' allies, are not in the file.",
      ">Cancel<",
      ">Export…<"
    ];
    const positions = order.map((text) => markup.indexOf(text));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(isDisabled(markup, "attack-export-confirm")).toBe(false);
  });

  it("draws the always-last line grey and the foreign line amber, as the Army export does", () => {
    const markup = markupOf();
    const marker = (text: string) => {
      const at = markup.indexOf(text);
      return markup.lastIndexOf('aria-hidden="true" class="', at);
    };
    expect(markup.slice(marker("3 units belong"), markup.indexOf("3 units belong"))).toContain("text-warn");
    expect(markup.slice(marker("Units whose faction"), markup.indexOf("Units whose faction"))).toContain("text-ink-dim");
  });

  it("waits while battle reports are being read, and while busy says Exporting…", () => {
    expect(
      isDisabled(markupOf({ readiness: { countText: "7 units will be exported.", waiting: true, notices: [] } }), "attack-export-confirm")
    ).toBe(true);
    const busy = markupOf({ busy: true });
    expect(isDisabled(busy, "attack-export-confirm")).toBe(true);
    expect(busy).toContain("Exporting…");
  });

  it("shows a failed save in red under the caveats, and Export… can be pressed again", () => {
    const markup = markupOf({ error: "Couldn't save the file: the disk is full." });
    expect(markup).toMatch(/data-testid="attack-export-error" class="[^"]*text-danger[^"]*">Couldn't save the file: the disk is full\./u);
    expect(markup.indexOf("attack-export-error")).toBeGreaterThan(markup.indexOf("Units whose faction"));
    expect(isDisabled(markup, "attack-export-confirm")).toBe(false);
  });
});
