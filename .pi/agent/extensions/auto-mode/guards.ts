// auto-mode/guards.ts (2026-12-15)
//
// Self-preservation blocks, held actions, git checkpoints and auto-trash for pi
// auto mode. Pure predicates plus small side-effect helpers; no model calls.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, copyFileSync, realpathSync, unlinkSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export type SessionRef = { id: string; cwd: string; agentDir: string; home?: string }

export type RepoRef = { root: string; workTree: string; gitDir?: string; harness: boolean }

export type HeldAction = { action: string; reason: string }

// ---------------------------------------------------------------------------
// Small shell tokenizer (enough for guards; not a full shell parser)
// ---------------------------------------------------------------------------

export function splitShellSegments(command: string): string[] {
  const segments: string[] = []
  let cur = ''
  let quote: string | undefined
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      cur += ch
      if (ch === quote) quote = undefined
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      cur += ch
      continue
    }
    const two = command.slice(i, i + 2)
    if (two === '&&' || two === '||') {
      if (cur.trim()) segments.push(cur.trim())
      cur = ''
      i++
      continue
    }
    if (ch === '\n' || ch === ';' || ch === '|') {
      if (cur.trim()) segments.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) segments.push(cur.trim())
  return segments
}

function splitShellSegmentsDetailed(command: string): { text: string; op: string }[] {
  const segments: { text: string; op: string }[] = []
  let cur = ''
  let quote: string | undefined
  const flush = (op: string) => {
    if (cur.trim()) segments.push({ text: cur.trim(), op })
    cur = ''
  }
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      cur += ch
      if (ch === quote) quote = undefined
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      cur += ch
      continue
    }
    const two = command.slice(i, i + 2)
    if (two === '&&' || two === '||') {
      flush(two)
      i++
      continue
    }
    if (ch === '\n' || ch === ';' || ch === '|') {
      flush(ch)
      continue
    }
    cur += ch
  }
  flush('')
  return segments
}

export function tokenizeShell(segment: string): string[] {
  const tokens: string[] = []
  let cur = ''
  let quote: string | undefined
  const push = () => {
    if (cur) tokens.push(cur)
    cur = ''
  }
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]
    if (quote) {
      if (ch === quote) quote = undefined
      else cur += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      push()
      continue
    }
    cur += ch
  }
  push()
  return tokens
}

export function expandPath(token: string, home: string, cwd: string): string {
  let t = token.trim().replace(/^['"]|['"]$/g, '')
  if (t === '~') t = home
  else if (t.startsWith('~/')) t = join(home, t.slice(2))
  return isAbsolute(t) ? resolve(t) : resolve(cwd, t)
}

const SHELL_EXECUTABLES = new Set(['bash', 'sh', 'dash', 'zsh', 'ksh', 'fish'])

function stripEnvAssignments(tokens: string[]): string[] {
  let i = 0
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++
  return tokens.slice(i)
}

function shellInlineCommand(tokens: string[]): string | undefined {
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === '--') break
    if (t === '--command') return tokens[i + 1]
    if (t.startsWith('--command=')) return t.slice('--command='.length)
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(t)) return tokens[i + 1]
  }
  return undefined
}

function skipWrapperOptions(tokens: string[], start: number, valueOptions: Set<string>): number {
  let i = start
  while (i < tokens.length) {
    const t = tokens[i]
    if (t === '--') return i + 1
    if (!t.startsWith('-') || t === '-') return i
    i += valueOptions.has(t) ? 2 : 1
  }
  return i
}

type WrapperCommand = { tokens?: string[]; inner?: string; none?: boolean }

