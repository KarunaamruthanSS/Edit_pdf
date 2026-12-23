---
name: dev-team-models
description: Choose which AI models the dev team tiers (deep, mid, fast) run on, or inspect the active tier mapping for your IDE
---
Configure or inspect the dev team's model tiers for this project:

Apply this workflow to the feature, bug, or arguments requested by the user.

## How the team picks models
Each role asks for a **tier**, not a hardcoded provider lock-in:

| Tier | Default Reasoning Effort | Roles |
| --- | --- | --- |
| `deep` | high | Product Manager, Software Engineer, Code Reviewer |
| `mid` | medium | Research Analyst, Fresh-Eyes Reviewer, UX Designer, QA Engineer, Product Marketing Manager |
| `fast` | low | Technical Writer, background helpers |

## IDE Configuration Targets

- **Claude Code** (`.claude/settings.local.json` under `"env"`):
  - `claude`: default Anthropic models (removes custom `ANTHROPIC_*` overrides).
  - `ollama`: sets `ANTHROPIC_BASE_URL=http://localhost:11434`, `ANTHROPIC_AUTH_TOKEN=ollama`, and maps `ANTHROPIC_DEFAULT_OPUS_MODEL` (`deep`), `ANTHROPIC_DEFAULT_SONNET_MODEL` (`mid`), `ANTHROPIC_DEFAULT_HAIKU_MODEL` (`fast`), `ANTHROPIC_MODEL`, and `CLAUDE_CODE_SUBAGENT_MODEL`.
  - `gateway` / `custom`: sets `ANTHROPIC_BASE_URL` (e.g. `http://localhost:4000` for LiteLLM; see `models/litellm-config.example.yaml`) and the three tier variables. **Never write real API keys to files** — tell the user to set `ANTHROPIC_AUTH_TOKEN` in their OS environment.
- **OpenCode** (`opencode.json` / `.opencode/agents/*.md`):
  - Set `"model": "<provider>/<model>"` globally in `opencode.json` or per-agent `model:` in `.opencode/agents/dev-team-*.md`.
- **Cursor / VS Code Copilot / Antigravity / Windsurf / Roo Code / Cline**:
  - Update the `model:` field in `.cursor/agents/*.md` or `.github/agents/*.agent.md`, assign per-mode API configuration profiles in Roo Code, or pick the active model in the IDE's model selector.

## Steps
1. For `status` (or no argument): inspect the active IDE's local config (`.claude/settings.local.json`, `opencode.json`, or agent frontmatter) and report which model each tier uses without changing anything.
2. When applying a profile: update only the model/tier settings for the current IDE, preserve all unrelated settings, never write real secrets or tokens to disk, and remind the person if a new session is required for environment changes to take effect.
