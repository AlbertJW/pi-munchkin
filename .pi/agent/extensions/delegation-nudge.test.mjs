import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveEffectiveSubagentModel } from '../npm/node_modules/pi-subagents/src/runs/shared/model-resolution.js'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const { default: loadExtension, decideGateCall, isAllowedGatePath, isRealPrompt } =
  await jiti.import('./delegation-nudge.ts')

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'delegation-nudge-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const agent = join(home, '.pi', 'agent')
  const roots = { lead: join(agent, 'lead'), readOnly: [join(agent, 'artifacts')], research: join(agent, 'research') }
  for (const root of [roots.lead, ...roots.readOnly, join(roots.research, 'nested', 'scratch')]) {
    mkdirSync(root, { recursive: true })
  }
  return { agent, cwd: home, home, roots, readBudget: 3 }
}

function fakePi(t, env, provider = 'test-provider') {
  const opts = fixture(t)
  const vars = {
    HOME: opts.home, PI_LEAD_GATE: '1', PI_LEAD_GATE_READS: undefined, PI_SUBAGENT_CHILD: undefined,
    PI_ORCH_NUDGE: undefined, ...env,
  }
  for (const [name, value] of Object.entries(vars)) {
    const old = process.env[name]
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old })
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  const events = new Map()
  const commands = new Map()
  const notices = []
  const ctx = {
    cwd: opts.cwd,
    model: { provider, id: 'test-model' },
    sessionManager: { getSessionFile: () => undefined },
    ui: { notify: (text) => notices.push(text) },
  }
  loadExtension({
    on: (name, handler) => events.set(name, handler),
    registerCommand: (name, command) => commands.set(name, command),
  })
  return {
    ...opts, ctx, notices,
    emit: (type, event) => events.get(type)?.({ type, ...event }, ctx),
    call: (toolName, input = {}) => events.get('tool_call')({ toolName, input }, ctx),
    input: (source, text, streamingBehavior) => events.get('input')({ source, text, streamingBehavior }, ctx),
    start: (prompt) => events.get('before_agent_start')({ messageType: 'user', prompt }, ctx),
    deliver: (text) => events.get('message_start')?.({ message: { role: 'user', content: [{ type: 'text', text }] } }, ctx),
    direct: () => commands.get('direct').handler('', ctx),
    result: (toolName, text = '') => events.get('tool_result')({ toolName, content: [{ type: 'text', text }] }, ctx),
  }
}

const gated = { mode: 'gated', readsUsed: 0 }
const free = { allow: true, debit: 0, reason: undefined }

// These tests drive both the exported policy and the hooks that apply it.
test('gate off blocks no tools and retains the sixth-call note for claude-bridge', async (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE: undefined }, 'claude-bridge')
  await pi.direct()
  assert.match(pi.notices.at(-1), /gate is off/)
  for (const tool of ['bash', 'chrome_click', 'write', 'rsync', 'read', 'bg_wait']) {
    assert.equal(pi.call(tool), undefined)
  }
  for (let i = 0; i < 4; i++) assert.equal(pi.result('read', 'x'.repeat(3_999)), undefined)
  assert.equal(pi.result('read', 'x'.repeat(4_003)), undefined)
  pi.input('extension', 'Inspect subagent updates above…')
  assert.match(pi.result('read', 'xx').content.at(-1).text, /6 direct tool calls/)
  // The pre-gate nudge resets for messageType=user, not for input source or receipt.
  pi.start('Inspect subagent updates above…')
  pi.deliver('Inspect subagent updates above…')
  for (let i = 0; i < 5; i++) assert.equal(pi.result('read', 'x'.repeat(3_999)), undefined)
  const note = pi.result('read', 'xxxxx').content.at(-1).text
  assert.match(note, /6 direct tool calls/)
  assert.match(note, /raw tool output/)
})

test('gate allows orchestration tools, including subagent, with no debit', (t) => {
  const opts = fixture(t)
  for (const tool of [
    'subagent', 'subagents_enable', 'subagent_supervisor', 'contact_supervisor',
    'ask_user_question', 'todo', 'recall', 'obs_recall', 'bg_status',
  ]) assert.deepEqual(decideGateCall(tool, {}, gated, opts), free)
})

