# Zoom-Out Review Standard

Evaluate the target document or code change from 30,000 feet. Ignore minor wording or style nits; challenge whether the team is building the right thing in the simplest possible way.

## Checklist

1. **Problem vs. Symptom**
   - For a feature spec: Does the proposed design directly solve the user's core problem stated in `## Problem`, or does it build machinery around it?
   - For a bug diagnosis or fix: Does it address the root cause proven by evidence, or does it paper over a downstream symptom?
2. **Radical Simplicity (YAGNI)**
   - What happens if we cut 50% of this plan? Could a smaller change, existing module, or standard library feature achieve the same outcome?
   - Flag speculative abstractions, premature configuration flags, unrequested extensibility hooks, or extra UI states not required by the brief.
3. **Scope Discipline**
   - For a post-build code review: Compare the actual files changed against `02-spec.md` (or `02-diagnosis.md`). Flag anything built, refactored, or dependencies added that the approved plan did not ask for.
4. **System & Blast-Radius Risk**
   - Does this change break existing invariants, create hidden coupling, introduce irreversible state/data migrations, or miss adjacent callers sharing the same risk?

## Output Format (Max 30 Lines)

- List findings most severe first: `[must-fix]`, `[should-fix]`, or `[idea]`.
- Every finding must cite a specific section/line of the document or `file:line` in code and state the simpler alternative in one or two sentences.
- If nothing is wrong, state `NO MUST-FIX FINDINGS` and name the single biggest remaining risk in 2 lines.
