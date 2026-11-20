---
name: audit-and-resolve
description: Review, audit, PR feedback, findings, remediation. Examine the requested work and correct the findings that you have permission to correct. For a reported runtime failure, use diagnose-and-repair.
metadata:
  category: activated
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: finding findings missing -->

# Audit and resolve

Use the requested mode: review, remediation, or both. Audit the assumptions and the implementation.

For work that continues, read and update the [scratch records](../../passive/scratch-space/SKILL.md) in `agents/scratch/`.
They contain earlier findings, stable IDs, dispositions, and the evidence for corrections.

1. Find these items:
   - the result that the work must give;
   - the exact candidate and the related change;
   - the evidence for acceptance.
   Read the affected mechanisms and the code that calls or uses them. Do not read only the summary of the author.
2. Look for specific triggers or counterexamples, and examine the evidence against the claims.
   Keep these items separate: defects that you showed, risks that have support, missing evidence, and preferences.
   Give priority to the practical effect.
3. Return findings that a person can act on. Give each finding a stable ID, a location, the result, and the criteria for its correction.
   Give a verdict for the scope: acceptable, changes necessary, or not enough evidence.
4. If you have permission for remediation, give each finding a disposition: accepted, disputed with evidence, blocked, or explicitly deferred.
   Correct the mechanism that you found. Do not add changes that are not related, and do not make the acceptance weaker.
5. Test the original counterexample and the behavior near it again on the changed candidate.
   Keep the findings that are still open. Keep a check by the author separate from an independent check.

- A clean review does not certify the behavior that you did not examine.
- If a review cycle repeats without new evidence, name the requirement that is disputed or the observation that is missing. Do not repeat the claims.
- Integration and publication are separate actions.

Example of a finding:
"F1 — A new try after a lost acknowledgment creates a second item. The path for the new try gives a new request ID. To examine it, remove the acknowledgment after the item is created, and continue the same request."
