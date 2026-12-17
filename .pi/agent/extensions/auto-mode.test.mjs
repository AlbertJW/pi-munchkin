// extensions/auto-mode.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createJiti } from '../npm/node_modules/jiti/lib/jiti.mjs'

process.env.PI_AUTO_NO_NOTIFY = '1'
const jiti = createJiti(import.meta.url, { fsCache: false })
const mod = await jiti.import('./auto-mode.ts')
const runContext = await jiti.import('./auto-mode/run-context.ts')

function makeRepo(dir) {
  mkdirSync(dir, { recursive: true })
  const git = (args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git(['init'])
  git(['config', 'user.email', 't@t'])
  git(['config', 'user.name', 't'])
  writeFileSync(join(dir, 'README.md'), '# demo\n')
  git(['add', 'README.md'])
  git(['commit', '-m', 'init'])
  return dir
}

function setup(t, opts = {}) {
  const home = mkdtempSync(join(tmpdir(), 'auto-main-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  let cwd = home
  if (opts.repo) cwd = makeRepo(join(home, 'proj'))
  else if (opts.nongitProject) {
    cwd = join(home, 'projects', 'proj')
    mkdirSync(cwd, { recursive: true })
  }
  const prevHome = process.env.HOME
  process.env.HOME = home
  t.after(() => {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
  })
  mod._resetForTests()
  const hooks = {}
  const commands = {}
  const sent = []
  const notices = []
  const status = {}
  const pi = {
    on(type, fn) {
      ;(hooks[type] ||= []).push(fn)
      return () => {}
    },
    registerCommand(name, options) {
      commands[name] = options
    },
    sendUserMessage(text, options) {
      sent.push({ text, options })
    },
    getSessionName() {
      return undefined
    },
    async setModel() {
      return true
    },
  }
  const ctx = {
    cwd,
    ui: {
      notify(text, level) {
        notices.push({ text, level })
      },
      setStatus(key, value) {
        status[key] = value
      },
    },
    sessionManager: { getSessionId: () => opts.sessionId || 'sess1', getCwd: () => cwd },
    model: opts.model || { provider: 'llama-swap', id: 'qwen4' },
    isIdle: () => true,
    hasPendingMessages: () => false,
    modelRegistry: { getAvailable: () => [] },
  }
  mod.default(pi)
  const emit = async (type, event = {}) => {
    const out = []
    for (const fn of hooks[type] || []) out.push(await fn({ type, ...event }, ctx))
    return out
  }
  const start = async (args = 'fix bug', c = ctx) => {
    await commands.auto.handler(args, c)
    const st = mod._stateForTests()
    mkdirSync(dirname(st.taskFile), { recursive: true })
    return st
  }
  return { home, cwd, pi, ctx, hooks, commands, sent, notices, status, emit, start }
}

const taskMarkdown = (done = 'file: DONE.txt must contain "DONE"', next = 'make DONE.txt') =>
  `# Fix bug\n\n## Goal\nFix the bug\n\n## Done-when\n${done}\n\n## Plan\n1. test\n\n## Decisions\n\n## Held\n\n## Next action\n${next}\n`

function artifactDirForTest(t, home) {
  const tempRoot = join(home, 'subagents-temp')
  const artifacts = join(tempRoot, 'artifacts')
  mkdirSync(artifacts, { recursive: true })
  const previous = process.env.PI_SUBAGENTS_TEMP_ROOT
  process.env.PI_SUBAGENTS_TEMP_ROOT = tempRoot
  t.after(() => {
    if (previous === undefined) delete process.env.PI_SUBAGENTS_TEMP_ROOT
    else process.env.PI_SUBAGENTS_TEMP_ROOT = previous
  })
  return artifacts
}

test('/auto starts, records status and writes the first prompt; /auto off clears it', async (t) => {
  const h = setup(t)
  const st = await h.start('fix bug')
  assert.equal(st.phase, 'working')
  assert.match(st.taskFile, /lead\/fix-bug\.md$/)
  assert.match(h.status['auto-mode'], /AUTO/)
  assert.match(h.sent[0].text, /Write lead\/fix-bug\.md/)
  await h.commands.auto.handler('off', h.ctx)
  assert.equal(mod._stateForTests().phase, 'off')
  assert.equal(h.status['auto-mode'], undefined)
})

test('the prompt addendum is present while auto mode is on', async (t) => {
  const h = setup(t)
  await h.start('fix bug')
  const out = await h.emit('before_agent_start', { systemPrompt: 'BASE', messageType: 'user', prompt: 'x' })
  const prompt = out[0].systemPrompt
  assert.match(prompt, /^BASE/)
  assert.match(prompt, /Auto mode \(active\)/)
  assert.match(prompt, /Suspended for this auto run/)
  assert.match(prompt, /exact-diff approval step is replaced/)
})

test('a typed message turns auto off but an extension message does not', async (t) => {
  const h = setup(t)
  await h.start('fix bug')
  await h.emit('input', { source: 'extension', text: 'synthetic' })
  assert.equal(mod._stateForTests().phase, 'working')
  await h.emit('input', { source: 'interactive', text: 'hi' })
  assert.equal(mod._stateForTests().phase, 'off')
  assert.ok(h.notices.some((n) => /Auto mode off/.test(n.text)))
})

test('ask_user_question is answered with the recommended option and blocked', async (t) => {
  const h = setup(t)
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const out = await h.emit('tool_call', {
    toolName: 'ask_user_question',
    toolCallId: 'q1',
    input: {
      questions: [
        { question: 'Pick one?', options: [{ label: 'First' }, { label: 'Second (Recommended)' }] },
      ],
    },
  })
  assert.equal(out[0].block, true)
  assert.match(out[0].reason, /Second \(Recommended\)/)
  assert.match(readFileSync(st.taskFile, 'utf8'), /auto-answered ask_user_question/)
})

test('held actions are blocked and queued under ## Held', async (t) => {
  const h = setup(t)
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const out = await h.emit('tool_call', { toolName: 'bash', toolCallId: 'b1', input: { command: 'git push origin main' } })
  assert.equal(out[0].block, true)
  assert.match(out[0].reason, /^Held for the user:/)
  assert.match(readFileSync(st.taskFile, 'utf8'), /## Held\n- git push origin main/)
  const mcp = await h.emit('tool_call', { toolName: 'mcp__gmail__send_email', toolCallId: 'm1', input: {} })
  assert.equal(mcp[0].block, true)
})

test('self-preservation blocks reboot and protected file writes', async (t) => {
  const h = setup(t)
  const st = await h.start('fix bug')
  const reboot = await h.emit('tool_call', { toolName: 'bash', toolCallId: 'b1', input: { command: 'reboot' } })
  assert.equal(reboot[0].block, true)
  assert.match(reboot[0].reason, /self-preservation/)
  const write = await h.emit('tool_call', {
    toolName: 'write',
    toolCallId: 'w1',
    input: { path: join(h.home, '.pi/agent/settings.json'), content: '{}' },
  })
  assert.equal(write[0].block, true)
  assert.match(write[0].reason, /self-preservation/)
  assert.equal(st.phase, 'working')
})

test('the continue loop: question gets decide-yourself, done-check starts QA and review', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  await h.emit('turn_end')
  await h.emit('agent_end', {
    messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Done. Should I continue?' }], stopReason: 'stop' }],
  })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'working')
  assert.match(h.sent.at(-1).text, /decide yourself/)

  // The done-check now passes -> finishing runs QA and asks the lead to launch a review.
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('turn_end')
  await h.emit('agent_end', {
    messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }],
  })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'review-requested')
  assert.match(h.sent.at(-1).text, /quality-reviewer/)
  assert.ok(mod._stateForTests().qa?.doneWorking.ok)
  assert.ok(mod._stateForTests().qa?.doneClean?.ok)

  // Lead runs the quality-reviewer; PASS ends the run as done.
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev1', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'rev1', isError: false, content: [{ type: 'text', text: 'Review verdict: PASS\nAll good.' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'off')
  const task = readFileSync(st.taskFile, 'utf8')
  assert.match(task, /## Auto run/)
  assert.match(task, /Outcome: \*\*done\*\*/)
  assert.ok(task.indexOf('## Auto run') < task.indexOf('## Next action'))
  assert.equal(h.status['auto-mode'], undefined)
})

