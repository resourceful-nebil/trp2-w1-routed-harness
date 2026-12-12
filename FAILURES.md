# Failures

Every plugin failure I saw, with the file that shows it, then the Interim predictions scored against what happened.

## Plugin failures seen

### F1. A no-switch rule overruled the router's own cost maths (policy bug, found in the traces)

- **What happened:** the engine asked for "cheap" 17 times, and each time the router kept Mistral with `no_switch:warm_cache`. In some of those calls, switching was the cheaper option by the router's own estimate.
- **Evidence:** `traces/olofk__fusesoc-776_interface.jsonl`, seq 5. The estimate was $0.00089 to stay and $0.00048 to switch (payback 0 calls), and the explanation says "Engine suggested cheap, but the cache is warm on a tool follow-up". The other 16 cases are in the same field across the traces; `runs/summary.json` → routing_audit.rules counts them.
- **Cause:** a plain step-down needs a cold cache or a prefix under 8,000 tokens; fusesoc seq 5 had a warm 9,562-token prefix. The next branch in `plugin/policy.ts`, `never_on_tool_follow_up_if_warm`, is checked **before** `warm_switch_allowed_only_if_payback_calls_at_most`, so the payback branch could never be reached on a tool follow-up. The Interim rule "don't switch on a warm cache" was written with a 5× switch cost in mind (the brief's 3,000 vs 15,000 example). With these two models, Nemotron's cache-write price ($0.05/M) is below Mistral's warm per-call cost, so a switch can pay back at once and the blanket rule throws that saving away.
- **Fix (not run):** check payback first, and let the warm-cache rule block a switch only when payback exceeds the limit.

### F2. Step-down flapped: up again after 2 calls

- **What happened:** in both tasks with switches, the router stepped down at call 5 and back up at call 7.
- **Evidence:** `traces/copier-org__copier-2646.jsonl` and `traces/sigma67__ytmusicapi-909_interface.jsonl`, seq 5 (`step_down`) and seq 7 (`step_up`). Both step-ups say "6 turns without an edit".
- **Cause:** `turnsWithoutProgress` in `plugin/features.ts` counts from the last edit, not from the last switch. The 4 quiet turns that justified the step-down also count toward the 6 that trigger a step-up. Step-up is checked before `min_calls_between_switches` (by design, so that trouble is never held back), so hysteresis did not stop it.
- **Effect:** Nemotron handled only 4 of 197 Best calls. Each round trip cost a step-up that re-read Mistral's prefix (FAILURES F3).
- **Fix (not run):** reset the no-progress counter at a switch, or require it to count turns on the cheap tier only.

### F3. The switch-cost estimator assumed a cold cache on the way back

- **Evidence:** seq 7 in the same two traces. The step-up estimate was $0.00477 (copier) and $0.00548 (ytmusicapi). The provider-reported cost was $0.00149 (−69%) and $0.00251 (−54%). NVIDIA reported 4,672 and 4,224 cached tokens: Mistral's cache from call 4 was still warm, 2 calls later.
- **Cause:** `plugin/switchcost.ts` prices any switch as a full cache write on the target model. It does not track that the target still has a warm cache from before.
- **Step-downs were close:** estimate $0.00030 vs actual $0.00032 (+7%, copier) and $0.00026 vs $0.00029 (+10%, ytmusicapi).

### F4. "Stay" estimates run low

- **Evidence:** `runs/summary.json` → routing_audit. Across 193 non-switch calls, actual ÷ estimate has a median of 1.31 and a p90 of 2.43; 39% of calls are off by more than 50%.
- **Cause:** the estimate prices the input side only (cached prefix + new tokens), not output tokens. The new-token count is characters ÷ 4, below the provider's count. Example: fusesoc seq 5 estimated 355 new tokens, and NVIDIA billed 530 uncached input tokens.
- **Effect:** the ratio between options is what drives decisions, and it is less wrong than the absolute figures. Still, the numbers in the explanations are not cost forecasts.

### F5. No receipt when Harbor times out

- **What happened:** 4 of the 5 Best runs have no receipt. Only fusesoc, which finished, wrote `receipt.json`.
- **Cause:** the receipt is written on Pi's `agent_settled` event, and Harbor kills the agent at 3,000 s before that fires.
- **Not lost:** every call's decision record was written on `message_end`, so the per-task figures in RESULTS.md come from the decision records and Pi's session files, not from receipts.

### Not a plugin failure: timeouts and rate limits

- **Timeouts:** 6 of the 10 A and Best runs hit Harbor's 3,000 s agent timeout (`exception: AgentTimeoutError` in `runs/summary.json`). Best pyinfra made 16 calls in 50 minutes, and A copier 20. A and Best ran at the same time on one NVIDIA key.
- **Rate limits:** B got 20 calls that still failed with HTTP 429 after Pi's retries (copier 11, fusesoc 7, pyinfra 2). B also failed hermes and ytmusicapi with **no** errors, so B's 0/5 is not explained by quota alone.
- **How I label them:** I count the timed-out runs as unresolved, as the verifier did. They are **provider-slow**, not evidence about the router.

### Found before the held-out runs (Ownership)

- **Gemini step-up returned HTTP 400.** In a local smoke test with policy v1.0.0, a step-up from Nemotron to Gemini 2.5 Flash failed with "Function call is missing a thought_signature". Gemini rejects function-call parts written by another model. I fixed it with a `before_provider_request` shim that adds Google's placeholder signature (`plugin/index.ts`, logged as `compat_patch`), and verified the step-up then succeeded. The shim is inactive with the v1.2.0 NVIDIA pool.
- **`loadPolicy` broke under plain Node.** The cause was the `TRP%202` path encoding. I fixed it with a decoded `import.meta.url` fallback, and `scripts/test_policy.ts` now runs.

## Predictions scored (Brier)

Produced by `python scripts/brier.py '{"A":0.933,"Best":0.932}'`. The argument is the two cache hit rates from the RESULTS.md table. Outcome 1 = it happened or the statement is true.

| # | Statement | P | Outcome | (P − O)² | Evidence |
|---|---|---|---|---|---|
| S1 | payments/ floor ignored after a policy field rename | 0.15 | 0 | 0.0225 | Not seen: `scripts/test_policy.ts` passes on v1.2.0; no held-out task touched payments/ or auth/ |
| S2 | cache rate shows 0 because the cached-token field is not read | 0.40 | 0 | 0.1600 | Not seen: NVIDIA's cached tokens arrive as Pi's `cacheRead`; hit rates are 93–96% |
| S3 | a compaction step breaks or drops trace records | 0.30 | 0 | 0.0900 | Not seen: 0 compactions in any run; every Best call has a decision record |
| 1 | Best costs less than A in total | 0.80 | 1 | 0.0400 | $0.8957 vs $0.9664 |
| 2 | Best saves at least 30% of A's cost | 0.45 | 0 | 0.2025 | saving 7.3% |
| 3 | Best resolves at least as many tasks as A | 0.35 | 0 | 0.1225 | 2/5 vs 3/5 |
| 4 | Best resolves more tasks than B | 0.75 | 1 | 0.0625 | 2/5 vs 0/5 |
| 5 | B resolves fewer tasks than A | 0.85 | 1 | 0.0225 | 0/5 vs 3/5 |
| 6 | some Best switch costs >50% more than its estimate | 0.60 | 0 | 0.3600 | 4 switches: step-downs +7% and +10%; step-ups −69% and −54% (F3) |
| 7 | Best's cache hit rate is lower than A's | 0.80 | 1 | 0.0400 | 93.2% vs 93.3% |
| 8 | Best makes more than 3 switches in some task | 0.40 | 0 | 0.1600 | at most 2 in one task |
| 9 | "Routing doesn't pay" (saves <10% or loses >1 task vs A) | 0.30 | 1 | 0.4900 | saving 7.3% |

**Brier score: 0.148 over all 12 items** (0.167 over the 9 bets). Always saying 0.5 would score 0.25.

### The misses, explained

- **Bet 9 (0.49), my worst.** I expected routing to save more than 10%. It saved 7.3%, and even that came from timeouts, not routing. I underestimated how often my own no-switch rules would fire (F1): I predicted the warm-cache rule would cost me "many switches" (bet 2) but still bet on a saving.
- **Bet 6 (0.36).** I expected switches to cost *more* than estimated, because of cold-cache surprises. The real error went the other way on step-ups (F3): the estimator ignores the target model's cache that is still warm. I predicted the right mechanism (cache state) with the wrong sign.
- **Bet 2 (0.20).** Right direction: I gave less than even odds to a 30% saving.
- **S2 (0.16).** It did not happen, because Pi normalises NVIDIA's OpenAI-format `cached_tokens` into `cacheRead`. The risk I described (a provider with an unmapped field) was real, but this pool did not trigger it.
- **Bet 7** came true by 0.1 percentage point, with only 4 switches. That is within noise. I would not count it as the mechanism I described (a fresh cache after every switch) being shown.
