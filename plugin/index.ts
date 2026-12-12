// Copperline router: a Pi 1.8.0 extension that routes every LLM call between a strong and a
// cheap model (level 1) and runs self-contained sub-tasks in a fresh context (level 2).
//
// Pi API used: pi.registerVirtualModel (route() runs before EVERY request, so a model change takes
// effect at the next LLM call), message_end (actual usage), session_compact (cache reset),
// agent_settled (receipt), registerCommand (/route, /router), registerTool (subtask).
// Structure inspired by Pi's examples/extensions/jev-router.ts (MIT, Earendil Works); all routing,
// policy, cost and trace code here is written for this project (Nebiyou Elias).
import { spawn } from "node:child_process";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { pickEngine, type Tier } from "./engines/index.ts";
import { extractFeatures } from "./features.ts";
import { decide, floorFor, loadPolicy, type RouterState } from "./policy.ts";
import { callCostUsd, estimate } from "./switchcost.ts";
import { writeJson, writeRecord } from "./trace.ts";

const policy = loadPolicy();
const engine = pickEngine(process.env.ROUTER_ENGINE);
let routingOff = process.env.ROUTER_OFF === "1";

const taskId = process.env.ROUTER_TASK_ID || `task-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const TRACE_FILE = "decisions.jsonl";

let state: RouterState = { tier: policy.start_tier, callsSinceSwitch: 0, switches: 0, costSoFarUsd: 0, slowCallsInARow: 0 };
let coldReason: string | undefined; // set by compaction; cleared after the next call
let pending: any | undefined; // decision waiting for the provider's reported usage
let decisionSeq = 0;
let lastRequestStart = 0;
const recent: string[] = []; // plain-language lines for /route
const totals = {
	calls: 0,
	byModel: {} as Record<string, { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number; usd: number }>,
	pinnedAUsd: 0, // same tokens priced at configuration A's model (estimate)
	latenciesMs: [] as number[],
};

function modelOf(tier: Tier) {
	return policy.models[tier];
}

function physical(ctx: any, tier: Tier) {
	const m = modelOf(tier);
	const found = ctx.modelRegistry.find(m.provider, m.id);
	if (!found) throw new Error(`router: ${m.provider}/${m.id} is not in Pi's catalog`);
	return found;
}

function remember(line: string) {
	recent.push(line);
	if (recent.length > 20) recent.shift();
}

