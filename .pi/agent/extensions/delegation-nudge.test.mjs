import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveEffectiveSubagentModel } from '../npm/node_modules/pi-subagents/src/runs/shared/model-resolution.js'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const { default: loadExtension, checkSubagentDeadline, decideGateCall, isAllowedGatePath, isRealPrompt, normalizeToolPath, resolveToolReadPath,
  rewriteGatedReadError, stripThenRunForGatedLead } =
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
    HOME: opts.home, PI_CODING_AGENT_DIR: opts.agent, PI_LEAD_GATE: '1', PI_LEAD_GATE_READS: undefined, PI_SUBAGENT_CHILD: undefined,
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
    hasUI: true,
    isIdle: () => true,
    isProjectTrusted: () => true,
    model: { provider, id: 'test-model' },
    modelRegistry: { getAvailable: () => [] },
    sessionManager: { getSessionFile: () => undefined },
    ui: { notify: (text) => notices.push(text) },
  }
  let activeTools = ['bash', 'read', 'write', 'subagents_enable', 'chrome_click']
  const getActiveTools = () => [...activeTools]
  const setActiveTools = (names) => { activeTools = [...names] }
  loadExtension({
    on: (name, handler) => events.set(name, handler),
    registerCommand: (name, command) => commands.set(name, command),
    getActiveTools, setActiveTools,
  })
  const emit = (type, event) => events.get(type)?.({ type, ...event }, ctx)
  const beforeStart = (prompt) => emit('before_agent_start', { messageType: 'user', prompt })
  return {
    ...opts, ctx, notices, emit, beforeStart, getActiveTools, setActiveTools,
    call: (toolName, input = {}) => events.get('tool_call')({ toolName, input }, ctx),
    input: (source, text, streamingBehavior) => events.get('input')({ source, text, streamingBehavior }, ctx),
    start: (prompt) => { beforeStart(prompt); emit('agent_start') },
    deliver: (text) => events.get('message_start')?.({ message: { role: 'user', content: [{ type: 'text', text }] } }, ctx),
    direct: () => commands.get('direct').handler('', ctx),
    result: (toolName, text = '') => events.get('tool_result')({ toolName, content: [{ type: 'text', text }] }, ctx),
  }
}

const gated = { mode: 'gated', readsUsed: 0 }
const free = { allow: true, debit: 0, reason: undefined }

// These tests drive both the exported policy and the hooks that apply it.
test('gate off blocks no tools and retains the sixth-call note for claude-bridge', async (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE: '0' }, 'claude-bridge')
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

test('local llama-swap sessions get the sixth-call note too', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE: '0' }, 'llama-swap')
  for (let i = 0; i < 5; i++) assert.equal(pi.result('read', 'x'), undefined)
  assert.match(pi.result('read', 'x').content.at(-1).text, /6 direct tool calls/)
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
  for (const detail of ['scout', 'worker', 'researcher', 'top-level `cwd`', 'evidence pointer', '/direct']) {
    assert.ok(reason.includes(detail), `Missing ${detail}`)
  }
})

test('pathless lead edits identify the missing path and leave the gate closed', (t) => {
  const pi = fakePi(t)
  const denied = pi.call('replace', { remove_from: 'AbCd' })
  assert.equal(denied.block, true)
  assert.match(denied.reason, /LEAD_PATH_REQUIRED.*explicit path.*fresh anchors/)
  assert.equal(pi.call('replace', { path: join(pi.roots.lead, 'state.md'), remove_from: 'AbCd' }), undefined)
  assert.match(pi.call('replace', { path: join(pi.home, 'PRD.md') }).reason, /Writes only/)
})

test('lead requests offer only lead tools and preserve lazy activation', (t) => {
  const pi = fakePi(t)
  pi.input('rpc', 'Review the project')
  pi.start('Review the project')
  assert.deepEqual(pi.getActiveTools(), ['read', 'write', 'subagents_enable'])
  assert.equal(pi.call('bash').block, true)
  assert.equal(pi.call('write', { path: join(pi.home, 'outside') }).block, true)
  pi.setActiveTools(['read', 'write', 'subagent', 'chrome_click'])
  pi.emit('turn_start')
  assert.deepEqual(pi.getActiveTools(), ['read', 'write', 'subagent'])
  pi.emit('agent_settled')
  assert.deepEqual(pi.getActiveTools(), ['read', 'write', 'subagent'])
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
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '3' })
  assert.equal(pi.call('read', { path: `${pi.roots.lead}-elsewhere/notes.md` }), undefined)
  assert.equal(pi.call('grep'), undefined)
  assert.equal(pi.call('ls', { path: '\0' }), undefined)
  const result = pi.call('find', { path: '.' })
  assert.equal(result.block, true)
  assert.match(result.reason, /read budget/)
})

