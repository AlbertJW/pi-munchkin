# Pi setup log

## 2026-10-26 — prompt footprint + Blackhole compaction

Offline audit only: SDK sessions with `fauxProvider`, no live model request. Pi
1.4.0; agent dir `~/.pi/agent`; packages unchanged.

### Before / after

| Metric | Before | After | Delta |
|---|---:|---:|---:|
| Skills loaded | 44 | 13 | −31 |
| Skills advertised in catalogue | 21 | 11 | −10 |
| `formatSkillsForPrompt` chars | 8,095 | 4,360 | −3,735 (−46.1%) |
| System-prompt chars | 25,997 | 22,410 | −3,587 (−13.8%) |
| Registered tools | 45 | 44 | −1 |
| Active (declared) tools | 26 | 22 | −4 |
| Declared tool JSON chars | 38,873 | 33,099 | −5,774 (−14.9%) |
| System prompt + tool JSON | 64,870 | 55,509 | −9,361 (−14.4%) |
| Extensions loaded / errors | 19 / 0 | 19 / 0 | 0 |
| Skill diagnostics | 0 | 0 | 0 |

These are the trimmed-setup numbers **before** YUKI. After the later YUKI
integration the current system prompt is 27,694 chars and the combined
system-prompt + tool JSON total is 60,793; see “YUKI_VECT supplement” below.

Baseline session: cwd `~/pi-setup-20261026/empty` (avoids a
pi-lens scan of `$HOME`); MCP built-in excluded so no server processes start.

### Skills kept (13)

| Skill | Why |
|---|---|
| `code-review` | Review/audit is recurring work; subagents remain installed. |
| `codebase-design` | Deep-module/seam vocabulary for real engineering work. |
| `diagnosing-bugs` | Debugging/regression loop. |
| `domain-modeling` | Glossary/ADR work (clip browser, handover docs). |
| `handoff` | Long sessions; kept the agent-neutral one of two duplicates. |
| `implement` | Spec/ticket implementation; usable without a tracker. |
| `pr` | PR-body writing; no `gh` auth needed. |
| `prototype` | Throwaway prototypes for design questions. |
| `research` | Current analogue of the heavily used `deep-research` (79 reads / 40 sessions). |
| `tdd` | Test-first work. |
| `pi-subagents` (package) | Explains the remaining `subagent` tool. |
| `pi-lens-ast-grep` (package) | Explains the `ast_grep_*` loader tools. |
| `pi-lens-lsp-navigation` (package) | Explains the `lsp_navigation` loader tool. |

`handoff` and `implement` are `disable-model-invocation: true`: loaded as
`/skill:handoff` and `/skill:implement`, not advertised in the catalogue.
They cost no always-present chars.

### Skills hidden (31)

Hidden with exact `-path` entries in `settings.json` `skills`, or with
`-skills/...` package filters. Nothing was deleted. 21 of the 31 were already
`disable-model-invocation: true` (command-only), so they cost no catalogue
chars; the 10 advertised drops are `git-guardrails-claude-code`, `grilling`,
`migrate-to-shoehorn`, `scaffold-exercises`, `setup-pre-commit`, `wizard`,
`writing-for-agents`, `council-mode`, `pi-lens-write-ast-grep-rule`, and
`pi-lens-write-tree-sitter-rule`.

| Skill | Reason |
|---|---|
| `ask-matt` | Router/meta over this collection; never loaded. |
| `chief-of-staff` | Subagent coordination; `pi-subagents` already does this. |
| `claude-handoff` | Duplicate of `handoff`. |
| `git-guardrails-claude-code` | Claude Code hook setup, not Pi. |
| `grill-me` | Duplicate of `grilling`; no grill history. |
| `grill-with-docs` | Duplicate of `grilling`/`domain-modeling`; unused. |
| `grilling` | Generic stress-test loop; no history of use. |
| `implement-spec` | Needs tracker + setup; duplicate of `implement`. |
| `improve-codebase-architecture` | Overlaps `codebase-design`/`grilling`; unused. |
| `loop-me` | Workflow-spec grilling; self-improvement machinery. |
| `migrate-to-shoehorn` | Niche; `shoehorn` is not installed. |
| `retro` | Self-improvement machinery; unused. |
| `scaffold-exercises` | Course/exercise authoring; unused. |
| `setup-matt-pocock-skills` | Skill/tracker setup machinery. |
| `setup-pre-commit` | Husky/lint-staged/Prettier setup; not installed; unused. |
| `setup-ts-deep-modules` | `dependency-cruiser` missing; setup machinery. |
| `teach` | Teaching/course authoring; unused. |
| `to-questionnaire` | Decision handoff; unused. |
| `to-spec` | Requires a configured issue tracker; `gh` is unauthenticated. |
| `to-tickets` | Requires a configured issue tracker; `gh` is unauthenticated. |
| `triage` | Requires a configured issue tracker; `gh` is unauthenticated. |
| `wait-what` | Meta re-pitch; unused. |
| `wayfinder` | Requires a configured issue tracker; `gh` is unauthenticated. |
| `wizard` | Provisioning wizard; no infra work in history. |
| `writing-beats` | Prose writing; unused. |
| `writing-for-agents` | Skill-authoring machinery. |
| `writing-fragments` | Prose writing; unused. |
| `writing-shape` | Prose writing; unused. |
| `council-mode` (package) | No real loads; earlier grep hits were catalogue text only. |
| `pi-lens-write-ast-grep-rule` (package) | Rule-authoring machinery. |
| `pi-lens-write-tree-sitter-rule` (package) | Rule-authoring machinery. |

