// /mac mode contract. First block (written before /mac existed): 'mac' registers alongside 'local'/'cloud' and every
// pin points at macbook/qwen4-35b. Second block (2026-12-14): /mac behaves like /local - same per-model settings,
// identical profiles and single-stream config, and the tool_call hook pins subagents to the session's own model.
// Run: node --test ~/.pi/agent/extensions/model-modes.test.mjs (reads the live config files under ~/.pi/agent).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const AGENT = join(homedir(), '.pi', 'agent')
const MODEL = 'macbook/qwen4-35b'
const json = (p) => JSON.parse(readFileSync(p, 'utf8'))
const SUBAGENTS = ['scout', 'researcher', 'evidence-auditor', 'worker', 'reviewer', 'quality-reviewer', 'oracle', 'delegate']

function hasFallbackModels(value) {
  if (Array.isArray(value)) return value.some(hasFallbackModels)
  if (value && typeof value === 'object') return Object.entries(value).some(([k, v]) => k === 'fallbackModels' || hasFallbackModels(v))
  return false
}

test('model-modes.json registers a mac mode on macbook/qwen4-35b', () => {
  const mac = json(join(AGENT, 'model-modes.json')).mac
  assert.ok(mac && typeof mac === 'object', 'model-modes.json has a mac mode entry')
  assert.equal(mac.model, MODEL, 'mac mode model is macbook/qwen4-35b')
  assert.ok(mac.reviewer && typeof mac.reviewer === 'object', 'mac mode has a reviewer object')
  assert.equal(mac.autoMap && mac.autoMap['*'], MODEL, 'mac autoMap maps * to macbook/qwen4-35b')
  assert.equal(mac.subagentsProfile, 'mac', 'mac subagentsProfile is mac')
})

test('profiles/pi-subagents/mac.json pins every subagent to macbook/qwen4-35b', () => {
  const path = join(AGENT, 'profiles', 'pi-subagents', 'mac.json')
  assert.ok(existsSync(path), 'profiles/pi-subagents/mac.json exists')
  const profile = json(path)
  const sub = profile.subagents
  assert.ok(sub && typeof sub === 'object', 'mac profile has a subagents object')
  for (const name of SUBAGENTS) {
    const override = sub.agentOverrides && sub.agentOverrides[name]
    assert.equal(override && override.model, MODEL, `mac profile pins ${name} to ${MODEL}`)
  }
  assert.equal(sub.defaultModel, MODEL, 'mac profile defaultModel is macbook/qwen4-35b')
  assert.ok(!hasFallbackModels(profile), 'mac profile has no fallbackModels key')
})

