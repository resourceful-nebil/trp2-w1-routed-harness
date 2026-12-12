# Design: the Copperline router (Pi 1.8.0, policy v1.2.0)

## Parts and the line between them

```
Pi agent loop ──► route() of virtual model router/auto  (plugin/index.ts)
                    │ 1. features   = extractFeatures(messages)        plugin/features.ts
                    │ 2. estimate   = stay vs switch price             plugin/switchcost.ts
                    │ 3. advice     = engine.advise(features)          plugin/engines/index.ts
                    │ 4. decision   = policy.decide(advice, …)         plugin/policy.ts  ◄─ policy/policy.json
                    │ 5. trace      = one JSONL record                 plugin/trace.ts
                    ▼
               physical model (nvidia/mistralai/mistral-large-4-1t-a52b or nvidia/nvidia/nemotron-3.5-lightning-30b-a3b)
```

**Engines (shared interface).** `Engine.advise(features, currentTier) → {tier, effort, confidence, why}`. There are two, and neither uses an LLM. Pick one with `ROUTER_ENGINE` without touching the policy:

- `rules` (the default, and my "Best") applies thresholds to session signals.
- `score` is a logistic score over the same features. Its weights are hand-set, not trained.

An engine can only *suggest* a tier. It cannot see or change the policy, and its answer passes through `decide()`, which applies floors **after** everything else.

**Signals from the run** (`features.ts`): failed tool results in a row; test commands whose output shows failures; edits to the same file; replies without a successful edit; quiet replies. Step-up uses the first four. Step-down needs quiet replies plus a cold or small cache.

## Two levels of routing, and what context each receives

| Level | When it decides | Context the work receives | Cost |
|---|---|---|---|
| 1. Between LLM calls | `route()` runs before **every** request of the agent loop (`user`, `continuation`, `retry`). Requests outside the loop (`direct`, e.g. compaction summaries) go to the cheapest allowed tier. | Pi's own full context, untouched. The plugin never assembles or trims it. | A switch re-sends the whole prefix to a model with an empty cache. |
| 2. Sub-task | The model calls the `subtask` tool. | Only the written spec (at most 6,000 chars), in a fresh `pi --print --no-session` process in the same working directory. | A cold cache by construction, so nothing warm is lost. The child's tokens are logged as their own decision record. |

## Switch-cost model (`switchcost.ts`)

Before every call it records `stay_usd` and `switch_usd` for the next call's input:

- `cached` = the last call's input + cache read + cache write + output. Its whole prompt and answer are now the prefix.
- `new` ≈ the characters added since then ÷ 4.
- The cache is **warm** when the time since the last response is under the model's `cache_ttl_seconds` (300 s) and there was no compaction since.
- `stay = warm ? cached × cache_read + new × input : (cached + new) × cache_write`
- `switch = (cached + new) × cache_write(other model)`
- `payback = (switch − stay) ÷ (prefix × (cache_read_cur − cache_read_other))`

Neither model's reference listing has a write premium, so `cache_write` = the input price. The brief's example (60k prefix, read 0.05, write 1.25, one fifth of the price) gives stay 3,000 and switch 15,000 token-equivalents. That is the same formula with different prices. After each response, `message_end` adds the provider's reported `input`, `cacheRead`, `cacheWrite` and `output`, so each estimate can be checked against what actually happened.

## What each switch loses

1. **The warm prompt cache.** The new model pays full price for the whole prefix.
2. **The previous model's thinking blocks.** Pi drops them for a different model.
3. **Provider formatting.** With the v1.0.0 pool, we found that Gemini **rejects** a history whose tool calls came from another model: `400 Function call is missing a thought_signature`. The plugin adds Google's documented placeholder signature to those function-call parts only (`before_provider_request`, traced as `compat_patch`). This is the only place the plugin touches a request outside a sub-task. Without it, every cheap→strong step-up would end the task. The patch only acts on Gemini-format requests (`contents[].parts[]`), so it is inactive with the v1.2.0 NVIDIA models, which use the OpenAI chat format.

## Compaction

Pi's compaction replaces the start of the history with a summary, which invalidates the cache. On `session_compact` the plugin marks the next call as `cache_cold_reason: "compaction"`. That makes the next call a cheap moment to switch, and the switch estimate prices it as a full write. The router state is stored on the session branch, so it survives compaction.

## Does a model change take effect at the next LLM call?

Yes, by construction: a virtual model's `route()` is called before each request, and the request is sent to the model it returns. **How I tested it** (12 Dec 2026, Pi 1.8.0, local smoke test with the v1.0.0 pool and `start_tier: cheap`):
- Call 1 and call 2 went to Nemotron (OpenRouter).
- Two failed commands fired `step_up`.
- Call 3 was dispatched to `google/gemini-2.5-flash`.
- The held-out Best runs give the same check for every decision with the v1.2.0 models.

Every decision record stores `to` (what the router chose) and `actual_usage.dispatched_model` (the model named on the assistant message Pi received). The field `model_change_took_effect` is true when they match. `scripts/collect.py` counts any mismatch in the Best runs.

## Platform

- **Pi** `@earendil-works/pi-coding-agent` **1.8.0**, pinned in the Harbor run (`--ak version=1.8.0`).
- **Harbor 0.28.0**, with its built-in `pi` agent adapter, extended by `harbor/routed_pi.py`. The extension copies the plugin to `~/.pi/agent/extensions/copperline-router/`, where Pi auto-discovers it, and writes `/logs/agent/router/loaded.txt`. The traces of every Best run show the plugin was loaded.