`AGENTS.md` and `APPEND_SYSTEM.md` reference none of the hidden skills.

### Tool changes

- **pi-lens** — `~/.pi-lens/config.json` adds
  `"tools": { "effective_config": { "enabled": false } }`. The
  `pi_lens_activate_tools` loader and the five situational tools are unchanged.
  A project `.pi-lens.json` can set `tools.effective_config.enabled: true`.
- **pi-subagents** — `~/.pi/agent/extensions/subagent/config.json` adds
  `"toolActivation": "dynamic"`. Sessions start with only `subagents_enable`;
  calling it adds `subagent`, `bg_wait`, `subagent_supervisor`,
  `contact_supervisor`.
- Tradeoff: on local llama.cpp, the mid-session add costs one uncached prefill.
  History: 52 `subagent` calls in 19 sessions, so this is paid only when
  delegating.
- Left alone (candidates, chars of declared JSON): `ask_user_question` 3,789;
  hashline `grep` 2,741, `read` 2,450, `replace` 2,402, `insert` 2,280,
  `undo_last_change` 1,836; `lens_diagnostics` 2,314; `todo` 1,951;
  `module_report` 1,879; `plan_mode_*` 2,041; `recall` 1,283;
  `obs_recall` 349; `web_enable` 342.

### Compaction

- `~/.pi/agent/pi-blackhole/pi-blackhole-config.json`: `"compaction": "auto"`
  (was `"manual"`), `"compactionEngine": "blackhole"` kept.
- `settings.json` now states `compaction.enabled: true` explicitly (Pi default).
  Threshold, overflow and `/compact` still enter Blackhole's
  `session_before_compact` hook.
- No project `.pi/pi-blackhole-config.json` or `.pi-lens.json` under `$HOME` or
  the known project roots (`~/projects`, `/mnt/projects`, `~/LLM`,
  `~/AI-Media-Control`, `~/game`); no `PI_BLACKHOLE_*` or `PI_LENS_*`
  environment override.
- No manual-mode `*-pending.json` files were found; none were deleted.
- Real-session check (not synthetic): the active clip-browser session contains three
  `fromHook: true` Blackhole compactions with 7.9–10.1 KB summaries. That is
  normal-sized, so `tailBehavior` stays at `"pi-default"`; the 42 KB synthetic
  result was an artifact of 40 turns of identical filler.

### Verification (SDK + faux, offline)

- Extensions: 19 loaded, 0 errors, 0 warnings; skills: 0 diagnostics.
- `subagents_enable`: request 1 declared `subagent`, `contact_supervisor`,
  `subagent_supervisor`, `bg_wait`.
- `pi_lens_activate_tools({tools:["ast_grep_search","lsp_navigation"]})`:
  request 3 declared both tools.
- Compaction A/B (synthetic 40-turn session; `PI_BLACKHOLE_MEMORY=false` and
  `fetch` blocked so no worker or provider traffic):

| Case | Reason | `fromHook` | Summarizer calls | Summary |
|---|---|---|---:|---|
| Before, `session.compact()` | manual | false | 2 | faux model text |
| Before, threshold | threshold | false | 2 | faux model text |
| After, `session.compact()` | manual | true | 0 | deterministic (details.compactor = vcc) |
| After, threshold | threshold | true | 0 | deterministic (details.compactor = vcc) |

Offline smoke test (expanded, still faux-only):

- New-session surface: 13 skills / 11 advertised, 22 active tools, no
  `effective_config`, `subagents_enable` present and `subagent` absent.
- Plan mode: `/plan start` made **0 model calls**; all eight
  `defaultPlanTools` were active. The visible hashline/edit tools are not in
  the Plan policy: a scripted `replace` call was blocked with "not selected by
  the Plan policy", a scripted `write` call was blocked as a mutating tool, and
  a scripted `bash touch` was rejected by the limited-bash policy. No probe
  files were created. `/plan exit` restored the 22-tool surface.
- Blackhole commands registered: `blackhole`, `blackhole-memory`,
  `blackhole-recall`, `blackhole-export`; `pi-vcc` is not registered.
