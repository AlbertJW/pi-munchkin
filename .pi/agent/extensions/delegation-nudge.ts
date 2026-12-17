/// <reference path="../npm/node_modules/@types/node/index.d.ts" />

// delegation-nudge: keep direct work out of the Lead's context so it can plan and decide.
//
// The Lead gate is ON by default for every model (2026-12-08); PI_LEAD_GATE=0 disables it. It permits orchestration, reads in
// artifact and notes roots, and edits in the Lead notes root. A pathless anchored edit reuses the
// last lead note the Lead read or wrote. PI_LEAD_GATE_READS sets the budget for other or unresolved
// reads (default 5). /direct pauses the gate through the next user prompt. The gate is not a sandbox.
// Neither the gate nor the notes run in subagent children. Foreground worker calls are refused
// because Pi foreground children do not load the parent's extensions.
//
// The old notes report tool counts (only when the gate is off), output volume and context size.
// PI_ORCH_PROVIDERS selects providers for the notes (default `*` = every provider; 2026-12-08: local
// Qwen skipped delegation entirely while the notes were claude-bridge only). PI_ORCH_NUDGE=0
// disables the notes. Thresholds: PI_ORCH_NUDGE_EVERY, PI_ORCH_VOLUME_STEP,
// PI_ORCH_CONTEXT_START, PI_ORCH_CONTEXT_STEP.
// Image files (png/jpg/webp/gif) under /tmp are free Lead reads, so it can check visual-qa crops.
// A subagent call with a misnamed deadline (`timeout`, `deadline`, …) is refused in every session,
// gated or not: pi-subagents drops unknown top-level fields, so the run would get the default.
// Only interactive or RPC prompts that start a run reset the gate's read budget. The old notes
// reset for all user messages that start a run, including idle subagent wakes.

import type { ExtensionAPI, ExtensionContext, InputEvent } from '@earendil-works/pi-coding-agent'
import { execFile } from 'node:child_process'
import { isDeepStrictEqual, promisify } from 'node:util'
import { appendFileSync, existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROVIDERS = new Set(
  String(process.env.PI_ORCH_PROVIDERS || '*').split(',').map((s) => s.trim()).filter(Boolean),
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
  // pi-plan-mode and pi-blackhole memory tools: planning and notes, no file or shell access.
  'plan_mode_question', 'plan_mode_complete', 'record_observations', 'record_reflections', 'drop_observations',
])
const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i
const READ_TOOLS = new Set(['read', 'grep', 'find', 'ls'])
const WRITE_TOOLS = new Set(['write', 'edit', 'replace', 'insert', 'undo_last_change', 'replace_match'])
const PATHLESS_LEAD_EDIT_TOOLS = new Set(['edit', 'replace', 'insert', 'undo_last_change', 'replace_match'])
const DEFAULT_READ_BUDGET = 5
const ACCEPTANCE_KEYS = new Set([
  'level', 'report', 'preserveStagedIndex', 'criteria', 'evidence', 'verify', 'review', 'stopRules', 'reason',
])
// Internal tool that carries the prepareLoadout hook; never declared to the model.
const LOADOUT_TOOL = 'lead_loadout_hook'
const LOADER_TOOLS = new Set(['web_enable', 'tool_search'])

type GateMode = 'off' | 'gated' | 'direct-armed' | 'direct-pending'
const gateApplies = (mode: GateMode) => mode === 'gated' || mode === 'direct-armed'
type GateState = { mode: GateMode; readsUsed: number; leadPath?: string }
type GateRoots = { lead: string; readOnly: readonly string[]; research: string; sessions?: string; images?: readonly string[] }
type GatePaths = { cwd: string; home: string; roots: GateRoots }
type GateOptions = GatePaths & { readBudget: number }
type GateDecision = { allow: true; debit: 0 | 1; reason: undefined } | { allow: false; debit: 0; reason: string }

// pi-subagents accepts these deadline fields; any other deadline-like top-level key is silently dropped.
const SUBAGENT_DEADLINE_FIELDS = new Set(['timeoutMs', 'maxRuntimeMs', 'toolTimeoutMs', 'checkpointBeforeDeadlineMs'])
const DEADLINE_LIKE = /^(timeout|time_?limit|deadline|max_?run_?time|runtime|duration|max_?duration)/i

