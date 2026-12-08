---
name: gaussian-lab
description: Local procedural Gaussian-splat scene lab in ~/gaussian-agent-lab. Start viewer, make/edit version-2 scenes, render, prove with acceptance gates. Use for that project, its windmill acceptance run, splat scene generation/edits, or its frame/motion/roundtrip gates.
---

<!-- Style: caveman + causal chains (see ~/.pi/agent/AGENTS.md "Prompt style"). -->

# Gaussian lab loop

`~/gaussian-agent-lab`: procedural Gaussian splats, editable version-2 scene format, local LLM agent writing scenes through tool bridge, deterministic acceptance gates. No training, no diffusion, no package installs.

Two parts → keep separate in work + reports:
- **Renderer/viewer:** `index.html`, `src/resident.mjs`, run in browser.
- **Agent/gates:** `agent/` (bridge, driver, acceptance), `benchmarks/` (evidence), `tests/`.

## Quick start

```sh
cd ~/gaussian-agent-lab
npm start                                  # viewer + tool bridge on http://127.0.0.1:8780
npm test                                   # 55 tests, no browser, no inference
npm run verify                             # tests + live browser checks (needs --endpoint)
node benchmarks/verify.mjs --endpoint http://127.0.0.1:$DEVTOOLS   # core, ~27 s, no inference
node benchmarks/verify.mjs --suite full --endpoint ... --agent      # + heavy checks, + LLM run (minutes)
```

- `npm start` = long-running server → `bg_run`, not waiting `bash`.
- Loopback only. `GAUSSIAN_PORT` sets port; `0` → free port, real port printed to stdout.
- `verify` starts **own** bridge on free port → human's open viewer can't block it. Reuse `http://127.0.0.1:8780` → `--shared`.
- `GAUSSIAN_DEVTOOLS` set → run **opens own viewer** (`agent/viewer.mjs` → `ensureViewer`), closes after → nobody needs a viewer open. Proof: `benchmarks/viewer-check.mjs`.

DevTools endpoint = harness-owned browser, never human's Chrome → `agent-workspace-linux` skill: `workspace_open_browser` → read target endpoint. Or `benchmarks/chrome-workspace.sh` → sets NVIDIA ANGLE/Vulkan flags. Why: default Xvfb Chrome has no WebGL2.

## Loop

1. **Bridge.** `npm start`, or let `verify`/`demo` start one on free port.
2. **Viewer.** `ensureViewer()` opens page for bridge → waits for `Agent bridge ready` *and* >5 rendered frames → returns handle; `close()` removes only what it created. Pages tracked per CDP connection → second call while page open fails + names lease it would break. Never steals first page.
3. **Scene.** Human clicks *Load animated windmill*, or agent `scene_replace` (version-2, `expectedVersion` from `scene_get`).
4. **Measure.** `render_stats` = deterministic frame data. `render_capture` = pixels.
5. **Gates → one repair.** Gates: `agent/acceptance.mjs` (`evaluateWindmill`, `evaluateFraming`, `evaluateRoofEdit`), `agent/acceptance-run.mjs` (`verifyMotion`, `verifyRoundtrip`). Task/framing/motion fails → driver spends **one** repair turn on same agent, quoting failed gate + measured numbers (`repairPrompt`) → then stops. `results.repair` logs errors before/after, duration, whether model changed anything, whether converged.
6. **Report.** Evidence: `outputs/agent/run-*/results.json`, `outputs/agent-captures/*.png|json`, `outputs/acceptance/*`. Paths, not adjectives.

## Gates

| Gate | Proves | Fails on |
| --- | --- | --- |
| task | 10–14 objects, 20 000–40 000 splats total (no per-object minimum), windmill hierarchy, `playing:true`, thin box ground, red first roof | missing IDs, wrong parent, zero rotor speed, blue roof |
| framing | structure fills ≥0.4 of frame width **or** height; each structural object ≥90 % in frame | small subject, hidden object, cut roof, missing measurement |
| motion | blades move >0.2 % of frame between two `render_stats` reads; tower, roof, ground move <1e-6 | still rotor, whole scene moving |
| roundtrip | `scene_export` → `scene_replace` → `scene_get` identical | differing export, differing reload, unreadable artifact |
| edit | exactly one `object_update` on `roof`, no `scene_replace`, nothing else | hidden write, camera change, edit on other object |

