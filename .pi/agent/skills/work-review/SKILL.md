---
name: work-review
description: Finish substantial tasks in code, research, text, analysis or plans. Then correct the real findings of one new independent reviewer in a limited loop, one step after the other. Do not use for very small requests.
---

<!-- Style: caveman + causal chains (see ~/.pi/agent/AGENTS.md "Prompt style"). -->

# Work + review

Parent does task, only writer. Parent self-checks → one fresh `quality-reviewer` checks deliverable.
Global AGENTS.md = standing user permission for this flow. Explicit user restriction wins.
Flow grants no new external actions, purchases, publishing, or bigger scope.

## Work + evidence

Find wanted result, acceptance criteria, key constraints. Use project conventions + existing domain tools. Pick checks that fit:

| Deliverable | Evidence |
| --- | --- |
| Code/config | current source or diff, repro if any, related builds/tests + exit status |
| Research/facts | links + passages from original sources, dates, scope, supported claims vs inference, leftover doubt |
| Numbers/data | input origin, units, formulas/queries, reconciling totals, independent spot calcs, real results |
| Text/docs | audience, purpose, constraints, exact draft, accuracy vs sources, export if layout matters |
| Plan/recommendation | requirements, assumptions, dependencies, trade-offs, feasibility, evidence for changing facts |
| Visual/interactive | captures you looked at, checks of requested interactions/states → load `../visual-qa/SKILL.md` |

- Only rows that apply. Not every step every request.
- Short draft/answer → paste into brief. No file just for review.

Code → `lens_diagnostics` on changed files after each big edit group (current schema). Coverage partial → project tests + observed behavior = acceptance evidence.
Old finding → re-read its location once. No accept/fix loop on stale findings.

## One independent review

1. Delegation deferred → `subagents_enable` → `subagent` next model turn.
2. Start review only when deliverable + checks ready.
3. Wait for review before editing again. No other subagents meanwhile.

Start `quality-reviewer` via installed schema:
- `options: { context: "fresh" }` (`context` lives in `options`);
- `model: "inherit"`;
- exact project `cwd`;
- bounded task;
- `async: false` → parent waits for this one reviewer.

Reviewer model = user's choice (`/reviewer`, or `/local`/`/cloud` mode) → model-picker swaps it in for `"inherit"` → tool result names reviewing model. That choice = user permission for reviewer model → never pick another yourself.

- Result says reviewer unavailable → follow its note → retry once with explicit session model it names → final answer says review used same model.
- Read final verdict before continuing.
- Reviewer running → no other reviewers, background model helpers, or inference requests.
- Subagent reports blocking problem → return that problem. No replacement, no polling.

Clean brief:
- Original request, acceptance criteria, related instructions. No own reasoning, no "it's correct".
- Exact deliverable + review scope.
  - Code → changed files + reviewable diff/patch. Keep user's earlier changes separate.
  - No Git → before/after evidence or explicit file list.
- Key evidence: real check results, source URLs, calc inputs/outputs, captures. Paths + enough context.
- Known failures, limits, assumptions.
  - Images → confirm selected model + `read` deliver pixels. Text-only reviewer can't judge visuals → ask for INCOMPLETE on those criteria, not fake visual review.
  - No session-model change without user permission.

- Artifacts → project scratch location or temp dir.
- Never stage, commit, stash, revert, or rewrite user's work for a clean diff.
- Deliverable already exists → examine + gather evidence. Don't rebuild.

## Fix + stop

Finding = hypothesis → check vs current evidence.
- Real in-scope defect → fix. Wrong finding → show evidence why.
- No extra pass for style preferences, hypothetical problems, unrelated cleanup.

After big fixes: rerun affected checks → one fresh review of fixes + results.

**Max two reviewer passes per task.** Important defects/gaps remain → report them + real status. No third pass, no "success", no scope growth.

Reviewer can't start or can't see evidence → report independent review missing/incomplete → do remaining useful checks. Never call self-review a second-agent review.

End: result, checks done, review result, remaining limits.
Normal subagent exit or reviewer PASS ≠ the result user asked for.
