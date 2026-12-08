---
name: agent-workspace-linux
description: "Hidden Linux desktop + workspace-owned browser in background: GUI app QA, web/browser automation, app observation, stale workspace cleanup. Routes agent-workspace-linux MCP tools. NOT for host desktop, host Chrome, MCP setup, or code/file-only edits."
---

<!-- Style: caveman + causal chains (see ~/.pi/agent/AGENTS.md "Prompt style"). -->

# agent-workspace-linux

Agent-owned Linux desktop + browser, hidden display, via `workspace` MCP server. Apps, browser automation, screenshots, clipboard, input → all in own display → never touches user's real desktop, focus, or Chrome.

**Not a sandbox.**
- Apps run as user → user's files, network, keyring, SSH agent.
- `git push`, sent message, deleted file from workspace terminal = real.
- Chrome only via `workspace_open_browser` or with `--user-data-dir`. Plain launch → hits user's open browser → workspace refuses.

**Tool loading.**
- Pi names = `mcp__workspace__<tool>` (e.g. `mcp__workspace__workspace_status`), behind `tool_search`.
- Subagent using them → `async: true`. Foreground child loads no MCP tools.
- Never load/list all tools upfront → context bloat. Load only next phase's schemas.

## When

- GUI app QA on throwaway desktop.
- Browser/web automation without taking over host Chrome.
- Watching workspace windows, logs, events, screenshots, artifacts.
- Cleanup of old/orphan workspaces.

Needs real GUI app or browser off user's screen. Code/shell/file-only task → no workspace.
Real desktop, real Chrome profile/tabs, host focus/mouse/keyboard → host tools (`ptr`, `chrome_*`), not this.

## Permissions

- **Default:** no MCP limit configured → host approves. Before first changing action → `mcp_permissions` once → expect `configured=false`.
- **App allowlist:** `--permissions PATH` or `AGENT_WORKSPACE_PERMISSIONS` → allowed programs for life of MCP process. Widen only via config change → restart/reconnect backend.
- **Action marks:** `mcp_action_catalog` tags each tool read-only/write/destructive/open-world → destructive or open-world user didn't ask for → ask first.
- **Live control:** `mcp_control_state` read-only/paused/active = runtime switch, not the authority boundary.
- **Real-world actions** (checkout, purchases, account changes, messages) → explicit user approval. Draft separate from final action.

## Phases

Orient before changing anything. Load only current phase's tools.

| Phase | Tools |
| --- | --- |
| Orient | `mcp_agent_context`, `mcp_session_brief`, `mcp_task_plan`, `mcp_permissions`, `mcp_action_catalog`, `workspace_doctor`, `workspace_list`, `workspace_status` |
| Profiles | `profile_list`, `profile_get`, `profile_template`, `profile_put`, `profile_check` |
| Start | `workspace_start`, `workspace_open_profile` |
| Observe | `workspace_observe`, `workspace_screenshot`, `workspace_list_windows`, `workspace_active_window`, `workspace_read_app_log`, `workspace_events` |
| Act | `workspace_launch_app`, `workspace_run_app`, `workspace_click`, `workspace_type_text`, `workspace_key`, `workspace_paste_text`, `workspace_focus_window`, `workspace_close_window` |
| Browser | `workspace_open_browser`, `workspace_browser_targets`, `workspace_browser_snapshot`, `workspace_browser_navigate`, `workspace_browser_search_results`, `workspace_browser_click` |
| Viewer/control | `mcp_control_state`, `mcp_control_update`, `workspace_open_viewer`, `workspace_list_viewers`, `workspace_close_viewer` |
| Teardown | `workspace_stop`, `workspace_kill_app`, `workspace_cleanup_stale` |

## Flow

1. **Orient:** `mcp_agent_context` or `mcp_session_brief` → `mcp_task_plan` for intent (app QA, browser, observe, cleanup).
2. **Permissions:** `mcp_permissions` before any change.
3. **Start:** `workspace_start` + `ack_hidden_workspace=true` + clear `purpose`. Or `workspace_open_profile`.
4. **Observe:** `workspace_observe` (or screenshot/window/log/event tool) before input.
5. **Act:** launch, run, click, type, paste, keys → workspace only.
6. **Stop:** `workspace_stop` at end. Orphans → `workspace_cleanup_stale`.

Each step's precondition (workspace ID, app ID, target window, browser target, user approval) must be visible in last tool result → else don't act.

Example "QA myapp settings": `mcp_agent_context` + `mcp_task_plan` → `mcp_permissions` → `workspace_start` (ack, purpose `"QA myapp settings"`) → `workspace_launch_app` → `workspace_observe` → `workspace_click`/`workspace_type_text` → `workspace_screenshot` + `workspace_read_app_log` for evidence → `workspace_stop`.

## Sessions

- Backends: `x11` (Xvfb + Openbox, pinned default), `i3` (private Xvfb), native Wayland `kwin`, `gnome`, `hyprland`, `cosmic`.
- MCP: `session: {"backend":"<name>"}`, Wayland may add `"scale":1.5`. CLI: `--session NAME --scale 1.5`.
- Explicit MCP input > profile session > X11 default. Unknown name → refused.
- **KWin:** ≥6.6, kwin-common, kscreen-doctor, wl-clipboard, openable DRM render node. No parent Xvfb. Not full Plasma.
- **GNOME:** Shell 50/51, private headless output, software render. Mutter accepts only scales the output mode supports.
- **Hyprland:** private KWin renderer, fractional scales OK.
- **COSMIC:** `cosmic-comp` under private software-only Weston parent; needs XWayland deps.
- **i3:** scale 1; needs `i3-wm` + X11 deps incl. ImageMagick `import`. No launcher bindings, no startup commands. Move/resize → window floats. Minimize → scratchpad. Show → back on current workspace.
- All backends: pointer + window coords = screenshot pixels.

## Browser

Workspace-owned browser via loopback DevTools:
1. `workspace_open_browser` (CLI `workspace open-browser`). Never hand-roll `workspace_launch_app` argv → browser tools need `--user-data-dir` + loopback DevTools.
2. `workspace_browser_targets` → find pages.
3. `workspace_browser_snapshot` / `workspace_browser_search_results` → read.
4. Navigate/click via browser tools → then read `page.url` / `page.title` for post-action state. `target.*` update failed → `warnings` says data may be stale → check `warnings` before using `target` as proof.

Own CDP/WebSocket client → no `Origin` header (e.g. `websocket-client` `suppress_origin=True`). Why: DevTools port changes each start → can't be pre-allowlisted → Chrome answers `Origin` handshake with `403 Forbidden`.
No host Chrome, Playwright, or Computer Use shortcuts.

## Never

- All MCP tools in context at start.
- `workspace_start` without `ack_hidden_workspace=true` + `purpose`.
- Input to or screenshots of user's real desktop.
- Purchases, checkout, account changes, sends without explicit approval.
- Workspaces left running after task.
