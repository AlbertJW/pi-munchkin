---
name: handoff
description: Write the current conversation as a short handoff document, so that a different agent can continue the work.
argument-hint: "What will the next session be used for?"
disable-model-invocation: true
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: identifiable -->

Write a handoff document that summarizes the current conversation. A new agent must be able to continue the work with it.
Save it in the temporary directory of the OS of the user: `$TMPDIR`, or `/tmp` if `$TMPDIR` is not set, or `%TEMP%` on Windows. Do not save it in the current workspace.

- Include a section "suggested skills". Name the skills that the next agent must call with the Skill tool.
- Do not copy content that other artifacts already contain: specs, plans, ADRs, issues, commits and diffs. Give their path or URL.
- Remove all sensitive information, for example API keys, passwords, and personally identifiable information.
- If the user gave arguments, they describe the purpose of the next session. Write the document for that purpose.