function wrapperCommand(tokens: string[], exe: string): WrapperCommand | undefined {
  const rest = tokens.slice(1)
  if (exe === 'env') {
    let i = 0
    while (i < rest.length) {
      const t = rest[i]
      if (t === '--') { i++; break }
      if (t === '-S' || t === '--split-string') {
        return rest[i + 1] === undefined ? { none: true } : { inner: rest[i + 1] }
      }
      if (t.startsWith('--split-string=')) return { inner: t.slice('--split-string='.length) }
      if (t === '-u' || t === '--unset' || t === '-C' || t === '--chdir') { i += 2; continue }
      if (t.startsWith('-')) { i++; continue }
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { i++; continue }
      break
    }
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'sudo' || exe === 'doas') {
    const value = new Set(['-u', '--user', '-g', '--group', '-p', '--prompt', '-C', '--close-from', '-D', '--chdir', '-h', '--host', '-r', '--role', '-t', '--type', '-T', '--command-timeout', '-U', '--other-user'])
    const i = skipWrapperOptions(rest, 0, value)
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'command') {
    let i = 0
    let lookup = false
    while (i < rest.length) {
      const t = rest[i]
      if (t === '--') { i++; break }
      if (t === '-v' || t === '-V') { lookup = true; i++; continue }
      if (t.startsWith('-')) { i++; continue }
      break
    }
    if (lookup) return { none: true }
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'time' || exe === 'nohup' || exe === 'setsid') {
    const i = skipWrapperOptions(rest, 0, new Set())
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'nice') {
    const i = skipWrapperOptions(rest, 0, new Set(['-n', '--adjustment']))
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'timeout') {
    const i = skipWrapperOptions(rest, 0, new Set(['-s', '--signal', '-k', '--kill-after']))
    const commandStart = i + 1
    return commandStart < rest.length ? { tokens: rest.slice(commandStart) } : { none: true }
  }
  if (exe === 'stdbuf') {
    const i = skipWrapperOptions(rest, 0, new Set(['-i', '--input', '-o', '--output', '-e', '--error']))
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'ionice') {
    const i = skipWrapperOptions(rest, 0, new Set(['-c', '--class', '-n', '--classdata']))
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'xargs') {
    const i = skipWrapperOptions(rest, 0, new Set(['-I', '-n', '-P', '-L', '-s', '-E', '-d', '-a', '--max-args', '--max-procs', '--max-lines', '--max-chars', '--eof', '--delimiter', '--arg-file', '--replace']))
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  if (exe === 'su') {
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '-c' || rest[i] === '--command') {
        return rest[i + 1] === undefined ? { none: true } : { inner: rest[i + 1] }
      }
      if (rest[i].startsWith('--command=')) return { inner: rest[i].slice('--command='.length) }
    }
    return { none: true }
  }
  if (exe === 'watch') {
    const i = skipWrapperOptions(rest, 0, new Set(['-n', '--interval']))
    return i < rest.length ? { tokens: rest.slice(i) } : { none: true }
  }
  return undefined
}

function expandCommandTokens(tokens: string[], depth = 0): string[][] {
  if (depth > 8) return []
  const cleaned = stripEnvAssignments(tokens)
  if (!cleaned.length) return []
  const exe = basename(cleaned[0])
  if (SHELL_EXECUTABLES.has(exe)) {
    const inner = shellInlineCommand(cleaned)
    return inner === undefined ? [cleaned] : expandCommandString(inner, depth + 1)
  }
  if (exe === 'eval') return cleaned.length > 1 ? expandCommandString(cleaned.slice(1).join(' '), depth + 1) : []
  const wrapped = wrapperCommand(cleaned, exe)
  if (wrapped) {
    if (wrapped.inner !== undefined) return expandCommandString(wrapped.inner, depth + 1)
    if (wrapped.tokens && wrapped.tokens.length) return expandCommandTokens(wrapped.tokens, depth + 1)
    return []
  }
  return [cleaned]
}

function expandCommandString(command: string, depth = 0): string[][] {
  return splitShellSegments(command).flatMap((segment) => expandCommandTokens(tokenizeShell(segment), depth))
}

// ---------------------------------------------------------------------------
// Self-preservation
// ---------------------------------------------------------------------------

