---
name: work-review
description: Complete substantive coding, research, writing, analysis or planning tasks, then resolve concrete findings from a fresh independent reviewer in a bounded sequential loop. Skip trivial requests.
---

# Work and review

The parent executes the task and is the sole writer. One fresh `quality-reviewer` checks the deliverable after the parent's own validation. This workflow has the user's standing authorization in global AGENTS.md; an explicit user restriction overrides it. It does not authorize new external actions, purchases, publication or a larger task.

## Do the work and gather evidence

Identify the user's intended outcome, acceptance criteria and material constraints. Use existing project conventions and domain tools. Match the checks to the deliverable:

| Deliverable | Useful evidence |
| --- | --- |
| Code or configuration | Current source/diff, a specific reproduction where applicable, relevant build/tests and exit status |
| Research or factual analysis | Original source links and passages, dates, scope, supported claims versus inference, unresolved uncertainty |
| Numerical or data work | Input provenance, units, formulas/queries, reconciled totals, independent spot calculations and actual results |
| Writing or documents | The requested audience/purpose/constraints, the exact draft, source fidelity and a rendered export when layout matters |
| Plan or recommendation | Requirements, assumptions, dependencies, tradeoffs, feasibility and evidence for changing facts |
| Visual or interactive output | Inspected captures and the requested interaction/state checks; load `../visual-qa/SKILL.md` |

Use only the rows relevant to the actual task. Do not add all of these ceremonies to every request. For a short draft or answer, pass the candidate text directly in the review brief; do not create an extra file just to review it.

For code, run `lens_diagnostics` on changed files after a meaningful edit batch, using its current schema. Its coverage may be incomplete; project tests and observed behavior remain the acceptance evidence. Re-read a stale finding's location once instead of repeatedly acknowledging or repairing an obsolete finding.

## Request one independent review

If delegation is deferred, call `subagents_enable`, then use `subagent` on the next model turn. Launch only after the deliverable and checks are ready. Wait for review before editing again; do not launch other children alongside it.

Use the installed tool schema to launch `quality-reviewer` with `context: "fresh"`, `model: "inherit"`, the exact project `cwd`, and a bounded task. The user chooses the reviewer with `/reviewer` (by default a model from the other vendor than this session); the model-picker extension swaps it in for `"inherit"`, and the tool result names the model that reviewed. That choice is the user's authorization for the reviewer model; do not pick a different one yourself. If the result says the reviewer was unavailable, follow its note: rerun once with the explicit session model it names, and say in your final answer that the review was same-model. Set `async: false` explicitly so the parent blocks until this one reviewer completes. Consume the returned final verdict before continuing. Do not start parallel reviewers, background model helpers or another inference request while it runs. If the child reports a blocker, return that blocker rather than launching a replacement or polling.

Supply a clean brief containing:

- The original request, acceptance criteria and relevant instructions, without the parent's chain of reasoning or a claim that the work is correct.
- The exact deliverable and review scope. For code, include changed files and a reviewable diff/patch; separate pre-existing user changes. In non-Git directories provide before/after evidence or an explicit scoped file inventory.
- The material evidence: actual check results, source URLs, calculation inputs/results or rendered captures, with paths and enough context to interpret them.
- Known failures, limitations and assumptions. For images, verify that the selected model/read tool actually supplies pixels. A text-only reviewer cannot verify visual criteria; request an INCOMPLETE verdict for those criteria rather than a pretend visual review. Do not switch the session model without the user's authorization.

Keep artifacts in the project's agreed scratch location or a temporary directory. Do not stage, commit, stash, revert or rewrite user work to manufacture a clean diff. If an existing deliverable is the target, begin with inspection and review evidence rather than recreating it.

## Resolve and stop

Treat findings as hypotheses to verify against current evidence. Correct concrete, in-scope defects or explain why a finding is contradicted. Do not spend another pass on style preferences, speculative issues or unrelated cleanup.

After substantive corrections, repeat the affected checks and request one fresh follow-up review of the corrections and their consequences. **Maximum: two reviewer passes total per task.** If material defects or evidence gaps remain, report them and the actual status. Do not launch a third pass, claim success or keep expanding the task.

If the reviewer cannot start or cannot inspect essential evidence, report that independent review was unavailable or incomplete. Complete useful checks that remain possible; do not relabel a self-review as a second agent.

Finish with the result, verification actually performed, review outcome and unresolved limitations. A normal child exit or a reviewer PASS is not a substitute for the requested outcome.
