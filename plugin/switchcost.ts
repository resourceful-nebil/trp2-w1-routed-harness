// Prices the next LLM call two ways before any switch: stay on the current model, or switch.
// Inputs: prefix size, whether the cache is still warm (time since last call vs the provider's
// cache lifetime) and the provider's prices, including the price of writing a new cache.
// Written for this project (Nebiyou Elias).

export interface Price {
	input: number;
	output: number;
	cache_read: number;
	cache_write: number;
}
export interface TierModel {
	provider: string;
	id: string;
	price_per_mtok: Price;
	cache_ttl_seconds: number;
}

export interface SwitchEstimate {
	prefix_tokens: number; // tokens the next call resends (cached part + new part)
	cached_part_tokens: number; // part that a warm cache on the same model could serve
	new_part_tokens: number;
	cache_warm: boolean;
	cache_cold_reason?: string; // "idle_gap" | "compaction" | "first_call" | "model_changed"
	seconds_since_last_call?: number;
	stay_usd: number; // next call's input cost if we keep the current model
	switch_usd: number; // next call's input cost on the other model (cold: full cache write)
	saving_per_later_call_usd: number; // input saving per later warm call after switching
	payback_calls: number | null; // later calls needed to earn back the switch; null = never
}

const M = 1_000_000;

export function estimate(
	current: TierModel,
	target: TierModel,
	cachedPart: number,
	newPart: number,
	secondsSinceLast: number | undefined,
	coldReason: string | undefined,
): SwitchEstimate {
	const prefix = cachedPart + newPart;
	let reason = coldReason;
	if (!reason && secondsSinceLast === undefined) reason = "first_call";
	if (!reason && secondsSinceLast! > current.cache_ttl_seconds) reason = "idle_gap";
	const warm = !reason;

	const c = current.price_per_mtok;
	const t = target.price_per_mtok;
	const stay = warm ? (cachedPart * c.cache_read + newPart * c.input) / M : (prefix * c.cache_write) / M;
	const sw = (prefix * t.cache_write) / M;
	// After the switch both sides would be warm: compare a warm call on each model.
	const saving = (prefix * (c.cache_read - t.cache_read)) / M;
	const extra = sw - stay;
	const payback = extra <= 0 ? 0 : saving > 0 ? Math.ceil(extra / saving) : null;
	return {
		prefix_tokens: prefix,
		cached_part_tokens: cachedPart,
		new_part_tokens: newPart,
		cache_warm: warm,
		cache_cold_reason: reason,
		seconds_since_last_call: secondsSinceLast,
		stay_usd: round(stay),
		switch_usd: round(sw),
		saving_per_later_call_usd: round(saving),
		payback_calls: payback,
	};
}

export function callCostUsd(model: TierModel, usage: any): number {
	const p = model.price_per_mtok;
	return round(
		((usage?.input ?? 0) * p.input +
			(usage?.cacheRead ?? 0) * p.cache_read +
			(usage?.cacheWrite ?? 0) * p.cache_write +
			(usage?.output ?? 0) * p.output) /
			M,
	);
}

function round(x: number): number {
	return Math.round(x * 1e8) / 1e8;
}
