# Research prompt: an orchestrator hierarchy for pi that stops context rot

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). Source titles and tool names are not changed. ste-ok: scaling building reasoning talker reasoner swarm planning missing coding nesting sibling engineering -->

## Your task

Do research only. Do not change the harness, install packages, or edit config.
Write the result to `~/.pi/agent/research/HIERARCHY_RESEARCH.md`. Then stop and wait for the user.

The user wants to change how pi does long work. The research must answer one question:

> How must pi be a hierarchy of agents, so that the top agent keeps a small, clean context and the work stays good?

Use subagents for the research. Give each `researcher` one research area from the list in "Research questions". Do not read all sources yourself.

## The problem (measured)

The user calls the problem "context rot": in long sessions, pi loses track of the task, repeats work, and forgets decisions.
A trace analysis on 2026-11-20 of the session logs in `~/.pi/agent/sessions/--home-user--/` found:

- about 1,100 direct tool calls by the main agent, and only 10 subagent calls;
- 739 of 1,140 turns had more than 100k tokens of context;
- the maximum context was 366k tokens.

Thus, the main agent did almost all the work itself. Tool output filled its context.

## The current setup (verified 2026-11-21)

- **Harness:** pi coding agent, config in `~/.pi/agent`. Versioned with `harness-git` (a bare repo at `~/.harness-config.git`, work tree `$HOME`).
- **Models and plans:**
  - Orchestrator: Claude through the `pi-claude-bridge` package, on a Claude Pro plan. Usage limits apply.
  - Subagents: `openai-codex/gpt-6.2-sol` through ChatGPT Plus (`subagents.defaultModel` in `settings.json`). Usage limits apply.
  - Local models through llama-swap, on 2× GTX 1070 8 GB. They are slow and weaker. Do not restart llama-swap.
- **Subagent package:** `pi-subagents` 0.79.2.
  - Builtin agents: scout, worker, reviewer, oracle, delegate, researcher, evidence-auditor.
  - Nesting: off by default for children. An agent gets it with `tools: subagent` or `allowNestedSubagents: true`. `allowedAgents` limits which agents a child can start.
  - Depth: the default limit is 2 levels below the main session. Change it with `PI_SUBAGENT_MAX_DEPTH`, `config.maxSubagentDepth`, or `maxSubagentDepth` in agent frontmatter (frontmatter can only make it smaller).
  - Coordination: children can call `contact_supervisor` with `need_decision` or `progress_update`.
  - Also read: `npm/node_modules/pi-subagents/docs/workflows.md`, `agents.md`, `missions.md`, `configuration.md`.
  - Limits in `extensions/subagent/config.json`: `globalConcurrencyLimit` 2, `maxSubagentSpawnsPerRun` 24, timeout 30 min.
- **Soft controls that exist now:**
  - `APPEND_SYSTEM.md`, section "Delegation: orchestrator mode". It tells Claude to send work to subagents with a brief of 7 parts.
  - `extensions/delegation-nudge.ts`. It adds a note to tool results after 6 direct calls, 20k characters of direct output, or 80k context.
  - These controls only advise. Nobody has measured yet if they change the behavior.
- **Hard controls that are possible:** a pi extension can block tool calls in a `tool_call` hook. `extensions/local-gpu-guard.ts` is an example.

## The idea of the user

The user gave these points. They are a direction, not a specification. The user expects to iterate.

1. **Two systems.**
   - "System one" is the orchestrator. It has almost no tools. It has access to the subagents, and possibly little else.
   - "System two" is the subagents. They have the full tools.
   - Examine if these names are good. In Kahneman's terms, "System 1" is the fast system, and here the orchestrator is the slow planner. Propose better names if it helps.
2. **A graph, not a swarm.** The user wants a hierarchy of agents with clear parents and children, possibly a graph of tasks with dependencies. The user does not want a swarm of peers that talk freely.
3. **Unknown depth.** The user does not know if the correct depth is 2, 3 or 10 levels. The research must give a recommendation with evidence.

## Research questions

For each question, give the answer, the evidence, and how sure you are.

### Q1. Does a hierarchy help, and when does it hurt?
- What do measured results say about orchestrator-worker systems against one agent, for coding and for research?
- Where do multi-agent systems fail? Find failure studies and their taxonomies.
- Which tasks get worse with more agents? Examples: tasks that are sequential, or that need a shared state that changes.

### Q2. How much tool access must the orchestrator have?
Compare at least these levels:
- (a) no tools, only `subagent`, plus the means to ask the user;
- (b) (a) plus read-only access to the result artifacts of subagents;
- (c) (b) plus a small read-only budget (for example 3 `read` or `grep` calls for each user prompt);
- (d) all tools, with the soft nudges that exist now.

