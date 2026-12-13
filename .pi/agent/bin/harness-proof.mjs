// Operator-side Node 24 replay for small, isolated HOME mirrors. Never execute a report.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, opendirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = value => hash(JSON.stringify(value))
const suite = '.pi/agent/extensions/'
const testPath = path => /^\.pi\/agent\/extensions\/[\w.-]+\.test\.mjs$/.test(path)
const agent = join(homedir(), '.pi/agent')
const cwd = process.cwd()
const workspace = dirname(cwd)
const redFile = join(workspace, 'red.json')

function regular(path) {
  const stat = lstatSync(path)
  assert(stat.isFile() && stat.nlink === 1 && stat.size <= 2 ** 20, `unsafe file: ${path}`)
  return [stat.mode & 0o7777, hash(readFileSync(path))]
}

function snapshot(dir) {
  assert.equal(realpathSync(dir), dir)
  const files = {}
  let remaining = 512
  function walk(root) {
    const handle = opendirSync(root)
    const names = []
    try {
      for (let entry; (entry = handle.readSync()); ) {
        assert(remaining-- > 0, 'mirror too large')
        names.push(entry.name)
      }
    } finally { handle.closeSync() }
    for (const name of names.sort()) {
      const path = join(root, name)
      assert(/^[\w.-]+$/.test(name), `unsupported path: ${path}`)
      if (lstatSync(path).isDirectory()) walk(path)
      else files[relative(dir, path)] = regular(path)
    }
  }
  walk(dir)
  return files
}

// Loaded in the test runner, not the test processes. Ignore stdout/TAP-lookalikes.
export default async function* reporter(events) {
  for await (const { type, data } of events) {
    if (type === 'test:summary' && !data.file) yield JSON.stringify({ counts: data.counts }) + '\n'
    if (type !== 'test:pass' && type !== 'test:fail') continue
    const error = data.details.error
    yield JSON.stringify({ file: data.file, name: data.name, line: data.line, failed: type === 'test:fail',
      failure: error?.failureType, code: error?.cause?.code, message: error?.cause?.message?.split('\n')[0] }) + '\n'
  }
}

function run(files, tests, expected, red) {
  const args = ['--unshare-all', '--die-with-parent', '--new-session', '--clearenv', '--setenv', 'HOME', '/sample',
    '--setenv', 'TMPDIR', '/scratch', '--setenv', 'PATH', '/tools:/usr/bin', '--dev', '/dev', '--proc', '/proc',
    '--tmpfs', '/tmp', '--tmpfs', '/scratch', '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib',
    '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/bin', '/bin', '--ro-bind', process.execPath, '/tools/node',
    '--ro-bind', import.meta.filename, '/report.mjs', '--ro-bind', join(agent, 'npm/node_modules'), '/sample/.pi/agent/npm/node_modules']
  for (const [path, tree] of Object.entries(files)) args.push('--ro-bind', join(workspace, tree, path), `/sample/${path}`)
  const command = ['/tools/node', '--test', '--test-reporter=/report.mjs', ...tests]
  const result = spawnSync('/usr/bin/bwrap', [...args, '--chdir', '/sample', ...command], {
    env: {}, encoding: 'utf8', timeout: 90000, killSignal: 'SIGKILL', maxBuffer: 2 ** 20,
  })
  if (result.error) throw result.error
  assert.equal(result.status, red ? 1 : 0, `unexpected suite exit: ${result.status} ${result.stderr.slice(0, 500)}`)
  const events = result.stdout.trim().split('\n').map(line => JSON.parse(line))
  const { counts } = events.pop()
  const failures = events.filter(e => e.failed)
  assert(counts.tests > 0 && counts.tests === events.length && counts.failed === failures.length &&
    counts.tests === counts.failed + counts.passed && !counts.cancelled && !counts.skipped && !counts.todo, 'incomplete suite')
  const ids = events.map(e => JSON.stringify([e.file, e.line, e.name])).sort()
  assert.equal(new Set(ids).size, ids.length, 'duplicate test identity')
  const names = red ? Object.keys(expected.assertions).sort() : []
  assert.deepEqual(failures.map(e => e.name).sort(), names, 'unexpected failures')
  for (const name of Object.keys(expected.assertions)) {
    const matches = events.filter(e => e.file === `/sample/${suite}${expected.file}` && e.name === name)
    assert.equal(matches.length, 1, `missing or ambiguous regression: ${name}`)
    const [event] = matches
    if (red) assert(event.failed && event.failure === 'testCodeFailure' && event.code === 'ERR_ASSERTION' &&
      event.message === expected.assertions[name], `wrong red: ${name}`)
  }
  return { command, exit: result.status, counts, roster: digest(ids), failures }
}

