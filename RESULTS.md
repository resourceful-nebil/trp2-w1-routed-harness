# Results: A, B and Best on the 5 held-out tasks

**In one line:** Best cost 7.3% less than A in total but resolved 2 tasks against A's 3. Per resolved task Best cost **39% more** ($0.448 vs $0.322). With one run per task (n = 1), and 6 of the 10 A and Best runs ending on Harbor's 50-minute timeout, none of these differences is outside run-to-run noise.

## Setup (attempt 3, policy v1.2.0)

| | A (always strong) | B (always cheap) | Best (router) |
|---|---|---|---|
| Harbor agent | `pi` (Harbor 0.28.0, Pi 1.8.0) | `pi` (Harbor 0.28.0, Pi 1.8.0) | `routed_pi:RoutedPi` ([harbor/routed_pi.py](harbor/routed_pi.py)), Pi 1.8.0 + this plugin |
| Model | `nvidia/mistralai/mistral-large-4-1t-a52b` (Mistral AI) | `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` (NVIDIA) | `router/auto` over those two, rules engine, [policy/policy.json](policy/policy.json) v1.2.0 |
| Where | GitHub Actions workflow run **49002671993** | run **49002671993** | run **49004258578** (pre-registered as the Best result in commit 083e6e4; see KNOWN_GAPS.md #3) |
| Config file | `runs/A/<task>/config.json` | `runs/B/<task>/config.json` | `runs/Best/<task>/config.json` |

Every model was called through NVIDIA's free API (build.nvidia.com), so **paid = $0**. Costs below are **reference** costs: the provider-reported token counts × the per-million prices in `policy/policy.json`. Mistral Large 4: input 0.70, output 2.10, cache read 0.07. Nemotron 3.5 Lightning: 0.05, 0.16, 0.01. Agent timeout: 3,000 s per task, Harbor's default for these tasks.

## The table

Built by `python scripts/collect.py <artifacts>` from `runs/`; per-task rows are in [runs/summary.json](runs/summary.json).

| Config | Passed | Cost per passed task (ref. USD): cached in / uncached in / output = total | Paid | Cache hit rate | Median latency per LLM call | Median wall-clock per task | Switches | LLM calls (errors) |
|---|---|---|---|---|---|---|---|---|
| A | 3/5 | 0.1461 / 0.1057 / 0.0704 = **0.3221** (all tasks: 0.9664) | $0 | 93.3% | 16.4 s | 41.7 min | 0 | 192 (0) |
| B | 0/5 | n/a (no task passed) (all tasks: 0.1670) | $0 | 95.5% | 1.6 s | 2.9 min | 0 | 356 (20) |
| Best | 2/5 | 0.1959 / 0.1382 / 0.1137 = **0.4478** (all tasks: 0.8957) | $0 | 93.2% | 14.8 s | 50.0 min | 4 | 197 (0) |

Cache hit rate = cached input tokens ÷ all input tokens. "Errors" = calls that ended with `stopReason: error` after Pi's own retries; all 20 in B are HTTP 429 (NVIDIA rate limit).

## Per task

| Task | A | B | Best |
|---|---|---|---|
| copier-org__copier-2646 | ✗ timeout (20 calls, $0.178) · `Z5jofeN` | ✗ (132 calls, 11 × 429, $0.074) · `cg3x8tV` | **✓** (46 calls, 2 switches, $0.181; passed although the agent hit the timeout) · `LPzBSCQ` |
| nesquena__hermes-webui-330_interface | **✓** (37 calls, $0.175) · `Nse6HW2` | ✗ (47 calls, $0.029) · `Xah7eUX` | ✗ timeout (46 calls, $0.314) · `KAwjKwt` |
| olofk__fusesoc-776_interface | **✓** (38 calls, $0.083) · `kjiqxqy` | ✗ (77 calls, 7 × 429, $0.028) · `BjFUDBX` | **✓** (27 calls, 0 switches, $0.060) · `ehdnTnv` |
| pyinfra-dev__pyinfra-1679_interface | **✓** (40 calls, $0.172) · `zLRD7mr` | ✗ (48 calls, 2 × 429, $0.013) · `zaDoNf8` | ✗ timeout (16 calls, $0.085) · `6bywoo5` |
| sigma67__ytmusicapi-909_interface | ✗ timeout (57 calls, $0.359) · `aRgNyYX` | ✗ (52 calls, $0.023) · `KpjkqxR` | ✗ timeout (62 calls, 2 switches, $0.256) · `7x2ifiz` |

The short code is Harbor's trial id; the trial folder is `runs/<config>/<task>/`. Each Best decision record is in `traces/<task>.jsonl`.

## Where Best did worse than A, plainly

- **Resolved fewer tasks:** 2 vs 3. Best lost hermes and pyinfra, which A passed, and won copier, which A lost.
- **Cost more per resolved task:** $0.448 vs $0.322 (+39%). The 7.3% total saving ($0.896 vs $0.966) came almost entirely from Best runs that timed out with fewer calls, not from routing. 193 of 197 Best calls (98%) went to Mistral, the same model as A.
- **Slower:** the median Best task ran into the 50-minute limit (4 of 5 timed out, against 2 of 5 for A). Best pyinfra made only 16 calls in 50 minutes, so most of its time was spent waiting on the provider. A and Best shared one NVIDIA key and ran at the same time, so slow-provider time is mixed into both. I cannot separate it from routing with these runs (KNOWN_GAPS.md #4, #18).

## Did routing do anything?

Very little (from the audit in `runs/summary.json`, routing_audit):

| Rule fired | Calls |
|---|---|
| start | 5 |
| stay | 171 |
| no_switch:warm_cache (engine said "cheap", the router kept Mistral) | 17 |
| step_down (Mistral → Nemotron) | 2 |
| step_up (Nemotron → Mistral) | 2 |

Both step-downs were reversed 2 calls later by a step-up on "6 turns without an edit". That counter does not reset at a switch, so Nemotron got 2 calls before the counter tripped (FAILURES.md F2). No sub-task was called and no compaction happened in any run.

**Estimate vs actual.** For each call where the router stayed on a model, the provider-reported cost was a median **1.31×** the "stay" estimate (p90 2.43×, 39% of 193 calls off by more than 50%). For the 4 switches, see FAILURES.md F3.

## Earlier attempts (not the held-out result)

- **Attempt 1, policy v1.0.0** (Gemini 2.5 Flash strong, Nemotron free on OpenRouter cheap): every config 0/5, **quota-limited**. Gemini returned 429 after 15 requests a minute, and OpenRouter after 50 requests a day. Files: [runs/attempt1-v1.0.0-quota-limited/](runs/attempt1-v1.0.0-quota-limited/), [traces/attempt1-v1.0.0-quota-limited/](traces/attempt1-v1.0.0-quota-limited/).
- **Attempt 2, policy v1.1.0** (Kimi K3.1 Pro on NVIDIA): cancelled after NVIDIA returned 503 "overloaded" on Kimi. No complete run files.

No "Best, after fix" row: I found the flaws in FAILURES.md after these runs and did not have time to re-run before the deadline.