- Overflow recovery: a faux `prompt is too long` error produced
  `reason=overflow`, `fromHook=true`, 2 requests, no native summarizer call,
  and the retried reply `RECOVERED`; the session ended idle.
- Threshold re-check: `reason=threshold`, `fromHook=true`,
  `details.compactor=blackhole`.

### Not verified

- Real token counts, provider acceptance, and the local llama.cpp prefill cost.
- Real TUI Plan-mode menus and interactive question flow; the SDK command path
  (`/plan start` / `/plan exit`) and tool-call blocking were tested.
- Real provider overflow payloads; the faux path used a standard
  `prompt is too long` error string.
- Real summary quality: three real manual Blackhole compactions in the
  clip-browser session measured 7.9–10.1 KB; the 42 KB synthetic result was
  filler-driven. Threshold/overflow summary quality is still not assessed.
- MCP/Godot/PoB tools: the MCP built-in was excluded so no server was spawned;
  its tools are deferred and were never in the always-on prompt.
- Blackhole observer/reflector workers: disabled for the test.

### Re-enable

- **Skill**: remove its `-~/.agents/skills/<name>` line from
  `settings.json` `skills`. For a package skill, remove the matching
  `-skills/<name>` filter from that package's object entry. Start a new session.
- **pi-lens tool**: delete the `tools.effective_config` entry, or set
  `"enabled": true`; a project `.pi-lens.json` can re-enable it for that project.
- **subagents**: set `"toolActivation"` to `"auto"` (model-dependent) or
  `"eager"` (always on) and restart Pi.
- **Blackhole**: set `"compaction"` back to `"manual"` (old behavior) or
  `"off"` (Pi owns everything).

### Backups

| File | Backup |
|---|---|
| `~/.pi/agent/settings.json` | `settings.json.pre-skilltooltrim-20261026` |
| `~/.pi-lens/config.json` | `config.json.pre-lenstools-20261026` |
| `~/.pi/agent/extensions/subagent/config.json` | `config.json.pre-dynamictools-20261026` |
| `~/.pi/agent/pi-blackhole/pi-blackhole-config.json` | `pi-blackhole-config.json.pre-compactionauto-20261026` |
| `~/.pi/agent/AGENTS.md` | `AGENTS.md.pre-blackholerefs-20261026` |
| `~/.pi/agent/APPEND_SYSTEM.md` | `APPEND_SYSTEM.md.pre-blackholerefs-20261026` |
| `~/.pi/agent/APPEND_SYSTEM.md` (before YUKI) | `APPEND_SYSTEM.md.pre-yuki-20261026` |
| `~/.pi/agent/pi-plan-mode.json` | `pi-plan-mode.json.pre-effectiveconfig-20261026` |

### Follow-up consistency fixes (2026-10-26 15:44)

- `AGENTS.md`: replaced the stale `/pi-vcc keep:0` instruction with `/blackhole`
  (Blackhole registers `/blackhole`, not `/pi-vcc`).
- `APPEND_SYSTEM.md`: replaced the non-existent `vcc_recall` tool with `recall`,
  and `/pi-vcc` with `/blackhole`.
- `pi-plan-mode.json`: removed `effective_config` from `defaultPlanTools`, since
  that tool is now disabled in pi-lens. All remaining plan tools are active.
- Backups: `AGENTS.md.pre-blackholerefs-20261026`,
  `APPEND_SYSTEM.md.pre-blackholerefs-20261026`,
  `pi-plan-mode.json.pre-effectiveconfig-20261026`.

### YUKI_VECT supplement (2026-10-26 15:59)

- Integrated `YUKI_VECT v6.0` at the top of `APPEND_SYSTEM.md`, above the
  Operating contract, with an explicit hierarchy note: YUKI controls voice,
  mode selection, and output shape; the Operating contract controls routing,
  evidence, tool use, and safety; Plan mode wins over both.
- Engineering turns keep the Done/Blocked close; `>> Next_Step` folds into
  Done's "next".
- Backup: `APPEND_SYSTEM.md.pre-yuki-20261026`.
- Cost: +5,284 always-present system-prompt chars (about 1,320 tokens). Current
  system prompt is 27,694 chars and system prompt + tool JSON is 60,793 — still
  4,077 chars (−6.3%) below the original 64,870, but 5,284 above the trimmed
  setup. Moving YUKI to a skill would recover that cost at the price of it not
  being always-present.
- Verified by re-running the offline inventory: 13 skills / 11 advertised, 22
  active tools, 19 non-MCP extensions, 0 errors, 0 skill diagnostics. The full
  smoke test still passes with YUKI present: Plan start 0 model calls, edit and
  bash probes blocked, overflow and threshold `fromHook=true`.

### History note

129 session files; 3 excluded (2 `[verify-gate]`, 1 `weave_compile` benchmark),
126 kept; 23,338 tool calls. Top tools: bash 11,065, read 4,063, edit 1,517,
replace 1,202, write 1,118, web_search 482, todo 429.

