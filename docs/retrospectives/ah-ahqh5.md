# ah-ahqh5 — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-07
- **PR:** #2079

## Every Dependabot bump of @playwright/test arrives red

**What happened.** Dependabot's #2079 (@playwright/test 1.65.1 to 1.65.2) failed the `checks` job:
`scripts/playwrightImage.test.ts` reported `ci.yml pins v1.65.1-noble, but pnpm-lock.yaml resolves
1.65.2`. The fix was the same two-line tag bump in `.github/workflows/ci.yml` that ah-hhfsn made for
#2013 (1.62.1 to 1.65.1) on 2026-11-25.

**Why.** The ah-f9q9 guard test couples the job containers to the lockfile, which is right, but
nothing moves the `mcr.microsoft.com/playwright:v<version>-noble` tags when Dependabot moves the npm
package, so the guard fails every Playwright bump by construction.

**Cost.** Per bump: one red CI run, one bugfix bead through the sweep, a producer session with a
gate and a review, and the update waiting days for its turn. Twice so far.

**Prevent by.** Have the Playwright container tags move with `@playwright/test` in the same
Dependabot pull request, as ah-xamb4 did for the Tauri crates and their npm twins in
`.github/dependabot.yml`, or, if Dependabot cannot update a `container:` tag, a workflow on
Dependabot's Playwright branches that rewrites the two tags and pushes. Either way
`scripts/playwrightImage.test.ts` stays as the guard.

**Seen before.** ah-hhfsn (no file; same fix, PR #2013).
