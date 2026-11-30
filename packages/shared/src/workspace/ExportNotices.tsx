import type { ExportNotice } from "../armyExport";

/**
 * The caveats under a battle-file export's count, one marked line each (ah-1mpx.3 D1), shared by
 * the Army export box and the Attacks window's (ah-7iyy0) so the two cannot colour them apart.
 */
export function ExportNotices({ notices, testId }: { notices: readonly ExportNotice[]; testId: string }) {
  return (
    <>
      {notices.map((notice) => (
        <div key={notice.kind} className="flex gap-2" data-testid={testId}>
          {/*
            The marker carries no meaning a reader needs - the colour is the whole of what it
            says, and the text says it in words as well. Two columns so a wrapped second line
            hangs under the first rather than under the marker.
          */}
          <span
            aria-hidden="true"
            className={
              // Grey for the transient waiting line as well as the empty side (L1): neither is a
              // caveat about the file, and the waiting one is a state about to end.
              notice.kind === "empty-side" || notice.kind === "scanning"
                ? "text-ink-dim"
                : "text-warn"
            }
          >
            ●
          </span>
          <span className="text-ink-dim">{notice.text}</span>
        </div>
      ))}
    </>
  );
}
