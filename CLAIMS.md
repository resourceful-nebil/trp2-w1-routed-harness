# Claims

Each claim, how sure I am, and the file behind it. n = 1 run per config per task, 5 tasks. Confidence is my probability that the claim would hold on a re-run of the same setup.

| # | Claim | Confidence | Evidence |
|---|---|---|---|
| 1 | On these 5 tasks, Best resolved 2, A resolved 3 and B resolved 0. | Certain (it is what the verifier reported) | `runs/<config>/<task>/result.json` → verifier_result; `runs/summary.json` |
| 2 | Best cost 7.3% less than A in total at reference prices ($0.896 vs $0.966). | Certain for these runs. **Low (≈0.3) that routing caused it.** 98% of Best calls went to A's own model; the gap comes mostly from timed-out runs that made fewer calls. | `runs/summary.json` per_task reference_usd; `traces/*.jsonl` dispatched_model |
| 3 | Per resolved task, Best cost more than A ($0.448 vs $0.322). | Certain for these runs; low that it generalises (one task more or less changes it a lot). | RESULTS.md table |
| 4 | Routing, as configured in v1.2.0, rarely switches: 4 switches in 197 calls. | High (0.85). The cause is in the rule order (FAILURES F1, F2), not in chance. | `runs/summary.json` routing_audit; `traces/*.jsonl` rule_fired |
| 5 | The warm-cache rule blocked switches that the router's own estimate said were cheaper. | Certain (deterministic code path, seen in the trace) | `traces/olofk__fusesoc-776_interface.jsonl` seq 5; `plugin/policy.ts` |
| 6 | The cheap model alone (B) does not solve these tasks. | Moderate (0.7). 0/5, but 3 of the 5 runs lost calls to HTTP 429. Hermes and ytmusicapi failed with no errors. | `runs/B/*/agent/pi.txt`; `runs/summary.json` error_calls |
| 7 | Prompt caching works through NVIDIA's API for both models: 93–96% of input tokens were cached. | High (0.9) | RESULTS.md cache hit rate; `cacheRead` in `runs/*/*/agent/pi/sessions/*.jsonl` |
| 8 | The switch-cost estimator is close on step-downs (+7%, +10%) and too high on step-ups (−54%, −69%), because it ignores the target model's cache that is still warm. | Moderate (0.6): 4 switches only. | FAILURES F3; traces seq 5 and 7 for copier and ytmusicapi |
| 9 | Per-call "stay" estimates run low: actual is a median 1.31× the estimate. | High (0.85) for the direction, from 193 calls | `runs/summary.json` routing_audit |
| 10 | Every Best call has a decision record with inputs, rule, explanation, estimate and actual usage. | Certain for these runs (197 records, 197 Pi calls) | `traces/*.jsonl`; RESULTS.md LLM calls column |
| 11 | The `payments/` and `auth/` floors hold against an engine that says "cheap". | High in tests; **untested in held-out runs** (no task touched those paths) | `scripts/test_policy.ts` |
| 12 | Routing quality cannot be separated from provider slowness in these runs. 6 of 10 A and Best runs timed out on one shared free key. | High (0.9) | `runs/summary.json` exception = AgentTimeoutError; KNOWN_GAPS.md #4 |

**What I do not claim:** that routing saves money for Copperline, that Best is better or worse than A at solving tasks, or that the Interim's 3,000 vs 15,000 switch-cost example holds for these models.