// Lead calls wrote `timeout: 5400` (bash and then_run take seconds as `timeout`); pi-subagents ignored it
// and applied the config default. Refuse instead, with the exact field to use.
export function checkSubagentDeadline(input: Record<string, unknown>): string | undefined {
  const bad = Object.keys(input ?? {}).filter((key) => DEADLINE_LIKE.test(key) && !SUBAGENT_DEADLINE_FIELDS.has(key))
  if (!bad.length) return undefined
  const value = input[bad[0]]
  const example = typeof value === 'number' && Number.isFinite(value) && value > 0
    ? ` If ${value} = seconds → \`timeoutMs: ${Math.round(value * 1000)}\` (${Math.round(value / 60)} min).`
    : ' Example: `timeoutMs: 5400000` = 90 min.'
  return `subagent: \`${bad.join('`, `')}\` = not a subagent field → silently dropped → run gets config default. ` +
    `Deadline = \`timeoutMs\` in milliseconds (top level or in \`options\`).${example} Nothing started → resend the call.`
}

// Foreground children do not load the parent's ambient extensions, so a worker cannot use its
// replace/insert tools. Async is the normal path (asyncByDefault is true); refuse the explicit
// foreground form before it fails at launch.
export function checkForegroundWorker(input: Record<string, unknown>): string | undefined {
  if (input.action !== undefined || input.async !== false) return undefined
  if (input.agent !== 'worker') return undefined
  return 'subagent worker cannot run in the foreground: foreground children do not load the parent extensions and lack replace/insert. ' +
    'Use async: true (or omit async) and consume the result through subagent updates. Nothing started → resend the call.'
}

// Reject acceptance keys the installed pi-subagents would reject after dispatch. This catches
// the common `checks`/`scope` mistakes at the call site instead of spending a run.
export function checkAcceptanceOptions(input: Record<string, unknown>): string | undefined {
  const candidates: unknown[] = [input.acceptance, (input.options as Record<string, unknown> | undefined)?.acceptance]
  for (const value of candidates) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    for (const key of Object.keys(value)) {
      if (!ACCEPTANCE_KEYS.has(key)) {
        return `subagent: \`acceptance.${key}\` is not supported. Use level/reason/criteria/evidence/verify/review/report/stopRules/preserveStagedIndex. Nothing started → resend the call.`
      }
    }
  }
  return undefined
}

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

// Pi 1.6.0 dist/utils/paths.js:6,90–127, with the options used by dist/core/tools/path-utils.js:35–43.
export function normalizeToolPath(input: string, expandTilde: boolean, home = homedir()): string {
  let path = input.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
  if (path.startsWith('@')) path = path.slice(1)
  const windows = process.platform === 'win32'
  if (windows && !path.includes('\\')) {
    const drive = path.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i)
    if (drive) path = `${drive[1].toUpperCase()}:\\${drive[2]?.replaceAll('/', '\\') ?? ''}`
  }
  if (expandTilde) {
    if (path === '~') return home
    if (path.startsWith('~/') || (windows && path.startsWith('~\\'))) return join(home, path.slice(2))
  }
  return path.startsWith('file://') ? fileURLToPath(path) : path
}

// Pi 1.6.0 dist/core/tools/path-utils.js:4–25,42–71. Omit cwd normalization: ctx.cwd is already absolute.
export function resolveToolReadPath(input: string, cwd: string, home = homedir()): string {
  const resolved = resolve(cwd, normalizeToolPath(input, true, home))
  const nfd = resolved.normalize('NFD')
  return [resolved, resolved.replace(/ (AM|PM)\./gi, '\u202F$1.'), nfd,
    resolved.replaceAll("'", '\u2019'), nfd.replaceAll("'", '\u2019')].find(existsSync) ?? resolved
}

