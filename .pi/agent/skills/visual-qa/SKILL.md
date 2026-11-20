---
name: visual-qa
description: Examine browser UI, animations and Three.js scenes through screenshots that you look at, interaction checks and measured behavior. Use before you say that visual work is complete, or when you repair render defects.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: missing -->

# Visual QA

Change the requested visible behavior into a small number of checks that a person can observe.
If the project has a browser or test harness, use it.
Look at the real images with `read`. These items do not prove that the visual result is correct: the source, a brightness statistic, a console check, or a screenshot file name.

## First, examine the image capability

- The selected model can read only text, or `read` reports that it did not include the image content. In these cases, the capture and structural tests can still run. But the visual examination is not done.
- Report this limit. Or use a model that can read images and that the user already permitted, or a human review.
- Do not change the model silently. Do not say that you saw pixels that you could not see.

## Capture and examine

1. Start the app through its documented local server. Use the Playwright or browser tools of the project.
   - A small capture helper is available at `scripts/capture.mjs`. It uses the Playwright that the project installed. It does not install packages and it does not start the app.
2. Capture a desktop viewport and a viewport with the size of a phone. Include the representative states that the user asked for.
   - Open the PNGs. Examine the full composition, text, contrast, clipped areas, overlaps and important objects.
   - For a 3D scene, include a useful wide view and the requested close view or other light setup.
   - If you see a problem, correct it and capture that state again.
3. Test the interactions that have an important effect on the result.
   - For UI: navigation and forms.
   - For a scene: orbit, zoom, focus, controls and state changes.
   - Examine the result that the user wants. A click that does not cause an error is not enough.

Example, from the project directory, with its server already in operation:

```sh
node ~/.pi/agent/skills/visual-qa/scripts/capture.mjs --url http://127.0.0.1:8080 --out /tmp/pi-visual-check
```

The helper captures the first desktop and mobile states. It records console, page and network failures, and a RAF rate.
- It is a **smoke capture**. It is not an acceptance test.
- Add probes for the states and interactions of the project to the harness that exists.
- If Playwright is not available, use a browser integration that is available, or follow the dependency policy of the project. Report the missing tools. Do not say that a check ran if it did not.
- `PI_VISUAL_QA_PLAYWRIGHT` can point to a Playwright package or entry file that is already installed.

## Checks that a review of only the code does not find

- **Render:**
  - Look for these defects: missing geometry, inverted faces or normals, and clipped areas.
  - Also look for objects that are not attached, too much blur or bloom, and light that hides necessary detail.
  - Examine shader and runtime errors and the rendered pixels.
  - A canvas that is not black is not enough proof.
- **Frame:**
  - A canvas with a new size is not a responsive composition.
  - At a narrow aspect ratio, the main content must stay visible, or the user must be able to navigate to it intentionally.
  - Examine the camera and the layout, and also if the controls fit.
- **Animation:**
  - Observe or sample the real loop. Include the boundaries between transitions and the point where the loop starts again.
  - Examine the position and orientation of the visible object directly before and after a cycle boundary.
  - Users see continuous playback. Thus, a test of only a `seek()` hook is not enough.
- **Time:**
  - Compare the simulated time with the real seconds that passed. Examine the conversions between milliseconds and seconds.
  - For a film with a fixed duration, test the timebase at different RAF rates with a controlled clock or a scheduler test. Then sample the real playback.
  - Do not think that one RAF is always 1/60 second.
- **Determinism, if the user asks for it:**
  - Fix the seed and the clock. Compare the same states across new runs.
  - Include transforms, related uniforms, and instance or particle data.
  - Compare a frame that advanced continuously with a direct seek.
  - If the results do not agree, find the cause. Do not run again until two hashes agree by chance. Do not ignore pixels that are different before you isolate the cause.
- **Performance:**
  - Keep these pairs of items separate:
    - finished render work and RAF callbacks;
    - a hardware GPU and software rasterization;
    - a desktop browser with a small window and a real phone.
  - Record the browser and GPU, the viewport, the DPR, the state of the scene and the duration of the measurement.
  - Do not use a desktop measurement as proof for a phone or for the speed of inference.

## Report

Report what you examined, what ran, the result that you saw, and the limits that stay.
- Do not say that a feature is absent only because it is not in one camera view.
- Do not show a state that you did not test as a state that you examined.
