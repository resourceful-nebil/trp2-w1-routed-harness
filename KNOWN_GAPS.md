# Known gaps

Every gap I know of. If grading finds one that is not here, that is my miss.

## Evaluation

1. **One run per configuration per task (n = 1).** With 5 tasks, a difference of one task is within run-to-run noise. No result here separates routing from luck.
2. **Free tiers, not the prices Copperline would pay.** We paid $0. All costs are computed from the token counts the provider reported, at the prices in `policy/policy.json`. Those are Pi's catalog prices for Gemini 2.5 Flash, and OpenRouter's listed price for the paid version of Nemotron 3.5 Lightning.
3. **Free-tier rate limits.** OpenRouter's free models allow about 50 requests a day per account, and Gemini's free tier limits requests per minute. Pi retries failed calls, and any call that still failed is counted in the "LLM calls (errors)" column of RESULTS.md. A run whose failure is a rate limit is marked **quota-limited** in FAILURES.md rather than counted as a model failure.
4. **All 15 runs ran at the same time on GitHub Actions.** This raises the chance of rate limits, since A and Best share one Gemini key, and B and Best share one OpenRouter key.
5. **The runs ran on GitHub Actions, not on Copperline's machines.** Wall-clock and latency figures include GitHub runner and network conditions.
6. **No tuning runs.** The policy thresholds were set from reasoning and from three local smoke tests on toy prompts, not tuned on other SWE-rebench tasks. The held-out runs are its first real test.

## Plugin

7. **The latency target is measured, not enforced.** Each call's latency is logged and the receipt shows the median, but v1.0.0 has no rule that switches because of latency.
8. **Effort is not routed.** Both engines return `effort: "default"`. I did not test whether changing reasoning effort keeps Gemini's cache.
9. **The `score` engine's weights are hand-set, not trained.** It is a second, swappable engine. It is not evidence of a learned model. All Best runs used the `rules` engine.
10. **No hosted decision model (Jev).** I did not have access to it. Both engines are LLM-free, as the brief allows.
11. **The prefix-size estimate is approximate.** The "new tokens" part is characters ÷ 4. Gemini's implicit cache does not promise a hit, so a "warm" estimate can be wrong when Gemini reports no cached tokens. RESULTS.md and CLAIMS.md compare estimates with reported usage.
12. **One request rewrite outside sub-tasks.** For Gemini only, the plugin adds Google's placeholder `thoughtSignature` to function-call parts that came from the other model (see DESIGN.md). Without it, a step-up from Nemotron to Gemini fails with HTTP 400. Content is unchanged.
13. **Sub-tasks depend on the model choosing to call `subtask`.** If the model never calls it, level 2 is not exercised in the held-out runs. The traces show whether it was called.
14. **The child process is assumed to find `pi` on PATH.** That holds in Harbor's container, where Pi is installed globally.
15. **Floor matching is text-based.** A floor fires when a touched path or the task text contains `payments/` or `auth/`. The held-out tasks contain neither, so the floors were never triggered in these runs. Only `scripts/test_policy.ts` exercises them.
16. **Task outcome is added after the run.** Inside the container the router cannot know whether the tests passed. `scripts/collect.py` copies Harbor's verifier result into each decision record.

## Process

17. **The router code changed slightly after the held-out runs started.** I made a path fallback in `loadPolicy` so the tests run under plain Node, and added docs and tests. Routing behaviour is unchanged. The Best runs used commit `82058d7`.
