---
trigger: model_decision
description: Activate when running Dev Team multi-agent feature, bug-fix, or resume pipelines.
---

# Dev Team Pipeline Conventions

When the user asks to build a feature, fix a bug with the dev team, or resume a `docs/team/<slug>/` run:
- Activate `dev-team-build-feature`, `dev-team-fix-bug`, or `dev-team-resume`.
- Store all inter-agent handoffs in `docs/team/<slug>/` (`STATUS.md`, `01-research.md` … `09-marketing-brief.md`) plus shared `docs/team/PROJECT-MAP.md` and `docs/team/LESSONS.md`.
- Use the `code-graph` skill (`graphify`) before reading whole source files whenever `graphify-out/graph.json` is present.
