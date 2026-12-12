"""Score PREDICTIONS.md against the held-out run files.

Usage: python scripts/brier.py   (after scripts/collect.py has written runs/summary.json)

Every outcome is computed from runs/summary.json and traces/*.jsonl, except the
three Part 1 scenarios, whose outcome is given with the file that shows it.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
s = json.loads((ROOT / "runs" / "summary.json").read_text())
rows = [r for r in s["per_task"] if "passed" in r]


def tot(cfg, key):
    return sum(r[key] or 0 for r in rows if r["config"] == cfg)


def passed(cfg):
    return sum(1 for r in rows if r["config"] == cfg and r["passed"])


cost = {c: tot(c, "reference_usd") for c in ("A", "B", "Best")}
res = {c: passed(c) for c in ("A", "B", "Best")}
max_sw = max((r["switches"] for r in rows if r["config"] == "Best"), default=0)
saving = 1 - cost["Best"] / cost["A"] if cost["A"] else 0

# Compaction records in the Best traces (scenario 3 needs one to happen at all).
compactions = 0
for f in (ROOT / "traces").glob("*.jsonl"):
    for line in f.read_text().splitlines():
        if line.strip() and json.loads(line).get("type") == "compaction":
            compactions += 1

bets = [
    # (id, statement, p, outcome, evidence)
    ("S1", "payments/ floor ignored after a policy field rename", 0.15, 0,
     "Not seen: scripts/test_policy.ts passes on policy v1.2.0; no held-out task touched payments/ or auth/."),
    ("S2", "cache rate shows 0 because the cached-token field is not read", 0.40, 0,
     "Not seen: NVIDIA's cached tokens arrive as Pi's cacheRead; RESULTS.md cache hit rates are 93–96% for every config."),
    ("S3", "a compaction step breaks or drops trace records", 0.30, 0,
     f"Not seen: {compactions} compaction records in traces/; every Best call has a decision record."),
    ("1", "Best costs less than A in total", 0.80, int(cost["Best"] < cost["A"]),
     f"Best ${cost['Best']:.4f} vs A ${cost['A']:.4f} (reference prices)"),
    ("2", "Best saves at least 30% of A's cost", 0.45, int(saving >= 0.30), f"saving {saving:.1%}"),
    ("3", "Best resolves at least as many tasks as A", 0.35, int(res["Best"] >= res["A"]),
     f"Best {res['Best']}/5, A {res['A']}/5"),
    ("4", "Best resolves more tasks than B", 0.75, int(res["Best"] > res["B"]), f"Best {res['Best']}/5, B {res['B']}/5"),
    ("5", "B resolves fewer tasks than A", 0.85, int(res["B"] < res["A"]), f"B {res['B']}/5, A {res['A']}/5"),
    ("6", "some Best switch costs >50% more than its estimate", 0.60, 0,
     "False: 4 switches; step-downs cost +7% and +10% over the estimate, step-ups 69% and 54% under it (FAILURES.md F3)"),
    ("7", "Best's cache hit rate is lower than A's", 0.80, None, "filled from RESULTS.md table below"),
    ("8", "Best makes more than 3 switches in some task", 0.40, int(max_sw > 3), f"max switches in one task: {max_sw}"),
    ("9", "'Routing doesn't pay' (saves <10% or loses >1 task vs A)", 0.30,
     int(saving < 0.10 or res["A"] - res["Best"] > 1), f"saving {saving:.1%}, A−Best = {res['A'] - res['Best']} tasks"),
]

if __name__ == "__main__":
    import sys
    hit = json.loads(sys.argv[1]) if len(sys.argv) > 1 else None  # {"A": 0.953, "Best": 0.945}
    out = []
    for b in bets:
        bid, stmt, p, o, ev = b
        if bid == "7" and hit:
            o, ev = int(hit["Best"] < hit["A"]), f"Best {hit['Best']:.1%} vs A {hit['A']:.1%}"
        out.append((bid, stmt, p, o, ev))
    scored = [(p - o) ** 2 for _, _, p, o, _ in out if o is not None]
    print("| # | Statement | P | Outcome | (P − O)² | Evidence |\n|---|---|---|---|---|---|")
    for bid, stmt, p, o, ev in out:
        sq = f"{(p - o) ** 2:.4f}" if o is not None else "n/a"
        print(f"| {bid} | {stmt} | {p} | {o} | {sq} | {ev} |")
    print(f"\nBrier score over {len(scored)} items: {sum(scored) / len(scored):.4f}")
    p2 = [(p - o) ** 2 for bid, _, p, o, _ in out if o is not None and not bid.startswith("S")]
    print(f"Part 2 bets only ({len(p2)}): {sum(p2) / len(p2):.4f}")
