---
name: implement
description: "Implement a task from a spec or from a set of tickets."
disable-model-invocation: true
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). -->

Implement the work that the user describes in the spec or the tickets.

1. If the user gives a ticket reference, get the ticket from the issue tracker. State its title before you start. If the reference is not clear, ask.
2. Where possible, call the Skill tool with "tdd" at the seams that you agreed before.
3. Run the typecheck frequently. Run single test files frequently. Run the full test suite one time at the end.
4. When you finish, call the Skill tool with "code-review" to review the work.
5. Commit your work to the current branch.
