# Deepening

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: deepening testing -->

How to make a group of shallow modules deeper safely, given its dependencies.
This file uses the words in [SKILL.md](SKILL.md): **module**, **interface**, **seam**, **adapter**.

## Dependency categories

When you examine a candidate, put each of its dependencies into a category.
The category sets how you test the deeper module across its seam.

### 1. In-process

Pure computation, state in memory, no I/O.
You can always make these deeper: merge the modules and test directly through the new interface. You do not need an adapter.

### 2. Local-substitutable

Dependencies that have local test replacements, for example PGLite for Postgres, or a filesystem in memory.
You can make these deeper if the replacement exists.
Test the deeper module with the replacement in the test suite.
The seam is internal. There is no port at the external interface of the module.

### 3. Remote but owned (Ports & Adapters)

Your own services across a network boundary, for example microservices or internal APIs.
- Define a **port** (an interface) at the seam.
- The deep module owns the logic. The transport goes in as an **adapter**.
- Tests use an adapter in memory. Production uses an HTTP, gRPC or queue adapter.

Shape of the recommendation: *"Define a port at the seam. Implement an HTTP adapter for production and an adapter in memory for tests. Then the logic is in one deep module, also when it is deployed across a network."*

### 4. True external (Mock)

Services from a third party that you do not control, for example Stripe or Twilio.
The deeper module gets the external dependency as a port that you pass in. Tests give a mock adapter.

## Rules for seams

- **One adapter means a seam that is only possible. Two adapters mean a real seam.**
  Do not add a port if you cannot justify two or more adapters (usually production and test). A seam with one adapter only adds indirection.
- **Internal seams and external seams.**
  A deep module can have internal seams (private to its implementation, used by its own tests) and also the external seam at its interface.
  Do not show internal seams through the interface only because tests use them.

## Test strategy: replace, do not add layers

- When tests exist at the interface of the deeper module, the old unit tests on the shallow modules are waste. Delete them.
- Write new tests at the interface of the deeper module. The **interface is the test surface**.
- Tests assert on results that you can observe through the interface, not on internal state.
- Tests must stay correct after internal refactors, because they describe behavior, not implementation.
  If a test must change when the implementation changes, it tests behind the interface.
