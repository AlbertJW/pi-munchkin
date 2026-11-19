---
name: gaussian-lab
description: Drive the local procedural Gaussian-splat scene lab in ~/gaussian-agent-lab — start the viewer, generate or edit a version-2 scene, render it, and prove the result with the acceptance gates. Use when a task involves that project, its windmill acceptance run, splat scene generation/editing, or its frame/motion/roundtrip gates.
---

# Gaussian lab loop

Project: `~/gaussian-agent-lab`. Procedural Gaussian splats, a version-2 editable scene format, a local
LLM agent that writes scenes over a tool bridge, and deterministic acceptance gates. No training, no
diffusion, no package installs.

Two distinct things live here. Keep them separate in your head and in your reports:

- **the renderer/viewer** — `index.html` + `src/resident.mjs`, driven in a browser
- **the agent + gates** — `agent/` (bridge, driver, acceptance), `benchmarks/` (evidence), `tests/`

## Quick start

```sh
cd ~/gaussian-agent-lab
npm start                                  # viewer + tool bridge on http://127.0.0.1:8780
npm test                                   # 55 tests, no browser, no inference
npm run verify                             # tests + live browser checks (needs --endpoint)
node benchmarks/verify.mjs --endpoint http://127.0.0.1:$DEVTOOLS   # core, ~27 s, no inference
node benchmarks/verify.mjs --suite full --endpoint ... --agent      # + heavy checks, + LLM run (minutes)
```

`npm start` is a long-running server: launch it with `bg_run`, never blocking `bash`. It binds loopback
only; `GAUSSIAN_PORT` overrides the port (`0` = ephemeral, the real port is printed on stdout).
`verify` starts its **own** ephemeral bridge for live checks, so a viewer the human has open cannot
block it; pass `--shared` to reuse `http://127.0.0.1:8780` instead. A run started with
`GAUSSIAN_DEVTOOLS` set also **provisions its own viewer** (`agent/viewer.mjs` → `ensureViewer`) and closes
it afterwards, so nothing has to be left open by hand. `benchmarks/viewer-check.mjs` proves that path.

The DevTools endpoint comes from a browser the harness owns, never the human's Chrome. See the
`agent-workspace-linux` skill: `workspace_open_browser` then read the target's endpoint, or use
`benchmarks/chrome-workspace.sh` (NVIDIA ANGLE/Vulkan flags; default Xvfb Chrome has no WebGL2).

## The loop

1. **Bridge up** — `npm start`, or let `verify`/`demo` start an ephemeral one.
2. **Viewer up** — `ensureViewer()` opens a page for the bridge, waits for `Agent bridge ready` *and* >5 rendered
   frames, and returns a handle whose `close()` removes only what it created. Pages are tracked per CDP connection:
   a second call while one is open fails with the lease it would break instead of adopting the first.
3. **Scene in** — either the human clicks *Load animated windmill* in the viewer, or the agent writes one
   with `scene_replace` (version 2 format, `expectedVersion` from `scene_get`).
4. **Measure** — `render_stats` for deterministic frame data, `render_capture` for pixels.
5. **Gate, then repair once** — `agent/acceptance.mjs` (`evaluateWindmill`, `evaluateFraming`,
   `evaluateRoofEdit`) and `agent/acceptance-run.mjs` (`verifyMotion`, `verifyRoundtrip`). If task, framing
   or motion fails, the driver spends **one** repair turn on the same agent, quoting the failing gate and its
   measured numbers (`repairPrompt`); only then does it abort. `results.repair` records errors before/after,
   duration, whether the model changed anything, and whether it converged.
6. **Report** — evidence lands in `outputs/agent/run-*/results.json`, `outputs/agent-captures/*.png|json`,
   `outputs/acceptance/*`. Cite paths, never adjectives.

## Gates, and what each one actually proves

| Gate | Proves | Fails closed on |
| --- | --- | --- |
| task | 10–14 objects, 20 000–40 000 total splats (no per-object floor), windmill hierarchy, `playing:true`, thin box ground, red initial roof | missing ids, wrong parent, zero rotor speed, blue roof |
| framing | structure fills ≥0.4 of frame width **or** height; every structural object ≥90 % inside the frame | tiny subject, hidden object, cropped roof, missing measurement |
| motion | blades move >0.2 % of the frame between two `render_stats` reads; tower/roof/ground move <1e-6 | frozen rotor, scene-wide drift |
| roundtrip | `scene_export` → `scene_replace` → `scene_get` is content-identical | export differs, reload differs, unreadable artifact |
| edit | exactly one `object_update` on `roof`, no `scene_replace`, no collateral change | hidden write, camera change, extra object edit |

