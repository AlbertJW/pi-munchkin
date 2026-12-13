import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'
import { discoverAgents, resolveAgentName } from '../npm/node_modules/pi-subagents/src/agents/agents.js'
import { resolveDisabledFeatureSurface } from '../npm/node_modules/pi-subagents/src/shared/disabled-features.js'
import { createSubagentParamsSchema } from '../npm/node_modules/pi-subagents/src/extension/schemas.js'
import { flattenSubagentToolOptions } from '../npm/node_modules/pi-subagents/src/extension/subagent-options.js'
import { normalizePublicSubagentExecution } from '../npm/node_modules/pi-subagents/src/extension/public-execution.js'
import { buildStructuredWorkflowScript } from '../npm/node_modules/pi-subagents/src/workflows/structured-workflow-scripts.js'
import { evaluateAcceptance, resolveEffectiveAcceptance, validateExecutionAcceptance } from '../npm/node_modules/pi-subagents/src/runs/shared/acceptance.js'

const { default: load } = await createJiti(import.meta.url, { fsCache: false }).import('./delegation-nudge.ts')
const review = { required: true, agent: 'quality-reviewer' }
const task = 'research docs only; do not decide from this string'
const aliases = ['worker', 'developer', 'coder', 'implementer', 'develop']
const verifier = homedir() === '/sample' ? '/report.mjs' : new URL('../bin/harness-proof.mjs', import.meta.url)
function gateFor(pin) {
  return { command: `"$HOME/.local/bin/node" "$HOME/.pi/agent/bin/harness-proof.mjs" check ${pin}`, output: 'json' }
}
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'lead-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, '.pi/agent')
  const workspace = join(root, 'worktrees/demo')
  mkdirSync(workspace, { recursive: true, mode: 0o700 })
  const cwd = join(workspace, 'candidate')
  const outside = join(home, '.pi/agent-sibling')
  for (const path of [cwd, outside, ...['extensions', 'lead', 'sessions', 'npm'].map(p => join(root, p))]) mkdirSync(path, { recursive: true })
  const proof = join(root, 'bin/harness-proof.mjs')
  const testFile = '.pi/agent/extensions/demo.test.mjs'
  const source = '.pi/agent/extensions/value.mjs'
  const intent = { file: 'demo.test.mjs', assertions: { demo: 'wanted two' } }
  mkdirSync(join(home, '.local/bin'), { recursive: true })
  symlinkSync(process.execPath, join(home, '.local/bin/node'))
  mkdirSync(join(root, 'bin'))
  copyFileSync(verifier, proof)
  mkdirSync(join(root, 'npm/node_modules'))
  mkdirSync(join(workspace, 'fixture'))
  for (const tree of ['baseline', 'candidate']) {
    mkdirSync(join(workspace, tree, '.pi/agent/extensions'), { recursive: true })
    writeFileSync(join(workspace, tree, source), 'export default 1\n')
  }
  writeFileSync(join(cwd, testFile), `import test from 'node:test'; import assert from 'node:assert/strict'; import n from './value.mjs'; test('demo', () => assert.equal(n, 2, 'wanted two'))\n`)
  writeFileSync(join(workspace, 'intent.json'), JSON.stringify(intent))
  const freeze = JSON.parse(execFileSync(process.execPath, [proof, 'freeze'], {
    cwd, env: { HOME: home, PATH: '/usr/bin' }, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 65536,
  }))
  assert.equal(freeze.red.failures[0].message, 'wanted two')
  const gate = gateFor(freeze.pin)
  const hooks = {}
  const ctx = { cwd: home, isProjectTrusted: () => false, model: { provider: 'test' } }
  for (const [key, value] of Object.entries({ HOME: home, PI_CODING_AGENT_DIR: root, PI_LEAD_GATE: '1', PI_SUBAGENT_CHILD: '0' })) {
    const old = process.env[key]
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old })
    process.env[key] = value
  }
  load({ on: (type, fn) => { hooks[type] = fn }, registerCommand() {}, getActiveTools: () => [] })
  const emit = (type, input, extra) => hooks[type]?.({ type, toolName: 'subagent', toolCallId: 'id', input, ...extra }, ctx)
  const call = input => emit('tool_call', input)
  const result = (input, details) => emit('tool_result', input, { details, isError: false, content: [{ type: 'text', text: 'Review verdict: PASS' }], structuredContent: { keep: true } })
  return { call, result, emit, ctx, home, root, cwd, workspace, testFile, source, outside, gate, worker: { cwd, agent: 'worker', task } }
}