function replay(action, pin, reviewed) {
  const freeze = action === 'freeze'
  const preflight = action === 'preflight'
  assert.match(relative(join(agent, 'worktrees'), cwd), /^[\w-][\w.-]*\/candidate$/)
  assert.equal(realpathSync(cwd), cwd)
  assert.equal(lstatSync(workspace).mode & 0o077, 0, 'workspace must be private')
  const intentFile = join(workspace, 'intent.json')
  const intentHash = regular(intentFile)[1]
  const intent = JSON.parse(readFileSync(intentFile, 'utf8'))
  const test = suite + intent.file
  assert(testPath(test) && intent.assertions && !Array.isArray(intent.assertions) && Object.keys(intent.assertions).length &&
    Object.entries(intent.assertions).every(([name, msg]) => name.trim() && typeof msg === 'string' && msg.trim()), 'invalid intent')
  const state = () => ['baseline', 'candidate', 'fixture'].map(dir => snapshot(join(workspace, dir)))
  const before = state()
  const [baseline, candidate, fixture] = before
  const tests = Object.keys(candidate).filter(testPath)
  assert(tests.includes(test), 'regression missing')
  const frozen = { ...baseline, [test]: candidate[test] }
  for (const path of new Set([...Object.keys(baseline), ...tests])) {
    if (testPath(path)) assert.deepEqual(candidate[path], baseline[path] ?? (path === test ? frozen[path] : undefined), `suite drift: ${path}`)
  }
  const inputs = { cwd, node: process.version, verifier: regular(import.meta.filename)[1], baseline: digest(baseline),
    fixture: digest(fixture), tests: Object.fromEntries(tests.map(path => [path, candidate[path]])), intentHash, intent }
  if (!freeze) assert.equal(regular(redFile)[1], pin, 'red receipt drift')
  if (freeze || preflight) {
    assert.deepEqual(candidate, frozen, 'freeze before changing behavior')
    if (preflight) {
      // Reject stale source and tests before running even the isolated red suite.
      const { red, ...pinned } = JSON.parse(readFileSync(redFile, 'utf8'))
      assert.deepEqual(pinned, inputs, 'stale frozen inputs')
    }
  } else {
    assert.notDeepEqual(candidate, frozen, 'no implementation change')
    if (reviewed !== undefined) assert.equal(digest(candidate), reviewed, 'stale candidate')
  }
  const sources = (tree, files) => {
    const mounts = Object.fromEntries(Object.keys(files).map(path => [path, tree]))
    for (const path in fixture) {
      assert(!Object.hasOwn(mounts, path) && path.endsWith('.json'), 'fixture collision')
      mounts[path] = 'fixture'
    }
    mounts[test] = 'candidate'
    return mounts
  }
  const red = run(sources('baseline', frozen), tests, intent, true)
  const receipt = { ...inputs, red }
  const bytes = JSON.stringify(receipt, null, 2) + '\n'
  assert.equal(regular(intentFile)[1], intentHash, 'intent changed during replay')
  if (freeze || preflight) assert.deepEqual(state(), before, 'drift during freeze or preflight')
  if (freeze) {
    writeFileSync(redFile, bytes, { flag: 'wx', mode: 0o600 })
    return { pin: hash(bytes), red }
  }
  assert.equal(hash(bytes), pin, 'frozen inputs or red changed')
  if (preflight) {
    assert.equal(regular(redFile)[1], pin, 'receipt changed during preflight')
    return { pin }
  }
  const green = run(sources('candidate', candidate), tests, intent, false)
  assert.equal(green.roster, red.roster, 'test roster drift')
  assert.deepEqual(state(), before, 'drift during replay')
  assert.equal(hash(readFileSync(redFile)), pin, 'receipt changed during replay')
  return { pin, candidate: digest(candidate), red: red.counts, green: green.counts, roster: green.roster }
}

if (process.argv[1] === import.meta.filename) {
  const [, , action, pin, reviewed] = process.argv
  const pinned = /^[0-9a-f]{64}$/.test(pin)
  assert((action === 'freeze' && !pin) || (action === 'preflight' && pinned && !reviewed) || (action === 'check' && pinned),
    'freeze | preflight RED_SHA | check RED_SHA [CANDIDATE_SHA]')
  console.log(JSON.stringify(replay(action, pin, reviewed)))
}
