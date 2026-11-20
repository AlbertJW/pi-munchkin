---
name: run-experiment
description: Benchmark, comparison of alternatives, feasibility spike, test of a hypothesis. Run a limited and controlled experiment. For continuous optimization, use indefinite-loop.
metadata:
  category: activated
---

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). -->

# Run an experiment

Answer a specific question with observations. A negative result or a result that does not decide is a valid result.

For work that continues, read and update the [scratch records](../../passive/scratch-space/SKILL.md) in `agents/scratch/`.
They contain hypotheses, the details to do the experiment again, results (also failures), and verdicts.

1. Before you collect results, define these items:
   - the question and the alternatives;
   - the related metric or the result that you can observe;
   - the criterion for the decision.
   Set a limited scope. Do not set a threshold for success after you see the results.
2. Measure the baseline. Record the important inputs, the configuration, the identity of the source or artifact, and the environment.
   Keep the exploratory adjustment of settings separate from the evaluation. Do the evaluation on data that you did not use for the adjustment. This controls selection bias.
3. Run trials that you can compare.
   - Control changes that are not related, warmup, the sequence of runs, and other load, if they apply.
   - Keep the raw results, also the failures.
   - Repeat the trials enough times to know the variance of the measurement.
4. Compare the target result, and also the correctness and the trade-offs in resources.
   - Keep the measurement of one component separate from the behavior of the full system.
   - Keep correlation separate from a proven cause.
5. Give the result, the details to do the experiment again, the uncertainty, and the decision that follows.
   Keep the experiment separate from the use in production, if the user did not ask for that use.

- If you cannot make the conditions comparable, report that the comparison is not controlled.
- Do not select only the runs that you like. Do not use a proxy metric in place of the real metric without an explanation of its limits.

Example of a verdict:
"The candidate used less memory on the same workload. But the latency changed more than the difference that we saw. The data supports the memory reduction. It does not prove a speed improvement."
