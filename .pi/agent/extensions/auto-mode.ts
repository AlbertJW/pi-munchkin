// extensions/auto-mode.ts (2026-12-15)
//
// Pi auto mode: `/auto [task] [--until HH:MM] [--max-turns N]` switches the
// current session into unattended, fully autonomous work until the task's
// done-when check passes, then runs a final QA and independent review and
// writes a report. `/auto off` or any message the user types switches it off.
// Pushing and publishing are held for the user; everything else the agent
// decides itself and logs.
//
// Source of truth: lead/auto-mode-design.md (sections 3.1-3.6 and 6).
// Pure modules: auto-mode/detector.ts, task.ts, guards.ts, recovery.ts, push.ts.

import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { detect, isAskOrOffer } from './auto-mode/detector.ts'
import {
  parseTaskFile,
  hashDoneCheck,
  doneCheckEasier,
  getSection,
  appendBullet,
  readNextAction,
  upsertSection,
  uniqueSlug,
  type DoneCheckSpec,
  type DoneCheckChange,
} from './auto-mode/task.ts'
import {
  autoTrash,
  bashMightWrite,
  bashProtectedBlock,
  bashTargets,
  findRepo,
  heldAction,
  isHeldToolName,
  protectedPathBlock,
  selfPreservationBlock,
  snapshotRepo,
  worktreeAdd,
  worktreeRemove,
  type RepoRef,
  type SessionRef,
} from './auto-mode/guards.ts'
import {
  classifyError,
  isZeroUsage,
  planRecovery,
  readEarliestCooldown,
  type ModeKind,
  type RecoveryPlan,
} from './auto-mode/recovery.ts'
import { notifyOutcome } from './auto-mode/push.ts'
import {
  activeChildMarker,
  appendRunLedger,
  clearRunLedger,
  clearRunMarker,
  readRunLedger,
  runKeyForContext,
  touchRunMarker,
  writeRunMarker,
} from './auto-mode/run-context.ts'
import { pinSubagentCall, sessionMode } from './model-modes.ts'

const WAKE_PENDING_MS = 10_000
const DEFAULT_READ_TIMEOUT_MS = 10 * 60 * 1000
const MAX_REVIEW_FIX_ROUNDS = 2
const STUCK_NO_PROGRESS_MS = 90 * 60 * 1000
const STUCK_ERROR_COUNT = 3
const STUCK_APPROACH_COUNT = 3
const ASYNC_LAUNCH_STALE_MS = 2 * 60 * 60 * 1000
// Loop guards (see SETUP.md "Auto mode loop guards").
const NOOP_REPEAT_LIMIT = 3 // tool-less runs in a row with the same (or empty) reply
const NOOP_HARD_LIMIT = 5 // tool-less runs in a row, any reply
const RAPID_WINDOW_MS = 60 * 1000
const RAPID_SEND_LIMIT = 6 // continue prompts inside RAPID_WINDOW_MS
const DEFAULT_MAX_CONTINUES = 200
const BROKEN_CHECK_LIMIT = 2 // done-check exit 127 in a row
const AUTO_STOP_RE = /^\s*AUTO-STOP:\s*(.+)$/m

type Phase = 'off' | 'working' | 'stepback-requested' | 'finishing' | 'review-requested' | 'fixing'

interface QaResult {
  spec: DoneCheckSpec | undefined
  doneWorking: { ok: boolean; detail: string }
  doneClean?: { ok: boolean; detail: string; note?: string }
  regressions: { root: string; command: string; ok: boolean; skipped?: boolean; detail: string }[]
  ok: boolean
  qaFile?: string
  diffFile?: string
}

interface AutoState {
  phase: Phase
  task: string
  taskSlug: string
  taskFile: string
  modeKind: ModeKind
  model: { provider: string; id: string } | undefined
  modelRef: string | undefined
  subagentMapping: any
  startedAt: number
  turns: number
  untilMs: number | undefined
  maxTurns: number | undefined
  doneCheck: DoneCheckSpec | undefined
  doneCheckHash: string | undefined
  doneCheckHistory: DoneCheckChange[]
  decisions: string[]
  held: { action: string; when: number }[]
  checkpoints: { ref: string; commit: string; repo: string; root: string; harness: boolean; gitDir?: string; workTree: string }[]
  touchedFiles: string[]
  touchedRepos: { root: string; harness: boolean; gitDir?: string; workTree: string }[]
  turnRepos: Record<string, string>
  pendingTools: Record<string, { toolName: string; input: any }>
  blockedToolCalls: Record<string, boolean>
  errorSignatures: Record<string, number>
  stepApproaches: Record<string, string[]>
  stuckFlag: string | undefined
  stepBacks: number
  progressAt: number
  lastProgressSig: string | undefined
  lastAssistantText: string | undefined
  lastError: { message: string; aborted: boolean; zeroUsage: boolean } | undefined
  sentForRun: boolean
  qa: QaResult | undefined
  reviewResult: { verdict: 'PASS' | 'FIX' | 'FAIL' | 'UNKNOWN'; text: string } | undefined
  reviewAttempts: number
  reviewPrompt: string | undefined
  fixRounds: number
  outcomeHint: 'done-check' | 'limit' | 'stuck' | undefined
  pendingReview: { toolCallId?: string } | undefined
  pendingOracle: { toolCallId?: string } | undefined
  oracleResult: string | undefined
  oracleAttempts: number
  recoveryAttempts: number
  routerRestarted: boolean
  easierFlag: boolean
  guardOnly: boolean
  runKey: string | undefined
  activeAsyncLaunches: number
  asyncLaunchIds: Record<string, boolean>
  lastAsyncLaunchAt: number
  runToolCalls: number
  noopRuns: number
  noopRepeat: number
  lastNoopText: string | undefined
  continueSends: number[]
  continueCount: number
  brokenCheckRuns: number
}

function emptyState(): AutoState {
  const agent = agentDir()
  return {
    phase: 'off',
    task: '',
    taskSlug: '',
    taskFile: join(agent, 'lead', 'task.md'),
    modeKind: 'unknown',
    model: undefined,
    modelRef: undefined,
    subagentMapping: undefined,
    startedAt: Date.now(),
    turns: 0,
    untilMs: undefined,
    maxTurns: undefined,
    doneCheck: undefined,
    doneCheckHash: undefined,
    doneCheckHistory: [],
    decisions: [],
    held: [],
    checkpoints: [],
    touchedFiles: [],
    touchedRepos: [],
    turnRepos: {},
    pendingTools: {},
    blockedToolCalls: {},
    errorSignatures: {},
    stepApproaches: {},
    stuckFlag: undefined,
    stepBacks: 0,
    progressAt: Date.now(),
    lastProgressSig: undefined,
    lastAssistantText: undefined,
    lastError: undefined,
    sentForRun: false,
    qa: undefined,
    reviewResult: undefined,
    reviewAttempts: 0,
    reviewPrompt: undefined,
    fixRounds: 0,
    outcomeHint: undefined,
    pendingReview: undefined,
    pendingOracle: undefined,
    oracleResult: undefined,
    oracleAttempts: 0,
    recoveryAttempts: 0,
    routerRestarted: false,
    easierFlag: false,
    guardOnly: false,
    runKey: undefined,
    activeAsyncLaunches: 0,
    asyncLaunchIds: {},
    lastAsyncLaunchAt: 0,
    runToolCalls: 0,
    noopRuns: 0,
    noopRepeat: 0,
    lastNoopText: undefined,
    continueSends: [],
    continueCount: 0,
    brokenCheckRuns: 0,
  }
}

let S: AutoState = emptyState()
let timer: NodeJS.Timeout | undefined
let timerGen = 0
let latestCtx: ExtensionContext | undefined

function now(): number {
  return Date.now()
}

function homeDir(): string {
  return process.env.HOME || homedir()
}

function agentDir(): string {
  return join(homeDir(), '.pi', 'agent')
}

function leadDir(): string {
  return join(agentDir(), 'lead')
}

function readFileSafe(p: string): string | undefined {
  try {
    return readFileSync(p, 'utf8')
  } catch {
    return undefined
  }
}

function writeFileSafe(p: string, text: string): void {
  try {
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, text)
  } catch {}
}

function readTask(): string | undefined {
  return S.taskFile ? readFileSafe(S.taskFile) : undefined
}

function updateTask(fn: (text: string) => string): void {
  const text = readTask()
  if (text === undefined) return
  const next = fn(text)
  if (next !== text) writeFileSafe(S.taskFile, next)
}

function sessionRef(ctx: ExtensionContext): SessionRef {
  const sm: any = ctx.sessionManager
  return {
    id: String(sm?.getSessionId?.() || 'unknown'),
    cwd: ctx.cwd || homeDir(),
    agentDir: agentDir(),
    home: homeDir(),
  }
}

function runKeyOf(ctx: ExtensionContext): string {
  return runKeyForContext(ctx)
}

function writeCurrentMarker(ctx: ExtensionContext): void {
  if (!S.runKey || S.guardOnly) return
  try {
    writeRunMarker(agentDir(), {
      version: 1,
      parentSessionId: S.runKey,
      parentPid: process.pid,
      task: S.task,
      taskSlug: S.taskSlug,
      taskFile: S.taskFile,
      modeKind: S.modeKind,
      modelRef: S.modelRef,
      startedAt: S.startedAt,
      updatedAt: now(),
      active: true,
    })
  } catch {}
}

function touchCurrentMarker(): void {
  if (S.runKey && !S.guardOnly) touchRunMarker(agentDir(), S.runKey, now())
}

function clearCurrentMarker(): void {
  if (S.runKey && !S.guardOnly) clearRunMarker(agentDir(), S.runKey)
}

function ensureChildGuard(ctx: ExtensionContext): boolean {
  if (S.guardOnly) return true
  if (S.phase !== 'off') return false
  const marker = activeChildMarker(agentDir(), process.env)
  if (!marker) return false
  S = emptyState()
  S.guardOnly = true
  S.phase = 'off'
  S.task = marker.task
  S.taskSlug = marker.taskSlug
  S.taskFile = marker.taskFile
  S.modeKind = (marker.modeKind as ModeKind) || 'unknown'
  S.modelRef = marker.modelRef
  S.model = ctx.model ? { provider: (ctx.model as any).provider, id: (ctx.model as any).id } : undefined
  S.runKey = marker.parentSessionId
  S.startedAt = marker.startedAt
  S.progressAt = now()
  return true
}

function mergeChildLedger(): void {
  if (!S.runKey || S.guardOnly) return
  for (const e of readRunLedger(agentDir(), S.runKey)) {
    if (e.type === 'held') {
      if (!S.held.some((h) => h.action === e.action && h.when === e.when)) S.held.push({ action: e.action, when: e.when })
    } else if (e.type === 'checkpoint') {
      if (!S.checkpoints.some((c) => c.ref === e.ref)) {
        S.checkpoints.push({ ref: e.ref, commit: e.commit, repo: e.repo, root: e.root, harness: e.harness, gitDir: e.gitDir, workTree: e.workTree })
      }
    } else if (e.type === 'touched') {
      if (!S.touchedFiles.includes(e.file)) S.touchedFiles.push(e.file)
      if (e.repo) {
        const key = `${e.repo.harness ? 'harness:' : ''}${e.repo.root}`
        if (!S.touchedRepos.some((r) => `${r.harness ? 'harness:' : ''}${r.root}` === key)) {
          S.touchedRepos.push({ root: e.repo.root, harness: e.repo.harness, gitDir: e.repo.gitDir, workTree: e.repo.workTree })
        }
      }
    }
  }
}