test('a done-check change is recorded and flagged when it gets easier', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown('file: DONE.txt must contain "hello world"'))
  const settle = async () => {
    await h.emit('agent_start')
    await h.emit('turn_end')
    await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Still working.' }], stopReason: 'stop' }] })
    await h.emit('agent_settled')
  }
  await settle()
  writeFileSync(st.taskFile, taskMarkdown('file: DONE.txt must contain "hello"'))
  await settle()
  const state = mod._stateForTests()
  assert.equal(state.doneCheckHistory.length, 1)
  assert.equal(state.doneCheckHistory[0].easier, true)
  assert.equal(state.easierFlag, true)
})

test('a file write creates a checkpoint in the repo without changing the working tree', async (t) => {
  const h = setup(t, { repo: true })
  await h.start('fix bug')
  const file = join(h.cwd, 'README.md')
  const out = await h.emit('tool_call', { toolName: 'write', toolCallId: 'w1', input: { path: file, content: '# changed\n' } })
  assert.equal(out[0], undefined)
  const ref = execFileSync('git', ['-C', h.cwd, 'rev-parse', 'refs/auto/sess1/1'], { encoding: 'utf8' }).trim()
  assert.match(ref, /^[0-9a-f]{40}$/)
  assert.equal(readFileSync(file, 'utf8'), '# demo\n')
})

test('auto-trash copies a file outside git before a write', async (t) => {
  const h = setup(t)
  await h.start('fix bug')
  const target = join(h.home, 'plain.txt')
  writeFileSync(target, 'original')
  await h.emit('tool_call', { toolName: 'write', toolCallId: 'w1', input: { path: target, content: 'new' } })
  const trashed = join(h.home, '.pi/agent/auto-trash/sess1', target.replace(/^\/+/, ''))
  assert.equal(existsSync(trashed), true)
  assert.equal(readFileSync(trashed, 'utf8'), 'original')
})

