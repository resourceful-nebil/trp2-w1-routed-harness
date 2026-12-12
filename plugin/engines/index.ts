// Decision engines. Both implement one interface and neither calls an LLM.
// An engine only ADVISES a tier; the policy (policy.ts) decides. Swap engines with
// ROUTER_ENGINE=rules|score without touching the policy.
// Written for this project (Nebiyou Elias).
import type { Features } from "../features.ts";

export type Tier = "strong" | "cheap";

export interface Advice {
	engine: string;
	tier: Tier;
	effort: "default";
	confidence: number; // 0..1
	why: string;
}

export interface Engine {
	name: string;
	advise(f: Features, currentTier: Tier): Advice;
}

/** Hand-written rules on session signals. */
export const rulesEngine: Engine = {
	name: "rules",
	advise(f, current) {
		if (f.failStreak >= 2 || f.failingTestRuns >= 2)
			return { engine: "rules", tier: "strong", effort: "default", confidence: 0.8, why: "the run is going badly (failures)" };
		if (f.maxSameFileEdits >= 3 || f.turnsWithoutProgress >= 6)
			return { engine: "rules", tier: "strong", effort: "default", confidence: 0.7, why: "stuck: repeated edits or no progress" };
		if (f.quietTurns >= 4)
			return { engine: "rules", tier: "cheap", effort: "default", confidence: 0.6, why: "several quiet turns with no failures" };
		return { engine: "rules", tier: current, effort: "default", confidence: 0.5, why: "no signal; keep the current tier" };
	},
};

/** A small logistic score on the same features. Weights are hand-set, not trained (see KNOWN_GAPS.md). */
export const scoreEngine: Engine = {
	name: "score",
	advise(f) {
		const z =
			-1.2 +
			0.9 * f.failStreak +
			0.6 * f.failingTestRuns +
			0.5 * Math.max(0, f.maxSameFileEdits - 1) +
			0.15 * f.turnsWithoutProgress -
			0.2 * f.quietTurns;
		const p = 1 / (1 + Math.exp(-z));
		const tier: Tier = p >= 0.5 ? "strong" : "cheap";
		return {
			engine: "score",
			tier,
			effort: "default",
			confidence: Math.round(Math.abs(p - 0.5) * 2 * 100) / 100,
			why: `P(needs strong model) = ${p.toFixed(2)}`,
		};
	},
};

export function pickEngine(name?: string): Engine {
	return name === "score" ? scoreEngine : rulesEngine;
}
