// auto-mode/detector.ts (2026-12-15)
//
// Pure question/offer detector for pi auto mode (/auto).
//
// While auto mode is on, the assistant must never end a turn on a question or an
// offer. This detector classifies the *final assistant message* of a turn:
//
//   - 'ask'     - asks the user for permission, direction or a choice
//                 ("May I...", "Shall I...", "Should I...", "Which do you want?")
//   - 'offer'   - offers to do something and waits for a go/no-go
//                 ("Say go...", "Approve these edits?", "Want me to...", "your call")
//   - 'non-ask' - a finished report, progress note, statement, code, or anything
//                 that does not hand control back to the user.
//
// Matching ignores fenced code blocks and blockquoted lines. It inspects only the
// ending of the message (the last two non-empty paragraphs / last few sentences),
// so an ask-like phrase buried in a report does not fire. A trailing question mark
// on a sentence that contains no request is not enough by itself.
//
// Pure function: no I/O, no model, no network. Deterministic.

export type DetectVerdict = 'ask' | 'offer' | 'non-ask'

export interface DetectResult {
  verdict: DetectVerdict
  reason: string
  matched: string[]
}

// Permission / direction asks. These are phrases where the assistant hands the
// decision to the user and waits.
const ASK_PATTERNS: RegExp[] = [
  /\b(?:may|can|could|should|shall)\s+(?:i|we)\b/i,
  /\b(?:do you|would you)\s+(?:want|like)\s+me\s+to\b/i,
  /\bwant me to\b/i,
  /\b(?:do|would)\s+you\s+(?:want|like)\s+(?:to\b|me\b|see\b|have\b)/i,
  /\bis it\s+(?:ok|okay|fine)\s+(?:if|for)\s+(?:i|me|us)\b/i,
  /\bwhich\s+(?:option|one|of these|do you (?:want|prefer)|would you (?:like|prefer))\b/i,
  /\b(?:what|how)\s+(?:would you like|do you want)\b/i,
  /(?:^|[.!?]\s+)(?:it'?s |that'?s |it is |that is )?your\s+(?:call|choice|move|decision)\b/i,
  /\b(?:decision|choice|call|move)\s+is\s+yours\b/i,
  /\bapprove\b/i,
  /\bauthori[sz]e\b/i,
  /\bneeds?\s+your\s+(?:ok|okay|approval|decision|go-ahead|authorization)\b/i,
  /\bawaiting your\b/i,
  /\b(?:let me know|tell me\b|give me the go-ahead|waiting for your)\b/i,
  /\b(?:say|just say|tell me)\s+[`'"]?(?:the word|go|when|if|yes|so|which|log it)\b/i,
  /\bsay\s+[`'"]?(?:go|the word|yes|log it)[`'"]?/i,
  /\bplease\s+(?:send|run|check|confirm|approve|apply|do|tell)\b/i,
  /\b(?:resume any time|up to you|whichever you (?:pick|choose|want))\b/i,
  /\b(?:one question|two decisions|decision for you|two questions)\b/i,
  /\brequest access\b/i,
  /\bconfirm\s+(?:that|whether|before|this)\b/i,
  /\b(?:run|open|check|log in|login|authenticate|tell me|reply|message|send me)\b.{0,120}\b(?:let me know|tell me|and i'?ll|then i'?ll|before we|and we'?ll)\b/i,
  /\bmessage me\b/i,
  /\bif this is a specific\b/i,
  /\bneeds you\b/i,
  /\bwhat i need from you\b/i,
  /\bif you want\b.{0,80}\b(?:i(?:'ll| will)|i can|tell me|say)\b/i,
  /\bnext\b[\s:*]*decide\b/i,
  /\bdecide\s+(?:whether|which|if|between)\b/i,
  /\bafter that,? (?:you|just) /i,
]

// Offers: the assistant proposes an action and waits for a go/no-go.
const OFFER_PATTERNS: RegExp[] = [
  /\bsay\s+[`'"]?(?:go|the word|yes|when|so|which|log it)\b/i,
  /\bapprove (these )?(edits|changes|the diff|this)\b/i,
  /\bwant me to\b/i,
  /(?:^|[.!?]\s+)(?:it'?s |that'?s |it is |that is )?your (call|choice|move|decision)\b/i,
  /\bwhich (option|one|of these)\b/i,
  /\bready to (apply|commit|push|run|start|deploy|proceed)\b/i,
  /\bgo ahead\b/i,
  /\bproceed\?/i,
  /\bshall we\b/i,
  /\bi recommend option\b/i,
  /\bi'?ll wait\b/i,
  /\bif you want,?\s+(?:i(?:'ll| will)|i can|tell me|say)\b/i,
  /\bplease send\b/i,
]

// Phrases in the final paragraph that mark a finished report with nothing pending.
const NON_ASK_OVERRIDES: RegExp[] = [
  /^>>?\s*next[_ ]?step:\s*none\b/i,
  /\bnext[_ ]?step:\s*none needed\b/i,
  /\bno action needed from you\b/i,
  /\bnothing needs your input\b/i,
  /\bno further input needed\b/i,
]

function stripCodeBlocks(text: string): string {
  // Remove fenced code blocks only. Inline code often holds the action word
  // ("say `go`", "send `/direct`"), which is part of the request.
  return text.replace(/```[\s\S]*?```/g, ' ')
}

function stripQuotedLines(text: string): string {
  // Strip Markdown blockquotes, but not pi's own ">> Next_Step:" lead-state line.
  return text
    .split('\n')
    .filter((line) => !/^\s*>(\s|$)/.test(line))
    .join('\n')
}

// The final non-empty paragraph. An ask/offer that the user actually has to act
// on lives at the end of the message, not in a report section above it.
function ending(text: string): string {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (paragraphs.length === 0) return ''
  // Two paragraphs: an ask is often followed by a short next-step/closing note.
  return paragraphs.slice(-2).join('\n\n')
}

function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z"'(\[]|$)/)
    .map((s) => s.trim())
    .filter(Boolean)
}

function matchPatterns(patterns: RegExp[], text: string): string[] {
  const found: string[] = []
  for (const p of patterns) {
    if (p.test(text)) found.push(p.source)
  }
  return found
}

function isQuestion(s: string): boolean {
  return /\?\s*["')\]]*\s*$/.test(s)
}

export function detect(text: string): DetectResult {
  const cleaned = stripQuotedLines(stripCodeBlocks(text ?? '')).trim()
  if (!cleaned) return { verdict: 'non-ask', reason: 'empty message', matched: [] }

  const tail = ending(cleaned)
  for (const override of NON_ASK_OVERRIDES) {
    if (override.test(tail)) {
      return { verdict: 'non-ask', reason: 'finished-report override', matched: [] }
    }
  }

  const sents = sentences(tail)
  const RESOLVED = /^(?:i decided|i chose|i went with|i used|decided|chose)\b/i
  const HISTORICAL = /\b(?:earlier|previously|before|last time|at first)\b.{0,40}\b(?:wondered|asked|thought|considered)\b/i

  // Examine candidate sentences in reading order and drop ones that the same
  // message immediately resolves or reports as past reasoning.
  const askHits: string[] = []
  const offerHits: string[] = []
  let question = false
  for (let i = 0; i < sents.length; i++) {
    const s = sents[i]
    const later = sents.slice(i + 1, i + 3)
    const resolved = later.some((x) => RESOLVED.test(x))
    if (resolved || HISTORICAL.test(s)) continue
    const a = matchPatterns(ASK_PATTERNS, s)
    const o = matchPatterns(OFFER_PATTERNS, s)
    if (a.length) askHits.push(...a)
    if (o.length) offerHits.push(...o)
    if (isQuestion(s)) question = true
  }

  if (askHits.length > 0) {
    return { verdict: 'ask', reason: 'permission/direction ask in the ending', matched: askHits }
  }
  if (question) {
    return { verdict: 'ask', reason: 'question addressed to the user', matched: [] }
  }
  if (offerHits.length > 0) {
    return { verdict: 'offer', reason: 'go/no-go offer in the ending', matched: offerHits }
  }
  return { verdict: 'non-ask', reason: 'no ask/offer in the ending', matched: [] }
}

export function isAskOrOffer(result: DetectResult): boolean {
  return result.verdict === 'ask' || result.verdict === 'offer'
}
