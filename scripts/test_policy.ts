// Policy tests. Run: node scripts/test_policy.ts   (Node 23.6+ strips TypeScript types)
// Guards PREDICTIONS.md scenario 1 (a renamed policy field silently dropping the payments/ floor).
import assert from "node:assert/strict";
import { rulesEngine, scoreEngine } from "../plugin/engines/index.ts";
import { extractFeatures } from "../plugin/features.ts";
import { decide, loadPolicy, type RouterState } from "../plugin/policy.ts";
import { estimate } from "../plugin/switchcost.ts";

const policy = loadPolicy();
assert.ok(policy.floors.length >= 2, "policy must define floors");
for (const key of ["start_tier", "cost_ceiling_per_task_usd", "latency_target_ms_per_call", "step_up", "step_down", "no_switch"]) {
	assert.ok(key in policy, `policy.json is missing ${key}`);
}

const quiet = (n: number) => {
	const msgs: any[] = [{ role: "user", content: "Fix the bug" }];
	for (let i = 0; i < n; i++) {
		msgs.push({ role: "assistant", content: [{ type: "toolCall", id: `c${i}`, name: "read", arguments: { path: "src/app.py" } }], usage: { input: 1000, output: 50 }, timestamp: Date.now() - 600_000, provider: "google", model: "gemini-2.5-flash" });
		msgs.push({ role: "toolResult", toolCallId: `c${i}`, toolName: "read", isError: false, content: [{ type: "text", text: "ok" }] });
	}
	return msgs;
};
const st: RouterState = { tier: "strong", callsSinceSwitch: 10, switches: 0, costSoFarUsd: 0, slowCallsInARow: 0 };

// 1. Quiet run + cold cache -> both engines advise cheap and the policy steps down.
{
	const f = extractFeatures(quiet(5));
	const est = estimate(policy.models.strong, policy.models.cheap, f.lastPrefixTokens, f.newTokensSinceLast, 600, undefined);
	assert.equal(est.cache_warm, false);
	for (const eng of [rulesEngine, scoreEngine]) {
		const d = decide(policy, eng.advise(f, "strong"), f, est, st, "continuation");
		assert.equal(d.tier, "cheap", `${eng.name}: expected step_down, got ${d.rule}`);
	}
}
// 2. Same run, but the task touches payments/ -> the floor holds whatever the engine says.
{
	const msgs = quiet(5);
	msgs[0] = { role: "user", content: "Fix rounding in payments/ledger.py" };
	const f = extractFeatures(msgs);
	const est = estimate(policy.models.strong, policy.models.cheap, f.lastPrefixTokens, f.newTokensSinceLast, 600, undefined);
	const d = decide(policy, { engine: "test", tier: "cheap", effort: "default", confidence: 1, why: "forced" }, f, est, st, "continuation");
	assert.equal(d.tier, "strong");
	assert.equal(d.rule, "floor:payments/");
}
// 3. Two failed commands in a row on cheap -> step up.
{
	const msgs = quiet(1);
	for (let i = 0; i < 2; i++) {
		msgs.push({ role: "assistant", content: [{ type: "toolCall", id: `e${i}`, name: "bash", arguments: { command: "make" } }], usage: {}, timestamp: Date.now(), provider: "openrouter", model: "x" });
		msgs.push({ role: "toolResult", toolCallId: `e${i}`, toolName: "bash", isError: true, content: [] });
	}
	const f = extractFeatures(msgs);
	const est = estimate(policy.models.cheap, policy.models.strong, 1000, 10, 5, undefined);
	const d = decide(policy, rulesEngine.advise(f, "cheap"), f, est, { ...st, tier: "cheap" }, "continuation");
	assert.equal(d.rule, "step_up");
}
// 4. The brief's example: 60k prefix, read 0.05x, write 1.25x, target at 1/5 price -> 3,000 vs 15,000.
{
	const cur = { provider: "x", id: "x", cache_ttl_seconds: 300, price_per_mtok: { input: 1, output: 1, cache_read: 0.05, cache_write: 1.25 } };
	const tgt = { provider: "y", id: "y", cache_ttl_seconds: 300, price_per_mtok: { input: 0.2, output: 0.2, cache_read: 0.01, cache_write: 0.25 } };
	const e = estimate(cur, tgt, 60_000, 0, 10, undefined);
	assert.equal(Math.round(e.stay_usd * 1e6), 3000);
	assert.equal(Math.round(e.switch_usd * 1e6), 15000);
}
console.log("policy tests: all passed");
