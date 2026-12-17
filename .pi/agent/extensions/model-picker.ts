// Model picker with pinned favourites, and reviewer selection for work reviews (2026-11-19).
//
// /models            pick the session model; pinned models are listed first, in your order
// /models <search>   same, with the search pre-filled
// /reviewer          pick which model reviews work (quality-reviewer, evidence-auditor)
// /reviewer auto     a model from the other vendor than the session (the default)
// /reviewer same     the session's own model
// /reviewer clear    forget reviewers skipped after a quota/rate-limit failure (they expire at reset anyway)
// /reviewer <search> a fixed model, first match of the search
//
// pi's built-in /model is handled before extensions run, so it cannot be replaced; it keeps working.
// Preferences live in ~/.pi/agent/model-prefs.json. The reviewer is applied by rewriting the `model`
// of `subagent` calls for the reviewer agents when the call leaves it unset or "inherit"; an
// explicit model in the call is never changed, which is how the same-model fallback works.
// In Lead gate pilot sessions, use the Crew profile instead of the reviewer preference.
// Cooldown failover uses each Crew role's effective model.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { resolveCrewModel } from './delegation-nudge.ts'
import { DynamicBorder } from '@earendil-works/pi-coding-agent'
import { Container, Text, fuzzyFilter, matchesKey, truncateToWidth } from '@earendil-works/pi-tui'

const PREFS = process.env.PI_MODEL_PREFS || join(homedir(), '.pi', 'agent', 'model-prefs.json')
const MAX_VISIBLE = 14
const CREW_REVIEWERS = new Set(['reviewer', 'quality-reviewer', 'evidence-auditor'])
const CREW_REVIEW_STATUS = 'The Crew profile controls reviews.'
const leadPilotActive = () => process.env.PI_LEAD_GATE === '1' && process.env.PI_SUBAGENT_CHILD !== '1'
const FAILURE = /\b429\b|rate.?limit|quota|usage limit|hit your .*limit|limit reached|overloaded|exceeded|not found|unknown model|no api key|authenticat|unavailable/i
const AUTH_LIMIT = /Failed to authenticate|login reached its time limit|cannot be renewed|auth login|no api key/i

const DEFAULTS = {
  pinned: [
    'openai-codex/gpt-6.2-sol',
    'openai-codex/gpt-6.1-sol',
    'claude-bridge/claude-opus-5-5',
    'claude-bridge/claude-sonnet-5-5',
    'deepseek/deepseek-flash',
    'llama-swap/qwen4-35b-a3b-strata-rco-iq3xxs-256k',
    'llama-swap/qwen4-35b-a3b-ud-q4kxl-128k',
    'llama-swap/qwen4-35b-a3b-ud-q4kxl-64k-gaming',
  ],
  reviewer: { mode: 'auto' },
  reviewerThinking: 'high',
  // Session provider -> reviewer. "*" covers local models, DeepSeek, OpenRouter and the rest.
  autoMap: {
    'openai-codex': 'claude-bridge/claude-sonnet-5-5',
    'claude-bridge': 'openai-codex/gpt-6.2-sol',
    anthropic: 'openai-codex/gpt-6.2-sol',
    '*': 'openai-codex/gpt-6.2-sol',
  },
  reviewerAgents: ['quality-reviewer', 'evidence-auditor'],
  // Plan-limit failover: when a provider's plan runs out, its work moves to the other plan until the reset.
  failover: {
    'claude-bridge': 'openai-codex/gpt-6.2-sol',
    'openai-codex': 'claude-bridge/claude-sonnet-5-5',
  },
  failoverAutoContinue: true,
}

function loadPrefs() {
  try {
    if (existsSync(PREFS)) return { ...DEFAULTS, ...JSON.parse(readFileSync(PREFS, 'utf8')) }
  } catch {}
  return { ...DEFAULTS }
}

function savePrefs(prefs) {
  const tmp = PREFS + '.tmp'
  writeFileSync(tmp, JSON.stringify(prefs, null, 2) + '\n')
  renameSync(tmp, PREFS)
}