The 44 currently installed skills had **zero real loads**; they were installed
2026-10-25. The skills that were actually used are no longer installed:
`deep-research` (79 loads / 40 sessions), the `dev-skills` pack (200+ loads),
`ksp-kos-agent`, `clip-catalog`, `game-asset-production`. Curation therefore
keeps work-matching skills, not historical load counts.

## Web search tuning (2026-12-05)

Benchmark and harness: `~/LLM/benchmark-results/20261205-websearch/` (`harness.mjs LABEL [search|fetch|both]` drives pi-web-access through its MCP server).

- SearXNG (`192.0.2.100:8080`, `/opt/homelab/searxng`) runs image `2026.12.4-e734a72f5`. Engines: Google CSE (weight 1.5), Yandex and Startpage (1.2), Mojeek, Mwmbl (0.6). Bing, Brave, DuckDuckGo, PrivacyWall, Swisscows and Wikidata are off: Bing ignored most query words, and the others were blocked from this IP or (Brave) returned cloaked URLs. Backups: `settings.yml.pre-engines-20261205` in the container config, `docker-compose.yml.pre-20261205`. Relevant results in the top 4: 12/48 before, 42/48 after.
- Fetch routing stays `http → crawl4ai → firecrawl`. Firecrawl is the native `firecrawl-local.service` on port 3003 (not Docker). It rescues Stack Overflow, Medium, Zillow and Bloomberg when the plain fetch gets a 403; do not remove it.
- Local patch `patches/pi-web-access-interstitial.py`: a short cookie wall, consent page or JavaScript-challenge page from the plain fetch counts as a failure, so crawl4ai gets a turn (fixes Reddit and Tweakers). **Run it again after every pi-web-access update** (`--check` reports the state). The originals are kept as `dist/*.js.orig`.
- Skill `skills/site-crawl`: map or crawl one section of a site through Firecrawl Local.
- Not done, by choice: anti-bot bypass (stealth browsers, curl-impersonate) for DataDome/Cloudflare/PerimeterX sites, and hosted search providers.

## Model modes: /local, /mac, /cloud (2026-12-06, updated 2026-12-14)
Each command switches everything at once: this session's model, the default for new sessions, the reviewer, and all
subagents. The setups are in `model-modes.json`; the subagent mappings are `profiles/pi-subagents/{local,mac,cloud}.json`;
the extension is `extensions/model-modes.ts` (test: `node --test extensions/model-modes.test.mjs`).

| Mode | Model for every role | Subagents |
|---|---|---|
| `/local` | `llama-swap/qwen4-35b-a3b-strata-rco-iq3xxs-256k` (Qwen4 RCO IQ3_XXS, 256K, Strata on both GPUs) | profile `local`, 1 at a time, 1 async run |
| `/mac` | `macbook/qwen4-35b` (Qwen4 35B-A3B on the MacBook, `192.0.2.103:8080`, 128K) | profile `mac`, 1 at a time, 1 async run |
| `/cloud` | session and reviewer `openai-codex/gpt-6.3-astra` | profile `cloud`: Sonnet 5.5 for scout, researcher, evidence-auditor; Sol 6.2 for worker, reviewers, delegate; Astra for oracle; 20 at a time, 2 async runs |

`/local` and `/mac` are the same apart from the model. Both profiles pin all eight roles (scout, researcher,
evidence-auditor, worker, reviewer, quality-reviewer, oracle, delegate) to the mode's model, with no fallback models,
and disable the claude-code, cursor-agent and codex-exec agents. Both models get the same per-model settings:
thinking level `low` (`settings.json` `modelThinkingLevels`), compaction override (reserve 16384, keep 6144), and
`samplingParams` (top_p 0.95, top_k 20, min_p 0, presence_penalty 0) in `models.json`. Temperature and repeat
penalty are deliberately left out, so the server's own defaults apply (the Strata profile's `serve-2gpu.json`
sets temperature 0.8).

Two rules make a mode hold in the session that chose it (2026-12-14 fix):
- **The switch reloads extensions.** pi-subagents reads `extensions/subagent/config.json` (concurrency, async limit)
  only at load, so before the fix `/mac` took effect only in new sessions; the running session kept the old limit
  (it showed "Active async capacity: 1/2" and "2/1").
- **Subagent calls are pinned to the session's own model.** `model-modes.json`, `settings.json` and the profiles are
  shared by every pi session, so a later switch in another session changed what an open session's subagents used.
  On 2026-12-14 a `/mac` session's scouts went to `127.0.0.1:8080` and failed with `ECONNREFUSED`. Now a `tool_call`
  hook checks the session's model: in a `/local` or `/mac` session it sets every subagent target (single, `tasks`,
  `chain`, workflow `args`) to that model, keeping any `:thinking` suffix, and forces workflows to one at a time.
  Cloud sessions are not touched. Control actions (`status`, `interrupt`, `resume`, ...) pass unchanged.