test('default read budget allows five outside reads and blocks the sixth', (t) => {
  const pi = fakePi(t)
  for (let i = 0; i < 5; i++) assert.equal(pi.call('ls'), undefined)
  const result = pi.call('ls')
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

test('pathless lead edits target the last lead note the Lead touched', (t) => {
  const pi = fakePi(t)
  const note = join(pi.roots.lead, 'task.md')
  writeFileSync(note, 'lead note')
  assert.equal(pi.call('read', { path: note }), undefined)
  const replaceInput = { remove_from: 'laaa', remove_to: 'laaa', text: 'updated' }
  assert.equal(pi.call('replace', replaceInput), undefined)
  assert.equal(replaceInput.path, note)
  const insertInput = { anchor: 'abcd', direction: 'after', text: 'updated' }
  assert.equal(pi.call('insert', insertInput), undefined)
  assert.equal(insertInput.path, note)
  // A pathless write is still not guessed.
  assert.equal(pi.call('write', { content: 'new file' }).block, true)
  // A session reset clears the remembered target.
  pi.emit('session_start')
  assert.equal(pi.call('replace', { remove_from: 'x' }).block, true)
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

test('interactive and RPC prompts reset the read budget only when a run starts', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  for (const source of ['interactive', 'rpc']) {
    assert.equal(isRealPrompt(source), true)
    assert.equal(pi.call('ls'), undefined)
    assert.equal(pi.call('ls').block, true)
    pi.input(source, 'New prompt')
    assert.equal(pi.call('ls').block, true)
    pi.beforeStart('Expanded prompt')
    assert.equal(pi.call('ls').block, true)
    pi.emit('agent_start')
  }
  assert.equal(pi.call('ls'), undefined)
})

test('queued real input never refills the budget, before or after delivery', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  assert.equal(pi.call('read'), undefined)
  pi.ctx.isIdle = () => false
  for (const behavior of ['followUp', 'steer', undefined]) {
    pi.input('rpc', 'Queued or rejected', behavior)
    assert.equal(pi.call('read').block, true)
    pi.deliver('Queued and expanded')
    assert.equal(pi.call('read').block, true)
  }
  pi.emit('agent_settled')
  pi.start('Unattributed user message')
  assert.equal(pi.call('read').block, true)
})

test('gated tools reject the SoL-Pi fused field even in the Lead root', (t) => {
  const pi = fakePi(t)
  const path = join(pi.roots.lead, 'notes')
  assert.equal(pi.call('write', { path, content: 'hello' }), undefined)
  for (const tool of ['write', 'edit', 'replace', 'read', 'subagent']) {
    const blocked = pi.call(tool, { path, then_run: { command: 'true' } })
    assert.equal(blocked.block, true)
    assert.match(blocked.reason, /Give the build or test to a worker/)
  }
  assert.equal(pi.call('write', { path, then_run: null }).block, true)
})

test('hardlinks inside the Lead root charge reads and block mutations', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  const outside = join(pi.home, 'outside')
  const path = join(pi.roots.lead, 'hardlink')
  writeFileSync(outside, 'fixture')
  linkSync(outside, path)
  assert.equal(pi.call('read', { path }), undefined)
  assert.equal(pi.call('read', { path }).block, true)
  for (const tool of ['write', 'edit', 'replace']) assert.equal(pi.call(tool, { path }).block, true)
  assert.equal(pi.call('ls', { path: pi.roots.lead }), undefined)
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
  assert.equal(pi.call('bash').block, true)
  pi.emit('agent_end')
  pi.emit('agent_settled')
  assert.equal(pi.call('bash').block, true)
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

test('/direct exposes work tools for one admitted user run, not for an extension wake', async (t) => {
  const pi = fakePi(t)
  await pi.direct()
  pi.input('extension', 'Resume completed work')
  pi.start('Resume completed work')
  assert.equal(pi.getActiveTools().includes('bash'), false)
  assert.equal(pi.call('bash')?.block, true)
  pi.emit('agent_settled')
  pi.input('rpc', 'Run this check directly')
  pi.start('Run this check directly')
  assert.equal(pi.getActiveTools().includes('bash'), true)
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_settled')
  pi.input('rpc', 'Next task')
  pi.start('Next task')
  assert.equal(pi.getActiveTools().includes('bash'), false)
  assert.equal(pi.call('bash')?.block, true)
})

test('/direct ignores queued prompts, but a second admitted real run start gates at once', async (t) => {
  const pi = fakePi(t)
  await pi.direct()
  pi.input('rpc', 'First prompt')
  pi.start('First prompt')
  pi.ctx.isIdle = () => false
  pi.input('interactive', 'Queued prompt', 'followUp')
  pi.deliver('Queued prompt')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_start', { continuation: 'followUp' })
  assert.equal(pi.call('bash'), undefined)
  pi.ctx.isIdle = () => true
  pi.input('interactive', 'Second real prompt')
  assert.equal(pi.call('bash'), undefined)
  pi.start('Second real prompt')
  assert.equal(pi.call('bash').block, true)
})

test('/direct follows a prompt with an image notice through retry and compaction to settlement', async (t) => {
  const pi = fakePi(t)
  await pi.direct()
  pi.input('interactive', 'Prompt with an image')
  pi.start('Prompt with an image')
  pi.deliver('Prompt with an image\n\n[Image resized to fit model limits.]')
  assert.equal(pi.call('bash'), undefined)
  for (const continuation of ['retry', 'compaction']) {
    pi.emit('agent_end')
    pi.emit('agent_start', { continuation })
    assert.equal(pi.call('bash'), undefined)
  }
  pi.emit('agent_settled')
  assert.equal(pi.call('bash').block, true)
})

test('/direct waits for a run start when another prompt was queued while busy', async (t) => {
  const pi = fakePi(t)
  await pi.direct()
  pi.ctx.isIdle = () => false
  pi.input('interactive', 'Queued prompt', 'followUp')
  pi.deliver('Queued prompt\n\n[Image resized to fit model limits.]')
  pi.emit('agent_end')
  pi.emit('agent_settled')
  assert.equal(pi.call('bash').block, true)
  pi.ctx.isIdle = () => true
  pi.input('interactive', 'Idle prompt')
  pi.start('Idle prompt')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_settled')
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
  pi.input('interactive', '/template')
  pi.start('Expanded template body')
  pi.deliver('Expanded template body')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_settled')
  assert.equal(pi.call('bash').block, true)
})

test('/direct in print mode reports the invocation limit and still applies to this run', async (t) => {
  const pi = fakePi(t)
  pi.ctx.hasUI = false
  const output = []
  const stderr = t.mock.method(process.stderr, 'write', (line) => { output.push(line); return true })
  try { await pi.direct() } finally { stderr.mock.restore() }
  assert.deepEqual(output, ['The `/direct` command has no effect on the next Pi invocation.\n'])
  assert.deepEqual(pi.notices, [])
  pi.input('interactive', 'Same invocation')
  pi.start('Same invocation')
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_settled')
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
  assert.match(note, /Context ~100k tokens/)
})

test('gate records session and model markers with worker model fallback', async (t) => {
  const pi = fakePi(t)
  const settings = join(pi.agent, 'settings.json')
  pi.ctx.sessionManager.getSessionFile = () => join(pi.home, 'session.jsonl')
  await pi.emit('session_start', { reason: 'startup' }) // No settings file yet.
  writeFileSync(settings, JSON.stringify({ subagents: { defaultModel: 'crew/default' } }))
  await pi.emit('session_start', { reason: 'resume' })
  writeFileSync(settings, JSON.stringify({ subagents: { agentOverrides: { worker: { model: 'crew/override' } } } }))
  await pi.emit('model_select', { model: { provider: 'test-provider-2', id: 'next-model' } })
  const lines = readFileSync(join(pi.roots.lead, 'gate-sessions.log'), 'utf8').trimEnd().split('\n')
  assert.deepEqual(lines.map((line) => line.split('\t').slice(1)), [
    [pi.ctx.sessionManager.getSessionFile(), 'test-provider/test-model', 'worker=test-provider/test-model'],
    [pi.ctx.sessionManager.getSessionFile(), 'test-provider/test-model', 'worker=crew/default'],
    [pi.ctx.sessionManager.getSessionFile(), 'test-provider-2/next-model', 'worker=crew/override'],
  ])
  for (const line of lines) assert.match(line, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\t/)
})

test('an ungated session_start appends gate=off only for a saved file already in the log', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE: '0' })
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

async function fakeModelPicker(t, opts = fixture(t)) {
  const userAgents = join(opts.agent, 'agents')
  mkdirSync(userAgents, { recursive: true })
  for (const role of ['quality-reviewer', 'evidence-auditor']) {
    writeFileSync(join(userAgents, `${role}.md`), `---\nname: ${role}\ndescription: Test role\n---\nReview the work.\n`)
  }
  const alias = Object.fromEntries(['pi-coding-agent', 'pi-tui'].map((name) => [
    `@earendil-works/${name}`, fileURLToPath(new URL(`../npm/node_modules/@earendil-works/${name}/dist/index.js`, import.meta.url)),
  ]))
  const prefs = join(opts.agent, 'test-prefs.json')
  const cooldown = join(opts.agent, 'test-cooldown.json')
  const reviewerAgents = ['reviewer', 'quality-reviewer', 'evidence-auditor']
  writeFileSync(prefs, JSON.stringify({ reviewerAgents, reviewer: { mode: 'fixed', model: 'legacy/review' } }))
  for (const [key, value] of Object.entries({
    HOME: opts.home, PI_CODING_AGENT_DIR: opts.agent, PI_MODEL_PREFS: prefs, PI_MODEL_COOLDOWN: cooldown,
    PI_LEAD_GATE: '1', PI_SUBAGENT_CHILD: undefined,
  })) {
    const before = process.env[key]
    if (before === value) continue
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before })
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  const { default: loadPicker } = await createJiti(import.meta.url, { fsCache: false, moduleCache: false, alias }).import('./model-picker.ts')
  const handlers = new Map()
  const commands = new Map()
  const messages = []
  const status = []
  const notices = []
  const crew = { provider: 'crew', id: 'review' }
  const model = { provider: 'lead', id: 'main' }
  const available = [crew, model, ...['manual', 'role', 'shared', 'review', 'gpt-6.2-sol'].map((id) => ({ provider: 'openai-codex', id })),
    { provider: 'legacy', id: 'review' }, { provider: 'claude-bridge', id: 'claude-sonnet-5-5' },
    { provider: 'deepseek', id: 'manual' }]
  const ctx = { cwd: opts.cwd, model, modelRegistry: { getAvailable: () => available }, isProjectTrusted: () => true,
    ui: { setStatus: (...args) => status.push(args), notify: (...args) => notices.push(args) } }
  loadPicker({
    on: (event, handler) => handlers.set(event, [...(handlers.get(event) ?? []), handler]),
    registerCommand: (name, command) => commands.set(name, command),
    setModel: async (next) => { ctx.model = next; return true },
    sendUserMessage: (text, options) => messages.push({ text, ...options }),
  })
  const emit = async (type, event) => Promise.all((handlers.get(type) ?? []).map((handler) => handler(event, ctx)))
  const launch = async (input) => {
    await emit('tool_call', { toolName: 'subagent', toolCallId: 'test', input })
    return input
  }
  return { ...opts, launch, prefs, cooldown, model, available, ctx, commands, emit, messages, status, notices }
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

test('model-picker fails over when a provider login has expired', async (t) => {
  const { ctx, messages, notices, emit } = await fakeModelPicker(t)
  ctx.model = { provider: 'claude-bridge', id: 'claude-sonnet-5-5' }
  await emit('agent_end', { messages: [{
    role: 'assistant', stopReason: 'error',
    errorMessage: 'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again.',
  }] })
  assert.equal(ctx.model.provider, 'openai-codex')
  assert.equal(ctx.model.id, 'gpt-6.2-sol')
  assert.ok(messages.some((m) => /needs sign-in/.test(m.text)))
  assert.ok(notices.some((n) => /needs sign-in/.test(String(n[0]))))
})

const installedPi = new URL('../npm/node_modules/@earendil-works/pi-coding-agent/dist/', import.meta.url)

test('Pi 1.6.0 path port agrees with the installed normalization and read fallbacks', async (t) => {
  const pathsUrl = new URL('utils/paths.js', installedPi)
  const readUrl = new URL('core/tools/path-utils.js', installedPi)
  if (![pathsUrl, readUrl].every(existsSync)) return t.skip('Installed Pi dist path helpers are absent')
  const { normalizePath } = await import(pathsUrl)
  const { resolveReadPath, resolveReadPathAsync } = await import(readUrl)
  const { cwd } = fixture(t)
  for (const name of ['has space', 'Screen\u202fAM.png', 'cafe\u0301.txt', 'd\u2019accord.txt', 'cafe\u0301 d\u2019accord.txt']) {
    writeFileSync(join(cwd, name), name)
  }
  const inputs = ['plain', './path/../file', '@has\u00a0space', '@@two', 'has\u2009space', '~', '~/example', '~someone/path',
    'Screen AM.png', 'café.txt', "d'accord.txt", "café d'accord.txt", pathToFileURL(join(cwd, 'has space')).href,
    join(cwd, 'has space'), '/c/drive/path', '/mnt/c/drive/path', '/cygdrive/c/drive/path', '  keep spaces  ']
  for (const input of inputs) {
    for (const expandTilde of [false, true]) {
      assert.equal(normalizeToolPath(input, expandTilde), normalizePath(input, { normalizeUnicodeSpaces: true, stripAtPrefix: true, expandTilde }), input)
    }
    assert.equal(resolveToolReadPath(input, cwd), resolveReadPath(input, cwd), input)
    assert.equal(resolveToolReadPath(input, cwd), await resolveReadPathAsync(input, cwd), input)
  }
})

test('a later input consumer and rejected Pi preflight do not refill reads, even before an idle wake', async (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  const { ExtensionRunner } = await import(new URL('core/extensions/runner.js', installedPi))
  const { AgentSession } = await import(new URL('core/agent-session.js', installedPi))
  const runner = new ExtensionRunner([
    { path: 'gate', handlers: new Map([['input', [(e) => pi.input(e.source, e.text, e.streamingBehavior)]]]) },
    { path: 'consumer', handlers: new Map([['input', [({ text }) => text === 'handled' ? { action: 'handled' } : undefined]]]) },
  ], {}, pi.cwd, pi.ctx.sessionManager, pi.ctx.modelRegistry)
  const session = { _extensionRunner: runner, isStreaming: false, model: undefined,
    _runInputHandlers: AgentSession.prototype._runInputHandlers }
  const prepare = AgentSession.prototype._preparePrompt.bind(session)
  assert.equal(pi.call('ls'), undefined)
  assert.equal(await prepare('handled', { source: 'interactive', expandPromptTemplates: false }), undefined)
  assert.equal(pi.call('ls').block, true)
  pi.input('extension', 'idle wake')
  pi.start('idle wake')
  assert.equal(pi.call('ls').block, true)
  await assert.rejects(prepare('rejected', { source: 'rpc', expandPromptTemplates: false }), /No model/i)
  assert.equal(pi.call('ls').block, true)
  pi.emit('agent_settled')
  pi.start('unattributed user message')
  assert.equal(pi.call('ls').block, true)
})

test('an extension wake in preflight does not refill reads or consume /direct if a later prompt is handled', async (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  const { ExtensionRunner } = await import(new URL('core/extensions/runner.js', installedPi))
  const { AgentSession } = await import(new URL('core/agent-session.js', installedPi))
  const runner = new ExtensionRunner([
    { path: 'gate', handlers: new Map([['input', [(e) => pi.input(e.source, e.text, e.streamingBehavior)]]]) },
    { path: 'consumer', handlers: new Map([['input', [({ text }) => text === 'handled' ? { action: 'handled' } : undefined]]]) },
  ], {}, pi.cwd, pi.ctx.sessionManager, pi.ctx.modelRegistry)
  const session = { _extensionRunner: runner, isStreaming: false, model: pi.ctx.model,
    _runInputHandlers: AgentSession.prototype._runInputHandlers }
  const prepare = AgentSession.prototype._preparePrompt.bind(session)
  assert.equal(pi.call('ls'), undefined)
  for (const direct of [false, true]) {
    if (direct) await pi.direct()
    const authorize = Promise.withResolvers()
    const checkingAuth = Promise.withResolvers()
    session._modelRuntime = { hasConfiguredAuth: () => false, checkAuth: () => {
      checkingAuth.resolve()
      return authorize.promise
    } }
    const wake = prepare('idle wake', { source: 'extension', expandPromptTemplates: false })
    await checkingAuth.promise
    assert.equal(await prepare('handled', { source: 'interactive', expandPromptTemplates: false }), undefined)
    authorize.resolve(true)
    pi.start((await wake).prompt)
    pi.emit('agent_settled')
    if (direct) assert.equal(pi.call('bash').block, true)
    else assert.equal(pi.call('ls').block, true)
  }
  pi.input('rpc', 'Next prompt')
  pi.start('Next prompt')
  pi.emit('agent_settled')
  assert.equal(pi.call('bash').block, true)
})

test('two overlapping real inputs do not refill the read budget', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  assert.equal(pi.call('ls'), undefined)
  pi.input('interactive', 'First prompt')
  pi.input('rpc', 'Second prompt')
  pi.start('First prompt')
  assert.equal(pi.call('ls').block, true)
  pi.start('Second prompt')
  assert.equal(pi.call('ls').block, true)
  pi.input('rpc', 'Third prompt')
  pi.start('Third prompt')
  assert.equal(pi.call('ls'), undefined)
})

test('Pi image rejection after before_agent_start does not refill reads or consume /direct on the next wake', async (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  const { AgentSession } = await import(new URL('core/agent-session.js', installedPi))
  const session = {
    _prepareRun: AgentSession.prototype._prepareRun,
    _normalizePromptImages: AgentSession.prototype._normalizePromptImages,
    _findLastAssistantMessage: () => undefined,
    _baseSystemPromptOptions: { selectedTools: [] },
    _extensionRunner: { emitBeforeAgentStart: (trigger, systemPromptOptions) => {
      pi.beforeStart(trigger.prompt)
      return { systemPromptOptions }
    } },
    getActiveToolNames: () => [],
    _flushPendingBashMessages: () => {}, _flushPendingCustomMessages: () => {}, _resolveIdleWaitIfIdle: () => {},
  }
  assert.equal(pi.call('ls'), undefined)
  for (const direct of [false, true]) {
    if (direct) await pi.direct()
    pi.input('rpc', 'Invalid image')
    await assert.rejects(AgentSession.prototype._startRun.call(session, {
      messageType: 'user', prompt: 'Invalid image', images: [{ type: 'image', data: null, mimeType: 'image/png' }],
    }), { code: 'ERR_INVALID_ARG_TYPE' })
    assert.equal(session._isAgentRunActive, false)
    pi.input('extension', 'idle wake')
    pi.start('idle wake')
    pi.emit('agent_settled')
    if (direct) assert.equal(pi.call('bash').block, true)
    else assert.equal(pi.call('ls').block, true)
  }
})

test('input, settlement, and a new before_agent_start each discard a staged transition', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '1' })
  assert.equal(pi.call('ls'), undefined)
  for (const discard of [
    () => pi.input('extension', 'Next input'),
    () => pi.emit('agent_settled'),
    () => pi.beforeStart('Next start'),
  ]) {
    pi.input('rpc', 'First input')
    pi.beforeStart('First start')
    discard()
    pi.emit('agent_start')
    assert.equal(pi.call('ls').block, true)
  }
})

