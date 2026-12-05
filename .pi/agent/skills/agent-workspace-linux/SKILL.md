---
name: agent-workspace-linux
description: "Use when a task needs a hidden Linux desktop that runs in the background, or a browser that the workspace owns. Examples: QA of GUI apps, web and browser automation, automation of online purchases, observation of apps, or cleanup of old workspaces. Routes the agent-workspace-linux MCP tools when they are necessary. Does NOT apply to control of the host desktop or host Chrome, general MCP setup, or edits of only code or files."
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: missing keyring -->

# agent-workspace-linux

Operate a Linux desktop that the agent owns, and a browser that the workspace owns, in the background. Use the `agent-workspace-linux` MCP server.
The workspace runs apps, browser automation, screenshots, the clipboard and input in its own hidden display.
It does not use the real desktop, the focus or the host Chrome of the user.

**Caution: the workspace is not a sandbox.**
- Apps that you start there run as the user. They have the files, network, keyring and SSH agent of the user.
- A `git push`, a sent message, or a file that you delete from a workspace terminal is real.
- Be as careful as on the machine of the user.
- Start Chrome through `workspace_open_browser` or with `--user-data-dir`. A plain launch goes to the browser that the user has open, and the workspace refuses it.

This skill is the small entry point. The MCP gives many tools.
- In Pi, each tool name has the prefix `mcp__workspace__`. For example, `workspace_status` is `mcp__workspace__workspace_status`. The tools are behind `tool_search`.
- A subagent that uses these tools must run with `async: true`. A foreground child does not load MCP tools.
- Do not load, list or paste all the tools at the start.
- Select tools by phase. Ask the host to load only the tool schemas for the next action.

## Important limits

### Use the Codex for Linux feature page for setup

In Codex for Linux, the **Agent Workspaces** page controls the setup of the Agent Workspace. It controls these items:
- the binary path;
- the permission rules that the page writes, and changes to the permission file;
- Reconnect and Smoke test;
- the creation of profiles;
- the start and stop of workspaces, and the launch of the viewer.

For the usual Codex for Linux setup, do not send users to general MCP settings, general configuration pages, or `~/.codex/config.toml`.

Use this section only if the host is Codex for Linux. The task must also be one of these:
- setup;
- changes to permissions;
- reconnect or restart;
- the workspace tools are not available.

### Load the tools step by step

- The installer that comes with the skill installs the skill first.
- `./install.sh` installs this skill under `~/.codex/skills` by default.
- It does not change the general Codex MCP config if the user does not select `--codex-configure` or `--permissions` explicitly.
- For a migration only, `./install.sh --clean-codex-config` removes old general Codex MCP entries from older installations. After this, restart or reconnect Codex.

Use this section only if the user asks one of these questions:
- How do I install or register the backend?
- Why must the tools not load at startup?

### Do not use the host desktop

Use this skill only for the hidden workspace.
For these items, use the applicable host desktop tool or browser tool:
- the real Linux desktop of the user;
- the real Chrome profile and open tabs;
- the host focus, mouse or keyboard.

Use this section only if the requested action can run in the workspace.
That is, in the workspace display or in the browser that the workspace owns.

## When to use

- QA of GUI apps on a desktop that you do not keep.
- Browser automation, web automation, or automation of online purchases. It must not take control of the host Chrome.
- Observation of workspace windows, logs, events, screenshots or artifacts.
- Cleanup of old agent workspaces, or of workspaces that have no owner.

Use this skill only if the task needs a real GUI app or browser.
The app or browser must run off the screen of the user.
For edits of only code, shell or files, do not start a workspace.

## Permission model

- **Default:** no MCP limit is configured, and the host or client controls approvals.
  - Before the first action that changes something, call `mcp_permissions` one time. Make sure that it shows `configured=false`.
- **App allowlist:** `--permissions PATH` or `AGENT_WORKSPACE_PERMISSIONS` sets the programs that agents can start, for the life of that MCP process.
  - Only a change to the config makes the list larger. Then restart or reconnect the backend from the setup page that owns it.
- **Action marks:** `mcp_action_catalog` marks each tool as read-only, write, destructive or open-world.
  - Ask the user before a destructive or open-world action that the user did not ask for.
- **Live control:** the states read-only, paused and active of `mcp_control_state` are a runtime control. They are not the boundary that has authority.
- **Actions in the real world:** checkout, purchases, account changes and messages need the explicit approval of the user.
  - Keep the draft separate from the final action.

Use this section only before one of these actions:
- start a workspace or open a profile;
- launch or run an app;
- send input;
- act on an external account or site.

## Phase router

Always find your position before you change something.

| Phase | Load only these tools |
| --- | --- |
| Orient | `mcp_agent_context`, `mcp_session_brief`, `mcp_task_plan`, `mcp_permissions`, `mcp_action_catalog`, `workspace_doctor`, `workspace_list`, `workspace_status` |
| Profiles | `profile_list`, `profile_get`, `profile_template`, `profile_put`, `profile_check` |
| Start | `workspace_start`, `workspace_open_profile` |
| Observe | `workspace_observe`, `workspace_screenshot`, `workspace_list_windows`, `workspace_active_window`, `workspace_read_app_log`, `workspace_events` |
| Act | `workspace_launch_app`, `workspace_run_app`, `workspace_click`, `workspace_type_text`, `workspace_key`, `workspace_paste_text`, `workspace_focus_window`, `workspace_close_window` |
| Browser | `workspace_open_browser`, `workspace_browser_targets`, `workspace_browser_snapshot`, `workspace_browser_navigate`, `workspace_browser_search_results`, `workspace_browser_click` |
| Viewer/control | `mcp_control_state`, `mcp_control_update`, `workspace_open_viewer`, `workspace_list_viewers`, `workspace_close_viewer` |
| Teardown | `workspace_stop`, `workspace_kill_app`, `workspace_cleanup_stale` |

