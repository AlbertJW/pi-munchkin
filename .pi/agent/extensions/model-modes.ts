// /local, /mac and /cloud: switch everything at once - this session's model, the default model for new sessions,
// the reviewer and all subagents. Documented in ~/.pi/agent/SETUP.md ("Model modes"); test: model-modes.test.mjs.
//
// Where each part lives (all under ~/.pi/agent):
//   model-modes.json                 per mode: model, reviewer, autoMap, subagentsProfile, subagentConfig
//   profiles/pi-subagents/<p>.json   the subagent mapping, copied into settings.json `subagents`
//   extensions/subagent/config.json  concurrency and async-run limits (pi-subagents reads them only at load)
//   model-prefs.json                 reviewer and autoMap (used by model-picker.ts)
// The cloud profile is a snapshot of the hand-made cloud setup (2026-12-06); re-snapshot it after changing that setup.
//
// /local and /mac are single-model, single-stream modes: every role on one model, one subagent at a time.
// Two things make that hold in the session that chose the mode (2026-12-14):
//   1. The command calls ctx.reload(), so pi-subagents applies the new concurrency now, not only in new sessions.
//   2. A tool_call hook pins every subagent target to the session's own model. The files above are shared by all
//      pi sessions, so a later /local in another session used to send a /mac session's subagents to
//      127.0.0.1:8080 (seen 2026-12-14 16:03: scout failed with ECONNREFUSED).
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const AGENT = join(homedir(), '.pi', 'agent')
const readJson = (f: string) => JSON.parse(readFileSync(join(AGENT, f), 'utf8'))
const writeJson = (f: string, v: unknown) => {
  const p = join(AGENT, f)
  writeFileSync(p + '.tmp', JSON.stringify(v, null, 2) + '\n')
  renameSync(p + '.tmp', p)
}

// Per-mode command description and notify label. Keep the models out of the cloud text: that setup changes by hand.
const MODE_TEXT = {
  local: {
    description: 'Use local Qwen4 (RCO IQ3_XXS, 256K, Strata) for everything: this session, new sessions, reviewer and subagents',
    label: 'Local',
  },
  cloud: {
    description: 'Go back to the cloud setup in model-modes.json: cloud session model, reviewer and subagents',
    label: 'Cloud',
  },
  mac: {
    description: 'Use the macbook Qwen4 (35B-A3B) for everything: this session, new sessions, reviewer and subagents',
    label: 'Mac',
  },
}
// Modes whose sessions pin all subagents to the session model (see the tool_call hook below).
const SINGLE_MODEL_MODES = ['local', 'mac'] as const

// The single-model mode a session is in, judged by its own model (not by the shared files).
export function sessionMode(modes: any, model: any): string | undefined {
  if (!model) return undefined
  const key = `${model.provider}/${model.id}`
  return SINGLE_MODEL_MODES.find((n) => modes?.[n]?.model === key)
}

// Pin every subagent target in a tool call to `model` and keep it to one stream. Mutates `input` in place
// (pi's contract for changing tool arguments). Returns the number of targets pinned.
// Targets: the call itself (single run), `tasks` (parallel), `chain`, and the same two inside workflow `args`.
// A `:thinking` suffix on the old model is kept; any other model (local, cloud, 'inherit') is replaced.
// Calls with `action` (status, interrupt, resume, stop ...) name no model and pass unchanged.
export function pinSubagentCall(input: any, model: string): number {
  if (!input || typeof input !== 'object') return 0
  if (input.action) return 0 // status, interrupt, resume ... carry no model
  const targets: any[] = []
  const add = (list: any) => { if (Array.isArray(list)) for (const t of list) if (t && typeof t === 'object') targets.push(t) }
  if (input.agent || input.task || input.model !== undefined) targets.push(input)
  add(input.tasks); add(input.chain)
  if (input.args && typeof input.args === 'object') { add(input.args.tasks); add(input.args.chain) }
  for (const t of targets) {
    const thinking = typeof t.model === 'string' && t.model.includes(':') ? t.model.slice(t.model.lastIndexOf(':')) : ''
    t.model = model + thinking
  }
  if (input.workflow !== undefined) input.globalConcurrencyLimit = 1
  if (input.concurrency !== undefined) input.concurrency = 1
  return targets.length
}

