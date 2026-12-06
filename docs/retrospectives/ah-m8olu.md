# ah-m8olu retrospective

- **PR:** #2069

## Process-spawning tooling specs time out at their default limit on a loaded machine, on a prose-only diff

**What happened.** `pnpm run check:fast` reported `tooling FAIL` twice on a diff that changed one paragraph of `.github/copilot-instructions.md`. The first run had 7 `TestTimeoutError`s across `scripts/cerebro.test.ts`, `scripts/gateLock.test.ts`, `scripts/gateWorkload.test.ts` and `scripts/runGate.test.ts`, with single specs taking 10-40 s against a 5000 ms limit. The second had 1. The third passed every leg. The four files run alone still failed 10 specs; with `--maxWorkers=1 --no-file-parallelism` 1 failed. Load average was 80-88 from other sessions, and vitest reported ~5 s worker startup per file.

**Why.** The same as in ah-qled.10.1: specs that spawn `tsx`/`git` subprocesses are timed like unit tests, and on a machine shared by many fleet sessions (plus this tree's cold cargo build on the first run) a spawn alone can take longer than the limit.

**Cost.** Two extra full fast-gate runs and three targeted re-runs, about 25 minutes, plus the reasoning that a prose diff could not cause it.

**Prevent by.** As ah-qled.10.1 proposed: an explicit, generous `testTimeout` for the subprocess specs in `scripts/*.test.ts` (or a separate tooling-subprocess vitest project with one), so the gate's verdict does not depend on how many other sessions are running.

**Seen before.** docs/retrospectives/ah-qled.10.1.md, "Two tooling specs time out at 5000ms inside `check:fast`" — different specs, same shape.
