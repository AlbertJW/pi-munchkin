---
name: linux-games
description: Find and correct problems with Windows games and launchers (Lutris, Wine/Proton/umu, Epic, Ubisoft Connect, EA app, Steam) on this machine. Use when a game or store launcher does not install, start or connect.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: verify ; -->

# Linux games on this machine

The facts below were examined on 2026-11-17, during the repair of The Division 2.
Examine the versions and paths again before you use them.
The game files of the user are large and take a long time to replace. Thus, use launcher changes that you can reverse. Do not install again.

## Layout

- **Lutris is the Flatpak** `net.lutris.Lutris` (0.5.23). All its files are under `~/.var/app/net.lutris.Lutris/`:
  - The game database is `data/lutris/pga.db` (SQLite).
    - Open it read-only: `file:...pga.db?mode=ro`.
    - The table `games` has the columns `id, name, slug, configpath`.
  - Each entry has one config: `data/lutris/games/<configpath>.yml`. It contains `game.exe`, `game.args`, `game.prefix`, the runner, and the env under `system:`.
  - Logs: `cache/lutris/lutris.log` and `cache/protonfixes/protonfixes.log`.
  - Runtimes: `data/lutris/runtime/umu/umu-run` and `data/lutris/runtime/eac_runtime` (Easy Anti-Cheat for Proton).
- **Runner:** GE-Proton under `~/.local/share/Steam/compatibilitytools.d/`, through umu.
  - Use `GAMEID=umu-default` if you do not know an ID for the title. Do not invent an ID.
- **Prefixes** (Windows environments) are in `~/Games/<name>/`.
  - A store installer can put a second launcher into the same prefix intentionally.
  - For example, the Lutris Epic installer adds Ubisoft Connect to `~/Games/epic-games-store`.
  - Then Ubisoft games install under `drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/games/`. This structure is not a fault.
- **Disk:** `~/Games` had about 60 GB free with a 97 GB game installed.
  - Do not start a second copy of a large installation to test something.

## Where the evidence is

| What | Where |
| --- | --- |
| Ubisoft Connect | `<prefix>/drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/logs/launcher_log.txt` (`PlayGame.cpp`, `Launch Game`, `Starting game session`) |
| Ubisoft settings | `<prefix>/drive_c/users/steamuser/AppData/Local/Ubisoft Game Launcher/settings.yml` |
| Proton log | With `PROTON_LOG=1 PROTON_LOG_DIR=/tmp`, the log goes to the `/tmp` of the **sandbox**. Read it as `/proc/<pid of a wine process>/root/tmp/steam-*.log`. Copy it out first (`cp /proc/<pid>/root/tmp/steam-default.log /tmp/x.log`), because `read` cannot open `/proc/<pid>/root` paths. |
| Lutris debug | Close Lutris first. Then run `flatpak run net.lutris.Lutris -d`. |
| Live launch env | `/proc/<pid>/environ` of `upc.exe` or `umu.exe`. It contains tokens: show only the variables that you need. |

**Caution:** launcher logs and process command lines contain account IDs and login tickets.
Do not paste them raw into answers, notes or web requests. Quote only the line that you need, and remove the secrets.

## Rules that cost time if you do not obey them

1. **Use one live session for each prefix.**
   - A second launch into a prefix whose wineserver already runs stops and gives no error.
   - Before a diagnostic launch, close the launcher that runs in that prefix. Use its UI or "Stop" in Lutris.
   - Make sure that it stopped with `pgrep -af wineserver`. Then launch.
2. **Process names are cut to 15 characters.**
   - For example, `TheDivision2.exe` shows as `TheDivision2.ex`.
   - Find processes with `pgrep -af PATTERN`. Do not compare `ps -o comm` for equality.
3. **If "Play" does nothing, the cause can be your input, not the game.**
   - Launcher windows (CEF/Chromium) have no accessibility tree. Thus, clicks go through `ptr`.
   - Before you examine the game, prove that a click arrives: open and close a menu, then capture.
4. **Try a direct launch before a repair.**
   - It often works if you go around the outer store. Run the inner launcher with the URI of the game in the same prefix.
   - Example for Ubisoft:
     `flatpak run --command=env net.lutris.Lutris WINEPREFIX=<prefix> PROTONPATH=<GE-Proton dir> GAMEID=umu-default PROTON_EAC_RUNTIME=$HOME/.var/app/net.lutris.Lutris/data/lutris/runtime/eac_runtime PROTON_LOG=1 PROTON_LOG_DIR=/tmp $HOME/.var/app/net.lutris.Lutris/data/lutris/runtime/umu/umu-run '<prefix>/drive_c/Program Files (x86)/Ubisoft/Ubisoft Game Launcher/UbisoftConnect.exe' 'uplay://launch/<ubisoft id>/0'`
   - The ID of The Division 2 is `4932`. The Ubisoft desktop shortcuts in `<prefix>/drive_c/proton_shortcuts/` show the IDs.
   - Run it with `bg_run`, because it must continue to run. Stop it when you finish.
   - A direct launch needs its own store login. Ask the user to sign in. Do not touch credentials.
5. **Keep a route that works, and do not change the original entry.**
   1. In Lutris, duplicate the store entry (right click, Duplicate) and give it a name.
   2. Edit only the yml of the new entry:
      - set `game.exe` to the inner launcher;
      - set `game.args` to the URI;
      - set `game_slug`, `name` and `slug` to the new name;
      - keep `game.prefix`.
   3. Do not leave log variables in it.
   4. Test it with `flatpak run net.lutris.Lutris lutris:rungameid/<id>`.
   - To reverse the change, remove only that one entry. Use "remove from library" only. Do not use "delete files".
6. **A server error is not a launch failure.**
   - Ubisoft `ECHO-*` screens, and "service unavailable" screens from EA and Epic, show that the launch worked.
   - Examine the status page or the social account of the publisher for maintenance. Give the end time in UK local time.

## Sequence of work

1. Make a read-only map. Include the `pga.db` entries, each yml, and the prefixes.
   Also include `du -sh` of the game directories, the free space, and the launcher logs above.
2. Do the click path of the user one time to see the problem. Capture a screenshot before and after, and the end of the log.
3. Launch directly with logs (rule 4). Then follow the trace:
   - anti-cheat;
   - renderer (try DX11 one time);
   - entitlement or login;
   - a check of the files with the "Verify files" function of the store.
4. Keep the route that works (rule 5). Test that entry itself, not only the manual command.
5. Report:
   - what launches now;
   - what you did not examine yet (online play, a patch);
   - how to reverse the change.
