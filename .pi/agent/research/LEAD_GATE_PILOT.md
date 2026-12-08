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

## Use the gate

The gate blocks `then_run` on all tools. Give the build or test to a worker.
The gate blocks changes to files with more than one hard link.
A direct read of such a file uses the read budget, also in a permitted root.

A user or RPC prompt resets the read budget if it is the only input and starts a run from idle.
A prompt that Pi rejects or an extension handles does not reset the budget or consume `/direct`.
An extension message does not reset the budget or consume `/direct`.

Send one prompt at a time. Wait for Pi to finish the run before you send the next prompt.
Pi starts a new input count when a run starts or ends.
If Pi counts more than one input before a run starts, that start does not reset the budget or change `/direct`.

`/direct` turns the gate off through the end of the next run that starts from one user or RPC input.
The gate stays off for retries and other automatic steps of that run.
A prompt from the queue does not reset the budget, consume `/direct`, or end the bypass.
The gate stays off while `/direct` is active.
In print mode, `/direct` has no effect on the next Pi invocation.

The Crew profile controls reviews. `/reviewer` shows this in a pilot session.
The model picker checks the effective role model before it changes a model because of a plan limit.
If it cannot get the role model, it does not change the model.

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

With the gate on, the Crew label is `worker=<model>`. The marker uses the effective worker model.
If the gate cannot get that model, the label is `worker=unknown`.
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