export default function (pi: ExtensionAPI) {
	pi.registerVirtualModel<RouterState>({
		provider: "router",
		id: "auto",
		name: "Copperline router",
		thinkingLevels: ["off", "low", "medium", "high"],
		contextWindow: 1_000_000,
		maxTokens: 65_536,
		route(request: any, ctx: any) {
			if (request.state) state = { ...request.state };
			const thinkingLevel = request.thinkingLevel;

			// Compaction summaries and other direct requests: no decision, cheapest allowed tier.
			if (request.reason === "direct") {
				const f = extractFeatures(request.messages);
				const tier: Tier = floorFor(policy, f)?.tier ?? (routingOff ? "strong" : "cheap");
				writeRecord(TRACE_FILE, { type: "direct", task_id: taskId, at: new Date().toISOString(), tier, model: `${modelOf(tier).provider}/${modelOf(tier).id}` });
				return { model: physical(ctx, tier), thinkingLevel };
			}

			const f = extractFeatures(request.messages);
			const current = modelOf(state.tier);
			const other = modelOf(state.tier === "strong" ? "cheap" : "strong");
			const secondsSince = f.lastAssistantAt ? (Date.now() - f.lastAssistantAt) / 1000 : undefined;
			const est = estimate(current, other, f.lastPrefixTokens, f.newTokensSinceLast, secondsSince, coldReason);
			const advice = engine.advise(f, state.tier);

			let d = routingOff
				? { tier: "strong" as Tier, rule: "routing_off", plain: "Routing is off: pinned to the strong model." }
				: decide(policy, advice, f, est, state, request.reason);

			const switched = d.tier !== state.tier && f.assistantCalls > 0;
			const next: RouterState = {
				...state,
				tier: d.tier,
				callsSinceSwitch: switched ? 0 : state.callsSinceSwitch + 1,
				switches: state.switches + (switched ? 1 : 0),
			};
			state = next;
			const chosen = modelOf(d.tier);
			pending = {
				type: "decision",
				seq: ++decisionSeq,
				task_id: taskId,
				at: new Date().toISOString(),
				level: "call",
				request_reason: request.reason,
				policy_version: policy.version,
				engine_inputs: f,
				engine_output: advice,
				rule_fired: d.rule,
				explanation: d.plain,
				from: `${current.provider}/${current.id}`,
				to: `${chosen.provider}/${chosen.id}`,
				switched,
				what_switch_loses: switched
					? "Warm prompt cache of the previous model (full prefix re-sent at the new model's write price); the previous model's thinking blocks, which Pi drops for another model; provider-specific tool/reasoning formatting."
					: null,
				estimate: est,
				actual_usage: null,
				task_outcome: "pending (filled from Harbor verifier by scripts/collect.py)",
			};
			lastRequestStart = Date.now();
			remember(`#${decisionSeq} ${d.plain}`);
			return { model: physical(ctx, d.tier), thinkingLevel, state: next };
		},
	});

	// After each assistant response: attach the usage the provider reported to the pending decision.
	pi.on("message_end", async (event: any) => {
		const m = event.message;
		if (m?.role !== "assistant" || !pending) return;
		const tierModel = Object.values(policy.models).find((x) => m.provider === x.provider && m.model === x.id) ?? modelOf(state.tier);
		const usd = callCostUsd(tierModel, m.usage);
		const latency = Date.now() - lastRequestStart;
		const key = `${m.provider}/${m.model}`;
		const t = (totals.byModel[key] ??= { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0 });
		t.calls++;
		t.input += m.usage?.input ?? 0;
		t.cacheRead += m.usage?.cacheRead ?? 0;
		t.cacheWrite += m.usage?.cacheWrite ?? 0;
		t.output += m.usage?.output ?? 0;
		t.usd += usd;
		totals.calls++;
		totals.pinnedAUsd += callCostUsd(policy.models.strong, m.usage);
		totals.latenciesMs.push(latency);
		state.costSoFarUsd += usd;
		state.slowCallsInARow = latency > policy.latency_target_ms_per_call ? state.slowCallsInARow + 1 : 0;
		pending.actual_usage = { dispatched_model: key, ...m.usage, reference_usd: usd, latency_ms: latency };
		pending.model_change_took_effect = key === pending.to;
		writeRecord(TRACE_FILE, pending);
		pending = undefined;
		coldReason = undefined;
	});

	// Provider-compatibility shim (the only place the plugin touches an outgoing request outside a
	// sub-task). Found in our own smoke test on 12 Dec 2026: after a step-up from the OpenRouter model
	// to Gemini, Gemini rejects the request with 400 "Function call is missing a thought_signature",
	// because tool calls made by the other model carry no Gemini signature. Google documents a
	// placeholder signature for history that came from another model. We add it ONLY to Gemini
	// function-call parts that have none; text, order and every other field stay byte-identical.
	pi.on("before_provider_request", (event: any) => {
		const payload = event.payload;
		if (routingOff || !payload || !Array.isArray(payload.contents)) return undefined;
		let patched = 0;
		for (const c of payload.contents) {
			for (const part of Array.isArray(c?.parts) ? c.parts : []) {
				if (part?.functionCall && !part.thoughtSignature) {
					part.thoughtSignature = "skip_thought_signature_validator";
					patched++;
				}
			}
		}
		if (patched === 0) return undefined;
		writeRecord(TRACE_FILE, { type: "compat_patch", task_id: taskId, at: new Date().toISOString(), function_calls_patched: patched, why: "Gemini requires thought signatures on tool calls made by another model" });
		return payload;
	});

	// Pi's compaction rewrites the start of the conversation: treat it as a cache reset.
	pi.on("session_compact", async () => {
		coldReason = "compaction";
		writeRecord(TRACE_FILE, { type: "compaction", task_id: taskId, at: new Date().toISOString(), note: "cache treated as cold for the next call" });
	});

	pi.on("agent_settled", async (_e: any, ctx: any) => {
		const receipt = buildReceipt();
		writeJson("receipt.json", receipt);
		writeRecord(TRACE_FILE, { type: "receipt", task_id: taskId, ...receipt });
		ctx?.ui?.notify?.(receiptText(receipt), "info");
	});

	pi.registerCommand("route", {
		description: "Explain the router's latest decisions in plain words",
		handler: async (_args: string, ctx: any) => {
			const lines = recent.slice(-5);
			ctx.ui.notify(
				[`Router ${routingOff ? "OFF (pinned to strong)" : "ON"} · engine ${engine.name} · policy v${policy.version} · now on ${state.tier}`, ...lines].join("\n"),
				"info",
			);
		},
	});

	pi.registerCommand("router", {
		description: "/router off = pin Pi to the strong model; /router on = route again",
		handler: async (args: string, ctx: any) => {
			const off = args.trim() === "off";
			routingOff = off;
			if (off) await pi.setModel(physical(ctx, "strong"));
			ctx.ui.notify(off ? "Routing off: Pi is pinned to the strong model. Select router/auto to turn it back on." : "Routing on: select the model router/auto.", "info");
		},
	});

	// Level 2: a sub-task runs in a fresh Pi process that receives ONLY the written spec.
	pi.registerTool({
		name: "subtask",
		label: "Sub-task",
		description:
			"Hand a self-contained piece of work (e.g. 'find where X is defined and summarise how it is used') to a fresh agent that sees only your written spec, not this conversation. Put every fact the child needs in the spec. Returns the child's final answer.",
		parameters: Type.Object({ spec: Type.String({ description: "Complete written spec for the sub-task" }) }),
		async execute(_id: string, params: any, signal: any, _onUpdate: any, ctx: any) {
			const spec = String(params.spec).slice(0, policy.subtask.max_spec_chars);
			const f = extractFeatures([{ role: "user", content: spec }]);
			const fl = floorFor(policy, { ...f, touchedPaths: [] });
			const tier: Tier = routingOff ? "strong" : (fl?.tier ?? policy.subtask.default_tier);
			const m = modelOf(tier);
			const started = Date.now();
			const result = await runChild(spec, m.provider, m.id, ctx.cwd, signal);
			const usd = callCostUsd(m, result.usage);
			state.costSoFarUsd += usd;
			writeRecord(TRACE_FILE, {
				type: "decision",
				seq: ++decisionSeq,
				task_id: taskId,
				at: new Date().toISOString(),
				level: "subtask",
				policy_version: policy.version,
				engine_inputs: { spec_chars: spec.length },
				engine_output: null,
				rule_fired: fl ? fl.rule : routingOff ? "routing_off" : "subtask_default_tier",
				explanation: `Sub-task ran on ${tier} in a fresh context (cold cache by design, so no warm cache is lost).`,
				to: `${m.provider}/${m.id}`,
				context_given: "the written spec only",
				estimate: { cache_warm: false, cache_cold_reason: "new_subtask", stay_usd: null, switch_usd: null },
				actual_usage: { ...result.usage, reference_usd: usd, latency_ms: Date.now() - started, calls: result.calls },
				task_outcome: "pending (filled from Harbor verifier by scripts/collect.py)",
			});
			return { content: [{ type: "text", text: result.text || "(sub-task returned no text)" }], details: { tier, usage: result.usage } };
		},
	});
}

