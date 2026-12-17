// extensions/auto-mode/guards.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createJiti } from '../../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const g = await jiti.import('./guards.ts')

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function makeRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'auto-guard-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, ['init'])
  git(dir, ['config', 'user.email', 't@t'])
  git(dir, ['config', 'user.name', 't'])
  writeFileSync(join(dir, 'file.txt'), 'v1\n')
  git(dir, ['add', 'file.txt'])
  git(dir, ['commit', '-m', 'init'])
  return dir
}

test('self-preservation blocks local-model changes only when the run depends on a local model', () => {
  const local = { mode: 'local', model: { provider: 'llama-swap' } }
  assert.match(g.selfPreservationBlock('llama-server --model foo', local), /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('systemctl --user restart llama-swap-router', local), /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('curl http://127.0.0.1:8080/v1/chat/completions', local), /Blocked by auto mode/)
  assert.equal(g.selfPreservationBlock('curl http://127.0.0.1:8080/v1/models', local), undefined)
  assert.equal(g.selfPreservationBlock('llama-server --model foo', { mode: 'cloud', model: { provider: 'openai-codex' } }), undefined)
})

test('self-preservation blocks reboot, logout, pkill pi and killing our own process', () => {
  assert.match(g.selfPreservationBlock('reboot', {}), /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('shutdown -h now', {}), /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('pkill -9 pi', {}), /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('loginctl terminate-session 1', {}), /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock(`kill -9 ${process.pid}`, {}), /Blocked by auto mode/)
  assert.equal(g.selfPreservationBlock('kill -9 999999', {}), undefined)
  assert.equal(g.selfPreservationBlock('git status', {}), undefined)
})

test('protectedPathBlock protects auto-mode, mode/settings and profiles', () => {
  const agent = '/sample/.pi/agent'
  assert.match(g.protectedPathBlock(`${agent}/extensions/auto-mode.ts`, agent), /auto-mode/)
  assert.match(g.protectedPathBlock(`${agent}/extensions/auto-mode/detector.ts`, agent), /auto-mode/)
  assert.match(g.protectedPathBlock(`${agent}/extensions/auto-mode.ts.disabled`, agent), /auto-mode/)
  assert.match(g.protectedPathBlock(`${agent}/model-modes.json`, agent), /self-preservation/)
  assert.match(g.protectedPathBlock(`${agent}/settings.json`, agent), /self-preservation/)
  assert.match(g.protectedPathBlock(`${agent}/profiles/pi-subagents/local.json`, agent), /self-preservation/)
  assert.equal(g.protectedPathBlock(`${agent}/extensions/model-modes.ts`, agent), undefined)
  assert.equal(g.protectedPathBlock('/project/src/main.ts', agent), undefined)
  assert.equal(g.bashProtectedBlock('cp .pi/agent/settings.json /tmp/backup.json', '/tmp', agent, '/sample'), undefined)
  assert.match(g.bashProtectedBlock('cp /tmp/x /sample/.pi/agent/settings.json', '/tmp', agent, '/sample'), /self-preservation/)
})

test('held actions cover push, gh publishing, package/image publishing and send tools', () => {
  for (const cmd of [
    'git push origin main',
    'harness-git push',
    'pm-push.sh --push',
    'gh pr create --fill',
    'gh release create v1',
    'gh issue comment 1 --body hi',
    'npm publish',
    'pnpm publish --tag next',
    'twine upload dist/*',
    'docker push image:tag',
    'cargo publish',
  ]) {
    assert.match(g.heldAction(cmd)?.reason || '', /Held for the user/, cmd)
  }
  for (const cmd of ['git commit -m x', 'pm-push.sh', 'gh pr view 12', 'npm test', 'docker build .']) {
    assert.equal(g.heldAction(cmd), undefined, cmd)
  }
  assert.match(g.heldAction('', { toolName: 'mcp__gmail__send_email' })?.reason || '', /Held for the user/)
  assert.match(g.heldAction('', { toolName: 'slack__post_message' })?.reason || '', /Held for the user/)
  assert.equal(g.heldAction('', { toolName: 'mcp__fs__read_file' }), undefined)
})

