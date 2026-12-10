---
name: work-review
description: Verify a substantial code, config, research, text, numbers, or plan deliverable with one independent reviewer and at most two passes. Skip small tasks unless independent review is requested.
---

# Work and independent review

1. **Choose the writer.** Lead mode → delegate changes and checks to one worker; Lead owns acceptance. Authorized direct mode → parent is the writer. Review-only or existing deliverable → inspect as-is, do not rebuild; edits need authorization. Review grants no new scope, model switch, external action, or publication.
2. **Gather evidence.** Name the original request, criteria, affected files and exact ref/diff. Select only checks that exercise those criteria. Record command, exit, relevant output, and known gaps. Code: repro or behavior test, then applicable project checks. Research: original passages and scope. Numbers: inputs, units and reconciliation. Visual: load `../visual-qa/SKILL.md`; pixels and interaction checks are separate from source checks. No model probe without required permission.
3. **Launch one fresh `quality-reviewer`.** Use `options: { context: "fresh" }`, `model: "inherit"`, top-level absolute repo/worktree `cwd` when repo-bound, and `async: false` when the verdict is the next decision. Enable deferred subagents once if needed. Give the original request, acceptance, exact evidence pointers and limits—not your verdict or raw logs. Reviewer has no shell/write access: pre-run gates via a permitted executor and send results; the runner can save the review text using `output`. No parallel reviewer or auxiliary model run. Let the configured reviewer routing stand. Unavailable with an explicit authorized fallback → retry once as directed; otherwise report unavailable, no silent switch.
4. **Act on the verdict.** `PASS` requires acceptance evidence without open P1/P2. `FIX` → verify findings against current evidence; fix real in-scope defects only if authorized. `INCOMPLETE` → identify the missing check; gather it if permitted. A normal exit is not a verdict. If material fixes or new evidence warrant it, rerun relevant checks and get one fresh follow-up. Max two review passes, then report remaining defects/limits. Don't label self-check as independent review.

Close with result, verification status, independent verdict, and remaining limits. Do not stage, stash, revert, or commit unrelated user changes to make a review clean.
