# GLOSSARY.md Format

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). The template text is not changed. ste-ok: ordering billing fulfillment picking shipping programming -->

## Structure

```md
# {Context Name}

{One or two sentence description of what this context is and why it exists.}

## Language

**Order**:
{A one or two sentence description of the term}
_Avoid_: Purchase, transaction

**Invoice**:
A request for payment sent to a customer after delivery.
_Avoid_: Bill, payment request

**Customer**:
A person or organization that places orders.
_Avoid_: Client, buyer, account
```

## Rules

- **Give a clear opinion.** If many words exist for the same concept, select the best word. List the others under `_Avoid_`.
- **Keep definitions short.** One or two sentences, maximum. Define what the term IS, not what it does.
- **Include only terms that are specific to the context of this project.**
  - General programming concepts (timeouts, error types, utility patterns) do not go in the glossary, also if the project uses them much.
  - Before you add a term, ask: is this concept unique to this context, or is it a general programming concept? Only the first type goes in the glossary.
- **Put terms in groups under subheadings** if natural groups occur. If all terms are in one area, a flat list is correct.

## Repos with one context or many contexts

**One context (most repos):** one `GLOSSARY.md` at the root of the repo.

**Many contexts:** a `GLOSSARY-MAP.md` at the root of the repo lists the contexts, where they are, and how they are related:

```md
# Glossary Map

## Contexts

- [Ordering](./src/ordering/GLOSSARY.md): receives and tracks customer orders
- [Billing](./src/billing/GLOSSARY.md): generates invoices and processes payments
- [Fulfillment](./src/fulfillment/GLOSSARY.md): manages warehouse picking and shipping

## Relationships

- **Ordering → Fulfillment**: Ordering emits `OrderPlaced` events; Fulfillment consumes them to start picking
- **Fulfillment → Billing**: Fulfillment emits `ShipmentDispatched` events; Billing consumes them to generate invoices
- **Ordering ↔ Billing**: Shared types for `CustomerId` and `Money`
```

Find the structure that applies:

- If `GLOSSARY-MAP.md` exists, read it to find the contexts.
- If only a root `GLOSSARY.md` exists, there is one context.
- If neither exists, create a root `GLOSSARY.md` when the first term is clear.

If many contexts exist, find the context of the current topic. If it is not clear, ask.