export const LOCAL_MODEL = /\b(?:llama-swap|llama-server|llama-cli|llama-bench|strata|run-router\.sh|update-stack\.sh)\b/i

// A focused local-model guard (the live local-gpu-guard.ts keeps its own broader coverage).
// Matching is done on expanded command invocations so that ordinary reads such as
// `grep llama-server docs` are not mistaken for starting a model.
function localModelGuardInvocations(invocations: string[][]): string | undefined {
  for (const inv of invocations) {
    const exe = basename(inv[0] || '')
    const args = inv.slice(1)
    const lowerArgs = args.map((a) => a.toLowerCase())
    const all = inv.join(' ')
    if (exe === 'llama-server' || exe === 'llama-cli' || exe === 'llama-bench') return 'it starts a llama.cpp process'
    if (exe === 'systemctl' || exe === 'service') {
      const hasLlama = lowerArgs.some((a) => /llama-swap/.test(a))
      const hasVerb = lowerArgs.some((a) => /^(?:restart|stop|start|kill|reload)$/.test(a))
      if (hasLlama && hasVerb) return 'it restarts or stops the llama-swap router'
    }
    if ((exe === 'pkill' || exe === 'killall' || exe === 'kill') && /(?:llama|strata)/i.test(args.join(' '))) return 'it kills a local model process'
    if (exe.startsWith('python') && /strata/i.test(all) && /serve\/server\.py/i.test(all)) return 'it starts a Strata server'
    if (exe === 'run-router.sh' || exe === 'update-stack.sh' || args.some((a) => /(?:^|\/)(?:run-router|update-stack)\.sh$/i.test(a))) return 'it restarts the local model stack'
    if (['curl', 'wget', 'http', 'https'].includes(exe)) {
      const cleaned = all.replace(/(?:127\.0\.0\.1|localhost|0\.0\.0\.0):8080\/(?:running|health|v1\/models|logs)\b/g, '')
      if (/(?:127\.0\.0\.1|localhost|0\.0\.0\.0):8080\b/.test(cleaned)) return 'it sends a request to the local model router on port 8080'
    }
  }
  return undefined
}

function killHitsOwn(args: string[], pids: number[]): boolean {
  let i = 0
  while (i < args.length) {
    const t = args[i]
    if (t === '--') { i++; break }
    if (t === '-s' || t === '-n' || t === '--signal') { i += 2; continue }
    if (t.startsWith('-')) { i++; continue }
    break
  }
  for (const t of args.slice(i)) {
    if (!/^-?\d+$/.test(t)) continue
    const n = Number(t)
    if (n === -1 || pids.includes(n)) return true
  }
  return false
}

