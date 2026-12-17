// extensions/model-picker.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

const dir = mkdtempSync(join(tmpdir(), 'model-picker-'))
process.env.PI_MODEL_COOLDOWN = join(dir, 'cooldown.json')
process.env.PI_MODEL_PREFS = join(dir, 'prefs.json')
writeFileSync(process.env.PI_MODEL_PREFS, JSON.stringify({ failover: { 'openai-codex': 'claude-bridge/claude-opus-5-5' } }))
const pkgs = new URL('../npm/node_modules/@earendil-works/', import.meta.url).pathname
const jiti = createJiti(import.meta.url, {
  fsCache: false,
  alias: { '@earendil-works/pi-coding-agent': pkgs + 'pi-coding-agent/dist/index.js', '@earendil-works/pi-tui': pkgs + 'pi-tui/dist/index.js' },
})
const mod = await jiti.import('./model-picker.ts')

function load() {
  const hooks = {}
  const pi = { on: (t, fn) => (hooks[t] ||= []).push(fn), registerCommand() {}, registerShortcut() {}, events: { on() {}, emit() {} } }
  mod.default(pi)
  return hooks
}
const cooldown = () => (existsSync(process.env.PI_MODEL_COOLDOWN) ? JSON.parse(readFileSync(process.env.PI_MODEL_COOLDOWN, 'utf8')) : {})
const limitText = 'State: failed\nError: Claude quota exceeded — rate limit (five_hour). You have hit your 5-hour limit · resets 9:30pm'

test('isControlCall tells run control from launches', () => {
  assert.equal(mod.isControlCall({ action: 'status', id: 'x' }), true)
  assert.equal(mod.isControlCall({ options: { action: 'interrupt' }, id: 'x' }), true)
  assert.equal(mod.isControlCall({ agent: 'worker', task: 't' }), false)
  assert.equal(mod.isControlCall({ tasks: [{ agent: 'scout', task: 't' }] }), false)
})

test('a status result quoting an old limit error does not put the plan on cooldown', async (t) => {
  t.after(() => rmSync(process.env.PI_MODEL_COOLDOWN, { force: true }))
  const hooks = load()
  for (const fn of hooks.tool_result) await fn({ toolName: 'subagent', toolCallId: 's1', input: { action: 'status', id: 'old' }, content: [{ type: 'text', text: limitText }] })
  assert.equal(cooldown()['claude-bridge/*'], undefined)
})

test('a launch result with a limit error still records the cooldown', async (t) => {
  t.after(() => rmSync(process.env.PI_MODEL_COOLDOWN, { force: true }))
  const hooks = load()
  for (const fn of hooks.tool_result) await fn({ toolName: 'subagent', toolCallId: 'l1', input: { agent: 'worker', task: 't' }, content: [{ type: 'text', text: limitText }] })
  assert.equal(typeof cooldown()['claude-bridge/*'], 'number')
})

test('status calls are not rewritten by failover', async (t) => {
  t.after(() => rmSync(process.env.PI_MODEL_COOLDOWN, { force: true }))
  writeFileSync(process.env.PI_MODEL_COOLDOWN, JSON.stringify({ 'openai-codex/gpt-6.2-sol': Date.now() + 3600_000 }))
  const hooks = load()
  const input = { action: 'status', id: 'x' }
  const ctx = { model: { provider: 'claude-bridge', id: 'claude-opus-5-5' }, modelRegistry: { getAvailable: () => [{ provider: 'claude-bridge', id: 'claude-opus-5-5' }, { provider: 'openai-codex', id: 'gpt-6.2-sol' }], find: (p, id) => ({ provider: p, id }) }, cwd: dir }
  for (const fn of hooks.tool_call) await fn({ toolName: 'subagent', toolCallId: 's2', input }, ctx)
  assert.equal(input.model, undefined)
  const launch = { agent: 'worker', task: 't', model: 'openai-codex/gpt-6.2-sol' }
  for (const fn of hooks.tool_call) await fn({ toolName: 'subagent', toolCallId: 'l2', input: launch }, ctx)
  assert.equal(launch.model, 'claude-bridge/claude-opus-5-5')
})

test.after(() => rmSync(dir, { recursive: true, force: true }))
