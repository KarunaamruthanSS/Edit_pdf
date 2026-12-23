# Feature Spec & Design Critique Standard

Critique the product and technical design in `02-spec.md` for clarity, user value, completeness of acceptance criteria, and honest trade-offs.

## Checklist

1. **Sharp Boundaries (`Problem`, `Users and goals`, `Non-goals`)**
   - Is the target user and their concrete job-to-be-done unmistakable?
   - Do `Non-goals` actively rule out tempting scope creep, rather than listing trivial truisms?
2. **Pass/Fail Acceptance Criteria**
   - Every `AC-N` must be observable, deterministic, and falsifiable by QA without reading the engineer's mind.
   - Flag vague verbs ("fast", "clean", "intuitive", "handles errors gracefully") and demand measurable thresholds or exact expected behaviours.
3. **Unhappy Paths & Edge Cases**
   - What happens on invalid input, empty state, rapid repeated actions, network/tool failure, narrow viewports, keyboard-only navigation, or reload?
4. **Trade-offs & Alternatives**
   - Does `## Design and architecture` justify why this approach beat the alternatives in `01-research.md`? Are known limitations and risks stated plainly under `## Risks and open questions`?

## Output Format (Max 30 Lines)

- List findings most severe first: `[must-fix]`, `[should-fix]`, or `[idea]`.
- Cite the exact heading or `AC-N` identifier for every finding and propose a concrete rewrite or criterion.
