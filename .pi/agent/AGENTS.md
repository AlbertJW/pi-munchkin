# Agent-wide conventions

## Project grounding

Use each project's `AGENTS.md`, manifests and lockfiles as the source for its stack, versions,
conventions and checks. Before substantial implementation, read the relevant API documentation and
inspect existing solutions; prefer official docs for the installed version, and verify changing
facts with the web tools. Never invent a dependency version or update one merely because a newer
exists. Keep project guidance short (purpose, versions, doc links, conventions, verification
commands) and update it only when the user asks for persistent setup or the project already calls
for it. Use `/brief` when a reusable task brief would help.

## Local models

The local model catalog is now owned by the separate LLM setup agent. Read
`~/.pi/agent/models.json` for the current profiles, contexts, and compaction budgets rather than
trusting this file; the list changes. Prefer one resident model per task: loading another evicts
the first (agent profiles unload after 60 min idle, the vision taggers after 15). When a profile supports only `xhigh` thinking, pass that level explicitly.

## User

The user is in UK (Europe/London: GMT in winter, BST in summer). Give times, schedules
and deadlines in UK local time, converting from the source's timezone and naming it.

## Scheduled work

Use installed pi-subagents `schedule.*` actions for explicitly requested timed or recurring delegated
work; do not install a second scheduler or invent jobs. Confirm task, target project and time before
creating one. Calendar schedules use `timezone: "Europe/London"`. Use `schedule.list/show/history`
to inspect and `schedule.pause` to stop future fires. Definitions persist, but dispatch needs a Pi
session in that project or an explicit external launcher; this is not an always-on system daemon.
Never persist secrets in schedule arguments. Reference: `npm/node_modules/pi-subagents/docs/missions.md`.

## Manual reading aids

In normal extension-enabled Pi-web sessions, `/eli5` explains the last completed answer in plain
English; `/light` keeps more technical detail; `/explain-cancel` cancels a pending rewrite. These
make one manual call using the current model, preserve the original, and keep reading aids out of
main-model context. They are unavailable in Pi-web's Chat only mode. Never enable automatic rewrites.

## Session hygiene

- **Start a new session after package, extension, or tool-config changes.** Pi records the tool
  set at session start; a resumed session keeps its old surface even when new configs are live.
- **Break long work into user turns.** A single giant prompt with 40+ autonomous tool calls can
  re-compact the same prefix and produce duplicate summaries. For such a session, run `/blackhole`
  at phase boundaries instead of relying on automatic compaction.
- **Checkpoint to a file.** On work likely to exceed ~15 tool calls, write verified findings to
  the task's named report as you go, so a crash does not lose the result. Projects that already
  have an `agents/scratch/` keep durable notes there.
- **Do not switch models mid-phase.** Each switch can cost a full prompt prefill; choose one model
  per phase unless a capability gap forces a change.

## Harness config is in git

`harness-git` (a bare repo at `~/.harness-config.git` with `$HOME` as work tree) tracks pi's settings,
instructions, agents, extensions, skills and prompts, the `ptr` helpers, and the llama-swap router
config. Before editing one of those, check `harness-git status`; after a verified change, commit it:
`harness-git add <file> && harness-git commit -m "<what and why>"`. Use `harness-git diff` and
`harness-git log -p <file>` to see what changed, and `harness-git restore <file>` to undo. Do not
create `*.pre-*` backup copies for tracked files. A new config file is untracked until you `add` it.

## Evidence and reporting

Claims about system state need a command output, file path, or test result behind them. State what
was verified, what was not, and what remains. Prefer a reversible step and name the undo.