test('an expired login stops the run as needs-you', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  await h.emit('agent_end', {
    messages: [{ role: 'assistant', content: [{ type: 'text', text: '' }], stopReason: 'error', errorMessage: 'Failed to authenticate: this login reached its time limit', usage: { input: 0, output: 0 } }],
  })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /Outcome: \*\*needs you\*\*/)
})

test('three identical tool errors trigger a step-back oracle, and the oracle advice resumes work', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  for (let i = 0; i < 3; i++) {
    await h.emit('tool_result', { toolName: 'bash', toolCallId: `e${i}`, isError: true, content: [{ type: 'text', text: 'Error: exit 1 something failed' }] })
  }
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Still failing.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'stepback-requested')
  assert.match(h.sent.at(-1).text, /stuck signal/)
  assert.match(h.sent.at(-1).text, /oracle/)

  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'orc1', input: { agent: 'oracle', task: 'advise', async: false } })
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'orc1', isError: false, content: [{ type: 'text', text: 'Try a different approach: rewrite the parser.' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'working')
  assert.match(h.sent.at(-1).text, /Try a different approach/)
})

test('--max-turns goes to finishing and the review FIX path asks for a fix', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug --max-turns 1')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  await h.emit('turn_end')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Working.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'review-requested')
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev1', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'rev1', isError: false, content: [{ type: 'text', text: 'Review verdict: FIX\nPlease fix the edge case.' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'fixing')
  assert.match(h.sent.at(-1).text, /fix round 1\/2/)
})

test('agent_end only records state; finishing runs once on agent_settled', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  const before = h.sent.length
  await h.emit('agent_end', {
    messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }],
  })
  assert.equal(h.sent.length, before, 'agent_end must not send or start QA')
  assert.equal(mod._stateForTests().phase, 'working')
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'review-requested')
  assert.equal(h.sent.filter((m) => /quality-reviewer/.test(m.text)).length, 1)
})

test('a review prompt is not sent twice while the reviewer is running', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(h.sent.filter((m) => /quality-reviewer/.test(m.text)).length, 1)
  // A second settle in the same run must be ignored by sentForRun.
  await h.emit('agent_settled')
  assert.equal(h.sent.filter((m) => /quality-reviewer/.test(m.text)).length, 1)
  assert.equal(mod._stateForTests().phase, 'review-requested')
})

test('review and oracle launches must be blocking (async: false)', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'review-requested')
  const blocked = await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-noasync', input: { agent: 'quality-reviewer', task: 'review' } })
  assert.equal(blocked[0].block, true)
  assert.match(blocked[0].reason, /async: false/)
  assert.equal(mod._stateForTests().phase, 'review-requested')
  const ok = await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-sync', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  assert.equal(ok[0], undefined)
  assert.equal(mod._stateForTests().pendingReview.toolCallId, 'rev-sync')
})

test('bg_run and write/edit then_run shell commands are guarded', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const bg = await h.emit('tool_call', { toolName: 'bg_run', toolCallId: 'bg1', input: { command: 'git push origin main' } })
  assert.equal(bg[0].block, true)
  assert.match(bg[0].reason, /^Held for the user:/)
  const fused = await h.emit('tool_call', {
    toolName: 'write',
    toolCallId: 'w1',
    input: { path: join(h.cwd, 'new.txt'), content: 'x', then_run: { command: 'git push origin main' } },
  })
  assert.equal(fused[0].block, true)
  assert.match(fused[0].reason, /^Held for the user:/)
  assert.match(readFileSync(st.taskFile, 'utf8'), /git push origin main/)
  assert.equal(mod._stateForTests().touchedFiles.includes(join(h.cwd, 'new.txt')), false, 'a held fusion must not record the file as touched')
})

test('idle loop waits for an active async worker and resumes after its wake', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  const before = h.sent.length
  const launch = await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'worker1', input: { agent: 'worker', task: 'do work' } })
  assert.equal(launch[0], undefined)
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'worker1', isError: false, content: [{ type: 'text', text: 'started background run' }] })
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Working.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(h.sent.length, before, 'must not wake the lead while the worker is running')
  await h.emit('input', { source: 'extension', text: 'Inspect subagent updates above. Worker done.' })
  await h.emit('agent_start')
  await h.emit('agent_settled')
  assert.ok(h.sent.length > before, 'must continue after the worker wake')
})

