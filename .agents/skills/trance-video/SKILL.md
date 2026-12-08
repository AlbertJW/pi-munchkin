---
name: trance-video
description: Put the 110 Hz hypnotic trance bed (tuned for Air 3S) under the audio of a video, and save a new "trance110" copy. Use when the user asks to add the trance or hypnotic track, soundscape or bed to a video, PMV or scene, or to do more videos as a batch.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). -->

The pipeline is `~/Music/air3s-soundscape/tools/trancevid.py`.
It does all measurements, level decisions and checks. Your task is to run it, read its report, and act on the **gates**.
The reasons for the design, the profiles, the gate thresholds and the approved reference mixes are in `~/Music/air3s-soundscape/README.md`. Read it when a gate fails or when the user wants a different sound.

Run all commands with `python3 -I` from `~/Music/air3s-soundscape/tools`.

## 1. Find the videos

- Find each file that the user named.
- The videos are under `~/Videos/3D/` (`scenes/` and `PMV-edits/`). Find names with `find -iname`.
- Skip each file whose name already ends with `trance110`.

**Done when:** each requested video has one path that exists, and you asked the user about each match that is not clear.

## 2. Analyze

`trancevid.py analyze VIDEO` writes a JSON report. It contains these items:
- the original loudness, the spectrum, and estimates of the tempo and key;
- the detected **profile**: `scene` (quiet, dynamic dialog) or `pmv` (loud music with a brick-wall limit);
- the settings that `render` will use.

Compare the profile with the real audio:
- Material where the voice is important and must stay on top is `scene`.
- Material where the music is important is `pmv`.
- If the detection does not agree with what the user wants on top, pass `--profile` to `render`.

**Done when:** you can state the profile of each video and why it is correct.

## 3. Render

`trancevid.py render VIDEO [--profile P]` writes `<name> trance110.mp4` next to the source. For names without spaces, it writes `<name>_trance110.mp4`. It also writes `reports/<name>.json`.
- It does not overwrite outputs that exist. Pass `--force` only if the user asked to do it again.
- For each minute of audio, it needs about 0.35 min of real time and 0.27 GB of memory. For commands in the background, double these values, because they run with a low priority (`nice`).
- Run renders in the foreground with a long timeout, one video at a time.
- Before a video of more than about 45 min, examine the free memory.

**Done when:** each render stopped. Code 0 means that all gates passed. Code 2 means that one or more gates failed. The report shows which gates.

## 4. Act on the gates

Each gate in the `gates` section of the report must be `true`.
To correct a gate that failed, change the overrides and render again with `--force`:

| Gate that failed | Correction |
|---|---|
| `balance` | First, examine `params.shortfall_db`: in a video with a peak limit, the full bed is already lower by its shortfall. Then read `balance_passes`. If the bed is too loud (the gap is below the target), decrease `--bed-high`. If the bed is too quiet, increase it. If the gap does not change in a scene, the low band is too strong: decrease `--bed-low` by 1–2 dB. Keep it at −3 or higher, so that the throb stays strong enough to feel |
| `pmv_mids` | Decrease `--bed-high` by the overshoot plus 1 dB |
| `bed_low_peak` | Decrease `--bed-low` by the overshoot |
| `final_true_peak`, `mix_sample_peak` | Decrease `--video-gain` by the overshoot plus 0.5 dB |
| `sync`, `video_untouched` | Stop and report. These show a problem with ffmpeg or with the source, not a mix decision |

**Done when:** each requested video has an output whose report shows `all_gates_pass: true`. Or you explained to the user a gate that you could not correct.

## 5. Report

For each video, give the user these items:
- the output path;
- the profile;
- the final loudness and true peak (`checks.final_loudness`);
- how far the bed is below the video (`balance`);
- items in the report that have an effect on the sound:
  - The output volume is different from the original. Quiet scenes become louder, and PMVs become quieter.
  - A `shortfall_db` that is not zero means that the full file is that much quieter than the target of the profile. If the user increases the volume by that value, the throb is felt again.
  - In PMVs with heavy bass, the low frequencies of the music hide the 110 Hz throb.
- the overrides that you used, and why.

## Examination by ear (optional)

`--keep-work` keeps three files in `~/.cache/trancevid/<hash>/`: the processed video audio (`v.wav`), the bed only (`b.wav`), and the full mix (`mix.wav`).
- To use the `audacity` MCP tools, Audacity (3.7.8 Flatpak) must run.
- Import these files there, so that the user can listen to them or edit them.
- For a final output, render again with the selected overrides. Do not export from Audacity, because then the gates do not run.