test('gate blocks bash and other tools outside the allowlist, for any provider', (t) => {
  const pi = fakePi(t)
  for (const tool of ['bash', 'bg_run', 'bg_kill', 'bg_wait', 'web_search', 'chrome_click', 'lens_diagnostics', 'unknown']) {
    const result = pi.call(tool)
    assert.equal(result.block, true)
    assert.ok(result.reason.includes(`\`${tool}\``))
  }
  const { reason } = pi.call('bash')
  for (const detail of ['scout', 'worker', 'researcher', '7 parts', 'APPEND_SYSTEM.md', 'output file', '/direct']) {
    assert.ok(reason.includes(detail), `Missing ${detail}`)
  }
})

test('reads inside the allowed roots do not debit the budget', (t) => {
  const opts = fixture(t)
  for (const [tool, path] of [
    ['read', '~/.pi/agent/lead/notes.md'],
    ['grep', '.pi/agent/lead'],
    ['find', opts.roots.readOnly[0]],
    ['ls', join(opts.roots.research, 'nested', 'scratch')],
  ]) assert.deepEqual(decideGateCall(tool, { path }, { ...gated, readsUsed: 3 }, opts), free)
  symlinkSync(opts.roots.lead, join(opts.cwd, 'lead-alias'))
  assert.equal(isAllowedGatePath('lead-alias/next/report.md', 'read', opts), true)
  writeFileSync(join(opts.roots.research, 'scratch'), '')
  assert.equal(isAllowedGatePath(join(opts.roots.research, 'scratch'), 'read', opts), false)
})

test('fourth outside or unresolved read is blocked before any tool result', (t) => {
  const pi = fakePi(t)
  assert.equal(pi.call('read', { path: `${pi.roots.lead}-elsewhere/notes.md` }), undefined)
  assert.equal(pi.call('grep'), undefined)
  assert.equal(pi.call('ls', { path: '\0' }), undefined)
  const result = pi.call('find', { path: '.' })
  assert.equal(result.block, true)
  assert.match(result.reason, /read budget/)
})

test('write and edits with explicit paths in the Lead root are allowed', (t) => {
  const opts = fixture(t)
  for (const tool of ['write', 'edit', 'insert', 'replace', 'replace_match', 'undo_last_change']) {
    assert.deepEqual(decideGateCall(tool, { path: '~/.pi/agent/lead/next/task.md' }, gated, opts), free)
  }
})

test('writes elsewhere or edits with no explicit path are blocked', (t) => {
  const opts = fixture(t)
  for (const tool of ['write', 'edit', 'insert', 'replace', 'replace_match', 'undo_last_change']) {
    for (const path of [undefined, opts.roots.readOnly[0], join(opts.roots.research, 'nested', 'scratch'), `${opts.roots.lead}-elsewhere/a`]) {
      assert.equal(decideGateCall(tool, { path }, gated, opts).allow, false)
    }
  }
})

test('a symlink out of the Lead root costs read budget and blocks writes', (t) => {
  const opts = fixture(t)
  const outside = join(opts.cwd, 'outside')
  mkdirSync(outside)
  const link = join(opts.roots.lead, 'outside-link')
  symlinkSync(outside, link)
  for (const path of [link, join(link, 'new-dir', 'new-file')]) {
    assert.equal(isAllowedGatePath(path, 'read', opts), false)
    assert.equal(decideGateCall('read', { path }, gated, opts).debit, 1)
    assert.equal(decideGateCall('write', { path }, gated, opts).allow, false)
  }
  const dangling = join(opts.roots.lead, 'dangling')
  symlinkSync(join(outside, 'missing'), dangling)
  assert.equal(isAllowedGatePath(dangling, 'read', opts), false)
  assert.equal(isAllowedGatePath(join(dangling, 'child'), 'write', opts), false)
})

test('a symlink followed by .. costs read budget and blocks writes', (t) => {
  const opts = fixture(t)
  const target = join(opts.cwd, 'outside', 'dir')
  mkdirSync(target, { recursive: true })
  const link = join(opts.roots.lead, 'link')
  symlinkSync(target, link)
  const path = `${link}/../notes.md`
  assert.equal(decideGateCall('read', { path }, gated, opts).debit, 1)
  assert.equal(decideGateCall('write', { path }, gated, opts).allow, false)
})