test('child sessions of an active auto run activate guard-only mode and ledger their actions', async (t) => {
  const h = setup(t, { repo: true, sessionId: 'child1' })
  const agent = join(h.home, '.pi/agent')
  const taskFile = join(agent, 'lead', 'child-task.md')
  mkdirSync(dirname(taskFile), { recursive: true })
  writeFileSync(taskFile, taskMarkdown())
  runContext.writeRunMarker(agent, {
    version: 1,
    parentSessionId: 'parent1',
    parentPid: process.pid,
    task: 'fix bug',
    taskSlug: 'child-task',
    taskFile,
    modeKind: 'local',
    modelRef: 'llama-swap/qwen4',
    startedAt: Date.now(),
    updatedAt: Date.now(),
    active: true,
  })
  const old = process.env.PI_SUBAGENT_PARENT_SESSION
  process.env.PI_SUBAGENT_PARENT_SESSION = 'parent1'
  t.after(() => {
    if (old === undefined) delete process.env.PI_SUBAGENT_PARENT_SESSION
    else process.env.PI_SUBAGENT_PARENT_SESSION = old
  })
  await h.emit('session_start')
  const state = mod._stateForTests()
  assert.equal(state.guardOnly, true)
  assert.equal(state.taskFile, taskFile)
  const push = await h.emit('tool_call', { toolName: 'bash', toolCallId: 'c1', input: { command: 'git push origin main' } })
  assert.equal(push[0].block, true)
  assert.match(push[0].reason, /^Held for the user:/)
  assert.match(readFileSync(taskFile, 'utf8'), /git push origin main/)
  const write = await h.emit('tool_call', { toolName: 'write', toolCallId: 'c2', input: { path: join(h.cwd, 'README.md'), content: '# changed\n' } })
  assert.equal(write[0], undefined)
  const events = runContext.readRunLedger(agent, 'parent1')
  assert.ok(events.some((e) => e.type === 'held' && /git push/.test(e.action)))
  assert.equal(events.find((e) => e.type === 'held')?.sessionId, 'child1')
  assert.ok(events.some((e) => e.type === 'checkpoint'))
  assert.ok(events.some((e) => e.type === 'touched'))
  const ref = execFileSync('git', ['-C', h.cwd, 'rev-parse', 'refs/auto/child1/1'], { encoding: 'utf8' }).trim()
  assert.match(ref, /^[0-9a-f]{40}$/)
})

test('lead task-note writes do not trigger the harness regression suite', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('tool_call', { toolName: 'write', toolCallId: 'note1', input: { path: st.taskFile, content: taskMarkdown() } })
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  const state = mod._stateForTests()
  assert.equal(state.phase, 'review-requested')
  assert.equal(state.qa.regressions.length, 0)
})

test('parent QA/report merges worker ledger held actions and touched projects', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  writeFileSync(join(h.cwd, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }))
  const agent = join(h.home, '.pi/agent')
  runContext.appendRunLedger(agent, 'sess1', {
    type: 'touched',
    file: join(h.cwd, 'README.md'),
    repo: { root: h.cwd, harness: false, workTree: h.cwd },
    when: Date.now(),
  })
  runContext.appendRunLedger(agent, 'sess1', { type: 'held', action: 'git push origin main', when: 12345 })
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  const state = mod._stateForTests()
  assert.equal(state.phase, 'review-requested')
  assert.ok(state.qa.regressions.some((r) => r.root === h.cwd))
  assert.ok(state.held.some((x) => x.action === 'git push origin main'))
  // Finishing clears the run marker and the child ledger.
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-clean', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'rev-clean', isError: false, content: [{ type: 'text', text: 'Review verdict: PASS\nGood.' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'off')
  assert.equal(runContext.readRunLedger(agent, 'sess1').length, 0)
  assert.equal(existsSync(runContext.markerPath(agent, 'sess1')), false)
})

test('auto-mode prompt addendum is stable across turns and removed when off', async (t) => {
  const h = setup(t)
  await h.start('fix bug')
  const a = await h.emit('before_agent_start', { systemPrompt: 'BASE', messageType: 'user', prompt: 'x' })
  const b = await h.emit('before_agent_start', { systemPrompt: 'BASE', messageType: 'user', prompt: 'y' })
  assert.equal(a[0].systemPrompt, b[0].systemPrompt)
  await h.commands.auto.handler('off', h.ctx)
  const c = await h.emit('before_agent_start', { systemPrompt: 'BASE', messageType: 'user', prompt: 'z' })
  assert.equal(c[0], undefined)
})

test('a truncated review result is parsed from its saved output file', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'review-requested')
  const review = join(artifactDirForTest(t, h.home), 'review.md')
  writeFileSync(review, 'Review complete — long preamble.\n\nReview verdict: PASS\nAll good.\n')
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-long', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', {
    toolName: 'subagent', toolCallId: 'rev-long', isError: false,
    content: [{ type: 'text', text: `Review complete — long preamble. …\n\nOutput saved to: ${review} (1.0 KB, 4 lines). Read this file if needed.` }],
  })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /Outcome: \*\*done\*\*/)
})

test('a truncated oracle answer is recovered from its saved output file', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  for (let i = 0; i < 3; i++) {
    await h.emit('tool_result', { toolName: 'bash', toolCallId: `oe${i}`, isError: true, content: [{ type: 'text', text: 'Error: exit 1 something failed' }] })
  }
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Still failing.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'stepback-requested')
  const advice = join(artifactDirForTest(t, h.home), 'oracle.md')
  writeFileSync(advice, 'Use a different parser path.\n')
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'orc-long', input: { agent: 'oracle', task: 'advise', async: false } })
  await h.emit('tool_result', {
    toolName: 'subagent', toolCallId: 'orc-long', isError: false,
    content: [{ type: 'text', text: `Oracle spoke at length. …\n\nOutput saved to: ${advice} (1.0 KB, 2 lines). Read this file if needed.` }],
  })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'working')
  assert.match(h.sent.at(-1).text, /Use a different parser path/)
})

async function reachReview(h) {
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'review-requested')
  return st
}

