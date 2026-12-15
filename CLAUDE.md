@AGENTS.md
@scripts/ai-workflow/project.json

## Claude Code

- Main session: Sonnet, for features, fixes, UI and review findings.
- `explorer` (Haiku): discovery and log summaries. `lightweight-developer` (Haiku): mechanical edits.
- `architect` (Opus): only for significant architecture decisions, high security risk, or after two failed focused Sonnet attempts.
- Small changes stay in the main session. State the models actually used in the final report.
- After any code change, use the `codex-qa` skill before reporting completion.