function modelRefOf(model: any): string | undefined {
  if (!model) return undefined
  return `${model.provider}/${model.id}`
}

function currentModeKind(model: any): ModeKind {
  try {
    const modes = JSON.parse(readFileSync(join(agentDir(), 'model-modes.json'), 'utf8'))
    const m = sessionMode(modes, model)
    if (m === 'local' || m === 'mac' || m === 'cloud') return m
  } catch {}
  if (model?.provider === 'llama-swap') return 'local'
  if (model?.provider === 'macbook') return 'mac'
  if (model?.provider) return 'cloud'
  return 'unknown'
}

function statusText(): string {
  const mins = Math.max(0, Math.floor((now() - S.startedAt) / 60_000))
  return `AUTO · ${mins}m · ${S.turns} turns`
}

function setStatus(ctx: ExtensionContext | undefined): void {
  try {
    ctx?.ui?.setStatus?.('auto-mode', S.phase === 'off' ? undefined : statusText())
  } catch {}
}

function clearStatus(ctx: ExtensionContext | undefined): void {
  try {
    ctx?.ui?.setStatus?.('auto-mode', undefined)
  } catch {}
}

function notifyUi(ctx: ExtensionContext | undefined, text: string, level: 'info' | 'warning' | 'error' = 'info'): void {
  try {
    ctx?.ui?.notify?.(text, level)
  } catch {}
}

function clearTimer(): void {
  timerGen++
  if (timer) {
    clearTimeout(timer)
    timer = undefined
  }
}

function logDecision(bullet: string): void {
  S.decisions.push(bullet)
  updateTask((t) => appendBullet(t, 'Decisions', bullet))
}

function logDecisionOnce(bullet: string): void {
  if (S.decisions.includes(bullet)) return
  logDecision(bullet)
}

function logHeld(action: string, sessionId?: string): void {
  const when = now()
  S.held.push({ action, when })
  updateTask((t) => appendBullet(t, 'Held', `${action}`))
  if (S.guardOnly && S.runKey) appendRunLedger(agentDir(), S.runKey, { type: 'held', action, when, ...(sessionId ? { sessionId } : {}) })
}

function logHeldOnce(action: string, sessionId?: string): void {
  if (S.held.some((h) => h.action === action)) return
  logHeld(action, sessionId)
}

function stopAuto(ctx: ExtensionContext | undefined, message?: string): void {
  clearTimer()
  const wasOn = S.phase !== 'off' || S.guardOnly
  const key = S.runKey && !S.guardOnly ? S.runKey : undefined
  clearCurrentMarker()
  if (key) clearRunLedger(agentDir(), key)
  S = emptyState()
  clearStatus(ctx)
  if (wasOn && message) notifyUi(ctx, message, 'info')
}

// ---------------------------------------------------------------------------
// Wake / idle guards
// ---------------------------------------------------------------------------

function subagentWakePending(ctx: ExtensionContext): boolean {
  try {
    const sm = (ctx.sessionManager as any)?.manager || ctx.sessionManager
    const map = (globalThis as any)[Symbol.for('pi.idle-wake.v1')]
    if (!map || !(map instanceof WeakMap)) return false
    const reservation = map.get(sm)
    return !!(reservation && typeof reservation.sentAt === 'number' && now() - reservation.sentAt < WAKE_PENDING_MS)
  } catch {
    return false
  }
}

function sendAutoMessage(pi: ExtensionAPI, ctx: ExtensionContext, text: string): boolean {
  if (typeof (pi as any).sendUserMessage !== 'function') return false
  try {
    const idle = typeof ctx.isIdle === 'function' ? ctx.isIdle() : true
    ;(pi as any).sendUserMessage(text, idle ? undefined : { deliverAs: 'followUp' })
    S.sentForRun = true
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function parseUntil(token: string): number | undefined {
  const m = token.match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return undefined
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return undefined
  const t = new Date()
  t.setHours(h, min, 0, 0)
  if (t.getTime() <= now()) t.setDate(t.getDate() + 1)
  return t.getTime()
}

function parseArgs(args: string): { task: string; untilMs?: number; maxTurns?: number } {
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean)
  const rest: string[] = []
  let untilMs: number | undefined
  let maxTurns: number | undefined
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '--until') {
      untilMs = parseUntil(tokens[++i] || '')
    } else if (t.startsWith('--until=')) {
      untilMs = parseUntil(t.slice('--until='.length))
    } else if (t === '--max-turns') {
      const n = Number(tokens[++i])
      if (Number.isFinite(n) && n > 0) maxTurns = Math.floor(n)
    } else if (t.startsWith('--max-turns=')) {
      const n = Number(t.slice('--max-turns='.length))
      if (Number.isFinite(n) && n > 0) maxTurns = Math.floor(n)
    } else {
      rest.push(t)
    }
  }
  return { task: rest.join(' ').trim(), untilMs, maxTurns }
}

function uniqueTaskFile(base: string): { slug: string; file: string } {
  const dir = leadDir()
  const exists = (slug: string) => existsSync(join(dir, `${slug}.md`))
  const slug = uniqueSlug(base, exists)
  return { slug, file: join(dir, `${slug}.md`) }
}

function readSettingsSubagents(): any {
  try {
    const s = JSON.parse(readFileSync(join(agentDir(), 'settings.json'), 'utf8'))
    return s.subagents ? JSON.parse(JSON.stringify(s.subagents)) : undefined
  } catch {
    return undefined
  }
}

export function startAutoRun(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  taskArg: string,
  untilMs: number | undefined,
  maxTurns: number | undefined,
): void {
  S = emptyState()
  const sessionName = (() => {
    try {
      return (pi as any).getSessionName?.()
    } catch {
      return undefined
    }
  })()
  S.task = taskArg || sessionName || 'current session task'
  const { slug, file } = uniqueTaskFile(slugifyForFile(S.task))
  S.taskSlug = slug
  S.taskFile = file
  S.phase = 'working'
  S.model = ctx.model ? { provider: (ctx.model as any).provider, id: (ctx.model as any).id } : undefined
  S.modelRef = modelRefOf(ctx.model)
  S.modeKind = currentModeKind(ctx.model)
  S.subagentMapping = readSettingsSubagents()
  S.startedAt = now()
  S.untilMs = untilMs
  S.maxTurns = maxTurns
  S.progressAt = now()
  S.guardOnly = false
  S.runKey = runKeyOf(ctx)
  clearRunLedger(agentDir(), S.runKey)
  writeCurrentMarker(ctx)
  latestCtx = ctx
  setStatus(ctx)
  notifyUi(ctx, `Auto mode on: ${S.task} (${S.modeKind}${untilMs ? ', until ' + new Date(untilMs).toLocaleTimeString() : ''}${maxTurns ? ', max ' + maxTurns + ' turns' : ''})`, 'info')
  const taskLine = taskArg
    ? `Task: ${S.task}`
    : `Task: continue the task already in progress in this session (${S.task}).`
  const firstPrompt = `Auto mode is on. ${taskLine}

Write lead/${S.taskSlug}.md (absolute path ${S.taskFile}) with these sections:
## Goal
${S.task}
## Done-when
Use either a shell command in a fenced code block (so the extension can run it and check its exit code), optionally preceded by a line \`cwd: /absolute/path\`; or a file check of the form \`file: /absolute/path must contain "the required text"\` (or a fenced block after \`file: /absolute/path must contain:\`).
## Plan
...
## Decisions
...
## Held
...
## Next action
...
Keep ## Next action as the last section and update it as you go. The done-when check must be runnable by the extension itself; "looks good" is not a check. This is your first auto-mode turn: after writing the file, begin the plan.`
  sendAutoMessage(pi, ctx, firstPrompt)
}

function slugifyForFile(text: string): string {
  return String(text || 'task')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'task'
}

function registerAutoCommand(pi: ExtensionAPI): void {
  ;(pi as any).registerCommand('auto', {
    description: 'Auto mode: unattended autonomous work. /auto [task] [--until HH:MM] [--max-turns N], /auto off, /auto status.',
    handler: async (args: string, ctx: ExtensionContext) => {
      const raw = String(args || '').trim()
      const first = raw.split(/\s+/)[0]
      if (first === 'off' || first === 'disable') {
        if (S.phase === 'off') {
          notifyUi(ctx, 'Auto mode is already off.', 'info')
        } else {
          stopAuto(ctx, 'Auto mode off.')
        }
        return
      }
      if (first === 'status') {
        if (S.phase === 'off') notifyUi(ctx, 'Auto mode is off.', 'info')
        else {
          const elapsed = Math.floor((now() - S.startedAt) / 60_000)
          notifyUi(ctx, `Auto mode ${S.phase}: ${S.task} — ${elapsed}m, ${S.turns} turns, task file ${S.taskFile}`, 'info')
        }
        return
      }
      if (S.phase !== 'off') {
        notifyUi(ctx, 'Auto mode is already on. Use /auto off first.', 'warning')
        return
      }
      const { task, untilMs, maxTurns } = parseArgs(raw)
      startAutoRun(pi, ctx, task, untilMs, maxTurns)
    },
  })
}

// ---------------------------------------------------------------------------
// Subagent pins / review and oracle detection
// ---------------------------------------------------------------------------

function collectAgentRoles(input: any, out = new Set<string>()): Set<string> {
  if (!input || typeof input !== 'object') return out
  if (Array.isArray(input)) {
    for (const v of input) collectAgentRoles(v, out)
    return out
  }
  if (typeof input.agent === 'string') out.add(input.agent)
  for (const key of ['tasks', 'chain', 'args', 'workflow']) {
    if (input[key]) collectAgentRoles(input[key], out)
  }
  return out
}

// Cloud runs: fill the subagent mapping snapshotted at /auto start into targets that name no
// model, so another session's /local or /cloud cannot retarget this run mid-way. A model the
// call names (the lead's explicit choice, or model-picker's plan-limit failover) is kept:
// overwriting it sent every worker back to a plan that was at its limit (2026-12-17).
export function pinTargetsToMapping(input: any, mapping: any): number {
  if (!input || typeof input !== 'object' || input.action) return 0
  const map = mapping || {}
  const overrides = map.agentOverrides || {}
  const defaults = map.defaultModel || map.model
  const targets: any[] = []
  const add = (list: any) => {
    if (Array.isArray(list)) for (const t of list) if (t && typeof t === 'object') targets.push(t)
  }
  if (input.agent || input.task || input.model !== undefined) targets.push(input)
  add(input.tasks)
  add(input.chain)
  if (input.args && typeof input.args === 'object') {
    add(input.args.tasks)
    add(input.args.chain)
  }
  let pinned = 0
  for (const t of targets) {
    if (typeof t.model === 'string' && t.model.trim() && !t.model.trim().startsWith(':')) continue
    const role = typeof t.agent === 'string' ? t.agent : ''
    const roleModel = role && overrides[role] && typeof overrides[role].model === 'string' ? overrides[role].model : undefined
    const model = roleModel || defaults
    if (!model) continue
    const thinking = typeof t.model === 'string' && t.model.includes(':') ? t.model.slice(t.model.lastIndexOf(':')) : ''
    t.model = model + thinking
    pinned++
  }
  return pinned
}

