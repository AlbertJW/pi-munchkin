---
name: visual-qa
description: Verify browser UI, animations and Three.js scenes through inspected screenshots, interaction checks and measured behavior. Use before calling visual work complete or when repairing rendering defects.
---

# Visual QA

Turn the requested visible behavior into a few observable checks. Use an existing project browser/test harness when available. Inspect actual images with `read`; do not infer visual correctness from source, a brightness statistic, a console check, or a screenshot filename.

First check image capability. If the selected model is text-only or `read` reports that image content was omitted, capture/structural tests can still run but visual inspection remains unverified. Report the limitation, or use an already authorized image-capable model/human review. Do not silently switch models or claim to have seen unavailable pixels.

## Capture and inspect

1. Run the app through its documented local server and use the project's Playwright/browser tools. A small capture helper is available at `scripts/capture.mjs`; it uses project-installed Playwright and does not install packages or start the app.
2. Capture a desktop and a phone-sized viewport, including the requested representative states. Open the resulting PNGs and inspect the whole composition, text, contrast, clipping, overlap and important objects. For a 3D scene, include a useful wide view and the requested close-up or alternate lighting view. Fix an observed problem and recapture that state.
3. Exercise the interactions that materially affect completion: navigation/forms for UI, or orbit/zoom/focus, controls and state changes for a scene. Assert the intended result rather than merely that a click did not throw.

Example, from the project directory with its server already running:

```sh
node ~/.pi/agent/skills/visual-qa/scripts/capture.mjs --url http://127.0.0.1:8080 --out /tmp/pi-visual-check
```

The helper captures initial desktop/mobile states and records console/page/network failures and an RAF rate. It is a **smoke capture**, not an acceptance test. Add project-specific state and interaction probes to the existing harness. If Playwright is missing, use an available browser integration or follow the project's dependency policy; report missing tooling rather than claiming a check ran. `PI_VISUAL_QA_PLAYWRIGHT` may point to an already installed Playwright package or entry file.

## Checks that code-only review misses

- **Rendering:** look for missing geometry, inverted faces/normals, clipping, detached objects, excessive blur/bloom and lighting that hides required detail. Check shader/runtime errors as well as the rendered pixels. A non-black canvas is insufficient.
- **Framing:** resizing a canvas is not responsive composition. The main content should remain visible or intentionally navigable at a narrow aspect ratio; check the camera/layout as well as whether controls fit.
- **Animation:** observe or sample the real loop, including transition boundaries and wraparound. Check the visible object's position/orientation immediately before and after a cycle boundary. Do not validate only a `seek()` hook when users experience continuous playback.
- **Timing:** compare simulated time with elapsed wall-clock seconds, checking millisecond/second conversions. For a fixed-duration film, verify the timebase across different RAF rates with a controlled clock or scheduler test, then sample actual playback. Do not assume one RAF equals 1/60 second.
- **Determinism, when requested:** fix the seed and clock, compare equivalent states across fresh runs, and include transforms, relevant uniforms and instance/particle data. Check a continuously advanced frame against a direct seek. Investigate a mismatch; do not rerun until two hashes happen to agree or dismiss differing pixels without isolating the cause.
- **Performance:** distinguish completed rendering from RAF callbacks, hardware GPU from software rasterization, and a resized desktop browser from a real phone. Record browser/GPU, viewport, DPR, scene state and measurement duration. Never turn a desktop measurement into a phone or inference-speed claim.

Report what was inspected, what ran, the observed result and remaining limitations. Do not claim a feature is absent merely because it is outside one camera view, or present an untested state as verified.