function resolveToolPath(raw: string, cwd: string, home: string, readFallbacks: boolean): string | undefined {
  try {
    // URL parsing removes dot segments, so check the URL spelling before Pi decodes it.
    const url = raw.startsWith('@') ? raw.slice(1) : raw
    if (url.startsWith('file://') && hasParentSegment(decodeURIComponent(url.split(/[?#]/, 1)[0]).replaceAll('\\', '/'))) return undefined
    const normalized = normalizeToolPath(raw, false, home)
    if (hasParentSegment(normalized)) return undefined
    const rawPath = resolveGatePath(raw, cwd, home)
    const toolPath = resolveGatePath(normalizeToolPath(raw, true, home), cwd, home)
    if (!rawPath || rawPath !== toolPath) return undefined
    if (readFallbacks && resolveGatePath(resolveToolReadPath(raw, cwd, home), cwd, home) !== rawPath) return undefined
    return rawPath
  } catch { return undefined }
}

export function isAllowedGatePath(raw: unknown, access: 'read' | 'write', opts: GatePaths, readFallbacks = false): boolean {
  if (typeof raw !== 'string' || !raw.length) return false
  const { cwd, home, roots } = opts
  const path = resolveToolPath(raw, cwd, home, readFallbacks)
  if (!path) return false
  try {
    const target = statSync(path)
    // Directory link counts include subdirectories, not writable aliases.
    if (!target.isDirectory() && target.nlink > 1) return false
  } catch (error) {
    if (!isMissing(error)) return false
  }
  const allowed = access === 'read' ? [roots.lead, ...roots.readOnly] : [roots.lead]
  if (allowed.some((root) => {
    const realRoot = resolveGatePath(root, cwd, home)
    return realRoot !== undefined && isWithin(path, realRoot)
  })) return true
  if (access === 'write') return false
  // Screenshots and crops (visual-qa evidence): image files only, so the Lead can check pixels itself.
  if (IMAGE_FILE.test(path) && (roots.images ?? []).some((root) => {
    const realRoot = resolveGatePath(root, cwd, home)
    return realRoot !== undefined && isWithin(path, realRoot)
  })) return true
  // Subagent artifacts of any session directory: sessions/<cwd-key>/subagent-artifacts/**.
  const sessions = roots.sessions ? resolveGatePath(roots.sessions, cwd, home) : undefined
  if (sessions && isWithin(path, sessions)) {
    const parts = relative(sessions, path).split(sep)
    if (parts.length >= 2 && parts[1] === 'subagent-artifacts') return true
  }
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

// Remember the last lead note the Lead read or wrote. Anchored edits may omit the path and
// default to this file; writes outside the Lead root remain impossible.
function rememberLeadFile(state: GateState, raw: unknown, opts: GateOptions, readFallbacks: boolean): void {
  if (typeof raw !== 'string' || !raw.trim()) return
  if (!isAllowedGatePath(raw, 'write', opts)) return
  const path = resolveToolPath(raw, opts.cwd, opts.home, readFallbacks)
  if (!path) return
  try {
    if (statSync(path).isFile()) state.leadPath = path
  } catch { /* a missing or unreadable file is not a write target */ }
}

function blockCall(tool: string, why: string): GateDecision {
  return {
    allow: false,
    debit: 0,
    reason: `Lead gate blocked \`${tool}\`. ${why}\n` +
      'Hand off → subagent:\n- `scout` = reads\n- `worker` = edits, builds, tests\n- `researcher` = web\n' +
      'Use top-level `cwd` for repo work. Return a short result and evidence pointer.\n' +
      'User types `/direct` → direct work OK for one prompt.',
  }
}

export function decideGateCall(tool: string, input: Record<string, unknown>, state: GateState, opts: GateOptions): GateDecision {
  if (!gateApplies(state.mode)) return { allow: true, debit: 0, reason: undefined }
  // SoL-Pi action-fusion/index.ts:93–110,133–145 exposes one fused command field: then_run.
  if (Object.hasOwn(input, 'then_run')) return blockCall(tool, 'Give the build or test to a worker. No `then_run`.')
  if (GATE_EXEMPT.has(tool)) return { allow: true, debit: 0, reason: undefined }
  if (READ_TOOLS.has(tool)) {
    if (isAllowedGatePath(input.path, 'read', opts, tool === 'read')) {
      rememberLeadFile(state, input.path, opts, tool === 'read')
      return { allow: true, debit: 0, reason: undefined }
    }
    if (state.readsUsed < opts.readBudget) return { allow: true, debit: 1, reason: undefined }
    return blockCall(tool, 'read budget spent → only paths in permitted roots now.')
  }
  if (WRITE_TOOLS.has(tool)) {
    if (typeof input.path !== 'string' || !input.path.trim()) {
      if (PATHLESS_LEAD_EDIT_TOOLS.has(tool) && state.leadPath) input.path = state.leadPath
      else return blockCall(tool, 'LEAD_PATH_REQUIRED: pass the explicit path under `~/.pi/agent/lead/`; for anchored edits, read that file and use the fresh anchors, not headings. Editing the lead note you last read may omit the path.')
    }
    if (isAllowedGatePath(input.path, 'write', opts)) {
      rememberLeadFile(state, input.path, opts, false)
      return { allow: true, debit: 0, reason: undefined }
    }
    return blockCall(tool, 'Writes only under `~/.pi/agent/lead/`.')
  }
  return blockCall(tool, 'Lead gate: tool not allowed.')
}

// The gate refuses every write/edit call that carries SoL-Pi's fused then_run field. Offer the
// gated Lead tools without that field so the model is not invited to make a call that can never
// run (and does not hit the schema's string-vs-object error before the gate can answer). Direct
// runs keep then_run.
export function stripThenRunForGatedLead(payload: unknown): void {
  const tools = (payload as { tools?: unknown } | null)?.tools
  if (!Array.isArray(tools)) return
  for (const tool of tools) {
    if (!tool || typeof tool !== 'object') continue
    const t = tool as { name?: string; parameters?: any; function?: { name?: string; parameters?: any } }
    const name = t.function?.name ?? t.name
    if (name !== 'write' && name !== 'edit') continue
    const parameters = t.function?.parameters ?? t.parameters
    if (!parameters || typeof parameters !== 'object') continue
    if (parameters.properties && typeof parameters.properties === 'object') {
      delete parameters.properties.then_run
    }
    if (Array.isArray(parameters.required)) {
      parameters.required = parameters.required.filter((key: unknown) => key !== 'then_run')
    }
  }
}

// pi-hashline-edit-pro tells every caller to "Use ls to inspect directories", but the gated Lead's
// tool set has no ls. Point it at what the Lead can actually do (subagent children keep the
// original text because the gate does not run there).
export function rewriteGatedReadError(content: any[]): any[] | undefined {
  if (!Array.isArray(content)) return undefined
  let changed = false
  const next = content.map((block) => {
    if (block && typeof block === 'object' && (block as { type?: string }).type === 'text') {
      const text = (block as { text?: unknown }).text
      if (typeof text === 'string' && text.includes('Use ls to inspect directories.')) {
        changed = true
        return { ...block, text: text.replace('Use ls to inspect directories.', 'Delegate a directory listing to a `scout` subagent (there is no ls tool in the lead tool set).') }
      }
    }
    return block
  })
  return changed ? next : undefined
}

// Only this harness has an operator-owned check. HOME alone isn't a project identity.
const HARNESS_ROOTS = new Set(['', 'extensions', 'bin', 'agents', 'profiles', 'prompts', 'skills', 'worktrees'])
const REVIEW = { agent: 'quality-reviewer', required: true }
type HostCheck = { cwd: string; pin: string; command: string }
type HarnessCall = { opaque: boolean; expected?: HostCheck }
const runProof = promisify(execFile)
function harnessDispatch(input: Record<string, unknown>, ctx: ExtensionContext, root: string, track: (call: HarnessCall) => void) {
  if (input.action !== undefined && input.action !== 'resume' && input.action !== 'status') return
  const path = typeof input.cwd === 'string' ? resolve(ctx.cwd, input.cwd) : ctx.cwd
  const real = resolveGatePath(path, ctx.cwd, homedir())
  const scoped = (p: string) => HARNESS_ROOTS.has(relative(root, p).split(sep)[0])
  if (!scoped(path) && (!real || !scoped(real))) return
  const block = (reason: string) => ({ block: true as const, reason: `Lead harness gate: ${reason} See work-review.` })
  // Script and named workflows have no per-child enforcement: block them here. status/resume pass as opaque
  // (labelled unverified); other actions, validate included, already returned untouched above.
  if (input.action === undefined && input.workflow !== undefined) {
    return block('Workflow dispatch has no per-child proof; use a gated worker or replay separately.')
  }
  if (input.action !== undefined) {
    track({ opaque: true })
    return
  }
  return check().catch(() => block('Cannot resolve worker or frozen verification inputs.'))

  async function check() {
    const { flattenSubagentToolOptions } = await import('../npm/node_modules/pi-subagents/src/extension/subagent-options.js')
    const { normalizeGateAcceptance } = await import('../npm/node_modules/pi-subagents/src/runs/shared/acceptance.js')
    const { discoverAgents, resolveAgentName } = await import('../npm/node_modules/pi-subagents/src/agents/agents.js')
    const { resolveExecutionAgentScope } = await import('../npm/node_modules/pi-subagents/src/agents/agent-scope.js')
    const { loadConfig } = await import('../npm/node_modules/pi-subagents/src/extension/config.js')
    const { resolveDisabledFeatureSurface } = await import('../npm/node_modules/pi-subagents/src/shared/disabled-features.js')
    const disabled = resolveDisabledFeatureSurface(loadConfig())
    const params = flattenSubagentToolOptions(input, disabled)
    if (params.gate !== undefined && disabled.params.has('gate')) return block('Gate shorthand disabled; use native acceptance.verify.')
    const { agents } = discoverAgents(path, resolveExecutionAgentScope(params.agentScope), ctx.model?.provider,
      { projectTrusted: ctx.isProjectTrusted() })
    // Structured tasks/chain take shared defaults. Their items cannot carry overrides.
    const { getStepAgents } = await import('../npm/node_modules/pi-subagents/src/shared/settings.js')
    const names = [params.agent, ...(params.tasks ?? []).map(t => t.agent), ...(params.chain ?? []).flatMap(getStepAgents)]
    if (!names.some(name => name && resolveAgentName(name, agents).agent?.name === 'worker')) return
    const normalized = normalizeGateAcceptance(params.gate, params.acceptance)
    if (!normalized.ok || params.acceptance === false || params.agentContract) return block('Use a single explicit policy.')
    const policy = normalized.acceptance
    if (!policy || typeof policy !== 'object' || (policy.review && !isDeepStrictEqual(policy.review, REVIEW))) {
      return block('Worker needs pinned typed replay and quality-reviewer, or an explicit checked exception.')
    }
    const exception = policy.level === 'checked' && !policy.verify &&
      (policy.reason === 'non-code' || policy.reason === 'verification-only')
    let expected: HostCheck | undefined
    if (!exception) {
      if (input.cwd !== path || real !== path || !/^worktrees\/[\w-][\w.-]*\/candidate$/.test(relative(root, path)) ||
          params.machine || params.worktree || params.isolation === 'worktree' || params.outputSchema) {
        return block('Use the absolute isolated worktrees/<id>/candidate root without relocation or outputSchema.')
      }
      const pin = policy.verify?.[0]?.command?.slice(-64)
      const command = `"$HOME/.local/bin/node" "$HOME/.pi/agent/bin/harness-proof.mjs" check ${pin}`
      if (!pin || !/^[a-f0-9]{64}$/.test(pin) || policy.level !== 'verified' ||
          !isDeepStrictEqual(policy.verify, [{ id: 'gate', command, output: 'json' }])) {
        return block('Use the exact typed gate pinned to this workspace red receipt.')
      }
      // Never execute policy text or load a verifier from the candidate.
      const home = homedir()
      const { stdout } = await runProof(join(home, '.local/bin/node'), [join(root, 'bin/harness-proof.mjs'), 'preflight', pin], {
        cwd: path, env: { HOME: home, PATH: '/usr/bin' }, signal: ctx.signal,
        timeout: 100_000, killSignal: 'SIGKILL', maxBuffer: 65_536,
      })
      if (!isDeepStrictEqual(JSON.parse(stdout), { pin })) return block('Preflight did not confirm the frozen red.')
      if (params.agent) expected = { cwd: path, pin, command }
    }
    // Pi executes the mutated input, not the flattened copy. Preserve other options and routing.
    const target = (input.options ?? input) as Record<string, unknown>
    delete input.gate
    delete input.acceptance
    delete target.gate
    target.acceptance = { ...policy, review: { ...REVIEW } }
    track({ opaque: false, expected })
  }
}

// Only downgrade a completed foreground worker. Launch receipts, pauses and unknown states are not failures.
function missingHostProof(expected: HostCheck, raw: unknown): boolean {
  const details = raw as import('../npm/node_modules/pi-subagents/src/shared/types.js').Details | undefined
  if (details?.mode !== 'single' || !details.runId || details.asyncId || details.results?.length !== 1) return false
  const child = details.results[0]
  if (child?.agent !== 'worker' || child.index !== 0 || child.exitCode !== 0 || child.outputState !== 'present' ||
      child.detached || child.interrupted || child.stopped || child.timedOut || child.outputPartial || child.progress?.status === 'running') return false
  const ledger = child.acceptance
  const run = ledger?.verifyRuns?.[0]
  const proof = run?.structuredOutput as { pin?: string; candidate?: string } | undefined
  return !ledger?.explicit || ledger.evidenceStatus !== 'verified' || ledger.status === 'rejected' ||
    ledger.verifyRuns?.length !== 1 || run?.command !== expected.command || run.cwd !== expected.cwd ||
    run.exitCode !== 0 || run.status !== 'passed' || proof?.pin !== expected.pin || !/^[a-f0-9]{64}$/.test(proof.candidate ?? '') ||
    !Array.isArray(ledger.childReport?.commandsRun) || !ledger.childReport.commandsRun.some(entry => entry?.result === 'passed')
}

export async function resolveCrewModel(
  ctx: ExtensionContext, role: string, selectedModel = ctx.model, explicit?: string, cwd = ctx.cwd, scope?: string,
): Promise<string | undefined> {
  try {
    const { discoverAgents, resolveAgentName } = await import('../npm/node_modules/pi-subagents/src/agents/agents.js')
    const { resolveExecutionAgentScope } = await import('../npm/node_modules/pi-subagents/src/agents/agent-scope.js')
    const { resolveEffectiveSubagentModel } = await import('../npm/node_modules/pi-subagents/src/runs/shared/model-resolution.js')
    const { toModelInfo } = await import('../npm/node_modules/pi-subagents/src/shared/model-info.js')
    const discovered = discoverAgents(cwd, resolveExecutionAgentScope(scope), selectedModel?.provider, { projectTrusted: ctx.isProjectTrusted() })
    const { agent } = resolveAgentName(role, discovered.agents)
    if (!agent) return undefined
    return resolveEffectiveSubagentModel(explicit, agent.model, selectedModel,
      ctx.modelRegistry.getAvailable().map(toModelInfo), agent.modelProvider ?? selectedModel?.provider)
  } catch { return undefined }
}

async function recordGateSession(agentDir: string, ctx: ExtensionContext, enabled: boolean, selectedModel = ctx.model): Promise<void> {
  try {
    const file = ctx.sessionManager.getSessionFile()
    if (!file) return
    const log = join(agentDir, 'lead', 'gate-sessions.log')
    let modelId = selectedModel ? `${selectedModel.provider}/${selectedModel.id}` : undefined
    let crew: string
    if (enabled) {
      if (!modelId) return
      // pi-subagents copies the profile into settings.json but does not save its name.
      crew = `worker=${await resolveCrewModel(ctx, 'worker', selectedModel) ?? 'unknown'}`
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
    `\n\n[orchestrator] ~${k}k tokens raw tool output in main context since last user message. ` +
    `Raw output stays → resent every turn → context rot. Many files / long logs → brief scout (or worker): ` +
    `read them, return key points + file:line. Then read only those lines.`
  )
}

export function textLength(content: any[]): number {
  let n = 0
  for (const part of content || []) if (part && typeof part.text === 'string') n += part.text.length
  return n
}

export function callNote(count: number): string {
  return (
    `\n\n[orchestrator] ${count} direct tool calls since last user message. You = orchestrator. ` +
    `More reads/builds/tests/debug left → subagent: scout = file research, worker = edits/builds/tests, ` +
    `researcher = web. Brief + file output contract. This context = decisions only. Max 1-2 more direct calls.`
  )
}

export function contextNote(tokens: number): string {
  const k = Math.round(tokens / 1000)
  return (
    `\n\n[orchestrator] Context ~${k}k tokens. Every read now → resent each turn → compaction blurs it. ` +
    `Rest of work → subagents. Decisions + open items → task notes file. Next verified milestone → suggest /blackhole to user.`
  )
}

function nudgeActive(ctx: ExtensionContext): boolean {
  if (process.env.PI_ORCH_NUDGE === '0') return false
  if (process.env.PI_SUBAGENT_CHILD === '1') return false
  const provider = ctx.model?.provider
  return Boolean(provider && (PROVIDERS.has('*') || PROVIDERS.has(provider)))
}

export default function (pi: ExtensionAPI) {
  const enabled = process.env.PI_LEAD_GATE !== '0' && process.env.PI_SUBAGENT_CHILD !== '1'
  const gate: GateState = { mode: enabled ? 'gated' : 'off', readsUsed: 0 }
  const configuredBudget = Number(process.env.PI_LEAD_GATE_READS?.trim() || DEFAULT_READ_BUDGET)
  const readBudget = Number.isSafeInteger(configuredBudget) && configuredBudget >= 0 ? configuredBudget : DEFAULT_READ_BUDGET
  const home = homedir()
  const agentDir = join(home, '.pi', 'agent')
  const roots: GateRoots = {
    lead: join(agentDir, 'lead'),
    readOnly: [
      `/tmp/pi-subagents-uid-${process.getuid?.() ?? 1000}`,
      // Skill files are instructions, not work output: free to read.
      join(agentDir, 'skills'), join(home, '.agents', 'skills'), join(agentDir, 'npm', 'node_modules', 'pi-subagents', 'skills'),
    ],
    images: ['/tmp'],
    research: join(agentDir, 'research'),
    sessions: join(agentDir, 'sessions'),
  }
  let calls = 0
  let band = -1
  let chars = 0
  let volBand = 0

  let inputsSinceRunBoundary = 0
  let pendingReal = false
  let stagedReal = false
  const clearRunInput = () => {
    inputsSinceRunBoundary = 0
    pendingReal = false
    stagedReal = false
  }
  const resetNotes = () => { calls = 0; chars = 0; volBand = 0 }
  // Keep the lead loadout between runs. Only restore tools for an explicitly
  // armed, admitted direct run; preserve lazy activations across transitions.
  const maskedTools = new Set<string>()
  const isLeadTool = (tool: string) =>
    GATE_EXEMPT.has(tool) || READ_TOOLS.has(tool) || WRITE_TOOLS.has(tool)
  // Keep the activation loaders active (other extensions re-add them) but hidden from the model;
  // only the gate's own masking removes tools. Removing the loaders here would make it re-add them.
  const keepActive = (tool: string) => tool === LOADOUT_TOOL || LOADER_TOOLS.has(tool) || isLeadTool(tool)
  // Lead-only tool set: read, write and orchestration tools. Everything else (web_enable, tool_search,
  // bash, chrome_click, …) is hidden from the gated Lead. This is the execution gate's visible surface,
  // not the tool_call blocker: decideGateCall still blocks disallowed calls.
  const maskNonLeadTools = () => {
    const active = pi.getActiveTools()
    const next = active.filter((tool) => {
      if (keepActive(tool)) return true
      maskedTools.add(tool)
      return false
    })
    if (next.length !== active.length) pi.setActiveTools(next)
  }
  const restoreLeadTools = () => {
    if (maskedTools.size === 0) return
    pi.setActiveTools([...new Set([...pi.getActiveTools(), ...maskedTools])])
    maskedTools.clear()
  }
  const syncLeadTools = () => {
    if (!gateApplies(gate.mode)) {
      restoreLeadTools()
      return
    }
    maskNonLeadTools()
  }
  // Pi exposes hidden tool declarations through a tool's prepareLoadout hook. Keep one internal
  // tool active for that hook. The activation loaders stay active so their extensions do not
  // re-add them, but all non-lead tools are hidden from every model request while the gate applies.
  // This avoids recording mid-conversation tool changes when the loaders would otherwise toggle.
  if (enabled && typeof pi.registerTool === 'function') {
    pi.registerTool({
      name: LOADOUT_TOOL,
      label: 'Lead loadout hook',
      description: 'Internal lead-gate loadout hook; not a model tool.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      defaultActive: true,
      prepareLoadout: (loadout) => {
        const hidden = new Set<string>([LOADOUT_TOOL])
        if (gate.mode === 'gated') {
          for (const tool of loadout.declared) {
            if (!isLeadTool(tool.name)) hidden.add(tool.name)
          }
        } else {
          // Direct modes show direct-work tools; keep the activation loaders hidden.
          for (const name of LOADER_TOOLS) hidden.add(name)
        }
        return { hiddenDeclarations: [...hidden] }
      },
      execute: async () => ({ content: [{ type: 'text', text: 'Internal lead-gate loadout hook.' }] }),
    })
  }
  const harnessCalls = new Map<string, HarnessCall>()
  pi.on('session_shutdown', () => { harnessCalls.clear() })
  pi.on('session_start', (_event, ctx) => {
    harnessCalls.clear()
    resetNotes()
    band = -1
    gate.readsUsed = 0
    gate.leadPath = undefined
    gate.mode = enabled ? 'gated' : 'off'
    clearRunInput()
    syncLeadTools()
    if (enabled && ctx.hasUI) ctx.ui.notify('Lead gate on: delegate work; /direct for one direct prompt; PI_LEAD_GATE=0 disables.', 'info')
    return recordGateSession(agentDir, ctx, enabled)
  })
  pi.on('model_select', (event, ctx) => {
    if (enabled) return recordGateSession(agentDir, ctx, true, event.model)
  })
  pi.on('input', ({ source, streamingBehavior }, ctx) => {
    if (!enabled) return
    if (stagedReal && gate.mode === 'direct-armed') syncLeadTools()
    stagedReal = false
    // Pi 1.6.0 cannot link overlapping input events to the run that starts.
    inputsSinceRunBoundary += 1
    pendingReal = inputsSinceRunBoundary === 1 && isRealPrompt(source) && !streamingBehavior && ctx.isIdle()
  })
  pi.on('before_agent_start', (event) => {
    // Image normalization can still reject the run after this hook.
    stagedReal = event.messageType === 'user' && pendingReal
    pendingReal = false
    if (event.messageType === 'user') resetNotes()
    // Pi builds the starting system message after this hook, before agent_start.
    // Direct execution itself remains gated until agent_start admits this input.
    if (stagedReal && gate.mode === 'direct-armed') restoreLeadTools()
    else syncLeadTools()
  })
  pi.on('agent_start', () => {
    const admittedReal = stagedReal
    clearRunInput()
    if (admittedReal) {
      gate.readsUsed = 0
      if (gate.mode === 'direct-armed') gate.mode = 'direct-pending'
      else if (gate.mode === 'direct-pending') gate.mode = 'gated'
    }
    syncLeadTools()
  })
  pi.on('turn_start', syncLeadTools)
  pi.on('agent_settled', () => {
    harnessCalls.clear()
    clearRunInput()
    if (gate.mode === 'direct-pending') gate.mode = 'gated'
    syncLeadTools()
  })
  pi.registerCommand('direct', {
    description: 'Permit direct work through the next user prompt',
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) process.stderr.write('The `/direct` command has no effect on the next Pi invocation.\n')
      if (gate.mode !== 'gated') {
        if (ctx.hasUI) ctx.ui.notify('The Lead gate is off.', 'info')
        return
      }
      gate.mode = 'direct-armed'
      if (ctx.hasUI) ctx.ui.notify('The Lead gate is off until the end of the next user prompt.', 'info')
    },
  })
  pi.on('tool_execution_end', event => { harnessCalls.delete(event.toolCallId) })
  pi.on('tool_call', (event, ctx) => {
    harnessCalls.delete(event.toolCallId)
    // Applies with the gate off and in children too: any caller can misname the deadline.
    if (event.toolName === 'subagent') {
      const input = (event.input ?? {}) as Record<string, unknown>
      const why = checkSubagentDeadline(input) || checkForegroundWorker(input) || checkAcceptanceOptions(input)
      if (why) return { block: true, reason: why }
    }
    if (!gateApplies(gate.mode)) return
    let decision: GateDecision
    try {
      decision = decideGateCall(event.toolName, event.input ?? {}, gate, { cwd: ctx.cwd, home, roots, readBudget })
    } catch {
      // Fail closed: a gate error must not let the call through.
      decision = blockCall(event.toolName, 'Gate could not check this call.')
    }
    gate.readsUsed += decision.debit
    if (!decision.allow) return { block: true, reason: decision.reason }
    if (event.toolName === 'subagent') return harnessDispatch(event.input, ctx, agentDir, call => harnessCalls.set(event.toolCallId, call))
  })

  pi.on('before_provider_request', (event: any) => {
    if (!enabled || !gateApplies(gate.mode)) return undefined
    stripThenRunForGatedLead(event.payload)
    return undefined
  })

  pi.on('tool_result', (event, ctx) => {
    if (gateApplies(gate.mode) && event.toolName === 'read' && event.isError) {
      const rewritten = rewriteGatedReadError(event.content)
      if (rewritten) {
        return {
          content: rewritten,
          ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
        }
      }
    }
    if (gateApplies(gate.mode) && event.toolName === 'subagent') {
      const call = harnessCalls.get(event.toolCallId)
      if (!call) return
      harnessCalls.delete(event.toolCallId)
      // A receipt may be async, opaque or incomplete. Never upgrade it from text, exit or aggregate status.
      const { expected, opaque } = call
      const failed = expected && !event.isError && missingHostProof(expected, event.details)
      const why = failed ? 'verification failed or unavailable; inspect ledger before remediation; no automatic retry'
        : opaque ? 'opaque children; replay separately'
        : 'check each terminal ledger, host replay and fresh review against current bytes'
      return {
        ...(failed ? { isError: true } : {}),
        content: [...event.content, { type: 'text', text: `\n[Lead] acceptance withheld (unverified by lead): ${why}.` }],
        ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
      }
    }
    if (!nudgeActive(ctx) || EXEMPT.has(event.toolName)) return undefined
    calls += 1
    let note = ''
    if (!gateApplies(gate.mode) && shouldNudgeCalls(calls)) note += callNote(calls)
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
