---
name: linux-games
description: Fix Windows games + launchers (Lutris, Wine/Proton/umu, Epic, Ubisoft Connect, EA app, Steam) on this machine. Use when game or store launcher won't install, start, or connect.
---

<!-- Style: caveman + causal chains (see ~/.pi/agent/AGENTS.md "Prompt style"). -->

# Linux games on this box

Facts checked 2026-11-17 (The Division 2 repair) → recheck versions + paths before use.
Game files huge → slow to replace → reversible launcher changes only. No reinstall.

## Layout

- **Lutris = Flatpak** `net.lutris.Lutris` (0.5.23). Everything under `~/.var/app/net.lutris.Lutris/`:
  - DB `data/lutris/pga.db` (SQLite). Open read-only `file:...pga.db?mode=ro`. Table `games`: `id, name, slug, configpath`.
  - One config per entry: `data/lutris/games/<configpath>.yml` → `game.exe`, `game.args`, `game.prefix`, runner, env under `system:`.
  - Logs: `cache/lutris/lutris.log`, `cache/protonfixes/protonfixes.log`.
  - Runtimes: `data/lutris/runtime/umu/umu-run`, `data/lutris/runtime/eac_runtime` (Easy Anti-Cheat for Proton).
- **Runner:** GE-Proton in `~/.local/share/Steam/compatibilitytools.d/`, via umu. Unknown title ID → `GAMEID=umu-default`. Never invent IDs.
- **Prefixes** in `~/Games/<name>/`. Store installer may add second launcher to same prefix on purpose: Lutris Epic installer adds Ubisoft Connect to `~/Games/epic-games-store` → Ubisoft games land in `drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/games/`. Not a fault.
- **Disk:** `~/Games` ~60 GB free with 97 GB game installed → never start second copy of big install to test.

## Evidence

| What | Where |
| --- | --- |
| Ubisoft Connect | `<prefix>/drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/logs/launcher_log.txt` (`PlayGame.cpp`, `Launch Game`, `Starting game session`) |
| Ubisoft settings | `<prefix>/drive_c/users/steamuser/AppData/Local/Ubisoft Game Launcher/settings.yml` |
| Proton log | `PROTON_LOG=1 PROTON_LOG_DIR=/tmp` → log in **sandbox** `/tmp` → `/proc/<wine pid>/root/tmp/steam-*.log`. `read` can't open `/proc/<pid>/root` → copy out first (`cp /proc/<pid>/root/tmp/steam-default.log /tmp/x.log`). |
| Lutris debug | Close Lutris → `flatpak run net.lutris.Lutris -d`. |
| Live launch env | `/proc/<pid>/environ` of `upc.exe` or `umu.exe`. Has tokens → show only needed vars. |

**Secrets:** launcher logs + process command lines hold account IDs + login tickets → never paste raw into answers, notes, web requests. Quote needed line, strip secrets.

## Rules (each cost time once)

1. **One live session per prefix.** Second launch into prefix with running wineserver → dies silently. → Close launcher in that prefix first (its UI or Lutris "Stop") → confirm with `pgrep -af wineserver` → launch.
2. **Process names cut at 15 chars** (`TheDivision2.exe` → `TheDivision2.ex`) → `pgrep -af PATTERN`, never `ps -o comm` equality.
3. **"Play" does nothing → maybe your input, not game.** Launcher windows (CEF/Chromium) have no a11y tree → clicks via `ptr`. Prove click lands first: open + close a menu, capture.
4. **Direct launch before repair.** Skipping outer store often works → run inner launcher with game URI in same prefix:
   `flatpak run --command=env net.lutris.Lutris WINEPREFIX=<prefix> PROTONPATH=<GE-Proton dir> GAMEID=umu-default PROTON_EAC_RUNTIME=$HOME/.var/app/net.lutris.Lutris/data/lutris/runtime/eac_runtime PROTON_LOG=1 PROTON_LOG_DIR=/tmp $HOME/.var/app/net.lutris.Lutris/data/lutris/runtime/umu/umu-run '<prefix>/drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/UbisoftConnect.exe' 'uplay://launch/<ubisoft id>/0'`
   - The Division 2 = `4932`. Other IDs: Ubisoft shortcuts in `<prefix>/drive_c/proton_shortcuts/`.
   - Long-running → `bg_run`; stop it when done.
   - Direct launch needs own store login → ask user to sign in. Never touch credentials.
5. **Keep working route, never edit original entry.**
   1. Lutris: right click store entry → Duplicate → name it.
   2. Edit only new entry's yml: `game.exe` = inner launcher, `game.args` = URI, `game_slug`/`name`/`slug` = new name, keep `game.prefix`.
   3. No leftover log vars.
   4. Test: `flatpak run net.lutris.Lutris lutris:rungameid/<id>`.
   - Undo: remove only that entry via "remove from library". Never "delete files".
6. **Server error ≠ launch failure.** Ubisoft `ECHO-*`, EA/Epic "service unavailable" → launch worked. Check publisher status page/socials for maintenance → end time in UK local time.

## Sequence

1. Read-only map: `pga.db` entries, each yml, prefixes, `du -sh` game dirs, free space, launcher logs above.
2. Reproduce user's click path once: screenshot before/after + log tail.
3. Direct launch with logs (rule 4) → follow trace: anti-cheat → renderer (try DX11 once) → entitlement/login → store "Verify files".
4. Keep working route (rule 5). Test the entry itself, not just manual command.
5. Report: what launches now, what's unchecked (online play, patch), how to undo.