test('a failed quality-reviewer result is retried instead of ending the run', async (t) => {
  const h = setup(t, { repo: true })
  const st = await reachReview(h)
  const before = h.sent.filter((m) => /quality-reviewer/.test(m.text)).length
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-error', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'rev-error', isError: true, content: [{ type: 'text', text: 'Error: subagent runner failed' }] })
  await h.emit('agent_settled')
  const s = mod._stateForTests()
  assert.equal(s.phase, 'review-requested')
  assert.equal(s.pendingReview, undefined)
  assert.equal(s.reviewResult, undefined)
  assert.equal(h.sent.filter((m) => /quality-reviewer/.test(m.text)).length, before + 1)
  assert.doesNotMatch(readFileSync(st.taskFile, 'utf8'), /## Auto run/)
})

test('a failed oracle result is retried instead of applied as advice', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  for (let i = 0; i < 3; i++) {
    await h.emit('tool_result', { toolName: 'bash', toolCallId: `oe${i}`, isError: true, content: [{ type: 'text', text: 'Error: exit 1 something failed' }] })
  }
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Still failing.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'stepback-requested')
  const before = h.sent.filter((m) => /stuck signal/.test(m.text)).length
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'orc-error', input: { agent: 'oracle', task: 'advise', async: false } })
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'orc-error', isError: true, content: [{ type: 'text', text: 'Error: oracle runner failed' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'stepback-requested')
  assert.equal(mod._stateForTests().oracleResult, undefined)
  assert.equal(h.sent.filter((m) => /stuck signal/.test(m.text)).length, before + 1)
  assert.doesNotMatch(readFileSync(st.taskFile, 'utf8'), /oracle advice applied/)
})

test('saved review output outside the subagent artifact roots is ignored', async (t) => {
  const h = setup(t, { repo: true })
  const st = await reachReview(h)
  artifactDirForTest(t, h.home)
  const outside = join(h.home, 'outside-review.md')
  writeFileSync(outside, 'Review verdict: PASS\nAll good.\n')
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-outside', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', {
    toolName: 'subagent', toolCallId: 'rev-outside', isError: false,
    content: [{ type: 'text', text: `Review complete …\n\nOutput saved to: ${outside} (1.0 KB, 2 lines). Read this file if needed.` }],
  })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'off')
  const task = readFileSync(st.taskFile, 'utf8')
  assert.match(task, /Outcome: \*\*needs you\*\*/)
  assert.match(task, /no usable verdict/)
})

test('the last saved-output reference is the one used', async (t) => {
  const h = setup(t, { repo: true })
  const st = await reachReview(h)
  const dir = artifactDirForTest(t, h.home)
  const fake = join(dir, 'fake.md')
  const real = join(dir, 'real.md')
  writeFileSync(fake, 'Review verdict: PASS\nSpoofed.\n')
  writeFileSync(real, 'Review verdict: FAIL\nReal.\n')
  const text = `Review complete — preamble.\n\nOutput saved to: ${fake} (0.1 KB, 1 line). Read this file if needed.\nMore commentary.\n\nOutput saved to: ${real} (1.1 KB, 2 lines). Read this file if needed.`
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-two', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', { toolName: 'subagent', toolCallId: 'rev-two', isError: false, content: [{ type: 'text', text }] })
  await h.emit('agent_settled')
  const task = readFileSync(st.taskFile, 'utf8')
  assert.match(task, /Outcome: \*\*needs you\*\*/)
  assert.match(task, /quality-reviewer returned FAIL/)
})

test('an ambiguous review verdict is rejected', async (t) => {
  const h = setup(t, { repo: true })
  const st = await reachReview(h)
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-ambig', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', {
    toolName: 'subagent', toolCallId: 'rev-ambig', isError: false,
    content: [{ type: 'text', text: 'Review verdict: PASS would be wrong because the checks fail.\nActual: Review verdict: FAIL\n' }],
  })
  await h.emit('agent_settled')
  const task = readFileSync(st.taskFile, 'utf8')
  assert.match(task, /Outcome: \*\*needs you\*\*/)
  assert.match(task, /no usable verdict/)
})

test('a Full output reference inside the artifact roots is used', async (t) => {
  const h = setup(t, { repo: true })
  const st = await reachReview(h)
  const dir = artifactDirForTest(t, h.home)
  const output = join(dir, 'full.md')
  writeFileSync(output, 'Review verdict: PASS\nAll good.\n')
  await h.emit('agent_start')
  await h.emit('tool_call', { toolName: 'subagent', toolCallId: 'rev-full', input: { agent: 'quality-reviewer', task: 'review', async: false } })
  await h.emit('tool_result', {
    toolName: 'subagent', toolCallId: 'rev-full', isError: false,
    content: [{ type: 'text', text: `Review complete …\n\nFull output: ${output} (1.0 KB, 4 lines). Read it if needed.` }],
  })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /Outcome: \*\*done\*\*/)
})

