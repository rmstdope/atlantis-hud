# ah-rvcqt retrospective

## A failed-only re-run of a two-day-old run cannot pass: `wasm-core` has expired

**What happened.** Dependabot #2100's `native` job failed in its apt step on 2026-12-10. On
2026-12-12 I re-ran it with `gh run rerun 48669097428 --failed`. The re-run failed after 2m16s,
this time in "Download the WebAssembly core": `Unable to download artifact(s): Artifact not found
for name: wasm-core`. A full `gh run rerun` (every job) was needed and went green.

**Why.** `ci.yml` uploads `wasm-core` with `retention-days: 1` from the `wasm` job, and `native`
downloads it. A failed-only re-run reuses the original run's artifacts, so once a day has passed
the downstream jobs have nothing to download. The red looks like a new failure, not a stale
artifact.

**Cost.** One wasted re-run of about three minutes, plus reading a second, unrelated-looking log.
The Dependabot sweep files red PRs without re-running them, so a bugfixer often meets a run that
is more than a day old.

**Prevent by.** `fix-bug`'s *A bead that names a Dependabot pull request* (or `produce-bead`'s
*Red CI*) could say that a run older than a day is re-run whole (`gh run rerun <id>`), never with
`--failed`, because `wasm-core` keeps for one day. The alternative is a longer `retention-days`
on `wasm-core`, which costs artifact storage.

**Seen before.** Nothing in `docs/retrospectives/` mentions `wasm-core` retention or
`Artifact not found`.