test('/direct stays off across the real picker failover followUp and expires at agent_settled', async (t) => {
  const pi = fakePi(t)
  const picker = await fakeModelPicker(t, pi)
  const previous = { provider: 'claude-bridge', id: 'claude-opus-5-5' }
  picker.ctx.model = previous
  const toolResult = { role: 'assistant', stopReason: 'error', errorMessage: 'Claude usage limit' }
  assert.equal(pi.call('bash').block, true)
  await pi.direct()
  pi.input('interactive', 'Real prompt')
  pi.start('Real prompt')
  pi.ctx.isIdle = () => false
  pi.emit('agent_end')
  await picker.emit('agent_end', { messages: [toolResult] })
  assert.equal(picker.ctx.model.provider, 'openai-codex')
  assert.equal(picker.messages[0].deliverAs, 'followUp')
  pi.input('extension', picker.messages[0].text, 'followUp')
  pi.deliver(picker.messages[0].text)
  assert.equal(pi.call('bash'), undefined)
  pi.emit('agent_settled')
  assert.equal(pi.call('bash').block, true)
})

test('the marker and gated picker use trusted project and provider-scoped role overrides', async (t) => {
  const pi = fakePi(t, {}, 'lead')
  const picker = await fakeModelPicker(t, pi)
  const project = join(pi.home, 'project')
  mkdirSync(join(project, '.pi'), { recursive: true })
  pi.ctx.cwd = picker.ctx.cwd = project
  pi.ctx.sessionManager.getSessionFile = () => join(pi.home, 'session.jsonl')
  writeFileSync(join(pi.agent, 'settings.json'), JSON.stringify({ subagents: {
    agentOverrides: { worker: { model: 'openai-codex/shared' }, 'quality-reviewer': { model: 'openai-codex/review' } },
  } }))
  writeFileSync(join(project, '.pi', 'settings.json'), JSON.stringify({ subagents: {
    defaultProvider: 'crew',
    agentOverrides: { worker: { model: 'openai-codex/shared' }, 'quality-reviewer': { model: 'openai-codex/review' } },
    agentOverridesByProvider: { lead: { worker: { model: 'review' }, 'quality-reviewer': { model: 'crew/review' } } },
  } }))
  pi.ctx.modelRegistry = picker.ctx.modelRegistry
  writeFileSync(picker.cooldown, JSON.stringify({ 'openai-codex/*': Date.now() + 60_000 }))
  await pi.emit('session_start', { reason: 'startup' })
  assert.deepEqual(await picker.launch({ tasks: [{ agent: 'worker' }, { agent: 'quality-reviewer', model: 'inherit' }] }),
    { tasks: [{ agent: 'worker' }, { agent: 'quality-reviewer' }] })
  pi.ctx.isProjectTrusted = picker.ctx.isProjectTrusted = () => false
  await pi.emit('session_start', { reason: 'resume' })
  assert.equal((await picker.launch({ agent: 'worker' })).model, 'claude-bridge/claude-sonnet-5-5')
  pi.ctx.modelRegistry = { getAvailable: () => { throw Error('unavailable') } }
  await pi.emit('session_start', { reason: 'resume' })
  picker.ctx.modelRegistry.getAvailable = () => { throw Error('unavailable') }
  assert.deepEqual(await picker.launch({ agent: 'worker' }), { agent: 'worker' })
  const markers = readFileSync(join(pi.roots.lead, 'gate-sessions.log'), 'utf8').trimEnd().split('\n')
  assert.deepEqual(markers.map((line) => line.split('\t').at(-1)), ['worker=crew/review', 'worker=openai-codex/shared', 'worker=unknown'])
})

