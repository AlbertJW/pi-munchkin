// extensions/auto-mode/recovery.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createJiti } from '../../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const rec = await jiti.import('./recovery.ts')

test('classifies auth, quota, local and transient errors', () => {
  assert.equal(rec.classifyError('Failed to authenticate: this login reached its time limit'), 'auth')
  assert.equal(rec.classifyError("You've hit your 5-hour limit · resets 2:20pm"), 'quota')
  assert.equal(rec.classifyError('ECONNREFUSED 127.0.0.1:8080', { mode: 'local' }), 'local')
  assert.equal(rec.classifyError('ECONNREFUSED', { mode: 'mac' }), 'mac')
  assert.equal(rec.classifyError('Request was aborted', { aborted: true, zeroUsage: true, mode: 'cloud' }), 'transient')
  assert.equal(rec.classifyError('', {}), 'none')
})

test('auth stops; cloud quota waits for the cooldown reset', () => {
  const auth = rec.planRecovery('auth', { mode: 'cloud' })
  assert.equal(auth.stop, true)
  assert.match(auth.notify, /login expired/)
  const now = 1_000_000
  const dir = mkdtempSync(join(tmpdir(), 'rec-'))
  try {
    const file = join(dir, 'cool.json')
    writeFileSync(file, JSON.stringify({ 'openai-codex/gpt': now + 5000, 'other/x': now + 9000 }))
    const q = rec.planRecovery('quota', { mode: 'cloud', now, cooldownFile: file })
    assert.equal(q.waitMs, 6000)
    assert.equal(q.resumeOriginalModel, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('local backoff restarts the router only after two failed waits', () => {
  const first = rec.planRecovery('local', { mode: 'local', attempt: 1 })
  assert.equal(first.waitMs, 60_000)
  assert.equal(first.restartRouter, false)
  const second = rec.planRecovery('local', { mode: 'local', attempt: 2 })
  assert.equal(second.waitMs, 120_000)
  assert.equal(second.restartRouter, true)
  assert.equal(rec.planRecovery('local', { mode: 'local', attempt: 5 }).waitMs, 10 * 60_000)
})

test('mac waits up to 30 minutes and transient uses 1,5,15', () => {
  assert.equal(rec.planRecovery('mac', { mode: 'mac', attempt: 6 }).waitMs, 30 * 60_000)
  assert.equal(rec.planRecovery('transient', { mode: 'cloud', attempt: 1 }).waitMs, 60_000)
  assert.equal(rec.planRecovery('transient', { mode: 'cloud', attempt: 2 }).waitMs, 5 * 60_000)
  assert.equal(rec.planRecovery('transient', { mode: 'cloud', attempt: 3 }).waitMs, 15 * 60_000)
})
