---
name: sight
description: Find small game or GUI controls in screenshots with labelled grids, manual Set-of-Mark regions, and crop and zoom. Change the labels back to original coordinates before ptr input.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). -->

# Visual targets

For the coordinate contract, the import of external screenshots, window procedures and capture problems, read `~/sight/README.md`.

1. Get a clean image.
   - Capture with `sight capture`. Or register the exact screenshot with `sight import` and capture dimensions that you can trust.
   - Record the path of the clean PNG that the command returns.
   - Open its pixels with `read`. If your model cannot see them, report this limit.
2. Make the target area smaller.
   - For a screen with many items, run `sight grid CLEAN --cols 8 --rows 6`. Open the annotated PNG that it returns.
   - Select a large region. Then run `sight zoom CLEAN --region X,Y,W,H --scale 3 --grid 4x3`.
   - The coordinates of a region refer to the real dimensions of the clean image.
   - Manual `sight som CLEAN --boxes 'x,y,w,h;...'` gives IDs to regions that you found before. It does not detect objects.
3. Change the label to a coordinate.
   - Open the result.
   - For a label, use `sight resolve ANNOTATED --id B2`. For a point in a zoom, use `sight resolve ZOOM --point X,Y`.
   - Use the command that it returns. Do not calculate a new scale or add window offsets yourself.
   - If the client shows a smaller display, first change the display coordinates into the real PNG dimensions of the artifact.
4. Do the action and examine it.
   - Examine the age of the source and the effect that you want.
   - Do a permitted action with `ptr`, as a separate step. `sight` does not click.
   - Capture again. Make sure that the specific effect occurred before you continue.
   - If the camera or the window moves, the old targets are not correct.

- Use a clean source for each new annotation or crop.
- Do many input actions in one sequence only if you can predict the states between them. For a game UI that you cannot predict, do one action and then look.
- Do not put blind clicks through menus, purchases or controls that change the state into one batch.

Note: manual SoM and crop and zoom help to communicate a target. They do not do these things:
- identify buildings;
- give the rules of the game;
- prove that input arrived;
- give permission to change the game.