function pinSubagentInput(input: any): void {
  if (!input || typeof input !== 'object' || input.action) return
  if (S.modeKind === 'local' || S.modeKind === 'mac') {
    if (S.modelRef) pinSubagentCall(input, S.modelRef)
  } else if (S.modeKind === 'cloud') {
    pinTargetsToMapping(input, S.subagentMapping)
  }
}

// ---------------------------------------------------------------------------
// Dialog answering
// ---------------------------------------------------------------------------

function answerAskUserQuestion(event: any, ctx: ExtensionContext): { block: true; reason: string } {
  const args = event.input || {}
  const questions = Array.isArray(args.questions) ? args.questions : []
  const answers: string[] = []
  const logged: string[] = []
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i] || {}
    const opts = Array.isArray(q.options) ? q.options : []
    const rec = opts.find((o: any) => /recommend/i.test(String(o?.label || '')))
    const chosen = rec || opts[0]
    const label = chosen ? String(chosen.label || '') : '(no options)'
    const how = rec ? 'recommended' : opts.length ? 'first option' : 'no option'
    answers.push(`Q${i + 1}: ${label}`)
    logged.push(`${String(q.question || `question ${i + 1}`)} -> "${label}" (${how})`)
  }
  const reason = `[auto mode] Answered ask_user_question (${answers.join('; ') || 'no questions'}). Decide yourself, log the decision and continue.`
  logDecision(`auto-answered ask_user_question: ${logged.join('; ')}`)
  return { block: true, reason }
}

// ---------------------------------------------------------------------------
// Done-check + task file
// ---------------------------------------------------------------------------

function syncDoneCheck(): DoneCheckSpec | undefined {
  const text = readTask() || ''
  const spec = parseTaskFile(text).doneCheck
  const h = hashDoneCheck(spec)
  if (S.doneCheckHash === undefined && S.doneCheck === undefined) {
    S.doneCheck = spec
    S.doneCheckHash = h
    return spec
  }
  if (h !== S.doneCheckHash) {
    const { easier, reason } = doneCheckEasier(S.doneCheck, spec)
    S.doneCheckHistory.push({ when: now(), from: S.doneCheckHash, to: h, easier, reason })
    if (easier) S.easierFlag = true
    S.doneCheck = spec
    S.doneCheckHash = h
  } else if (spec) {
    S.doneCheck = spec
  }
  return spec
}

// The extension runs inside whatever launched pi (pi-web, a desktop launcher),
// whose PATH can lack user toolchains even under bash -l. A done-check that
// passes in the agent's own shell must also pass here, so add the usual
// per-user toolchain dirs that exist.
export function toolchainPath(basePath: string, home: string, exists: (p: string) => boolean = existsSync): string {
  const have = new Set(String(basePath || '').split(':').filter(Boolean))
  const extra = ['.cargo/bin', '.local/bin', 'bin', 'go/bin', '.bun/bin', '.deno/bin', '.npm-global/bin']
    .map((d) => join(home, d))
    .concat(['/usr/local/go/bin'])
    .filter((d) => !have.has(d) && exists(d))
  return [...extra, ...(basePath ? [basePath] : [])].join(':')
}

function checkEnv(): NodeJS.ProcessEnv {
  return { ...process.env, PATH: toolchainPath(process.env.PATH || '', homeDir()) }
}

async function runShell(command: string, cwd: string, timeoutMs = DEFAULT_READ_TIMEOUT_MS): Promise<{ ok: boolean; code: number | null; stdout: string; stderr: string; timedOut?: boolean }> {
  const { spawn } = await import('node:child_process')
  return new Promise((resolvePromise) => {
    let out = ''
    let err = ''
    let done = false
    let child: any
    try {
      child = spawn('bash', ['-lc', command], { cwd, env: checkEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      resolvePromise({ ok: false, code: null, stdout: '', stderr: String(e) })
      return
    }
    child.stdout?.on('data', (d: any) => {
      if (out.length < 2_000_000) out += d.toString()
    })
    child.stderr?.on('data', (d: any) => {
      if (err.length < 2_000_000) err += d.toString()
    })
    const to = setTimeout(() => {
      if (done) return
      try {
        child.kill('SIGKILL')
      } catch {}
      done = true
      resolvePromise({ ok: false, code: null, stdout: out, stderr: err, timedOut: true })
    }, timeoutMs)
    child.on('error', (e: any) => {
      if (done) return
      done = true
      clearTimeout(to)
      resolvePromise({ ok: false, code: null, stdout: out, stderr: String(e) })
    })
    child.on('close', (code: number | null) => {
      if (done) return
      done = true
      clearTimeout(to)
      resolvePromise({ ok: code === 0, code, stdout: out, stderr: err })
    })
  })
}

type QaCommandBlock = { held: boolean; action: string; reason: string }

function qaCommandBlock(command: string, cwd: string): QaCommandBlock | undefined {
  const sp = selfPreservationBlock(command, { mode: S.modeKind, model: latestCtx?.model, cwd, home: homeDir(), pid: process.pid, ppid: process.ppid })
  if (sp) return { held: false, action: command, reason: sp }
  const pb = bashProtectedBlock(command, cwd, agentDir(), homeDir())
  if (pb) return { held: false, action: command, reason: pb }
  const held = heldAction(command)
  if (held) return { held: true, action: command, reason: held.reason }
  return undefined
}

function noteQaBlock(block: QaCommandBlock, actionOverride?: string): void {
  const action = (actionOverride || block.action).slice(0, 1000)
  if (block.held) {
    logHeldOnce(action, latestCtx ? sessionRef(latestCtx).id : undefined)
  } else {
    logDecisionOnce(`blocked QA command: ${action} (${block.reason})`)
  }
}

function packageTestScriptEntries(root: string): { label: string; command: string }[] {
  const out: { label: string; command: string }[] = []
  const raw = readFileSafe(join(root, 'package.json'))
  if (!raw) return out
  let scripts: Record<string, unknown> | undefined
  try {
    const parsed = JSON.parse(raw)
    scripts = parsed && typeof parsed.scripts === 'object' ? parsed.scripts : undefined
  } catch {}
  if (!scripts) return out
  const seen = new Set<string>()
  const visit = (name: string, depth: number) => {
    if (depth > 5 || seen.has(name)) return
    seen.add(name)
    const body = typeof scripts?.[name] === 'string' ? (scripts[name] as string) : undefined
    if (!body) return
    out.push({ label: `script ${name}`, command: body })
    for (const m of body.matchAll(/\b(?:npm|pnpm|yarn)\s+run\s+([A-Za-z0-9:_.-]+)\b/g)) visit(m[1], depth + 1)
  }
  for (const name of ['pretest', 'test', 'posttest']) visit(name, 0)
  return out
}

function makeTestRecipe(root: string): { label: string; command: string } | undefined {
  const raw = readFileSafe(join(root, 'Makefile'))
  if (!raw) return undefined
  const lines: string[] = []
  let inTest = false
  for (const line of raw.split(/\r?\n/)) {
    if (/^test\s*:/.test(line)) {
      inTest = true
      continue
    }
    if (!inTest) continue
    if (/^\S/.test(line)) break
    if (line.trim()) lines.push(line.trim())
  }
  if (!lines.length) return undefined
  return { label: 'Makefile test recipe', command: lines.join('\n') }
}

function projectTestQaBlock(command: string, root: string): { block: QaCommandBlock; action: string } | undefined {
  const direct = qaCommandBlock(command, root)
  if (direct) return { block: direct, action: command }
  if (/^(?:npm|pnpm|yarn)\b/.test(command)) {
    for (const entry of packageTestScriptEntries(root)) {
      const block = qaCommandBlock(entry.command, root)
      if (block) return { block, action: `${command} (${entry.label}: ${entry.command})` }
    }
  }
  if (/^(?:make|gmake)\b/.test(command)) {
    const recipe = makeTestRecipe(root)
    if (recipe) {
      const block = qaCommandBlock(recipe.command, root)
      if (block) return { block, action: `${command} (${recipe.label}: ${recipe.command})` }
    }
  }
  return undefined
}

async function runDoneCheck(spec: DoneCheckSpec, opts: { baseCwd: string; cwdOverride?: string; pathMap?: (p: string) => string }): Promise<{ ok: boolean; detail: string; broken?: boolean }> {
  if (spec.kind === 'command') {
    const base = opts.pathMap && spec.cwd ? opts.pathMap(resolve(opts.baseCwd, spec.cwd)) : opts.cwdOverride || (spec.cwd ? resolve(opts.baseCwd, spec.cwd) : opts.baseCwd)
    const block = qaCommandBlock(spec.command, base)
    if (block) {
      noteQaBlock(block)
      return { ok: false, detail: `blocked by auto-mode guard: ${block.reason}` }
    }
    const r = await runShell(spec.command, base)
    const tail = (r.stderr || r.stdout || '').trim().replace(/\s+/g, ' ').slice(-400)
    // 127 = command not found: the check cannot run here, so it can never pass.
    return { ok: r.ok, detail: `exit ${r.code ?? 'timeout/' + (r.timedOut ? 'timeout' : 'error')}: ${spec.command}${tail ? ` — ${tail}` : ''}`, ...(r.code === 127 ? { broken: true } : {}) }
  }
  const raw = spec.path.startsWith('~') ? join(homeDir(), spec.path.slice(1)) : resolve(opts.baseCwd, spec.path)
  const target = opts.pathMap ? opts.pathMap(raw) : raw
  try {
    const actual = readFileSync(target, 'utf8')
    const ok = actual.includes(spec.content)
    return { ok, detail: `${target} ${ok ? 'contains' : 'does not contain'} the required text` }
  } catch (e) {
    return { ok: false, detail: `${target} is missing or unreadable: ${String(e)}` }
  }
}

function repoForSnapshot(ctx: ExtensionContext): RepoRef | undefined {
  return findRepo(ctx.cwd || homeDir(), { home: homeDir() })
}

function projectSignature(ctx: ExtensionContext, done?: boolean): string {
  const parts: string[] = []
  const taskText = readTask() || ''
  // The harness itself appends to ## Decisions / ## Held (and writes ## Auto run);
  // those writes must not count as progress or a loop resets its own stuck timer.
  parts.push(`task:${hashText(stripHarnessSections(taskText))}`)
  const taskName = basename(S.taskFile)
  try {
    const entries = readdirSync(leadDir()).sort()
    for (const name of entries) {
      if (name === taskName) continue
      try {
        const st = statSync(join(leadDir(), name))
        parts.push(`lead:${name}:${st.size}:${Math.floor(st.mtimeMs)}`)
      } catch {}
    }
  } catch {}
  try {
    const repo = findRepo(ctx.cwd || homeDir(), { home: homeDir() })
    if (repo) {
      const args = repo.harness
        ? [`--git-dir=${repo.gitDir}`, `--work-tree=${repo.workTree}`, 'status', '--porcelain', '--untracked-files=no']
        : ['-C', repo.root, 'status', '--porcelain', '--untracked-files=no']
      const out = execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1024 * 1024 }).toString()
      parts.push(`git:${hashText(out)}`)
    }
  } catch {}
  if (done !== undefined) parts.push(`done:${done}`)
  return parts.join('|')
}

