import { BOTH_SIMULATORS_TEXT, type ExportNotice } from "../armyExport";
import type { AttackExport, AttackExportSide } from "../attackExport";
import { DialogFrame } from "./DialogFrame";
import { ExportNotices } from "./ExportNotices";

/**
 * The short check before one forecast attack leaves as a battle file (ah-7iyy0), drawn over the
 * Attacks window as `docs/ui/ah-7iyy0-states.html` agreed: built like the Army export box, but with
 * the two sides written out rather than picked, since the forecast already chose them.
 *
 * Every word and every rule is `../attackExport`'s, where it is tested; this only draws. Focus on
 * the ×, the save and the focus handed back to the button are `tests/smoke/workspace.spec.ts`'s,
 * since `packages/shared` has no jsdom (ah-nass).
 */
export function AttackExportDialog({
  exp,
  readiness,
  busy,
  error,
  onExport,
  onDismiss
}: {
  exp: AttackExport;
  readiness: { countText: string; waiting: boolean; notices: readonly ExportNotice[] };
  busy: boolean;
  error: string | null;
  onExport: () => void;
  onDismiss: () => void;
}) {
  return (
    <DialogFrame
      label="Export to battle simulator"
      onDismiss={onDismiss}
      layer="z-40"
      backdropTestId="attack-export-backdrop"
      testId="attack-export-panel"
      boxClassName="flex w-[30rem] max-w-[calc(100vw-2rem)] flex-col gap-2 rounded border border-edge bg-panel-raised p-3 text-pane whitespace-normal shadow-lg"
      barClassName="items-center justify-between"
      close={{ testId: "attack-export-close", label: "close export", look: "framed", focusOnOpen: true }}
      bar={<h2 className="text-ink">Export to battle simulator</h2>}
    >
      <p className="-mt-1 text-ink-dim">{BOTH_SIMULATORS_TEXT}</p>
      <p data-testid="attack-export-attack" className="text-ink-dim">
        {exp.attackText}
      </p>
      <div className="flex flex-col gap-2 border-t border-edge pt-2">
        <Side testId="attack-export-attackers" heading="Attackers" side={exp.attackers} />
        <Side testId="attack-export-defenders" heading="Defenders" side={exp.defenders} />
      </div>

      <p data-testid="attack-export-summary" className="border-t border-edge pt-2 text-ink">
        {readiness.countText}
      </p>
      <ExportNotices notices={readiness.notices} testId="attack-export-notice" />
      {error ? (
        <p data-testid="attack-export-error" className="text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onDismiss}
          className="rounded border border-edge px-2 py-0.5 text-ink-soft hover:border-brass hover:text-brass"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="attack-export-confirm"
          disabled={busy || readiness.waiting}
          onClick={onExport}
          className="rounded border border-brass px-2 py-0.5 text-brass hover:bg-brass/10 disabled:border-edge disabled:text-ink-dim"
        >
          {busy ? "Exporting…" : "Export…"}
        </button>
      </div>
    </DialogFrame>
  );
}

/** One side: its heading in capitals, its line, and the dim lines under it. */
function Side({ testId, heading, side }: { testId: string; heading: string; side: AttackExportSide }) {
  return (
    <section data-testid={testId} className="flex flex-col gap-0.5">
      <h3 className="uppercase tracking-wide text-brass">{heading}</h3>
      <p className="text-ink">{side.line}</p>
      {side.notes.map((note) => (
        <p key={note} className="text-ink-dim">
          {note}
        </p>
      ))}
    </section>
  );
}