export default function (pi: any) {
  // Runs for every subagent call in every session; acts only when the session's model is the /local or /mac model.
  // Cloud sessions keep whatever model the call or model-picker.ts chose.
  pi.on('tool_call', async (event: any, ctx: any) => {
    if (event.toolName !== 'subagent' || !event.input) return undefined
    let modes
    try { modes = readJson('model-modes.json') } catch { return undefined }
    const name = sessionMode(modes, ctx.model)
    if (!name) return undefined
    pinSubagentCall(event.input, modes[name].model)
    return undefined
  })

  for (const name of ['local', 'cloud', 'mac'] as const) {
    pi.registerCommand(name, {
      description: MODE_TEXT[name].description,
      handler: async (_args, ctx) => {
        const mode = readJson('model-modes.json')[name]
        const [provider, ...rest] = mode.model.split('/')
        const id = rest.join('/')
        // a session opened before models.json changed (a renamed local profile, a new macbook entry) still has the
        // old model list: re-read models.json for this provider (no network). Cloud providers are left alone.
        if (name !== 'cloud') {
          try {
            await ctx.modelRegistry.refresh({ providers: [provider], allowNetwork: false })
          } catch {
            // keep the list this session already has; the check below reports a missing model
          }
        }
        const model = ctx.modelRegistry.getAvailable().find((m: any) => m.provider === provider && m.id === id)
        if (!model) return ctx.ui.notify(`/${name}: model ${mode.model} is not available`, 'error')

        // subagents: the profile owns the whole mapping; unrelated subagent settings survive
        const profile = readJson(`profiles/pi-subagents/${mode.subagentsProfile}.json`).subagents
        const settings = readJson('settings.json')
        settings.subagents = { ...(settings.subagents || {}), ...profile, agentOverrides: { ...profile.agentOverrides } }
        delete settings.subagents.globalConcurrencyLimit // not a settings key; pi-subagents reads it only from config.json
        settings.defaultProvider = provider
        settings.defaultModel = id
        writeJson('settings.json', settings)

        // concurrency lives in extensions/subagent/config.json (read at load; the reload at the end applies it)
        const subCfgFile = 'extensions/subagent/config.json'
        const subCfg = { ...readJson(subCfgFile), ...(mode.subagentConfig || {}) }
        writeJson(subCfgFile, subCfg)

        const prefs = readJson('model-prefs.json')
        prefs.reviewer = mode.reviewer
        // the auto-reviewer maps a session provider to a model; in local mode that must be local too,
        // otherwise /reviewer auto would quietly send reviews to a cloud model
        if (mode.autoMap) prefs.autoMap = mode.autoMap
        writeJson('model-prefs.json', prefs)

        const ok = await pi.setModel(model)
        const lines = [
          `${MODE_TEXT[name].label} mode on.`,
          `Model: ${mode.model}${ok ? '' : ' (could not switch this session; new sessions will use it)'}`,
          `Reviewer: ${mode.reviewer.model ?? mode.reviewer.mode}`,
          `Subagents: profile ${mode.subagentsProfile} (default ${profile.defaultModel}, ${subCfg.globalConcurrencyLimit} at a time, ${subCfg.maxActiveAsyncRunsPerSession} async run(s); applied now by reload)`,
        ]
        if (name === 'local') lines.push('Local Qwen4 fills both GPUs: close games first, or pick "Qwen4 ... (gaming)" in /models.')
        if (name !== 'cloud') lines.push(`Every subagent in this session runs on ${mode.model}, one at a time.`)
        ctx.ui.notify(lines.join('\n'), ok ? 'info' : 'warning')
        // apply the subagent mapping and concurrency now, not only in new sessions (pi-subagents reads them at load)
        try { await ctx.reload() } catch { ctx.ui.notify('Reload failed: run /reload to apply the subagent settings now.', 'warning') }
      },
    })
  }
}
