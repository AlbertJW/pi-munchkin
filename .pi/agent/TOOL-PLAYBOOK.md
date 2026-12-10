# Operator tool playbook (load only the relevant section)

## Code and files

- At a project root: use `project_report` → `module_report` → `read_symbol`/`read_enclosing` when available. At `$HOME` or with no index, use explicit paths + bounded `read`/`rg`. `symbol_search` for identifiers; AST/ref navigation via `pi_lens_activate_tools` where needed.
- Use `read` with an offset/limit for file content; the plain-shell-dump nudge refuses common equivalents. For long Markdown, search headings and read the relevant section. `lens_diagnostics` is useful if available and populated, not proof that tests passed.
- Anchored edits: exact current refs as served, never hand-invent refs; use `replace`/`insert` where offered, `undo_last_change` to revert your last anchored edit. Use `write` for a new file or full replacement. Use a fused `then_run` only when the mode and tool permit that command; Lead delegates shell checks. Re-read only when correctness or fresh anchors requires it.

## Web and MCP

- `web_enable` once if the web tools are deferred. Search a few distinct angles; fetch original sources; use `source_check` for disputed/decision-critical claims. `get_search_content` + `findText` limits a long page. Search summaries are not proof.
- Private SearXNG/LAN providers only. Try a local crawler for JS/cookies when useful; if a service is down, report it. Explicit anti-bot failure → alternate source, no repeated fetch. Use provider bangs where available (`!hf`, `!arxiv`, `!github`, `!st`, `!npm`, `!dh`, `!se`); PyPI fallback: `https://pypi.org/pypi/<pkg>/json`.
- Discover MCP tools only for relevant systems (`godot`, `pob`, `audacity`, `blender`, `workspace`). Respect Godot/PoB read-only contracts. Foreground children do not load ambient MCP providers; use an authorized background child when needed.

## Desktop, workspace, and Chrome

- A desktop capture can open a consent portal you cannot see or accept. If it waits, tell the user; do not retry or bypass consent. Prefer `get_app_state` without screenshots and AT-SPI actions; capture pixels only when necessary. Avoid raising an already front window.
- User Chrome: `chrome_*` only after `/chrome authorize`. Missing tools → tell user; `/chrome doctor` can diagnose. Verify the same `targetId` after navigation; inspect collapsed lists before claiming completeness. Background mode may block tab activation; use the target or ask. Do not send desktop input to Chrome or move the user's tabs.
- Desktop coordinate input (not Chrome): when the authorized action needs it, use the host's `ptr` tool. Match the coordinate space (`--window` for window-relative captured coordinates). Verify the result of one uncertain action before the next. Only batch a known, verified sequence; AT-SPI is preferable for normal app actions.
- Shell input tools (`ydotool`, `wtype`, `xdotool`) on the real desktop are blocked: a stuck key once locked the user's keyboard. Live GUI check of an app → hidden workspace, or hand the steps to the user; never brief a worker to drive the real desktop.
- Private GUI work: see `agent-workspace-linux` for the Xvfb workspace, input proof, and cleanup. It is not a sandbox. Finish visual checks with `visual-qa`.

## Jobs and configuration

- Bound long commands; use a managed background job, track the ID, and collect evidence before claiming completion. Prefer `nice -n 19` and relevant resource limits for heavy work. `pgrep -af` shows full args; truncated process names can mislead. Stop only your own jobs.
- `harness-git` tracks operator settings and prompts with `$HOME` as worktree. `harness-git log -p -- <file>` locates rollback evidence. Don't stash/revert/commit user work unasked. Load applied tool/config changes in a fresh Pi session.
- For user-requested Pi scheduling, read the installed pi-subagents missions docs; agree task, project, and time in Europe/London. Pi schedules depend on a running session. `/eli5` and `/light` are user-invoked. After a verified long milestone, `/blackhole` is the user's choice, not an automatic action.
