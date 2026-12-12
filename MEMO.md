# Memo: should Copperline route model calls per step?

**To:** VP Engineering, Copperline · **From:** Nebiyou Elias · **12 Dec 2026**

## Recommendation

**Do not turn routing on for engineers yet.** Keep Pi pinned to the strong model. Run the router in shadow for two weeks: log its decisions without acting on them. On 5 benchmark tasks it saved 7% at most, and that saving was not caused by routing. It also resolved one task fewer than the strong model alone, which is within noise for 5 tasks. Two rule-order bugs kept it from switching at all on 98% of calls. Fix those, then re-test on at least 20 tasks before deciding.

## What routing saved and cost

| | Strong model only (A) | Router (Best) |
|---|---|---|
| Tasks resolved (of 5) | 3 | 2 |
| Total cost at list prices | $0.97 | $0.90 (−7%) |
| Cost per resolved task | $0.32 | $0.45 (+39%) |
| Calls sent to the cheap model | 0 | 4 of 197 |

- **The 7% is not a routing saving.** It comes from runs that hit the 50-minute time limit and so made fewer calls. Both models ran on NVIDIA's free API, so we actually paid $0. The figures above are what the same tokens would cost at list prices.
- **The cheap model alone resolved 0 of 5.** Its costs were 6× lower, but it does not do this work unassisted.

Source: RESULTS.md, built from the run files in `runs/`.

## Why it barely switched

- **Bug 1: the cache rule ran first.** A "never switch while the cache is warm" rule is checked before the rule that asks whether switching pays. It blocked 17 switches, some of which the router's own estimate said were cheaper.
- **Bug 2: the counter did not reset.** Each time the router moved to the cheap model, a "no edit for 6 turns" counter that does not reset at a switch sent it back to the strong model 2 calls later.

Both bugs are in FAILURES.md (F1, F2), with the trace lines that show them.

## What an engineer sees

- **Nothing changes in how they work.** They run `pi --model router/auto`.
- **`/route` explains the last decisions in plain words**, for example: "Engine suggested cheap, but the cache is warm on a tool follow-up: staying costs $0.00089, switching $0.00048".
- **Every call leaves a record** of the model, why it was picked, what staying would have cost, and the actual usage.
- **Paths under `payments/` and `auth/` always get the strong model.** Tests pass for this, but no benchmark task touched those paths.

## How to turn it off

- **In a session:** type `/router off`. Pi is pinned to the strong model at once.
- **For everyone:** set `ROUTER_OFF=1`, or uninstall with `rm -rf ~/.pi/agent/extensions/copperline-router`.

No other part of Pi depends on the router.

## Limits to keep in mind

- One run per task, 5 tasks.
- Free-tier rate limits and slow responses: 6 of the 10 strong-model and router runs timed out.
- Prices are list prices, not a Copperline contract.

See KNOWN_GAPS.md.
