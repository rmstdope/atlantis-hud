# ah-37t4r

## `npx prettier --write` over the map themes reformatted 35 files, again

**What happened.** A scripted edit across the ten `mapThemes/*/index.tsx` files left one long line.
To tidy it I ran `npx prettier --write` over `mapThemes/*/index.tsx` and `mapThemes/*.ts*` from
`packages/shared`. The repository has no prettier config, so npx fetched prettier, which applied its
defaults (80 columns, trailing commas) and rewrote 35 files: 1727 insertions against a real change of
about 80 lines. I restored the tree with `git checkout -- packages/shared/src/workspace/mapThemes`
and replayed my edits from a script.

**Why.** The habit "format after a scripted edit" assumes the project has a formatter. This one has
eslint and no prettier, and nothing at the point of use says so.

**Cost.** About ten minutes: noticing the diff size, restoring, rewriting two new files by hand and
replaying the scripted edits. Nothing was pushed.

**Prevent by.** A trap entry in `.cerebro/traps.md`: "This repository has no formatter. Never run
`npx prettier`; it fetches prettier and rewrites whole files with defaults the project does not use.
Wrap long lines by hand and let `pnpm run lint` judge." With at least seven repeats, this is past the
point where retrospectives alone work.

**Seen before.** ah-mw1r.3, ah-kv6c, ah-ezyg, ah-lbd9.4, ah-t8c4, ah-49is, ah-dbw4, ah-g9sf.7.1 and
ah-gnmx all record `npx prettier --write` reformatting files here.