test('model-modes.ts registers mac without binary local/cloud text', () => {
  const src = readFileSync(join(AGENT, 'extensions', 'model-modes.ts'), 'utf8')
  const loop = src.match(/for \(const name of \[[^\]]*\]/)
  assert.ok(loop && loop[0].includes("'mac'"), 'model-modes.ts registration array includes mac')
  assert.doesNotMatch(src, /name === 'local'\s*\?\s*'Use local/, 'description is not a binary local/cloud ternary')
  assert.doesNotMatch(src, /name === 'local' \? 'Local' : 'Cloud'/, 'notify label is not a binary local/cloud ternary')
})
// 2026-12-14: /mac must behave like /local - one model for every role, one stream, applied in the running session.
const mm = await import(join(AGENT, 'extensions', 'model-modes.ts'))
const MODES = json(join(AGENT, 'model-modes.json'))
const LOCAL = MODES.local.model

test('sessionMode judges the mode by the session model, not the shared files', () => {
  assert.equal(mm.sessionMode(MODES, { provider: 'macbook', id: 'qwen4-35b' }), 'mac')
  assert.equal(mm.sessionMode(MODES, { provider: LOCAL.split('/')[0], id: LOCAL.split('/').slice(1).join('/') }), 'local')
  assert.equal(mm.sessionMode(MODES, { provider: 'openai-codex', id: 'gpt-6.3-astra' }), undefined)
})

test('a mac session pins single, parallel, chain and workflow targets to the mac model, one stream', () => {
  const single = { agent: 'scout', task: 't' }
  mm.pinSubagentCall(single, MODEL); assert.equal(single.model, MODEL)
  const stale = { agent: 'scout', task: 't', model: LOCAL + ':low' } // what another session's /local produced
  mm.pinSubagentCall(stale, MODEL); assert.equal(stale.model, MODEL + ':low')
  const cloud = { agent: 'worker', task: 't', model: 'openai-codex/gpt-6-luna' }
  mm.pinSubagentCall(cloud, MODEL); assert.equal(cloud.model, MODEL)
  const par = { tasks: [{ agent: 'scout', task: 'a' }, { agent: 'reviewer', task: 'b', model: 'inherit' }] }
  assert.equal(mm.pinSubagentCall(par, MODEL), 2); assert.deepEqual(par.tasks.map((t) => t.model), [MODEL, MODEL])
  const chain = { chain: [{ agent: 'scout', task: 'a' }, { agent: 'worker', task: 'b' }] }
  mm.pinSubagentCall(chain, MODEL); assert.ok(chain.chain.every((t) => t.model === MODEL))
  const wf = { workflow: 'parallel', args: { tasks: [{ agent: 'scout', task: 'a' }, { agent: 'scout', task: 'b' }] } }
  mm.pinSubagentCall(wf, MODEL)
  assert.ok(wf.args.tasks.every((t) => t.model === MODEL)); assert.equal(wf.globalConcurrencyLimit, 1)
})

test('control actions are left alone', () => {
  const st = { action: 'status', id: 'x' }
  assert.equal(mm.pinSubagentCall(st, MODEL), 0); assert.deepEqual(st, { action: 'status', id: 'x' })
})

test('the tool_call hook pins only in local/mac sessions', async () => {
  let hook
  mm.default({ on: (ev, fn) => { if (ev === 'tool_call') hook = fn }, registerCommand: () => {} })
  const macCall = { toolName: 'subagent', input: { agent: 'scout', task: 't', model: LOCAL } }
  await hook(macCall, { model: { provider: 'macbook', id: 'qwen4-35b' } }); assert.equal(macCall.input.model, MODEL)
  const cloudCall = { toolName: 'subagent', input: { agent: 'scout', task: 't', model: 'openai-codex/gpt-6-luna' } }
  await hook(cloudCall, { model: { provider: 'claude-bridge', id: 'claude-opus-5-5' } })
  assert.equal(cloudCall.input.model, 'openai-codex/gpt-6-luna')
  const other = { toolName: 'bash', input: { command: 'ls' } }
  await hook(other, { model: { provider: 'macbook', id: 'qwen4-35b' } }); assert.deepEqual(other.input, { command: 'ls' })
})

test('mac has the same per-model settings as local (thinking, compaction, sampling)', () => {
  const s = json(join(AGENT, 'settings.json'))
  assert.equal(s.modelThinkingLevels[MODEL], s.modelThinkingLevels[LOCAL])
  assert.deepEqual(s.compaction.modelOverrides[MODEL], s.compaction.modelOverrides[LOCAL])
  const m = json(join(AGENT, 'models.json')).providers
  const loc = m['llama-swap'].models.find((x) => x.id === LOCAL.split('/')[1])
  const mac = m.macbook.models.find((x) => x.id === 'qwen4-35b')
  assert.deepEqual(mac.samplingParams, loc.samplingParams)
})

test('mac and local profiles and subagent configs are identical apart from the model', () => {
  const strip = (p) => JSON.stringify(json(p)).replaceAll(LOCAL, 'M').replaceAll(MODEL, 'M')
  assert.equal(strip(join(AGENT, 'profiles/pi-subagents/mac.json')), strip(join(AGENT, 'profiles/pi-subagents/local.json')))
  assert.deepEqual(MODES.mac.subagentConfig, MODES.local.subagentConfig)
  assert.equal(MODES.mac.subagentConfig.globalConcurrencyLimit, 1)
  assert.equal(MODES.mac.subagentConfig.maxActiveAsyncRunsPerSession, 1)
})
