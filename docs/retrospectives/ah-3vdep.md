# ah-3vdep — retrospective

- **Implementer:** Cyclops
- **Date:** 2026-12-06
- **PR:** #2065

## A bug bead's acceptance asked to remove a deliberate, navigator-requested behaviour

**What happened.** The bug was filed during verification. Its acceptance said a unit's orders box should hold "no trailing empty line unless the player typed one". That empty line is not a defect. The navigator asked for it in ah-2tj8 ("one and only one newline at the end of each order", 2026-08-21), and commit 949c6a6d adds it after a save, with a comment saying so. Building the acceptance as written would have reversed an agreed feature. The real symptom (Cmd+Down then Enter leaves a blank line) had a fix that kept both: change where go-to-end lands.

**Why.** The bug was described from what the verifier observed, and nobody checked the history of the behaviour before filing. A `bugfix` bead skips UX, so nobody reconciled the acceptance with ah-2tj8 before a producer took it.

**Cost.** One navigator question mid-bead, and a rewritten acceptance. It would have been a reversed feature if the code comments had not explained the newline.

**Prevent by.** When a bug's acceptance removes or changes a behaviour, the verifier filing it runs `git log -S '<the code that does it>'` (or reads the comment at the site) before writing the acceptance. If the behaviour was requested, the bead names the symptom to fix, not the behaviour to remove (`atlantis-verification` skill, filing a follow-up).

**Seen before.** Not that I found: the hits for "deliberate" and "contradict" in docs/retrospectives/ are about other things.
