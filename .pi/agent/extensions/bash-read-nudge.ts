// ste-ok: leading model-facing
// bash-read-nudge (2026-12-08).
//
// A token audit of 124 sessions found that bash file dumps (cat, sed -n, head) were about a quarter of all bash
// output. They also carry no hashline anchors, so the model must read the file again before it can edit it.
//
// This hook refuses a bash call that only dumps one file, and gives the equivalent `read` call.
//
// Only a single plain command is refused (an optional leading `cd DIR &&` is permitted). Pipelines, chains,
// redirects, heredocs, globs, tail (logs) and multi-file commands pass unchanged. Prefix READ_OK=1 to bypass.
//
// ASD-STE100 (see ~/.pi/agent/STE_STYLE.md) for the model-facing text.

const OVERRIDE = /^\s*READ_OK=1\b/

function shellWords(s: string): string[] | null {
  const out: string[] = []
  let cur = ''
  let quote: string | null = null
  let has = false
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === "'" || ch === '"') {
      quote = ch
      has = true
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur)
      cur = ''
      has = false
    } else {
      cur += ch
      has = true
    }
  }
  if (quote) return null
  if (has || cur) out.push(cur)
  return out
}

export interface ReadSuggestion {
  path: string
  offset?: number
  limit?: number
}

// Returns the equivalent read, or null if the command is not a plain single-file dump.
export function asFileDump(command: string): ReadSuggestion | null {
  if (OVERRIDE.test(command)) return null
  let c = command.trim()
  // Permit one leading `cd DIR &&` (a common prefix); any other chain or pipe passes.
  c = c.replace(/^cd\s+[^;&|<>`$()]+?\s*&&\s*/, '')
  if (/[|;&<>`$(){}*?\[\]\n]/.test(c)) return null
  const w = shellWords(c)
  if (!w || w.length < 2) return null
  const [cmd, ...args] = w
  if (cmd === 'cat') {
    if (args.length !== 1 || args[0].startsWith('-')) return null
    return { path: args[0] }
  }
  if (cmd === 'head') {
    let n = 10
    const files: string[] = []
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (a === '-n' && /^\d+$/.test(args[i + 1] || '')) n = Number(args[++i])
      else if (/^-n?\d+$/.test(a)) n = Number(a.replace(/^-n?/, ''))
      else if (a.startsWith('-')) return null
      else files.push(a)
    }
    if (files.length !== 1) return null
    return { path: files[0], offset: 1, limit: n }
  }
  if (cmd === 'sed') {
    if (args.length !== 3 || args[0] !== '-n') return null
    const m = /^(\d+)(?:,(\d+))?p$/.exec(args[1])
    if (!m || args[2].startsWith('-')) return null
    const a = Number(m[1])
    const b = m[2] ? Number(m[2]) : a
    if (b < a) return null
    return { path: args[2], offset: a, limit: b - a + 1 }
  }
  return null
}

export function suggestionText(s: ReadSuggestion): string {
  const parts = [`path: ${JSON.stringify(s.path)}`]
  if (s.offset !== undefined) parts.push(`offset: ${s.offset}`)
  if (s.limit !== undefined) parts.push(`limit: ${s.limit}`)
  return `read({ ${parts.join(', ')} })`
}

export default function (pi: any) {
  pi.on('tool_call', async (event: any) => {
    if (event.toolName !== 'bash') return undefined
    const s = asFileDump(String(event.input?.command || ''))
    if (!s) return undefined
    return {
      block: true,
      reason:
        `Blocked by bash-read-nudge: this command only shows a file. Use ${suggestionText(s)} in its place. ` +
        '`read` gives anchors for `replace` and `insert`, and it limits large output. ' +
        'For code, `read_symbol` or `module_report` can give less text. ' +
        'Put `READ_OK=1 ` before the command only if the user asked for that exact shell command.',
    }
  })
}
