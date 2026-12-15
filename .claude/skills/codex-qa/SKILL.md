---
name: codex-qa
description: Run the Codex quality gate (independent review, tests, project checks) after any code change, before reporting completion. Also use when the Stop hook asks for the gate.
---

1. Write a short English brief outside tracked files (scratchpad or `.ai-workflow/brief.md`): requirement, acceptance criteria, files that were already modified before this task (out of scope), and on repair rounds the previous findings with what you changed. No secrets, no conversation history.
2. Run it in the background and wait for the notification:
   `node scripts/ai-workflow/gate.mjs run --brief <file>`
   In a worktree where that path does not exist, use the script path the Stop hook printed, from inside the worktree.
   Add `--new-task` for a new task after an unfinished one, `--mode review` for read-only review, `--tier` to override routing, `--all` to run every check.
3. Exit code:
   - 0: passed. Report verdicts, tests added, checks and the model the CLI reported.
   - 1: verify each finding against the code, fix confirmed ones (rebut wrong ones in the next brief), rerun.
   - 2: Codex edited non-test files. Inspect, restore only Codex's edits, keep the user's changes, report it.
   - 3: NOT VERIFIED. Retry once if transient; otherwise give the printed handoff file to the user.
   - 4: another run is active or bad arguments. 5: stop and report CHANGES REQUIRED.