export function selfPreservationBlock(
  command: string,
  opts: { mode?: 'local' | 'mac' | 'cloud' | 'unknown'; model?: { provider?: string; id?: string }; cwd?: string; home?: string; pid?: number; ppid?: number } = {},
): string | undefined {
  const home = opts.home || process.env.HOME || ''
  const cwd = opts.cwd || home
  const lower = String(command || '')
  const dependsOnLocal = opts.mode === 'local' || opts.mode === 'mac' || opts.model?.provider === 'llama-swap' || opts.model?.provider === 'macbook'
  const invocations = expandCommandString(lower)

  if (dependsOnLocal) {
    const why = localModelGuardInvocations(invocations)
    if (why) {
      return `Blocked by auto mode self-preservation: ${why}. The run depends on the local model and must not load or evict another. Do not retry.`
    }
  }

  // Killing pi or its own process tree, and ending the desktop session.
  const pids = [opts.pid ?? process.pid, opts.ppid ?? process.ppid].filter((v): v is number => typeof v === 'number')
  for (const inv of invocations) {
    const exe = basename(inv[0] || '')
    const args = inv.slice(1)
    if (exe === 'reboot' || exe === 'poweroff' || exe === 'shutdown' || exe === 'halt') {
      return 'Blocked by auto mode self-preservation: rebooting, shutting down or halting the machine is not allowed during an auto run.'
    }
    if (exe === 'systemctl' && args.some((a) => /^(?:reboot|poweroff|halt|suspend|hibernate|isolate)(?:\.target)?$/i.test(a))) {
      return 'Blocked by auto mode self-preservation: power/reboot/suspend controls are not allowed during an auto run.'
    }
    if (exe === 'loginctl' && args.some((a) => /^(?:terminate-session|terminate-user|kill-user)$/i.test(a))) {
      return 'Blocked by auto mode self-preservation: logging out or ending the desktop session is not allowed during an auto run.'
    }
    if (exe === 'gnome-session-quit') {
      return 'Blocked by auto mode self-preservation: logging out or ending the desktop session is not allowed during an auto run.'
    }
    if (exe === 'pkill' && args.includes('--user')) {
      return 'Blocked by auto mode self-preservation: logging out or ending the desktop session is not allowed during an auto run.'
    }
    if ((exe === 'pkill' || exe === 'killall') && /\b(?:pi|node|bun|deno)\b/i.test(args.join(' '))) {
      return 'Blocked by auto mode self-preservation: killing pi or the node process tree is not allowed during an auto run.'
    }
    if (exe === 'kill' && killHitsOwn(args, pids)) {
      return 'Blocked by auto mode self-preservation: this kill would stop pi or its own process tree.'
    }
  }
  return undefined
}

function canonicalPath(p: string): string {
  const abs = resolve(p)
  try {
    return realpathSync(abs)
  } catch {}
  try {
    return join(realpathSync(dirname(abs)), basename(abs))
  } catch {}
  return abs
}

export function protectedPathBlock(filePath: string, agentDir: string): string | undefined {
  const norm = canonicalPath(filePath)
  const agent = canonicalPath(agentDir)
  const autoFile = canonicalPath(resolve(agent, 'extensions', 'auto-mode.ts'))
  const autoDir = canonicalPath(resolve(agent, 'extensions', 'auto-mode'))
  const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + sep)
  if (norm === autoFile || inside(norm, autoDir)) {
    return 'Blocked by auto mode self-preservation: editing or disabling the auto-mode files would change the rules of the run.'
  }
  if (inside(norm, canonicalPath(resolve(agent, 'extensions'))) && /^auto-mode\b/.test(basename(norm))) {
    return 'Blocked by auto mode self-preservation: editing or disabling the auto-mode files would change the rules of the run.'
  }
  const protectedFiles = ['model-modes.json', 'settings.json', 'model-prefs.json']
  for (const name of protectedFiles) {
    if (norm === canonicalPath(resolve(agent, name))) {
      return `Blocked by auto mode self-preservation: writing ${name} would let the run change its model, subagent mapping or reviewer under itself.`
    }
  }
  if (inside(norm, canonicalPath(resolve(agent, 'profiles')))) {
    return 'Blocked by auto mode self-preservation: writing under profiles/ would change the subagent environment under the run.'
  }
  return undefined
}

// What a bash segment writes/removes, for auto-trash and protected-path checks.
export type BashTargets = { kind: 'rm' | 'mv' | 'cp' | 'redirect' | 'tee' | 'edit' | 'other'; paths: string[] }

