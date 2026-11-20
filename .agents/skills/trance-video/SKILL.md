---
name: trance-video
description: Layer the 110 Hz hypnotic trance bed (Air 3S-tuned) under a video's audio and save a new "trance110" copy. Use when the user asks to add the trance/hypnotic track, soundscape or bed to a video, PMV or scene, or to batch more videos.
---

The pipeline is `~/Music/air3s-soundscape/tools/trancevid.py`. It owns every measurement, level choice and check, so your job is to run it, read its report, and act on the **gates**. The design rationale, profiles, gate thresholds and approved reference mixes are in `~/Music/air3s-soundscape/README.md`; read it when a gate fails or the user wants the sound changed.

Run everything with `python3 -I` from `~/Music/air3s-soundscape/tools`.

## 1. Resolve the videos

Find each file the user named. Videos live under `~/Videos/3D/` (`scenes/` and `PMV-edits/`); match names with `find -iname`. Skip any file whose name already ends in `trance110`.
**Done when** every requested video maps to one existing path, and you've asked the user about any ambiguous match.

## 2. Analyze

`trancevid.py analyze VIDEO` prints a JSON report: the original loudness, spectrum, tempo/key estimates, the detected **profile** (`scene` = quiet, dynamic dialog; `pmv` = loud, brickwalled music), and the settings `render` will use.
Check the profile against what the audio actually is. Voice-led material that should stay on top is `scene`; music-led material is `pmv`. Pass `--profile` to `render` when the detection is wrong for what the user wants on top.
**Done when** you can state each video's profile and why it fits.

## 3. Render

`trancevid.py render VIDEO [--profile P]` writes `<name> trance110.mp4` (or `<name>_trance110.mp4` for names without spaces) next to the source, plus `reports/<name>.json`. It refuses to overwrite existing outputs; pass `--force` only when the user asked for a redo.
Budget about 0.35 min of wall time and 0.27 GB of memory per minute of audio, doubled for commands that run in the background (they're niced). Run renders in the foreground with a long timeout, one video at a time, and check free memory before anything over about 45 min.
**Done when** each render has exited: code 0 means all gates passed, code 2 means at least one failed (the report says which).

## 4. Act on the gates

Every gate in the report's `gates` must be `true`. Fix a failing gate by adjusting overrides and re-rendering with `--force`:

| Failing gate | Fix |
|---|---|
| `balance` | First check `params.shortfall_db`: a peak-limited video already has the whole bed lowered by its shortfall. Then read `balance_passes`. If the bed is too loud (gap below target), lower `--bed-high`; if it's too quiet, raise it. If the gap won't move in a scene, the low band dominates: lower `--bed-low` by 1–2 dB, keeping it at or above −3 so the throb stays felt |
| `pmv_mids` | Lower `--bed-high` by the overshoot plus 1 dB |
| `bed_low_peak` | Lower `--bed-low` by the overshoot |
| `final_true_peak`, `mix_sample_peak` | Lower `--video-gain` by the overshoot plus 0.5 dB |
| `sync`, `video_untouched` | Stop and report. These mean an ffmpeg or source problem, not a mix choice |

**Done when** every requested video has an output whose report shows `all_gates_pass: true`, or a gate you've explained to the user as one you couldn't fix.

## 5. Report

Give the user, for each video: the output path, the profile, the final loudness and true peak (`checks.final_loudness`), how far the bed sits under the video (`balance`), and anything the report shows that affects listening:
- The output volume differs from the original. Quiet scenes come out louder and PMVs quieter. A non-zero `shortfall_db` means the whole file is that much quieter than the profile target; turning it up by that amount restores the felt throb.
- In heavy-bass PMVs, the music's own low end masks the felt 110 Hz throb.
- Overrides you used and why.

## Inspecting by ear (optional)

`--keep-work` leaves the processed video audio (`v.wav`), the bed alone (`b.wav`) and the full mix (`mix.wav`) in `~/.cache/trancevid/<hash>/`. If `audacity` MCP tools are available, Audacity (3.7.8 Flatpak) must be running. Import these files there for the user to audition or edit; for a final output, render again with the chosen overrides rather than exporting from Audacity, so the gates still run.
