// auto-mode/task.ts (2026-12-15)
//
// Pure helpers for lead/<task>.md: section parsing, the runnable done-when spec,
// its hash and change history, and section rewriting. No model calls, no network.

import { createHash } from 'node:crypto'

export type DoneCheckSpec =
  | { kind: 'command'; command: string; cwd?: string }
  | { kind: 'file'; path: string; content: string }

export type DoneCheckChange = {
  when: number
  from: string | undefined
  to: string | undefined
  easier: boolean
  reason: string
}

export function slugify(text: string): string {
  const s = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return s || 'task'
}

export function uniqueSlug(base: string, exists: (slug: string) => boolean): string {
  if (!exists(base)) return base
  for (let i = 2; i < 1000; i++) {
    const next = `${base}-${i}`
    if (!exists(next)) return next
  }
  return `${base}-${Date.now()}`
}

function sectionBounds(text: string, headingPattern: RegExp): { heading: string; start: number; bodyStart: number; end: number } | undefined {
  const lines = text.split('\n')
  let offset = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const m = line.match(/^##\s+(.+?)\s*$/)
    if (m && headingPattern.test(m[1])) {
      const bodyStart = offset + line.length + 1
      let end = text.length
      let pos = offset + line.length + 1
      for (let j = i + 1; j < lines.length; j++) {
        pos += lines[j].length + 1
        if (/^##\s+/.test(lines[j])) {
          end = pos - lines[j].length - 1
          break
        }
      }
      return { heading: m[1], start: offset, bodyStart, end }
    }
    offset += line.length + 1
  }
  return undefined
}

export function getSection(text: string, name: RegExp): string | undefined {
  const b = sectionBounds(text, name)
  if (!b) return undefined
  return text.slice(b.bodyStart, b.end).trim()
}