const keyOf = (m) => `${m.provider}/${m.id}`
const short = (ref) => (ref ? ref.split('/').slice(1).join('/') : '?')

function findRef(ctx, ref) {
  if (!ref) return undefined
  const slash = ref.indexOf('/')
  if (slash < 0) return undefined
  const provider = ref.slice(0, slash)
  const id = ref.slice(slash + 1)
  return ctx.modelRegistry.getAvailable().find((m) => m.provider === provider && m.id === id)
}

// Reviewers that just failed (quota, rate limit, missing model) are skipped until their reset time, so
// later reviews fall back to the session model without relying on the agent reading a note. Shared
// across sessions through a small file; entries expire on their own.
const COOLDOWN = process.env.PI_MODEL_COOLDOWN || join(homedir(), '.pi', 'agent', 'model-picker-cooldown.json')
const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000

function loadCooldown() {
  try {
    const all = JSON.parse(readFileSync(COOLDOWN, 'utf8'))
    const now = Date.now()
    return Object.fromEntries(Object.entries(all).filter(([, until]) => typeof until === 'number' && until > now))
  } catch {
    return {}
  }
}

// "resets 14:20:00" or "resets 2:20pm" -> next local occurrence of that time, else 30 minutes from now.
function resetTime(text) {
  const mins = /try again in\s*~?\s*(\d+)\s*min/i.exec(text)
  if (mins) return Date.now() + (Number(mins[1]) + 1) * 60 * 1000
  const m = /resets?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?/i.exec(text)
  if (!m) return Date.now() + DEFAULT_COOLDOWN_MS
  let h = Number(m[1]) % 24
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0)
  const t = new Date()
  t.setHours(h, Number(m[2]), 0, 0)
  if (t.getTime() <= Date.now()) t.setDate(t.getDate() + 1)
  return t.getTime()
}

function markFailed(ref, text) {
  if (!ref) return undefined
  const all = loadCooldown()
  all[ref] = resetTime(text)
  try {
    const tmp = COOLDOWN + '.tmp'
    writeFileSync(tmp, JSON.stringify(all, null, 2) + '\n')
    renameSync(tmp, COOLDOWN)
  } catch {}
  return all[ref]
}