test('Pi normalization and raw path disagreement costs read budget and blocks writes', (t) => {
  const opts = fixture(t)
  const outside = join(opts.cwd, 'outside')
  mkdirSync(outside)
  symlinkSync(outside, join(opts.roots.lead, 'with space'))
  for (const path of [
    `@${outside}/notes.md`,
    pathToFileURL(join(outside, 'file name.md')).href,
    `${opts.roots.lead}/with\u00a0space/notes.md`,
    `@${pathToFileURL(opts.roots.lead).href}/%2e%2e/notes.md`,
    'file://not-local/path',
  ]) {
    const fromLead = { ...opts, cwd: opts.roots.lead }
    assert.equal(decideGateCall('read', { path }, gated, fromLead).debit, 1, path)
    assert.equal(decideGateCall('write', { path }, gated, fromLead).allow, false, path)
  }
  symlinkSync(outside, join(opts.roots.lead, 'Screen\u202fAM.png'))
  assert.equal(decideGateCall('read', { path: join(opts.roots.lead, 'Screen AM.png') }, gated, opts).debit, 1)
})

test('interactive and RPC input reset the configured read budget', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  for (const source of ['interactive', 'rpc']) {
    assert.equal(isRealPrompt(source), true)
    assert.equal(pi.call('ls'), undefined)
    assert.equal(pi.call('ls').block, true)
    // Queued prompts can arrive without a new before_agent_start event.
    pi.input(source, 'New prompt', 'followUp')
  }
  assert.equal(pi.call('ls'), undefined)
})

test('subagent wakes do not reset the read budget', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  const wake = 'Inspect subagent updates above…'
  assert.equal(pi.call('ls'), undefined)
  assert.equal(isRealPrompt('extension'), false)
  pi.input('extension', wake)
  pi.start(wake)
  pi.deliver(wake)
  assert.equal(pi.call('ls').block, true)
})

test('/direct during a run stays armed until real input and gates an idle wake after settlement', async (t) => {
  const pi = fakePi(t)
  pi.input('interactive', 'Current prompt')
  pi.start('Current prompt')
  pi.deliver('Current prompt')
  assert.equal(pi.call('bash').block, true)
  await pi.direct()
  assert.match(pi.notices.at(-1), /next user prompt/)
  pi.input('extension', 'Steering wake', 'steer')
  pi.deliver('Steering wake')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_end')
  pi.emit('agent_settled')
  assert.equal(pi.call('bash'), undefined)
  pi.input('rpc', 'Next prompt')
  pi.start('Next prompt')
  pi.deliver('Next prompt')
  assert.equal(pi.call('bash'), undefined)
  await pi.direct()
  assert.equal(pi.notices.at(-1), 'The Lead gate is off.')
  pi.emit('agent_end')
  pi.emit('agent_settled')
  pi.input('extension', 'Idle wake')
  pi.start('Idle wake')
  pi.deliver('Idle wake')
  assert.equal(pi.call('bash').block, true)
})

test('/direct gates the second queued real prompt before agent_end', async (t) => {
  const pi = fakePi(t)
  pi.input('interactive', 'Current prompt')
  pi.start('Current prompt')
  pi.deliver('Current prompt')
  await pi.direct()
  pi.input('rpc', 'First queued prompt', 'followUp')
  assert.equal(pi.call('bash'), undefined)
  pi.input('extension', 'Steering wake', 'steer')
  pi.deliver('Steering wake')
  pi.deliver('First queued prompt')
  assert.equal(pi.call('bash'), undefined)
  pi.input('interactive', 'Second queued prompt', 'followUp')
  assert.equal(pi.call('bash').block, true)
  pi.deliver('Second queued prompt')
  assert.equal(pi.call('bash').block, true)
  pi.emit('agent_end')
  assert.equal(pi.call('bash').block, true)
})

test('/direct expires after a queued prompt with an appended image notice', async (t) => {
  const pi = fakePi(t)
  pi.input('interactive', 'Current prompt')
  pi.start('Current prompt')
  pi.deliver('Current prompt')
  await pi.direct()
  pi.input('interactive', 'Queued prompt', 'followUp')
  pi.deliver('Queued prompt\n\n[Image resized to fit model limits.]')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_end')
  assert.equal(pi.call('bash').block, true)
})

test('/direct counts skill and template input', async (t) => {
  const pi = fakePi(t)
  await pi.direct()
  pi.input('interactive', '/skill:test')
  pi.start('<skill name="test">Body</skill>')
  pi.deliver('<skill name="test">Body</skill>')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_end')
  pi.emit('agent_settled')
  assert.equal(pi.call('bash').block, true)
  await pi.direct()
  pi.input('interactive', '/template', 'steer')
  pi.deliver('Expanded template body')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_end')
  assert.equal(pi.call('bash').block, true)
})