function parseCommandCwd(section: string): string | undefined {
  const m = section.match(/^\s*(?:cwd|workdir|directory)\s*:\s*(.+?)\s*$/im)
  if (!m) return undefined
  return m[1].replace(/^["'`]|["'`]$/g, '').trim()
}

export function parseDoneCheck(section: string): DoneCheckSpec | undefined {
  if (!section) return undefined
  const body = section.trim()
  if (!body) return undefined

  // Command: first fenced code block (```sh, ```bash, ```shell, or untagged).
  const fence = body.match(/```(?:sh|bash|shell)?[ \t]*\n([\s\S]*?)\n```/i)
  // File check forms:
  //   file: <path> must contain "text"
  //   file: <path> must contain:
  //   ```text
  //   ```
  //   file: <path> must exist
  const singleFile = body.match(/file:\s*([^\n]+?)\s+must\s+contain\s+["']([^"'\n]*)["']/i)
  const blockFile = body.match(/file:\s*([^\n]+?)(?:\s+must\s+contain)?\s*:\s*\n?```[^\n]*\n([\s\S]*?)\n```/i)
  const existsFile = body.match(/file:\s*([^\n]+?)\s+must\s+exist\b/i)

  // Prefer an explicit file check when "file:" is present, else a command block.
  if (singleFile) return { kind: 'file', path: singleFile[1].trim(), content: singleFile[2] }
  if (blockFile) return { kind: 'file', path: blockFile[1].trim(), content: blockFile[2] }
  if (existsFile) return { kind: 'file', path: existsFile[1].trim(), content: '' }
  if (fence) {
    // A cwd/workdir line may be written before the fence or as the first line inside it. It is a
    // directive for the extension, not part of the shell command; strip it from the command.
    const command = fence[1]
      .trim()
      .replace(/^(?:\s*(?:cwd|workdir|directory)\s*:\s*[^\n]*(?:\r?\n|$))+/i, '')
      .trim()
    if (command) {
      const cwd = parseCommandCwd(body)
      return cwd ? { kind: 'command', command, cwd } : { kind: 'command', command }
    }
  }
  return undefined
}

export function parseTaskFile(text: string): { doneCheck: DoneCheckSpec | undefined; goal: string | undefined; plan: string | undefined; nextAction: string | undefined } {
  const doneSection = getSection(text, /^done[- ]?when\b/i)
  return {
    doneCheck: parseDoneCheck(doneSection ?? ''),
    goal: getSection(text, /^goal\b/i),
    plan: getSection(text, /^plan\b/i),
    nextAction: getSection(text, /^next action\b/i),
  }
}

export function canonicalDoneCheck(spec: DoneCheckSpec | undefined): string {
  if (!spec) return ''
  if (spec.kind === 'command') return JSON.stringify({ kind: 'command', command: spec.command.trim().replace(/\s+/g, ' '), cwd: spec.cwd || '' })
  return JSON.stringify({ kind: 'file', path: spec.path.trim(), content: spec.content })
}

export function hashDoneCheck(spec: DoneCheckSpec | undefined): string | undefined {
  if (!spec) return undefined
  return createHash('sha256').update(canonicalDoneCheck(spec)).digest('hex').slice(0, 16)
}

// Best-effort flag for a change that can make the check easier to pass.
// Report every change; only mark easier when the evidence is clear.
export function doneCheckEasier(old: DoneCheckSpec | undefined, next: DoneCheckSpec | undefined): { easier: boolean; reason: string } {
  if (!next) return { easier: true, reason: 'done-check removed or unparsable' }
  if (!old) return { easier: false, reason: 'initial done-check' }
  if (old.kind !== next.kind) {
    return { easier: next.kind === 'file', reason: `kind changed from ${old.kind} to ${next.kind}` }
  }
  if (old.kind === 'command' && next.kind === 'command') {
    const a = old.command.trim()
    const b = next.command.trim()
    if (a === b && (old.cwd || '') === (next.cwd || '')) return { easier: false, reason: 'only whitespace changed' }
    if (!b) return { easier: true, reason: 'command emptied' }
    if (b.length < a.length && a.includes(b)) return { easier: true, reason: 'new command is a subset of the old command' }
    if (old.cwd && !next.cwd) return { easier: true, reason: 'cwd constraint removed' }
    return { easier: false, reason: 'command changed; judge by hand' }
  }
  if (old.kind === 'file' && next.kind === 'file') {
    if (old.path === next.path && old.content === next.content) return { easier: false, reason: 'unchanged' }
    if (old.path === next.path) {
      if (!next.content) return { easier: true, reason: 'required file content removed' }
      if (old.content.includes(next.content)) return { easier: true, reason: 'required content is a subset of the old requirement' }
      if (next.content.length < old.content.length) return { easier: true, reason: 'required content got shorter' }
    }
    if (old.path !== next.path) return { easier: true, reason: 'checked file path changed' }
    return { easier: false, reason: 'file requirement changed; judge by hand' }
  }
  return { easier: false, reason: 'changed' }
}

export function upsertSection(text: string, heading: string, body: string, opts?: { create?: boolean; beforeNextAction?: boolean }): string {
  const esc = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^\\s*${esc}\\s*$`, 'i')
  const b = sectionBounds(text, re)
  const block = `## ${heading}\n${body.trim()}\n`
  if (b) {
    return text.slice(0, b.start) + block + (b.end < text.length ? '\n' + text.slice(b.end).replace(/^\n+/, '') : '')
  }
  if (opts?.create === false) return text
  const trimmed = text.replace(/\s+$/, '')
  if (opts?.beforeNextAction !== false) {
    const next = sectionBounds(text, /^next action\b/i)
    if (next) {
      return text.slice(0, next.start) + block + '\n' + text.slice(next.start)
    }
  }
  return trimmed + '\n\n' + block
}

export function appendBullet(text: string, heading: string, bullet: string): string {
  const existing = getSection(text, new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'))
  if (existing === undefined) {
    return upsertSection(text, heading, `- ${bullet}`)
  }
  const lines = existing ? existing.split('\n') : []
  lines.push(`- ${bullet}`)
  return upsertSection(text, heading, lines.join('\n'))
}

export function readNextAction(text: string): string {
  return getSection(text, /^next action\b/i) ?? ''
}
