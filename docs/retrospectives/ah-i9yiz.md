# ah-i9yiz — retrospective

## A sibling's change to the module being moved landed mid-bead, and only the cold review saw it

**What happened.** This bead moves every assistant tool out of `assistantTools.ts` into family modules. While it was being built, main merged c9aa77c4 (ah-az4a0), which added an optional `relayWait` field to `AssistantToolDefinition`, set it on `send_orders` and `fetch_report`, and added three tests, all in the files this bead rewrites. The fast gate was green, because it ran against the old base. The PR opened `CONFLICTING`. The natural resolution of a conflict in a rewritten file is to take the rewrite. That would have dropped the field and its tests with every check still green: TypeScript does not miss an optional field, and the tests would have gone with the file. The desktop relay would then have cut off `send_orders` and `fetch_report` at its short timeout. The cold review found it by diffing `ASSISTANT_TOOLS` against main.

**Why.** A move-everything refactor makes "take my side" the default resolution for every conflict in the moved file. An optional field added on main leaves no trace in either the typecheck or the moved tests.

**Cost.** About 15 minutes: the rebase, a hand port into `toolKit.ts`, `serverTools.ts` and `serverTools.test.ts`, a second gate, and a follow-up review. It would have been a desktop regression had the review not compared the tool list with main.

**Prevent by.** In `produce-bead`'s *Building* step, before the PR is opened for a bead whose plan says it moves code: run `git fetch` and `git log HEAD..origin/<default> -- <moved paths>`. Port each commit that list names before gating. And in this repository's assistant tests, a snapshot test of `ASSISTANT_TOOLS` (name, description, schema, relayWait) would make a dropped field fail loudly instead of silently.

**Seen before.** docs/retrospectives/ah-a97xg.11.md: three rebases in one bead from siblings appending to the same tool module, where keep-both conflicts dropped braces that only tsc caught. This bead removes the shared-module cause for future tool families; this entry is the last instance of it, met while removing it.
