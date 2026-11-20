---
name: pr
description: "Use when you write the body of a PR."
metadata:
  credits:
    skill: show-me
    author: Dex Horthy
    organisation: Humanlayer
    url: "https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md"
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: shallow -->

Use this template for the body of the PR:

```markdown
## Summary

<diagram, diff-sketch, or tree>

## Evidence

- **Before:** <screenshot/output/failing test run>
  **After:** <screenshot/output/passing test run>

## Merge Danger

**Door:** <one-way or two-way>

<optional: description>

**Blast Radius:** <one-word description>

<optional: potential ramifications of merge>
```

## Sections

Do not write an introduction. Keep the text short. Use the domain words of the user from `GLOSSARY.md`.

### Summary

Select the smallest view that makes the main point clear.

- Show logic or an algorithm as pseudocode:

```text
on(save)
  if content is unchanged
    return cached result
  write new content
  return fresh result
```

- Show the control flow at runtime as a call tree:

```text
submitForm
  createSession
    persistPrompt
    launchAgent
  navigateToSession
```

- Show the UI structure as a component tree. Include the state and the module boundaries that are important:

```text
<SessionPage> (apps/example/src/routes/session.tsx)
  useSessionEvents()
  <SessionToolbar>
    <RunSkillButton> (packages/ui)
```

- Show which file does what, or a large refactor, as a file tree with few levels:

```text
src/
├── commands/       # parses user actions
├── sessions/       # owns session state
└── transport/      # sends API requests
```

- Show the interaction of components, the control flow, or the data flow with Mermaid:

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Daemon
    User->>UI: choose command
    UI->>Daemon: send expanded prompt
    Daemon-->>UI: stream result
```

- Use `diff` when the point is the change, and the structure around it already exists. Make the shape of the diff agree with the topic.

For a component change:

```diff
 <SessionPage>
   useSessionEvents()
   <SessionToolbar>
+    <RunSkillButton />
   <SessionTimeline>
+    <SkillResultCard />
```

For a file-layout change:

```diff
 src/
 ├── commands/
+│   └── show-me.ts       # expands the slash command
 ├── sessions/
-└── transport.ts
+└── transport/
+    ├── client.ts
+    └── stream.ts
```

For a call-tree or call-stack change:

```diff
 submitForm
   createSession
     persistPrompt
+    expandSkillMention
     launchAgent
-  navigateToSession
+  navigateToSession
+    subscribeToEvents
```

For a state or control-flow change:

```diff
 on(save)
-  write content
+  if content is unchanged
+    return cached result
+  write new content
+  invalidate cache
```

- Show the full block in these cases:
  - most of it is new;
  - context that you remove would hide the owner or the sequence;
  - the user needs a target shape to copy.

```ts
function expandSkill(command: string): string {
  const skillName = command.slice(1);
  return `use the ${skillName} skill`;
}
```

#### Guidance

Put each visual next to the short text that it supports.
Keep only the calls, files, props, states and boundaries that are necessary. They must answer the current question of the user, or show the options for the current point of discussion.

You can use one of these views or some of them. You will probably not use all of them. Use your judgment. Do not give the user too much.

### Evidence

Give specific evidence that the change works. Show the state before and after.

Screenshots are the best evidence (S-tier), if the environment can make them and the change is visual.

Evidence from execution is the second-best evidence (A-tier): test results and console output. Show the exact test that failed before and passes now. Use pseudocode.

### Merge Danger

Say if the change is a one-way door or a two-way door.
- You can go back through a two-way door. You cannot go back through a one-way door.
- A PR that you can roll back at a low cost has a lower risk.
- Changes with destructive actions, or with decisions that are difficult to reverse, are one-way doors.

The blast radius is the possible effect or extent of the changes in this PR. Think about all possibilities.
Examples: layout shift, breaks for consumers, and the response of the layout on mobile devices.
