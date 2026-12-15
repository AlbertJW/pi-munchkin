// auto-mode/push.ts (2026-12-15)
//
// Phone push notification for an auto-mode outcome. pi-web already keeps the
// VAPID keys and subscriptions in ~/.pi/agent/web-push.json and sends through
// the web-push package it installed under npx. We reuse both and fall back to
// notify-send when push is unavailable. No secrets are logged.

import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export type PushConfig = { vapidKeys?: { publicKey?: string; privateKey?: string }; subscriptions?: any[] }

export function loadPushConfig(agentDir: string): PushConfig | undefined {
  try {
    return JSON.parse(readFileSync(join(agentDir, 'web-push.json'), 'utf8'))
  } catch {
    return undefined
  }
}

export function pushPayload(outcome: string, reason: string, heldCount: number): string {
  const body = `${reason.trim()}${heldCount ? ` · ${heldCount} held action${heldCount === 1 ? '' : 's'}` : ' · 0 held actions'}`
  return JSON.stringify({ title: `Auto mode: ${outcome}`, body, url: '/', tag: 'auto-mode' })
}

export function findWebPush(home: string, agentDir: string): any | undefined {
  const candidates: string[] = []
  candidates.push(join(agentDir, 'npm', 'node_modules', 'web-push'))
  const npx = join(home, '.npm', '_npx')
  try {
    for (const dir of readdirSync(npx)) candidates.push(join(npx, dir, 'node_modules', 'web-push'))
  } catch {}
  for (const dir of candidates) {
    if (!existsSync(join(dir, 'package.json'))) continue
    try {
      const req = createRequire(join(dir, 'package.json'))
      return req(join(dir, 'src', 'index.js'))
    } catch {
      try {
        const req = createRequire(join(dir, 'package.json'))
        return req(dir)
      } catch {}
    }
  }
  return undefined
}

export async function notifyOutcome(opts: {
  outcome: string
  reason: string
  heldCount: number
  home: string
  agentDir: string
  webPush?: any
  timeoutMs?: number
}): Promise<{ sent: 'web' | 'notify-send' | 'none'; detail?: string }> {
  const cfg = loadPushConfig(opts.agentDir)
  const subs = Array.isArray(cfg?.subscriptions) ? cfg!.subscriptions : []
  const keys = cfg?.vapidKeys
  if (subs.length && keys?.publicKey && keys?.privateKey) {
    const wp = opts.webPush || findWebPush(opts.home, opts.agentDir)
    if (wp?.sendNotification) {
      const payload = pushPayload(opts.outcome, opts.reason, opts.heldCount)
      let anySent = false
      for (const sub of subs) {
        try {
          await wp.sendNotification(sub, payload, {
            vapidDetails: {
              subject: process.env.PI_WEB_PUSH_SUBJECT?.trim() || 'https://github.com/agegr/pi-web',
              publicKey: keys.publicKey,
              privateKey: keys.privateKey,
            },
            TTL: 2419200,
            urgency: 'high',
          })
          anySent = true
        } catch {
          // A dead subscription must not stop the start-of-run notification.
        }
      }
      if (anySent) return { sent: 'web' }
    }
  }
  try {
    execFileSync('notify-send', [`Auto mode: ${opts.outcome}`, `${opts.reason} · ${opts.heldCount} held actions`], {
      stdio: 'pipe',
      timeout: opts.timeoutMs || 5000,
    })
    return { sent: 'notify-send' }
  } catch {
    return { sent: 'none' }
  }
}
