# Build prompt: the Lead gate pilot

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). Tool names, paths and code are not changed. ste-ok: missing pinned pinning -->

## Your task

Build the first step of the "Gated Lead" design, test it, and commit it to `harness-git`. Then stop and report.

The user approved this scope on 2026-11-21. Do not add more scope. If a step needs a decision that this prompt does not give, ask the user.

Read these files first:
- `~/.pi/agent/research/HIERARCHY_RESEARCH.md`: the research. Read the Summary, Q2, Q3, Q5 and "A first step".
- `~/.pi/agent/AGENTS.md` and `~/.pi/agent/STE_STYLE.md`: the rules for the harness.
- `~/.pi/agent/extensions/delegation-nudge.ts`: the extension that you will change.
- `~/.pi/agent/extensions/local-gpu-guard.ts`: an example of a `tool_call` hook that blocks a call.

## How to work

You are the Lead. Use subagents for the work:
- a `scout` for the research in step 1;
- a `worker` for the code, the config and the tests;
- a fresh `quality-reviewer` for the final review.

Write your plan, your decisions and the next action to `~/.pi/agent/lead/gate-build.md`. Update the file before each delegation and before compaction.

## Decisions that are already made

These items are decided. Do not change them.

1. **The gate is opt-in.** It is active only when `PI_LEAD_GATE=1`. When the variable is not set, the behavior stays the same as now.
2. **The gate is for the main session only, for each model.** It is not only for `claude-bridge`. It is never active in a subagent child (`PI_SUBAGENT_CHILD=1`).
3. **Depth stays at 1 for the pilot.** Do not give workers the `subagent` tool. Do not change `PI_SUBAGENT_MAX_DEPTH`.
4. **No fixed verifier, no receipts system and no task scheduler.** The research proposes them, but they are not part of this pilot.
5. **The models are not fixed.** The user wants to change the models of the Lead and of the Crew for experiments. For example: DeepSeek Flash as the Lead and a local llama-swap model as the Crew.
   - The Lead is the model of the main session. The user selects it with `pi --model <provider/id>` or `/model`. The gate must work the same for each model and each provider.
   - The Crew models come from saved pi-subagents profiles (step 3). The user changes the Crew with `/subagents-load-profile <name>`.
   - Do not write a model name into the gate code or into `APPEND_SYSTEM.md`.
6. **Do not edit upstream files.** Do not edit files in `npm/node_modules/`, `~/.agents/skills/` or `skills/dev-skills/`. Do not edit the text of `agents/researcher.md` or `agents/evidence-auditor.md`. They are copies of upstream prompts. To change their settings, use `subagents.agentOverrides` in `settings.json`.

## Step 1: Find the facts (scout)

Give a scout these questions. Tell it to write the answers with `file:line` references to `~/.pi/agent/lead/gate-facts.md`.

1. **Real user prompts.** pi adds a message "Inspect subagent updates above…" after a subagent finishes. How does this message arrive in `before_agent_start` and in the other events? Which field tells a prompt that the user typed apart from this added message?
   - Look in the pi source and the pi-subagents source in `npm/node_modules/`.
   - Also look at the session log `sessions/--home-user--/2026-11-21T10-55-24-709Z_01a1fdbf-2425-76d8-a26e-fe0b0220272e.jsonl`.
   - The current nudge calls `reset()` when `event.messageType === 'user'`. Find out if the added message also resets the counter.
2. **Block a tool call.** What does a `tool_call` handler return to block a call and to give the model a message? Use `local-gpu-guard.ts` as the example.
3. **A command.** How does an extension register a slash command, for example `/direct`? Find an example in the installed extensions or the pi docs.
4. **Tool names.** Which tool names can the main session call? Include the tools of pi, pi-subagents, pi-web-access, pi-chrome, pi-lens, pi-hashline-edit-pro and pi-background. Put them in groups: orchestration, read, write, shell, web, browser, other.
5. **Cheaper Codex models.** Which `openai-codex/*` models are available now? The session logs show `openai-codex/gpt-5.6-luna`. Find the current Luna-class model, or the nearest cheaper model to `gpt-6.2-sol`. Do not spend quota on tests of each model.
6. **Model resolution.** How does `subagents.agentOverrides.<name>.model` resolve, and how do you list the resolved model of each agent without a run? Use `discoverAgents` in `npm/node_modules/pi-subagents/src/agents/agents.js`, or the `subagent` list action.
7. **Profiles.** Read "Profiles and provider model catalogs" in `npm/node_modules/pi-subagents/docs/models.md`, and the source of `/subagents-load-profile`.
   - What is the file format of a profile in `~/.pi/agent/profiles/pi-subagents/`? Can a person write one by hand?
   - Which settings does a profile load write? Does it keep the `disabled` entries in `agentOverrides`?
   - Can a profile use models from different providers, for example `llama-swap/*` and `deepseek/*`?
