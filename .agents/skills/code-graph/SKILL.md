---
name: code-graph
description: Find code fast with the project's graphify knowledge graph (where a symbol is defined, its callers and callees, importers, related tests, a file's outline, what a change affects) instead of reading whole files, then confirm in the source. Use before exploring, editing, testing or reviewing code in a project that has graphify-out/graph.json.
---

# Navigate code with the graphify graph

graphify keeps a graph of the codebase in `graphify-out/graph.json`, built
from the code itself (no AI calls, no tokens). A lookup costs a few lines
instead of whole files. **The graph is a map, not proof.**

## The command
Run `graphify` in your shell/terminal tool if it is on PATH; otherwise use the
full path recorded in `docs/team/PROJECT-MAP.md`. Run every command from the
project root.

## Cheapest first
| Need | Command |
| --- | --- |
| A file's symbols with line numbers | `graphify outline app.js` |
| Where something is defined | `graphify def tick` (`File:Name` or `Class.method` to disambiguate) |
| Who calls it / what it calls | `graphify callers armEnd`, `graphify callees armEnd` |
| Who imports a file or module | `graphify importers timer.js` |
| Tests that exercise it | `graphify tests tick` |
| What a change could break | `graphify affected tick --depth 2` |
| Shortest call path | `graphify chain onStart tick` |
| The architecture's hubs | `graphify god-nodes --top 10` |
| A broader question | `graphify query "how is a session end handled" --budget 800` |
| One Markdown section | `graphify section "Acceptance criteria" --max-chars 3000` |

Prefer the terse lookups (`outline`, `def`, `callers`, `tests`, `affected`) over
`query`; always pass `--budget` to `query`.

## Quality rules (never skip)
1. **Read before you act.** The graph tells you *where* to look. Before you
   edit, test or judge code, read the actual lines it points to.
2. **"Not found" proves nothing.** The graph can miss tests and callers (it
   has been seen reporting "no tests" for a tested function, and it warns
   that callers may under-report). Before you conclude that something has no
   tests, no callers or no uses, confirm with a text search across the files.
3. **Keep it fresh.** After changing code, run `graphify update .`. If the
   graph disagrees with a file, trust the file and run the update.
4. **Code only.** Use `graphify update .` (local, free). Never run
   `graphify extract` or `/graphify` with docs or images unless the person
   asks: that path sends files to an AI model and costs tokens.

## If the graph is missing
Run `graphify update .` once (seconds for most projects). If graphify is
not installed, say so in one line and fall back to text search and file-pattern search.
