---
name: linux-games
description: Diagnose and fix Windows games and launchers (Lutris, Wine/Proton/umu, Epic, Ubisoft Connect, EA app, Steam) on this machine. Use when a game or store launcher will not install, start or connect.
---

# Linux games on this machine

Facts below were verified on 2026-11-17 (The Division 2 fix). Re-check versions and paths before relying on them; the
user's game files are large and slow to replace, so prefer reversible launcher changes over reinstalling.

## Layout

- **Lutris is the Flatpak** `net.lutris.Lutris` (0.5.23). Everything it owns lives under
  `~/.var/app/net.lutris.Lutris/`:
  - game database: `data/lutris/pga.db` (SQLite; open read-only: `file:...pga.db?mode=ro`, table `games`:
    `id, name, slug, configpath`);
  - one config per entry: `data/lutris/games/<configpath>.yml` (`game.exe`, `game.args`, `game.prefix`, runner,
    env under `system:`);
  - logs: `cache/lutris/lutris.log`, `cache/protonfixes/protonfixes.log`;
  - runtimes: `data/lutris/runtime/umu/umu-run`, `data/lutris/runtime/eac_runtime` (Easy Anti-Cheat for Proton).
- **Runner**: GE-Proton under `~/.local/share/Steam/compatibilitytools.d/` through umu (`GAMEID=umu-default` unless a
  title-specific id is known; do not invent one).
- **Prefixes** (Windows environments) live in `~/Games/<name>/`. A store installer can put a second launcher into the
  same prefix on purpose: the Lutris Epic installer adds Ubisoft Connect to `~/Games/epic-games-store`, and Ubisoft
  games then install under `drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/games/`. That nesting is not a
  fault.
- Disk: `~/Games` had about 60 GB free with a 97 GB game installed. Never start a second copy of a big install to
  test something.

## Where the evidence is

| What | Where |
| --- | --- |
| Ubisoft Connect | `<prefix>/drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/logs/launcher_log.txt` (`PlayGame.cpp`, `Launch Game`, `Starting game session`) |
| Ubisoft settings | `<prefix>/drive_c/users/steamuser/AppData/Local/Ubisoft Game Launcher/settings.yml` |
| Proton log | with `PROTON_LOG=1 PROTON_LOG_DIR=/tmp`, written to the **sandbox's** `/tmp`: read it as `/proc/<pid of a wine process>/root/tmp/steam-*.log`, and copy it out (`cp /proc/<pid>/root/tmp/steam-default.log /tmp/x.log`) because `read` cannot open `/proc/<pid>/root` paths |
| Lutris debug | `flatpak run net.lutris.Lutris -d` with Lutris closed first |
| Live launch env | `/proc/<pid>/environ` of `upc.exe` or `umu.exe` (contains tokens: print only the variables you need) |

Launcher logs and process command lines carry account ids and login tickets. Never paste them raw into answers, notes
or web requests; quote the line you need with secrets removed.

## Rules that cost time when ignored

1. **One live session per prefix.** A second launch into a prefix whose wineserver is already running stalls without
   an error. Before a diagnostic launch, close the running launcher in that prefix (through its UI or Lutris "Stop"),
   confirm with `pgrep -af wineserver`, then launch.
2. **Process names are truncated to 15 characters** (`TheDivision2.exe` shows as `TheDivision2.ex`). Watch for
   processes with `pgrep -af PATTERN`, not `ps -o comm` equality.
3. **"Play does nothing" may be your input, not the game.** Launcher windows (CEF/Chromium) have no accessibility tree,
   so clicks go through `ptr`. Before diagnosing the game, prove a click lands (open and close a menu) and capture
   after.
4. **Direct launch before repair.** Bypassing the outer store often works: run the inner launcher with the game's URI
   in the same prefix, e.g. Ubisoft
   `flatpak run --command=env net.lutris.Lutris WINEPREFIX=<prefix> PROTONPATH=<GE-Proton dir> GAMEID=umu-default PROTON_EAC_RUNTIME=$HOME/.var/app/net.lutris.Lutris/data/lutris/runtime/eac_runtime PROTON_LOG=1 PROTON_LOG_DIR=/tmp $HOME/.var/app/net.lutris.Lutris/data/lutris/runtime/umu/umu-run '<prefix>/drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/UbisoftConnect.exe' 'uplay://launch/<ubisoft id>/0'`
   (The Division 2 is `4932`; Ubisoft desktop shortcuts in `<prefix>/drive_c/proton_shortcuts/` show the id). Run it
   with `bg_run` (it must stay alive) and kill it when done. A direct launch needs its own store login: ask the user
   to sign in, never handle credentials.
5. **Make a working route permanent without touching the original entry.** In Lutris, duplicate the store entry
   (right click, Duplicate) and give it a name, then edit only the new entry's yml: `game.exe` to the inner launcher,
   `game.args` to the URI, and `game_slug`, `name` and `slug` to the new name. Keep `game.prefix`. Do not leave
   logging variables in it. Test it with `flatpak run net.lutris.Lutris lutris:rungameid/<id>`. Undo is removing that
   one entry ("remove from library" only, never "delete files").
6. **Server errors are not launch failures.** Ubisoft `ECHO-*`, EA and Epic "service unavailable" screens mean the
   launch worked. Check the publisher's status page or social account for maintenance, and give the end time in UK
   local time.

## Order of work

1. Read-only map: `pga.db` entries, each yml, prefixes, `du -sh` of game dirs, free space, the launcher logs above.
2. Reproduce with the user's own click path once, capturing a screenshot before and after and the log tail.
3. Launch directly with logging (rule 4). Branch on the trace: anti-cheat, renderer (try DX11 once), entitlement
   or login, file verification in the store's own "Verify files".
4. Persist the working route (rule 5) and test that entry itself, not just the manual command.
5. Report: what launches now, what is still unverified (online play, a patch), and the undo.