8. **Other models.** List the model ids of the `deepseek` and `llama-swap` providers in `~/.pi/agent/models.json` and in the llama-swap router config. Which local models are made for agent work with tools? Read `~/.pi/agent/AGENTS.md`, section "Local models".

## Step 2: Build the gate (worker)

Change `extensions/delegation-nudge.ts`. Keep the current nudge behavior when the gate is off.

### When the gate is on

**Allowed, with no count:**
- orchestration tools: `subagent` and its status, interrupt and resume actions, `subagent_supervisor` and `contact_supervisor` if they exist, `ask_user_question`, `todo`, `recall`, `obs_recall`, `bg_status`;
- `read`, `grep`, `find` and `ls` when each path is in one of these roots:
  - `~/.pi/agent/lead/`;
  - `~/.pi/agent/sessions/--home-user--/subagent-artifacts/`;
  - `/tmp/pi-subagents-uid-1000/`;
  - each `scratch/` directory under `~/.pi/agent/research/`;
- `write` and `edit` only for files in `~/.pi/agent/lead/`. This is for the task file of the Lead.

**Allowed with a budget:** 3 calls of `read`, `grep`, `find` or `ls` on other paths for each real user prompt. The count resets only on a prompt that the user typed. Use the answer to question 1 of step 1.

**Blocked:** each other tool call. This includes `bash`, `write`, `edit` and the other edit tools on other paths, web tools, browser tools and all unknown tools.

**Path checks:**
- Resolve each path to an absolute path. Then resolve symlinks before you compare.
- A path outside the roots, a path that you cannot resolve, or a call with no path uses the budget. For a write call, it is blocked.

**The block message** goes to the model as the tool result. Write it in STE. It must say:
- which call was blocked, and why;
- that the Lead must give the work to a subagent: `scout` for reads, `worker` for edits, builds and tests, `researcher` for the web;
- that a brief must have the 7 parts from `APPEND_SYSTEM.md`, with an output file;
- that the user can type `/direct` to permit direct work for one prompt.

### The `/direct` command

- `/direct` switches the gate off until the next real user prompt starts. Then the gate is on again.
- It shows a short notice to the user.
- `/direct` with no gate active shows a notice that the gate is off. It changes nothing.

### The other notes

- When the gate is on, do not show the note for every 6 calls. The gate replaces it.
- Keep the note for the context level and the note for the output volume.

### Settings for the gate

- `PI_LEAD_GATE=1` switches the gate on.
- `PI_LEAD_GATE_READS` sets the budget. The default is 3.
- Update the header comment of the file: what the gate does, why, and the environment variables.

### Tests

- Put the logic in pure exported functions: the decision for each tool call, the path check, and the reset rule. Test each function.
- Use a test runner that is already installed. Do not install a new package. If no runner works with TypeScript, use `node --test` on a small `.mjs` test file that imports the functions through `jiti`, which is in `npm/node_modules/`.
- Put the test file next to the extension, for example `extensions/delegation-nudge.test.mjs`.
- Test these cases:
  - gate off: no call is blocked;
  - gate on: `subagent` is allowed;
  - gate on: `bash` is blocked;
  - a read in an allowed root uses no budget;
  - the 4th read outside the roots is blocked;
  - a write to `~/.pi/agent/lead/` is allowed;
  - a write to another path is blocked;
  - a symlink in an allowed root that points outside is not allowed without budget;
  - the budget resets on a real user prompt;
  - the budget does not reset on the added "Inspect subagent updates" message;
  - `/direct` permits direct work for one prompt only;
  - in a child session (`PI_SUBAGENT_CHILD=1`), the gate is never active.

## Step 3: Make Crew profiles (worker)

Each profile gives an explicit model to each agent: `scout`, `researcher`, `evidence-auditor`, `worker`, `reviewer`, `quality-reviewer`, `oracle`, `delegate`. An agent with no model takes the model of the Lead. Thus, a profile must not leave an agent with no model.

Make these profiles. Use the format from step 1, question 7.

1. **`codex`** (the default for the pilot):
   - the cheaper model from step 1, question 5: `scout`, `researcher`, `evidence-auditor`;
   - `openai-codex/gpt-6.2-sol`: `worker`, `reviewer`, `quality-reviewer`, `oracle`, `delegate`;
   - if no cheaper model is available, use `gpt-6.2-sol` for all. Write this in the report.
2. **`local`**: one llama-swap model for all agents.
   - Select the best local model for agent work with tools, from step 1, question 8.
   - Use one model only. A second local model takes the first model out of the GPU memory.
   - Find out if two children can use the same local model at the same time. If they cannot, write in the profile notes that the user must set `globalConcurrencyLimit` to 1 for this profile.
3. **`deepseek`**: the DeepSeek Flash model for all agents, if it is in the model registry.