test('a model error while review is requested is routed to recovery', async (t) => {
  const h = setup(t, { repo: true })
  await reachReview(h)
  const before = h.sent.length
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: '' }], stopReason: 'error', errorMessage: 'ECONNREFUSED 127.0.0.1:8080', usage: { input: 0, output: 0 } }] })
  await h.emit('agent_settled')
  const s = mod._stateForTests()
  assert.equal(s.phase, 'review-requested')
  assert.equal(h.sent.length, before)
  assert.ok(s.decisions.some((d) => /model error \(local/.test(d)))
  await h.commands.auto.handler('off', h.ctx)
})

test('a model error while stepback is requested is routed to recovery', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await h.emit('agent_start')
  for (let i = 0; i < 3; i++) {
    await h.emit('tool_result', { toolName: 'bash', toolCallId: `se${i}`, isError: true, content: [{ type: 'text', text: 'Error: exit 1 something failed' }] })
  }
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Still failing.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(mod._stateForTests().phase, 'stepback-requested')
  const before = h.sent.length
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: '' }], stopReason: 'error', errorMessage: 'ECONNREFUSED 127.0.0.1:8080', usage: { input: 0, output: 0 } }] })
  await h.emit('agent_settled')
  const s = mod._stateForTests()
  assert.equal(s.phase, 'stepback-requested')
  assert.equal(h.sent.length, before)
  assert.ok(s.decisions.some((d) => /model error \(local/.test(d)))
  await h.commands.auto.handler('off', h.ctx)
})

test('a held command in the done-check is blocked, not executed', async (t) => {
  const h = setup(t, { repo: true })
  const remote = mkdtempSync(join(tmpdir(), 'auto-donecheck-remote-'))
  t.after(() => rmSync(remote, { recursive: true, force: true }))
  execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' })
  execFileSync('git', ['-C', h.cwd, 'remote', 'add', 'origin', remote], { stdio: 'pipe' })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown('```sh\ngit push origin HEAD\n```'))
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  const refs = execFileSync('git', ['-C', remote, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' }).trim()
  assert.equal(refs, '')
  const s = mod._stateForTests()
  assert.equal(s.phase, 'working')
  assert.ok(s.held.some((x) => /git push origin HEAD/.test(x.action)))
})

test('a done-check cannot write a protected file', async (t) => {
  const h = setup(t, { repo: true })
  const settings = join(h.home, '.pi/agent/settings.json')
  mkdirSync(dirname(settings), { recursive: true })
  writeFileSync(settings, '{"safe":true}\n')
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown('```sh\nprintf hacked > ' + settings + '\n```'))
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(readFileSync(settings, 'utf8'), '{"safe":true}\n')
  assert.equal(mod._stateForTests().phase, 'working')
})

