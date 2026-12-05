---
name: work-review
description: Finish substantial tasks in code, research, text, analysis or plans. Then correct the real findings of one new independent reviewer in a limited loop, one step after the other. Do not use for very small requests.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: finding findings missing -->

# Work and review

The parent does the task and is the only writer.
After the parent examines its own work, one new `quality-reviewer` examines the deliverable.
The global AGENTS.md gives the permanent permission of the user for this workflow. If the user gives an explicit restriction, the restriction applies.
This workflow does not give permission for new external actions, purchases, publication or a larger task.

## Do the work and collect evidence

Find the result that the user wants, the acceptance criteria and the important constraints.
Use the conventions of the project and the tools of the domain that exist.
Select the checks that agree with the deliverable:

| Deliverable | Useful evidence |
| --- | --- |
| Code or configuration | The current source or diff, a specific reproduction if applicable, the related builds or tests, and their exit status |
| Research or factual analysis | Links and passages from the original sources, dates, scope, claims with support compared with inference, and the uncertainty that stays |
| Numerical work or data work | The origin of the input, units, formulas or queries, totals that agree, independent sample calculations, and the real results |
| Text or documents | The requested audience, purpose and constraints, the exact draft, accuracy against the sources, and an export if the layout is important |
| Plan or recommendation | Requirements, assumptions, dependencies, trade-offs, feasibility, and evidence for facts that change |
| Visual or interactive output | Captures that you examined, and checks of the requested interactions and states. Load `../visual-qa/SKILL.md` |

- Use only the rows that apply to the real task. Do not add all these steps to each request.
- For a short draft or answer, put the text directly in the review brief. Do not create a file only for the review.

For code, run `lens_diagnostics` on the changed files after each important group of edits. Use its current schema.
Its coverage can be incomplete. The project tests and the behavior that you see are the evidence for acceptance.
If a finding is old, read its location one time again. Do not accept or correct an old finding again and again.

## Ask for one independent review

1. If delegation is deferred, call `subagents_enable`. Then use `subagent` in the next turn of the model.
2. Start the review only when the deliverable and the checks are ready.
3. Wait for the review before you edit again. Do not start other subagents at the same time.

Use the installed tool schema to start `quality-reviewer` with these values:
- `options: { context: "fresh" }` (the schema puts `context` in `options`);
- `model: "inherit"`;
- the exact `cwd` of the project;
- a limited task;
- `async: false`, so that the parent waits until this one reviewer is finished.

The user selects the reviewer with `/reviewer`. The default is a model from the other vendor than this session.
The model-picker extension puts that model in place of `"inherit"`. The tool result gives the name of the model that did the review.
That selection is the permission of the user for the reviewer model. Do not select a different model yourself.

- If the result says that the reviewer was not available, follow its note. Run it again one time with the explicit session model that the note gives. In your final answer, say that the review used the same model.
- Read the final verdict before you continue.
- While the reviewer runs, do not start other reviewers, model helpers in the background, or other inference requests.
- If the subagent reports a problem that stops it, return that problem. Do not start a replacement and do not poll.

Give a clean brief that contains these items:
- The original request, the acceptance criteria and the related instructions. Do not give your own chain of logic, and do not say that the work is correct.
- The exact deliverable and the scope of the review.
  - For code, give the changed files and a diff or patch that a person can review. Keep changes that the user made before separate.
  - In a directory without Git, give evidence from before and after, or an explicit list of the files in scope.
- The important evidence: the real check results, source URLs, inputs and results of calculations, or captures. Give the paths and enough context to understand them.
- The known failures, limits and assumptions.
  - For images, make sure that the selected model and `read` tool give the pixels.
  - A reviewer that reads only text cannot examine visual criteria. For those criteria, ask for an INCOMPLETE verdict. Do not ask for a visual review that cannot occur.
  - Do not change the session model without the permission of the user.

- Keep artifacts in the scratch location that the project uses, or in a temporary directory.
- Do not stage, commit, stash, revert or rewrite the work of the user to make a clean diff.
- If the target is a deliverable that already exists, start with an examination and the review evidence. Do not make it again.

## Correct and stop

A finding is a hypothesis. Compare it with the current evidence.
- Correct real defects that are in scope, or explain why the evidence shows that the finding is wrong.
- Do not use another pass for preferences of style, problems that are only possible, or cleanup that is not related.

After important corrections:
1. Do the affected checks again.
2. Ask for one new review of the corrections and their results.

**Maximum: two reviewer passes in total for each task.**
If important defects or gaps in the evidence stay, report them and the real status. Do not start a third pass. Do not say that the work is successful. Do not make the task larger.

If the reviewer cannot start, or cannot examine the necessary evidence, report that the independent review was not available or not complete.
Do the useful checks that are still possible. Do not call a review of your own work a review by a second agent.

At the end, give the result, the checks that you did, the result of the review, and the limits that stay.
A normal exit of the subagent, or a PASS from the reviewer, does not replace the result that the user asked for.
