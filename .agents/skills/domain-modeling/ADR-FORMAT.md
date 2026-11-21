# ADR Format

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). The template text is not changed. ste-ok: ordering billing numbering -->

ADRs are in `docs/adr/`. They have sequential numbers: `0001-slug.md`, `0002-slug.md`, and so on.

Create the `docs/adr/` directory only when the first ADR is necessary.

## Template

```md
# {Short title of the decision}

{1-3 sentences: what's the context, what did we decide, and why.}
```

That is all. An ADR can be one paragraph. Its value is the record *that* somebody made a decision and *why*. Its value is not in many sections.

## Optional sections

Include these sections only if they add real value. Most ADRs do not need them.

- **Status** frontmatter (`proposed | accepted | deprecated | superseded by ADR-NNNN`): useful when people examine decisions again.
- **Considered Options:** only if the rejected alternatives are important to remember.
- **Consequences:** only if effects later in the system are not clear and you must name them.

## Numbering

Find the highest number in `docs/adr/`, and add one.

## When to offer an ADR

All three conditions must be true:

1. **It is difficult to reverse:** a later change of the decision has an important cost.
2. **It is unexpected without context:** a future reader will look at the code and ask "why did they do it this way?"
3. **It is the result of a real trade-off:** there were real alternatives, and you selected one for specific reasons.

- If a decision is easy to reverse, do not write an ADR. You can reverse it.
- If it is not unexpected, nobody will ask why.
- If there was no real alternative, there is nothing to record except "we did the clear thing."

### Decisions that need an ADR

- **The shape of the architecture.** "We use a monorepo." "The write model is event-sourced. The read model is projected into Postgres."
- **Integration patterns between contexts.** "Ordering and Billing communicate through domain events, not through synchronous HTTP."
- **Technology choices that cause lock-in.** Database, message bus, auth provider, deployment target. Not each library: only the libraries that take a quarter of a year to replace.
- **Decisions about boundaries and scope.** "The Customer context owns customer data. Other contexts refer to it only by ID." The explicit "no" decisions are as valuable as the "yes" decisions.
- **Intentional differences from the usual path.** "We use manual SQL and not an ORM, because of X."
  This applies to each decision where a reasonable reader thinks that the opposite is true. These ADRs prevent the next engineer from a "correction" of something that was intentional.
- **Constraints that are not visible in the code.**
  "We cannot use AWS because of compliance requirements."
  "Response times must be less than 200 ms because of the contract with the partner API."
- **Rejected alternatives, if the reason for the rejection is not clear.**
  If you examined GraphQL and selected REST for reasons that are not easy to see, record it.
  If you do not, somebody will suggest GraphQL again in six months.
