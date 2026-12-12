---
name: visual-qa
description: Check browser UI, animations, Three.js scenes via screenshots you actually look at, interaction checks, measured behavior. Use before calling visual work done, or when fixing render defects.
---

<!-- Style: caveman + causal chains (see ~/.pi/agent/AGENTS.md "Prompt style"). -->

# Visual QA

Turn requested visible behavior into few person-observable checks. Project has browser/test harness → use it.
Look at real images with `read`. Source, brightness stats, console check, screenshot filename ≠ proof visual result correct.

## Image capability first

- Model text-only, or `read` says image content omitted → capture + structural tests still run, visual check NOT done.
- → report limit, or use image-capable model user already allowed, or human review.
- No silent model switch. Never claim pixels you couldn't see.
- Full-screen or dense capture → `read` shrinks it, small text blurs. Also save one crop per panel (≤1000 px wide) from the original → `read` the crops for text + numbers. No shell → have the capture worker save crops.
- Text, count or label not clearly legible → write "unreadable". Never guess.

## Capture + look

1. Start app via its documented local server; project's Playwright/browser tools. Helper `scripts/capture.mjs` uses project's Playwright → installs nothing, doesn't start app.
2. Capture desktop + phone-size viewports, incl. requested representative states → open PNGs → check composition, text, contrast, clipping, overlaps, key objects. 3D → useful wide view + requested close-up/other lighting. Problem seen → fix → recapture that state.
3. Test interactions that matter. UI: navigation, forms. Scene: orbit, zoom, focus, controls, state changes. Check wanted result → click without error ≠ enough.

From project dir, server already running:

```sh
node ~/.pi/agent/skills/visual-qa/scripts/capture.mjs --url http://127.0.0.1:8080 --out /tmp/pi-visual-check
```

Helper captures first desktop + mobile states, logs console/page/network failures + RAF rate.
- = **smoke capture**, not acceptance test → add project-state/interaction probes to existing harness.
- No Playwright → other available browser integration or project dependency policy → report missing tools. Never claim a check ran that didn't.
- `PI_VISUAL_QA_PLAYWRIGHT` → point at already-installed Playwright package or entry file.

## What code review misses

- **Render:** missing geometry, inverted faces/normals, clipping, detached objects, excess blur/bloom, lighting hiding needed detail. Check shader/runtime errors + rendered pixels. Non-black canvas ≠ proof.
- **Framing:** resized canvas ≠ responsive composition. Narrow aspect → main content visible or deliberately reachable. Check camera, layout, controls fit.
- **Animation:** observe/sample real loop incl. transition boundaries + loop restart. Check visible object position + orientation right before/after cycle boundary. Users see continuous playback → testing only a `seek()` hook ≠ enough.
- **Time:** simulated time vs real elapsed seconds; check ms↔s conversions. Fixed-length film → test timebase at different RAF rates (controlled clock or scheduler test) → then sample real playback. One RAF ≠ always 1/60 s.
- **Determinism (if asked):** fix seed + clock → compare same states across fresh runs, incl. transforms, related uniforms, instance/particle data. Continuously advanced frame vs direct seek. Mismatch → find cause. No rerun-until-hashes-match, no ignoring differing pixels before cause isolated.
- **Performance:** keep apart: finished render work vs RAF callbacks; hardware GPU vs software raster; small desktop window vs real phone. Record browser + GPU, viewport, DPR, scene state, measurement duration. Desktop number ≠ proof for phone or inference speed.

## Report

What checked, what ran, what seen, remaining limits.
- Not in one camera view ≠ feature absent.
- Untested state ≠ checked state.
