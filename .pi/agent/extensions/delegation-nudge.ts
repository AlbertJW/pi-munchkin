// delegation-nudge: keeps a Claude orchestrator session from doing all the work in its own context.
//
// Why: the 2026-11-20 mekfite session (Opus/Sonnet main) made ~1,100 direct tool calls and only
// 10 subagent calls (all reviews); 739 of 1,140 turns ran above 100k context and it drifted.
// APPEND_SYSTEM.md "Delegation: orchestrator mode" sets the policy; this extension reminds the
// model at the moment it slips, by appending a short note to a tool result:
//   - after every NUDGE_EVERY direct work tool calls since the user's last prompt;
//   - each time direct tool output since that prompt passes another VOLUME_STEP characters
//     (catches 'cat everything in two calls', which the call count misses);
//   - once each time the context crosses another CONTEXT_STEP tokens above CONTEXT_START.
// Only for orchestrator providers (default: claude-bridge), never inside subagent children.
// Env overrides: PI_ORCH_PROVIDERS (comma list), PI_ORCH_NUDGE_EVERY, PI_ORCH_CONTEXT_START,
// PI_ORCH_CONTEXT_STEP, PI_ORCH_NUDGE=0 to disable.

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
    `\n\n[orchestrator] You have pulled ~${k}k tokens of raw tool output into the main context since the user's ` +
    `last message. Reading many files or long logs is a scout's job: brief a scout (or worker) to read them and ` +
    `return the distilled points with file:line references, and read only those lines yourself.`
  )
}

export function textLength(content: any[]): number {
  let n = 0
  for (const part of content || []) if (part && typeof part.text === 'string') n += part.text.length
  return n
}

export function callNote(count: number): string {
  return (
    `\n\n[orchestrator] ${count} direct tool calls since the user's last message. You are the orchestrator: ` +
    `if the rest of this step needs more reading, building, testing or debugging, hand it to a subagent ` +
    `(scout for recon, worker for edits/builds/tests, researcher for the web) with a brief and a file-based ` +
    `output contract, and keep this context for decisions. Continue directly only if it is truly 1-2 more calls.`
  )
}

export function contextNote(tokens: number): string {
  const k = Math.round(tokens / 1000)
  return (
    `\n\n[orchestrator] Context is ~${k}k tokens. Everything you read now is re-sent every turn and blurs at ` +
    `compaction. Delegate remaining work to subagents; write decisions and open items to the task's notes ` +
    `file; at the next verified milestone suggest /blackhole to the user.`
  )
}

function active(ctx: any): boolean {
  if (process.env.PI_ORCH_NUDGE === '0') return false
  if (process.env.PI_SUBAGENT_CHILD === '1') return false
  const provider = ctx?.model?.provider
  return Boolean(provider && PROVIDERS.has(provider))
}

export default function (pi: any) {
  let calls = 0
  let band = -1
  let chars = 0
  let volBand = 0

  const reset = () => { calls = 0; chars = 0; volBand = 0 }
  pi.on('session_start', () => { reset(); band = -1 })
  pi.on('before_agent_start', (event: any) => {
    if (event?.messageType === 'user') reset()
    return undefined
  })

  pi.on('tool_result', (event: any, ctx: any) => {
    if (!active(ctx) || EXEMPT.has(event?.toolName)) return undefined
    calls += 1
    let note = ''
    if (shouldNudgeCalls(calls)) note += callNote(calls)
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
