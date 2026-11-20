---
name: codebase-design
description: Shared words for the design of deep modules. Use when the user wants to design or improve the interface of a module, find opportunities to make modules deeper, decide where a seam goes, or make code easier to test or easier for AI to navigate. Also use when a different skill needs the words for deep modules.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). The glossary terms are technical names. ste-ok: leverage deepening exploring going framings padding -->

# Codebase Design

Design **deep modules**: much behavior behind a small interface, at a clean seam, and testable through that interface.
Use these words and these principles in all code design and restructure work.
The aim is leverage for callers, locality for maintainers, and testability for all persons.

## Glossary

Use these terms exactly. Do not use "component", "service", "API" or "boundary" in their place. The terms are only useful if you use them the same way each time.

**Module:** an item with an interface and an implementation. Its scale does not matter intentionally: a function, a class, a package, or a slice across many tiers. _Do not use:_ unit, component, service.

**Interface:** all that a caller must know to use the module correctly.
This is the type signature, but also the invariants, the constraints on sequence, the error modes, the necessary configuration, and the performance properties.
_Do not use:_ API, signature. They are too narrow, because they refer only to the type level.

**Implementation:** the content of a module, that is, its code.
It is different from an **Adapter**.
An item can be a small adapter with a large implementation, for example a Postgres repo.
An item can also be a large adapter with a small implementation, for example a fake in memory.
Use "adapter" when the topic is the seam. In other cases, use "implementation".

**Depth:** the leverage at the interface. It is the amount of behavior that a caller (or a test) can use for each unit of interface that it must learn.
A module is **deep** when much behavior is behind a small interface. It is **shallow** when the interface is almost as complex as the implementation.

**Seam** _(Michael Feathers)_: a place where you can change behavior without an edit in that place. It is the *location* of the interface of a module.
The location of the seam is a separate design decision. It is different from the decision about what goes behind the seam.
_Do not use:_ boundary. DDD already uses that word for a different concept (bounded context).

**Adapter:** a specific item that satisfies an interface at a seam. The term describes the *role* (which slot it fills), not the content.

**Leverage:** what callers get from depth. More capability for each unit of interface that they learn. One implementation gives value at N call sites and in M tests.

**Locality:** what maintainers get from depth. Changes, bugs, knowledge and checks are in one place, not spread across the callers. Correct the problem one time, and it is correct in all places.

## Deep and shallow

**Deep module** = small interface + much implementation:

```
┌─────────────────────┐
│   Small Interface   │  ← Few methods, simple params
├─────────────────────┤
│                     │
│  Deep Implementation│  ← Complex logic hidden
│                     │
└─────────────────────┘
```

**Shallow module** = large interface + little implementation (do not make these):

```
┌─────────────────────────────────┐
│       Large Interface           │  ← Many methods, complex params
├─────────────────────────────────┤
│  Thin Implementation            │  ← Just passes through
└─────────────────────────────────┘
```

When you design an interface, ask these questions:

- Can I decrease the number of methods?
- Can I make the parameters simpler?
- Can I hide more complexity in the module?

## Principles

- **Depth is a property of the interface, not of the implementation.**
  A deep module can contain small parts that you can replace or make mocks of. These parts are not part of the interface.
  A module can have **internal seams** (private to its implementation, used by its own tests) and also the **external seam** at its interface.
- **The deletion test.** Think that you delete the module.
  If the complexity disappears, the module only passed calls through.
  If the complexity occurs again in N callers, the module was useful.
- **The interface is the test surface.** Callers and tests go through the same seam.
  If you want to test *behind* the interface, the module probably has the wrong shape.
- **One adapter means a seam that is only possible. Two adapters mean a real seam.**
  Do not add a seam if nothing changes across it.

## Design for tests

Good interfaces make tests easy:

1. **Accept dependencies. Do not create them.**

   ```typescript
   // Testable
   function processOrder(order, paymentGateway) {}

   // Hard to test
   function processOrder(order) {
     const gateway = new StripeGateway();
   }
   ```

2. **Return results. Do not cause side effects.**

   ```typescript
   // Testable
   function calculateDiscount(cart): Discount {}

   // Hard to test
   function applyDiscount(cart): void {
     cart.total -= discount;
   }
   ```

3. **Make the surface small.** Fewer methods mean fewer necessary tests. Fewer parameters mean a simpler test setup.

## Relations

- A **Module** has exactly one **Interface**: the surface that it shows to callers and tests.
- **Depth** is a property of a **Module**, measured against its **Interface**.
- A **Seam** is where the **Interface** of a **Module** is.
- An **Adapter** is at a **Seam** and satisfies the **Interface**.
- **Depth** gives **Leverage** to callers and **Locality** to maintainers.

## Rejected framings

- **Depth as the ratio of implementation lines to interface lines** (Ousterhout): this rewards padding in the implementation. We use depth as leverage.
- **"Interface" as the TypeScript `interface` keyword, or as the public methods of a class:** this is too narrow. Here, the interface includes each fact that a caller must know.
- **"Boundary":** DDD already uses this word for a different concept (bounded context). Say **seam** or **interface**.

## More detail

- **How to make a group of modules deeper, given its dependencies:** see [DEEPENING.md](DEEPENING.md). It gives the dependency categories, the rules for seams, and tests that replace and do not add layers.
- **How to explore alternative interfaces:** see [DESIGN-IT-TWICE.md](DESIGN-IT-TWICE.md). Start parallel subagents that design the interface in some very different ways. Then compare them on depth, locality and the location of the seam.
