---
name: code-review
description: "Review the changes since a fixed point (commit, branch, tag, or merge-base) on two axes. Standards: does the code obey the documented coding standards of this repo? Spec: does the code agree with the issue or spec that started it? Runs the two reviews in parallel subagents and reports them side by side. Use when the user wants to review a branch, a PR or changes in progress, or asks to \"review since X\"."
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: finding findings missing coding -->

A review on two axes of the diff between `HEAD` and a fixed point that the user gives:

- **Standards**: does the code obey the documented coding standards of this repo?
- **Spec**: does the code correctly implement the issue or spec that started it?

Each axis runs as a **parallel subagent**, so that the two do not contaminate the context of each other. Then this skill collects their findings.

You must have the issue tracker. If you do not have it, tell the user to run `/setup-matt-pocock-skills`.

## Procedure

### 1. Fix the fixed point

- The fixed point is what the user said: a commit SHA, a branch name, a tag, `main`, `HEAD~5`, or a similar ref. If the user did not give one, ask for it.
- Write the diff command one time: `git diff <fixed-point>...HEAD`. Use three dots, so that the comparison is against the merge-base.
- Also record the list of commits with `git log <fixed-point>..HEAD --oneline`.
- Before you continue, make sure that the fixed point resolves (`git rev-parse <fixed-point>`) and that the diff is not empty. A bad ref or an empty diff must fail here, not in two parallel subagents.

### 2. Find the source of the spec

Look for the spec that started the work, in this sequence:

1. Issue references in the commit messages (`#123`, `Closes #45`, GitLab `!67`, or similar). Get them with the workflow in the tracker document.
2. A path that the user gave as an argument.
3. A spec file under `docs/`, `specs/` or `.scratch/` whose name agrees with the branch name or the feature.
4. If you find nothing, ask the user where the spec is. If the user says that there is no spec, the **Spec** subagent does not run, and the report says "no spec available".

### 3. Find the sources of the standards

Search the repo for each file that documents how to write code. If `CODING_STANDARDS.md` or `CONTRIBUTING.md` exists, it must be on the list.

The Standards axis always also uses the **smell baseline** below. It is a fixed set of Fowler code smells (_Refactoring_, ch.3). It applies also if the repo documents nothing. Two rules control it:

- **The repo has priority.** A documented standard of the repo always applies before the baseline. If the repo permits something that the baseline marks, do not report that smell.
- **A smell is always a judgment.** Each smell is a labelled heuristic ("possible Feature Envy"). It is never a hard violation. As with all standards here, skip items that tools already enforce.

Each smell gives *what it is* → *how to correct it*. Compare each smell with the diff:

- **Mysterious Name**: the name of a function, variable or type does not show what it does or contains. → Give it a new name. If you cannot find a correct name, the design is not clear.
- **Duplicated Code**: the same logic structure is in more than one hunk or file of the change. → Move the shared structure into one function, and call it from the two locations.
- **Feature Envy**: a method uses the data of a different object more than its own data. → Move the method to the data that it uses.
- **Data Clumps**: the same small group of fields or parameters always goes together. This is a type that does not exist yet. → Put them into one type, and pass that type.
- **Primitive Obsession**: a primitive or a string is used for a domain concept that must have its own type. → Give the concept its own small type.
- **Repeated Switches**: the same `switch` or `if` sequence on the same type occurs again in the change. → Replace it with polymorphism, or with one map that the two locations share.
- **Shotgun Surgery**: one logical change causes edits in many files of the diff. → Put the parts that change together into one module.
- **Divergent Change**: one file or module gets edits for many reasons that are not related. → Divide it, so that each module changes for one reason.
- **Speculative Generality**: abstraction, parameters or hooks for needs that the spec does not have. → Remove it. Put the code back inline until a real need occurs.
- **Message Chains**: a long `a.b().c().d()` navigation that the caller must not depend on. → Hide the navigation behind one method on the first object.
- **Middle Man**: a class or function that usually only sends the call to a different target. → Remove it. Call the real target directly.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → Remove the inheritance. Use composition.

### 4. Start the two subagents in parallel

Send the two subagent calls together, in the foreground. Then collect the reports that they return.

The **prompt for the Standards subagent** must contain these items:

- The full diff command and the list of commits.
- The list of files with standards that you found in step 3, **and the full smell baseline from step 3**. The subagent has no other access to the baseline.
- This brief: "For each file or hunk where applicable, report two things. (a) Each location where the diff violates a documented standard. Give the standard: the file and the rule. (b) Each baseline smell that you find. Give its name and quote the hunk. Keep hard violations separate from judgments. A violation of a documented standard can be hard. A baseline smell is always a judgment. A documented standard of the repo has priority over the baseline. Skip items that tools enforce. Use fewer than 400 words."

The **prompt for the Spec subagent** must contain these items:

- The diff command and the list of commits.
- The path of the spec, or its content.
- This brief: "Report three things. (a) Requirements of the spec that are missing or not complete. (b) Behavior in the diff that nobody asked for (scope creep). (c) Requirements that seem implemented, but where the implementation seems wrong. Quote the line of the spec for each finding. Use fewer than 400 words."

If there is no spec, do not start the Spec subagent. Write this in the final report.

### 5. Collect the results

- Show the two reports under the headings `## Standards` and `## Spec`, word for word or with small clean-up.
- Do **not** merge the findings or give them a new priority. The two axes are separate intentionally (see _Why two axes_).
- End with a summary of one line: the total of findings for each axis, and the worst problem _in each axis_ (if there is one).
- Do not select one worst problem across the two axes. The separation of the axes prevents this type of priority.

## Why two axes

A change can pass one axis and fail the other:

- Code that obeys each standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked, but breaks the conventions of the project → **Spec pass, Standards fail.**

With separate reports, one axis cannot hide the other.