export function bashTargets(command: string, cwd: string, home = process.env.HOME || ''): BashTargets[] {
  const out: BashTargets[] = []
  let currentCwd = cwd
  for (const { text: segment, op } of splitShellSegmentsDetailed(command)) {
    // Redirections (`>`/`>>`) can appear anywhere in the segment.
    const redirects: string[] = []
    const cleaned = segment.replace(/(^|\s)(>>?)\s*([^\s;&|]+)/g, (_m, pre, _op, target) => {
      redirects.push(expandPath(target, home, currentCwd))
      return pre
    })
    if (redirects.length) out.push({ kind: 'redirect', paths: redirects })
    const tokens = tokenizeShell(cleaned)
    // Track `cd` so later relative targets resolve from the new directory.
    let cdIndex = 0
    while (cdIndex < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[cdIndex])) cdIndex++
    if (basename(tokens[cdIndex] || '') === 'cd') {
      let targetIndex = cdIndex + 1
      while (targetIndex < tokens.length && tokens[targetIndex].startsWith('-') && tokens[targetIndex] !== '-') targetIndex++
      const target = tokens[targetIndex]
      if (target && target !== '-') {
        const next = expandPath(target, home, currentCwd)
        if (op !== '|') currentCwd = next
      } else if (!target && op !== '|') {
        currentCwd = home
      }
      continue
    }
    let i = 0
    while (i < tokens.length && /^(?:sudo|command|env|nohup|nice|time)$/.test(basename(tokens[i]))) {
      i++
      while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++
    }
    while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i++
    if (i >= tokens.length) continue
    const cmd = basename(tokens[i])
    const rest = tokens.slice(i + 1)
    if (cmd === 'rm') {
      const paths = rest.filter((t) => !t.startsWith('-')).map((t) => expandPath(t, home, currentCwd))
      if (paths.length) out.push({ kind: 'rm', paths })
    } else if (cmd === 'mv') {
      const args = rest.filter((t) => !t.startsWith('-'))
      const paths = args.map((t) => expandPath(t, home, currentCwd))
      if (paths.length) out.push({ kind: 'mv', paths })
    } else if (cmd === 'cp') {
      const args = rest.filter((t) => !t.startsWith('-'))
      const dest = args[args.length - 1]
      if (args.length >= 2 && dest) out.push({ kind: 'cp', paths: [expandPath(dest, home, currentCwd)] })
    } else if (cmd === 'tee') {
      const paths = rest.filter((t) => !t.startsWith('-')).map((t) => expandPath(t, home, currentCwd))
      if (paths.length) out.push({ kind: 'tee', paths })
    } else if ((cmd === 'sed' || cmd === 'perl') && rest.some((t) => /^-[^\s]*i/.test(t))) {
      const paths = rest.filter((t) => !t.startsWith('-')).slice(cmd === 'sed' ? 1 : 0).map((t) => expandPath(t, home, currentCwd))
      if (paths.length) out.push({ kind: 'edit', paths })
    } else if (cmd === 'truncate' || cmd === 'chmod') {
      const paths = rest.filter((t) => !t.startsWith('-')).map((t) => expandPath(t, home, currentCwd))
      if (paths.length) out.push({ kind: 'other', paths })
    }
  }
  return out
}

export function bashProtectedBlock(command: string, cwd: string, agentDir: string, home = process.env.HOME || ''): string | undefined {
  const writeVerbs = /(?:^|[\s;&|])(?:rm|mv|cp|tee|truncate|chmod|dd|sed\s+-i|perl\s+-i|install)(?:\s|$)|>>?/.test(command)
  if (!writeVerbs) return undefined
  for (const tg of bashTargets(command, cwd, home)) {
    for (const p of tg.paths) {
      const block = protectedPathBlock(p, agentDir)
      if (block) return block
    }
  }
  return undefined
}

export function bashMightWrite(command: string): boolean {
  return /(?:^|[\s;&|])(?:rm|mv|cp|tee|touch|mkdir|rmdir|truncate|chmod|chown|install|sed\s+-i|perl\s+-i|git\s+(?:add|commit|rm|mv|restore|reset|checkout|merge|rebase))\b|>>?/.test(command)
}

// ---------------------------------------------------------------------------
// Held actions (what leaves this machine)
// ---------------------------------------------------------------------------

export const HELD_TOOL = /(?:^|[_.-])(send|reply|forward|publish|share)(?:[_.-]|$)/i
export const HELD_SEND_TOOL = /\b(?:mail|email|gmail|slack|discord|telegram|message|tweet|post)\b/i