Do these steps:
- Load the `codex` profile. Then list the resolved model of each agent with the method from question 6. Make sure that each agent has the model of the profile.
- Load the two other profiles, and list the resolved models again. Then load `codex` again.
- Make sure that the `disabled` entries in `agentOverrides` stay after each load.
- If a person cannot write a profile by hand, or a load removes other settings, stop. Ask the user. Do not write a new profile system.

Write a short guide in `LEAD_GATE_PILOT.md` (step 5):
- how to select the Lead: `PI_LEAD_GATE=1 pi --model <provider/id>`;
- how to select the Crew: `/subagents-load-profile <name>`;
- how to add a new profile.

Write one risk in the guide. The research found that local models are not reliable in long tool loops. Thus, a local Crew needs short briefs with numbered steps and a check command.

## Step 4: Add the rules to `APPEND_SYSTEM.md` (worker)

Add these rules to the section "Delegation: orchestrator mode". Write them in STE. Keep the section short. Do not repeat rules that are already there.

1. **The task file.** The Lead keeps one task file in `~/.pi/agent/lead/`, with a name for the task. It holds the plan, the decisions, the open items and the next action. Update it before each delegation, after each accepted result, and before compaction.
2. **The brief agrees with the model.** A brief for a cheaper or literal model has numbered steps, exact paths and a check command. A brief for a strong model has the goal, the constraints and what "done" means.
3. **The size of results.** A subagent returns 15 lines or fewer in its response. The evidence goes in its output file.
4. **"Done" is a claim.** The Lead accepts a result only with the output of its check. A change that is important gets a fresh reviewer.
5. **The gate.** If `PI_LEAD_GATE=1`, a hook blocks direct work. Do not try to go around the gate. If a direct step is necessary, ask the user to type `/direct`.

Run `~/.pi/agent/bin/ste-check.py ~/.pi/agent/APPEND_SYSTEM.md`. It must show 0 findings.

## Step 5: Make the measurement ready (worker)

1. Make the file `~/.pi/agent/research/LEAD_GATE_PILOT.md`. It contains:
   - the start date and the settings of the pilot;
   - the guide from step 3;
   - a table for incidents. Each row has the date, the session, the Lead model and the Crew profile.
     It also has the type of incident and one line of detail. The type is "lost the thread" or "the gate stopped useful work".
   - the command that calculates the metrics for the pilot.
2. The metrics command uses `research/scratch/hierarchy/baseline/metrics.py`. It must not overwrite `E_baseline.md`. Write its output to a new file, for example `research/scratch/hierarchy/pilot_<date>.md`.
3. The metrics must show the results for each pair of a Lead model and a Crew profile. Then the user can compare the pairs.
   - The gate can write one marker line to `~/.pi/agent/lead/gate-sessions.log` when it becomes active. The line has the session file path, the Lead model and the name of the Crew profile.
   - If the name of the active profile is not available, write the resolved model of `worker`.
4. The pilot must count only sessions with the gate on. If `metrics.py` cannot select those sessions, use the marker file. Write the method in `LEAD_GATE_PILOT.md`.
5. Run the metrics command one time on the current logs to make sure that it works. Do not change the logs.

## Step 6: Test it in pi (worker)

Do a smoke test with the real pi:
- `PI_LEAD_GATE=1 pi -p "<prompt>" </dev/null`. `pi -p` needs `</dev/null`, or it does not stop.
- Use a prompt that tries to run `bash` with `ls`. Make sure that the block message comes back.
- Use a prompt that reads a file in `~/.pi/agent/lead/`. Make sure that it is allowed.
- Run the `bash` test again with a Lead that is not Claude, for example `--model` with the DeepSeek Flash id from step 1. The block must be the same.
- Run one test without `PI_LEAD_GATE`. Make sure that the behavior is the same as before.
- Use few tokens. Do not start long subagent runs in the smoke test.

## Step 7: Review and commit

1. Give a fresh `quality-reviewer` the diff, the test output, the smoke test output and this prompt. Correct the P0 and P1 findings.
2. Before the first edit, run `harness-git status`. Commit in small steps with clear messages:
   - the gate and its tests;
   - the Crew profiles;
   - the `APPEND_SYSTEM.md` rules;
   - the pilot file.
3. Write the revert command for each commit in the report.

## Rules

- Do not restart llama-swap.
- Do not print secrets or tokens.
- Do not use paid APIs.
- Do not change files outside `~/.pi/agent/`, except to read them.
- A session records its tools when it starts. Thus, the gate is active only in a new session. Tell the user this.

## Stop point and report

When all steps are done, give the user a report of 15 lines or fewer:
- what you changed, with the file paths and the commits;
- the test results and the smoke test results;
- the Crew profiles, and the model of each agent in each profile;
- what is not done or not tested;
- how to start the pilot: `PI_LEAD_GATE=1 pi`, and how to change the Lead and the Crew;
- how to revert.

Do not start the pilot yourself.