`acceptanceStatus()` needs **api, task, framing, edit, motion, roundtrip, visual** → run can't certify itself. `visual` stays `pending_review` until human or reviewer model rules.
Ground excluded from containment + fill (base plane) → huge permitted ground must not cause pass.

## Settings

| Variable / flag | Effect |
| --- | --- |
| `GAUSSIAN_MODEL` | agent's llama-swap profile (`~/.pi/agent/models.json`). Loading it → evicts other resident model. |
| `GAUSSIAN_REPLACE_RESIDENT` | comma list of models to unload first |
| `GAUSSIAN_THINKING` | `off` = fast generation. Some profiles accept only `xhigh`. |
| `GAUSSIAN_TIMEOUT_MS` | per-session limit (default 300000). Trials take 60–230 s. |
| `GAUSSIAN_PORT` | bridge port; `0` = free port |
| `GAUSSIAN_URL` | bridge used by client + benchmarks |
| `PLAYWRIGHT_PATH` | Playwright install (default `~/game/node_modules/playwright`) |
| `--endpoint` | workspace Chrome DevTools URL for live checks. Missing → every live check `skipped` → `verify` exits 1. |
| `--suite core or full` | 4 core live checks, or 10 incl. animation, scene, geometry, style, scale |
| `--agent` | also runs `agent/demo.mjs` (real inference, ~2.5 min, + one repair turn if needed) |
| `GAUSSIAN_DEVTOOLS` | workspace DevTools endpoint → run opens/closes own viewer |
| `GAUSSIAN_ALLOW_FOREIGN_VIEWER` | `1` → `claimPage()` may take page it didn't create (reloads it, takes lease) |
| `repairAttempts` | `runAcceptance({repairAttempts})`, default 1; `0` disables repair turn |

## Past problems

- **One viewer holds lease.** Second tab → `409 Another viewer owns the bridge`. Harmless, lease expires after 3 s → that's why live checks start own bridge.
- **Served tool returns artifact path, not scene.** `agent/server.mjs` writes `outputs/agent-captures/*.json`; raw bridge returns scene inline → code must accept both.
- **`-0` breaks JSON + identity compare** → compare canonical form, not `isDeepStrictEqual`.
- **Missing measurement = failure.** `undefined`/`NaN` never pass. Skipped live check = missing evidence → `verify` exits 1, writes `incomplete`, not `passed`.
- **Quote gate's measurement, not renderer's.** `render_stats.frame.fill` = whole-scene bbox incl. ground (~95 %); framing gate measures `structureFill` (~18 %). Feed first to repair turn → model thinks it's already fine → turn wasted.
- **No pixels over CDP.** 1000×720 RGBA = 2.9 M numbers; four JSON reads ate 49 s of a 52 s check → `readPixels` into `Uint8Array` in page, compare in page, return counters only → same evidence in 3 s.
- **Don't touch viewer run doesn't own.** Run-opened viewer = disposable; human-opened page = not. `claimPage()` refuses foreign page unless `GAUSSIAN_ALLOW_FOREIGN_VIEWER=1`. Reload a unit mid-run → run stops.
- **Model reads own numbers, still fails gate.** Runs 3–7 all reported fill ~0.43 vs gate 0.40 and never fixed it → why repair turn + `results.repair` exist.
- **Clean geometry, not beautiful.** Uniform splat size, flat color, no shadows. Gates certify placement, not beauty → say so; never "looks good".

## Where to change what

| Task | Files |
| --- | --- |
| scene format, validation, object primitives | `src/scene-state.mjs`, `src/procedural.mjs` |
| renderer, frame metric, shape bounds | `src/resident.mjs` |
| tool surface (operations, JSON schemas) | `src/agent-protocol.mjs`, `src/agent-bridge.mjs` |
| tool transport, artifact writes, HTTP guards | `agent/server.mjs` |
| loop + LLM connections, prompts | `agent/sdk.mjs`, `agent/client.mjs` |
| acceptance logic, gates, prompts | `agent/acceptance.mjs`, `agent/acceptance-run.mjs` |
| evidence scripts | `benchmarks/` (`verify.mjs` = entry) |
| written findings | `experiments/`, `research/`, `handover.md` |

After each change → `npm test`. Touches renderer, bridge, or gate → also `npm run verify -- --endpoint ...`. Passes with numbers; failed gates word for word.
