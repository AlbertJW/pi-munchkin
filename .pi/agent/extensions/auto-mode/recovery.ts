// auto-mode/recovery.ts (2026-12-15)
//
// Error classification and recovery waits for auto mode. Pure helpers plus a
// cooldown-file reader; the extension performs the actual waits and restarts.

import { readFileSync } from 'node:fs'

export type ErrorKind = 'auth' | 'quota' | 'local' | 'mac' | 'transient' | 'unknown' | 'none'
export type ModeKind = 'local' | 'mac' | 'cloud' | 'unknown'

export type RecoveryPlan = {
  kind: ErrorKind
  waitMs: number
  stop: boolean
  notify?: string
  restartRouter?: boolean
  resumeOriginalModel?: boolean
}

const AUTH = /Failed to authenticate|login reached its time limit|cannot be renewed|auth login|no api key|invalid api key|not authenticated|please (?:sign in|log in)|unauthori[sz]ed/i
const QUOTA = /usage limit|quota exceeded|rate limit \((?:five_hour|seven_day|weekly)|hit your .{0,40}limit|limit has been reached|You've hit your .{0,40}limit|resets?\s+(?:at\s+)?\d/i
const CONNECTION = /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|socket hang up|connection refused|connection reset|request was aborted|timed? ?out|engine exited|empty response|stream ended/i
const LOCAL_DOWN = /ECONNREFUSED|engine exited|connection refused|failed to connect|router.*(?:down|unavailable)|model.*(?:not loaded|unavailable)/i
const MAC_DOWN = /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|connection refused|timed? ?out|network is unreachable/i

export function classifyError(message: string, opts: { mode?: ModeKind; aborted?: boolean; zeroUsage?: boolean } = {}): ErrorKind {
  const text = String(message || '')
  if (!text && !opts.aborted) return 'none'
  if (AUTH.test(text)) return 'auth'
  if (QUOTA.test(text)) return 'quota'
  if (opts.mode === 'local' && (LOCAL_DOWN.test(text) || opts.aborted || opts.zeroUsage)) return 'local'
  if (opts.mode === 'mac' && (MAC_DOWN.test(text) || opts.aborted || opts.zeroUsage)) return 'mac'
  if (opts.aborted || opts.zeroUsage) return 'transient'
  if (CONNECTION.test(text)) return 'transient'
  return 'unknown'
}

export function readEarliestCooldown(path: string, now = Date.now(), fallbackMs = 30 * 60 * 1000): number {
  try {
    const all = JSON.parse(readFileSync(path, 'utf8'))
    let earliest: number | undefined
    for (const v of Object.values(all || {})) {
      if (typeof v === 'number' && v > now && (earliest === undefined || v < earliest)) earliest = v
    }
    if (earliest !== undefined) return earliest
  } catch {}
  return now + fallbackMs
}

export function backoffMinute(kind: ErrorKind, attempt: number, mode: ModeKind): number {
  if (kind === 'local') {
    const waits = [1, 2, 5, 10]
    return waits[Math.min(Math.max(attempt - 1, 0), waits.length - 1)]
  }
  if (kind === 'mac') {
    const waits = [1, 2, 5, 10, 20, 30]
    return waits[Math.min(Math.max(attempt - 1, 0), waits.length - 1)]
  }
  if (kind === 'transient') {
    const waits = [1, 5, 15]
    return waits[Math.min(Math.max(attempt - 1, 0), waits.length - 1)]
  }
  if (kind === 'quota') return 30
  if (kind === 'unknown') {
    const waits = [1, 5, 15]
    return waits[Math.min(Math.max(attempt - 1, 0), waits.length - 1)]
  }
  return 0
}

export function planRecovery(
  kind: ErrorKind,
  opts: { mode?: ModeKind; attempt?: number; now?: number; cooldownFile?: string; fallbackMs?: number } = {},
): RecoveryPlan {
  const mode = opts.mode || 'unknown'
  const attempt = Math.max(opts.attempt || 1, 1)
  const now = opts.now ?? Date.now()
  if (kind === 'none') return { kind, waitMs: 0, stop: false }
  if (kind === 'auth') {
    return { kind, waitMs: 0, stop: true, notify: 'Auto mode stopped: the model login expired and needs you to sign in.' }
  }
  if (kind === 'quota') {
    if (mode === 'cloud') {
      const until = opts.cooldownFile ? readEarliestCooldown(opts.cooldownFile, now, opts.fallbackMs) : now + (opts.fallbackMs ?? 30 * 60 * 1000)
      return {
        kind,
        waitMs: Math.max(0, until - now) + 1000,
        stop: false,
        notify: `Auto mode: plan limit reached; waiting until ${new Date(until).toLocaleString()} before resuming on the same model.`,
        resumeOriginalModel: true,
      }
    }
    return { kind, waitMs: backoffMinute('local', attempt, mode) * 60_000, stop: false }
  }
  if (kind === 'local') {
    return {
      kind,
      waitMs: backoffMinute('local', attempt, mode) * 60_000,
      stop: false,
      restartRouter: attempt >= 2,
      notify: attempt >= 2 ? 'Auto mode: local router is unavailable; retrying and will restart llama-swap-router if it stays down.' : undefined,
    }
  }
  if (kind === 'mac') {
    return {
      kind,
      waitMs: backoffMinute('mac', attempt, mode) * 60_000,
      stop: false,
      notify: attempt >= 5 ? 'Auto mode: the MacBook endpoint is still unreachable; still waiting for it to wake.' : undefined,
    }
  }
  if (kind === 'transient' || kind === 'unknown') {
    return {
      kind,
      waitMs: backoffMinute(kind, attempt, mode) * 60_000,
      stop: false,
      notify: attempt >= 3 ? `Auto mode: repeated ${kind} model failure; waiting and will retry.` : undefined,
    }
  }
  return { kind, waitMs: 0, stop: true }
}

export function isZeroUsage(message: any): boolean {
  const u = message?.usage
  if (!u) return true
  const nums = [u.input, u.output, u.cacheRead, u.cacheWrite, u.inputTokens, u.outputTokens].filter((v) => typeof v === 'number')
  return nums.length === 0 || nums.every((v) => v === 0)
}
