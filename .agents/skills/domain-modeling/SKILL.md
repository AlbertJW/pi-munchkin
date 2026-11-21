---
name: domain-modeling
description: Build the domain model of a project and make it more precise. Use when you discuss the terms of the codebase, write or edit a GLOSSARY.md, or record or edit an ADR.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: modeling ordering billing -->

# Domain Modeling

While you design, build the domain model of the project actively and make it more precise.
This is the *active* procedure:
- question the terms;
- invent edge-case scenarios;
- write the glossary and the decisions down at the moment when they become clear.

Note: to only *read* `GLOSSARY.md` for its words is not this skill. Any skill can do that in one line. This skill is for when you change the model, not when you only use it.

## File structure

Most repos have one context:

```
/
├── GLOSSARY.md
├── docs/
│   └── adr/
│       ├── 0001-event-sourced-orders.md
│       └── 0002-postgres-for-write-model.md
└── src/
```

If a `GLOSSARY-MAP.md` exists at the root, the repo has many contexts. The map shows where each context is:

```
/
├── GLOSSARY-MAP.md
├── docs/
│   └── adr/                          ← system-wide decisions
├── src/
│   ├── ordering/
│   │   ├── GLOSSARY.md
│   │   └── docs/adr/                 ← context-specific decisions
│   └── billing/
│       ├── GLOSSARY.md
│       └── docs/adr/
```

Create files only when you have something to write in them.
- If no `GLOSSARY.md` exists, create one when the first term is clear.
- If no `docs/adr/` exists, create it when the first ADR is necessary.

## During the session

### Compare with the glossary

If the user uses a term that does not agree with the words in `GLOSSARY.md`, say so now.
Example: "Your glossary defines 'cancellation' as X, but you seem to mean Y. Which is correct?"

### Make unclear words precise

If the user uses a term that is not clear or that has many meanings, propose a precise canonical term.
Example: "You say 'account'. Do you mean the Customer or the User? Those are different things."

### Discuss specific scenarios

When you discuss relations in the domain, test them with specific scenarios.
Invent scenarios that test edge cases. They must make the user state precisely where one concept stops and the next starts.

### Compare with the code

When the user states how something works, find out if the code agrees.
If you find a contradiction, say so. Example: "Your code cancels full Orders, but you said that a partial cancellation is possible. Which is correct?"

### Update GLOSSARY.md during the work

When a term is clear, update `GLOSSARY.md` at that time. Do not collect many terms for later. Record each term when it occurs.
Use the format in [GLOSSARY-FORMAT.md](./GLOSSARY-FORMAT.md).

`GLOSSARY.md` must contain no implementation details.
It is not a spec, a scratch pad, or a store for implementation decisions. It is only a glossary.

### Offer ADRs only sometimes

Offer to create an ADR only if all three conditions are true:

1. **It is difficult to reverse:** a later change of the decision has an important cost.
2. **It is unexpected without context:** a future reader will ask "why did they do it this way?"
3. **It is the result of a real trade-off:** there were real alternatives, and you selected one for specific reasons.

If one of the three conditions is not true, do not write the ADR. Use the format in [ADR-FORMAT.md](./ADR-FORMAT.md).
