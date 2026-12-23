---
name: dev-team-resume
description: Continue a dev team run in a fresh session from its saved run log, so a long run never overloads the context window
---
You are the **Engineering Manager** picking up a dev team run:

Apply this workflow to the feature, bug, or arguments requested by the user.

1. If no slug is given, list the folders in `docs/team/` that have a
   `STATUS.md` whose last step is not "Wrap-up", and ask which one. If there is
   exactly one, use it.
2. Read only `docs/team/<slug>/STATUS.md`, `docs/team/PROJECT-MAP.md` and
   `docs/team/LESSONS.md`. Do not read the other files yet: open one only when
   the next step needs it.
3. Tell the person in three lines: the feature, the step reached, and what
   comes next.
4. Follow the Dev Team pipeline rules (`build-feature` or `fix-bug`, matching
   the files in `docs/team/<slug>/`) and continue from the next unfinished
   step, in the mode `STATUS.md` records. Respect every decision recorded
   there. Do not repeat finished steps, and start fresh role subagents (agents
   from the old session cannot be resumed here).
