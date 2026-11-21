# Lead gate pilot

## Pilot settings

The pilot starts on 2026-11-21 and ends on 2026-11-27 (UTC).
Set `PI_LEAD_GATE=1` and `PI_LEAD_GATE_READS=3`.
Start Pi with the gate on. You cannot enable it in a Pi process that started without it.
The depth stays at 1. Do not change `PI_SUBAGENT_MAX_DEPTH`.

## Select the Lead and the Crew

1. Select the Crew with `/subagents-load-profile <name>` in Pi before you start the pilot session.
2. If Pi offers to change the Lead to the worker model, select No.
3. Start a new session with `PI_LEAD_GATE=1 pi --model <provider/id>`.

Keep the Lead model and the Crew profile the same for each pilot session.
If you change the pair, start a new session for the next measurement.

Use the profiles in this order:

1. `codex`: the default profile.
2. `deepseek`: the first fallback.
3. `local`: the last fallback.

Each profile sets `subagents.globalConcurrencyLimit`.
For `codex` and `deepseek`, the value `20` is the default limit.
For `local`, set `subagents.globalConcurrencyLimit` to `1`. The profile sets this value for you.
The local backend has one generation slot (`-np 1`).

**Caution:** Give a local Crew short briefs with numbered steps and a check command.
Local models are not reliable in long tool loops.

## Add a Crew profile

1. Copy an existing profile to `~/.pi/agent/profiles/pi-subagents/<name>.json`.
2. Set a full `provider/id` in `subagents.agentOverrides.<agent>.model` for each of the eight Crew agents.
3. Keep `disabled: true` in these six entries of `subagents.agentOverrides`:
   - `claude-code`
   - `claude-code-writer`
   - `cursor-agent`
   - `cursor-agent-writer`
   - `codex-exec`
   - `codex-exec-writer`
4. Set `subagents.globalConcurrencyLimit` for the profile.
5. Load the new profile with `/subagents-load-profile <name>`.

A profile load replaces the agent overrides. A profile without the six disabled entries can make those agents active.

## Incidents

Use one row for each incident. Use `lost the thread` or `the gate stopped useful work` as the type.

| Date | Session | Lead model | Crew profile | Type | Detail (one line) |
| --- | --- | --- | --- | --- | --- |

## Measure the pilot

The gate writes a marker to `~/.pi/agent/lead/gate-sessions.log` when a saved session starts or resumes with the gate on.
A Lead model change also writes a marker.
Each marker has a UTC time, a session file path, the Lead model and the Crew label, with tabs between fields.
With the gate on, the Crew label is the profile name or `worker=<model>` if the profile name is not available.
The three pilot profiles have different worker models.
If a session starts with the gate off and its file is in the log, Pi writes `gate=off` in the Crew field.

The script accepts markers for regular `.jsonl` files in all project directories under `~/.pi/agent/sessions/`.
A marker with the gate on starts an interval. The next marker for that file ends the interval.
After a `gate=off` marker, the script does not count entries until the next marker with the gate on.
The script counts only entries in these intervals and in the UTC report window.

The report shows how many markers the script skipped and why.
If the marker file does not exist or has no data, the report has no sessions.

The marker gives the Crew label. Each assistant turn and its tool results use the model of that turn if available.
If a turn has no model, the script uses the Lead model from the marker.

**Caution:** Do not resume a pilot session without `PI_LEAD_GATE=1`.
The script cannot detect a temporary pause from `/direct`.
If you resume a pilot session without the gate, add a row to the incident table.
Use `the gate stopped useful work` as the type and give the resume time in the detail.

Run this command to write the pilot report. It does not change the baseline report.

```sh
cd ~/.pi/agent
nice -n 19 taskset -c 0-7 timeout 600 python3 -I research/scratch/hierarchy/baseline/metrics.py \
  --session-list "$HOME/.pi/agent/lead/gate-sessions.log" --start-date 2026-11-21 \
  --as-of 2026-11-27T23:59:59.999999+00:00 > research/scratch/hierarchy/pilot_2026-11-21.md
```