The last mode switched sets the default for new sessions, whichever session switched it. If you change the cloud
setup by hand, re-snapshot it: copy `settings.json`'s `subagents` block into `profiles/pi-subagents/cloud.json` and the
reviewer into `model-modes.json`.

Plan-limit failover (`model-prefs.json` `failover`, used by `extensions/model-picker.ts`): when a provider's plan runs
out, its work moves to the other plan until the reset (claude-bridge → `openai-codex/gpt-6.2-sol`, openai-codex →
`claude-bridge/claude-opus-5-5`), then switches back. Limits are recorded from main-session errors and from subagent
launch results only; `status`/`interrupt`/`resume` results quote old runs' errors and are ignored, and those calls get no
failover rewrite (2026-12-17: a status check on a dead worker put Claude on an 11-hour false cooldown).

## Retired models and prefix trace (2026-12-14)
- Removed ISTA 27B (`ista-qwen38-27b-gsq-rco-iq3-xxs-65k-mtp`) and both Gemma 4 26B heretic profiles
  (`gemma4-26b-vision-tagger`, `gemma4-26b-agent`) from `models.json`, `settings.json` compaction overrides,
  `model-prefs.json`, `extensions/model-picker.ts` and `~/LLM/llama-swap/config.yaml`. Model files on disk are untouched.
- `extensions/prefix-trace.ts` (2026-12-13): observe-only, logs hashes (no prompt text) of each Qwen4 request's
  system prompt, tools and messages, and where the prompt first differs from the previous request, to find
  prefix-cache breaks. Output `prefix-trace/YYYY-MM-DD.jsonl`; off with `PI_PREFIX_TRACE=0` or delete the file.
- Backup copies from the mode fix and model removal (15 `*.pre-*`/`*.bak*` files) archived in
  `~/LLM/backups/pre-copies-archive-20261214.tar.gz`, then deleted.

## Lead harness gate: workflow block (2026-12-14)
`extensions/delegation-nudge.ts` now blocks, in harness scope, a `subagent` call with `workflow` and no `action`:
workflow children run in-process with no per-child proof. status/resume still pass, labelled unverified.
Process and evidence: `lead/harness-reliability-cycle.md` (G1). Open gaps: `schedule.create` with a workflow,
untrimmed `action` values, async completion, resume of retained runs, authorized index writes under a checked
exception. Tests: `node --test extensions/harness-gate.test.mjs`.

## Token diet (2026-12-08)
Audit of 124 sessions (45.5M chars of tool output): `read` 31%, `bash` 28% (a quarter of it `cat`/`sed -n`/`head` file dumps), `write` 10.5% (hashline auto-read echoed the whole file after each write).
- `~/.config/pi-hashline-edit-pro/config.json`: `autoRead: false`. A `write` result is now one line; post-edit diffs are also off. Stale-anchor errors still return the current range. Re-enable in `/hashline-config`.
- `extensions/bash-read-nudge.ts` (test: `node --test extensions/bash-read-nudge.test.mjs`): refuses a plain single-file `cat`, `sed -n 'A,Bp'` or `head` in bash and gives the equivalent `read` call. Pipes, chains, `tail` and multi-file commands pass. Bypass: `READ_OK=1 ` prefix.
- `APPEND_SYSTEM.md`: headings first (`rg -n '^#'`) for Markdown over ~300 lines; use `read`, not bash dumps.
- Live check (Haiku via bridge): hook fired; write result 51 chars; model chose `read` with offset/limit.
- TokenScalpel reviewed and not adopted: AGPL-3.0, regex outliner, duplicates pi-lens `read_symbol`/`module_report`; exact command re-runs were 0.8% of bash output here.

### Follow-up (2026-12-08, later)
- Skills hidden in pi (0–2 real reads in 312 sessions): ~/.agents/skills code-review, codebase-design, domain-modeling, handoff, implement, pr, prototype, tdd; pi-lens package skills (`"skills": []`). Skills block 9.1K → 6.0K chars. Re-enable by removing the `-path` entry in settings.json `skills`.
- `npm:@agent-sh/computer-use-linux@0.7.59` pinned → no registry check at start. Bump by hand.
- 57 `*.pre-*` copies archived in harness-git 3a6b1f1, then deleted. Recover: `git --git-dir=~/.harness-config.git show 3a6b1f1:.pi/agent/<file>`.
- STE_STYLE.md + bin/ste-check.py deleted. Extension model-facing text (delegation-nudge, bash-read-nudge, local-gpu-guard, model-picker, plain-english) → caveman + causal chains. plain-english still tells the rewriter to output normal sentences.