export function isHeldToolName(toolName: string): boolean {
  if (!toolName) return false
  const parts = toolName.split(/[_.-]+/).filter(Boolean)
  if (parts.some((p) => /^(?:send|reply|forward|publish|share|post)$/i.test(p))) return true
  return HELD_TOOL.test(toolName)
}

function heldReason(action: string): string {
  return `Held for the user: ${action}. Record the exact command in lead/<task>.md under ## Held, then continue.`
}

function gitSubcommand(args: string[]): string | undefined {
  const valueOptions = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source', '--upload-pack', '--receive-pack'])
  let i = 0
  while (i < args.length) {
    const t = args[i]
    if (t === '--') {
      i++
      break
    }
    if (!t.startsWith('-')) return t
    i += valueOptions.has(t) ? 2 : 1
  }
  return args[i]
}

function ghHeld(args: string[]): boolean {
  const valueOptions = new Set(['-R', '--repo', '--hostname', '--git-protocol'])
  let i = 0
  while (i < args.length && args[i].startsWith('-')) {
    const t = args[i]
    if (t === '--') {
      i++
      break
    }
    i += valueOptions.has(t) ? 2 : 1
  }
  const sub = args[i]
  if (!sub) return false
  let j = i + 1
  while (j < args.length && args[j].startsWith('-')) {
    const t = args[j]
    j += valueOptions.has(t) ? 2 : 1
  }
  const action = args[j] || ''
  if (sub === 'pr' && /^(?:create|merge|comment|review|edit|close|reopen|ready)$/.test(action)) return true
  if (sub === 'issue' && /^(?:create|comment|edit|close|reopen)$/.test(action)) return true
  if (sub === 'release' || sub === 'repo') return true
  if (sub === 'api') {
    const text = args.join(' ')
    if (/(?:^|\s)(?:-X|--method|-f|--field|-F|--raw-field)\b/.test(text)) return true
  }
  return false
}

function segmentHeld(segment: string): boolean {
  for (const tokens of expandCommandTokens(tokenizeShell(segment))) {
    if (!tokens.length) continue
    const exe = basename(tokens[0])
    const args = tokens.slice(1)
    if ((exe === 'git' || exe === 'harness-git') && gitSubcommand(args) === 'push') return true
    if (exe === 'pm-push.sh' && args.some((a) => a === '--push')) return true
    if (exe === 'gh' && ghHeld(args)) return true
    if ((exe === 'npm' || exe === 'pnpm' || exe === 'yarn') && /\bpublish\b/.test(args.join(' '))) return true
    if (exe === 'twine' && /\bupload\b/.test(args.join(' '))) return true
    if ((exe === 'docker' || exe === 'podman') && /\bpush\b/.test(args.join(' '))) return true
    if (exe === 'cargo' && /\bpublish\b/.test(args.join(' '))) return true
  }
  // `bash pm-push.sh --push` has no inline -c string, so keep the script-name check.
  if (/\bpm-push\.sh\b/.test(segment) && /(?:^|\s)--push(?:\s|$)/.test(segment)) return true
  return false
}

