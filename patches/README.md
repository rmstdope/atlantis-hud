# Local dependency patches

Applied by pnpm through `pnpm.patchedDependencies` in the root `package.json`. Each one is a
stop-gap for an upstream bug, and should be removed once upstream ships the fix.

- `@codemirror__view@6.44.2.patch` (ah-6q8tz): 6.44's DOM reader adds a stray trailing line when
  typing replaces a selection that spans several lines. The patch restores the guard 6.43 kept.
  Removing it is ah-zbk9z. The patch is keyed to exactly 6.44.2, so a version bump has to drop or
  rebase it.
