// Local GPU guard (2026-11-16).
//
// When this session's model is served by the local llama-swap router, commands that start another model or stop
// the router can evict it. Check bash, bg_run and fused write/edit.then_run before execution (including before
// a fused file mutation). After each checked tool returns, report a detected model eviction. For bg_run this
// checks launch only, not the eventual job lifetime. This is a heuristic availability guard, not a sandbox.
// It does nothing for non-local session models. GPU_GUARD_OK=1 explicitly bypasses the command check.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'

const ROUTER = 'http://127.0.0.1:8080'
const LOCAL_PROVIDER = 'llama-swap'
const OVERRIDE = /\bGPU_GUARD_OK=1\b/
// Router endpoints that never load or unload anything.
const READ_ONLY = /(?:127\.0\.0\.1|localhost):8080\/(?:running|health|v1\/models|logs)\b/g
const ROUTER_REF = /(?:127\.0\.0\.1|localhost|0\.0\.0\.0):8080\b/
const DIRECT = [
  [/\b(?:systemctl|service)\b[^\n;|&]*\b(?:restart|stop|start|kill|reload)\b[^\n;|&]*llama-swap/, 'it restarts or stops the llama-swap router'],
  [/\b(?:pkill|killall|kill)\b[^\n;|&]*(?:llama|strata)/, 'it kills a local model process'],
  [/strata[^\s]*\/serve\/server\.py/, 'it starts a Strata server'],
  [/(?:run-router|update-stack)\.sh\b/, 'it restarts the local model stack'],
]
const MODEL_BINARIES = /^(?:llama-server|llama-cli|llama-bench|llama-swap)$/
// Signs inside a script or test file that it talks to, starts or stops a local model.
const FILE_HINTS = [
  /\bllama-server\b/,
  /systemctl[^\n]*llama-swap/,
  /serve\/server\.py/,
  /from clip_browser import[^\n]*\bpipeline\b|clip_browser\.pipeline/,
]
const RUNNERS = /^(?:python[\d.]*|bash|sh|zsh|uv|pytest|py\.test|timeout|nohup|env|nice|systemd-run|time)$/
const SKIP_DIRS = new Set(['.venv', 'venv', 'node_modules', '.git', '__pycache__', 'site-packages', '.tox'])
const MAX_FILE = 1024 * 1024
const MAX_TEST_FILES = 400

function usesRouter(text) {
  return ROUTER_REF.test(text.replace(READ_ONLY, ''))
}

