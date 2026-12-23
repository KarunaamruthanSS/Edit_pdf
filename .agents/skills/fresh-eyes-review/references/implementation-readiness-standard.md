# Implementation Readiness & Codebase Accuracy Standard

Verify whether a Software Engineer can execute the `## Detailed Implementation Plan` (or trust a bug `02-diagnosis.md`) directly against the real repository without guessing or discovering false assumptions mid-build.

## Checklist

1. **Codebase Ground-Truth Check**
   - Check every file path, function/class name, signature, module boundary, and test command named in the document against the actual workspace files.
   - Flag non-existent paths, wrong function signatures, misunderstood data shapes, or conventions that contradict existing code.
2. **Zero-Guesswork Specification**
   - Are data structures, state transitions, error/empty inputs, boundary values, and module interfaces explicit?
   - Could two engineers read the same step and implement incompatible behaviours? If yes, flag the ambiguity as `[must-fix]`.
3. **Step Ordering & Testability**
   - Are steps ordered so tests can be written first and verified incrementally?
   - Does every acceptance criterion (`AC-1`, `AC-2`, ...) map to a concrete automated or reproducible check in the plan?
4. **Hidden Dependencies & Side Effects**
   - Flag missing environment prerequisites, OS-specific assumptions, unhandled async/timing races, or callers of modified functions that the plan forgot to account for.

## Output Format (Max 30 Lines)

- List findings most severe first: `[must-fix]`, `[should-fix]`, or `[idea]`.
- Cite both the document line/heading and the real codebase `file:line` where a mismatch or gap exists.
- State the exact correction or decision required before coding begins.
