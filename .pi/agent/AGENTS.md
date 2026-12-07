# Agent-wide conventions

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). -->

## Project basis

- Use the `AGENTS.md`, manifests and lockfiles of each project as the source for its stack, versions, conventions and checks.
- Before a large implementation, read the applicable API documentation and examine solutions that exist.
- Use the official documentation for the installed version. Examine facts that can change with the web tools.
- Do not invent a dependency version. Do not update a dependency only because a newer version exists.
- Keep project guidance short: purpose, versions, links to documentation, conventions, and commands for checks.
- Update project guidance only if the user asks for a permanent setup, or if the project already asks for it.
- If a brief for a task that you will use again can help, use `/brief`.

## Local models

The separate LLM setup agent controls the catalog of local models.
Read `~/.pi/agent/models.json` for the current profiles, contexts and compaction budgets. Do not use this file for that data, because the list changes.

- Use one resident model for each task. If you load a different model, the first model goes out of memory.
- Agent profiles go out of memory after 60 minutes with no use. The vision taggers go out after 15 minutes.
- If a profile accepts only `xhigh` thinking, give that level explicitly.

## User

The user is in UK (Europe/London: GMT in winter, BST in summer).
Give times, schedules and deadlines in UK local time. Change times from the timezone of the source, and name the timezone.

## Scheduled work

- For timed work, or work that repeats, that the user asks for explicitly, use the `schedule.*` actions of the installed pi-subagents.
- Do not install a second scheduler. Do not invent jobs.
- Before you create a job, make sure that the user agrees with the task, the target project and the time.
- Calendar schedules use `timezone: "Europe/London"`.
- To examine jobs, use `schedule.list/show/history`. To stop future runs, use `schedule.pause`.
- Definitions stay after a restart. But a job starts only if a Pi session is open in that project, or if an external launcher starts it. This is not a system daemon that runs all the time.
- Do not keep secrets in the arguments of a schedule.
- Reference: `npm/node_modules/pi-subagents/docs/missions.md`.

## Manual aids to read answers

In usual Pi-web sessions with extensions, these commands are available:
- `/eli5` explains the last finished answer in plain English.
- `/light` keeps more technical detail.
- `/explain-cancel` cancels a rewrite that has not finished.

Each command makes one manual call with the current model. It keeps the original answer, and it keeps the aid out of the context of the main model.
The commands are not available in the "Chat only" mode of Pi-web.
Do not enable automatic rewrites.

## Session hygiene

- **After a change to a package, an extension or a tool config, start a new session.**
  Pi records the set of tools when the session starts. A session that continues keeps its old tools, also when new configs are active.
- **Divide long work into user turns.**
  One very large prompt with more than 40 autonomous tool calls can compact the same prefix again and again. This can make duplicate summaries.
  For such a session, run `/blackhole` at the boundary of each phase. Do not rely on automatic compaction.
- **Write checkpoints to a file.**
  If the work will probably need more than about 15 tool calls, write your findings to the named report of the task while you work.
  Then a crash does not lose the result.
  If a project already has `agents/scratch/`, keep permanent notes there.
- **Do not change the model in the middle of a phase.**
  Each change can cost a full prompt prefill. Select one model for each phase. Change only if the model cannot do a necessary task.

## Harness config is in git

`harness-git` is a bare repo at `~/.harness-config.git`, with `$HOME` as the work tree.
It tracks these items: the settings, instructions, agents, extensions, skills and prompts of Pi; the `ptr` helpers; and the config of the llama-swap router.

1. Before you edit one of those files, run `harness-git status`.
2. After a change that you examined, commit it: `harness-git add <file> && harness-git commit -m "<what and why>"`.
3. To see what changed, use `harness-git diff` and `harness-git log -p <file>`.
4. To reverse a change, use `harness-git restore <file>`.

- Do not make `*.pre-*` backup copies of tracked files.
- A new config file is not tracked until you `add` it.
- Write new prompts in ASD-STE100. Follow `~/.pi/agent/STE_STYLE.md` and check with `~/.pi/agent/bin/ste-check.py <file>`. Add `--changed` to report only your lines, so an old file does not block an edit.

## Evidence and reports

- Each claim about the state of the system needs a basis: a command output, a file path, or a test result.
- State what you examined, what you did not examine, and what is not finished.
- Use a step that you can reverse, and name the command that reverses it.