function fileUsesRouter(path, followImports = true) {
  try {
    const st = statSync(path)
    if (!st.isFile() || st.size > MAX_FILE) return false
    const text = readFileSync(path, 'utf8')
    if (usesRouter(text) || FILE_HINTS.some((re) => re.test(text))) return true
    if (!followImports || !path.endsWith('.py')) return false
    // One level of sibling imports: a script often reaches the router through a helper module next to it.
    const dir = resolve(path, '..')
    for (const m of text.matchAll(/^\s*(?:from|import)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      const sibling = join(dir, m[1] + '.py')
      if (existsSync(sibling) && fileUsesRouter(sibling, false)) return true
    }
    return false
  } catch {
    return false
  }
}

function expand(token, cwd) {
  let t = token.replace(/^['"]|['"]$/g, '')
  if (t === '~' || t.startsWith('~/')) t = join(homedir(), t.slice(1))
  return isAbsolute(t) ? t : resolve(cwd, t)
}

function testFilesUsingRouter(root) {
  const hits = []
  let seen = 0
  const walk = (dir, depth) => {
    if (depth > 5 || seen >= MAX_TEST_FILES || hits.length >= 3) return
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (seen >= MAX_TEST_FILES || hits.length >= 3) return
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(join(dir, e.name), depth + 1)
      } else if (/^(?:test_.*|.*_test|conftest)\.py$/.test(e.name)) {
        seen++
        if (fileUsesRouter(join(dir, e.name))) hits.push(join(dir, e.name))
      }
    }
  }
  try {
    if (statSync(root).isFile()) return fileUsesRouter(root) ? [root] : []
  } catch {
    return []
  }
  walk(root, 0)
  return hits
}

// Returns a reason string when the command would disturb the local model, otherwise null.
export function check(command, startCwd) {
  if (!command || OVERRIDE.test(command)) return null
  for (const [re, why] of DIRECT) if (re.test(command)) return why
  if (usesRouter(command)) return 'it sends a request to the local model router on port 8080'

  let cwd = startCwd
  for (const segment of command.split(/&&|\|\||[;\n|]/)) {
    const tokens = segment.trim().split(/\s+/).filter(Boolean)
    while (tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens.shift()
    if (!tokens.length) continue
    if (tokens[0] === 'cd' && tokens[1]) {
      const next = expand(tokens[1], cwd)
      if (existsSync(next)) cwd = next
      continue
    }
    const head = basename(tokens[0])
    const binary = tokens.find((t, i) => MODEL_BINARIES.test(basename(t)) && tokens.slice(0, i).every((p) => RUNNERS.test(basename(p)) || p.startsWith('-') || /^\d+[smh]?$/.test(p)))
    if (binary) return 'it starts a llama.cpp or llama-swap process'
    const isScript = /\.(?:py|sh)$/.test(tokens[0])
    if (!RUNNERS.test(head) && !isScript) continue

    const isPytest = tokens.some((t) => /^(?:pytest|py\.test)$/.test(basename(t)))
    if (isPytest) {
      const at = tokens.findIndex((t) => /^(?:pytest|py\.test)$/.test(basename(t)))
      const targets = tokens
        .slice(at + 1)
        .filter((t) => !t.startsWith('-'))
        .map((t) => expand(t.split('::')[0], cwd))
        .filter((p) => existsSync(p))
      for (const target of targets.length ? targets : [cwd]) {
        const hits = testFilesUsingRouter(target)
        if (hits.length) return `the tests it runs reference the local model router (${hits.map((h) => basename(h)).join(', ')})`
      }
      continue
    }
    for (const token of tokens) {
      if (!/\.(?:py|sh)['"]?$/.test(token)) continue
      const path = expand(token, cwd)
      if (existsSync(path) && fileUsesRouter(path)) return `the script ${basename(path)} calls the local model router or starts a model process`
    }
  }
  return null
}

async function loaded() {
  try {
    const res = await fetch(`${ROUTER}/running`, { signal: AbortSignal.timeout(1500) })
    const data = await res.json()
    return (data.running || []).map((m) => m.model)
  } catch {
    return null
  }
}

function isLocal(ctx) {
  const model = ctx?.model
  if (!model) return false
  return model.provider === LOCAL_PROVIDER || String(model.baseUrl || '').includes('127.0.0.1:8080')
}

// Fused commands must be checked on the outer event: SoL executes raw bash internally.
export function commandFor(event: { toolName: string; input?: { command?: unknown; then_run?: { command?: unknown } | null } }) {
  if (event.toolName === 'bash' || event.toolName === 'bg_run') return String(event.input?.command || '')
  if (event.toolName === 'write' || event.toolName === 'edit') {
    const command = event.input?.then_run?.command
    return typeof command === 'string' ? command : null
  }
  return null
}

export default function (pi) {
  const before = new Map()
  pi.on('session_start', () => before.clear())
  pi.on('session_shutdown', () => before.clear())
  pi.on('agent_settled', () => before.clear())

  pi.on('tool_call', async (event, ctx) => {
    const command = commandFor(event)
    if (command === null || !isLocal(ctx)) return undefined
    const cwd = event.toolName === 'bg_run' && event.input?.cwd
      ? resolve(ctx.cwd || process.cwd(), String(event.input.cwd))
      : ctx.cwd || process.cwd()
    let why = check(command, cwd)
    // Native spawn and foreign bash can resolve a relative bg_run cwd from different roots.
    if (!why && event.toolName === 'bg_run' && event.input?.cwd && !isAbsolute(String(event.input.cwd))) {
      why = check(command, resolve(process.cwd(), String(event.input.cwd)))
    }
    // Check incoming mutations before SoL changes disk. Otherwise a harmless old script can be replaced
    // with router code and immediately executed. Plain mutations remain allowed for separate inspection.
    if (!why && !OVERRIDE.test(command) && (event.toolName === 'write' || event.toolName === 'edit')) {
      let content = String(event.input?.content || '')
      if (event.toolName === 'edit') {
        const edits = Array.isArray(event.input?.edits) ? event.input.edits : [event.input || {}]
        content = edits.map((edit) => String(edit.newText || '')).join('\n')
        // Also inspect a bounded prospective body, so references assembled across edit boundaries are visible.
        try {
          const path = expand(String(event.input?.path || ''), ctx.cwd || process.cwd())
          if (statSync(path).isFile() && statSync(path).size <= MAX_FILE) {
            let prospective = readFileSync(path, 'utf8')
            for (const edit of edits) {
              if (typeof edit.oldText === 'string' && edit.oldText && typeof edit.newText === 'string') {
                prospective = prospective.split(edit.oldText).join(edit.newText)
              }
            }
            content += '\n' + prospective
          }
        } catch { /* Incoming fragments still checked when the target is absent or unreadable. */ }
      }
      if (usesRouter(content) || FILE_HINTS.some((re) => re.test(content))) {
        why = 'the file changed before this command references the local model router or starts a model process; change it without then_run first'
      }
    }
    if (why) {
      return {
        block: true,
        reason:
          `Blocked by local-gpu-guard: ${why}. You run on the local model ${ctx.model.id}. This command can unload it. ` +
          `Then your next turn waits some minutes for a cold reload. Do the work without calls to local models. ` +
          `Read-only router checks, for example /running, are permitted. Or leave this step for the user. ` +
          `Make sure that the command does not load, unload or restart a local model (for example, the tests use stubs). ` +
          `Then run it again with the prefix GPU_GUARD_OK=1.`,
      }
    }
    const running = await loaded()
    if (running) before.set(event.toolCallId, running)
    return undefined
  })

  pi.on('tool_result', async (event, ctx) => {
    if (!before.has(event.toolCallId)) return undefined
    const was = before.get(event.toolCallId)
    before.delete(event.toolCallId)
    if (!was || !isLocal(ctx) || !was.includes(ctx.model.id)) return undefined
    const now = await loaded()
    if (!now || now.includes(ctx.model.id)) return undefined
    const note =
      `\n\n[local-gpu-guard] This command unloaded your own model (${ctx.model.id}) from the local router` +
      (now.length ? `. Now ${now.join(', ')} is loaded` : '') +
      `. The next turn needs a cold reload with no prompt cache. Do not run this type of command again in this session.`
    return {
      content: [...(event.content || []), { type: 'text', text: note }],
      details: event.details,
      ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
    }
  })
}
