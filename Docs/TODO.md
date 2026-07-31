# Todo

## Research

- [x] Research and report on https://github.com/bmen25124/SillyTavern-WorldInfo-Recommender
      → [Research/SillyTavern-WorldInfo-Recommender.md](Research/SillyTavern-WorldInfo-Recommender.md)
- [x] Research and report on https://github.com/qvink/SillyTavern-MessageSummarize
      → [Research/SillyTavern-MessageSummarize.md](Research/SillyTavern-MessageSummarize.md)
- [x] Research and report on https://github.com/MultihogAurelius/SillyTavern-MultihogDnDFramework
      → [Research/SillyTavern-MultihogDnDFramework.md](Research/SillyTavern-MultihogDnDFramework.md)
      (scoped to the Lorebook Agent)

## Design

- [x] Synthesis + proposed architecture → [Architecture.md](Architecture.md)
- [x] Decide world scope → resolved as per-chat *binding* to a per-world *ledger* (Architecture.md §7)
- [x] Extraction cost → per message; trigger-threshold + request-packing batching; explicit Backfill (§5, §15.2)
- [x] Gating → auto-approve as opt-in, default off (§15.3)
- [x] Book granularity → per-kind, created lazily (§15.4)
- [x] Cooperative cards → optional fast path; uncooperative is the baseline (§5 Stage 1b, §15.5)
- [x] Architecture audit → 11 findings folded back in (stable `owMsgId` refs, name-similarity fix, external-edit capture via `projHash`, extraction context, fold semantics, roster rules, …)
## Pre-development (ordered)

- [x] **Extraction probe → GO** ✅ (Research/ExtractionProbe.md) — flash-lite, reasoning off:
      100% validity, 94% recall, 0% central→incidental, $0.0012/msg. Caveat: corpus was
      semi-cooperative (trk blocks); add one bare-prose chat to the regression corpus later.
- [x] Player-character policy → default-exclude, prompt + candidacy enforcement (Architecture §5 Stage 1)
- [ ] Probe follow-ups to fold into Architecture/M1: OOC-message exclusion rule,
      kind-reconciliation rule (first human-approved kind wins), within-extraction dedup
- [ ] **Freeze the hint grammar** (v1 spec, ~an hour) — unblocks updating the card-generator
      skill in parallel with extension work
- [ ] **Pick the stack** — bundled TS (WREC's Vite + sillytavern-utils-lib + vitest template)
      vs. plain JS. Recommend WREC's shape: the fold/candidacy/identity reducers are pure
      functions that deserve unit tests from day one
- [ ] **M0 API spikes** (first tasks *inside* M0, listed so they aren't lost):
      - [ ] Does branching copy `chat_metadata`? (Architecture §7.1 fallback if not)
      - [ ] Book create / rename / delete via API — there is **no documented rename op**;
            §7.5 "rename books on disk" is probably copy+delete (Multihog precedent).
            Verify, or promote-to-shared needs redesign
      - [ ] Programmatic per-chat book activation — which API/metadata field?
      - [ ] `messageFormatter.addHook` + lifecycle hooks: minimum ST version → pin
            `minimum_client_version` in the manifest
- [ ] Measure whether provider prefix caching makes request packing redundant on the live
      path (defer to M1.5 — tuning, not blocking)

Deferred by design: inbox UI wireframe (sketch during M2), i18n, README.

