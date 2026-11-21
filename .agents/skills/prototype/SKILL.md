---
name: prototype
description: Build a temporary prototype that answers a design question. Use when the user wants to make sure that a state model or logic is correct, or to explore how a UI must look.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: routing floating handling -->

# Prototype

A prototype is **temporary code that answers a question**. The question sets its shape.

## Select a branch

Find the question that the prototype must answer. Use the prompt of the user or the code around it. If the user is available, ask.

- **"Is this logic or state model correct?"** → [LOGIC.md](LOGIC.md).
  Build one HTML file that you can share. It has free-play buttons and guided walkthroughs in tabs.
  It moves the state machine through cases that are difficult to think about on paper. A person who is not a developer must be able to operate it.
- **"How must this look?"** → [UI.md](UI.md).
  Make some very different UI variants on one route. The user changes between them with a URL search parameter and a floating bar at the bottom.

The two branches make very different artifacts. If you select the wrong branch, the full prototype is lost work.
If the question is not clear and you cannot ask the user, select the branch that agrees better with the code around it:
- a backend module → logic;
- a page or component → UI.
State this assumption at the top of the prototype.

## Rules for the two branches

1. **It is temporary from the first day, and it is clearly marked.**
   - Put the prototype code near the location where it will be used, next to its module or page.
     Then the context is clear.
   - Give it a name that shows a casual reader that it is a prototype, not production code.
   - For temporary UI routes, obey the routing convention that the project already uses. Do not invent a new top-level structure.
2. **It is very easy to run.**
   - A UI prototype starts with one command in the task runner of the project: `pnpm <name>`, `python <path>`, `bun <path>`, or similar.
   - A logic demo is one HTML file that the user opens with a double-click.
   - In the two cases, the user must not need to think to start it.
3. **It does not keep data by default.**
   - The state is in memory. The prototype _examines_ persistence. It must not depend on it.
   - If the question is explicitly about a database, use a scratch DB or a local file with a clear name, for example "PROTOTYPE, wipe me".
4. **Do not polish it.**
   - No tests, no abstractions, and no error handling except what is necessary to make the prototype _run_.
   - The purpose is to learn something quickly.
5. **Show the state.**
   - After each action (logic), or at each change of variant (UI), print or show the full related state. Then the user can see what changed.
6. **Record it when you finish.**
   - Put each decision that you proved into the real code.
   - Then keep the prototype itself as a **primary source**: commit it to a temporary branch, not to main. Put a pointer to that branch on the implementation issue.
   - Also record the answer (the verdict and the question that it answered) in the issue or in a commit.
   - The main branch keeps only the proved decision.