test('bash targets and auto-trash preserve files outside git', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'auto-trash-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const agent = join(home, '.pi/agent')
  mkdirSync(join(home, 'plain'), { recursive: true })
  const target = join(home, 'plain/notes.md')
  writeFileSync(target, 'keep me')
  const session = { id: 's1', cwd: home, agentDir: agent, home }
  const paths = g.bashTargets('rm -rf plain/notes.md && echo x > out.txt', home, home).flatMap((x) => x.paths)
  assert.ok(paths.includes(target))
  assert.ok(paths.includes(join(home, 'out.txt')))
  const copied = g.autoTrash(session, target, { cwd: home })
  assert.ok(copied)
  assert.equal(readFileSync(copied, 'utf8'), 'keep me')
  assert.ok(copied.startsWith(join(agent, 'auto-trash', 's1')))
  assert.equal(g.autoTrash(session, join(home, 'missing.txt'), { cwd: home }), undefined)
})

test('a tracked file in a git repo is not auto-trashed', (t) => {
  const repo = makeRepo(t)
  const session = { id: 's2', cwd: repo, agentDir: join(repo, '.pi/agent'), home: tmpdir() }
  const target = join(repo, 'file.txt')
  assert.equal(g.autoTrash(session, target, { cwd: repo }), undefined)
})

test('checkpoint snapshots the working tree without touching HEAD, index or worktree', (t) => {
  const repo = makeRepo(t)
  writeFileSync(join(repo, 'file.txt'), 'v2\n')
  writeFileSync(join(repo, 'new.txt'), 'new\n')
  const before = git(repo, ['status', '--porcelain'])
  const out = g.findRepo(join(repo, 'file.txt'), { home: tmpdir() })
  assert.ok(out && !out.harness)
  const snap = g.snapshotRepo(out, { sessionId: 's1', seq: 1, includeUntracked: true })
  assert.ok(snap)
  assert.equal(snap.ref, 'refs/auto/s1/1')
  assert.equal(git(repo, ['rev-parse', snap.ref]), snap.commit)
  assert.equal(git(repo, ['show', `${snap.ref}:file.txt`]), 'v2')
  assert.equal(git(repo, ['show', `${snap.ref}:new.txt`]), 'new')
  assert.equal(git(repo, ['status', '--porcelain']), before)
})

test('harness repo detection and snapshot never add unrelated untracked files', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'auto-harness-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const gitDir = join(home, '.harness-config.git')
  execFileSync('git', ['init', '--bare', gitDir], { stdio: 'pipe' })
  const run = (args) => execFileSync('git', [`--git-dir=${gitDir}`, `--work-tree=${home}`, ...args], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim()
  mkdirSync(join(home, '.pi/agent/extensions'), { recursive: true })
  writeFileSync(join(home, '.pi/agent/extensions/one.ts'), 'one\n')
  run(['config', 'user.email', 't@t'])
  run(['config', 'user.name', 't'])
  run(['add', '.pi/agent/extensions/one.ts'])
  run(['commit', '-m', 'init'])
  writeFileSync(join(home, '.pi/agent/extensions/one.ts'), 'two\n')
  writeFileSync(join(home, 'unrelated-untracked.txt'), 'do not add')
  const repo = g.findRepo(join(home, '.pi/agent/extensions/one.ts'), { home })
  assert.ok(repo && repo.harness)
  const snap = g.snapshotRepo(repo, { sessionId: 's3', seq: 1, extraFiles: [join(home, '.pi/agent/extensions/one.ts')] })
  assert.ok(snap)
  assert.equal(run(['show', `${snap.ref}:.pi/agent/extensions/one.ts`]), 'two')
  let listed = ''
  try {
    listed = run(['show', `${snap.ref}:unrelated-untracked.txt`])
  } catch {}
  assert.equal(listed, '')
  const wt = join(tmpdir(), `auto-hwt-${process.pid}-${Date.now()}`)
  try {
    rmSync(wt, { recursive: true, force: true })
    assert.equal(g.worktreeAdd(repo, snap.commit, wt), true)
    assert.equal(readFileSync(join(wt, '.pi/agent/extensions/one.ts'), 'utf8'), 'two\n')
    g.worktreeRemove(repo, wt)
  } finally {
    rmSync(wt, { recursive: true, force: true })
  }
})

