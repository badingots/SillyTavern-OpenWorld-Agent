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
- [x] **M0 API spikes** → answered from ST 1.18.0 source ([Research/ST-API-Spikes.md](Research/ST-API-Spikes.md)):
      branch copies metadata ✅; rename = copy+delete (ST does the same) ✅;
      activation = reconciled global selection (§12 amended) ⚠; manifest hooks ✅ but
      **`messageFormatter.addHook` absent from 1.18.0** — M6 fallback needed ⚠

## M0 (in progress)

- [x] Scaffold: manifest (`hooks.disable`), Vite+TS+vitest, dist committed
- [x] Core modules: sandbox, journal, settings+migration, ledger (localforage, rev),
      registry, books write path (explicit WI fields), binding+mode, activation reconcile,
      commands (/ow-status /ow-mode /ow-add /ow-journal /ow-dump /ow-debug)
- [x] 25 unit tests green; build green
- [x] Live smoke test in ST 1.18.0 (2026-07-31, agent-driven in browser): write path,
      WI fields, mint-on-first-write + prefix dedup ("Maggie2"), activation reconcile,
      mode gating, metadata persistence on disk — all verified. Three bugs found+fixed:
      command output invisible (STScript pipe — added `echoSystem`), `activeBookNames`
      read a nonexistent context property (now reads the `#world_info` DOM, the surface
      `/world` itself manipulates), `loadWorldInfo` returns a dummy for missing books
      (existence now checked against the file list). Double-module-eval guard added.
- [ ] Branch-inheritance live check (verified in ST source; not yet exercised live)
- [ ] Settings drawer UI (deferred; slash commands carry M0)
- [ ] Test leftovers in ST data: world `w_d3p2pz2s` ("Maggie2"), `Maggie2_Characters`
      book, one extra Maggie chat (2026-07-31@10h42) — delete at leisure
- [ ] Measure whether provider prefix caching makes request packing redundant on the live
      path (defer to M1.5 — tuning, not blocking)

Deferred by design: inbox UI wireframe (sketch during M2), i18n, README.