## Subagent deadlines and lead image reads (2026-12-12)
- Run deadline default: `extensions/subagent/config.json` `timeoutMs` 1800000 → 3600000 (1 h). Qwen tasks ran out at 30 min.
- pi-subagents shows the model a slim schema: `timeoutMs` appears only inside the `options` description, and unknown top-level fields are dropped silently. The lead wrote `timeout: 5400` (seconds, as `bash`/`then_run` take it), so every run got the default. `extensions/delegation-nudge.ts` now refuses a subagent call with any deadline-like top-level field other than `timeoutMs`/`maxRuntimeMs`/`toolTimeoutMs`/`checkpointBeforeDeadlineMs`, and gives the `timeoutMs` value. This applies gated or not, in children too.
- Lead gate: image files (png/jpg/webp/gif) under `/tmp` are free reads, so the lead can check visual-qa crops itself. Other `/tmp` files still cost read budget. Test: `node --test extensions/delegation-nudge.test.mjs`.

## Publishing to pi-munchkin (2026-12-14)
harness-git has no remote. The public repo `github.com:AlbertJW/pi-munchkin` `main` is a separate, sanitized history:
each local master commit is replayed there as its own commit ending "Sanitized copy of harness master <sha8>.".
`bin/pm-push.sh` does the replay (dry run by default; `--push` to publish, fast-forward only). It applies the
standing substitutions from `scratch/security-policy.md` (home path → `~`, session slug → `home-user`, LAN prefix →
`192.0.2.`; the prefix itself is in the untracked `scratch/pm-push.conf`), checks each replayed tree against the
sanitized local tree, and stops on leftover private literals, secret-like strings or other author metadata.
The AGENTS.md security-hygiene-check still applies for the contextual review. GitHub backup before the 2026-12-14
branch review: `~/LLM/backups/pi-munchkin-mirror-20261214.git`.

## Lead gate tuning and stable tool declarations (2026-12-15)
- Tool declarations stay stable across runs: the `web_enable`/`tool_search` activation loaders remain
  active but are hidden from model requests via `prepareLoadout` hidden declarations. This removes
  mid-session tool churn and preserves `/direct` tool visibility. Regression:
  `extensions/delegation-nudge-prefix-regress.test.mjs`; wired check: `node --test extensions/*.test.mjs`.
- Lead gate: the outside-roots read budget now defaults to **5** (`PI_LEAD_GATE_READS` overrides it).
  A pathless anchored edit reuses the last lead note the Lead read or wrote in that session; writes
  remain restricted to `~/.pi/agent/lead/`. The execution gate and explicit `/direct` authorization
  are unchanged.
- `subagent`: foreground `worker` launches are refused (use `async: true`; foreground children do
  not load parent extensions); unsupported `acceptance` keys (`checks`, `scope`, …) are rejected
  before dispatch. Tests: `node --test extensions/delegation-nudge.test.mjs`.
- `model-picker.ts`: an expired provider login now triggers the configured failover with a
  sign-in notice instead of stopping the session. `pm-push.sh` scans added lines for additional
  GitHub/Slack token shapes, JWTs and private IP ranges.

## Auto mode (`/auto`) (2026-12-15)

**Use it.** `/auto [task] [--until HH:MM] [--max-turns N]` switches auto mode on in the current session; `/auto status` shows phase, elapsed time and turns; `/auto off` (or any message you type) switches it off at once. With no task argument it continues the task already in the session (named from the session if set). The footer shows `AUTO · <minutes> · <turns>` while it is on. A fresh Pi session (or `/reload`) is needed to load the extension after applying it.

**Task file.** The first auto turn asks the Lead to write `~/.pi/agent/lead/<task-slug>.md`:
- `## Goal`, `## Plan`, `## Decisions`, `## Held`, and `## Next action` (always the last section).
- `## Done-when` holds the runnable check: either a fenced shell command (optionally preceded by `cwd: /absolute/path`), or a file check such as `file: /absolute/path must contain "text"` (or a fenced block after `file: /absolute/path must contain:`). "Looks good" is not a check.
The extension hashes the done-check. Later changes are allowed, logged in `## Auto run`, and flagged when they make the check easier to pass.