test('a subagent child never activates the gate', async (t) => {
  const pi = fakePi(t, { PI_SUBAGENT_CHILD: '1' }, 'claude-bridge')
  pi.emit('session_start')
  assert.equal(pi.call('bash'), undefined)
  await pi.direct()
  assert.equal(pi.notices.at(-1), 'The Lead gate is off.')
  pi.input('interactive', 'New prompt')
  assert.equal(pi.call('bash'), undefined)
})

test('active gate suppresses the call note but keeps context and volume notes', (t) => {
  const pi = fakePi(t, {}, 'claude-bridge')
  for (let i = 0; i < 5; i++) assert.equal(pi.result('read'), undefined)
  pi.ctx.getContextUsage = () => ({ tokens: 100_000 })
  const note = pi.result('read', 'x'.repeat(100_000)).content.at(-1).text
  assert.doesNotMatch(note, /direct tool calls/)
  assert.match(note, /raw tool output/)
  assert.match(note, /context is about 100k tokens/)
})

test('gate records session and model markers with worker model fallback', (t) => {
  const pi = fakePi(t)
  const settings = join(pi.agent, 'settings.json')
  pi.ctx.sessionManager.getSessionFile = () => join(pi.home, 'session.jsonl')
  pi.emit('session_start', { reason: 'startup' }) // No settings file yet.
  writeFileSync(settings, JSON.stringify({ subagents: { defaultModel: 'crew/default' } }))
  pi.emit('session_start', { reason: 'resume' })
  writeFileSync(settings, JSON.stringify({ subagents: { agentOverrides: { worker: { model: 'crew/override' } } } }))
  pi.emit('model_select', { model: { provider: 'test-provider-2', id: 'next-model' } })
  const lines = readFileSync(join(pi.roots.lead, 'gate-sessions.log'), 'utf8').trimEnd().split('\n')
  assert.deepEqual(lines.map((line) => line.split('\t').slice(1)), [
    [pi.ctx.sessionManager.getSessionFile(), 'test-provider/test-model', 'worker=test-provider/test-model'],
    [pi.ctx.sessionManager.getSessionFile(), 'test-provider/test-model', 'worker=crew/default'],
    [pi.ctx.sessionManager.getSessionFile(), 'test-provider-2/next-model', 'worker=crew/override'],
  ])
  for (const line of lines) assert.match(line, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\t/)
})

test('an ungated session_start appends gate=off only for a saved file already in the log', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE: undefined })
  const log = join(pi.roots.lead, 'gate-sessions.log')
  const current = join(pi.home, 'session.jsonl')
  pi.ctx.sessionManager.getSessionFile = () => current
  pi.emit('session_start', { reason: 'startup' })
  assert.equal(existsSync(log), false)
  const other = `2026-11-21T00:00:00.000Z\t${current}.other.jsonl\tprior/lead\tcrew\n`
  writeFileSync(log, other)
  pi.emit('session_start', { reason: 'new' })
  assert.equal(readFileSync(log, 'utf8'), other)
  writeFileSync(log, `${other}2026-11-21T00:00:01.000Z\t${current}\tprior/lead\tcrew\n`)
  pi.emit('session_start', { reason: 'resume' })
  pi.emit('model_select', { model: { provider: 'test-provider-2', id: 'next-model' } })
  pi.ctx.model = undefined
  pi.emit('session_start', { reason: 'startup' })
  const lines = readFileSync(log, 'utf8').trimEnd().split('\n')
  assert.deepEqual(lines.slice(2).map((line) => line.split('\t').slice(1)), [
    [current, 'test-provider/test-model', 'gate=off'],
    [current, 'test-provider/test-model', 'gate=off'],
  ])
  for (const line of lines.slice(2)) assert.match(line, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\t/)
})

