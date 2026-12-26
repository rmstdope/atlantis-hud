# ah-3d7d8 — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-26
- **PR:** #2130

## A red smoke test on a dependency bump was a real bug in the map

**What happened.** `smoke (web, 2, 4)` failed twice on the `rmcp` bump, on "the map really answers the gestures the overlay describes". Locally the same test failed 4 runs of 30, with the same value CI reported. Forcing a redraw while the drag was held failed 5 of 5.
**Why.** `MapCanvas` copied the store's view into `viewRef` on every render, and a comment there said that never happened mid-gesture. It did whenever a render landed between the last pointer move and the release, and the pan was lost.
**Cost.** One red Dependabot pull request, and this bead.
**Prevent by.** When a Dependabot pull request goes red on a test unrelated to the package, repeat that one test locally (`--repeat-each=30 --retries=0`) before calling it flaky, and look for what the application does between the test's steps. `fix-bug`, *A bead that names a Dependabot pull request*, could name that command.
**Seen before.** none found.

## Every local smoke walk failed because the browser was not installed

**What happened.** The first local repeat run failed 20 of 20, which I first took for the bug reproducing every time. Every failure was `browserType.launch: Executable doesn't exist at ~/Library/Caches/ms-playwright/chromium_headless_shell-1260/...`. `pnpm exec playwright install chromium` fixed it.
**Why.** This tree's Playwright wanted a browser build the shared cache did not hold.
**Cost.** One wasted run and a wrong first reading of it.
**Prevent by.** What ah-m5ee3 asks for still stands: `prewarm` in `.cerebro/project.conf` also runs `pnpm exec playwright install chromium`, with a timeout.
**Seen before.** ah-07tn, ah-9qdz.2, ah-9bli1, ah-hwkak.1, ah-m5ee3.