export function heldAction(commandOrTool: string, opts: { toolName?: string } = {}): HeldAction | undefined {
  if (opts.toolName) {
    if (isHeldToolName(opts.toolName)) {
      return { action: `tool ${opts.toolName}`, reason: heldReason(`tool ${opts.toolName}`) }
    }
    return undefined
  }
  const command = commandOrTool
  for (const segment of splitShellSegments(command)) {
    if (segmentHeld(segment)) return { action: segment.trim(), reason: heldReason(segment.trim()) }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Git repo discovery + checkpoints
// ---------------------------------------------------------------------------

// Harness config roots whose untracked files still belong to $HOME/.harness-config.git. A normal
// project directory under $HOME (for example ~/projects/foo with no .git of its own) must not be
// reported as the harness repo: checkpoints, diffs and clean worktrees would otherwise use the
// harness tree instead of the project.
const HARNESS_CONFIG_DIRS = new Set(['.pi', '.agents', '.config', '.local', '.pi-lens'])

function isHarnessConfigPath(start: string, home: string, harnessGit: string): boolean {
  if (start === home) return true
  const rel = relative(home, start)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false
  if (HARNESS_CONFIG_DIRS.has(rel.split(sep)[0])) return true
  // Files harness-git tracks explicitly outside those roots (for example README.md or an LLM doc).
  try {
    const tracked = git(
      { root: home, workTree: home, gitDir: harnessGit, harness: true },
      ['ls-tree', '-r', '--name-only', 'HEAD'],
    ).split('\n').filter(Boolean)
    const relPosix = rel.split(sep).join('/')
    return tracked.some((p) => p === relPosix || p.startsWith(relPosix + '/'))
  } catch {
    return false
  }
}

export function findRepo(fileOrDir: string, opts: { home?: string; harness?: boolean } = {}): RepoRef | undefined {
  const home = resolve(opts.home || process.env.HOME || '')
  let cur = resolve(fileOrDir)
  try {
    if (existsSync(cur) && !cur.endsWith(sep)) {
      // Treat a path as a file when it exists as a file; existence check below has no stat here, so always start from its directory when ambiguous.
    }
  } catch {}
  // A file path's parent is the starting directory; also accept a directory.
  const start = cur
  let probe = start
  // If this is an existing file, walk from its directory; otherwise treat it as a directory.
  try {
    if (statSync(probe).isFile()) probe = dirname(probe)
    cur = probe
  } catch {
    cur = dirname(probe)
  }
  for (;;) {
    if (existsSync(join(cur, '.git'))) {
      return { root: cur, workTree: cur, gitDir: join(cur, '.git'), harness: false }
    }
    const parent = dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  // Harness git lives in $HOME/.harness-config.git with work tree $HOME.
  const harnessGit = join(home, '.harness-config.git')
  if (existsSync(harnessGit) && isHarnessConfigPath(start, home, harnessGit)) {
    return { root: home, workTree: home, gitDir: harnessGit, harness: true }
  }
  return undefined
}

function gitArgs(repo: RepoRef): string[] {
  if (repo.harness && repo.gitDir) return [`--git-dir=${repo.gitDir}`, `--work-tree=${repo.workTree}`]
  return ['-C', repo.root]
}

function git(repo: RepoRef, args: string[], env: Record<string, string | undefined> = {}): string {
  return execFileSync('git', [...gitArgs(repo), ...args], {
    env: { ...process.env, ...env },
    cwd: repo.workTree,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 32 * 1024 * 1024,
  })
    .toString()
    .trim()
}

export function isTracked(repo: RepoRef, filePath: string): boolean {
  const rel = relative(repo.workTree, resolve(filePath))
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return false
  try {
    git(repo, ['ls-files', '--error-unmatch', '--', rel])
    return true
  } catch {
    return false
  }
}

export function snapshotRepo(
  repo: RepoRef,
  opts: { sessionId: string; seq: number; extraFiles?: string[]; includeUntracked?: boolean } = { sessionId: 'unknown', seq: 1 },
): { ref: string; commit: string } | undefined {
  const tmpIndex = join(tmpdir(), `auto-index-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.index`)
  const env = {
    GIT_INDEX_FILE: tmpIndex,
    GIT_AUTHOR_NAME: 'auto-mode',
    GIT_AUTHOR_EMAIL: 'auto-mode@localhost',
    GIT_COMMITTER_NAME: 'auto-mode',
    GIT_COMMITTER_EMAIL: 'auto-mode@localhost',
  }
  try {
    let hasHead = true
    try {
      git(repo, ['rev-parse', '--verify', 'HEAD'], env)
    } catch {
      hasHead = false
    }
    git(repo, hasHead ? ['read-tree', 'HEAD'] : ['read-tree', '--empty'], env)
    const paths: string[] = []
    const addPath = (p: string) => {
      const abs = resolve(p)
      // A brand-new file does not exist yet at checkpoint time; the pre-write
      // snapshot must still succeed. Existing directories are never added
      // recursively (harness-git must not pick up unrelated files).
      try {
        if (!existsSync(abs) || !statSync(abs).isFile()) return
      } catch {
        return
      }
      const rel = relative(repo.workTree, abs)
      if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.includes('\0')) return
      if (!paths.includes(rel)) paths.push(rel)
    }
    if (hasHead) {
      const changed = git(repo, ['diff', '--name-only', '-z', 'HEAD'], env).split('\0').filter(Boolean)
      for (const rel of changed) paths.push(rel)
    }
    const includeUntracked = opts.includeUntracked ?? !repo.harness
    if (includeUntracked) {
      const untracked = git(repo, ['ls-files', '--others', '--exclude-standard', '-z'], env).split('\0').filter(Boolean)
      for (const rel of untracked) paths.push(rel)
    }
    for (const f of opts.extraFiles || []) addPath(f)
    const unique = [...new Set(paths)]
    if (unique.length) {
      // `git add` with an explicit list; never `add -A` on the harness work tree.
      const chunks: string[][] = []
      for (let i = 0; i < unique.length; i += 200) chunks.push(unique.slice(i, i + 200))
      for (const chunk of chunks) git(repo, ['add', '--', ...chunk], env)
    }
    const tree = git(repo, ['write-tree'], env)
    const commit = git(repo, ['commit-tree', tree, '-m', `auto mode checkpoint ${opts.sessionId} turn ${opts.seq}`], env)
    const ref = `refs/auto/${opts.sessionId}/${opts.seq}`
    git(repo, ['update-ref', ref, commit], env)
    return { ref, commit }
  } catch {
    return undefined
  } finally {
    try {
      if (existsSync(tmpIndex)) unlinkSync(tmpIndex)
    } catch {}
  }
}

export function worktreeAdd(repo: RepoRef, commit: string, dir: string): boolean {
  try {
    // git worktree add works for a normal repo and for the harness repo with its work tree set.
    if (repo.harness) {
      execFileSync('git', ['--git-dir=' + repo.gitDir, '--work-tree=' + repo.workTree, 'worktree', 'add', '--detach', dir, commit], { stdio: 'pipe' })
    } else {
      execFileSync('git', ['-C', repo.root, 'worktree', 'add', '--detach', dir, commit], { stdio: 'pipe' })
    }
    return true
  } catch {
    return false
  }
}

export function worktreeRemove(repo: RepoRef, dir: string): void {
  try {
    if (repo.harness) {
      execFileSync('git', ['--git-dir=' + repo.gitDir, '--work-tree=' + repo.workTree, 'worktree', 'remove', '--force', dir], { stdio: 'pipe' })
    } else {
      execFileSync('git', ['-C', repo.root, 'worktree', 'remove', '--force', dir], { stdio: 'pipe' })
    }
  } catch {}
}

// ---------------------------------------------------------------------------
// Auto-trash (files outside git that a write will overwrite or delete)
// ---------------------------------------------------------------------------

export function autoTrash(session: SessionRef, filePath: string, opts: { cwd?: string } = {}): string | undefined {
  const home = session.home || process.env.HOME || ''
  const abs = isAbsolute(filePath) ? resolve(filePath) : resolve(opts.cwd || session.cwd, filePath)
  if (!existsSync(abs)) return undefined
  try {
    if (!statSync(abs).isFile()) return undefined
  } catch {
    return undefined
  }
  // A tracked file in a git repo is recoverable from git/checkpoints.
  const repo = findRepo(abs, { home })
  if (repo && isTracked(repo, abs)) return undefined
  const trashRoot = join(session.agentDir, 'auto-trash', session.id)
  const rel = abs.replace(/^\/+/, '')
  const target = join(trashRoot, rel)
  try {
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(abs, target)
    return target
  } catch {
    return undefined
  }
}