test('a held project test script is blocked during QA', async (t) => {
  const h = setup(t, { repo: true })
  const remote = mkdtempSync(join(tmpdir(), 'auto-testcmd-remote-'))
  t.after(() => rmSync(remote, { recursive: true, force: true }))
  execFileSync('git', ['init', '--bare', remote], { stdio: 'pipe' })
  execFileSync('git', ['-C', h.cwd, 'remote', 'add', 'origin', remote], { stdio: 'pipe' })
  writeFileSync(join(h.cwd, 'package.json'), JSON.stringify({ name: 'proj', scripts: { test: 'git push origin HEAD' } }))
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const done = join(h.cwd, 'DONE.txt')
  await h.emit('tool_call', { toolName: 'write', toolCallId: 'w-done', input: { path: done, content: 'DONE\n' } })
  writeFileSync(done, 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  const refs = execFileSync('git', ['-C', remote, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' }).trim()
  assert.equal(refs, '')
  const qa = mod._stateForTests().qa
  assert.equal(qa.regressions.length, 1)
  assert.equal(qa.regressions[0].ok, false)
  assert.match(qa.regressions[0].detail, /blocked by auto-mode guard/)
  assert.ok(mod._stateForTests().held.some((x) => /script test: git push origin HEAD/.test(x.action)))
})

test('a touched non-git project is included in regression QA', async (t) => {
  const h = setup(t)
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const proj = mkdtempSync(join(tmpdir(), 'auto-nongit-proj-'))
  t.after(() => rmSync(proj, { recursive: true, force: true }))
  writeFileSync(join(proj, 'package.json'), JSON.stringify({ scripts: { test: 'node test.js' } }))
  writeFileSync(join(proj, 'test.js'), 'console.log("project test ran")\n')
  const file = join(proj, 'index.js')
  writeFileSync(file, 'x\n')
  runContext.appendRunLedger(join(h.home, '.pi/agent'), 'sess1', { type: 'touched', file, repo: null, when: Date.now() })
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  const qa = mod._stateForTests().qa
  assert.ok(qa.regressions.some((r) => r.root === proj && r.ok && !r.skipped && r.command === 'npm test'))
})

test('an empty git repo can pass the clean-snapshot done-check', async (t) => {
  const h = setup(t)
  execFileSync('git', ['-C', h.home, 'init', '-q'])
  execFileSync('git', ['-C', h.home, 'config', 'user.email', 't@t'])
  execFileSync('git', ['-C', h.home, 'config', 'user.name', 't'])
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  writeFileSync(join(h.cwd, 'DONE.txt'), 'DONE\n')
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  const qa = mod._stateForTests().qa
  assert.equal(qa.doneWorking.ok, true)
  assert.equal(qa.doneClean?.ok, true)
})

test('a non-git project under a harness home is not checked in the harness repo', async (t) => {
  const h = setup(t, { nongitProject: true })
  const gitDir = join(h.home, '.harness-config.git')
  execFileSync('git', ['init', '--bare', gitDir], { stdio: 'pipe' })
  const hg = (args) => execFileSync('git', [`--git-dir=${gitDir}`, `--work-tree=${h.home}`, ...args], { cwd: h.home, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim()
  mkdirSync(join(h.home, '.pi/agent'), { recursive: true })
  writeFileSync(join(h.home, '.pi/agent/settings.json'), '{}\n')
  hg(['config', 'user.email', 't@t'])
  hg(['config', 'user.name', 't'])
  hg(['add', '.pi/agent/settings.json'])
  hg(['commit', '-m', 'init'])
  writeFileSync(join(h.home, '.pi/agent/settings.json'), '{"changed":true}\n')
  writeFileSync(join(h.cwd, 'verify.js'), 'console.log("project check ran")\n')
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown('```sh\ncwd: ' + h.cwd + '\nnode verify.js\n```'))
  await h.emit('agent_start')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  const state = mod._stateForTests()
  assert.ok(state.qa)
  assert.equal(state.qa.doneWorking.ok, true)
  assert.equal(state.qa.doneClean?.ok, true)
  assert.match(state.qa.doneClean?.note || '', /no git repo/)
  assert.doesNotMatch(state.qa.doneClean?.detail || '', /spawn bash ENOENT/)
  assert.ok(!state.checkpoints.some((c) => c.repo === 'harness'))
})

test('the clean-snapshot done-check command runs once', async (t) => {
  const h = setup(t, { repo: true })
  const counter = join(h.home, 'done-counter.txt')
  const st = await h.start('fix bug --max-turns 1')
  writeFileSync(st.taskFile, taskMarkdown('```sh\nprintf x >> "' + counter + '"\n```'))
  await h.emit('agent_start')
  await h.emit('turn_end')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Finished.' }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
  assert.equal(readFileSync(counter, 'utf8').length, 2)
})

test('stopping auto mode clears the run marker and ledger', async (t) => {
  const h = setup(t)
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const agent = join(h.home, '.pi/agent')
  runContext.appendRunLedger(agent, 'sess1', { type: 'held', action: 'git push origin main', when: 1 })
  assert.equal(existsSync(runContext.markerPath(agent, 'sess1')), true)
  await h.emit('input', { text: 'please stop' })
  assert.equal(mod._stateForTests().phase, 'off')
  assert.equal(existsSync(runContext.markerPath(agent, 'sess1')), false)
  assert.equal(existsSync(runContext.ledgerPath(agent, 'sess1')), false)
})

test('session shutdown clears the run marker and ledger', async (t) => {
  const h = setup(t)
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const agent = join(h.home, '.pi/agent')
  runContext.appendRunLedger(agent, 'sess1', { type: 'held', action: 'git push origin main', when: 1 })
  await h.emit('session_shutdown')
  assert.equal(existsSync(runContext.markerPath(agent, 'sess1')), false)
  assert.equal(existsSync(runContext.ledgerPath(agent, 'sess1')), false)
})

// ---------------------------------------------------------------------------
// Loop guards (2026-12-16: a finished run looped 133 times on "Continue from ## Next action")
// ---------------------------------------------------------------------------

async function settleRun(h, text, { tools = 0 } = {}) {
  await h.emit('agent_start')
  for (let i = 0; i < tools; i++) {
    const id = `tc${Math.random().toString(36).slice(2)}`
    await h.emit('tool_call', { toolName: 'read', toolCallId: id, input: { path: join(h.cwd, 'README.md') } })
    await h.emit('tool_result', { toolName: 'read', toolCallId: id, isError: false, content: [{ type: 'text', text: 'ok' }] })
  }
  await h.emit('turn_end')
  await h.emit('agent_end', { messages: [{ role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop' }] })
  await h.emit('agent_settled')
}

test('toolchainPath adds existing user toolchain dirs once, ahead of the inherited PATH', () => {
  const home = '/h'
  const exists = (p) => p === '/h/.cargo/bin' || p === '/h/.local/bin'
  assert.equal(mod.toolchainPath('/usr/bin', home, exists), '/h/.cargo/bin:/h/.local/bin:/usr/bin')
  assert.equal(mod.toolchainPath('/h/.cargo/bin:/usr/bin', home, exists), '/h/.local/bin:/h/.cargo/bin:/usr/bin')
})

test('stripHarnessSections ignores Decisions, Held and Auto run but keeps the rest', () => {
  const a = taskMarkdown()
  const b = a.replace('## Decisions\n', '## Decisions\n- ask/offer detected (ask): continued\n').replace('## Held\n', '## Held\n- git push\n')
  assert.equal(mod.stripHarnessSections(a), mod.stripHarnessSections(b))
  assert.notEqual(mod.stripHarnessSections(a), mod.stripHarnessSections(a.replace('make DONE.txt', 'other')))
})

test('a done-check that exits 127 gets one fix prompt, then the run stops as needs-you', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown('```\nno-such-tool-zz9 --check\n```'))
  await settleRun(h, 'Working.', { tools: 1 })
  assert.equal(mod._stateForTests().phase, 'working')
  assert.match(h.sent.at(-1).text, /exit 127, command not found/)
  await settleRun(h, 'Fixed it.', { tools: 1 })
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /Outcome: \*\*needs you\*\*/)
})

test('AUTO-STOP in the reply ends the run as needs-you', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  const before = h.sent.length
  await settleRun(h, 'AUTO-STOP: done-when passes in my shell but auto mode keeps prompting')
  assert.equal(mod._stateForTests().phase, 'off')
  assert.equal(h.sent.length, before)
  const task = readFileSync(st.taskFile, 'utf8')
  assert.match(task, /Outcome: \*\*needs you\*\*/)
  assert.match(task, /keeps prompting/)
})

test('three tool-less runs with the same reply stop the loop; a tool call resets the count', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await settleRun(h, 'No-op: Next action = DONE (HEAD af2b8ba). Stop.')
  await settleRun(h, 'No-op: Next action = DONE (HEAD af2b8ba). Stop.')
  await settleRun(h, 'Working.', { tools: 1 })
  await settleRun(h, 'No-op: Next action = DONE (HEAD 1234567). Stop.')
  await settleRun(h, 'No-op: Next action = DONE (HEAD 7654321). Stop.')
  assert.equal(mod._stateForTests().phase, 'working')
  await settleRun(h, 'No-op: Next action = DONE (HEAD 0000000). Stop.')
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /no tool calls and the same reply/)
})

test('five tool-less runs in a row stop the loop even when the replies differ', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  for (const w of ['alpha', 'beta', 'gamma', 'delta']) await settleRun(h, `Thinking about ${w}.`)
  assert.equal(mod._stateForTests().phase, 'working')
  await settleRun(h, 'Thinking about epsilon.')
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /5 runs in a row with no tool calls/)
})