test('gated cooldown routing uses the subagent tool’s normalized options.agentScope', async (t) => {
  const pi = await fakeModelPicker(t)
  const project = join(pi.home, 'project')
  pi.ctx.cwd = project
  for (const [path, model] of [[join(pi.agent, 'agents'), 'openai-codex/role:high'], [join(project, '.pi', 'agents'), 'crew/review']]) {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'scope-test.md'), `---\nname: scope-test\ndescription: Test scope\nmodel: ${model}\n---\nTest scope.\n`)
  }
  writeFileSync(pi.cooldown, JSON.stringify({ 'openai-codex/*': Date.now() + 60_000 }))
  const alt = 'claude-bridge/claude-sonnet-5-5:high'
  for (const [agentScope, model] of [['user', alt], ['project', undefined], ['both', undefined], [undefined, undefined]]) {
    const options = agentScope ? { agentScope } : {}
    assert.equal((await pi.launch({ agent: 'scope-test', options })).model, model, agentScope)
    assert.equal((await pi.launch({ options, tasks: [{ agent: 'scope-test' }] })).tasks[0].model, model, agentScope)
  }
  const conflict = { agent: 'scope-test', agentScope: 'user', options: { agentScope: 'project' } }
  assert.deepEqual(await pi.launch(structuredClone(conflict)), conflict)
  const configDir = join(pi.agent, 'extensions', 'subagent')
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(configDir, 'config.json'), JSON.stringify({ disabledFeatures: ['tool-budgets'] }))
  const disabledOption = { agent: 'scope-test', options: { agentScope: 'user', toolBudget: { hard: 2 } } }
  assert.deepEqual(await pi.launch(structuredClone(disabledOption)), disabledOption)
})