function runChild(spec: string, provider: string, model: string, cwd: string, signal?: AbortSignal) {
	return new Promise<{ text: string; usage: any; calls: number }>((resolve) => {
		const child = spawn("pi", ["--print", "--mode", "json", "--no-session", "--provider", provider, "--model", model, spec], {
			cwd,
			env: { ...process.env, ROUTER_CHILD: "1" },
			stdio: ["ignore", "pipe", "pipe"],
		});
		const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
		let text = "";
		let calls = 0;
		let buf = "";
		child.stdout.on("data", (d) => {
			buf += d.toString();
			let i;
			while ((i = buf.indexOf("\n")) >= 0) {
				const line = buf.slice(0, i);
				buf = buf.slice(i + 1);
				try {
					const ev = JSON.parse(line);
					const msg = ev.message;
					if (ev.type === "message_end" && msg?.role === "assistant") {
						calls++;
						for (const k of Object.keys(usage) as (keyof typeof usage)[]) usage[k] += msg.usage?.[k] ?? 0;
						const t = (msg.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
						if (t) text = t;
					}
				} catch {
					/* not JSON */
				}
			}
		});
		const timer = setTimeout(() => child.kill("SIGTERM"), 10 * 60 * 1000);
		signal?.addEventListener("abort", () => child.kill("SIGTERM"));
		child.on("close", () => {
			clearTimeout(timer);
			resolve({ text, usage, calls });
		});
	});
}

function buildReceipt() {
	const lat = [...totals.latenciesMs].sort((a, b) => a - b);
	let input = 0, cacheRead = 0, cacheWrite = 0, usd = 0;
	for (const t of Object.values(totals.byModel)) {
		input += t.input;
		cacheRead += t.cacheRead;
		cacheWrite += t.cacheWrite;
		usd += t.usd;
	}
	const promptTokens = input + cacheRead + cacheWrite;
	return {
		task_id: taskId,
		policy_version: policy.version,
		engine: engine.name,
		routing_off: routingOff,
		llm_calls: totals.calls,
		switches: state.switches,
		model_mix: totals.byModel,
		cost_reference_usd: round(usd),
		cost_paid_usd: 0,
		cache_hit_rate: promptTokens ? round(cacheRead / promptTokens) : 0,
		median_latency_ms: lat.length ? lat[Math.floor(lat.length / 2)] : null,
		estimated_cost_if_pinned_to_A_usd: round(totals.pinnedAUsd),
		estimate_note: "ESTIMATE: the same token counts priced at configuration A's model; a pinned run would have taken a different path.",
	};
}

function receiptText(r: ReturnType<typeof buildReceipt>): string {
	const mix = Object.entries(r.model_mix).map(([k, v]) => `${k} ×${v.calls}`).join(", ");
	return `Router receipt: ${r.llm_calls} calls (${mix}), ${r.switches} switches, cost $${r.cost_reference_usd} at reference prices, cache hit ${(r.cache_hit_rate * 100).toFixed(1)}%. Estimated cost if pinned to A: $${r.estimated_cost_if_pinned_to_A_usd} (estimate).`;
}

function round(x: number) {
	return Math.round(x * 1e6) / 1e6;
}
