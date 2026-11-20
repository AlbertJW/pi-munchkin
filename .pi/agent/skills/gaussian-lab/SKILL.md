---
name: gaussian-lab
description: Operate the local procedural Gaussian-splat scene lab in ~/gaussian-agent-lab. Start the viewer, make or edit a version-2 scene, render it, and prove the result with the acceptance gates. Use when a task is about that project, its windmill acceptance run, the generation or edit of splat scenes, or its frame, motion or roundtrip gates.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: framing ; ste-ok: missing -->

# Gaussian lab loop

Project: `~/gaussian-agent-lab`. It contains these parts:
- procedural Gaussian splats;
- a version-2 scene format that you can edit;
- a local LLM agent that writes scenes through a tool bridge;
- deterministic acceptance gates.

The project does not train models, does not use diffusion, and does not install packages.

The project has two different parts. Keep them separate in your work and in your reports:
- **The renderer and viewer:** `index.html` and `src/resident.mjs`, operated in a browser.
- **The agent and gates:** `agent/` (bridge, driver, acceptance), `benchmarks/` (evidence), and `tests/`.

## Quick start

```sh
cd ~/gaussian-agent-lab
npm start                                  # viewer + tool bridge on http://127.0.0.1:8780
npm test                                   # 55 tests, no browser, no inference
npm run verify                             # tests + live browser checks (needs --endpoint)
node benchmarks/verify.mjs --endpoint http://127.0.0.1:$DEVTOOLS   # core, ~27 s, no inference
node benchmarks/verify.mjs --suite full --endpoint ... --agent      # + heavy checks, + LLM run (minutes)
```

- `npm start` is a server that runs for a long time. Start it with `bg_run`. Do not start it with a `bash` call that waits.
- It binds only to loopback. `GAUSSIAN_PORT` changes the port. The value `0` selects a free port, and the server writes the real port to stdout.
- `verify` starts its **own** bridge on a free port for live checks. Thus, a viewer that the human has open cannot stop it. To use `http://127.0.0.1:8780` again, pass `--shared`.
- A run with `GAUSSIAN_DEVTOOLS` set also **opens its own viewer** (`agent/viewer.mjs` → `ensureViewer`) and closes it after the run. Thus, nobody must leave a viewer open. `benchmarks/viewer-check.mjs` proves this path.

The DevTools endpoint comes from a browser that the harness owns. Do not use the Chrome of the human.
See the `agent-workspace-linux` skill. Use `workspace_open_browser`, then read the endpoint of the target.
Or use `benchmarks/chrome-workspace.sh`. It sets NVIDIA ANGLE/Vulkan flags, because the default Xvfb Chrome has no WebGL2.

## The loop

1. **Start the bridge.** Run `npm start`, or let `verify`/`demo` start a bridge on a free port.
2. **Start the viewer.**
   - `ensureViewer()` opens a page for the bridge. It waits for `Agent bridge ready` *and* for more than five rendered frames.
   - It returns a handle. Its `close()` removes only the items that it created.
   - Pages are tracked for each CDP connection. A second call while a page is open fails and names the lease that it would break. It does not take the first page.
3. **Load a scene.**
   - The human clicks *Load animated windmill* in the viewer, or
   - the agent writes a scene with `scene_replace` (version-2 format, with `expectedVersion` from `scene_get`).
4. **Measure.** Use `render_stats` for deterministic frame data. Use `render_capture` for pixels.
5. **Run the gates, then repair one time.**
   - The gates are in `agent/acceptance.mjs` (`evaluateWindmill`, `evaluateFraming`, `evaluateRoofEdit`) and `agent/acceptance-run.mjs` (`verifyMotion`, `verifyRoundtrip`).
   - If the task, framing or motion gate fails, the driver uses **one** repair turn on the same agent. It quotes the gate that failed and its measured numbers (`repairPrompt`). Only after that does it stop the run.
   - `results.repair` records the errors before and after, the duration, if the model changed something, and if the result converged.
6. **Report.**
   - The evidence is in `outputs/agent/run-*/results.json`, `outputs/agent-captures/*.png|json` and `outputs/acceptance/*`.
   - Give the paths. Do not use adjectives as evidence.

## Gates, and what each gate proves

| Gate | Proves | Fails if it finds |
| --- | --- | --- |
| task | 10–14 objects, 20 000–40 000 splats in total (no minimum for each object), windmill hierarchy, `playing:true`, thin box ground, red first roof | missing IDs, wrong parent, zero rotor speed, blue roof |
| framing | the structure fills ≥0.4 of the frame width **or** height; each structural object is ≥90 % inside the frame | a small subject, a hidden object, a cut roof, a missing measurement |
| motion | the blades move >0.2 % of the frame between two `render_stats` reads; the tower, roof and ground move <1e-6 | a rotor that does not move, movement of the full scene |
| roundtrip | `scene_export` → `scene_replace` → `scene_get` gives identical content | a different export, a different reload, an artifact that it cannot read |
| edit | exactly one `object_update` on `roof`, no `scene_replace`, no other change | a hidden write, a camera change, an edit on a different object |