**While it is on.**
- A `before_agent_start` addendum gives full authority to decide, says never to end a turn on a question or offer, records the decisions in the task file, and lists the exact AGENTS.md/APPEND_SYSTEM.md rules it suspends (ask-before, commit/push authorization for local commits, real-model authorization, no-automatic-retry, and the user's exact-diff approval step). The harness lead gate's automated replay and quality-reviewer checks, the desktop-input and local-gpu guards, secret hygiene and "do not overwrite/stage unrelated work" stay in force.
- A pure detector (`extensions/auto-mode/detector.ts`) classifies the final assistant message as ask / offer / non-ask, ignoring fenced code and blockquotes. On settle, an ask/offer gets `Auto mode: decide yourself, log the decision, continue.`; anything else gets `Continue from ## Next action in lead/<task>.md.` It runs on `agent_settled` (the final idle boundary in current Pi; `agent_end` can still be followed by auto-retry, compaction or queued work), is skipped while a subagent wake reservation, queued message, or an active async worker launch is pending, and never sends twice for the same run. A worker wake decrements the active-worker count; launches older than 2 h are treated as stale.
- `ask_user_question` calls are answered in a `tool_call` hook: the `(Recommended)` option if present, else the first option; the reason reaches the model as the blocked tool result and is logged under `## Decisions`.
- Model errors are recovered by mode: cloud plan/quota waits until the earliest reset in `model-picker-cooldown.json` and then resumes on the original model; local waits 1/2/5/10 min, health-checks `http://127.0.0.1:8080/health`, and restarts the `llama-swap-router` user service after two failed waits; mac waits with backoff up to 30 min and notifies; network drops and zero-usage aborts wait 1/5/15 min. An expired login notifies and stops the run. Recovery also applies while finishing, QA/review and oracle step-back are pending; after the wait at most one phase-appropriate prompt is sent (review, oracle or continue), not a duplicate review request.
- Stuck signals: the same step failing with 3 different approaches, the same normalised error signature 3 times, or 90 minutes with no newly passing check, new lead evidence file or tracked-file change. The first and second signals each step back through a fresh-context `oracle` subagent that reads only the task file and its evidence; the third goes to finishing as stuck. `--until` and `--max-turns` also go straight to finishing. A turn is one assistant response (`turn_end`); `--max-turns` counts those.

- Loop guards (added 2026-12-16 after a finished run looped 133 times on "Continue from ## Next action"): the work phase ends as `needs you` (report and push as usual) when the reply contains a line `AUTO-STOP: <why>` (the addendum tells the Lead to use it instead of repeating "no-op"/"stop"); after 3 tool-less runs in a row with the same (digit/hash-normalised) or empty reply, or 5 tool-less runs in a row; after 6 continue prompts inside 60 s; after `PI_AUTO_MAX_CONTINUES` continue prompts (default 200; separate from `--max-turns`, which counts model turns); or when the done-check exits 127 (command not found) twice in a row (the first time the Lead is told to use absolute tool paths). Done-check and QA commands run with the per-user toolchain dirs that exist (`~/.cargo/bin`, `~/.local/bin`, `~/bin`, `~/go/bin`, `~/.bun/bin`, `~/.deno/bin`, `~/.npm-global/bin`, `/usr/local/go/bin`) prepended to PATH, since pi-web and launchers do not inherit them. The progress signature ignores `## Decisions`, `## Held` and `## Auto run` and the task file's own mtime, so the harness's own logging never resets the stuck timer; a repeated ask/offer decision bullet is logged once.
**Guards.**
- Self-preservation blocks: loading or stopping a local model through llama-swap while the run depends on a local model; killing pi or its process tree; reboot/shutdown/logout/suspend; editing or disabling the auto-mode files; writing `model-modes.json`, `settings.json`, `model-prefs.json` or `profiles/` (the Lead cannot type `/local`, `/mac`, `/cloud` or `/model`, and these file edits could change the run's model or subagent mapping under it).
- Held actions (blocked, exact command queued under `## Held`): `git push`, `harness-git push`, `pm-push.sh --push`; `gh` PR create/merge/comment/review, issue create/comment, release and repo writes; `npm`/`pnpm`/`yarn publish`, `twine upload`, `docker`/`podman push`, `cargo publish`; and MCP/tool names containing send, reply, forward, publish, share or post. Local commits are allowed. Shell guards cover `bash`, `bg_run`, and the fused `then_run.command` on write/edit. A write/edit whose fused `then_run` is blocked is refused before its checkpoint, auto-trash or touched-file record. Guard matching parses actual command invocations after common wrappers (`env`, `sudo`, `command`, `bash -c`, `xargs`, `timeout`, etc.), uses the real git/gh subcommands (so `git commit -m "push the fix"` is not held, while `git -C dir push` and `gh -R repo pr create` are), matches self-preservation against real invocations rather than prose, resolves symlinks for protected paths, and tracks `cd` for later relative write targets.
- QA command guards: done-check commands and touched projects' test commands are checked with the same held-action, self-preservation and protected-path policies before execution. For `npm`/`pnpm`/`yarn` tests the `pretest`/`test`/`posttest` scripts (and scripts they invoke via `npm run`) are inspected; for `make test` the test recipe is inspected. A blocked command is never executed, is reported as a QA failure, and a held one is recorded under ## Held. This is still static inspection: arbitrary code inside a test program is not sandboxed, so project test code remains trusted input.
- Child/worker guards: background subagent sessions of an active auto run detect the parent session (`PI_SUBAGENT_PARENT_SESSION`) and its marker in `~/.pi/agent/auto-mode/runs/`, then run guard-only mode (held actions, self-preservation, protected paths, checkpoints, auto-trash, touched files). Their held actions, checkpoints and touched files go to a JSONL ledger that the parent merges into QA and the report; held events carry the child session id. When the parent finishes, stops or shuts down, it clears its marker and that run's ledger (a guard-only child never clears its parent's ledger).
- Checkpoints: before the first write in each turn, every git repo the turn touches is snapshotted to `refs/auto/<session>/<n>` through a temporary `GIT_INDEX_FILE` (`read-tree HEAD` or `read-tree --empty` for an unborn HEAD, add changed + untracked or explicit write paths, `write-tree`, `commit-tree`, `update-ref`). The working tree and real index are untouched. On harness-git ($HOME work tree) only tracked changes and the files being written are added — never `add -A`.
- Auto-trash: before a write/replace/insert, or a bash `rm`/`mv`/`cp`/redirect/`tee`/`sed -i`, a file outside git or untracked is copied to `~/.pi/agent/auto-trash/<session>/<its absolute path>`. Tracked files are recoverable from git/checkpoints.
- Subagent calls are pinned for the run: `/local` and `/mac` pin every target to the session model (same logic as `model-modes.ts`); cloud sessions fill the `subagents` mapping snapshotted at `/auto` start into targets that name no model, and keep a model the call names (the Lead's explicit choice or model-picker's plan-limit failover).

**Finishing (always, whether done or stuck).**
1. The extension runs the done-check in the working tree and in a clean detached git worktree at a snapshot of the final state (a temp index including changed and untracked files, with only touched harness files for harness-git; an unborn HEAD is snapshotted from an empty tree). When there is no git repo it runs the same check twice and says so. A done-check command with no `cwd` runs once in each place, not twice in the clean worktree.
2. It runs each touched project's own test command (from `package.json`, `Makefile`, `AGENTS.md` or `CLAUDE.md`), including touched projects that are not git repositories (project root found by walking up to the test-command marker); touching the harness also runs `node --test extensions/*.test.mjs`. If no test command is found, that project is marked skipped.
3. QA output, done-check history, decisions, held actions, checkpoints and a diff since the first checkpoint are saved as `lead/<task-slug>-qa.md` and `lead/<task-slug>-diff.patch`. The Lead is then told to launch one fresh `quality-reviewer` subagent (read-only, no shell, `async: false` — blocking) on those files and return `Review verdict: PASS`, `FIX` or `FAIL` as the very first line. The extension blocks a non-blocking review/oracle launch with a reason so it can capture the result in that turn; oracle step-backs likewise require `async: false`. A failed (`isError`) review/oracle result is ignored and retried by the existing state machine rather than consumed as a verdict or advice. pi-subagents truncates long inline results and appends `Output saved to: <path>` or `Full output: <path>`; auto mode reads only the last such reference when it resolves inside the pi-subagents artifact roots (temp, session or project artifacts) and is a regular file under 4 MB. A review text with conflicting verdict mentions is treated as having no usable verdict.
4. `FIX` gives the Lead up to 2 fix rounds and reruns steps 1–3; `FAIL` or exhausted fixes ends as `needs you`.
5. Outcomes: `done` (done-check passed twice, regression green, review PASS), `done with notes` (same but minor findings or an easier done-check), `stuck` (work phase ended stuck), `needs you` (review FAIL, fixes exhausted or QA not met).
6. `## Auto run` is inserted before `## Next action` in the task file with the outcome, QA/review, time, turns, task-file decisions, auto events, done-check changes, checkpoint refs and held commands. A phone push reuses pi-web's `web-push.json` VAPID keys/subscriptions and the `web-push` package under `~/.npm/_npx`; it falls back to `notify-send`.

**Files and checks.**
- `extensions/auto-mode.ts` (command, state machine, prompts, QA/review/report)
- `extensions/auto-mode/detector.ts`, `task.ts`, `guards.ts`, `recovery.ts`, `push.ts`
- Tests: `extensions/auto-mode.test.mjs`, `extensions/auto-mode/{detector,task,guards,recovery,push}.test.mjs`
- Detector replay: `lead/auto-mode-analysis/labels.jsonl` (281 hand-labelled final messages, 112 asks/169 non-asks) + `replay.mjs` (100% recall, 0% FP, 55/55 commit/apply/restart/push asks caught).
- `node --test extensions/auto-mode.test.mjs extensions/auto-mode/*.test.mjs` → 76 pass; full check includes both globs: `node --test extensions/*.test.mjs extensions/auto-mode/*.test.mjs`. Lead task-note writes under `lead/` do not trigger the harness regression suite; worker-touched projects are taken from the shared ledger.
- Limits: bash guards are heuristics and can be bypassed by scripts/`python -c`; they catch mistakes, not a determined agent. The quality-reviewer is launched by the Lead in response to the extension's finishing prompt (the extension records its verdict); in `/local` and `/mac` it runs on the same model as the Lead. A live Pi run is still the first-run check for this build.
