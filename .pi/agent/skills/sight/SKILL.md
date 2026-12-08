---
name: sight
description: Find small game/GUI controls in screenshots via labelled grids, manual Set-of-Mark regions, crop + zoom. Map labels back to original coordinates before ptr input.
---

<!-- Style: caveman + causal chains (see ~/.pi/agent/AGENTS.md "Prompt style"). -->

# Visual targets

Coordinate contract, importing external screenshots, window procedures, capture problems → `~/sight/README.md`.

1. **Clean image.** `sight capture`, or `sight import` exact screenshot + trusted capture dimensions. Note returned clean PNG path. Open pixels with `read`; model can't see them → report limit.
2. **Narrow area.** Busy screen → `sight grid CLEAN --cols 8 --rows 6` → open annotated PNG. Pick big region → `sight zoom CLEAN --region X,Y,W,H --scale 3 --grid 4x3`. Region coords = clean image's real dimensions. `sight som CLEAN --boxes 'x,y,w,h;...'` only labels regions you already found → no object detection.
3. **Label → coordinate.** Open result. Label → `sight resolve ANNOTATED --id B2`. Zoom point → `sight resolve ZOOM --point X,Y`. Use returned command as is → no own rescaling, no manual window offsets. Client shows shrunk display → convert display coords to artifact's real PNG size first.
4. **Act + verify.** Check source age + wanted effect → permitted action with `ptr`, separate step (`sight` never clicks) → capture again → confirm specific effect before continuing. Camera/window moved → old targets invalid.

- Fresh clean source per new annotation or crop.
- Multi-input sequence only when in-between states predictable. Unpredictable game UI → one action, then look.
- Never batch blind clicks through menus, purchases, or state-changing controls.

SoM + crop/zoom = communicate a target only. Don't identify buildings, give game rules, prove input arrived, or grant permission to change the game.