Load a tool only if the current phase needs it. Do not load schemas for later phases until the plan gets to them.

## Safe workflow

1. **Orient:** call `mcp_agent_context` or `mcp_session_brief`. Then use `mcp_task_plan` for the intent: app QA, browser, observation or cleanup.
2. **Examine the permissions:** call `mcp_permissions` before you change something.
3. **Start:** use `workspace_start` with `ack_hidden_workspace=true` and a clear `purpose`. Or use `workspace_open_profile` for a saved profile.
4. **Observe:** before you send input, use `workspace_observe`, or a specific screenshot, window, log or event tool.
5. **Act:** launch apps, run commands, and click, type, paste or press keys only in the workspace.
6. **Stop:** use `workspace_stop` when you finish. Use `workspace_cleanup_stale` for runtimes that have no owner.

Before each step, make sure that its precondition is visible in the result of the last tool call.
The precondition can be the workspace ID, the app ID, the target window, the browser target, or the approval of the user.

### Sessions

The workspace supports these sessions:
- X11 (`Xvfb` + Openbox);
- i3 on a private Xvfb;
- native Wayland sessions on KWin, GNOME, Hyprland and COSMIC.

How to select a session:
- MCP callers pass `session: {"backend":"<name>"}` with one of `x11`, `kwin`, `gnome`, `i3`, `hyprland` or `cosmic`.
- On the native Wayland backends, they can add `"scale":1.5` for 150 % output scale.
- The CLI commands start and open-profile accept the same names with `--session NAME --scale 1.5`.
- Explicit MCP input has priority over the session of the profile. If you give neither, the pinned X11 default applies.
- The workspace refuses session names that it does not support.

Requirements and behavior of each backend:
- **KWin:** needs version 6.6 or newer, kwin-common, kscreen-doctor, wl-clipboard, and a DRM render node that it can open.
  It runs directly, without a parent Xvfb. It is not a full Plasma shell.
- **GNOME:** runs GNOME Shell 50 or 51 with a private headless output and software render.
  Mutter accepts only the scales that the selected output mode supports.
- **Hyprland:** uses a private KWin renderer and supports fractional output scales. See [the Hyprland backend guide](../../docs/hyprland.md).
- **COSMIC:** runs `cosmic-comp` under a private Weston parent that uses only software. See [the COSMIC guide](../../docs/native-cosmic.md) for its compositor and XWayland dependencies.
- **i3:** select it with `session: {"backend":"i3"}` or `--session i3`.
  - It uses scale 1. It needs `i3-wm` and the X11 dependencies, which include the ImageMagick `import` command.
  - It has no launcher bindings and no startup commands.
  - Move and resize make the target window float. Minimize uses the scratchpad. Show puts the window back on the current workspace.
- On each backend, pointer and window coordinates use screenshot pixels.

## Browser tasks

Use the browser that the workspace owns, through its loopback DevTools endpoint.
1. Start with `workspace_open_browser`.
2. Find pages with `workspace_browser_targets`.
3. Read with `workspace_browser_snapshot` or `workspace_browser_search_results`.
4. Navigate or click with the browser tools.

The browser tools need a Chrome that started with `--user-data-dir` and loopback DevTools.
Always get it from `workspace_open_browser` (MCP) or `workspace open-browser` (CLI). Do not write your own `workspace_launch_app` argv.

If you connect your own CDP or WebSocket client to that endpoint, do not send the `Origin` header.
For example, with `websocket-client`, use `suppress_origin=True`.
The DevTools port changes each time. Thus, nobody can add it to the origin allow-list of Chrome before the start. Chrome refuses a handshake with an `Origin` header with `403 Forbidden`.

After `workspace_browser_navigate` or `workspace_browser_click`, read `page.url` / `page.title` for the state after the action.
The tool updates `target.*` to agree. If the update fails, the response contains a warning that the data can be old.
Before you use `target` as proof, examine `warnings`.

Use this section only if the task is web or browser automation that can run in the workspace.
Do not connect to the host Chrome, Playwright, or Computer Use as a shortcut.

## Do NOT

- Do not put all MCP tools into the agent context at startup.
- Do not send users to general MCP or configuration pages for the Agent Workspace setup of Codex for Linux.
- Do not start a workspace without `ack_hidden_workspace=true` and a `purpose`.
- Do not send input to the real desktop of the user, and do not take screenshots of it.
- Do not do purchases, checkout, account changes or sends without the explicit approval of the user.
- Do not leave workspaces that run after the task.

## Example sequence

Task: "QA the settings dialog of myapp."

1. Call `mcp_agent_context`, and `mcp_task_plan` for app QA.
2. Call `mcp_permissions` to see the active boundary.
3. Call `workspace_start` with `ack_hidden_workspace=true` and the purpose `"QA myapp settings"`.
4. Call `workspace_launch_app` with the app command.
5. Call `workspace_observe` to find the window.
6. Use `workspace_click` / `workspace_type_text` to test Settings.
7. Use `workspace_screenshot` and `workspace_read_app_log` for evidence.
8. Call `workspace_stop`.

## Constraints

- Keep activation quiet. Use this skill only for GUI or browser work in the background.
- Keep the context small. The frontmatter loads by default. The body loads when the skill activates. Tool schemas load when they are necessary.
- Do not add `allowed-tools`. This is intentional: different hosts give MCP tools different namespaces, and the skill routes all the tools step by step.
- When you change this file, validate it with `agnix --target generic|claude-code|cursor|codex|kiro`.
