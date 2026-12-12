"""Turn downloaded Harbor artifacts into runs/, traces/ and the figures for RESULTS.md.

Usage:  python scripts/collect.py artifacts/
  artifacts/run3-<CONFIG>-<TASK>/<CONFIG>/<CONFIG>-<TASK>/<trial>/...   (gh run download layout)

Every figure printed here is computed from files this script copies into runs/ and traces/.
Prices are the ones in policy/policy.json (reference prices; we paid $0 on free tiers).
Written for this project (Nebiyou Elias).
"""
import json
import re
import shutil
import statistics
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POLICY = json.loads((ROOT / "policy" / "policy.json").read_text())
PRICES = {f"{m['provider']}/{m['id']}": m["price_per_mtok"] for m in POLICY["models"].values()}
CONFIGS = ["A", "B", "Best"]
IDS = re.findall(r"^- ([A-Za-z0-9_.-]+)", (ROOT / "HELDOUT.md").read_text(), re.M)


def ts(s):
    if s is None:
        return None
    if isinstance(s, (int, float)):
        return s / 1000 if s > 1e11 else s
    return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()


def find_trial(art: Path, config: str, task: str):
    results = [x for b in sorted(art.glob(f"*-{config}-{task}")) for x in b.rglob("result.json")]
    for r in results:
        d = json.loads(r.read_text())
        if "trial_name" in d:
            return r.parent, d
    return None, None


def session_calls(trial: Path):
    """One entry per assistant response, from Pi's own session file."""
    calls = []
    for f in sorted(trial.rglob("*.jsonl")):
        if "router" in f.parts:
            continue
        for line in f.read_text(errors="replace").splitlines():
            try:
                e = json.loads(line)
            except Exception:
                continue
            m = e.get("message") if isinstance(e, dict) else None
            if not isinstance(m, dict) or m.get("role") != "assistant" or "usage" not in m:
                continue
            if e.get("type") not in (None, "message"):
                continue
            u = m["usage"]
            start, end = ts(m.get("timestamp")), ts(e.get("timestamp"))
            calls.append({
                "model": f"{m.get('provider')}/{m.get('model')}",
                "input": u.get("input", 0), "cacheRead": u.get("cacheRead", 0),
                "cacheWrite": u.get("cacheWrite", 0), "output": u.get("output", 0),
                "latency_s": (end - start) if start and end and end >= start else None,
                "error": m.get("stopReason") == "error",
            })
        if calls:
            break  # first session file that has calls
    return calls


def price(call):
    p = PRICES.get(call["model"])
    if not p:
        return 0.0, 0.0, 0.0
    return (call["cacheRead"] * p["cache_read"] / 1e6,
            (call["input"] + call["cacheWrite"]) * p["input"] / 1e6,
            call["output"] * p["output"] / 1e6)


