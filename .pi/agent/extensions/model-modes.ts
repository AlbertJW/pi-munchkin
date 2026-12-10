// /local and /cloud: switch everything at once - this session's model, the default model for new sessions,
// the reviewer and all subagents. The two setups are in ~/.pi/agent/model-modes.json; subagent mappings are the
// saved profiles profiles/pi-subagents/{local,cloud}.json (cloud = snapshot of the cloud setup on 2026-12-06).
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

export default function (pi: any) {
  for (const name of ['local', 'cloud'] as const) {
    pi.registerCommand(name, {
      description: name === 'local'
        ? 'Use local Qwen4 (RCO IQ3_XXS, 256K, Strata) for everything: this session, new sessions, reviewer and subagents'
        : 'Go back to the cloud setup: Opus 5.5 session and reviewer, Sol/Luna subagents',
      handler: async (_args, ctx) => {
        const mode = readJson('model-modes.json')[name]
        const [provider, ...rest] = mode.model.split('/')
        const id = rest.join('/')
        // a session opened before a local profile was renamed still has the old model list: re-read models.json (no network)
        if (name === 'local') {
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

        // concurrency lives in extensions/subagent/config.json (read at session start)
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
          `${name === 'local' ? 'Local' : 'Cloud'} mode on.`,
          `Model: ${mode.model}${ok ? '' : ' (could not switch this session; new sessions will use it)'}`,
          `Reviewer: ${mode.reviewer.model ?? mode.reviewer.mode}`,
          `Subagents: profile ${mode.subagentsProfile} (default ${profile.defaultModel}, ${subCfg.globalConcurrencyLimit} at a time, ${subCfg.maxActiveAsyncRunsPerSession} async run(s); new sessions)`,
        ]
        if (name === 'local') lines.push('Local Qwen4 fills both GPUs: close games first, or pick "Qwen4 ... (gaming)" in /models.')
        ctx.ui.notify(lines.join('\n'), ok ? 'info' : 'warning')
      },
    })
  }
}
