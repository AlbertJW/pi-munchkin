/// <reference path="../npm/node_modules/@types/node/index.d.ts" />

// delegation-nudge: keep direct work out of the Lead's context so it can plan and decide.
//
// PI_LEAD_GATE=1 enables the Lead gate for every model. It permits orchestration, reads in
// artifact and notes roots, and edits in the Lead notes root. PI_LEAD_GATE_READS sets the
// budget for other or unresolved reads (default 3). /direct pauses the gate through the next
// user prompt. The gate is not a sandbox. Neither the gate nor the notes run in subagent children.
//
// The old notes report tool counts (only when the gate is off), output volume and context size.
// PI_ORCH_PROVIDERS selects providers for the notes (default: claude-bridge). PI_ORCH_NUDGE=0
// disables the notes. Thresholds: PI_ORCH_NUDGE_EVERY, PI_ORCH_VOLUME_STEP,
// PI_ORCH_CONTEXT_START, PI_ORCH_CONTEXT_STEP.
// Only interactive or RPC input resets the gate's read budget. The old notes
// reset for all user messages that start a run, including idle subagent wakes.

import type { ExtensionAPI, ExtensionContext, InputEvent } from '../npm/node_modules/@earendil-works/pi-coding-agent/dist/index.js'
import { resolveReadPath } from '../npm/node_modules/@earendil-works/pi-coding-agent/dist/core/tools/path-utils.js'
import { normalizePath } from '../npm/node_modules/@earendil-works/pi-coding-agent/dist/utils/paths.js'
import { appendFileSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const PROVIDERS = new Set(
  String(process.env.PI_ORCH_PROVIDERS || 'claude-bridge').split(',').map((s) => s.trim()).filter(Boolean),
)
const NUDGE_EVERY = Number(process.env.PI_ORCH_NUDGE_EVERY || 6)
const CONTEXT_START = Number(process.env.PI_ORCH_CONTEXT_START || 80_000)
const CONTEXT_STEP = Number(process.env.PI_ORCH_CONTEXT_STEP || 40_000)
// Output volume read into the main context since the user's last message (characters, ~4 per token).
const VOLUME_STEP = Number(process.env.PI_ORCH_VOLUME_STEP || 20_000)

// Tools that are orchestration, not work: they never count.
const EXEMPT = new Set([
  'subagent', 'subagents_enable', 'subagent_status', 'ask_user_question', 'todo', 'recall',
  'obs_recall', 'bg_status', 'bg_kill', 'bg_wait', 'contact_supervisor',
])

const GATE_EXEMPT = new Set([
  'subagent', 'subagents_enable', 'subagent_supervisor', 'contact_supervisor',
  'ask_user_question', 'todo', 'recall', 'obs_recall', 'bg_status',
])
const READ_TOOLS = new Set(['read', 'grep', 'find', 'ls'])
const WRITE_TOOLS = new Set(['write', 'edit', 'replace', 'insert', 'undo_last_change', 'replace_match'])

type GateMode = 'off' | 'gated' | 'direct-armed' | 'direct-pending'
type GateState = { mode: GateMode; readsUsed: number }
type GateRoots = { lead: string; readOnly: readonly string[]; research: string }
type GatePaths = { cwd: string; home: string; roots: GateRoots }
type GateOptions = GatePaths & { readBudget: number }
type GateDecision = { allow: true; debit: 0 | 1; reason: undefined } | { allow: false; debit: 0; reason: string }

export function isRealPrompt(source: InputEvent['source']): boolean {
  return source === 'interactive' || source === 'rpc'
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

function hasParentSegment(path: string): boolean {
  return path.split(process.platform === 'win32' ? /[/\\]/ : '/').includes('..')
}

function resolveGatePath(raw: string, cwd: string, home: string): string | undefined {
  if (!raw || hasParentSegment(raw)) return undefined
  let expanded = raw
  if (raw === '~') expanded = home
  else if (raw.startsWith('~/')) expanded = home + raw.slice(1)
  let path = resolve(cwd, expanded)
  const missing: string[] = []
  while (true) {
    try {
      const real = realpathSync.native(path)
      if (!missing.length) return real
      return statSync(real).isDirectory() ? join(real, ...missing) : undefined
    } catch (error) {
      if (!isMissing(error)) return undefined
      try {
        // Do not treat a dangling symlink as a new file inside an allowed root.
        lstatSync(path)
        return undefined
      } catch (error) {
        if (!isMissing(error)) return undefined
      }
      const parent = dirname(path)
      if (parent === path) return undefined
      missing.unshift(basename(path))
      path = parent
    }
  }
}

function isWithin(path: string, root: string): boolean {
  const suffix = relative(root, path)
  return suffix !== '..' && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
}

function resolveToolPath(raw: string, cwd: string, home: string, readFallbacks: boolean): string | undefined {
  try {
    // URL parsing removes dot segments, so check the URL spelling before Pi decodes it.
    const url = raw.startsWith('@') ? raw.slice(1) : raw
    if (url.startsWith('file://') && hasParentSegment(decodeURIComponent(url.split(/[?#]/, 1)[0]).replaceAll('\\', '/'))) return undefined
    const normalized = normalizePath(raw, { normalizeUnicodeSpaces: true, stripAtPrefix: true, expandTilde: false })
    if (hasParentSegment(normalized)) return undefined
    const rawPath = resolveGatePath(raw, cwd, home)
    const toolPath = resolveGatePath(normalized, cwd, home)
    if (!rawPath || rawPath !== toolPath) return undefined
    if (readFallbacks) {
      const effectiveInput = home !== homedir() && (normalized === '~' || normalized.startsWith('~/'))
        ? home + normalized.slice(1) : raw
      const readPath = resolveReadPath(effectiveInput, cwd)
      if (resolveGatePath(readPath, cwd, home) !== rawPath) return undefined
    }
    return rawPath
  } catch { return undefined }
}

export function isAllowedGatePath(raw: unknown, access: 'read' | 'write', opts: GatePaths, readFallbacks = false): boolean {
  if (typeof raw !== 'string' || !raw.length) return false
  const { cwd, home, roots } = opts
  const path = resolveToolPath(raw, cwd, home, readFallbacks)
  if (!path) return false
  const allowed = access === 'read' ? [roots.lead, ...roots.readOnly] : [roots.lead]
  if (allowed.some((root) => {
    const realRoot = resolveGatePath(root, cwd, home)
    return realRoot !== undefined && isWithin(path, realRoot)
  })) return true
  if (access === 'write') return false
  const research = resolveGatePath(roots.research, cwd, home)
  if (!research) return false
  // Walk the canonical ancestors, not the research tree. A scratch root must be a directory.
  for (let dir = path; dir !== research && isWithin(dir, research); dir = dirname(dir)) {
    if (basename(dir) !== 'scratch') continue
    try {
      if (statSync(dir).isDirectory()) return true
    } catch { /* No scratch directory at this path. */ }
  }
  return false
}

function blockCall(tool: string, why: string): GateDecision {
  return {
    allow: false,
    debit: 0,
    reason: `The Lead gate blocked \`${tool}\`. ${why}\n` +
      'Give the work to a subagent:\n- `scout` for reads\n- `worker` for edits, builds and tests\n- `researcher` for the web\n' +
      'Include all 7 parts of the brief from `APPEND_SYSTEM.md`. Name an output file.\n' +
      'The user can type `/direct` to permit direct work for one prompt.',
  }
}

export function decideGateCall(tool: string, input: { path?: unknown }, state: GateState, opts: GateOptions): GateDecision {
  if (state.mode !== 'gated' || GATE_EXEMPT.has(tool)) return { allow: true, debit: 0, reason: undefined }
  if (READ_TOOLS.has(tool)) {
    if (isAllowedGatePath(input.path, 'read', opts, tool === 'read')) return { allow: true, debit: 0, reason: undefined }
    if (state.readsUsed < opts.readBudget) return { allow: true, debit: 1, reason: undefined }
    return blockCall(tool, 'No calls remain in the read budget. This tool needs a path in a permitted root.')
  }
  if (WRITE_TOOLS.has(tool)) {
    if (isAllowedGatePath(input.path, 'write', opts)) return { allow: true, debit: 0, reason: undefined }
    return blockCall(tool, 'This tool needs a path in `~/.pi/agent/lead/`.')
  }
  return blockCall(tool, 'The Lead gate does not permit this tool.')
}

function recordGateSession(agentDir: string, ctx: ExtensionContext, enabled: boolean, selectedModel = ctx.model): void {
  try {
    const file = ctx.sessionManager.getSessionFile()
    if (!file) return
    const log = join(agentDir, 'lead', 'gate-sessions.log')
    let modelId = selectedModel ? `${selectedModel.provider}/${selectedModel.id}` : undefined
    let crew: string
    if (enabled) {
      if (!modelId) return
      // pi-subagents copies the profile into settings.json but does not save its name.
      let worker = modelId
      try {
        const { subagents } = JSON.parse(readFileSync(join(agentDir, 'settings.json'), 'utf8'))
        worker = subagents?.agentOverrides?.worker?.model ?? subagents?.defaultModel ?? modelId
      } catch { /* Without settings the Crew uses the Lead model. */ }
      crew = `worker=${worker}`
    } else {
      const prior = readFileSync(log, 'utf8').split(/\r?\n/).findLast((line) => {
        const fields = line.split('\t')
        return fields.length === 4 && fields[1] === file && fields.every(Boolean)
      })
      if (!prior) return
      modelId ??= prior.split('\t')[2]
      crew = 'gate=off'
    }
    appendFileSync(log, `${new Date().toISOString()}\t${file}\t${modelId}\t${crew}\n`)
  } catch { /* The marker must not interrupt a session. */ }
}

export function shouldNudgeCalls(count: number, every = NUDGE_EVERY): boolean {
  return every > 0 && count > 0 && count % every === 0
}

// Returns the threshold just crossed, or null. `lastBand` is the highest band already reported.
export function contextBand(tokens: number, start = CONTEXT_START, step = CONTEXT_STEP): number {
  if (!(tokens >= start)) return -1
  return Math.floor((tokens - start) / step)
}

export function volumeNote(chars: number): string {
  const k = Math.round(chars / 4000)
  return (
    `\n\n[orchestrator] Since the last message of the user, you put about ${k}k tokens of raw tool output into the ` +
    `main context. A scout must read many files or long logs. Give a brief to a scout (or a worker). Tell it to read ` +
    `them and to return the important points with file:line references. Then read only those lines.`
  )
}

export function textLength(content: any[]): number {
  let n = 0
  for (const part of content || []) if (part && typeof part.text === 'string') n += part.text.length
  return n
}

export function callNote(count: number): string {
  return (
    `\n\n[orchestrator] You made ${count} direct tool calls since the last message of the user. You are the ` +
    `orchestrator. If the rest of this step needs more reads, builds, tests or debug work, give it to a subagent: ` +
    `scout for research in files, worker for edits, builds and tests, researcher for the web. Give a brief and an ` +
    `output contract that uses a file. Keep this context for decisions. Continue directly only for one or two more calls.`
  )
}

export function contextNote(tokens: number): string {
  const k = Math.round(tokens / 1000)
  return (
    `\n\n[orchestrator] The context is about ${k}k tokens. Pi sends all that you read now again in each turn, and ` +
    `compaction makes it unclear. Give the remaining work to subagents. Write the decisions and open items to the ` +
    `notes file of the task. At the next milestone that you examined, suggest /blackhole to the user.`
  )
}

function nudgeActive(ctx: ExtensionContext): boolean {
  if (process.env.PI_ORCH_NUDGE === '0') return false
  if (process.env.PI_SUBAGENT_CHILD === '1') return false
  const provider = ctx.model?.provider
  return Boolean(provider && PROVIDERS.has(provider))
}

export default function (pi: ExtensionAPI) {
  const enabled = process.env.PI_LEAD_GATE === '1' && process.env.PI_SUBAGENT_CHILD !== '1'
  const gate: GateState = { mode: enabled ? 'gated' : 'off', readsUsed: 0 }
  const configuredBudget = Number(process.env.PI_LEAD_GATE_READS?.trim() || 3)
  const readBudget = Number.isSafeInteger(configuredBudget) && configuredBudget >= 0 ? configuredBudget : 3
  const home = homedir()
  const agentDir = join(home, '.pi', 'agent')
  const roots: GateRoots = {
    lead: join(agentDir, 'lead'),
    readOnly: [join(agentDir, 'sessions', '--home-user--', 'subagent-artifacts'), '/tmp/pi-subagents-uid-1000'],
    research: join(agentDir, 'research'),
  }
  let calls = 0
  let band = -1
  let chars = 0
  let volBand = 0

  const resetNotes = () => { calls = 0; chars = 0; volBand = 0 }
  pi.on('session_start', (_event, ctx) => {
    resetNotes()
    band = -1
    gate.readsUsed = 0
    gate.mode = enabled ? 'gated' : 'off'
    recordGateSession(agentDir, ctx, enabled)
  })
  pi.on('model_select', (event, ctx) => {
    if (enabled) recordGateSession(agentDir, ctx, true, event.model)
  })
  pi.on('input', ({ source }) => {
    if (!enabled || !isRealPrompt(source)) return
    gate.readsUsed = 0
    if (gate.mode === 'direct-armed') gate.mode = 'direct-pending'
    else if (gate.mode === 'direct-pending') gate.mode = 'gated'
  })
  pi.on('before_agent_start', (event) => {
    if (event.messageType === 'user') resetNotes()
  })
  pi.on('agent_end', () => {
    if (gate.mode === 'direct-pending') gate.mode = 'gated'
  })
  pi.registerCommand('direct', {
    description: 'Permit direct work through the next user prompt',
    handler: async (_args, ctx) => {
      if (gate.mode !== 'gated') {
        ctx.ui.notify('The Lead gate is off.', 'info')
        return
      }
      gate.mode = 'direct-armed'
      ctx.ui.notify('The Lead gate is off until the end of the next user prompt.', 'info')
    },
  })
  pi.on('tool_call', (event, ctx) => {
    if (gate.mode !== 'gated') return
    const decision = decideGateCall(event.toolName, event.input as { path?: unknown }, gate, { cwd: ctx.cwd, home, roots, readBudget })
    gate.readsUsed += decision.debit
    if (!decision.allow) return { block: true, reason: decision.reason }
  })

  pi.on('tool_result', (event, ctx) => {
    if (!nudgeActive(ctx) || EXEMPT.has(event.toolName)) return undefined
    calls += 1
    let note = ''
    if (gate.mode !== 'gated' && shouldNudgeCalls(calls)) note += callNote(calls)
    chars += textLength(event.content)
    if (VOLUME_STEP > 0 && Math.floor(chars / VOLUME_STEP) > volBand) {
      volBand = Math.floor(chars / VOLUME_STEP)
      note += volumeNote(chars)
    }
    let tokens: number | null = null
    try { tokens = ctx.getContextUsage?.()?.tokens ?? null } catch { tokens = null }
    if (tokens != null) {
      const b = contextBand(tokens)
      if (b < band) band = b // context shrank (compaction): re-arm
      if (b >= 0 && b > band) { band = b; note += contextNote(tokens) }
    }
    if (!note) return undefined
    return {
      content: [...(event.content || []), { type: 'text', text: note }],
      ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
    }
  })
}
