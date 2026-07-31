# Extraction Probe (Level 2)

Offline replay harness — tests per-message entity extraction exactly as M1 will run it,
worst-case config (no known-entity index), without touching SillyTavern.
Context and thresholds: [Docs/Research/ExtractionProbe.md](../Docs/Research/ExtractionProbe.md).

## Setup

1. Export 2–3 real openworld chats from ST (chat panel → **Export** → JSONL) and drop the
   files into `probe/corpus/`. (`corpus/` and `results/` are gitignored — private prose
   stays local.)
2. `export OPENROUTER_API_KEY=...`

## Run

```bash
node probe/harness.mjs --dry            # inspect the first assembled request, no API call
node probe/harness.mjs --limit 20       # small paid smoke run
node probe/harness.mjs --stability 20   # full run + re-run 20 messages twice for stability
```

Useful flags: `--model` (default `google/gemini-3.1-flash-lite`, any OpenRouter slug works),
`--reasoning off|low|medium|high` (default **off**), `--window` (default 3), `--min-chars`
(default 200), `--include-user`, `--delay <ms>` for rate limits.

⚠️ **Keep `--reasoning off` for extraction.** Thinking models spend completion tokens on
reasoning *before* writing the JSON; the 2026-07-30 smoke run on `gemini-3.6-flash` lost
13/37 calls to mid-string truncation and averaged 1,846 output tokens (~6× cost) because
of this. Extraction is not a reasoning task.

Going through OpenRouter buys two things: the **model matrix is just a flag** —

```bash
node probe/harness.mjs --limit 20 --model google/gemini-3.6-flash --out probe/results-flash
```

— and `summary.json` reports **actual dollar cost** (OpenRouter usage accounting), which
feeds the backfill estimator with real numbers. The harness sets
`provider: { require_parameters: true }` so requests only route to providers that support
structured outputs; a silent fallback would corrupt the schema-validity metric.

## Output

- `results/<chat>/NNNN.json` — one file per message: input meta, parsed entities, usage, latency.
- `results/summary.json` + console report — schema validity, kind/salience distribution,
  empty-extraction rate, token counts, latency, stability diffs, and an entity frequency
  table (eyeball the top entities for name drift and duplicates).

## What it can't compute

Recall and salience calibration need ground truth: hand-label ~30 messages
(agent pre-labels from the transcript, human adjudicates), then compare against
`results/`. Thresholds live in the probe doc.

## Iterating

The prompt is `prompt.txt`, the schema `schema.json` — edit and re-run. Both are v0 drafts;
they graduate into the extension (M1) along with this corpus as the regression suite.