def main(art: Path):
    rows, per_task = {}, []
    for config in CONFIGS:
        agg = {"passed": 0, "ran": 0, "cached_usd": 0.0, "uncached_usd": 0.0, "output_usd": 0.0,
               "in_tok": 0, "cache_tok": 0, "lat": [], "wall": [], "switches": 0, "calls": 0, "errors": 0}
        for task in IDS:
            trial, res = find_trial(art, config, task)
            out = ROOT / "runs" / config / task
            if trial is None:
                per_task.append({"config": config, "task": task, "status": "no run file"})
                continue
            if out.exists():
                shutil.rmtree(out)
            shutil.copytree(trial, out)
            rewards = (res.get("verifier_result") or {}).get("rewards") or {}
            reward = rewards.get("reward", next(iter(rewards.values()), None)) if rewards else None
            passed = reward is not None and float(reward) >= 1.0
            exc = (res.get("exception_info") or {}).get("exception_type")
            calls = session_calls(trial)
            c = [price(x) for x in calls]
            cached, uncached, outp = (sum(v[i] for v in c) for i in range(3))
            wall = None
            ae = res.get("agent_execution") or {}
            if ae.get("started_at") and ae.get("finished_at"):
                wall = ts(ae["finished_at"]) - ts(ae["started_at"])
            switches = 0
            decisions = list(trial.rglob("router/decisions.jsonl"))
            if decisions:
                recs = [json.loads(l) for l in decisions[0].read_text().splitlines() if l.strip()]
                for r in recs:
                    if r.get("type") == "decision":
                        r["task_outcome"] = {"passed": passed, "reward": reward, "source": "Harbor verifier, result.json"}
                        switches += 1 if r.get("switched") else 0
                tdir = ROOT / "traces"
                tdir.mkdir(exist_ok=True)
                (tdir / f"{task}.jsonl").write_text("\n".join(json.dumps(r) for r in recs) + "\n")
            agg["ran"] += 1
            agg["passed"] += passed
            agg["cached_usd"] += cached
            agg["uncached_usd"] += uncached
            agg["output_usd"] += outp
            agg["in_tok"] += sum(x["input"] + x["cacheRead"] + x["cacheWrite"] for x in calls)
            agg["cache_tok"] += sum(x["cacheRead"] for x in calls)
            agg["lat"] += [x["latency_s"] for x in calls if x["latency_s"] is not None]
            agg["calls"] += len(calls)
            agg["errors"] += sum(x["error"] for x in calls)
            agg["switches"] += switches
            if wall:
                agg["wall"].append(wall)
            per_task.append({"config": config, "task": task, "passed": passed, "reward": reward, "exception": exc,
                             "llm_calls": len(calls), "error_calls": sum(x["error"] for x in calls),
                             "reference_usd": round(cached + uncached + outp, 6), "switches": switches,
                             "wall_s": round(wall) if wall else None,
                             "models": sorted({x["model"] for x in calls})})
        rows[config] = agg

    lines = ["| Config | Passed | Cost per passed task (ref. USD): cached in / uncached in / output = total | Paid | Cache hit rate | Median latency per LLM call | Median wall-clock per task | Switches | LLM calls (errors) |",
             "|---|---|---|---|---|---|---|---|---|"]
    for config, a in rows.items():
        n = a["passed"]
        per = (lambda v: f"{v / n:.4f}") if n else (lambda v: "n/a")
        total = a["cached_usd"] + a["uncached_usd"] + a["output_usd"]
        hit = a["cache_tok"] / a["in_tok"] if a["in_tok"] else 0
        lat = f"{statistics.median(a['lat']):.1f} s" if a["lat"] else "n/a"
        wall = f"{statistics.median(a['wall']) / 60:.1f} min" if a["wall"] else "n/a"
        lines.append(f"| {config} | {n}/{len(IDS)} | {per(a['cached_usd'])} / {per(a['uncached_usd'])} / {per(a['output_usd'])} = {per(total)} (all tasks: {total:.4f}) | $0 | {hit:.1%} | {lat} | {wall} | {a['switches']} | {a['calls']} ({a['errors']}) |")
    table = "\n".join(lines)
    # Routing audit over the Best traces: which rule fired, how often the engine
    # wanted a different tier than it got, and how the stay estimate compared
    # with the priced actual call it predicted.
    audit = {"rules": {}, "engine_overruled": 0, "decisions": 0, "est_vs_actual": []}
    for f in sorted((ROOT / "traces").glob("*.jsonl")):
        for l in f.read_text().splitlines():
            r = json.loads(l) if l.strip() else {}
            if r.get("type") != "decision" or r.get("level") != "call":
                continue
            audit["decisions"] += 1
            audit["rules"][r.get("rule_fired")] = audit["rules"].get(r.get("rule_fired"), 0) + 1
            eo = (r.get("engine_output") or {}).get("tier")
            if eo and r.get("rule_fired") not in ("start",) and not r.get("switched") and eo != ("strong" if "mistral" in (r.get("to") or "") else "cheap"):
                audit["engine_overruled"] += 1
            est, act = r.get("estimate") or {}, r.get("actual_usage") or {}
            if not r.get("switched") and est.get("stay_usd") and act.get("reference_usd"):
                audit["est_vs_actual"].append(act["reference_usd"] / est["stay_usd"])
    ratios = audit.pop("est_vs_actual")
    if ratios:
        audit["actual_over_estimate_median"] = round(statistics.median(ratios), 3)
        audit["actual_over_estimate_p90"] = round(sorted(ratios)[int(0.9 * (len(ratios) - 1))], 3)
        audit["share_off_by_more_than_50pct"] = round(sum(abs(x - 1) > 0.5 for x in ratios) / len(ratios), 3)
        audit["n_compared"] = len(ratios)
    (ROOT / "runs" / "summary.json").write_text(json.dumps({"per_task": per_task, "routing_audit": audit}, indent=2))
    print(json.dumps(audit, indent=2))
    print(table)
    print()
    for t in per_task:
        print(t)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
