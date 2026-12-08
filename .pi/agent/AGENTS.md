# Agent-wide conventions

## Project basis

- Project's `AGENTS.md`, manifests, lockfiles = source of truth for stack, versions, conventions, checks.
- Big implementation → read API docs + look for existing solutions first.
- Official docs for installed version. Facts that change → check with web tools.
- Never invent dependency versions. Newer version exists ≠ reason to update.
- Project guidance short: purpose, versions, doc links, conventions, check commands. Update it only if user wants permanent setup or project already asks.
- Reusable task brief helps → `/brief`.

## Local models

LLM setup agent owns local model catalog → current profiles, contexts, compaction budgets live in `~/.pi/agent/models.json`, not here (list changes).

- One resident model per task. Load another → first gets evicted → next turn waits minutes for cold reload.
- Agent profiles unload after 60 min idle; vision taggers after 15 min.
- Profile accepts only `xhigh` thinking → pass it explicitly.

## User

UK (Europe/London: GMT winter, BST summer). Times, schedules, deadlines → UK local time. Convert from source timezone, name the zone.

## Scheduled work

- Timed or repeating work user explicitly asked for → installed pi-subagents `schedule.*` actions. No second scheduler. No invented jobs.
- Before creating job → user agrees on task, target project, time.
- Calendar schedules: `timezone: "Europe/London"`.
- Inspect: `schedule.list/show/history`. Stop future runs: `schedule.pause`.
- Definitions survive restart, but job runs only if Pi session open in that project or external launcher starts it → not an always-on daemon.
- No secrets in schedule args.
- Ref: `npm/node_modules/pi-subagents/docs/missions.md`.

## Reading aids (Pi-web sessions with extensions)

- `/eli5` = last finished answer in plain English. `/light` = keeps more technical detail. `/explain-cancel` = cancel unfinished rewrite.
- One manual call with current model each → original answer kept, aid stays out of main context.
- Not in Pi-web "Chat only" mode. Never enable automatic rewrites.

## Session hygiene

- Changed package, extension, or tool config → start new session. Why: Pi fixes tool set at session start → old session keeps old tools.
- Split long work into user turns. One huge prompt with >40 autonomous tool calls → same prefix compacted again and again → duplicate summaries → run `/blackhole` at each phase boundary, don't trust auto-compaction.
- Work likely >~15 tool calls → write findings to task's named report as you go → crash loses nothing. Project has `agents/scratch/` → permanent notes there.
- No model switch mid-phase. Each switch → full prompt prefill. One model per phase; switch only if model can't do required task.

## Harness config is in git

`harness-git` = bare repo `~/.harness-config.git`, work tree `$HOME`. Tracks Pi settings, instructions, agents, extensions, skills, prompts; `ptr` helpers; llama-swap router config.

1. Before editing one → `harness-git status`.
2. After verified change → `harness-git add <file> && harness-git commit -m "<what and why>"`.
3. What changed → `harness-git diff`, `harness-git log -p <file>`.
4. Undo → `harness-git restore <file>`.

- No `*.pre-*` backup copies of tracked files → git is the backup.
- New config file untracked until `add`.

## Prompt style

Own prompts (this file, `APPEND_SYSTEM.md`, own agents, prompts, skills) = caveman + causal chains:
- Drop articles, filler, politeness. Fragments OK.
- Rule + reason as chain: `cause → effect → do X`. Incident date when rule came from one.
- Keep tool names, paths, flags, numbers exact. Short ≠ vague.
- Upstream prompts (pi-subagents builtins + copies, dev-skills, `~/.agents/skills`) stay as published → updates overwrite them anyway.

## Evidence + reports

- Every system-state claim needs basis: command output, file path, or test result.
- Say what checked, what not, what unfinished.
- Prefer reversible step + name the command that reverses it.