// Reproduce the upstream false green; never execute a reported command.
test('lead blocks checked worker even though native accepts failed-only claims', async t => {
  const { call, cwd, worker } = fixture(t)
  for (const async of [false, true]) {
    const acceptance = resolveEffectiveAcceptance({ acceptanceRole: 'writer', async })
    const report = { criteriaSatisfied: acceptance.criteria.map(({ id }) => ({ id, status: 'satisfied', evidence: 'claim' })),
      changedFiles: [], testsAddedOrUpdated: ['invented'], commandsRun: [{ command: 'false', result: 'failed', summary: 'red' }], residualRisks: [] }
    const ledger = await evaluateAcceptance({ acceptance, cwd, report })
    assert.equal(ledger.status, async ? 'review-required' : 'checked')
    assert.equal((await call({ ...worker, async }))?.block, true, 'missing native verification must stop dispatch')
  }
})

test('lead rejects aliases and weak overrides without classifying task prose', async t => {
  const { call, cwd, worker, gate } = fixture(t)
  const { agents } = discoverAgents(cwd, 'both', 'test', { projectTrusted: false })
  const verify = [{ id: 'gate', ...gate }]
  for (const agent of aliases) {
    assert.equal(resolveAgentName(agent, agents).agent.name, 'worker')
    for (const options of [{ acceptance: false }, { acceptance: 'checked' }, { acceptance: { level: 'none', reason: 'docs' } },
      { gate: 'true' }, { gate: { ...gate, command: gate.command + '; true' } }, { gate, acceptance: false }, { gate, agentContract: { version: 1 } },
      { acceptance: { level: 'verified', verify, review: { required: false } } }, { gate: { ...gate, command: gate.command.slice(0, -1) } },
      ...[{ allowFailure: true }, { env: {} }, { cwd: '..' }, { command: 'true' }].map(change => ({ acceptance: { level: 'verified', verify: [{ ...verify[0], ...change }] } }))]) {
      assert.equal((await call({ ...worker, agent: ` ${agent} `, options }))?.block, true, 'aliases must not bypass the pinned command')
    }
  }
  assert.equal((await call({ ...worker, gate, options: { gate: 'false' } }))?.block, true)
  assert.equal((await call({ ...worker, gate, worktree: true }))?.block, true)
})

test('lead pins typed verification and independent review on actual direct and structured schemas', async t => {
  const { call, cwd, gate, worker } = fixture(t)
  const disabled = resolveDisabledFeatureSurface({ disabledFeatures: ['workflow-scripts'] })
  assert.equal(createSubagentParamsSchema().properties.tasks, undefined)
  assert.equal(createSubagentParamsSchema(disabled).properties.tasks.items.additionalProperties, false)
  const tasks = [{ agent: 'scout', task }, { agent: 'coder', task }]
  const chain = [{ parallel: tasks }]
  assert.throws(() => buildStructuredWorkflowScript('tasks', [{ ...tasks[1], gate }]), /only agent and task/)
  for (const form of [{ tasks }, { chain }]) {
    const field = Object.keys(form)[0]
    assert.match(buildStructuredWorkflowScript(field, form[field]), /runs.all/)
    assert.equal((await call({ cwd, ...form }))?.block, true, 'shared policy must cover parallel writers')
  }
  const explicit = { level: 'verified', verify: [{ id: 'gate', ...gate }], criteria: ['scope'] }
  for (const input of [{ ...worker, options: { gate } }, { ...worker, acceptance: explicit }, { cwd, tasks, options: { gate } }, { cwd, chain, gate }]) {
    assert.equal(await call(input), undefined)
    const params = flattenSubagentToolOptions(input, disabled)
    assert.equal(normalizePublicSubagentExecution(params, { structuredWorkflows: true }).ok, true)
    assert.deepEqual(validateExecutionAcceptance(params), [])
    assert.equal(params.gate, undefined)
    assert.deepEqual(params.acceptance.verify, explicit.verify)
    assert.deepEqual(params.acceptance.review, review)
    if (input.agent && !input.options) assert.deepEqual(params.acceptance.criteria, ['scope'])
  }
})

test('lead uses canonical scope and leaves unrelated and read-only launches untouched', async t => {
  const { call, ctx, home, root, cwd, outside, worker, gate } = fixture(t)
  symlinkSync(cwd, join(home, 'in'))
  symlinkSync(outside, join(root, 'extensions/out'))
  for (const path of [root, join(root, 'extensions'), join(home, 'in'), join(root, 'extensions/out')]) {
    assert.equal((await call({ ...worker, cwd: path, gate }))?.block, true, 'live and aliased harness paths need isolation')
  }
  for (const path of [home, outside, ...['lead', 'sessions', 'npm'].map(p => join(root, p))]) {
    const input = { ...worker, cwd: path, options: { gate: 'npm test' } }
    assert.equal(await call(input), undefined)
    assert.deepEqual(input.options, { gate: 'npm test' })
  }
  ctx.cwd = cwd
  assert.equal((await call({ agent: 'worker', task }))?.block, true)
  for (const input of [{ action: 'get', agent: 'worker' }, { action: 'status', id: 'x' }, { action: 'validate', workflow: true },
    { agent: 'quality-reviewer', task: 'implement' }, { agent: 'scout', task: 'implement' }]) assert.equal(await call(input), undefined)
})