export function stripHarnessSections(text: string): string {
  const out: string[] = []
  let skip = false
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^##\s+(.*?)\s*$/)
    if (m) skip = /^(decisions|held|auto run)\b/i.test(m[1])
    if (!skip) out.push(line)
  }
  return out.join('\n')
}

function hashText(text: string): string {
  let h = 0
  for (let i = 0; i < text.length; i++) {
    h = (h << 5) - h + text.charCodeAt(i)
    h |= 0
  }
  return (h >>> 0).toString(16)
}

function noteProgress(ctx: ExtensionContext, done?: boolean): void {
  const sig = projectSignature(ctx, done)
  if (sig !== S.lastProgressSig) {
    S.lastProgressSig = sig
    S.progressAt = now()
  }
}

function recordCheckpoint(ctx: ExtensionContext, entry: AutoState['checkpoints'][number]): void {
  S.checkpoints.push(entry)
  if (S.guardOnly && S.runKey) {
    appendRunLedger(agentDir(), S.runKey, {
      type: 'checkpoint',
      ...entry,
      when: now(),
      sessionId: sessionRef(ctx).id,
    })
  }
}

function checkpointBeforeWrite(ctx: ExtensionContext, paths: string[]): void {
  const home = homeDir()
  const repos = new Map<string, { repo: RepoRef; paths: string[] }>()
  for (const p of paths) {
    const repo = findRepo(p, { home })
    if (!repo) continue
    const key = `${repo.harness ? 'harness:' : ''}${repo.root}`
    const cur = repos.get(key) || { repo, paths: [] }
    cur.paths.push(p)
    repos.set(key, cur)
  }
  const cwdRepo = findRepo(ctx.cwd || home, { home })
  if (cwdRepo && !repos.has(`${cwdRepo.harness ? 'harness:' : ''}${cwdRepo.root}`)) {
    repos.set(`${cwdRepo.harness ? 'harness:' : ''}${cwdRepo.root}`, { repo: cwdRepo, paths: [] })
  }
  for (const [, { repo, paths: extra }] of repos) {
    const key = `${repo.harness ? 'harness:' : ''}${repo.root}`
    if (S.turnRepos[key]) continue
    const seq = S.checkpoints.length + 1
    const snap = snapshotRepo(repo, { sessionId: sessionRef(ctx).id, seq, extraFiles: extra })
    if (snap) {
      S.turnRepos[key] = snap.ref
      recordCheckpoint(ctx, {
        ref: snap.ref,
        commit: snap.commit,
        repo: repo.harness ? 'harness' : repo.root,
        root: repo.root,
        harness: repo.harness,
        gitDir: repo.gitDir,
        workTree: repo.workTree,
      })
    }
  }
}

function trackTouched(repo: RepoRef | undefined, files: string[], ctx?: ExtensionContext): void {
  for (const f of files) if (f && !S.touchedFiles.includes(f)) S.touchedFiles.push(f)
  if (repo) {
    const key = `${repo.harness ? 'harness:' : ''}${repo.root}`
    if (!S.touchedRepos.some((r) => `${r.harness ? 'harness:' : ''}${r.root}` === key)) {
      S.touchedRepos.push({ root: repo.root, harness: repo.harness, gitDir: repo.gitDir, workTree: repo.workTree })
    }
  }
  if (S.guardOnly && S.runKey) {
    for (const f of files) {
      if (!f) continue
      appendRunLedger(agentDir(), S.runKey, {
        type: 'touched',
        file: f,
        repo: repo ? { root: repo.root, harness: repo.harness, gitDir: repo.gitDir, workTree: repo.workTree } : null,
        when: now(),
        sessionId: ctx ? sessionRef(ctx).id : undefined,
      })
    }
  }
}

function findTestCommand(root: string): string | undefined {
  const pkg = readFileSafe(join(root, 'package.json'))
  if (pkg) {
    try {
      const j = JSON.parse(pkg)
      if (j?.scripts?.test) {
        const pm = existsSync(join(root, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(root, 'yarn.lock')) ? 'yarn' : 'npm'
        return `${pm} test`
      }
    } catch {}
  }
  const makefile = readFileSafe(join(root, 'Makefile'))
  if (makefile && /^test\s*:/m.test(makefile)) return 'make test'
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const text = readFileSafe(join(root, name))
    if (!text) continue
    const m = text.match(/(?:npm|pnpm|yarn|make|node)\s+[^\n`]*\btest[^\n`]*/i)
    if (m) return m[0].trim()
  }
  return undefined
}

