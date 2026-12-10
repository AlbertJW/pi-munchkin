// harness-reach (2026-12-08): check each important setting where it is READ, not where it is written.
// Why: 2026-12-08 found five silent no-ops (concurrency key in a file nobody read, nudges limited to one
// provider, rules in a file subagents never load, gate env never set, compaction knob Blackhole ignores).
// Each looked right where it was written. These tests ask the consuming package's own loader.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const HOME = homedir()
const AGENT = join(HOME, '.pi', 'agent')
const NM = join(AGENT, 'npm', 'node_modules')
const json = (p) => JSON.parse(readFileSync(p, 'utf8'))
const settings = json(join(AGENT, 'settings.json'))

test('subagent concurrency: pi-subagents config file matches a mode and no dead copy exists', () => {
  const cfg = json(join(AGENT, 'extensions', 'subagent', 'config.json'))
  const modes = json(join(AGENT, 'model-modes.json'))
  const variants = Object.values(modes.modes ?? modes).map((m) => m?.subagentConfig).filter(Boolean)
  assert.ok(variants.length >= 2, 'model-modes.json has per-mode subagentConfig')
  assert.ok(variants.some((v) => v.globalConcurrencyLimit === cfg.globalConcurrencyLimit &&
    v.maxActiveAsyncRunsPerSession === cfg.maxActiveAsyncRunsPerSession),
  `extensions/subagent/config.json (${cfg.globalConcurrencyLimit}/${cfg.maxActiveAsyncRunsPerSession}) matches no mode`)
  // pi-subagents never reads this key from settings.json: a value here is a silent no-op.
  assert.equal(settings.subagents?.globalConcurrencyLimit, undefined)
})

test('Blackhole: the loader sees compactAfterRatio 0.75 and thresholds follow it', async () => {
  const { loadUnifiedConfig } = await jiti.import(join(NM, 'pi-blackhole', 'src', 'core', 'unified-config.ts'))
  const { compactThresholdTokens } = await jiti.import(join(NM, 'pi-blackhole', 'src', 'om', 'model-budget.ts'))
  const cfg = loadUnifiedConfig(HOME)
  assert.equal(cfg.compactAfterRatio, 0.75)
  assert.equal(compactThresholdTokens(cfg, 65536), 49152)
  assert.equal(compactThresholdTokens(cfg, 131072), 98304)
})

test('hashline: the package config path has autoRead off', async () => {
  const { readConfig } = await jiti.import(join(NM, 'pi-hashline-edit-pro', 'src', 'config.ts'))
  const cfg = await readConfig()
  assert.equal(cfg.autoRead, false)
})

test('Lead gate: on by default and nothing in the shell environment turns it off', () => {
  assert.notEqual(process.env.PI_LEAD_GATE, '0', 'PI_LEAD_GATE=0 is set in this environment')
  const src = readFileSync(join(AGENT, 'extensions', 'delegation-nudge.ts'), 'utf8')
  assert.match(src, /process\.env\.PI_LEAD_GATE !== '0'/)
  for (const f of ['.bashrc', '.profile', '.bash_profile', '.zshrc']) {
    const p = join(HOME, f)
    if (!existsSync(p)) continue
    assert.doesNotMatch(readFileSync(p, 'utf8'), /PI_LEAD_GATE=0|PI_ORCH_NUDGE=0/, f)
  }
})

test('subagents inherit AGENTS.md and never load APPEND_SYSTEM.md', async () => {
  const { discoverAgents } = await import(join(NM, 'pi-subagents', 'src', 'agents', 'agents.js'))
  const { agents } = discoverAgents(HOME, 'both', 'llama-swap', { projectTrusted: true })
  for (const name of ['scout', 'worker', 'researcher', 'delegate', 'oracle', 'quality-reviewer']) {
    const agent = agents.find((a) => a.name === name)
    assert.ok(agent, `${name} is discovered`)
    // child-launch.js: noContextFiles = !inheritProjectContext -> false would drop ~/.pi/agent/AGENTS.md.
    assert.notEqual(agent.inheritProjectContext, false, `${name} loses AGENTS.md`)
  }
  // child-session.js: an empty append list keeps the operator's APPEND_SYSTEM.md out of children.
  const childSession = readFileSync(join(NM, 'pi-subagents', 'src', 'runs', 'shared', 'child-session.js'), 'utf8')
  assert.match(childSession, /appendSystemPrompt: launch\.appendSystemPrompt !== undefined \? \[launch\.appendSystemPrompt\] : \[\]/)
  assert.ok(existsSync(join(AGENT, 'AGENTS.md')))
  // The safety rules must be in the file children get ("Commands + safety" before the 2026-12-10 rewrite).
  assert.match(readFileSync(join(AGENT, 'AGENTS.md'), 'utf8'), /^## (Guardrails|Commands \+ safety)$/m)
})

test('own prompts name no model', () => {
  const files = ['APPEND_SYSTEM.md', 'AGENTS.md', 'agents/quality-reviewer.md', 'prompts/brief.md', 'prompts/work-review.md',
    ...['agent-workspace-linux', 'gaussian-lab', 'linux-games', 'sight', 'site-crawl', 'visual-qa', 'work-review'].map((s) => `skills/${s}/SKILL.md`)]
  for (const f of files) {
    // Frontmatter is config (extension paths), not prompt text.
    const body = readFileSync(join(AGENT, f), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '')
    assert.doesNotMatch(body, /\b(claude|qwen|codex|deepseek|gpt-?\d|opus|sonnet|haiku|gemma|gemini|llama-?\d)\b/i, f)
  }
})

test('pinned packages stay pinned', () => {
  const specs = settings.packages.map((p) => (typeof p === 'string' ? p : p.source))
  const cul = specs.find((s) => s.includes('@agent-sh/computer-use-linux'))
  assert.match(cul, /@\d+\.\d+\.\d+$/, 'computer-use-linux must carry an exact version')
})