For each level, say:
- how the orchestrator makes good briefs when it cannot see the code;
- how it checks the claims of a subagent when it cannot run commands;
- how it does very small tasks (a one-line edit) without too much overhead;
- how pi can enforce the level (agent frontmatter, extension hook, settings).

### Q3. What is the correct depth?
- Fixed depth (2 or 3) against adaptive depth (a child splits a task only when the task is too large or fails).
- Find evidence about error that increases at each level, the cost in tokens, and latency for each level.
- Give a rule that tells a node when to split a task and when to do it.
- Give a recommended value for `PI_SUBAGENT_MAX_DEPTH`, and the conditions that would make a different value better.

### Q4. Tree or graph?
- A strict tree, or a graph of tasks with dependencies (a DAG), or a tree with a shared artifact store (a "blackboard")?
- Must siblings speak to each other, or only through the parent?
- What does pi-subagents already give (chains, parallel runs, missions, worktrees)? What is not there?

### Q5. What goes between levels?
- The contract of a brief from parent to child: what parts, and what length.
- The contract of a result from child to parent: what format, what maximum size, and which evidence (paths, line ranges, command output, test results).
- When to use `fork` context and when to use `fresh` context.
- How the orchestrator keeps its own state across compaction: a plan file, a decision log, a task graph on disk.

### Q6. How to make sure that the work is correct?
- Who checks the result of a worker: the parent, a sibling reviewer, or a separate verifier node?
- How do we prevent results that say "done" when the work is not done?

### Q7. Which model goes on which level?
- Claude as orchestrator and Sol as workers (the current plan), or the opposite, or a mix by task type.
- Can local models do leaf tasks (scout, grep summaries) with acceptable quality on this hardware?
- Include the usage limits of Claude Pro and ChatGPT Plus in the analysis.

### Q8. How do we measure success?
- Define metrics that we can calculate from the pi session logs. Examples:
  - the maximum and the median context of the orchestrator;
  - the ratio of direct calls to subagent calls;
  - tasks done without a correction by the user;
  - repeated work, and the time to finish.
- Calculate the baseline now from the session logs. Use a script in a scratch directory. Do not change the logs.

## Sources to examine

Start with these leads. Examine each one: find the primary source, the date, and the real result. Remove leads that are wrong. Also search for newer work (2026), because this area changes fast.

- Anthropic, "How we built our multi-agent research system" (2025).
- Anthropic, "Effective context engineering for AI agents" (2025).
- Cognition, `Don't Build Multi-Agents` (2025), and later posts from them on this topic.
- Chroma, "Context Rot" technical report (2025).
- Cemri et al., "Why Do Multi-Agent LLM Systems Fail?" (the MAST taxonomy, 2025).
- "Towards a Science of Scaling Agent Systems" (Google Research and others, 2025).
- Zhang and Khattab, "Recursive Language Models" (2025).
- Manus, "Context Engineering for AI Agents: Lessons from Building Manus" (2025).
- Prasad et al., "ADaPT: As-Needed Decomposition and Planning with Language Models" (2023), for adaptive depth.
- Google DeepMind, "Agents Thinking Fast and Slow: A Talker-Reasoner Architecture" (2024), for the two-system idea.
- ReDel, a toolkit for recursive multi-agent systems (2024).
- How products do it:
  - Claude Code subagents (can a subagent start a subagent?);
  - OpenAI Codex subagents, and Amp (oracle and subagents);
  - OpenAI Agents SDK (handoffs, agents as tools);
  - LangGraph (supervisor, hierarchical teams), Google ADK, and CrewAI (hierarchical process).
- Reports from practitioners on Reddit, Hacker News and blogs from the last 6 months. Give these less weight than measured results. Mark them as anecdotes.

## Rules for the research

- Give each important claim a source with a URL and a date.
- Put the evidence in grades: measured study, vendor report, practitioner anecdote, your own inference.
- If sources do not agree, show the two sides. Do not hide the conflict.
- Do not send private data to external services. That includes the user's name, email, project names and file contents.
- Do not spend money. Do not use paid APIs.

## Deliverable

Write `~/.pi/agent/research/HIERARCHY_RESEARCH.md` with these sections:

1. **Summary.** One page. The recommended architecture and the recommended depth, in plain words.
2. **Answers to Q1 to Q8.** Each with the evidence and a confidence level.
3. **Candidate designs.** Two or three designs. For each design:
   - a diagram of the levels (ASCII is enough);
   - the tools and the model on each level;
   - how to build it in pi: agent files, frontmatter, extension hooks, settings, and the size of the work;
   - its weak points.
4. **Experiment plan.** How to compare the designs with the current setup on real tasks from this machine. Include the metrics from Q8, the baseline values, and the size of a test that gives a clear answer.
5. **A first step.** The smallest change that tests the main idea, which the user can approve or reject.
6. **Sources.** All sources, with their evidence grade.

## Stop point

When the file is written, give the user a summary of 10 lines or fewer and the path. Do not start an implementation.
