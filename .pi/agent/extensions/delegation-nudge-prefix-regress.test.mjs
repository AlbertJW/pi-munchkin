// Regression coverage for the Pi prompt-prefix fix (2026-12-14).
//
// Pi's prepareLoadout hiddenDeclarations API lets the gate keep tools active and callable while
// leaving them out of the declarations sent to the model. The gate keeps the activation loaders
// (web_enable, tool_search) active so pi-web-access/MCP do not re-add them, hides them from every
// model request, and keeps the direct-mode set available for /direct.
//
// Wire-level proof was captured with the installed Pi executable and a scripted OpenAI-compatible
// receiver (DSH workspace evidence prefix-wire-test/wire-churn.py). These tests cover the hook.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const { default: loadExtension } = await jiti.import('./delegation-nudge.ts')

const LOADOUT_TOOL = 'lead_loadout_hook'
const LOADERS = ['web_enable', 'tool_search']

function fakePi(t) {
  const home = mkdtempSync(join(tmpdir(), 'prefix-regress-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const agent = join(home, '.pi', 'agent')
  const roots = { lead: join(agent, 'lead'), readOnly: [join(agent, 'artifacts')], research: join(agent, 'research') }
  for (const root of [roots.lead, ...roots.readOnly, join(roots.research, 'nested', 'scratch')]) {
    mkdirSync(root, { recursive: true })
  }
  const vars = {
    HOME: home, PI_CODING_AGENT_DIR: agent, PI_LEAD_GATE: '1',
    PI_LEAD_GATE_READS: undefined, PI_SUBAGENT_CHILD: undefined, PI_ORCH_NUDGE: undefined,
  }
  for (const [name, value] of Object.entries(vars)) {
    const old = process.env[name]
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old })
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  const events = new Map()
  const commands = new Map()
  const tools = new Map()
  const ctx = {
    cwd: home, hasUI: true, isIdle: () => true, isProjectTrusted: () => true,
    model: { provider: 'llama-swap', id: 'qwen4-35b-a3b-strata-rco-iq3xxs-256k' },
    modelRegistry: { getAvailable: () => [] },
    sessionManager: { getSessionFile: () => undefined },
    ui: { notify: () => {} },
  }
  let activeTools = ['bash', 'read', 'write', 'subagents_enable', 'chrome_click', ...LOADERS]
  const getActiveTools = () => [...activeTools]
  const setActiveTools = (names) => { activeTools = [...names] }
  loadExtension({
    on: (name, handler) => events.set(name, handler),
    registerCommand: (name, command) => commands.set(name, command),
    registerTool: (tool) => {
      tools.set(tool.name, tool)
      if (tool.defaultActive && !activeTools.includes(tool.name)) activeTools.push(tool.name)
    },
    getActiveTools, setActiveTools,
  })
  const emit = (type, event = {}) => events.get(type)?.({ type, ...event }, ctx)
  const hiddenFor = (names) => tools.get(LOADOUT_TOOL).prepareLoadout({
    declared: names.map((name) => ({ name })),
    callable: [], registered: [], getExposure: () => 'direct', getNamespace: () => undefined,
    getPromptGuidelines: () => [],
  }).hiddenDeclarations
  return {
    home, ctx, emit, getActiveTools, hiddenFor,
    hidden: () => hiddenFor(getActiveTools()),
    input: (source) => emit('input', { source, streamingBehavior: undefined }),
    beforeStart: (prompt) => emit('before_agent_start', { messageType: 'user', prompt }),
    direct: () => commands.get('direct').handler('', ctx),
  }
}

test('gated loadout hides non-lead tools and keeps the activation loaders active', (t) => {
  const pi = fakePi(t)
  pi.emit('session_start')
  assert.deepEqual(pi.getActiveTools().sort(),
    ['lead_loadout_hook', 'read', 'subagents_enable', 'tool_search', 'web_enable', 'write'].sort())
  const hidden = pi.hidden()
  assert.ok(hidden.includes('web_enable'))
  assert.ok(hidden.includes('tool_search'))
  assert.ok(hidden.includes(LOADOUT_TOOL))
  // A declared non-lead tool is hidden even if an extension reactivates it.
  const hook = pi.hiddenFor(['bash', 'read', 'web_enable'])
  assert.ok(hook.includes('bash'))
  assert.ok(!hook.includes('read'))
})

test('/direct exposes direct work tools but keeps the activation loaders hidden', async (t) => {
  const pi = fakePi(t)
  pi.emit('session_start')
  await pi.direct()
  pi.input('rpc')
  pi.beforeStart('Run this check directly')
  assert.ok(pi.getActiveTools().includes('bash'), 'direct: bash active')
  const hidden = pi.hiddenFor(pi.getActiveTools())
  assert.ok(!hidden.includes('bash'), 'direct: bash declared')
  assert.ok(!hidden.includes('chrome_click'), 'direct: chrome declared')
  assert.ok(hidden.includes('web_enable'), 'direct: loader hidden')
  assert.ok(hidden.includes('tool_search'), 'direct: loader hidden')
  pi.emit('agent_start')
  pi.emit('agent_settled')
  const after = pi.hiddenFor(pi.getActiveTools())
  assert.ok(after.includes(LOADOUT_TOOL))
  assert.ok(after.includes('web_enable'))
  assert.ok(after.includes('tool_search'))
})
