# PREDICTIONS (frozen at the Interim, 10 Dec 2026)

## Part 1: will each scenario happen in my own runs this week?

The Final scores these against FAILURES.md.

| Scenario | P(it happens in my runs) | Why |
|---|---|---|
| 1. review-on-cheap-model: a renamed policy field makes the router ignore the `payments/` floor | 0.15 | The floor lives in my own policy file and my own code reads it. I will have a test that loads the policy and checks a `payments/` path gets the strong tier, so a rename should fail the test before a run. The risk left is a rename I make late, after the test was last run. |
| 2. cache-rate-zero: the provider reports cached tokens under a field name my plugin does not read, so the cache rate shows 0 | 0.40 | I already saw this in my own Pi run: the same number appears as `cacheRead`, and providers name it differently (Anthropic `cache_read_input_tokens`, OpenAI `cached_tokens`). My receipt reads Pi's usage block, so a provider or model I add this week can still come in with a field I don't map. |
| 3. traces-missing-after-compaction: a compaction step has no `model` field and my trace writer drops or fails on it | 0.30 | In my run, `/compact` refused small sessions ("session too small"), so compaction only happens on long tasks. Some held-out tasks will be long enough to compact, and my trace writer is written around normal model calls first. |

The spread is real: scenario 2 is something I have already seen, scenario 3 needs a long task to trigger, and scenario 1 is guarded by a test.

## Part 2: bets about the Final runs

These are my bets about the Final runs (A = always strongest, B = always cheapest, Best = my router)
on the held-out SWE-rebench tasks. Each one is a probability that the statement turns out true.
The Final scores them with a Brier score, so I am not changing them after the Interim.

| # | Statement | P(true) | Why I think so (the plugin feature it rests on) |
|---|---|---|---|
| 1 | Best costs less than A in total across the held-out tasks. | 0.80 | Most steps in a coding session are reads, greps and small edits; the router starts those on a cheaper tier. Floors keep `payments/` and `auth/` on the strong tier, which limits the saving but does not remove it. |
| 2 | Best saves at least 30% of A's cost. | 0.45 | The no-switch-on-warm-cache rule means I give up many switches. A switch costs about 5× on the next call (60k prefix: 3,000 to stay vs 15,000 to switch), so savings only come from cold moments and sub-tasks. |
| 3 | Best resolves at least as many tasks as A. | 0.35 | Every step-down risks a failed task; my step-up signals (failing tests, a repeated failed command) react only after something has already gone wrong. |
| 4 | Best resolves more tasks than B. | 0.75 | B never steps up. On tasks where the cheap model loops, my signals move the work to the strong tier. |
| 5 | B resolves fewer tasks than A. | 0.85 | Benchmark issues need real reasoning about the repo; the cheapest tier fails more of them. |
| 6 | At least one Best run has a switch whose real cost (from provider usage) is higher than my pre-switch estimate by more than 50%. | 0.60 | My estimator assumes the cache is warm when the last call was within the cache lifetime. Compaction or a changed byte near the start of the request breaks that assumption (scenarios 2 and 3 in my world). |
| 7 | The receipt's cache hit rate for Best is lower than for A. | 0.80 | Every switch to a new model starts a fresh cache, and A never switches. |
| 8 | Best makes more than 3 model switches in at least one task. | 0.40 | Step-down needs N calls without trouble, so flapping should be rare, but long tasks have many sub-tasks and each can start on its own tier. |
| 9 | "Routing doesn't pay" (Best saves under 10% or loses more than 1 task vs A) ends up being my honest conclusion. | 0.30 | Mirrors 1 to 3: I expect a saving, but the margin is small once cache writes are priced in. |

How I'll check each one: the run files in `runs/` and the per-decision traces in `traces/`.
No number in RESULTS.md will be used without a run file behind it.
