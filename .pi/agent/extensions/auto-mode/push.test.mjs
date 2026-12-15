// extensions/auto-mode/push.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createJiti } from '../../npm/node_modules/jiti/lib/jiti.mjs'

const jiti = createJiti(import.meta.url, { fsCache: false })
const push = await jiti.import('./push.ts')

test('push payload includes outcome, reason and held count', () => {
  const p = JSON.parse(push.pushPayload('done with notes', 'review left minor findings', 2))
  assert.equal(p.title, 'Auto mode: done with notes')
  assert.match(p.body, /review left minor findings/)
  assert.match(p.body, /2 held actions/)
})

test('notifyOutcome reuses web-push with the saved config', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'auto-push-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'agent'), { recursive: true })
  writeFileSync(
    join(dir, 'agent', 'web-push.json'),
    JSON.stringify({
      vapidKeys: { publicKey: 'pub', privateKey: 'priv' },
      subscriptions: [{ endpoint: 'https://example.invalid/push', keys: { p256dh: 'a', auth: 'b' } }],
    }),
  )
  const calls = []
  const fake = {
    async sendNotification(sub, payload, options) {
      calls.push({ sub, payload, options })
    },
  }
  const res = await push.notifyOutcome({ outcome: 'done', reason: 'all green', heldCount: 1, home: dir, agentDir: join(dir, 'agent'), webPush: fake })
  assert.equal(res.sent, 'web')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.vapidDetails.publicKey, 'pub')
  assert.match(JSON.parse(calls[0].payload).body, /1 held action/)
})
