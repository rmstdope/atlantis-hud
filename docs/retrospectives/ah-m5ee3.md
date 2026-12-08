# ah-m5ee3 — retrospective

## A Playwright patch bump left every local smoke run without a browser for 45 minutes

**What happened.** The first local run of the reproduction test failed every walk with `browserType.launch: Executable doesn't exist at ~/Library/Caches/ms-playwright/chromium_headless_shell-1255/...`. `pnpm exec playwright install chromium` then took about 45 minutes, downloading Chromium 1255 first and its headless shell after, before the run could build and show RED.

**Why.** Established this time: main had just taken the Dependabot bump of `@playwright/test` from 1.65.1 to 1.65.2 (3d86ef53, ah-ahqh5). That moves the browser build from 1254 to 1255, and nothing on this Mac had installed 1255. Every session's first smoke run after that merge pays the download. Why it was this slow: not established.

**Cost.** About 45 minutes of wall-clock time before the reproduction test could run. The bead could not move on during it, since the RED had to be built from the unfixed code.

**Prevent by.** The prevention ah-07tn, ah-9qdz.2 and ah-9bli1 name: `prewarm` in `.cerebro/project.conf` also runs `pnpm exec playwright install chromium`, with a timeout. A no-op when the browser is present, so it only costs anything on the first tree after a bump. Or have the Dependabot merge of a `@playwright/test` bump run that install once on the shared machine.

**Seen before.** ah-07tn, ah-9qdz.2, ah-hwkak.1, ah-9bli1 (missing headless shell); ah-9bli1, ah-mjy (stalled install).