`acceptanceStatus()` requires **api, task, framing, edit, motion, roundtrip and visual** to pass, so a run
can never certify itself: `visual` stays `pending_review` until a human or reviewer model fills it.

Ground is exempt from containment and from the fill — it is a base plane, and a legal giant ground must
not earn a pass.

## Knobs

| Variable / flag | Effect |
| --- | --- |
| `GAUSSIAN_MODEL` | llama-swap profile the agent uses (see `~/.pi/agent/models.json`); loading it evicts another resident model |
| `GAUSSIAN_REPLACE_RESIDENT` | model to unload first, comma separated |
| `GAUSSIAN_THINKING` | `off` keeps generation fast; some profiles only support `xhigh` |
| `GAUSSIAN_TIMEOUT_MS` | per-session deadline (default 300000; trials finish in 60–230 s) |
| `GAUSSIAN_PORT` | bridge port, `0` for ephemeral |
| `GAUSSIAN_URL` | which bridge client/benchmarks talk to |
| `PLAYWRIGHT_PATH` | Playwright install to borrow (default `~/game/node_modules/playwright`) |
| `--endpoint` | workspace Chrome DevTools URL for live checks; without it every live check is `skipped` and `verify` exits 1 |
| `--suite core or full` | 4 core live checks vs 10 including animation/scene/geometry/style/scale |
| `--agent` | also run `agent/demo.mjs` (real inference, ~2.5 min + one repair turn if needed) |
| `GAUSSIAN_DEVTOOLS` | workspace DevTools endpoint; lets a run provision and close its own viewer |
| `GAUSSIAN_ALLOW_FOREIGN_VIEWER` | `1` lets `claimPage()` take over a page it did not create (reloads it, steals the lease) |
| `repairAttempts` | `runAcceptance({repairAttempts})` — default 1, `0` disables the repair turn |

## Pitfalls this project has already paid for

- **One viewer holds the lease.** A second tab gets `409 Another viewer owns the bridge`; harmless, and the
  lease expires in 3 s. That is why live checks bring their own bridge.
- **The served tool returns an artifact path, not a scene.** `agent/server.mjs` writes
  `outputs/agent-captures/*.json`; the raw bridge returns the scene inline. Handle both.
- **`-0` survives neither JSON nor identity comparison.** Compare scene content canonically, not with
  `isDeepStrictEqual`.
- **A missing measurement is a failure.** Never let `undefined`/`NaN` read as a pass, and a skipped live check is
  missing evidence: `verify` exits 1 and prints `incomplete`, never `passed`.
- **Quote the gate's measurement, not the renderer's.** `render_stats.frame.fill` is the whole-scene bbox (ground
  included, ~95 %); the framing gate measures `structureFill` (~18 %). Feeding the former to a repair turn reads
  as "already fine" and wastes the turn.
- **Never ship pixels over CDP.** A 1000×720 RGBA read is 2.9 M numbers; four of them as JSON cost 49 s of a
  52 s check. Read `readPixels` into a page-side `Uint8Array`, diff in the page, return counters only — same
  evidence, 3 s.
- **Never touch a viewer a run does not own.** A provisioned viewer is disposable; a page you opened by hand
  is not. `claimPage()` refuses a foreign page unless `GAUSSIAN_ALLOW_FOREIGN_VIEWER=1`, and reloading a unit
  mid-run kills the attempt.
- **The model reads its own numbers and still misses the gate.** Runs 3–7 all reported ~0.43 fill with the
  gate at 0.40 and never corrected; that is why the repair turn exists and why `results.repair` is recorded.
- **Renders are geometry-clean, not pretty:** uniform splat size, flat colour, no shadow. The gates certify
  placement, not beauty — say so rather than claiming a scene "looks good".

## Where to change what

| Task | Files |
| --- | --- |
| scene format, validation, object primitives | `src/scene-state.mjs`, `src/procedural.mjs` |
| renderer, frame metric, shape bounds | `src/resident.mjs` |
| tool surface (operations, JSON schemas) | `src/agent-protocol.mjs`, `src/agent-bridge.mjs` |
| tool transport, artifact writing, HTTP guards | `agent/server.mjs` |
| loop/LLM plumbing, prompts | `agent/sdk.mjs`, `agent/client.mjs` |
| acceptance logic, gates, prompts | `agent/acceptance.mjs`, `agent/acceptance-run.mjs` |
| evidence scripts | `benchmarks/` (`verify.mjs` is the entry point) |
| narrative findings | `experiments/`, `research/`, `handover.md` |

After any change: `npm test`, then `npm run verify -- --endpoint ...` when the change touches the
renderer, the bridge or a gate. Report passes with the numbers and failed gates verbatim.