test('a non-git project under home is not reported as the harness repo', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'auto-project-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const gitDir = join(home, '.harness-config.git')
  execFileSync('git', ['init', '--bare', gitDir], { stdio: 'pipe' })
  const run = (args) => execFileSync('git', [`--git-dir=${gitDir}`, `--work-tree=${home}`, ...args], { cwd: home, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }).trim()
  mkdirSync(join(home, '.pi/agent'), { recursive: true })
  writeFileSync(join(home, '.pi/agent/settings.json'), '{}\n')
  writeFileSync(join(home, 'README.md'), '# harness\n')
  run(['config', 'user.email', 't@t'])
  run(['config', 'user.name', 't'])
  run(['add', '.pi/agent/settings.json', 'README.md'])
  run(['commit', '-m', 'init'])
  const project = join(home, 'projects', 'proj')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'README.md'), '# project\n')

  assert.equal(g.findRepo(project, { home }), undefined)
  assert.equal(g.findRepo(join(project, 'README.md'), { home }), undefined)
  const harnessConfig = g.findRepo(join(home, '.pi/agent/settings.json'), { home })
  assert.ok(harnessConfig && harnessConfig.harness)
  const harnessNew = g.findRepo(join(home, '.pi/agent/lead/new-note.md'), { home })
  assert.ok(harnessNew && harnessNew.harness)
  const harnessTrackedTop = g.findRepo(join(home, 'README.md'), { home })
  assert.ok(harnessTrackedTop && harnessTrackedTop.harness)
  const harnessRoot = g.findRepo(home, { home })
  assert.ok(harnessRoot && harnessRoot.harness)
})

test('heldAction resolves git and gh subcommands and common shell wrappers', () => {
  for (const cmd of [
    "bash -c 'git push origin HEAD'",
    "bash -lc 'git push origin HEAD'",
    'env FOO=1 git push origin HEAD',
    'sudo -u root git push origin HEAD',
    'command -p git push origin HEAD',
    'git -C repo push origin main',
    'git -c a=b push',
    'gh -R owner/repo pr create --fill',
    'gh --repo owner/repo pr merge 1',
    'gh pr --repo owner/repo create',
  ]) {
    assert.match(g.heldAction(cmd)?.reason || '', /Held for the user/, cmd)
  }
  for (const cmd of [
    'git commit -m "push the fix"',
    'git log --grep push',
    'git -C push status',
    "bash -c 'echo git push'",
    'echo git push',
    'gh pr view 12',
  ]) {
    assert.equal(g.heldAction(cmd), undefined, cmd)
  }
})

test('self-preservation matches command invocations, not prose mentions', () => {
  const local = { mode: 'local', model: { provider: 'llama-swap' } }
  assert.equal(g.selfPreservationBlock('grep -r shutdown src', local), undefined)
  assert.equal(g.selfPreservationBlock('cat shutdown.md', { mode: 'cloud', model: { provider: 'openai' } }), undefined)
  assert.equal(g.selfPreservationBlock('grep -r llama-server docs', local), undefined)
  assert.equal(g.selfPreservationBlock('echo reboot', {}), undefined)
  assert.match(g.selfPreservationBlock("bash -lc 'reboot'", {}) || '', /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('sudo systemctl reboot', {}) || '', /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('env systemctl --user restart llama-swap-router', local) || '', /Blocked by auto mode/)
  assert.match(g.selfPreservationBlock('sudo -u root shutdown -h now', {}) || '', /Blocked by auto mode/)
})

test('a symlink to a protected file is blocked', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'auto-symlink-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  const agent = join(d, 'agent')
  const proj = join(d, 'proj')
  mkdirSync(agent, { recursive: true })
  mkdirSync(proj, { recursive: true })
  writeFileSync(join(agent, 'settings.json'), '{"model":"x"}\n')
  const link = join(proj, 'settings-link.json')
  symlinkSync(join(agent, 'settings.json'), link)
  assert.match(g.protectedPathBlock(join(agent, 'settings.json'), agent) || '', /self-preservation/)
  assert.match(g.protectedPathBlock(link, agent) || '', /self-preservation/)
})

test('bashTargets follows cd for later relative writes', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'auto-cd-'))
  t.after(() => rmSync(d, { recursive: true, force: true }))
  const a = join(d, 'a')
  const b = join(d, 'b')
  mkdirSync(a, { recursive: true })
  mkdirSync(b, { recursive: true })
  const tg = g.bashTargets(`cd ${b} && echo x > target.txt`, a, d)
  assert.ok(tg.some((x) => x.paths.includes(join(b, 'target.txt'))))
})

test('snapshotRepo supports a repository with no commits', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'auto-empty-repo-'))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  git(repo, ['init', '-q'])
  git(repo, ['config', 'user.email', 't@t'])
  git(repo, ['config', 'user.name', 't'])
  writeFileSync(join(repo, 'file.txt'), 'v1\n')
  const found = g.findRepo(join(repo, 'file.txt'), { home: tmpdir() })
  assert.ok(found && !found.harness)
  const snap = g.snapshotRepo(found, { sessionId: 's0', seq: 1, includeUntracked: true })
  assert.ok(snap)
  assert.equal(git(repo, ['show', `${snap.ref}:file.txt`]), 'v1')
})
