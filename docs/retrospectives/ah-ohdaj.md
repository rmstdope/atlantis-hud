# ah-ohdaj — one focus helper for elements that appear after a state change

## npx prettier rewrote six files, again

**What happened.** Before the third increment's commit I ran `npx prettier --write` on six files I had edited. With no project formatter, npx applied its defaults (trailing commas, 80 columns), and a ~40-line change became +462/−160. I saw it in `git show --stat`, before any push: I undid the commit and re-applied the edits. Restoring the files from HEAD also undid an unrelated `sed` rename in MagicTreeDialog.tsx, and the gate's typecheck caught that.

**Why.** I reached for a formatter by habit. Nothing in the producer's path says this repository has none.

**Cost.** About ten minutes, plus one wasted fast-gate run that had already started on the bad commit.

**Prevent by.** The entry `ah-kv6c` already proposes: a line in `.cerebro/traps.md` ("this repository has no formatter; never run `npx prettier`"), or a PreToolUse hook that refuses `npx prettier` in Bash.

**Seen before.** `ah-mw1r.3`, `ah-kv6c`, `ah-ezyg`, and the six beads `ah-kv6c` lists.

## The tooling suite timed out on every local fast-gate run

**What happened.** Three `pnpm run check:fast` runs, and one `pnpm run test:tooling` on its own, failed `test:tooling` with `Test timed out in 5000ms`. The failures were all in tests that spawn shell scripts (`gateWorkload`, `runGate`, `cerebro.test.ts`, `gateLock`, `ensureWasmBuildLock`, `ciDocsGate`), and a different set failed each run, from 4 to 10 tests. The same three files passed 33/33 with `--testTimeout=60000`, and CI's tooling job was green on main. The diff touches nothing under `scripts/`.

**Why.** Not established. The pattern matches this machine's slow process launches (several fleet sessions were running at the same time). Each spawning test has the default 5 s timeout.

**Cost.** About ten minutes spent confirming it was not this bead. And the fast gate could not report green at any head, so the review packet's "passed" line does not match the gate's exit code.

**Prevent by.** Either give the process-spawning tests in `scripts/*.test.ts` an explicit timeout sized for a loaded machine, or have `run-gate` report the tooling leg's timeouts separately from its assertion failures.

**Seen before.** `ah-oac2` records a flaky `check:fast` that passed on re-run with no change. Not these 5 s timeouts.
