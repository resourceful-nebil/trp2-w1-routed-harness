// The policy decides. It reads policy/policy.json, takes the engine's advice and the switch
// estimate, and returns the final tier plus the name of the rule that fired. Floors are applied
// AFTER the engine's answer, so nothing an engine (or text in the task) says can go below a floor.
// Written for this project (Nebiyou Elias).
import * as fs from "node:fs";
import * as path from "node:path";
import type { Advice, Tier } from "./engines/index.ts";
import type { Features } from "./features.ts";
import type { SwitchEstimate, TierModel } from "./switchcost.ts";

export interface Policy {
	version: string;
	models: Record<Tier, TierModel>;
	start_tier: Tier;
	cost_ceiling_per_task_usd: number;
	latency_target_ms_per_call: number;
	floors: { path_prefix: string; min_tier: Tier }[];
	step_up: { failed_commands_in_a_row: number; failing_test_runs: number; same_file_edits: number; turns_without_progress: number };
	step_down: { quiet_turns: number; only_when_cache_cold_or_prefix_below_tokens: number };
	no_switch: { min_calls_between_switches: number; never_on_tool_follow_up_if_warm: boolean; warm_switch_allowed_only_if_payback_calls_at_most: number };
	subtask: { default_tier: Tier; max_spec_chars: number };
}

export function loadPolicy(): Policy {
	const here = typeof __dirname !== "undefined" ? __dirname : path.dirname(decodeURIComponent(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1"));
	const candidates = [
		process.env.ROUTER_POLICY,
		path.join(here, "policy.json"),
		path.join(here, "..", "policy", "policy.json"),
	].filter(Boolean) as string[];
	for (const p of candidates) if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf8"));
	throw new Error(`router: policy.json not found in ${candidates.join(", ")}`);
}

export interface RouterState {
	tier: Tier;
	callsSinceSwitch: number;
	switches: number;
	costSoFarUsd: number;
	slowCallsInARow: number;
}

export interface Decision {
	tier: Tier;
	rule: string; // which policy rule fired
	plain: string; // one sentence an engineer can read
}

const RANK: Record<Tier, number> = { cheap: 0, strong: 1 };

export function floorFor(policy: Policy, f: Features): { tier: Tier; rule: string } | undefined {
	for (const fl of policy.floors) {
		const hit = f.touchedPaths.some((p) => p.includes(fl.path_prefix)) || f.taskText.includes(fl.path_prefix);
		if (hit) return { tier: fl.min_tier, rule: `floor:${fl.path_prefix}` };
	}
	return undefined;
}

export function decide(
	policy: Policy,
	advice: Advice,
	f: Features,
	est: SwitchEstimate,
	state: RouterState,
	reason: string,
): Decision {
	const cur = state.tier;
	let tier: Tier = cur;
	let rule = "stay";
	let plain = `Stayed on ${cur}: no rule asked for a change.`;

	const su = policy.step_up;
	const stepUp =
		f.failStreak >= su.failed_commands_in_a_row ||
		f.failingTestRuns >= su.failing_test_runs ||
		f.maxSameFileEdits >= su.same_file_edits ||
		f.turnsWithoutProgress >= su.turns_without_progress;

	if (f.assistantCalls === 0) {
		tier = policy.start_tier;
		rule = "start";
		plain = `First call of the task: started on ${tier} (policy start tier).`;
	} else if (stepUp && cur === "cheap") {
		tier = "strong";
		rule = "step_up";
		plain = `Stepped up to strong: ${f.failStreak} failed commands in a row, ${f.failingTestRuns} failing test runs, ${f.maxSameFileEdits} edits to one file, ${f.turnsWithoutProgress} turns without an edit.`;
	} else if (state.costSoFarUsd > policy.cost_ceiling_per_task_usd && cur === "strong") {
		tier = "cheap";
		rule = "cost_ceiling";
		plain = `Cost so far $${state.costSoFarUsd.toFixed(4)} is over the $${policy.cost_ceiling_per_task_usd} ceiling: moved to cheap.`;
	} else if (state.callsSinceSwitch < policy.no_switch.min_calls_between_switches && advice.tier !== cur) {
		rule = "no_switch:min_calls";
		plain = `Engine suggested ${advice.tier}, but only ${state.callsSinceSwitch} calls since the last switch (minimum ${policy.no_switch.min_calls_between_switches}).`;
	} else if (advice.tier === "cheap" && cur === "strong") {
		const sd = policy.step_down;
		const cacheOk = !est.cache_warm || est.prefix_tokens < sd.only_when_cache_cold_or_prefix_below_tokens;
		if (f.quietTurns >= sd.quiet_turns && cacheOk) {
			tier = "cheap";
			rule = "step_down";
			plain = `Stepped down to cheap: ${f.quietTurns} quiet turns and the cache is ${est.cache_warm ? "small" : `cold (${est.cache_cold_reason})`}, so the switch costs $${est.switch_usd} vs $${est.stay_usd} to stay.`;
		} else if (est.cache_warm && reason === "continuation" && policy.no_switch.never_on_tool_follow_up_if_warm) {
			rule = "no_switch:warm_cache";
			plain = `Engine suggested cheap, but the cache is warm on a tool follow-up: staying costs $${est.stay_usd}, switching $${est.switch_usd} (payback ${est.payback_calls ?? "never"} calls).`;
		} else if (est.payback_calls !== null && est.payback_calls <= policy.no_switch.warm_switch_allowed_only_if_payback_calls_at_most && f.quietTurns >= sd.quiet_turns) {
			tier = "cheap";
			rule = "step_down:pays_back";
			plain = `Stepped down to cheap: the switch pays back in ${est.payback_calls} calls.`;
		} else {
			rule = "no_switch:not_quiet_enough";
			plain = `Engine suggested cheap; policy kept strong (${f.quietTurns}/${sd.quiet_turns} quiet turns, cache ${est.cache_warm ? "warm" : "cold"}).`;
		}
	} else if (advice.tier === "strong" && cur === "cheap") {
		tier = "strong";
		rule = "engine_up";
		plain = `Engine advised strong (${advice.why}); stepping up is always allowed.`;
	}

	// Floors last: the engine's answer and the rules above can never end below a floor.
	const fl = floorFor(policy, f);
	if (fl && RANK[tier] < RANK[fl.tier]) {
		tier = fl.tier;
		rule = fl.rule;
		plain = `Held at ${fl.tier}: the task touches ${fl.rule.slice(6)}, which has a minimum tier.`;
	}
	return { tier, rule, plain };
}
