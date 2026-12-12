# Known gaps

Every gap I know of. If grading finds one that is not here, that is my miss.

## Evaluation

1. **One run per configuration per task (n = 1).** With 5 tasks, a difference of one task is within run-to-run noise. No result here separates routing from luck.
2. **Free tiers, not the prices Copperline would pay.** We paid $0: both models are called through NVIDIA's free API. All costs are computed from the token counts the provider reported, at the reference prices in `policy/policy.json`. These are the OpenRouter listings in Pi 1.8.0's catalog for Mistral Large 4 and Nemotron 3.5 Lightning.
3. **The model pool changed twice before the held-out results.**
   - **Attempt 1** (policy v1.0.0: Gemini 2.5 Flash + Nemotron on OpenRouter's free tier) ran out of free-tier quota within minutes. All 15 runs died early and scored 0/5 for A, B and Best. The runs are kept in `runs/attempt1-v1.0.0-quota-limited/` and `traces/attempt1-v1.0.0-quota-limited/`.
   - **Attempt 2** (v1.1.0: Kimi K3.1 Pro on NVIDIA) was cancelled after its first finished run. Kimi answered every call with 503 "overloaded", and a probe a few minutes later got 429. Those runs are not committed.
   - **RESULTS.md reports attempt 3** (v1.2.0). A and B come from workflow run 49002671993. To save time, Best was started at 20:31 EAT in a second run, 49004258578. Run 49002671993 later started its own Best jobs as well. **Decided at 21:02 EAT, before any of those outcomes were known:** the Best result is run 49004258578. The duplicate Best runs from 49002671993 are not reported, so that I could not pick the better of two. The routing rules are identical in all three versions; only the models and prices changed.
4. **Rate limits on NVIDIA's free API.** About 40 requests a minute per key are shared by every run. The workflow runs at most 5 runs at once, and Pi retries failed calls. Calls that still failed are counted in the "LLM calls (errors)" column of RESULTS.md, and a task lost to them is marked **quota-limited** in FAILURES.md.
5. **The runs ran on GitHub Actions, not on Copperline's machines.** Wall-clock and latency figures include GitHub runner and network conditions.
6. **No tuning runs.** The policy thresholds were set from reasoning and from three local smoke tests on toy prompts, not tuned on other SWE-rebench tasks. The held-out runs are its first real test.

## Plugin

7. **The latency target is measured, not enforced.** Each call's latency is logged and the receipt shows the median, but no policy version has a rule that switches because of latency.
8. **Effort is not routed.** Both engines return `effort: "default"`. I did not test whether changing reasoning effort keeps the provider's cache.
9. **The `score` engine's weights are hand-set, not trained.** It is a second, swappable engine. It is not evidence of a learned model. All Best runs used the `rules` engine.
10. **No hosted decision model (Jev).** I did not have access to it. Both engines are LLM-free, as the brief allows.
11. **The prefix-size estimate is approximate.** The "new tokens" part is characters ÷ 4. The provider may not cache or report cached tokens at all, so a "warm" estimate can be wrong whenever no cached tokens come back. RESULTS.md and CLAIMS.md compare estimates with reported usage.
12. **One request rewrite outside sub-tasks.** With the v1.0.0 pool (Gemini only), the plugin adds Google's placeholder `thoughtSignature` to function-call parts that came from the other model (see DESIGN.md). Without it, a step-up from Nemotron to Gemini fails with HTTP 400. Content is unchanged. The code is inactive with the v1.2.0 NVIDIA models.
13. **Sub-tasks depend on the model choosing to call `subtask`.** **In the held-out runs the model never called it**, so level 2 (sub-tasks) was not exercised; it was only run in local smoke tests.
14. **The child process is assumed to find `pi` on PATH.** That holds in Harbor's container, where Pi is installed globally.
15. **Floor matching is text-based.** A floor fires when a touched path or the task text contains `payments/` or `auth/`. The held-out tasks contain neither, so the floors were never triggered in these runs (confirmed: no `floor:` rule in `traces/`). Only `scripts/test_policy.ts` exercises them.
16. **Task outcome is added after the run.** Inside the container the router cannot know whether the tests passed. `scripts/collect.py` copies Harbor's verifier result into each decision record.

## Process

17. **Code changes between attempts.** Between attempts I added a path fallback in `loadPolicy` so the tests run under plain Node, plus docs and tests. Routing behaviour is unchanged. Attempt 3 ran on the commit that sets policy v1.2.0 (see `git log`).
18. **A and Best ran at the same time on one NVIDIA key.** Workflow run 49002671993 ran its A, B and (unreported) Best jobs alongside run 49004258578, up to 10 jobs at once. 6 of the 10 A and Best runs hit Harbor's 3,000 s timeout, and Best pyinfra made only 16 calls in 50 minutes. Provider slowness is therefore mixed into both pass rates and wall-clock times, and I cannot attribute the A-vs-Best difference to routing.
19. **Receipts are missing for timed-out runs.** The receipt is written on `agent_settled`, which never fires when Harbor kills the agent. Only Best fusesoc has `receipt.json`. RESULTS.md is computed from the per-call decision records and Pi's session files instead (FAILURES.md F5).
20. **Two policy flaws found after the runs are not fixed in the submitted policy.** These are the warm-cache rule ordering (FAILURES F1) and the no-progress counter not resetting at a switch (F2). Policy v1.2.0 is submitted as it ran, so the traces match the code. There is no "Best, after fix" row.