// Plan limits are per provider (one subscription), so any cooled model of a provider cools the provider.
// Only real usage-limit messages count here; FAILURE above is broader on purpose (it decides reruns).
const PLAN_LIMIT = /usage limit|quota exceeded|rate limit \((?:five_hour|seven_day|weekly)|hit your .{0,40}limit|limit has been reached/i
const providerOf = (ref) => String(ref || '').split('/')[0]
function providerCooling(provider) {
  let until = 0
  for (const [ref, t] of Object.entries(loadCooldown())) if (providerOf(ref) === provider && t > until) until = t
  return until || undefined
}
// A subagent call that controls an existing run instead of starting one.
export function isControlCall(input) {
  if (!input || typeof input !== 'object') return false
  const action = input.action ?? input.options?.action ?? input.args?.action
  return typeof action === 'string' && action !== '' && !input.agent && !Array.isArray(input.tasks) && !Array.isArray(input.chain)
}
// Which plan an error text belongs to, when the text says so.
function limitProvider(text) {
  if (!PLAN_LIMIT.test(text) && !AUTH_LIMIT.test(text)) return undefined
  if (/ChatGPT|Codex|openai/i.test(text)) return 'openai-codex'
  if (/Claude|Anthropic/i.test(text)) return 'claude-bridge'
  return undefined
}
type SubagentSettings = { defaultModel?: string }

function readSubagentSettings(): SubagentSettings | undefined {
  try {
    return JSON.parse(readFileSync(join(homedir(), '.pi', 'agent', 'settings.json'), 'utf8')).subagents
  } catch {
    return undefined
  }
}

// A model on a plan that has run out -> the failover model, if that plan is not out too.
function failoverFor(ctx, prefs, ref) {
  const p = providerOf(ref)
  const until = providerCooling(p)
  const alt = prefs.failover?.[p]
  if (!until || !alt || providerCooling(providerOf(alt)) || !findRef(ctx, alt)) return undefined
  return { alt, until }
}

const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

// Returns { ref, why } for the reviewer of a session running `parent`; ref undefined = same model.
function resolveReviewer(ctx, prefs, parent) {
  const r = prefs.reviewer || { mode: 'auto' }
  if (r.mode === 'same') return { ref: undefined, why: 'same model (chosen with /reviewer same)' }
  let ref = r.mode === 'fixed' ? r.model : prefs.autoMap?.[parent?.provider] ?? prefs.autoMap?.['*']
  if (parent && ref === keyOf(parent)) return { ref: undefined, why: 'reviewer is the session model' }
  if (!findRef(ctx, ref)) return { ref: undefined, why: `${ref} is not available, using the session model` }
  const until = loadCooldown()[ref] || providerCooling(providerOf(ref))
  if (until) return { ref: undefined, why: `${short(ref)} failed recently and is skipped until ${clock(until)}, using the session model`, skipped: ref }
  return { ref, why: r.mode === 'fixed' ? 'chosen with /reviewer' : 'other vendor (auto)' }
}

function statusText(ctx, prefs) {
  const out = Object.entries({ 'claude-bridge': 'Claude', 'openai-codex': 'Codex' })
    .map(([p, name]) => [name, providerCooling(p)])
    .filter(([, u]) => u)
    .map(([name, u]) => ` · ${name} plan out till ${clock(u)}`)
    .join('')
  const r = prefs.reviewer || { mode: 'auto' }
  if (r.mode === 'same') return 'review: same model' + out
  const { ref } = resolveReviewer(ctx, prefs, ctx.model)
  const label = ref ? short(ref) : 'same model'
  return (r.mode === 'auto' ? `review: ${label} (auto)` : `review: ${label}`) + out
}

// The picker. mode "model" switches the session model; mode "reviewer" returns a reviewer choice.
async function pick(ctx, mode, initial) {
  const prefs = loadPrefs()
  const showReviewer = mode === 'reviewer' || !leadPilotActive()
  return ctx.ui.custom((tui, theme, keybindings, done) => {
    let query = initial || ''
    let selected = 0
    let message = ''
    const available = ctx.modelRegistry.getAvailable()
    const current = ctx.model ? keyOf(ctx.model) : ''

    const build = () => {
      const pinned = prefs.pinned.map((ref) => available.find((m) => keyOf(m) === ref)).filter(Boolean)
      const pinnedKeys = new Set(pinned.map(keyOf))
      const rest = available
        .filter((m) => !pinnedKeys.has(keyOf(m)))
        .sort((a, b) => a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id))
      let items = [...pinned, ...rest].map((m) => ({ kind: 'model', model: m, ref: keyOf(m), pinned: pinnedKeys.has(keyOf(m)) }))
      if (mode === 'reviewer') {
        const auto = resolveReviewer(ctx, { ...prefs, reviewer: { mode: 'auto' } }, ctx.model)
        items = [
          { kind: 'auto', label: `Auto: other vendor than the session (now ${auto.ref ? short(auto.ref) : 'same model'})` },
          { kind: 'same', label: 'Same as the session model' },
          ...items,
        ]
      }
      if (!query) return items
      const models = fuzzyFilter(items.filter((i) => i.kind === 'model'), query, (i) => `${i.model.id} ${i.model.provider} ${i.model.name || ''}`)
      return models
    }

    let items = build()
    const reviewer = prefs.reviewer || { mode: 'auto' }
    const clamp = () => {
      if (selected >= items.length) selected = Math.max(0, items.length - 1)
      if (selected < 0) selected = 0
    }
    if (!query) {
      const at = mode === 'reviewer'
        ? items.findIndex((i) => (reviewer.mode === 'fixed' ? i.ref === reviewer.model : i.kind === reviewer.mode))
        : items.findIndex((i) => i.ref === current)
      if (at >= 0) selected = at
    }

    const container = new Container()
    const refresh = () => {
      items = build()
      clamp()
      tui.requestRender()
    }

    const render = (width) => {
      const lines = []
      const title = mode === 'reviewer' ? 'Reviewer for work reviews' : 'Models'
      const legend = '   ★ pinned  ● current' + (showReviewer ? '  ◆ reviewer' : '')
      lines.push(theme.fg('accent', theme.bold(` ${title}`)) + theme.fg('muted', legend))
      lines.push(theme.fg('muted', ' Search: ') + query + theme.fg('accent', '▏'))
      lines.push('')
      const reviewerRef = showReviewer ? (reviewer.mode === 'fixed' ? reviewer.model : resolveReviewer(ctx, prefs, ctx.model).ref) : undefined
      const start = Math.max(0, Math.min(selected - Math.floor(MAX_VISIBLE / 2), items.length - MAX_VISIBLE))
      const end = Math.min(items.length, start + MAX_VISIBLE)
      let lastPinned = null
      for (let i = start; i < end; i++) {
        const it = items[i]
        if (!query && it.kind === 'model' && lastPinned === true && !it.pinned) lines.push(theme.fg('dim', '   ─────'))
        if (it.kind === 'model') lastPinned = it.pinned
        const cursor = i === selected ? theme.fg('accent', '› ') : '  '
        let text
        if (it.kind !== 'model') {
          const on = reviewer.mode === it.kind
          text = (on ? theme.fg('accent', '◆ ') : '  ') + it.label
        } else {
          const marks = (it.pinned ? theme.fg('warning', '★') : ' ') + (it.ref === current ? theme.fg('success', '●') : ' ') + (showReviewer ? (it.ref === reviewerRef ? theme.fg('accent', '◆') : ' ') : '')
          text = `${marks} ${it.model.id} ${theme.fg('muted', `[${it.model.provider}]`)}`
        }
        lines.push(truncateToWidth(cursor + (i === selected ? theme.bold(text) : text), width))
      }
      if (!items.length) lines.push(theme.fg('muted', '  No matching models'))
      if (items.length > MAX_VISIBLE) lines.push(theme.fg('dim', `  (${selected + 1}/${items.length})`))
      lines.push('')
      if (message) lines.push(truncateToWidth(theme.fg('success', ' ' + message), width))
      const enter = mode === 'reviewer' ? 'enter set reviewer' : 'enter switch model'
      const extra = mode === 'model' && showReviewer ? ' · alt+r make reviewer' : ''
      lines.push(truncateToWidth(theme.fg('dim', ` ${enter} · tab pin/unpin · alt+↑/↓ move pin${extra} · esc close`), width))
      return [...new DynamicBorder((s) => theme.fg('accent', s)).render(width), ...lines, ...new DynamicBorder((s) => theme.fg('accent', s)).render(width)]
    }

    const movePin = (delta) => {
      const it = items[selected]
      if (!it || it.kind !== 'model' || !it.pinned || query) return
      const idx = prefs.pinned.indexOf(it.ref)
      const to = idx + delta
      if (idx < 0 || to < 0 || to >= prefs.pinned.length) return
      prefs.pinned.splice(idx, 1)
      prefs.pinned.splice(to, 0, it.ref)
      savePrefs(prefs)
      refresh()
      selected = items.findIndex((i) => i.ref === it.ref)
    }

    return {
      capturesViewportInput: true,
      render,
      invalidate() {
        container.invalidate()
      },
      handleInput(data) {
        message = ''
        if (keybindings.matches(data, 'tui.select.cancel')) return done(null)
        if (matchesKey(data, 'alt+up') || data === '\x1b\x1b[A') return movePin(-1)
        if (matchesKey(data, 'alt+down') || data === '\x1b\x1b[B') return movePin(1)
        if (keybindings.matches(data, 'tui.select.up')) {
          selected = selected <= 0 ? items.length - 1 : selected - 1
          return tui.requestRender()
        }
        if (keybindings.matches(data, 'tui.select.down')) {
          selected = selected >= items.length - 1 ? 0 : selected + 1
          return tui.requestRender()
        }
        if (matchesKey(data, 'pageUp')) {
          selected = Math.max(0, selected - MAX_VISIBLE)
          return tui.requestRender()
        }
        if (matchesKey(data, 'pageDown')) {
          selected = Math.min(items.length - 1, selected + MAX_VISIBLE)
          return tui.requestRender()
        }
        if (matchesKey(data, 'tab')) {
          const it = items[selected]
          if (!it || it.kind !== 'model') return
          const idx = prefs.pinned.indexOf(it.ref)
          if (idx >= 0) prefs.pinned.splice(idx, 1)
          else prefs.pinned.push(it.ref)
          savePrefs(prefs)
          message = idx >= 0 ? `Unpinned ${it.model.id}` : `Pinned ${it.model.id}`
          const keep = it.ref
          refresh()
          if (!query) selected = Math.max(0, items.findIndex((i) => i.ref === keep))
          return
        }
        if (mode === 'model' && showReviewer && matchesKey(data, 'alt+r')) {
          const it = items[selected]
          if (!it || it.kind !== 'model') return
          prefs.reviewer = { mode: 'fixed', model: it.ref }
          savePrefs(prefs)
          message = `Reviewer set to ${it.model.id}`
          return tui.requestRender()
        }
        if (keybindings.matches(data, 'tui.select.confirm')) {
          const it = items[selected]
          if (!it) return
          return done(it)
        }
        if (matchesKey(data, 'backspace')) {
          query = query.slice(0, -1)
          selected = 0
          return refresh()
        }
        if (data.length === 1 && data >= ' ' && data !== '\x7f') {
          query += data
          selected = 0
          return refresh()
        }
      },
    }
  })
}

