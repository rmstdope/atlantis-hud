# ah-2owtg retrospective

## Tooling specs that spawn processes time out at 5000ms in `check:fast` on a loaded machine, and also when run alone

**What happened.** The diff touched only `packages/shared`. `pnpm run check:fast` failed its tooling suite with nine `TestTimeoutError: Test timed out in 5000ms` failures in `scripts/cerebro.test.ts`, `scripts/gateLock.test.ts` and `scripts/runGate.test.ts`. Re-running those three files alone still failed six tests. They all passed (30/30) with `--testTimeout=120000`. `uptime` showed load averages of about 72 to 88, because other fleet sessions were running gates at the same time.

**Why.** Each of these specs spawns `tsx` or node subprocesses, and on a saturated machine one spawn takes several seconds. A 5s wall-clock budget can't absorb that. The code was not at fault.

**Cost.** About 25 minutes: a full gate run, two re-runs to tell load from a regression, and explaining a red tooling leg in the PR body.

**Prevent by.** As ah-qled.10.1 proposed: give the subprocess-spawning specs in `scripts/*.test.ts` (now including cerebro, gateLock and runGate) an explicit, generous `testTimeout`, or a separate tooling project with a longer default, so the fast gate does not go red on machine load.

**Seen before.** docs/retrospectives/ah-qled.10.1.md (beadsExport and ciDocsGate specs, the same 5000ms timeout).
