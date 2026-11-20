---
name: tdd
description: Test-driven development. Use when the user wants to build features or correct bugs with the test first, says "red-green-refactor", or wants integration tests.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: slicing mocking leverage -->

# Test-Driven Development

TDD is the red → green loop.
This skill is the reference that makes the loop give tests that you want to keep. It gives what a good test is, where tests go, the anti-patterns, and the rules of the loop.
Each section applies in each cycle. Read them before and during the loop, not after it.

When you explore the codebase, read `GLOSSARY.md` (if it exists). Then the test names and the interface words agree with the domain words of the project.
Obey the ADRs for the area that you change.

## What a good test is

- Tests examine behavior through public interfaces, not implementation details.
- The code can change fully. The tests must not change.
- A good test is like a specification. "user can checkout with valid cart" tells you exactly which capability exists.
- It stays correct after refactors, because it does not depend on the internal structure.

For examples, see [tests.md](tests.md). For rules about mocks, see [mocking.md](mocking.md).

## Seams: where tests go

A **seam** is the public boundary where you test. It is the interface where you observe behavior without access to the internal parts.
Tests are at seams. They never test internal parts directly.

**Test only at seams that you agreed before.**
1. Before you write a test, write down the seams to test.
2. Make sure that the user agrees with them.
3. Do not write a test at a seam that the user did not agree.

You cannot test all things. When you agree the seams first, the test work goes to the critical paths and the complex logic, not to each edge case.

Ask: "What is the public interface, and which seams must we test?"
For each proposed seam, give a note of one line: what it finds and what it does not find.

Sometimes the shape of that interface is the question: how deep the module is, where the seam must be, or what the interface must show.
In that case, call the Skill tool with "codebase-design" for the words.
It is the shared source for the terms module, interface, depth, seam, adapter, leverage and locality. It is a reference to read, not a session to run.

## Anti-patterns

- **Implementation-coupled:** the test makes mocks of internal collaborators, tests private methods, or examines the result through a side channel. An example of a side channel is a database query in place of the interface.
  The sign: the test fails when you refactor, but the behavior did not change.
- **Tautological:** the assertion calculates the expected value in the same way as the code.
  Examples: `expect(add(a, b)).toBe(a + b)`, a snapshot that you made by hand in the same way, or a constant that you compare with itself.
  This test always passes, and it can never disagree with the code.
  Expected values must come from an independent source of truth: a literal that you know is correct, a worked example, or the spec.
- **Horizontal slicing:** you write all tests first, and then all the implementation.
  Tests in bulk examine _imagined_ behavior. You test the _shape_ of things, not the behavior that the user sees.
  The tests do not react to real changes, and you fix the test structure before you understand the implementation.
  Work in **vertical slices**: one test → one implementation → repeat.
  Each test is a **tracer bullet** that responds to what the last cycle showed you.

## Rules of the loop

- **Red before green.** Write the test that fails first. Then write only enough code to make it pass. Do not prepare for future tests, and do not add speculative features.
- **One slice at a time.** In each cycle: one seam, one test, one minimal implementation.
- **Refactors are not part of the loop.** They are part of the review stage (see the `code-review` skill), not of the red → green implementation cycle.
