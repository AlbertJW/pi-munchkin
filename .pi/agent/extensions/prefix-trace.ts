// prefix-trace: observe-only diagnostics for local-model prefix-cache breaks (2026-12-13, Qwen4 audit).
// For each request to the local llama-swap model it logs HASHES ONLY (no prompt text) of the system message,
// the tool list and every message, and where the prompt first differs from this process's previous request.
// It never modifies the payload (always returns undefined) and swallows its own errors.
// Output: ~/.pi/agent/prefix-trace/YYYY-MM-DD.jsonl   Disable: PI_PREFIX_TRACE=0 or delete this file.
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const h = (v: unknown) => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v ?? null)).digest('hex').slice(0, 12)

type Snap = { sys: string; tools: string; toolNames: string[]; msgs: string[]; model: string }

export default function (pi: any) {
  if (process.env.PI_PREFIX_TRACE === '0') return
  const dir = join(homedir(), '.pi', 'agent', 'prefix-trace')
  let prev: Snap | undefined
  let seq = 0
  pi.on('before_provider_request', (event: any) => {
    try {
      const p = event?.payload
      const model = String(p?.model ?? '')
      if (!/qwen4/i.test(model) || !Array.isArray(p?.messages)) return undefined
      const msgs: any[] = p.messages
      const sysIdx = msgs.findIndex((m) => m?.role === 'system' || m?.role === 'developer')
      const toolNames: string[] = (p.tools ?? []).map((t: any) => t?.function?.name ?? t?.name ?? '?')
      const cur: Snap = {
        model,
        sys: sysIdx >= 0 ? h(msgs[sysIdx].content) : '-',
        tools: h(p.tools ?? []),
        toolNames,
        // role + content + replayed reasoning + tool calls: everything the chat template renders
        msgs: msgs.map((m) => h([m?.role, m?.content, m?.reasoning_content ?? m?.reasoning ?? null, m?.tool_calls ?? null, m?.tool_call_id ?? null])),
      }
      const rec: Record<string, unknown> = {
        t: new Date().toISOString(), pid: process.pid, child: process.env.PI_SUBAGENT_CHILD === '1', seq: ++seq,
        n_msgs: msgs.length, sys: cur.sys, sys_chars: sysIdx >= 0 ? String(msgs[sysIdx].content ?? '').length : 0,
        tools: cur.tools, n_tools: toolNames.length,
        kwargs: h([p.reasoning_effort ?? null, p.chat_template_kwargs ?? null]),
      }
      if (prev) {
        rec.sys_changed = prev.sys !== cur.sys
        rec.tools_changed = prev.tools !== cur.tools
        if (rec.tools_changed) {
          rec.tools_added = toolNames.filter((n) => !prev!.toolNames.includes(n))
          rec.tools_removed = prev.toolNames.filter((n) => !toolNames.includes(n))
          rec.tools_reordered = (rec.tools_added as string[]).length === 0 && (rec.tools_removed as string[]).length === 0
        }
        let i = 0
        while (i < prev.msgs.length && i < cur.msgs.length && prev.msgs[i] === cur.msgs[i]) i++
        rec.first_diff_msg = i                       // == prev n_msgs means the old prompt is an exact prefix
        rec.prev_n_msgs = prev.msgs.length
        if (i < prev.msgs.length && i < msgs.length) rec.first_diff_role = msgs[i]?.role
      }
      prev = cur
      mkdirSync(dir, { recursive: true })
      appendFileSync(join(dir, new Date().toISOString().slice(0, 10) + '.jsonl'), JSON.stringify(rec) + '\n')
    } catch { /* diagnostics must never break a request */ }
    return undefined
  })
}