export default function (pi) {
  const rewritten = new Map()
  const routed = new Map()

  const updateStatus = (ctx) => {
    try {
      if (ctx?.hasUI !== false) ctx.ui.setStatus('reviewer', leadPilotActive() ? CREW_REVIEW_STATUS : statusText(ctx, loadPrefs()))
    } catch {}
  }

  pi.on('session_start', async (_e, ctx) => updateStatus(ctx))
  pi.on('model_select', async (_e, ctx) => updateStatus(ctx))

  pi.registerCommand('models', {
    description: leadPilotActive()
      ? `Pick a model, with pinned favourites first (tab pins). ${CREW_REVIEW_STATUS}`
      : 'Pick a model, with pinned favourites first (tab pins, alt+r makes it the reviewer)',
    handler: async (args, ctx) => {
      const choice = await pick(ctx, 'model', (args || '').trim())
      updateStatus(ctx)
      if (!choice || choice.kind !== 'model') return
      const ok = await pi.setModel(choice.model)
      if (!ok) ctx.ui.notify(`No credentials for ${choice.ref}`, 'error')
      updateStatus(ctx)
    },
  })

  pi.registerCommand('reviewer', {
    description: leadPilotActive()
      ? CREW_REVIEW_STATUS
      : 'Choose the model that reviews work: auto (other vendor), same, or a fixed model',
    handler: async (args, ctx) => {
      const arg = (args || '').trim()
      if (leadPilotActive() && arg !== 'clear') return ctx.ui.notify(CREW_REVIEW_STATUS, 'info')
      const prefs = loadPrefs()
      let choice
      if (arg === 'auto' || arg === 'same') choice = { kind: arg }
      else if (arg === 'clear') {
        try { writeFileSync(COOLDOWN, '{}\n') } catch {}
        updateStatus(ctx)
        return ctx.ui.notify('Cleared reviewer cooldowns', 'info')
      }
      else if (arg === 'status') {
        const r = resolveReviewer(ctx, prefs, ctx.model)
        ctx.ui.notify(`Reviewer: ${r.ref || 'the session model'} (${r.why})`, 'info')
        return
      } else if (arg) {
        const hits = fuzzyFilter(ctx.modelRegistry.getAvailable(), arg, (m) => `${m.id} ${m.provider}`)
        if (!hits.length) return ctx.ui.notify(`No model matches "${arg}"`, 'error')
        choice = { kind: 'model', ref: keyOf(hits[0]) }
      } else choice = await pick(ctx, 'reviewer')
      if (!choice) return updateStatus(ctx)
      prefs.reviewer = choice.kind === 'model' ? { mode: 'fixed', model: choice.ref } : { mode: choice.kind }
      savePrefs(prefs)
      updateStatus(ctx)
      const r = resolveReviewer(ctx, prefs, ctx.model)
      ctx.ui.notify(`Reviews now use ${r.ref || 'the session model'} (${r.why})`, 'info')
    },
  })

  pi.on('tool_call', async (event, ctx) => {
    if (event.toolName !== 'subagent' || !event.input) return undefined
    if (isControlCall(event.input)) return undefined // status, interrupt, resume ... start no run
    const prefs = loadPrefs()
    const agents = new Set(prefs.reviewerAgents || [])
    const leadPilot = leadPilotActive()
    let params = event.input
    if (leadPilot) {
      try {
        const { flattenSubagentToolOptions } = await import('../npm/node_modules/pi-subagents/src/extension/subagent-options.js')
        const { loadConfig } = await import('../npm/node_modules/pi-subagents/src/extension/config.js')
        const { resolveDisabledFeatureSurface } = await import('../npm/node_modules/pi-subagents/src/shared/disabled-features.js')
        params = flattenSubagentToolOptions(event.input, resolveDisabledFeatureSurface(loadConfig()))
      } catch { return undefined }
    }
    const targets = [event.input, ...(Array.isArray(params.tasks) ? params.tasks : []), ...(Array.isArray(params.chain) ? params.chain : [])]
    const reviewer = leadPilot ? undefined : resolveReviewer(ctx, prefs, ctx.model)
    const parent = ctx.model ? keyOf(ctx.model) : undefined
    for (const t of targets) {
      if (!t || typeof t !== 'object' || (leadPilot && !t.agent)) continue
      if (leadPilot && (CREW_REVIEWERS.has(t.agent) || agents.has(t.agent)) && t.model === 'inherit') delete t.model
      if (leadPilot || !agents.has(t.agent)) {
        // Move off the effective model's plan if it has run out.
        const cwd = leadPilot ? t.cwd ?? params.cwd : undefined
        const model = leadPilot
          ? await resolveCrewModel(ctx, t.agent, ctx.model, t.model, typeof cwd === 'string' ? resolve(ctx.cwd, cwd) : ctx.cwd, params.agentScope)
          : (t.model && t.model !== 'inherit' ? t.model : t.model === 'inherit' ? (parent || '') : readSubagentSettings()?.defaultModel || parent || '')
        if (leadPilot && !model) continue
        const [base, thinking] = String(model).split(':')
        const f = base && failoverFor(ctx, prefs, base)
        if (f) {
          t.model = thinking ? `${f.alt}:${thinking}` : f.alt
          routed.set(event.toolCallId, `${t.agent} moved from ${short(base)} to ${short(f.alt)}: the ${providerOf(base)} plan is at its limit until ${clock(f.until)}`)
        }
        continue
      }
      if (t.model && t.model !== 'inherit') continue
      const { ref, why, skipped } = reviewer!
      if (!ref) {
        // Same-model review: pin "inherit" so subagents.defaultModel (the worker default) cannot claim the reviewer.
        t.model = 'inherit'
        // Cooldown fallback: the call keeps the session model; record it so the result note can say so.
        if (skipped) rewritten.set(event.toolCallId, { ref: undefined, skipped, why, parent })
        continue
      }
      t.model = prefs.reviewerThinking ? `${ref}:${prefs.reviewerThinking}` : ref
      rewritten.set(event.toolCallId, { ref, why, parent })
    }
    return undefined
  })

  // Record plan limits seen in any subagent result, so later calls avoid that plan.
  pi.on('tool_result', async (event) => {
    if (event.toolName !== 'subagent') return undefined
    const text = (event.content || []).map((c) => (c.type === 'text' ? c.text : '')).join('\n')
    // A status/interrupt/resume result can quote an old run's limit error ("resets 9:30pm" read
    // the next day put Claude on cooldown for 11 h, 2026-12-17); only launches report fresh limits.
    const p = isControlCall(event.input) ? undefined : limitProvider(text)
    if (p && !providerCooling(p)) markFailed(`${p}/*`, text)
    const note = routed.get(event.toolCallId)
    routed.delete(event.toolCallId)
    if (!note || rewritten.has(event.toolCallId)) return undefined
    return {
      content: [...(event.content || []), { type: 'text', text: `\n\n[model-picker] ${note}.` }],
      details: event.details,
      ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
    }
  })

  // Main session: when the session's plan runs out, switch to the failover model, continue, and switch back
  // at the first prompt after the reset.
  let returnTo = undefined
  pi.on('agent_end', async (event, ctx) => {
    const last = [...(event.messages || [])].reverse().find((m) => m.role === 'assistant')
    if (!last || last.stopReason !== 'error' || !ctx.model) return undefined
    const text = String(last.errorMessage || '')
    const authFailure = AUTH_LIMIT.test(text)
    if (!PLAN_LIMIT.test(text) && !authFailure) return undefined
    const from = keyOf(ctx.model)
    markFailed(from, text)
    const prefs = loadPrefs()
    const f = failoverFor(ctx, prefs, from)
    const why = authFailure ? 'needs sign-in' : 'hit its plan limit'
    if (!f) {
      ctx.ui.notify(`${short(from)} ${why} and no failover model is free`, 'warning')
      return undefined
    }
    const ok = await pi.setModel(findRef(ctx, f.alt))
    if (!ok) return undefined
    if (!returnTo) returnTo = { ref: from, until: f.until }
    ctx.ui.notify(`${short(from)} ${why}; switched to ${short(f.alt)} until ${clock(f.until)}`, 'warning')
    updateStatus(ctx)
    if (prefs.failoverAutoContinue) {
      pi.sendUserMessage(
        `[model-picker] ${short(from)} ${why} until ${clock(f.until)}. Thus, this session now uses ` +
          `${short(f.alt)}. Continue the task from the point where it stopped. Do not do finished steps again.`,
        { deliverAs: 'followUp' },
      )
    }
    return undefined
  })
  pi.on('input', async (event, ctx) => {
    if (!returnTo || Date.now() < returnTo.until || providerCooling(providerOf(returnTo.ref))) return undefined
    const back = findRef(ctx, returnTo.ref)
    returnTo = undefined
    if (back && (await pi.setModel(back))) {
      ctx.ui.notify(`Plan reset: back on ${back.id}`, 'info')
      updateStatus(ctx)
    }
    return undefined
  })

  pi.on('tool_result', async (event, ctx) => {
    const info = rewritten.get(event.toolCallId)
    if (!info) return undefined
    rewritten.delete(event.toolCallId)
    const text = (event.content || []).map((c) => (c.type === 'text' ? c.text : '')).join('\n')
    const failed = event.isError || (FAILURE.test(text) && !/Review verdict:\s*(PASS|FIX|INCOMPLETE)/.test(text))
    let note
    if (!info.ref) {
      note = failed
        ? `\n\n[model-picker] Same-model review (${info.why}) also failed → tell user: review not available.`
        : `\n\n[model-picker] Session model ${short(info.parent)} did review: ${info.why}. ` +
          `Final answer: say review used same model because ${short(info.skipped)} unavailable.`
    } else if (failed) {
      const until = markFailed(info.ref, text)
      note =
        `\n\n[model-picker] Review on ${info.ref} (${info.why}) failed → ${short(info.ref)} benched until ${clock(until)}. ` +
        `Rerun once with model "inherit" (= session model ${short(info.parent)}). ` +
        `Final answer: say review used same model because ${short(info.ref)} unavailable.`
      if (ctx) updateStatus(ctx)
    } else note = `\n\n[model-picker] ${info.ref} did the review (${info.why}).`
    return {
      content: [...(event.content || []), { type: 'text', text: note }],
      details: event.details,
      ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
    }
  })
}