test('six continue prompts within a minute stop the loop', async (t) => {
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  for (let i = 0; i < 6; i++) await settleRun(h, `step ${i}`, { tools: 1 })
  assert.equal(mod._stateForTests().phase, 'working')
  await settleRun(h, 'step 6', { tools: 1 })
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /continue prompts in 60 s/)
})

test('PI_AUTO_MAX_CONTINUES caps the number of continue prompts', async (t) => {
  const prev = process.env.PI_AUTO_MAX_CONTINUES
  process.env.PI_AUTO_MAX_CONTINUES = '2'
  t.after(() => {
    if (prev === undefined) delete process.env.PI_AUTO_MAX_CONTINUES
    else process.env.PI_AUTO_MAX_CONTINUES = prev
  })
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await settleRun(h, 'a', { tools: 1 })
  await settleRun(h, 'b', { tools: 1 })
  assert.equal(mod._stateForTests().phase, 'working')
  await settleRun(h, 'c', { tools: 1 })
  assert.equal(mod._stateForTests().phase, 'off')
  assert.match(readFileSync(st.taskFile, 'utf8'), /continue-prompt cap reached/)
})

test('harness decision logging alone does not count as progress', async (t) => {
  const prev = process.env.PI_AUTO_STUCK_MS
  process.env.PI_AUTO_STUCK_MS = '1'
  t.after(() => {
    if (prev === undefined) delete process.env.PI_AUTO_STUCK_MS
    else process.env.PI_AUTO_STUCK_MS = prev
  })
  const h = setup(t, { repo: true })
  const st = await h.start('fix bug')
  writeFileSync(st.taskFile, taskMarkdown())
  await settleRun(h, 'Should I continue?', { tools: 1 })
  await new Promise((r) => setTimeout(r, 5))
  await settleRun(h, 'Should I go on?', { tools: 1 })
  assert.equal(mod._stateForTests().phase, 'stepback-requested')
})

test('cloud pinning fills the snapshot mapping only where the call names no model', () => {
  const mapping = { defaultModel: 'openai-codex/gpt-6.2-sol', agentOverrides: { scout: { model: 'claude-bridge/claude-sonnet-5-5' } } }
  const explicit = { agent: 'worker', task: 't', model: 'claude-bridge/claude-sonnet-5-5' }
  mod.pinTargetsToMapping(explicit, mapping)
  assert.equal(explicit.model, 'claude-bridge/claude-sonnet-5-5')
  const unset = { agent: 'worker', task: 't' }
  mod.pinTargetsToMapping(unset, mapping)
  assert.equal(unset.model, 'openai-codex/gpt-6.2-sol')
  const thinkingOnly = { agent: 'scout', task: 't', model: ':high' }
  mod.pinTargetsToMapping(thinkingOnly, mapping)
  assert.equal(thinkingOnly.model, 'claude-bridge/claude-sonnet-5-5:high')
  const parallel = { tasks: [{ agent: 'worker', task: 'a', model: 'macbook/qwen4' }, { agent: 'scout', task: 'b' }] }
  mod.pinTargetsToMapping(parallel, mapping)
  assert.deepEqual(parallel.tasks.map((t) => t.model), ['macbook/qwen4', 'claude-bridge/claude-sonnet-5-5'])
})
