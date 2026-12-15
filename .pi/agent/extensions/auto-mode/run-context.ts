// auto-mode/run-context.ts (2026-12-15)
//
// Shared run marker + append-only ledger for auto mode. Child sessions load the
// same extension as the parent; this module lets them discover an active auto
// run (pi-subagents publishes PI_SUBAGENT_PARENT_SESSION) and lets the parent
// merge worker checkpoints, touched files and held actions into its QA/report.

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'

export const PARENT_SESSION_ENV = 'PI_SUBAGENT_PARENT_SESSION'

export type RunMarker = {
  version: 1
  parentSessionId: string
  parentPid: number
  task: string
  taskSlug: string
  taskFile: string
  modeKind: string
  modelRef?: string
  startedAt: number
  updatedAt: number
  active: boolean
}

export type RepoInfo = { root: string; harness: boolean; gitDir?: string; workTree: string }

export type LedgerEvent =
  | { type: 'held'; action: string; when: number; sessionId?: string }
  | { type: 'checkpoint'; ref: string; commit: string; repo: string; root: string; harness: boolean; gitDir?: string; workTree: string; when: number; sessionId?: string }
  | { type: 'touched'; file: string; repo: RepoInfo | null; when: number; sessionId?: string }

export function runStateDir(agentDir: string): string {
  return join(agentDir, 'auto-mode', 'runs')
}

function keyOf(parentSessionId: string): string {
  return createHash('sha256').update(String(parentSessionId)).digest('hex').slice(0, 24)
}

export function markerPath(agentDir: string, parentSessionId: string): string {
  return join(runStateDir(agentDir), `${keyOf(parentSessionId)}.json`)
}

export function ledgerPath(agentDir: string, parentSessionId: string): string {
  return join(runStateDir(agentDir), `${keyOf(parentSessionId)}.jsonl`)
}

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n')
  renameSync(tmp, path)
}

export function writeRunMarker(agentDir: string, marker: RunMarker): void {
  writeJsonAtomic(markerPath(agentDir, marker.parentSessionId), marker)
}

export function readRunMarker(agentDir: string, parentSessionId: string): RunMarker | undefined {
  try {
    const parsed = JSON.parse(readFileSync(markerPath(agentDir, parentSessionId), 'utf8'))
    if (!parsed || parsed.version !== 1 || parsed.parentSessionId !== parentSessionId) return undefined
    return parsed as RunMarker
  } catch {
    return undefined
  }
}

export function touchRunMarker(agentDir: string, parentSessionId: string, now = Date.now()): void {
  const marker = readRunMarker(agentDir, parentSessionId)
  if (!marker || !marker.active) return
  marker.updatedAt = now
  try {
    writeRunMarker(agentDir, marker)
  } catch {}
}

export function clearRunMarker(agentDir: string, parentSessionId: string): void {
  try {
    rmSync(markerPath(agentDir, parentSessionId), { force: true })
  } catch {}
}

export function clearRunLedger(agentDir: string, parentSessionId: string): void {
  try {
    rmSync(ledgerPath(agentDir, parentSessionId), { force: true })
  } catch {}
}

export function appendRunLedger(agentDir: string, parentSessionId: string, event: LedgerEvent): void {
  try {
    mkdirSync(runStateDir(agentDir), { recursive: true })
    appendFileSync(ledgerPath(agentDir, parentSessionId), JSON.stringify(event) + '\n')
  } catch {}
}

export function readRunLedger(agentDir: string, parentSessionId: string): LedgerEvent[] {
  const p = ledgerPath(agentDir, parentSessionId)
  if (!existsSync(p)) return []
  const out: LedgerEvent[] = []
  try {
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const e = JSON.parse(line)
        if (e && typeof e === 'object' && typeof e.type === 'string') out.push(e)
      } catch {}
    }
  } catch {}
  return out
}

export function pidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e: any) {
    return e?.code === 'EPERM'
  }
}

// A child session is part of an auto run only when pi-subagents published the
// parent session id and the parent's marker is still active and its process alive.
export function activeChildMarker(agentDir: string, env: Record<string, string | undefined> = process.env): RunMarker | undefined {
  const parentSessionId = env[PARENT_SESSION_ENV]
  if (!parentSessionId) return undefined
  const marker = readRunMarker(agentDir, parentSessionId)
  if (!marker || !marker.active) return undefined
  if (!pidAlive(marker.parentPid)) return undefined
  return marker
}

export function runKeyForContext(ctx: any): string {
  const sm = ctx?.sessionManager
  try {
    return String(sm?.getSessionFile?.() ?? sm?.getSessionId?.() ?? 'unknown')
  } catch {
    return 'unknown'
  }
}
