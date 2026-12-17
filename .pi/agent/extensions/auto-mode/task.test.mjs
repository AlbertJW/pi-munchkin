// extensions/auto-mode/task.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createJiti } from '../../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const task = await jiti.import('./task.ts')

test('parse command done-check with cwd', () => {
  const spec = task.parseDoneCheck('cwd: /tmp/project\n```sh\nnpm test\n```')
  assert.deepEqual(spec, { kind: 'command', command: 'npm test', cwd: '/tmp/project' })
})

test('parse command done-check strips a cwd directive inside the fence', () => {
  const spec = task.parseDoneCheck('```sh\ncwd: /tmp/project\nnpm test\n```')
  assert.deepEqual(spec, { kind: 'command', command: 'npm test', cwd: '/tmp/project' })
  const multi = task.parseDoneCheck('```\nworkdir: /tmp/two\ncwd: /tmp/three\nnode verify.js\n```')
  assert.deepEqual(multi, { kind: 'command', command: 'node verify.js', cwd: '/tmp/two' })
})

test('parse file done-check single line', () => {
  const spec = task.parseDoneCheck('file: /tmp/out.txt must contain "hello world"')
  assert.deepEqual(spec, { kind: 'file', path: '/tmp/out.txt', content: 'hello world' })
})

test('parse file done-check with fenced block', () => {
  const spec = task.parseDoneCheck('file: /tmp/out.txt must contain:\n```\nline one\nline two\n```')
  assert.equal(spec?.kind, 'file')
  assert.equal(spec.content, 'line one\nline two')
})

test('parse file must exist', () => {
  assert.deepEqual(task.parseDoneCheck('file: /tmp/out.txt must exist'), { kind: 'file', path: '/tmp/out.txt', content: '' })
})

test('parseTaskFile reads sections', () => {
  const text = '# t\n\n## Goal\nShip it\n\n## Done-when\nfile: x must contain "y"\n\n## Plan\nsteps\n\n## Next action\nkeep going\n'
  const parsed = task.parseTaskFile(text)
  assert.equal(parsed.goal, 'Ship it')
  assert.equal(parsed.plan, 'steps')
  assert.equal(parsed.nextAction, 'keep going')
  assert.equal(parsed.doneCheck.kind, 'file')
})

test('hash changes and easier flag', () => {
  const a = { kind: 'file', path: '/x', content: 'hello world' }
  const b = { kind: 'file', path: '/x', content: 'hello' }
  assert.notEqual(task.hashDoneCheck(a), task.hashDoneCheck(b))
  const verdict = task.doneCheckEasier(a, b)
  assert.equal(verdict.easier, true)
  assert.equal(task.doneCheckEasier(a, undefined).easier, true)
  assert.equal(task.doneCheckEasier(a, { kind: 'command', command: 'false' }).easier, false)
})

test('appendBullet and upsertSection keep Next action last', () => {
  const base = '# t\n\n## Goal\ng\n\n## Decisions\n- old\n\n## Next action\ndo it\n'
  const withDecision = task.appendBullet(base, 'Decisions', 'new')
  assert.match(withDecision, /- old\n- new/)
  const withRun = task.upsertSection(withDecision, 'Auto run', '- Outcome: done')
  assert.ok(withRun.indexOf('## Auto run') < withRun.indexOf('## Next action'))
  assert.equal(withRun.trim().endsWith('do it') || withRun.trim().endsWith('## Next action\ndo it'), true)
})

test('uniqueSlug appends a number', () => {
  const used = new Set(['task', 'task-2'])
  assert.equal(task.uniqueSlug('task', (s) => used.has(s)), 'task-3')
})