`acceptanceStatus()` needs **api, task, framing, edit, motion, roundtrip and visual** to pass. Thus, a run cannot certify itself.
`visual` stays `pending_review` until a human or a reviewer model gives its result.

The ground is not part of the containment check and not part of the fill. It is a base plane. A very large ground that is permitted must not cause a pass.

## Settings

| Variable / flag | Effect |
| --- | --- |
| `GAUSSIAN_MODEL` | The llama-swap profile of the agent (see `~/.pi/agent/models.json`). When it loads, a different resident model goes out of memory. |
| `GAUSSIAN_REPLACE_RESIDENT` | The model or models to unload first, separated by commas. |
| `GAUSSIAN_THINKING` | `off` keeps generation fast. Some profiles accept only `xhigh`. |
| `GAUSSIAN_TIMEOUT_MS` | The time limit for each session (default 300000). Trials finish in 60–230 s. |
| `GAUSSIAN_PORT` | The port of the bridge. `0` selects a free port. |
| `GAUSSIAN_URL` | The bridge that the client and the benchmarks use. |
| `PLAYWRIGHT_PATH` | The Playwright installation to use (default `~/game/node_modules/playwright`). |
| `--endpoint` | The DevTools URL of the workspace Chrome for live checks. Without it, each live check is `skipped` and `verify` exits with 1. |
| `--suite core or full` | Four core live checks, or ten checks that include animation, scene, geometry, style and scale. |
| `--agent` | Also runs `agent/demo.mjs` (real inference, about 2.5 min, plus one repair turn if necessary). |
| `GAUSSIAN_DEVTOOLS` | The DevTools endpoint of the workspace. A run can then open and close its own viewer. |
| `GAUSSIAN_ALLOW_FOREIGN_VIEWER` | `1` lets `claimPage()` take a page that it did not create. It reloads the page and takes the lease. |
| `repairAttempts` | `runAcceptance({repairAttempts})`. The default is 1. `0` disables the repair turn. |

## Problems that this project already had

- **One viewer holds the lease.**
  A second tab gets `409 Another viewer owns the bridge`. This causes no damage, and the lease stops after 3 s. For this reason, live checks start their own bridge.
- **The served tool returns an artifact path, not a scene.**
  `agent/server.mjs` writes `outputs/agent-captures/*.json`. The raw bridge returns the scene in the response. Make your code accept both.
- **`-0` does not survive JSON or an identity comparison.**
  Compare scene content in a canonical form. Do not use `isDeepStrictEqual`.
- **A missing measurement is a failure.**
  Do not let `undefined` or `NaN` count as a pass. A live check that was skipped is missing evidence: `verify` exits with 1 and writes `incomplete`, not `passed`.
- **Quote the measurement of the gate, not the measurement of the renderer.**
  `render_stats.frame.fill` is the bbox of the full scene, which includes the ground (about 95 %). The framing gate measures `structureFill` (about 18 %).
  If you give the first value to a repair turn, the model thinks that the result is already correct. The turn is then lost.
- **Do not send pixels over CDP.**
  A 1000×720 RGBA read is 2.9 million numbers. Four of these reads as JSON used 49 s of a 52 s check.
  Read `readPixels` into a `Uint8Array` in the page, compare in the page, and return only counters. This gives the same evidence in 3 s.
- **Do not touch a viewer that the run does not own.**
  A viewer that a run opened is disposable. A page that a person opened is not.
  `claimPage()` refuses a page from a different owner if `GAUSSIAN_ALLOW_FOREIGN_VIEWER=1` is not set. If you reload a unit during a run, the run stops.
- **The model reads its own numbers, but it can still fail the gate.**
  Runs 3–7 all reported a fill of about 0.43 with the gate at 0.40, and they did not correct it. For this reason, the repair turn exists and `results.repair` is recorded.
- **The renders have clean geometry, but they are not beautiful.**
  The splat size is uniform, the color is flat, and there are no shadows. The gates certify the placement, not the beauty. Say this. Do not say that a scene "looks good".

## Where to change what

| Task | Files |
| --- | --- |
| scene format, validation, object primitives | `src/scene-state.mjs`, `src/procedural.mjs` |
| renderer, frame metric, shape bounds | `src/resident.mjs` |
| tool surface (operations, JSON schemas) | `src/agent-protocol.mjs`, `src/agent-bridge.mjs` |
| tool transport, artifact writes, HTTP guards | `agent/server.mjs` |
| loop and LLM connections, prompts | `agent/sdk.mjs`, `agent/client.mjs` |
| acceptance logic, gates, prompts | `agent/acceptance.mjs`, `agent/acceptance-run.mjs` |
| evidence scripts | `benchmarks/` (`verify.mjs` is the entry point) |
| written findings | `experiments/`, `research/`, `handover.md` |

After each change, run `npm test`.
If the change touches the renderer, the bridge or a gate, also run `npm run verify -- --endpoint ...`.
Report passes with the numbers. Report failed gates word for word.
