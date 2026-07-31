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
- [ ] Settings drawer UI (deferred; slash commands carry M0/M1)
- [ ] Test leftovers in ST data: world `w_d3p2pz2s` ("Maggie2"), `Maggie2_Characters`
      book, one extra Maggie chat (2026-07-31@10h42) — delete at leisure

## M1 — Extraction (functionally complete, 2026-07-31)

- [x] Layer 1: observation records on messages (owMsgId, hash, swipe mirror),
      error state with retry budget + backoff (§13.1)
- [x] Inclusion criteria incl. OOC exclusion (probe follow-up) — caught a real OOC
      message live in the Harrow corpus
- [x] Derived work-list scan (P2): lag, maxLookback, hash-drift re-extraction
      (edits/continues need zero event bookkeeping), per-scan tally journaled
- [x] Extractor: probe prompt + schema graduated; native json_schema first
      (verified working through ST→OpenRouter), prompt-engineered JSON fallback,
      one zod validation point; postprocess backstops (player, pronouns,
      within-response dedup — probe follow-up)
- [x] Extraction queue (pool, dedup, stop, delay); event layer with guards
      (mode-first, just_opened, just_aborted, new-swipe clear)
- [x] Under-message badges (MessageSummarize display pattern)
- [x] Commands: /ow-profile /ow-extract /ow-auto /ow-stop
- [x] Live-verified on Harrow Island (15/15 extracted, 0 errors, resumed
      across a reload mid-run — P2 resumability observed live)
- [ ] Dev-loop gotcha: browser may serve a cached extension module after deploy;
      hard-reload (or bump manifest version) before judging behavior
- [ ] Extraction records now live in the Harrow chat's message extras (real data,
      harmless; delete via /ow-dump inspection or leave as M2 test input)
- [x] M2 next: candidacy reducer + inbox; /ow-why alongside the reducer

## M2 — Candidacy + Inbox (functionally complete, 2026-07-31)

- [x] Candidacy reducer (pure, §5 Stage 2): within-chat grouping by name/alias
      overlap, all rules (minEvidence, central-at-1, never-incidental, reject
      cooldown w/ mention counter, blacklist, maxInbox priority cap), update
      detection via bigram-Jaccard vs entry content
- [x] Pending proposals are DERIVED — rebuilt each run from live observations;
      §10 withdrawal falls out free; decided proposals immutable; pids stable
- [x] Fold (§5 Stage 4): decided proposals in decision order, decidedPayload
      wins, chronicle dedup, compact-replaces, tested incl. revert-changes-fold
- [x] Inbox ops with §13.2 ledger-first ordering: approve/reject/blacklist +
      per-item revert (P8) incl. entry removal when nothing approved remains
- [x] Inbox UI: popup, two zones (needs decision / recently decided), evidence
      counts, chronicle previews with in-world anchors
- [x] /ow-inbox /ow-candidacy /ow-why (explain runs on a clone — side-effect-free)
- [x] Candidacy auto-runs after each extraction batch (debounced)
- [x] Live end-to-end on Harrow Island: 15 obs → 7 proposals (cast exactly right,
      evidence counts mirror the story), world auto-minted on first write,
      Merle Foss approved → HarrowIsland_Characters::0 with [CORE]+anchored
      chronicle, book auto-activated
- [ ] Key-quality heuristic needed: Duke's keys included "the dog"/"old Lab" —
      generic descriptor triggers will over-fire (M4-ish, with roster work)
- [ ] Chronicle facts sometimes present-tense despite prompt rule 5 — minor
      extraction drift, revisit with prompt tuning
- [ ] Edit-before-approve (decidedPayload path exists and is folded/tested;
      UI affordance not built)
- [ ] 6 pending Harrow proposals left in the inbox — the user's first real
      review session
- [ ] M3 next: identity ladder (containment + trigram bands), merge proposals
- [ ] Measure whether provider prefix caching makes request packing redundant on the live
      path (defer to M1.5 — tuning, not blocking)

Deferred by design: inbox UI wireframe (sketch during M2), i18n, README.