async function fakeModelPicker(t) {
  const opts = fixture(t)
  const alias = Object.fromEntries(['pi-coding-agent', 'pi-tui'].map((name) => [
    `@earendil-works/${name}`, fileURLToPath(new URL(`../npm/node_modules/@earendil-works/${name}/dist/index.js`, import.meta.url)),
  ]))
  const prefs = join(opts.agent, 'test-prefs.json')
  const cooldown = join(opts.agent, 'test-cooldown.json')
  const reviewerAgents = ['reviewer', 'quality-reviewer', 'evidence-auditor']
  writeFileSync(prefs, JSON.stringify({ reviewerAgents, reviewer: { mode: 'fixed', model: 'legacy/review' } }))
  for (const [key, value] of Object.entries({
    HOME: opts.home, PI_MODEL_PREFS: prefs, PI_MODEL_COOLDOWN: cooldown,
    PI_LEAD_GATE: '1', PI_SUBAGENT_CHILD: undefined,
  })) {
    const before = process.env[key]
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before })
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const { default: loadPicker } = await createJiti(import.meta.url, { fsCache: false, moduleCache: false, alias }).import('./model-picker.ts')
  const handlers = new Map()
  loadPicker({ on: (event, handler) => handlers.set(event, handler), registerCommand: () => {} })
  const crew = { provider: 'crew', id: 'review' }
  const model = { provider: 'lead', id: 'main' }
  const available = [crew, model, { provider: 'legacy', id: 'review' }, { provider: 'claude-bridge', id: 'claude-sonnet-5-5' }]
  const ctx = { model, modelRegistry: { getAvailable: () => available } }
  const launch = async (input) => {
    await handlers.get('tool_call')({ toolName: 'subagent', toolCallId: 'test', input }, ctx)
    return input
  }
  return { ...opts, launch, cooldown, model, available }
}

test('model-picker leaves healthy pilot reviewer launch models to the Crew profile', async (t) => {
  const { launch, model, available } = await fakeModelPicker(t)
  const tasks = [{ agent: 'reviewer' }, { agent: 'quality-reviewer', model: 'inherit' }, { agent: 'evidence-auditor', model: 'inherit' }]
  const input = await launch({ tasks })
  for (const target of input.tasks) {
    assert.equal(Object.hasOwn(target, 'model'), false)
    assert.equal(resolveEffectiveSubagentModel(target.model, 'crew/review', model, available), 'crew/review')
  }
  assert.equal((await launch({ agent: 'reviewer', model: 'manual/review' })).model, 'manual/review')
  delete process.env.PI_LEAD_GATE
  assert.equal((await launch({ agent: 'reviewer', model: 'inherit' })).model, 'legacy/review:high')
  process.env.PI_LEAD_GATE = process.env.PI_SUBAGENT_CHILD = '1'
  assert.equal((await launch({ agent: 'quality-reviewer' })).model, 'legacy/review:high')
})

test('model-picker uses each gated Crew role model for cooldown routing', async (t) => {
  const { agent, cooldown, launch } = await fakeModelPicker(t)
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ subagents: {
    defaultModel: 'openai-codex/shared',
    agentOverrides: {
      worker: { model: 'deepseek/deepseek-flash' },
      scout: { model: 'llama-swap/local' },
      researcher: { model: 'openai-codex/role:high' },
      'quality-reviewer': { model: 'openai-codex/review' },
      'evidence-auditor': { model: 'deepseek/deepseek-flash' },
    },
  } }))
  writeFileSync(cooldown, JSON.stringify({ 'openai-codex/*': Date.now() + 60_000 }))
  const alt = 'claude-bridge/claude-sonnet-5-5'
  assert.deepEqual(await launch({ tasks: [
    { agent: 'worker' },
    { agent: 'scout' },
    { agent: 'researcher' },
    { agent: 'delegate' },
    { agent: 'worker', model: 'openai-codex/manual:low' },
    { agent: 'researcher', model: 'deepseek/manual' },
    { agent: 'quality-reviewer', model: 'inherit' },
    { agent: 'evidence-auditor', model: 'inherit' },
  ] }), { tasks: [
    { agent: 'worker' },
    { agent: 'scout' },
    { agent: 'researcher', model: `${alt}:high` },
    { agent: 'delegate', model: alt },
    { agent: 'worker', model: `${alt}:low` },
    { agent: 'researcher', model: 'deepseek/manual' },
    { agent: 'quality-reviewer', model: alt },
    { agent: 'evidence-auditor' },
  ] })

  for (const env of [{ PI_LEAD_GATE: '0' }, { PI_LEAD_GATE: '1', PI_SUBAGENT_CHILD: '1' }]) {
    Object.assign(process.env, env)
    // Legacy routing uses the shared default for workers and the reviewer preference for reviews.
    assert.deepEqual(await launch({ chain: [
      { agent: 'worker' },
      { agent: 'worker', model: 'inherit' },
      { agent: 'researcher', model: 'deepseek/manual' },
      { agent: 'quality-reviewer', model: 'inherit' },
    ] }), {
      chain: [
        { agent: 'worker', model: alt },
        { agent: 'worker', model: 'inherit' },
        { agent: 'researcher', model: 'deepseek/manual' },
        { agent: 'quality-reviewer', model: 'legacy/review:high' },
      ],
      model: alt,
    })
  }
})