test('gated /models hides the legacy reviewer mark and ignores alt+r', async (t) => {
  const pi = await fakeModelPicker(t)
  const before = readFileSync(pi.prefs, 'utf8')
  const theme = { fg: (_color, text) => text, bold: (text) => text }
  pi.ctx.ui.custom = async (factory) => {
    const picker = factory({ requestRender: () => {} }, theme, { matches: () => false }, () => {})
    const lines = picker.render(120).join('\n')
    assert.doesNotMatch(lines, /◆|reviewer|alt\+r/)
    picker.handleInput('\x1br')
    assert.equal(picker.render(120).join('\n'), lines)
  }
  for (const name of ['models', 'reviewer']) {
    assert.match(pi.commands.get(name).description, /The Crew profile controls reviews\./)
    assert.doesNotMatch(pi.commands.get(name).description, /alt\+r|other vendor/)
  }
  await pi.commands.get('models').handler('', pi.ctx)
  assert.equal(readFileSync(pi.prefs, 'utf8'), before)
})

test('gated status and /reviewer show Crew control; gate-off and child use legacy text', async (t) => {
  const pi = await fakeModelPicker(t)
  for (const arg of ['status', '', 'same']) {
    await pi.commands.get('reviewer').handler(arg, pi.ctx)
    assert.deepEqual(pi.notices.at(-1), ['The Crew profile controls reviews.', 'info'])
  }
  await pi.emit('session_start', {})
  assert.deepEqual(pi.status.at(-1), ['reviewer', 'The Crew profile controls reviews.'])
  for (const env of [{ PI_LEAD_GATE: '0' }, { PI_LEAD_GATE: '1', PI_SUBAGENT_CHILD: '1' }]) {
    Object.assign(process.env, env)
    await pi.emit('session_start', {})
    assert.notEqual(pi.status.at(-1)[1], 'The Crew profile controls reviews.')
    await pi.commands.get('reviewer').handler('status', pi.ctx)
    assert.deepEqual(pi.notices.at(-1), ['Reviewer: legacy/review (chosen with /reviewer)', 'info'])
  }
})