function findProjectRootForFile(file: string): string | undefined {
  let dir = dirname(resolve(file))
  for (let depth = 0; depth < 64; depth++) {
    if (findTestCommand(dir)) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

function uniqueByRoot(repos: { root: string; harness: boolean }[]): { root: string; harness: boolean }[] {
  const seen = new Set<string>()
  const out: { root: string; harness: boolean }[] = []
  for (const r of repos) {
    const k = `${r.harness ? 'harness:' : ''}${r.root}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(r)
  }
  return out
}

function isAgentStateFile(file: string): boolean {
  const rel = relative(agentDir(), resolve(file))
  if (!rel || rel.startsWith('..') || rel.startsWith('/')) return false
  const top = rel.split(/[\\/]/)[0]
  return top === 'lead' || top === 'auto-trash' || top === 'auto-mode'
}

async function runRegressions(): Promise<QaResult['regressions']> {
  const out: QaResult['regressions'] = []
  const relevantFiles = S.touchedFiles.filter((f) => !isAgentStateFile(f))
  const projects: { root: string; harness: boolean }[] = []
  const seen = new Set<string>()
  const addProject = (root: string, harness: boolean) => {
    const key = `${harness ? 'harness:' : ''}${root}`
    if (seen.has(key)) return
    seen.add(key)
    projects.push({ root, harness })
  }
  for (const f of relevantFiles) {
    const abs = resolve(f)
    const rel = relative(agentDir(), abs)
    if (rel && !rel.startsWith('..') && !rel.startsWith('/')) {
      addProject(agentDir(), true)
      continue
    }
    const repo = findRepo(abs, { home: homeDir() })
    if (repo && !repo.harness) {
      addProject(repo.root, false)
      continue
    }
    const project = findProjectRootForFile(abs)
    if (project) addProject(project, false)
  }
  for (const r of S.touchedRepos) {
    if (!r.harness) addProject(r.root, false)
  }
  for (const p of projects) {
    if (p.harness) {
      const command = `${process.execPath} --test extensions/*.test.mjs extensions/auto-mode/*.test.mjs`
      const r = await runShell(command, agentDir(), 15 * 60 * 1000)
      out.push({ root: agentDir(), command, ok: r.ok, detail: `exit ${r.code}${(r.stderr || r.stdout).trim() ? ' — ' + (r.stderr || r.stdout).trim().split('\n').slice(-3).join(' | ').slice(0, 500) : ''}` })
      continue
    }
    const command = findTestCommand(p.root)
    if (!command) {
      out.push({ root: p.root, command: '', ok: true, skipped: true, detail: 'no test command found in AGENTS.md/CLAUDE.md/package.json/Makefile' })
      continue
    }
    const block = projectTestQaBlock(command, p.root)
    if (block) {
      noteQaBlock(block.block, block.action)
      out.push({ root: p.root, command, ok: false, detail: `blocked by auto-mode guard: ${block.block.reason}` })
      continue
    }
    const r = await runShell(command, p.root, 15 * 60 * 1000)
    out.push({ root: p.root, command, ok: r.ok, detail: `exit ${r.code}: ${(r.stderr || r.stdout).trim().split('\n').slice(-3).join(' | ').slice(0, 500)}` })
  }
  return out
}

function gitDiffForRepo(repo: { root: string; harness: boolean; gitDir?: string; workTree: string }, fromCommit: string): string {
  try {
    const args = repo.harness
      ? [`--git-dir=${repo.gitDir}`, `--work-tree=${repo.workTree}`, 'diff', fromCommit, '--']
      : ['-C', repo.root, 'diff', fromCommit, '--']
    const diff = execFileSync('git', args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 }).toString()
    const status = execFileSync(
      'git',
      repo.harness
        ? [`--git-dir=${repo.gitDir}`, `--work-tree=${repo.workTree}`, 'status', '--porcelain']
        : ['-C', repo.root, 'status', '--porcelain'],
      { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 },
    ).toString()
    return `# diff for ${repo.harness ? 'harness' : repo.root} from ${fromCommit}\n\n${diff}\n\n# status\n${status}\n`
  } catch (e) {
    return `# diff for ${repo.root} unavailable: ${String(e)}\n`
  }
}

function writeQaEvidence(ctx: ExtensionContext, qa: QaResult): void {
  const dir = leadDir()
  mkdirSync(dir, { recursive: true })
  const qaFile = join(dir, `${S.taskSlug}-qa.md`)
  const diffFile = join(dir, `${S.taskSlug}-diff.patch`)
  const lines: string[] = []
  lines.push(`# Auto-mode QA — ${S.task}`, '')
  lines.push(`- Time: ${new Date().toISOString()}`)
  lines.push(`- Turns: ${S.turns}; elapsed: ${Math.floor((now() - S.startedAt) / 60_000)} min`)
  lines.push(`- Done-check (working tree): ${qa.doneWorking.ok ? 'PASS' : 'FAIL'} — ${qa.doneWorking.detail}`)
  if (qa.doneClean) lines.push(`- Done-check (clean snapshot): ${qa.doneClean.ok ? 'PASS' : 'FAIL'} — ${qa.doneClean.detail}${qa.doneClean.note ? ' (' + qa.doneClean.note + ')' : ''}`)
  for (const r of qa.regressions) lines.push(`- Regression ${r.root}: ${r.ok ? (r.skipped ? 'SKIPPED' : 'PASS') : 'FAIL'} — ${r.command || r.detail}${r.ok && r.skipped ? ' (' + r.detail + ')' : ''}`)
  lines.push('', '## Done-check change history')
  if (S.doneCheckHistory.length === 0) lines.push('- none')
  for (const h of S.doneCheckHistory) lines.push(`- ${new Date(h.when).toISOString()}: ${h.from || '(none)'} -> ${h.to || '(none)'}; easier=${h.easier}; ${h.reason}`)
  lines.push('', '## Held actions')
  if (S.held.length === 0) lines.push('- none')
  for (const h of S.held) lines.push(`- ${new Date(h.when).toISOString()}: ${h.action}`)
  lines.push('', '## Decisions')
  if (S.decisions.length === 0) lines.push('- none recorded by the extension; see the task file')
  for (const d of S.decisions) lines.push(`- ${d}`)
  lines.push('', '## Checkpoints')
  if (S.checkpoints.length === 0) lines.push('- none')
  for (const c of S.checkpoints) lines.push(`- ${c.ref} (${c.commit}) repo=${c.repo}`)
  lines.push('', '## Touched files')
  for (const f of S.touchedFiles) lines.push(`- ${f}`)
  writeFileSafe(qaFile, lines.join('\n') + '\n')

  const byRepo = new Map<string, { repo: { root: string; harness: boolean; gitDir?: string; workTree: string }; first: string; ref: string }>()
  for (const c of S.checkpoints) {
    const key = `${c.harness ? 'harness:' : ''}${c.root}`
    if (!byRepo.has(key)) byRepo.set(key, { repo: c, first: c.commit, ref: c.ref })
  }
  const parts: string[] = []
  for (const [, v] of byRepo) parts.push(gitDiffForRepo(v.repo, v.first))
  if (!parts.length) parts.push('# No git checkpoint; inspect the working tree files directly.\n')
  writeFileSafe(diffFile, parts.join('\n').slice(0, 2_000_000))
  qa.qaFile = qaFile
  qa.diffFile = diffFile
}

async function performQa(ctx: ExtensionContext): Promise<QaResult> {
  mergeChildLedger()
  const spec = syncDoneCheck()
  let doneWorking: QaResult['doneWorking']
  let doneClean: QaResult['doneClean']
  if (!spec) {
    doneWorking = { ok: false, detail: `no runnable done-when check found in ${S.taskFile}` }
  } else {
    doneWorking = await runDoneCheck(spec, { baseCwd: ctx.cwd || homeDir() })
    const repo = findRepo(ctx.cwd || homeDir(), { home: homeDir() })
    if (repo) {
      const seq = S.checkpoints.length + 1000
      const extra = S.touchedFiles.filter((f) => {
        const r = relative(repo.workTree, resolve(f))
        return r && !r.startsWith('..')
      })
      const snap = snapshotRepo(repo as RepoRef, { sessionId: sessionRef(ctx).id, seq, extraFiles: extra, includeUntracked: !repo.harness })
      if (snap) {
        const wt = mkdtempSync(join(tmpdir(), 'auto-clean-'))
        try {
          rmSync(wt, { recursive: true, force: true })
        } catch {}
        if (worktreeAdd(repo as RepoRef, snap.commit, wt)) {
          const map = (p: string) => {
            const r = relative(repo.workTree, resolve(p))
            if (!r || r.startsWith('..')) return p
            return join(wt, r)
          }
          const res = await runDoneCheck(spec, { baseCwd: ctx.cwd || homeDir(), cwdOverride: wt, pathMap: map })
          doneClean = { ok: res.ok, detail: res.detail, note: `clean worktree at ${snap.commit.slice(0, 12)}` }
          worktreeRemove(repo as RepoRef, wt)
          try {
            rmSync(wt, { recursive: true, force: true })
          } catch {}
        } else {
          doneClean = { ok: false, detail: 'could not create a clean git worktree', note: 'snapshot ' + snap.commit.slice(0, 12) }
        }
      } else {
        doneClean = { ok: false, detail: 'could not snapshot the working tree for a clean check' }
      }
    } else {
      const again = await runDoneCheck(spec, { baseCwd: ctx.cwd || homeDir() })
      doneClean = { ok: again.ok, detail: again.detail, note: 'no git repo; ran the same check again' }
    }
  }
  const regressions = await runRegressions()
  const ok = doneWorking.ok && !!doneClean?.ok && regressions.every((r) => r.ok)
  const qa: QaResult = { spec, doneWorking, doneClean, regressions, ok }
  writeQaEvidence(ctx, qa)
  return qa
}

function reviewPromptText(round: number): string {
  const qa = S.qa
  const first = S.checkpoints[0]
  const qaSummary = qa
    ? [
        `done-check working tree: ${qa.doneWorking.ok ? 'PASS' : 'FAIL'}`,
        `done-check clean: ${qa.doneClean?.ok ? 'PASS' : 'FAIL'}${qa.doneClean?.note ? ` (${qa.doneClean.note})` : ''}`,
        `regressions: ${qa.regressions.map((r) => `${r.ok ? (r.skipped ? 'SKIPPED' : 'PASS') : 'FAIL'} ${r.root}`).join('; ') || 'none'}`,
      ].join('; ')
    : 'QA not available'
  return `Auto mode finishing — QA round ${round}. ${qaSummary}.

QA detail: ${S.qa?.qaFile || '(unavailable)'}
Diff since ${first ? first.ref + ' (' + first.commit + ')' : 'the working tree (no checkpoint)'}: ${S.qa?.diffFile || '(unavailable)'}

Now run ONE fresh quality-reviewer subagent (subagent tool, agent "quality-reviewer", async: false, cwd "${readTaskCwd()}") — blocking so you receive its verdict in this turn — with a task that tells it to read those two files plus ${S.taskFile} (decisions, done-check history, held actions). The reviewer is read-only and has no shell, so give it the saved diff and QA output. Ask it to make the very first line of its reply exactly \`Review verdict: PASS\`, \`Review verdict: FIX\`, or \`Review verdict: FAIL\`, with no preamble, no summary and no other verdict word (such as INCOMPLETE); use FIX for anything that should be fixed and FAIL only when the task cannot be accepted, followed by concrete findings. Do not fix anything until the verdict is in. Do not commit or push.`
}

function readTaskCwd(): string {
  try {
    const specText = readTask()
    if (!specText) return latestCtx?.cwd || homeDir()
    return latestCtx?.cwd || homeDir()
  } catch {
    return homeDir()
  }
}

// ---------------------------------------------------------------------------
// Finishing / report
// ---------------------------------------------------------------------------

function outcomeFromQaAndReview(review: { verdict: string; text: string } | undefined, hint: AutoState['outcomeHint']): { outcome: 'done' | 'done with notes' | 'stuck' | 'needs you'; why: string } {
  const qa = S.qa
  const reviewVerdict = review?.verdict || 'UNKNOWN'
  if (reviewVerdict === 'FAIL') return { outcome: 'needs you', why: 'quality-reviewer returned FAIL' }
  if (reviewVerdict !== 'PASS') return { outcome: 'needs you', why: `quality-reviewer did not return PASS (${reviewVerdict})` }
  if (!qa || !qa.ok) {
    if (hint === 'stuck') return { outcome: 'stuck', why: 'work phase ended stuck; QA describes the state left' }
    return { outcome: 'needs you', why: 'QA (done-check / regression) did not pass' }
  }
  const notes: string[] = []
  if (S.easierFlag || S.doneCheckHistory.some((h) => h.easier)) notes.push('done-check was made easier during the run')
  if (review?.text && /\b(?:minor|nit|non-blocking|optional)\b/i.test(review.text)) notes.push('review left minor findings')
  if (notes.length) return { outcome: 'done with notes', why: notes.join('; ') }
  return { outcome: 'done', why: 'done-check passed twice, regression green, review PASS' }
}

function writeAutoRunReport(outcome: string, why: string, reviewText?: string): void {
  const qa = S.qa
  const elapsed = Math.floor((now() - S.startedAt) / 60_000)
  const lines: string[] = []
  lines.push(`- Outcome: **${outcome}**`)
  lines.push(`- Why: ${why}`)
  lines.push(`- Task: ${S.task}`)
  lines.push(`- Time: ${elapsed} min, ${S.turns} turns`)
  if (qa) {
    lines.push(`- Done-check (working tree): ${qa.doneWorking.ok ? 'PASS' : 'FAIL'} — ${qa.doneWorking.detail}`)
    if (qa.doneClean) lines.push(`- Done-check (clean snapshot): ${qa.doneClean.ok ? 'PASS' : 'FAIL'} — ${qa.doneClean.detail}${qa.doneClean.note ? ' (' + qa.doneClean.note + ')' : ''}`)
    for (const r of qa.regressions) lines.push(`- Regression (${r.root}): ${r.ok ? (r.skipped ? 'SKIPPED' : 'PASS') : 'FAIL'} — ${r.command || r.detail}`)
  } else {
    lines.push('- Done-check: not run')
  }
  if (reviewText) lines.push(`- Review: ${reviewText.replace(/\s+/g, ' ').slice(0, 2000)}`)
  const taskText = readTask() || ''
  const leadDecisions = (getSection(taskText, /^decisions\b/i) || '').replace(/\s+/g, ' ').slice(0, 2000)
  lines.push(`- Decisions recorded in task file: ${leadDecisions || 'none'}`)
  lines.push(`- Auto events: ${S.decisions.length ? S.decisions.map((d) => d.replace(/\s+/g, ' ')).join(' | ') : 'none'}`)
  if (S.modeKind === 'local' || S.modeKind === 'mac') {
    lines.push(`- Review independence: same model as the lead (fresh context only), because this run is in ${S.modeKind} mode.`)
  }
  if (S.doneCheckHistory.length) {
    lines.push('- Done-check changes:')
    for (const h of S.doneCheckHistory) lines.push(`  - ${new Date(h.when).toISOString()}: ${h.from || '(none)'} -> ${h.to || '(none)'}; easier=${h.easier}; ${h.reason}`)
  } else lines.push('- Done-check changes: none')
  lines.push(`- Checkpoint refs: ${S.checkpoints.length ? S.checkpoints.map((c) => `${c.ref} (${c.commit.slice(0, 12)})`).join(', ') : 'none'}`)
  if (S.held.length) {
    lines.push('- Held actions (ready to approve):')
    for (const h of S.held) lines.push(`  - ${h.action}`)
  } else lines.push('- Held actions: none')
  updateTask((t) => upsertSection(t, 'Auto run', lines.join('\n')))
}

function finishRun(ctx: ExtensionContext, outcome: 'done' | 'done with notes' | 'stuck' | 'needs you', why: string, reviewText?: string): void {
  mergeChildLedger()
  const task = S.task
  const heldCount = S.held.length
  const slug = S.taskSlug
  try {
    writeAutoRunReport(outcome, why, reviewText)
  } catch {}
  clearCurrentMarker()
  if (S.runKey) clearRunLedger(agentDir(), S.runKey)
  clearTimer()
  clearStatus(ctx)
  notifyUi(ctx, `Auto mode finished: ${outcome}${why ? ' — ' + why : ''}`, outcome === 'done' || outcome === 'done with notes' ? 'info' : 'warning')
  if (process.env.PI_AUTO_NO_NOTIFY !== '1') {
    void notifyOutcome({ outcome, reason: why, heldCount, home: homeDir(), agentDir: agentDir() }).catch(() => {})
  }
  // Clear in-memory state after writing the report.
  S = emptyState()
  if (slug) {
    // Keep the last task file path only for nothing else; state is off.
  }
  void task
}

function sendReviewRequest(pi: ExtensionAPI, ctx: ExtensionContext, round: number): void {
  const prompt = reviewPromptText(round)
  S.reviewPrompt = prompt
  S.reviewAttempts++
  sendAutoMessage(pi, ctx, prompt)
}

async function runFinishingQa(pi: ExtensionAPI, ctx: ExtensionContext, hint: AutoState['outcomeHint']): Promise<void> {
  S.phase = 'finishing'
  S.outcomeHint = hint
  clearTimer()
  const qa = await performQa(ctx)
  if (!S.phase || S.phase === 'off') return
  S.qa = qa
  S.phase = 'review-requested'
  S.reviewResult = undefined
  S.pendingReview = undefined
  S.reviewAttempts = 0
  sendReviewRequest(pi, ctx, 1 + S.fixRounds)
}

function handleReviewVerdict(pi: ExtensionAPI, ctx: ExtensionContext): void {
  const r = S.reviewResult
  S.reviewResult = undefined
  S.pendingReview = undefined
  if (!r) return
  if (r.verdict === 'PASS') {
    const { outcome, why } = outcomeFromQaAndReview(r, S.outcomeHint)
    finishRun(ctx, outcome, why, r.text)
    return
  }
  if (r.verdict === 'FIX') {
    if (S.fixRounds < MAX_REVIEW_FIX_ROUNDS) {
      S.fixRounds++
      S.phase = 'fixing'
      const findings = r.text.slice(0, 4000)
      const msg = `Auto mode review returned FIX (fix round ${S.fixRounds}/${MAX_REVIEW_FIX_ROUNDS}). Findings:\n${findings}\n\nFix these in the working tree, run the relevant checks yourself, log the decisions, and end your turn. Do not push or publish.`
      sendAutoMessage(pi, ctx, msg)
    } else {
      finishRun(ctx, 'needs you', 'review findings remained after 2 fix rounds', r.text)
    }
    return
  }
  finishRun(ctx, 'needs you', r.verdict === 'FAIL' ? 'quality-reviewer returned FAIL' : 'quality-reviewer returned no usable verdict', r.text)
}

function parseReviewText(text: string): { verdict: 'PASS' | 'FIX' | 'FAIL' | 'UNKNOWN'; text: string } {
  const full = String(text || '')
  const firstLine = full.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || ''
  const first = firstLine.match(/^(?:review\s+verdict\s*[:\-]?\s*)?(PASS|FIX|FAIL)\s*[.!]?\s*$/i)
  if (first) return { verdict: first[1].toUpperCase() as any, text }
  const found: string[] = []
  for (const m of full.matchAll(/review\s+verdict\s*[:\-]?\s*(PASS|FIX|FAIL)\b/gi)) found.push(m[1].toUpperCase())
  for (const line of full.split(/\r?\n/)) {
    const m = line.match(/^\s*(PASS|FIX|FAIL)\s*[.!]?\s*$/i)
    if (m) found.push(m[1].toUpperCase())
  }
  const distinct = [...new Set(found)]
  if (distinct.length === 1) return { verdict: distinct[0] as any, text: full }
  return { verdict: 'UNKNOWN', text: full }
}

// pi-subagents truncates long inline results and appends
// "Output saved to: <path> ... Read this file if needed." Auto mode must read
// that full artifact before parsing a review verdict or an oracle answer.
function sanitizeArtifactScope(value: string): string {
  const s = value.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return s || 'unknown'
}

function tempSubagentArtifactsRoot(): string {
  const configured = process.env.PI_SUBAGENTS_TEMP_ROOT?.trim()
  if (configured) return join(resolve(configured), 'artifacts')
  let scope = 'shared'
  try {
    if (typeof process.getuid === 'function') scope = `uid-${process.getuid()}`
  } catch {}
  if (scope === 'shared') {
    for (const key of ['USERNAME', 'USER', 'LOGNAME']) {
      const v = process.env[key]
      if (v) {
        scope = `user-${sanitizeArtifactScope(v)}`
        break
      }
    }
  }
  if (scope === 'shared') {
    try {
      const u = userInfo()
      if (u?.username) scope = `user-${sanitizeArtifactScope(u.username)}`
    } catch {}
  }
  if (scope === 'shared') {
    const h = process.env.USERPROFILE ?? process.env.HOME
    if (h) scope = `home-${sanitizeArtifactScope(h)}`
  }
  if (scope === 'shared') {
    try {
      const h = homedir()
      if (h) scope = `home-${sanitizeArtifactScope(h)}`
    } catch {}
  }
  return join(tmpdir(), `pi-subagents-${scope}`, 'artifacts')
}

function subagentArtifactRoots(ctx: ExtensionContext): string[] {
  const roots = new Set<string>()
  roots.add(tempSubagentArtifactsRoot())
  try {
    const sf = (ctx.sessionManager as any)?.getSessionFile?.()
    if (sf) roots.add(join(dirname(String(sf)), 'subagent-artifacts'))
  } catch {}
  try {
    if (ctx.cwd) roots.add(join(ctx.cwd, '.pi', 'subagents', 'artifacts'))
  } catch {}
  return [...roots].map((root) => {
    try {
      return realpathSync(root)
    } catch {
      return resolve(root)
    }
  })
}

function insideRoot(root: string, target: string): boolean {
  const rel = relative(root, target)
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}

function savedSubagentOutputPath(text: string): string | undefined {
  const patterns = [
    /^Output saved to:\s*(.+?) \([^()\n]*\)\.\s*Read (?:this file|it) if needed\.?\s*$/gm,
    /^Full output:\s*(.+?) \([^()\n]*\)\.\s*Read it if needed\.?\s*$/gm,
    /^Output saved to:\s*(\S+)\s*$/gm,
  ]
  let best: { index: number; path: string } | undefined
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const index = m.index ?? 0
      if (!best || index > best.index) best = { index, path: m[1].trim() }
    }
  }
  return best?.path
}

function subagentResultText(event: any, ctx: ExtensionContext): string {
  const raw = event?.content
  const inline = typeof raw === 'string'
    ? raw
    : Array.isArray(raw)
      ? raw.map((c: any) => (c?.type === 'text' ? c.text : '')).filter(Boolean).join('\n')
      : ''
  const path = savedSubagentOutputPath(inline)
  if (!path || !isAbsolute(path)) return inline
  let real: string
  try {
    real = realpathSync(path)
    const st = statSync(real)
    if (!st.isFile() || st.size > 4 * 1024 * 1024) return inline
  } catch {
    return inline
  }
  if (!subagentArtifactRoots(ctx).some((root) => insideRoot(root, real))) return inline
  try {
    const saved = readFileSync(real, 'utf8')
    if (saved.trim()) return `${inline}\n\n${saved}`
  } catch {}
  return inline
}

// ---------------------------------------------------------------------------
// Recovery
// ---------------------------------------------------------------------------

async function checkLocalHealth(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:8080/health', { signal: AbortSignal.timeout(3000) })
    return res.ok
  } catch {
    return false
  }
}

function restartLocalRouter(): void {
  try {
    execFileSync('systemctl', ['--user', 'restart', 'llama-swap-router'], { stdio: 'pipe', timeout: 30_000 })
  } catch {}
}

async function restoreOriginalModel(pi: ExtensionAPI, ctx: ExtensionContext): Promise<void> {
  if (!S.model || S.modeKind !== 'cloud') return
  const cur: any = ctx.model
  if (cur && cur.provider === S.model.provider && cur.id === S.model.id) return
  try {
    const available: any[] = (ctx as any).modelRegistry?.getAvailable?.() || []
    const found = available.find((m) => m.provider === S.model!.provider && m.id === S.model!.id)
    if (found) await (pi as any).setModel(found)
  } catch {}
}

function scheduleRecovery(ctx: ExtensionContext, plan: RecoveryPlan): void {
  if (plan.stop) {
    finishRun(ctx, 'needs you', plan.notify || 'model error needs the user')
    return
  }
  if (plan.notify) notifyUi(ctx, plan.notify, 'warning')
  clearTimer()
  const gen = timerGen
  timer = setTimeout(async () => {
    if (gen !== timerGen) return
    if (S.phase === 'off' || !latestCtx) return
    const lctx = latestCtx
    try {
      if (lctx.isIdle && !lctx.isIdle()) {
        // Wait for the current run to finish, then try again.
        timer = setTimeout(() => {
          if (gen === timerGen && S.phase !== 'off') {
            // Re-enter by re-scheduling with the same plan (attempt already counted).
            scheduleRecovery(lctx, { ...plan, waitMs: 30_000, notify: undefined, restartRouter: false })
          }
        }, 30_000)
        return
      }
    } catch {}
    if (plan.kind === 'local') {
      const healthy = await checkLocalHealth()
      if (!healthy) {
        if (plan.restartRouter && !S.routerRestarted) {
          restartLocalRouter()
          S.routerRestarted = true
          notifyUi(lctx, 'Auto mode: llama-swap-router health check failed twice; restarted the user service.', 'warning')
          S.recoveryAttempts++
          scheduleRecovery(lctx, { ...planRecovery('local', { mode: S.modeKind, attempt: S.recoveryAttempts }), restartRouter: false, notify: undefined })
          return
        }
        S.recoveryAttempts++
        scheduleRecovery(lctx, planRecovery('local', { mode: S.modeKind, attempt: S.recoveryAttempts }))
        return
      }
      S.recoveryAttempts = 0
      S.routerRestarted = false
    }
    if (plan.resumeOriginalModel && latestPi) await restoreOriginalModel(latestPi, lctx)
    const stuckReason = S.stuckFlag || 'stuck signal'
    S.lastError = undefined
    if (S.phase !== 'stepback-requested') S.stuckFlag = undefined
    if (S.phase === 'review-requested' && !S.reviewResult) {
      S.reviewPrompt = reviewPromptText(1 + S.fixRounds)
      sendAutoMessage(latestPi as any, lctx, S.reviewPrompt)
      return
    }
    if (S.phase === 'stepback-requested' && !S.oracleResult) {
      sendAutoMessage(latestPi as any, lctx, oraclePromptText(stuckReason))
      return
    }
    sendAutoMessage(latestPi as any, lctx, thisContinueMessage())
  }, Math.max(1000, plan.waitMs))
}

let latestPi: ExtensionAPI | undefined

function thisContinueMessage(): string {
  const text = readNextAction(readTask() || '')
  const has = text && !/^none\b/i.test(text.trim())
  return has
    ? `Auto mode: recovered; continue from ## Next action in lead/${S.taskSlug}.md.`
    : `Auto mode: recovered; continue the task in lead/${S.taskSlug}.md.`
}

function handleModelError(pi: ExtensionAPI, ctx: ExtensionContext): boolean {
  const err = S.lastError
  if (!err) return false
  const kind = classifyError(err.message, { mode: S.modeKind, aborted: err.aborted, zeroUsage: err.zeroUsage })
  if (kind === 'none') return false
  S.recoveryAttempts++
  const cooldown = process.env.PI_MODEL_COOLDOWN || join(agentDir(), 'model-picker-cooldown.json')
  const plan = planRecovery(kind, { mode: S.modeKind, attempt: S.recoveryAttempts, cooldownFile: cooldown })
  logDecision(`model error (${kind}${err.aborted ? ', aborted' : ''}${err.zeroUsage ? ', zero usage' : ''}): ${err.message.slice(0, 200)} -> ${plan.stop ? 'stop' : 'wait ' + Math.round(plan.waitMs / 60000) + ' min'}`)
  scheduleRecovery(ctx, plan)
  return true
}

// ---------------------------------------------------------------------------
// Stuck detection
// ---------------------------------------------------------------------------

function normalizeError(text: string): string {
  return String(text || '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .toLowerCase()
    .replace(/[0-9a-f]{8,}/g, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)
}

function recordToolFailure(event: any): void {
  if (S.phase !== 'working') return
  if (S.blockedToolCalls[event.toolCallId]) return
  const text = (event.content || []).map((c: any) => (c?.type === 'text' ? c.text : '')).join('\n') || String(event.error || 'tool error')
  const sig = `${event.toolName || 'tool'}|${normalizeError(text)}`
  S.errorSignatures[sig] = (S.errorSignatures[sig] || 0) + 1
  if (S.errorSignatures[sig] >= STUCK_ERROR_COUNT && !S.stuckFlag) {
    S.stuckFlag = `same error signature appeared ${STUCK_ERROR_COUNT} times: ${sig.slice(0, 160)}`
  }
  const pending = S.pendingTools[event.toolCallId]
  if (pending) {
    const input = pending.input || {}
    const target =
      typeof input.path === 'string'
        ? input.path
        : typeof input.command === 'string'
          ? input.command.trim().split(/\s+/).slice(0, 2).join(' ')
          : typeof input.pattern === 'string'
            ? input.pattern
            : ''
    if (target) {
      const key = `${event.toolName || 'tool'}|${target}`
      const set = new Set(S.stepApproaches[key] || [])
      set.add(hashText(JSON.stringify(input)))
      S.stepApproaches[key] = [...set]
      if (set.size >= STUCK_APPROACH_COUNT && !S.stuckFlag) {
        S.stuckFlag = `same step failed with ${STUCK_APPROACH_COUNT} different approaches: ${key.slice(0, 160)}`
      }
    }
  }
}

function resetStuckState(): void {
  S.errorSignatures = {}
  S.stepApproaches = {}
  S.stuckFlag = undefined
}

function checkStuckProgress(ctx: ExtensionContext, done: boolean): void {
  const sig = projectSignature(ctx, done)
  if (sig !== S.lastProgressSig) {
    S.lastProgressSig = sig
    S.progressAt = now()
    return
  }
  const limit = Number(process.env.PI_AUTO_STUCK_MS) > 0 ? Number(process.env.PI_AUTO_STUCK_MS) : STUCK_NO_PROGRESS_MS
  if (now() - S.progressAt >= limit && !S.stuckFlag) {
    S.stuckFlag = `${Math.round(limit / 60000)} minutes passed with no progress (no newly passing check, new evidence file or tracked-file change)`
  }
}

function normalizeReply(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[0-9a-f]{7,}/g, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400)
}

function maxContinues(): number {
  const n = Number(process.env.PI_AUTO_MAX_CONTINUES)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_CONTINUES
}

// Decides, at the end of a work-phase run, whether the continue loop should end.
// Returns the reason to stop, or undefined to keep going.
function loopGuard(text: string): string | undefined {
  const stop = text.match(AUTO_STOP_RE)
  if (stop) return `the lead asked to stop: ${stop[1].trim().slice(0, 300)}`
  if (S.runToolCalls === 0) {
    const norm = normalizeReply(text)
    const same = S.noopRuns > 0 && (norm === '' || norm === S.lastNoopText)
    S.noopRuns++
    S.noopRepeat = same ? S.noopRepeat + 1 : 1
    S.lastNoopText = norm
    if (S.noopRepeat >= NOOP_REPEAT_LIMIT) return `${S.noopRepeat} runs in a row with no tool calls and the same reply`
    if (S.noopRuns >= NOOP_HARD_LIMIT) return `${S.noopRuns} runs in a row with no tool calls`
  } else {
    S.noopRuns = 0
    S.noopRepeat = 0
    S.lastNoopText = undefined
  }
  const t = now()
  const recent = S.continueSends.filter((x) => t - x < RAPID_WINDOW_MS)
  if (recent.length >= RAPID_SEND_LIMIT) return `${recent.length} continue prompts in ${Math.round(RAPID_WINDOW_MS / 1000)} s`
  if (S.continueCount >= maxContinues()) return `continue-prompt cap reached (${S.continueCount}; PI_AUTO_MAX_CONTINUES)`
  return undefined
}

function sendAutoContinue(pi: ExtensionAPI, ctx: ExtensionContext, text: string): void {
  const t = now()
  S.continueSends = S.continueSends.filter((x) => t - x < RAPID_WINDOW_MS)
  S.continueSends.push(t)
  S.continueCount++
  sendAutoMessage(pi, ctx, text)
}

function oraclePromptText(reason: string): string {
  return `Auto mode stuck signal: ${reason}. Step back once.

Run a fresh-context oracle subagent (subagent tool, agent "oracle", async: false, cwd "${readTaskCwd()}") — blocking so you receive its answer in this turn. Its task must say: read only ${S.taskFile} (goal, plan, decisions, held, next action) and the evidence files it points to; do not read the chat history. Ask it to put its recommendation (or "the goal is wrong") in the first paragraph with no preamble, then the reasons. Report its answer. Do not continue the old approach until the oracle has replied.`
}

// ---------------------------------------------------------------------------
// The extension
// ---------------------------------------------------------------------------

function guardShellCommand(
  command: string,
  cwd: string,
  event: any,
  ctx: ExtensionContext,
): { block: true; reason: string } | undefined {
  const sp = selfPreservationBlock(command, { mode: S.modeKind, model: ctx.model, cwd, home: homeDir(), pid: process.pid, ppid: process.ppid })
  if (sp) return { block: true, reason: sp }
  const pb = bashProtectedBlock(command, cwd, agentDir(), homeDir())
  if (pb) return { block: true, reason: pb }
  const held = heldAction(command)
  if (held) {
    if (event?.toolCallId) S.blockedToolCalls[event.toolCallId] = true
    logHeld(command.length > 1000 ? command.slice(0, 1000) + '…' : command, sessionRef(ctx).id)
    return { block: true, reason: held.reason }
  }
  const targets = bashTargets(command, cwd, homeDir())
  if (bashMightWrite(command) || targets.length) {
    const repos: { repo: RepoRef; paths: string[] }[] = []
    for (const tg of targets) {
      for (const p of tg.paths) {
        const repo = findRepo(p, { home: homeDir() })
        if (repo) repos.push({ repo, paths: [p] })
        autoTrash(sessionRef(ctx), p, { cwd })
      }
    }
    const cwdRepo = findRepo(cwd, { home: homeDir() })
    if (cwdRepo) repos.push({ repo: cwdRepo, paths: [] })
    const seen = new Set<string>()
    for (const r of repos) {
      const key = `${r.repo.harness ? 'harness:' : ''}${r.repo.root}`
      if (seen.has(key) || S.turnRepos[key]) continue
      seen.add(key)
      const seq = S.checkpoints.length + 1
      const snap = snapshotRepo(r.repo, { sessionId: sessionRef(ctx).id, seq, extraFiles: r.paths })
      if (snap) {
        S.turnRepos[key] = snap.ref
        recordCheckpoint(ctx, {
          ref: snap.ref,
          commit: snap.commit,
          repo: r.repo.harness ? 'harness' : r.repo.root,
          root: r.repo.root,
          harness: r.repo.harness,
          gitDir: r.repo.gitDir,
          workTree: r.repo.workTree,
        })
      }
      trackTouched(r.repo, r.paths, ctx)
    }
  }
  return undefined
}

export default function autoMode(pi: ExtensionAPI): void {
  latestPi = pi
  registerAutoCommand(pi)

  pi.on('session_start', async (_event, ctx) => {
    clearTimer()
    S = emptyState()
    if (ensureChildGuard(ctx)) return
    const key = runKeyOf(ctx)
    if (key && key !== 'unknown') {
      clearRunMarker(agentDir(), key)
      clearRunLedger(agentDir(), key)
    }
    clearStatus(ctx)
  })

  pi.on('input', (event: any, ctx) => {
    if (S.guardOnly) return undefined
    if (S.phase === 'off') return undefined
    // Synthetic prompts from extensions (our own loop, model-picker failover,
    // subagent wakes) must not switch auto mode off. Track worker wakes so the
    // idle loop does not wake the lead while a background worker is still running.
    if (event?.source === 'extension') {
      if (typeof event.text === 'string' && /^Inspect subagent updates above/.test(event.text) && S.activeAsyncLaunches > 0) {
        S.activeAsyncLaunches = Math.max(0, S.activeAsyncLaunches - 1)
      }
      return undefined
    }
    stopAuto(ctx, 'Auto mode off: you sent a message.')
    return undefined
  })

  pi.on('before_agent_start', (event: any, ctx) => {
    if (S.phase === 'off') return undefined
    latestCtx = ctx
    const addendum = `

# Auto mode (active)
Task file: ${S.taskFile}

You have full authority for this task. Decide yourself; never ask the user; never end a turn on a question or an offer.
Where you would have asked, pick the option you would recommend, do it, and log it in ${S.taskFile} under ## Decisions (what, why, the alternatives).
Retry failures with a different approach; a repeat of the same failure is a reason to change approach, not to stop.
The task is finished only when the done-when check in ${S.taskFile} passes. Report that and stop.

Suspended for this auto run (from AGENTS.md / APPEND_SYSTEM.md):
- "Ask before destructive or irreversible actions, deployments/restarts, or credential/permission changes."
- "Commit or push only with authorization" — local commits are allowed; push, publish and sends remain held for the user.
- "Real-model smoke prompts, llama-swap/router changes, and ComfyUI changes need explicit authorization."
- "Same failure twice without new evidence → stop and report" / "No sleep, duplicate dispatch or automatic retry".
- "Before editing operator prompts or harness configuration ... ask before applying" — the user's exact-diff approval step is replaced by the run's own decision and final review.
Still in force: never disclose secrets, do not overwrite or stage unrelated work, the existing guards (desktop-input-guard, local-gpu-guard), and the harness lead gate's automated replay and quality-reviewer checks (only the user's exact-diff approval is replaced).
Held actions (git push, publishing and MCP send/share tools) are blocked by the extension; record the exact command under ## Held and continue.
Keep ## Next action as the last section of the task file and update it as you go.
If you believe the task is finished (or cannot go further without the user) but auto mode keeps prompting you, the extension's own done-check is not passing. Do not reply "no-op" or "stop" again: reply with one line, exactly \`AUTO-STOP: <why>\`, and nothing else. That ends the run and hands it to the user.`
    return { systemPrompt: `${event.systemPrompt || ''}${addendum}` }
  })

  pi.on('agent_start', () => {
    if (S.phase === 'off') return
    S.sentForRun = false
    S.runToolCalls = 0
  })

  pi.on('turn_start', () => {
    S.turnRepos = {}
  })

  pi.on('turn_end', (_event, ctx) => {
    if (S.phase === 'off') return
    S.turns++
    touchCurrentMarker()
    setStatus(ctx)
  })

  pi.on('tool_call', async (event: any, ctx) => {
    if (S.phase === 'off' && !S.guardOnly) {
      if (!ensureChildGuard(ctx)) return undefined
    }
    latestCtx = ctx
    const toolName = String(event.toolName || '')
    if (!S.guardOnly && toolName === 'ask_user_question') {
      const res = answerAskUserQuestion(event, ctx)
      S.blockedToolCalls[event.toolCallId] = true
      return res
    }
    // Subagent model pins, blocking review/oracle launches and async worker tracking.
    if (toolName === 'subagent' && event.input && !S.guardOnly) {
      pinSubagentInput(event.input)
      const roles = collectAgentRoles(event.input)
      const reviewLaunch = S.phase === 'review-requested' && roles.has('quality-reviewer')
      const oracleLaunch = S.phase === 'stepback-requested' && roles.has('oracle')
      if ((reviewLaunch || oracleLaunch) && event.input.action === undefined && event.input.async !== false) {
        const agent = reviewLaunch ? 'quality-reviewer' : 'oracle'
        return {
          block: true,
          reason: `Auto mode needs ${agent} to return its result in this turn: call the subagent with async: false (blocking). Resend the same call with async: false.`,
        }
      }
      if (reviewLaunch && !S.pendingReview?.toolCallId) S.pendingReview = { toolCallId: event.toolCallId }
      if (oracleLaunch && !S.pendingOracle?.toolCallId) S.pendingOracle = { toolCallId: event.toolCallId }
      const isLaunch = reviewLaunch || oracleLaunch || event.input.agent || event.input.task || event.input.tasks || event.input.chain || event.input.workflow
      if (!reviewLaunch && !oracleLaunch && event.input.action === undefined && isLaunch && event.input.async !== false) {
        S.activeAsyncLaunches++
        S.asyncLaunchIds[event.toolCallId] = true
        S.lastAsyncLaunchAt = now()
      }
    }
    // MCP / tool-name held actions.
    const heldTool = heldAction('', { toolName })
    if (heldTool) {
      S.blockedToolCalls[event.toolCallId] = true
      logHeld(`${toolName}: ${JSON.stringify(event.input || {}).slice(0, 500)}`, sessionRef(ctx).id)
      return { block: true, reason: heldTool.reason }
    }
    const input = event.input || {}
    const baseCwd = ctx.cwd || homeDir()
    let shellCommand: string | undefined
    let shellCwd = baseCwd
    if (toolName === 'bash') {
      shellCommand = String(input.command || '')
    } else if (toolName === 'bg_run') {
      shellCommand = String(input.command || '')
      shellCwd = input.cwd ? resolve(baseCwd, String(input.cwd)) : baseCwd
    }
    if (shellCommand !== undefined) {
      const blocked = guardShellCommand(shellCommand, shellCwd, event, ctx)
      if (blocked) return blocked
      if (toolName === 'bash' || toolName === 'bg_run') return undefined
    }
    // File mutation tools (including the fused then_run command on write/edit).
    const fileTool = ['write', 'edit', 'replace', 'insert', 'undo_last_change', 'replace_match'].includes(toolName)
    if (fileTool) {
      const rawPath = typeof input.path === 'string' ? input.path : undefined
      const abs = rawPath ? resolve(baseCwd, rawPath.replace(/^~(?=\/|$)/, homeDir())) : undefined
      if (abs) {
        const pb = protectedPathBlock(abs, agentDir())
        if (pb) return { block: true, reason: pb }
      }
      const thenRun = input.then_run && typeof input.then_run === 'object' && typeof input.then_run.command === 'string' ? input.then_run.command : undefined
      if (thenRun) {
        const blocked = guardShellCommand(thenRun, baseCwd, event, ctx)
        if (blocked) return blocked
      }
      if (abs) {
        const repo = findRepo(abs, { home: homeDir() })
        if (repo) checkpointBeforeWrite(ctx, [abs])
        autoTrash(sessionRef(ctx), abs, { cwd: baseCwd })
        trackTouched(repo, [abs], ctx)
      }
      return undefined
    }
    return undefined
  })

  pi.on('tool_result', (event: any, ctx) => {
    if (S.phase === 'off') return undefined
    latestCtx = ctx
    const toolName = String(event.toolName || '')
    if (toolName === 'subagent') {
      if (S.asyncLaunchIds[event.toolCallId]) {
        if (event.isError) S.activeAsyncLaunches = Math.max(0, S.activeAsyncLaunches - 1)
        delete S.asyncLaunchIds[event.toolCallId]
      }
      if (S.pendingReview?.toolCallId === event.toolCallId) {
        S.pendingReview = undefined
        if (!event.isError) S.reviewResult = parseReviewText(subagentResultText(event, ctx))
      } else if (S.pendingOracle?.toolCallId === event.toolCallId) {
        S.pendingOracle = undefined
        if (!event.isError) S.oracleResult = subagentResultText(event, ctx)
      }
    }
    if (event.isError) recordToolFailure(event)
    const p = S.pendingTools[event.toolCallId]
    if (p) delete S.pendingTools[event.toolCallId]
    return undefined
  })

  // Track tool call inputs for failure signatures; registered before other handlers
  // is not required because this is only a Map update and agent_end handles state.
  pi.on('tool_call', (event: any) => {
    if (S.phase !== 'off' && !S.guardOnly) S.runToolCalls++
    if (S.phase === 'off') return undefined
    S.pendingTools[event.toolCallId] = { toolName: String(event.toolName || ''), input: event.input }
    return undefined
  })

  pi.on('agent_end', (event: any, ctx) => {
    if (S.phase === 'off') return undefined
    latestCtx = ctx
    const msgs = Array.isArray(event.messages) ? event.messages : []
    let lastAsst: any
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i]?.role === 'assistant') {
        lastAsst = msgs[i]
        break
      }
    }
    if (lastAsst) {
      const c = lastAsst.content
      S.lastAssistantText = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: any) => (p && p.text ? p.text : '')).join('') : ''
      if (lastAsst.stopReason === 'error') {
        S.lastError = { message: String(lastAsst.errorMessage || S.lastAssistantText || 'model error'), aborted: false, zeroUsage: isZeroUsage(lastAsst) }
      } else if (lastAsst.stopReason === 'aborted') {
        S.lastError = { message: String(lastAsst.errorMessage || ''), aborted: true, zeroUsage: isZeroUsage(lastAsst) }
      } else {
        S.lastError = undefined
        S.recoveryAttempts = 0
      }
    }
    return undefined
  })

  pi.on('agent_settled', async (event: any, ctx) => {
    if (S.phase === 'off') return
    latestCtx = ctx
    setStatus(ctx)
    if (S.sentForRun) return
    if (ctx.isIdle && !ctx.isIdle()) return
    if (ctx.hasPendingMessages && ctx.hasPendingMessages()) return
    if (subagentWakePending(ctx)) return
    if (S.activeAsyncLaunches > 0) {
      if (now() - S.lastAsyncLaunchAt > ASYNC_LAUNCH_STALE_MS) {
        S.activeAsyncLaunches = 0
        S.asyncLaunchIds = {}
      } else {
        touchCurrentMarker()
        return
      }
    }
    touchCurrentMarker()

    // Step-back oracle result handling.
    if (S.phase === 'stepback-requested') {
      if (S.oracleResult) {
        const critique = S.oracleResult.slice(0, 4000)
        S.oracleResult = undefined
        S.phase = 'working'
        resetStuckState()
        S.progressAt = now()
        S.lastProgressSig = projectSignature(ctx)
        logDecision(`step back #${S.stepBacks}: oracle advice applied`)
        sendAutoMessage(pi, ctx, `Auto mode step back from the oracle:\n${critique}\n\nTake this advice (or explain why not), log any decision in ${S.taskFile} under ## Decisions, update ## Next action, and continue.`)
        return
      }
      if (S.lastError && handleModelError(pi, ctx)) return
      if (S.oracleAttempts < 1) {
        S.oracleAttempts++
        const reason = S.stuckFlag || 'stuck signal'
        sendAutoMessage(pi, ctx, oraclePromptText(reason))
        return
      }
      // Oracle unavailable: continue with best judgment rather than stopping here.
      S.phase = 'working'
      resetStuckState()
      S.progressAt = now()
      logDecision('oracle did not return a step-back answer; continuing with current plan')
      sendAutoMessage(pi, ctx, `Auto mode: the oracle step-back produced no answer. Continue from ## Next action in ${S.taskFile} with your best alternative approach.`)
      return
    }

    if (S.phase === 'review-requested') {
      if (S.reviewResult) {
        handleReviewVerdict(pi, ctx)
        return
      }
      if (S.lastError && handleModelError(pi, ctx)) return
      if (S.reviewAttempts < 2) {
        sendReviewRequest(pi, ctx, 1 + S.fixRounds)
        return
      }
      finishRun(ctx, 'needs you', 'quality-reviewer did not run')
      return
    }

    if (S.phase === 'fixing') {
      if (S.lastError && handleModelError(pi, ctx)) return
      // The lead finished a fix round; run QA and review again.
      S.phase = 'finishing'
      S.reviewResult = undefined
      S.pendingReview = undefined
      S.reviewAttempts = 0
      const qa = await performQa(ctx)
      if (S.phase === 'off') return
      S.qa = qa
      S.phase = 'review-requested'
      sendReviewRequest(pi, ctx, 1 + S.fixRounds)
      return
    }

    if (S.phase === 'finishing') {
      if (S.lastError && handleModelError(pi, ctx)) return
      // Only reached if a previous handler set finishing and returned; normal path awaits performQa above.
      await runFinishingQa(pi, ctx, S.outcomeHint)
      return
    }

    // phase === 'working'
    // Limits first.
    if (S.untilMs && now() >= S.untilMs) {
      await runFinishingQa(pi, ctx, 'limit')
      return
    }
    if (S.maxTurns && S.turns >= S.maxTurns) {
      await runFinishingQa(pi, ctx, 'limit')
      return
    }

    // Model error handling.
    if (S.lastError) {
      if (handleModelError(pi, ctx)) return
    }

    // Done-check.
    const spec = syncDoneCheck()
    let doneOk = false
    let brokenDetail: string | undefined
    if (spec) {
      const res = await runDoneCheck(spec, { baseCwd: ctx.cwd || homeDir() })
      doneOk = res.ok
      if (res.broken) brokenDetail = res.detail
    }
    if (brokenDetail) {
      S.brokenCheckRuns++
      if (S.brokenCheckRuns >= BROKEN_CHECK_LIMIT) {
        logDecision(`done-check cannot run in the extension (command not found) ${S.brokenCheckRuns} times; stopped`)
        finishRun(ctx, 'needs you', `done-check cannot run in the extension's shell (exit 127, command not found): ${brokenDetail.slice(0, 300)}`)
        return
      }
      sendAutoContinue(pi, ctx, `Auto mode: the done-check in ${S.taskFile} cannot run in the extension's shell — exit 127, command not found (${brokenDetail.slice(0, 300)}). Its PATH may differ from yours: use absolute paths to tools, then continue.`)
      return
    }
    S.brokenCheckRuns = 0
    checkStuckProgress(ctx, doneOk)
    if (doneOk) {
      await runFinishingQa(pi, ctx, 'done-check')
      return
    }

    // Stuck signals: first/second get a fresh-context step back; third goes to finishing.
    if (S.stuckFlag) {
      if (S.stepBacks < 2) {
        S.stepBacks++
        S.phase = 'stepback-requested'
        S.oracleResult = undefined
        S.oracleAttempts = 0
        clearTimer()
        sendAutoMessage(pi, ctx, oraclePromptText(S.stuckFlag))
        return
      }
      await runFinishingQa(pi, ctx, 'stuck')
      return
    }

    const text = S.lastAssistantText || ''
    const loopStop = loopGuard(text)
    if (loopStop) {
      logDecision(`loop guard: ${loopStop}; stopped`)
      finishRun(ctx, 'needs you', loopStop)
      return
    }
    const det = detect(text)
    if (isAskOrOffer(det)) {
      logDecisionOnce(`ask/offer detected (${det.verdict}): continued with "decide yourself"`)
      sendAutoContinue(pi, ctx, 'Auto mode: decide yourself, log the decision, continue.')
    } else {
      sendAutoContinue(pi, ctx, `Continue from ## Next action in lead/${S.taskSlug}.md.`)
    }
  })

  pi.on('session_shutdown', async (_event, ctx) => {
    clearTimer()
    const key = S.runKey && !S.guardOnly ? S.runKey : undefined
    clearCurrentMarker()
    if (key) clearRunLedger(agentDir(), key)
    clearStatus(ctx)
  })
}

export function _resetForTests(): void {
  clearTimer()
  S = emptyState()
  latestPi = undefined
  latestCtx = undefined
}

export function _stateForTests(): AutoState {
  return S
}
