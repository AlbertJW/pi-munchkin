# Design It Twice

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: deepening leverage coupling -->

When the user wants to explore alternative interfaces for a selected candidate, use this pattern with parallel subagents.
It comes from "Design It Twice" (Ousterhout): your first idea is probably not the best idea.

This file uses the words in [SKILL.md](SKILL.md): **module**, **interface**, **seam**, **adapter**, **leverage**.

## Procedure

### 1. Describe the problem space

Before you start subagents, write an explanation of the problem space of the selected candidate for the user:

- The constraints that each new interface must satisfy.
- The dependencies that it will use, and the category of each (see [DEEPENING.md](DEEPENING.md)).
- A rough code sketch that shows the constraints in a specific form. It is not a proposal. It only makes the constraints clear.

Show this to the user. Then go to step 2 now. The user reads and thinks while the subagents work in parallel.

### 2. Start subagents

Start three or more subagents in parallel. Each subagent must make a **very different** interface for the deeper module.

Give each subagent a separate technical brief.
Include the file paths, the details of the coupling, the dependency category from [DEEPENING.md](DEEPENING.md), and what is behind the seam.
The brief does not depend on the explanation for the user in step 1.
Give each agent a different design constraint:

- Agent 1: "Make the interface as small as possible: three entry points or fewer. Give as much leverage as possible for each entry point."
- Agent 2: "Make the interface as flexible as possible: support many use cases and extensions."
- Agent 3: "Optimize for the most usual caller: make the default case very easy."
- Agent 4 (if applicable): "Design around ports and adapters for dependencies across the seam."

Put the words from [SKILL.md](SKILL.md) and from GLOSSARY.md into the brief. Then each subagent uses the same names as the architecture words and the domain words of the project.

Each subagent gives this output:

1. The interface: types, methods, parameters, and also invariants, sequence rules and error modes.
2. An example that shows how callers use it.
3. What the implementation hides behind the seam.
4. The dependency strategy and the adapters (see [DEEPENING.md](DEEPENING.md)).
5. The trade-offs: where the leverage is high, and where it is low.

### 3. Show and compare

1. Show the designs one after the other, so that the user can understand each one.
2. Then compare them in text. Compare them by **depth** (leverage at the interface), **locality** (where changes collect), and **the location of the seam**.
3. After the comparison, give your own recommendation: which design you think is the strongest, and why.
4. If parts from different designs fit well together, propose a hybrid.

Give a clear opinion. The user wants a strong recommendation, not a list of choices.
