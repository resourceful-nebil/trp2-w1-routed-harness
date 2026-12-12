# Copperline router: a routed harness for Pi

This is a Pi plugin that picks, call by call, whether the **strong** model (Mistral Large 4, by Mistral AI) or the **cheap** model (Nemotron 3.5 Lightning, by NVIDIA) handles the next piece of work. Every switch is priced before it happens, every decision is logged, and one command switches routing off. It was evaluated on the 5 shared held-out SWE-rebench tasks as A (always strong), B (always cheap) and Best (this router).

**Result:** A 3/5, B 0/5, Best 2/5. Best cost 7.3% less than A in total but 39% more per resolved task, and switched only 4 times in 197 calls because of two rule-order flaws I found in the traces. See [RESULTS.md](RESULTS.md), [FAILURES.md](FAILURES.md) and [MEMO.md](MEMO.md). Predictions Brier score: 0.148 (`python scripts/brier.py`).

| File | What it is |
|---|---|
| [POLICY.md](POLICY.md) · [policy/policy.json](policy/policy.json) | The rules, in plain words and as the file the plugin runs (v1.2.0) |
| [DESIGN.md](DESIGN.md) | Engines, levels of routing, switch-cost model, context integrity, compaction, testing |
| [HELDOUT.md](HELDOUT.md) | The shared task ids, unchanged |
| [runs/](runs/) · [traces/](traces/) | Harbor output for every run · one JSONL decision record per Best decision |
| [RESULTS.md](RESULTS.md) · [FAILURES.md](FAILURES.md) · [CLAIMS.md](CLAIMS.md) · [KNOWN_GAPS.md](KNOWN_GAPS.md) · [MEMO.md](MEMO.md) | Results and their limits |
| [PREDICTIONS.md](PREDICTIONS.md) | Copied unchanged from the Interim (10 Dec 2026) |

## Versions

- **Pi** `@earendil-works/pi-coding-agent` **1.8.0**, pinned in every run with `--ak version=1.8.0`.
- **Harbor 0.28.0**, with the built-in `pi` agent adapter. For Best, it is extended by [harbor/routed_pi.py](harbor/routed_pi.py), which installs the plugin into Pi's extension folder.
- **Node 22 or newer**, to run the policy tests.

## Install the plugin into Pi (one command)

```bash
npm i -g @earendil-works/pi-coding-agent@1.8.0 && mkdir -p ~/.pi/agent/extensions && cp -r plugin ~/.pi/agent/extensions/copperline-router && cp policy/policy.json ~/.pi/agent/extensions/copperline-router/
```

Then run `pi --model router/auto`. You need `NVIDIA_API_KEY` in the environment (free at build.nvidia.com). Run Pi in a container: plugins have full access to the machine.

- `/route`: the latest decisions in plain words.
- `/router off`: pin Pi to the strong model.
- `ROUTER_ENGINE=score` swaps the engine without touching the policy.
- `ROUTER_OFF=1` starts Pi with routing off.

## Run a configuration through Harbor on the task ids (one command)

```bash
KEYS_FILE=~/.trp2.env bash scripts/run_config.sh A      # or B, or Best; runs every id in HELDOUT.md
```

The held-out results in this repo came from the same commands, run on GitHub Actions ([.github/workflows/heldout.yml](.github/workflows/heldout.yml), one runner per config and task). My home connection (1.4 Mbit/s) could not pull the SWE-rebench images in time. `python scripts/collect.py artifacts/` builds `runs/`, `traces/` and the RESULTS table from the downloaded artifacts. API keys are replaced by `***` in every uploaded file.

Tests: `node scripts/test_policy.ts`. They cover the floor holding against an engine that says "cheap", step-up, step-down, and the brief's 3,000 vs 15,000 example.

## Credit, and what is mine

- `plugin/index.ts` uses Pi's `registerVirtualModel` API. Its shape (route() returning a physical model plus state) follows Pi's example `examples/extensions/jev-router.ts` (Pi, MIT, Earendil Works). No code was copied from it. **Everything else in `plugin/`, `harbor/`, `scripts/` and `policy/` was written for this project.** Code was written with an AI coding agent (Claude Code) under my direction. I checked and ran it, and I am responsible for every claim here.
- Harbor and Pi are used as published. No Pi source is copied into this repository.

## Author

Nebiyou Elias, TRP2 Week 1 Final, 12 Dec 2026.