test('both picker tool-result notes preserve details and structuredContent', async (t) => {
  const pi = await fakeModelPicker(t)
  writeFileSync(join(pi.agent, 'settings.json'), JSON.stringify({ subagents: { defaultModel: 'openai-codex/shared' } }))
  writeFileSync(pi.cooldown, JSON.stringify({ 'openai-codex/*': Date.now() + 60_000 }))
  const event = { toolName: 'subagent', toolCallId: 'test', content: [{ type: 'text', text: 'reviewed' }],
    details: { nested: ['exact'] }, structuredContent: { qa: 1 } }
  await pi.launch({ agent: 'worker' })
  const [routed] = await pi.emit('tool_result', event)
  assert.match(routed.content.at(-1).text, /moved from/)
  process.env.PI_LEAD_GATE = '0'
  await pi.launch({ agent: 'quality-reviewer' })
  const [, rewritten] = await pi.emit('tool_result', event)
  assert.match(rewritten.content.at(-1).text, /did the review/)
  for (const patch of [routed, rewritten]) {
    assert.equal(patch.structuredContent, event.structuredContent)
    assert.equal(patch.details, event.details)
    assert.equal(patch.content[0], event.content[0])
  }
})

test('GPU guard preserves both result fields and discards unmatched snapshots at settlement', async (t) => {
  const { default: loadGuard } = await jiti.import('./local-gpu-guard.ts')
  const events = new Map()
  loadGuard({ on: (type, handler) => events.set(type, handler) })
  const { cwd } = fixture(t)
  const ctx = { cwd, model: { provider: 'llama-swap', id: 'fake' } }
  const input = { command: 'true' }
  const base = { toolName: 'bash', toolCallId: 'call', input }
  const result = { ...base, content: [{ type: 'text', text: 'done' }], details: { n: 1 }, structuredContent: { n: 2 } }
  let fetches = 0
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ running: fetches++ === 0 ? [{ model: 'fake' }] : [] }) })
  await events.get('tool_call')(base, ctx)
  const patch = await events.get('tool_result')(result, ctx)
  assert.match(patch.content.at(-1).text, /unloaded your own model/)
  assert.equal(patch.structuredContent, result.structuredContent)
  assert.equal(patch.details, result.details)
  fetches = 0
  await events.get('tool_call')(base, ctx)
  events.get('agent_settled')()
  assert.equal(await events.get('tool_result')(result, ctx), undefined)
  assert.equal(fetches, 1)
})

