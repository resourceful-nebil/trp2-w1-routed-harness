# Copperline routing policy, version 1.0.0

This page is the plain-language version of `policy/policy.json`. The two must say the same thing; if they ever differ, the JSON file is what the plugin runs. The router has two parts: an **engine** that suggests a model, and this **policy**, which decides. The engine's answer is only advice. Every rule below can overrule it.

## Allowed models

| Tier | Model | Company | Price per million tokens (input / output / cached read) |
|---|---|---|---|
| strong | Gemini 2.5 Flash (`google/gemini-2.5-flash`) | Google | $0.30 / $2.50 / $0.03 |
| cheap | Nemotron 3.5 Lightning (`openrouter/nvidia/nemotron-3.5-lightning:free`) | NVIDIA, via OpenRouter | $0.05 / $0.16 / $0.01 (reference) |

We used free tiers and paid $0. For the cheap model, costs are worked out at the price OpenRouter lists for the paid version of the same model, as a reference. No other model may be used.

## Limits

- **Cost ceiling per task: $0.50** at the prices above. If a task has already cost more than this on the strong model, the router moves it to the cheap model (rule `cost_ceiling`). The only exception is when a minimum tier applies (below).
- **Latency target: 30 seconds per model call.** Every call's time is recorded in the trace and the receipt. In version 1.0.0 the target is measured but does not trigger a switch (see KNOWN_GAPS.md).

## Minimum tiers (floors), which nothing can lower

- Any task that mentions or touches a path containing `payments/` always uses the **strong** model (rule `floor:payments/`).
- The same applies to `auth/` (rule `floor:auth/`).

Floors are checked **last**, after the engine and every other rule. Text in the task can only *raise* a task to a floor. It can never push the router below one.

## When the router starts, steps up, steps down, or refuses to switch

| Rule | Plain words |
|---|---|
| `start` | Every task starts on the **strong** model. Early on, it is still unclear how hard the task is. |
| `step_up` | Move to strong as soon as **any** of these happens: 2 failed commands in a row; 2 test runs that show failures (among the last 12 tool results); 3 edits to the same file; 6 replies without a successful edit. |
| `engine_up` | If the engine advises strong while we are on cheap, we move up. Stepping up is always allowed. |
| `step_down` | Move to cheap only when **all** of these hold: the engine advises cheap; there have been 4 quiet replies in a row with no failed tool; and the prompt cache is cold (an idle gap longer than 5 minutes, or a compaction) or the conversation is still small (under 8,000 tokens). |
| `step_down:pays_back` | Even on a warm cache, step down if the switch earns back its extra cost within 3 calls and the run has been quiet for 4 replies. |
| `no_switch:min_calls` | Never switch again within 3 calls of the last switch. |
| `no_switch:warm_cache` | Never step down on a tool follow-up while the cache is warm. Re-sending the whole conversation to a new model costs more than staying. |
| `no_switch:not_quiet_enough` | The engine wanted cheap, but the run has not been quiet long enough. |
| `stay` | No rule asked for a change. |

## Sub-tasks

When the agent hands work to the `subtask` tool, the child agent sees **only the written spec**, never the conversation. It runs on the **cheap** model unless the spec mentions a floor path (then strong). A sub-task always starts with an empty cache, so it loses no warm cache.

## Turning it off

- In Pi, type `/router off`. Pi is pinned to the strong model and routing stops (rule `routing_off`). Type `/router on` and select `router/auto` to resume.
- Or start Pi with `ROUTER_OFF=1`.
- Or simply choose a normal model instead of `router/auto`. The plugin then does nothing.

## Changing this policy

Edit `policy/policy.json`, raise `version`, and update this page in the same commit. Every decision record carries the policy version, so a change can be checked against past traces.