test('lead limits exceptions and labels opaque workflows and revival unverified', async t => {
  const { call, result, worker, cwd, ctx } = fixture(t)
  for (const reason of ['non-code', 'verification-only']) {
    const input = { ...worker, options: { acceptance: { level: 'checked', reason } } }
    assert.equal(await call(input), undefined)
    assert.deepEqual(input.options.acceptance.review, review, 'checked exception still needs independent review')
    assert.match((await result(input, {})).content.at(-1).text, /unverified/)
  }
  for (const reason of ['verification-only please', 'non-code: fix', 'research']) assert.equal((await call({ ...worker, acceptance: { level: 'checked', reason } }))?.block, true)
  ctx.cwd = cwd
  for (const input of [{ cwd, workflow: true }, { cwd, workflow: './tasks.js' }, { cwd, workflow: 'review' }, { action: 'resume', id: 'x', message: 'fix' }]) {
    assert.equal(await call(input), undefined)
    assert.match((await result(input, {})).content.at(-1).text, /unverified/)
  }
})

test('lead never promotes tool success, worker PASS or incomplete native evidence', async t => {
  const { call, result, worker, gate } = fixture(t)
  for (const status of [undefined, 'checked', 'rejected', 'review-required', 'reviewed']) {
    const input = { ...worker, options: { gate } }
    assert.equal(await call(input), undefined)
    const details = status ? { mode: 'single', runId: 'demo', results: [{ exitCode: 0, acceptance: { status, evidenceStatus: 'verified',
      verifyRuns: [], childReport: { commandsRun: [{ result: 'failed' }] } } }] } : { mode: 'async', runId: 'demo' }
    const patch = await result(input, details)
    assert.equal(patch?.content?.at(-1).text.includes('acceptance withheld'), true, 'result must withhold acceptance')
    assert.deepEqual(patch.structuredContent, { keep: true })
    assert.equal(patch.details, undefined)
  }
})

test('lead rejects a fabricated receipt even with its exact pin', async t => {
  const { call, cwd, workspace, worker } = fixture(t)
  const file = join(workspace, 'red.json')
  const receipt = JSON.parse(readFileSync(file))
  const forged = structuredClone(receipt)
  forged.intent.assertions.demo = forged.red.failures[0].message = 'different failure'
  for (const fake of [{ cwd, test: 'x.test.mjs' }, { ...receipt, red: { ...receipt.red, failures: [] } }, forged]) {
    if (fake === forged) writeFileSync(join(workspace, 'intent.json'), JSON.stringify(forged.intent))
    const bytes = JSON.stringify(fake, null, 2) + '\n'
    writeFileSync(file, bytes)
    const gate = gateFor(createHash('sha256').update(bytes).digest('hex'))
    assert.equal((await call({ ...worker, gate }))?.block, true, 'pinned fabrication must not authorize dispatch')
  }
})

test('lead rejects stale preimplementation inputs before dispatch', async t => {
  const { call, workspace, source, testFile, worker, gate } = fixture(t)
  const check = async () => assert.equal((await call({ ...worker, gate }))?.block, true, 'stale freeze must stop dispatch')
  const testPath = join(worker.cwd, testFile)
  const saved = readFileSync(testPath)
  writeFileSync(testPath, saved + '// equivalent edit\n')
  await check()
  writeFileSync(testPath, saved)
  const config = join(workspace, 'fixture/settings.json')
  writeFileSync(config, '{}')
  await check()
  rmSync(config)
  for (const tree of ['baseline', 'candidate']) writeFileSync(join(workspace, tree, source), 'export default 0\n')
  await check()
})

test('lead rejects implementation started before dispatch', async t => {
  const { call, source, worker, gate } = fixture(t)
  writeFileSync(join(worker.cwd, source), 'export default 2\n')
  assert.equal((await call({ ...worker, gate }))?.block, true, 'changed candidate must stop dispatch')
})

test('lead leaves unrelated subagent results exactly untouched', async t => {
  const { call, result, worker, home, outside } = fixture(t)
  for (const input of [{ ...worker, cwd: home }, { ...worker, cwd: outside }, { ...worker, agent: 'scout' },
    { ...worker, agent: 'quality-reviewer' }, { workflow: true, cwd: outside }, { action: 'resume', id: 'other' }]) {
    assert.equal(await call(input), undefined)
    assert.equal(await result(input, { keep: true }), undefined, 'unscoped result must not receive a patch')
  }
})

test('lead does not leak scoped results across call IDs or lifecycle boundaries', async t => {
  const { call, result, emit, cwd } = fixture(t)
  const input = { cwd, workflow: true }
  for (const boundary of ['tool_execution_end', 'agent_settled', 'session_shutdown']) {
    assert.equal(await call(input), undefined)
    assert.equal(await emit('tool_result', input, { toolCallId: 'other', content: [] }), undefined, 'unknown call ID must not receive a patch')
    await emit(boundary, input)
    assert.equal(await result(input, {}), undefined)
  }
})