test('the gate is on by default and PI_LEAD_GATE=0 turns it off', (t) => {
  const on = fakePi(t, { PI_LEAD_GATE: undefined })
  assert.equal(on.call('bash', { command: 'ls' }).block, true)
  const off = fakePi(t, { PI_LEAD_GATE: '0' })
  assert.equal(off.call('bash', { command: 'ls' }), undefined)
})

test('subagent artifacts of any session directory and skill files are free reads', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '0' })
  const artifact = join(pi.agent, 'sessions', '--some-other-cwd--', 'subagent-artifacts', 'run-1', 'out.md')
  const skill = join(pi.home, '.agents', 'skills', 'research', 'SKILL.md')
  for (const f of [artifact, skill]) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, 'x') }
  assert.equal(pi.call('read', { path: artifact }), undefined)
  assert.equal(pi.call('read', { path: skill }), undefined)
  // A session file outside subagent-artifacts is not free.
  const transcript = join(pi.agent, 'sessions', '--some-other-cwd--', 'main.jsonl')
  writeFileSync(transcript, 'x')
  assert.equal(pi.call('read', { path: transcript }).block, true)
})

test('a gate error fails closed', (t) => {
  const pi = fakePi(t, {})
  const input = { get path() { throw new Error('boom') } }
  assert.equal(pi.call('read', input).block, true)
})

test('planning and memory tools pass the gate', (t) => {
  const pi = fakePi(t, {})
  for (const tool of ['plan_mode_question', 'plan_mode_complete', 'record_observations', 'record_reflections', 'drop_observations', 'todo', 'subagent']) {
    assert.equal(pi.call(tool), undefined, tool)
  }
})

test('image files under /tmp are free reads; other /tmp files and image links out of /tmp are not', (t) => {
  const pi = fakePi(t, { PI_LEAD_GATE_READS: '0' })
  const dir = mkdtempSync('/tmp/lead-gate-img-')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const png = join(dir, 'evidence', 'crop-header.png')
  mkdirSync(dirname(png), { recursive: true })
  for (const f of [png, join(dir, 'shot.JPG'), join(dir, 'notes.md'), join(dir, 'fake-rpc.py')]) writeFileSync(f, 'x')
  assert.equal(pi.call('read', { path: png }), undefined)
  assert.equal(pi.call('read', { path: join(dir, 'shot.JPG') }), undefined)
  assert.equal(pi.call('read', { path: join(dir, 'notes.md') }).block, true)
  assert.equal(pi.call('read', { path: join(dir, 'fake-rpc.py') }).block, true)
  assert.equal(pi.call('ls', { path: dir }).block, true)
  assert.equal(pi.call('write', { path: png, content: 'y' }).block, true)
  // A .png name linking out of /tmp resolves to its target first.
  const outside = join(pi.home, 'private.png')
  writeFileSync(outside, 'x')
  if (!outside.startsWith('/tmp/')) {
    symlinkSync(outside, join(dir, 'link.png'))
    assert.equal(pi.call('read', { path: join(dir, 'link.png') }).block, true)
  }
})

test('a misnamed subagent deadline is refused with the timeoutMs form, gated or not', (t) => {
  for (const env of [{}, { PI_LEAD_GATE: '0' }, { PI_SUBAGENT_CHILD: '1' }]) {
    const pi = fakePi(t, env)
    const result = pi.call('subagent', { agent: 'delegate', task: 'x', timeout: 5400 })
    assert.equal(result.block, true)
    for (const detail of ['`timeout`', 'silently dropped', 'timeoutMs: 5400000', '90 min', 'Nothing started']) {
      assert.ok(result.reason.includes(detail), `Missing ${detail}`)
    }
  }
  const pi = fakePi(t, {})
  for (const key of ['deadline', 'timeoutSeconds', 'timeout_s', 'maxRuntime', 'time_limit', 'durationMin']) {
    assert.equal(pi.call('subagent', { agent: 'a', task: 'x', [key]: 60 }).block, true, key)
  }
  assert.ok(checkSubagentDeadline({ deadline: '90m' }).includes('timeoutMs: 5400000'))
  // Fields pi-subagents does read pass through.
  for (const ok of [
    { agent: 'a', task: 'x', timeoutMs: 5400000 },
    { agent: 'a', task: 'x', maxRuntimeMs: 5400000, checkpointBeforeDeadlineMs: 300000, toolTimeoutMs: 1000 },
    { agent: 'a', task: 'x', options: { timeoutMs: 5400000 } },
    { action: 'status', id: 'abc' },
  ]) assert.equal(pi.call('subagent', ok), undefined, JSON.stringify(ok))
  assert.equal(checkSubagentDeadline({}), undefined)
})

