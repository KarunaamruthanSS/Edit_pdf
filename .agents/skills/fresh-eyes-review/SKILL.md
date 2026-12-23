---
name: fresh-eyes-review
description: Run cold, context-isolated ("Goldfish" / fresh-eyes) reviews on feature specs, bug diagnoses, and code changes using bundled quality standards (zoom-out, implementation-readiness, feature-spec, comprehension, and codebase-details). Use at spec review, bug diagnosis review, and post-implementation review.
---

# Fresh-Eyes ("Goldfish") Review

A fresh-eyes reviewer acts like a goldfish with no memory of prior chat: it sees **only** the target artifact, any explicitly listed context files, and the review standard for its assigned lens. This catches blind spots, sunk-cost complexity, unstated assumptions, and mismatches with the real codebase.

## Available Review Lenses

| Lens | Standard File | Primary Question | When Used |
| --- | --- | --- | --- |
| `zoom-out` | `references/zoom-out-standard.md` | Is this solving the right problem in the simplest way, without scope creep or symptom-patching? | Spec review (all modes), bug diagnosis review, post-build review (standard/full) |
| `build-readiness` | `references/implementation-readiness-standard.md` | Could an engineer implement this tomorrow against the real codebase without guessing? | Spec review (standard/full) |
| `comprehension` | *(none — cold read only)* | When read completely cold with zero context, what do the feature and implementation plan actually say? | Spec review (full) |
| `design-critic` | `references/feature-spec-standard.md` | Are user goals, non-goals, testable acceptance criteria, failure states, and trade-offs rigorous? | Spec review (full) |
| `codebase-details` | `references/implementation-readiness-standard.md` | Does every `file:line`, symbol, caller, and behaviour cited in the diagnosis or spec match the real source files? | Bug diagnosis review (full) |

## How the Engineering Manager Runs a Fresh-Eyes Review

1. **Isolate context**:
   - In IDEs with subagents, always spawn a **new** `fresh-eyes-reviewer` subagent instance per lens (never resume an older reviewer). Pass only file paths and line ranges — never paste chat history or justify decisions in the brief.
   - In single-agent IDEs without subagents, read only the named standard and target files, adopt a strict cold-reviewer stance, or ask the user to run the review in a fresh session via `resume`.
2. **Keep it concise**: Each reviewer returns at most **30 lines**, findings only, ordered from most severe (`must-fix`) to `should-fix` and `idea`, citing exact section headings or `file:line`.
3. **Read-only rule**: Reviewers never edit product code, tests, or the spec itself. The Engineering Manager merges and deduplicates their findings into `03-design-review.md` (or `03-review.md` / `07-zoom-out.md`).
