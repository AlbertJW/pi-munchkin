---
name: sight
description: Target small game or GUI controls from screenshots using labelled grids, manual Set-of-Mark regions and crop/zoom; resolve labels back to original coordinates before ptr input.
---

# Visual targeting

Read `~/sight/README.md` for the coordinate contract, external screenshot import, window handling, and capture troubleshooting.

1. Capture with `sight capture` or register the exact screenshot image with `sight import` and trustworthy capture dimensions. Record the returned clean PNG path. Open its pixels using `read`; if your model cannot see them, report the limitation.
2. For a dense screen, run `sight grid CLEAN --cols 8 --rows 6` and open the returned annotated PNG. Select a coarse region, then `sight zoom CLEAN --region X,Y,W,H --scale 3 --grid 4x3`. Region coordinates refer to the actual clean image dimensions. Manual `sight som CLEAN --boxes 'x,y,w,h;...'` assigns IDs to regions you already identified, not detected objects.
3. Open the result. Resolve a label with `sight resolve ANNOTATED --id B2`, or a point in a zoom with `sight resolve ZOOM --point X,Y`. Use the returned command rather than manually rescaling or adding window offsets. A client-downscaled display must first be mapped into the artifact's actual PNG dimensions.
4. Check source age and intended effect. Separately execute a permitted action with `ptr`; sight never clicks. Recapture and verify that specific effect before continuing. Treat camera/window movement as invalidating previous targets.

Use a clean source for every new annotation/crop. Multiple input actions are appropriate only when the intermediate states are predictable; uncertain game UI needs one action then observation. Never batch blind clicks through menus, purchases or state-changing controls.

Manual SoM and crop/zoom improve target communication; they do not identify buildings, establish game semantics, prove input delivery, or authorize game changes.