test('foreground workers are refused; async workers pass', (t) => {
  for (const env of [{}, { PI_LEAD_GATE: '0' }, { PI_SUBAGENT_CHILD: '1' }]) {
    const pi = fakePi(t, env)
    const blocked = pi.call('subagent', { agent: 'worker', async: false, task: 'edit' })
    assert.equal(blocked.block, true)
    assert.match(blocked.reason, /async: true/)
    assert.match(blocked.reason, /replace\/insert/)
    assert.equal(pi.call('subagent', { agent: 'worker', async: true, task: 'edit' }), undefined)
    assert.equal(pi.call('subagent', { agent: 'worker', task: 'edit' }), undefined)
  }
  const pi = fakePi(t, {})
  assert.equal(pi.call('subagent', { agent: 'scout', async: false, task: 'read' }), undefined)
})

test('unsupported acceptance keys are rejected before dispatch', (t) => {
  const pi = fakePi(t)
  const bad = pi.call('subagent', {
    agent: 'worker', async: true, task: 'x',
    options: { acceptance: { level: 'checked', reason: 'non-code', checks: ['x'], scope: 'x' } },
  })
  assert.equal(bad.block, true)
  assert.match(bad.reason, /acceptance\.checks/)
  assert.match(bad.reason, /Nothing started/)
  const badTop = pi.call('subagent', {
    agent: 'worker', async: true, task: 'x',
    acceptance: { level: 'checked', checks: ['x'] },
  })
  assert.equal(badTop.block, true)
  assert.match(badTop.reason, /acceptance\.checks/)
  assert.equal(pi.call('subagent', {
    agent: 'worker', async: true, task: 'x',
    options: { acceptance: { level: 'checked', reason: 'non-code', evidence: ['manual-notes'] } },
  }), undefined)
})

test('gated lead schemas drop the always-blocked then_run field', (t) => {
  const original = {
    tools: [
      { type: 'function', function: { name: 'write', parameters: { type: 'object', properties: { path: {}, content: {}, then_run: { type: 'object', required: ['command'] } }, required: ['path', 'content', 'then_run'] } } },
      { type: 'function', function: { name: 'edit', parameters: { type: 'object', properties: { path: {}, edits: {}, then_run: { type: 'object' } }, required: ['path', 'edits'] } } },
      { type: 'function', function: { name: 'read', parameters: { type: 'object', properties: { path: {}, then_run: { type: 'object' } } } } },
      { name: 'write', parameters: { type: 'object', properties: { then_run: { type: 'object' }, content: {} }, required: ['then_run', 'content'] } },
    ],
  }
  const payload = structuredClone(original)
  const pi = fakePi(t, { PI_ORCH_NUDGE: '0' })
  pi.emit('before_provider_request', { payload })
  assert.equal(Object.hasOwn(payload.tools[0].function.parameters.properties, 'then_run'), false)
  assert.equal(Object.hasOwn(payload.tools[1].function.parameters.properties, 'then_run'), false)
  assert.deepEqual(payload.tools[0].function.parameters.required, ['path', 'content'])
  assert.equal(Object.hasOwn(payload.tools[2].function.parameters.properties, 'then_run'), true)
  assert.equal(Object.hasOwn(payload.tools[3].parameters.properties, 'then_run'), false)
  assert.deepEqual(payload.tools[3].parameters.required, ['content'])
  // Gate off: schemas stay untouched, so direct edits keep then_run.
  const offPayload = structuredClone(original)
  const off = fakePi(t, { PI_LEAD_GATE: '0', PI_ORCH_NUDGE: '0' })
  off.emit('before_provider_request', { payload: offPayload })
  assert.deepEqual(offPayload, original)
  // Pure helper is idempotent on an empty/malformed payload.
  stripThenRunForGatedLead(undefined)
  stripThenRunForGatedLead({ tools: [{ type: 'function', function: { name: 'write', parameters: { properties: { then_run: {} } } } }] })
})

test('gated lead read-directory error suggests a scout, not a missing ls tool', async (t) => {
  const text = '[E_NOT_TEXT] Path is a directory: /home/u/projects/p. Use ls to inspect directories.'
  const pi = fakePi(t, { PI_ORCH_NUDGE: '0' })
  const out = await pi.emit('tool_result', {
    toolName: 'read', toolCallId: 'r1', isError: true, content: [{ type: 'text', text }],
  })
  assert.match(out.content[0].text, /Delegate a directory listing to a `scout` subagent/)
  assert.doesNotMatch(out.content[0].text, /Use ls to inspect directories/)
  const off = fakePi(t, { PI_LEAD_GATE: '0', PI_ORCH_NUDGE: '0' })
  const untouched = await off.emit('tool_result', {
    toolName: 'read', toolCallId: 'r2', isError: true, content: [{ type: 'text', text }],
  })
  assert.equal(untouched, undefined)
  assert.deepEqual(rewriteGatedReadError([{ type: 'text', text: 'no change' }]), undefined)
})
