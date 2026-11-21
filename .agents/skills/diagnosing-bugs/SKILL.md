---
name: diagnosing-bugs
description: Diagnosis loop for difficult bugs and performance regressions. Use when the user says "diagnose" or "debug this", or reports that something is broken, throws errors, fails, or is slow.
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: diagnosing debugging bisection minimised finding -->

# Diagnosing Bugs

A procedure for difficult bugs. Skip a phase only if you have an explicit reason.

When you explore the codebase, read `GLOSSARY.md` (if it exists). It gives you a clear model of the related modules.
Also examine the ADRs for the area that you change.

## Redact

This skill makes you show commands, outputs and captured artifacts.
- **Remove each secret first.** Write `<REDACTED>` in its place.
- Build loops that read credentials from env vars. Then the credential stays in the environment and not in what you show.
- Captured artifacts contain authentication headers. Quote only the lines that contain the signal.

If the redacted output is not enough to find the cause of the bug, say so and ask the user.

## Phase 1: Build a feedback loop

**This phase is the skill.** All other phases are mechanical.
- If you have a **tight** pass/fail signal for the bug (a signal that goes red on _this_ bug), you will find the cause. Bisection, hypothesis tests and instrumentation all use this signal.
- If you do not have such a signal, you will not find the cause only from the code.

Put much more effort into this phase than into the others. **Be persistent. Be creative. Do not stop.**

### Methods to build a loop, in about this sequence

1. **A test that fails**, at a seam that reaches the bug: unit, integration or e2e.
2. **A curl or HTTP script** against a dev server that runs.
3. **A CLI call** with a fixture input. Compare stdout with a snapshot that you know is correct.
4. **A headless browser script** (Playwright or Puppeteer). It operates the UI and asserts on the DOM, the console or the network.
5. **A captured trace that you replay.** Save a real network request, payload or event log to disk. Send it again through the code path, isolated from the rest.
6. **A temporary harness.** Start a minimal part of the system (one service, with mocks for its dependencies). It must run the code path of the bug with a single function call.
7. **A property or fuzz loop.** If the bug is "the output is sometimes wrong", run 1000 random inputs and look for the failure mode.
8. **A bisection harness.** If the bug started between two known states (commit, dataset, version), automate this: "boot at state X, check, repeat". Then you can run it with `git bisect run`.
9. **A differential loop.** Send the same input through the old version and the new version (or two configs). Compare the outputs.
10. **A HITL bash script.** Use this only as the last method. If a person must click, guide the person with `scripts/hitl-loop.template.sh`, so that the loop still has a structure. The captured output comes back to you.

If you build the correct feedback loop, 90 % of the bug work is done.

### Make the loop tighter

Treat the loop as a product. When you have _a_ loop, make it **tighter**:

- Can I make it faster? Keep the setup in a cache, skip initialization that is not related, and make the test scope narrower.
- Can I make the signal sharper? Assert on the specific symptom, not on "it did not crash".
- Can I make it more deterministic? Fix the time, set the seed of the RNG, isolate the filesystem, and freeze the network.

A loop of 30 seconds with random failures is almost as bad as no loop. A deterministic loop of 2 seconds is tight. It is a very strong tool for debug work.

### Bugs that are not deterministic

The goal is not a clean reproduction. The goal is a **higher reproduction rate**.
- Run the trigger 100 times, run in parallel, add stress, make timing windows narrower, and add sleeps.
- You can debug a bug that occurs in 50 % of the runs. You cannot debug a bug that occurs in 1 %.
- Increase the rate until you can debug the bug.

### When you cannot build a loop

Stop, and say so explicitly. List what you tried.
Ask the user for one of these items:
- (a) access to an environment where the bug occurs;
- (b) a captured artifact with secrets removed (HAR file, log dump, core dump, or a video of the screen with timestamps);
- (c) permission to add temporary instrumentation in production.

Do **not** make hypotheses without a loop.

### Completion criterion: a tight loop that can go red

Phase 1 is finished when the loop is **tight** and **can go red**.
You must be able to name **one command** (a script path, a test call, or a curl) that you **already ran one or more times**. Show the call and its output, with secrets removed. The command must have these properties:

- [ ] **It can go red:** it runs the real code path of the bug and asserts the **exact symptom of the user**. Thus, it goes red on this bug and green after the correction. "It runs without errors" is not enough. It must be able to _find this specific bug_.
- [ ] **It is deterministic:** it gives the same verdict in each run. For bugs with random failures: a fixed, high reproduction rate, as above.
- [ ] **It is fast:** seconds, not minutes.
- [ ] **An agent can run it:** you can run it without a person. A person can be in the loop only through `scripts/hitl-loop.template.sh`.

If you start to read code to make a theory before this command exists, **stop. A hypothesis before the loop is the exact failure that this skill prevents.**
If there is no command that can go red, do not start Phase 2.

## Phase 2: Reproduce and make minimal

Run the loop. Watch it go red when the bug occurs.

Make sure of these items:

- [ ] The loop gives the failure mode that the **user** described, not a different failure near it. The wrong bug gives the wrong correction.
- [ ] The failure occurs again in many runs. For bugs that are not deterministic, it occurs at a rate that is high enough to debug.
- [ ] You captured the exact symptom (error message, wrong output, slow time). Then the later phases can make sure that the correction solves it.

### Make the reproduction minimal

When the loop is red, make the reproduction as small as possible. It must still go red.
1. Remove inputs, callers, config, data and steps **one at a time**.
2. Run the loop again after each removal.
3. Keep only the items that the failure needs.

The reason: a minimal reproduction decreases the number of hypotheses in Phase 3, because fewer parts are possible causes. It also becomes the clean regression test in Phase 5.

The reproduction is minimal when **each item that stays is necessary**: if you remove one of them, the loop goes green.

Do not continue until you have reproduced the bug **and** made the reproduction minimal.

## Phase 3: Make hypotheses

Make **three to five hypotheses with a priority** before you test one of them. If you make only one hypothesis, you stay with the first idea that seems possible.

You must be able to prove each hypothesis wrong. State the prediction that it makes.

> Format: "If <X> is the cause, then <a change to Y> will make the bug disappear, or <a change to Z> will make it worse."

If you cannot state the prediction, the hypothesis is only an impression. Remove it or make it more specific.

**Show the list with priorities to the user before you test.**
The user often has domain knowledge that changes the priorities quickly ("we deployed a change to #3 recently"). The user can also know hypotheses that are already wrong.
This checkpoint costs little and can save much time. Do not wait for it: if the user is not available, continue with your priorities.

## Phase 4: Add instrumentation

Each probe must agree with a specific prediction from Phase 3. **Change one variable at a time.**

Tools, in sequence of preference:

1. **A debugger or REPL**, if the environment supports it. One breakpoint is better than ten logs.
2. **Specific logs** at the boundaries that show which hypothesis is correct.
3. Never "log all and grep".

**Give each debug log a unique prefix**, for example `[DEBUG-a4f2]`. Then you can find all of them at the end with one grep. Logs without a prefix stay in the code. Logs with a prefix are removed.

**Performance problems.** For performance regressions, logs are usually the wrong tool.
- First, measure a baseline (a timing harness, `performance.now()`, a profiler, a query plan).
- Then use bisection.
- Measure first. Correct after that.

## Phase 5: Correct and add a regression test

Write the regression test **before the correction**, but only if there is a **correct seam** for it.

A correct seam is a seam where the test runs the **real bug pattern** as it occurs at the call site.
Sometimes the only available seam is too shallow. Examples: a test with one caller when the bug needs many callers, or a unit test that cannot make the chain that caused the bug. A regression test at that seam gives false confidence.

**If no correct seam exists, that is a finding.** Record it. The architecture of the codebase prevents a permanent lock on the bug. Report this for the next phase.

If a correct seam exists:

1. Change the minimal reproduction into a test that fails at that seam.
2. Watch it fail. If you made it red by a change to the code or a fixture, compare (`diff`) with a clean copy. This proves that the change was applied before you trust the result.
3. Apply the correction.
4. Watch the test pass.
5. Run the Phase 1 feedback loop again against the original scenario (the scenario before you made it minimal).

## Phase 6: Cleanup

Do these items before you say that the work is done:

- [ ] The original reproduction does not show the bug any more (run the Phase 1 loop again).
- [ ] The regression test passes, or the absence of a seam is documented.
- [ ] All `[DEBUG-...]` instrumentation is removed (`grep` for the prefix).
- [ ] Temporary prototypes are deleted, or moved to a location that is clearly marked for debug work.
- [ ] The commit or PR message states the hypothesis that was correct, so that the next person who debugs learns from it.
