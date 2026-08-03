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
- [x] Probe follow-ups folded in: OOC exclusion (M1, inclusion.ts), within-extraction
      dedup (M1, postprocess.ts), kind reconciliation (structural — entity.kind fixed at
      creation, updates always use it; now stated explicitly in Architecture §5 Stage 2)
- [x] **Freeze the hint grammar** → [HintGrammar.md](HintGrammar.md) (v1, 2026-08-01):
      kind + name + aliases; stable ids and `::` reserved; lenient parser rules
      normative for M6; card marker `extensions.openworld.hints`. The card-generator
      skill can now be updated against a stable contract.
- [x] **Pick the stack** → bundled TS (Vite + vitest + zod, WREC's shape), decided at M0;
      the pure-reducer test suite (86 and counting) has justified it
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
- [x] Branch-inheritance live check (2026-08-01, ST 1.18.0 `/branch-create` on the
      Harrow chat): the branch inherited the binding (worldId + mode), the copied
      message kept its observation record, and the journal traveled — chat_metadata
      copies wholesale, exactly as §7.1 assumes. Guards fired correctly on the
      branch open. Branch deleted after the check.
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
- [x] Dev-loop gotcha (cached module after deploy) → recorded in [CLAUDE.md](../CLAUDE.md)
      with the rest of the deploy-loop traps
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
- [x] Key-quality heuristic, minimal version (2026-08-01, wikeys.ts): aliases with
      no capital/digit are generic descriptors and never become WI keys (they stay
      registry aliases for identity). Live on Harrow: Duke lost "the dog"/"the old
      dog", Colwell House lost "the house", the captain lost "sea captain", Harrow
      Island lost "the island". Honest limit: capitalized breed forms ("old Lab")
      survive — the full frequency-aware treatment stays M4 roster work. Existing
      approved entries keep their old keys until their next approved update re-folds.
- [ ] Chronicle facts sometimes present-tense despite prompt rule 5 — minor
      extraction drift, revisit with prompt tuning
- [ ] Edit-before-approve (decidedPayload path exists and is folded/tested;
      UI affordance not built)
- [ ] 6 pending Harrow proposals left in the inbox — the user's first real
      review session
- [x] M3 next: identity ladder (containment + trigram bands), merge proposals
- [ ] Measure whether provider prefix caching makes request packing redundant on the live
      path (still open — live stays K=1 by design; §5's caveat, revisit only if
      live cost ever matters)

## M3 — Identity ladder + merges (functionally complete, 2026-07-31)

- [x] `identity.ts` (§6, pure): exact/alias → token containment → trigram bands
      (≥0.85 resolve, 0.55–0.85 → merge proposal) → new entity. Guards earned
      during build: stopword/initial guard ("the", "C." never match), digit-twin
      guard ("Guard 1"≠"Guard 2"), same-kind gate for fuzzy bands (the live
      Wendy Colwell vs boat "Wendy C." case), and **band-3 asymmetry** — a long
      observed name never silently resolves through a short alias ("Merle
      Cooper" vs alias "Merle" escalates as a merge question instead)
- [x] Candidacy: resolution coalescing pass — mention-streams landing on the
      same entity pool their evidence ("Lorraine Lunt" + bare "Lorraine" = one
      stream, found live as a real held-evidence bug); unresolved streams
      coalesce by containment within a run
- [x] Merge proposals are DERIVED like all pending state (withdrawal free);
      re-derived from registry similarity each run; containment between two
      existing entities also proposes (heals pre-ladder registries);
      reject records `notSameAs` both ways — never re-asks; never auto-approved
- [x] Merge apply (§13.2 ledger-first): aliases transfer, loser's decided
      proposals re-point so the survivor's fold absorbs them, loser's pending
      superseded, loser tombstoned (`mergedInto`), loser's entry deleted,
      survivor re-folded + projHash. Un-merge NOT supported (revert refuses)
- [x] Inbox UI: merge card ("Loser → Survivor", why-line, ⇥ Merge / ✗ Keep
      separate); /ow-why traces resolution band
- [x] 79 tests green; live-verified on Harrow Island (39 msgs now): seeded
      drift double → merge derived (60% similarity, promoted survivor, sorted
      first), approved via UI (tombstone + alias transfer + entry intact +
      `entities_merged` journaled); reject path → notSameAs, no re-ask;
      real registry produced zero spurious merges. Test doubles cleaned out.
- [ ] Un-merge / merge-revert (P8 gap, deliberate): recreate manually if needed
- [ ] Relation hints raising the band (§6) — not in v1
- [ ] M4 next: roster + key-quality heuristic (Duke's "the dog" keys), or
      M1.5 backfill + packing — user's call

## M1.5 — Backfill + request packing (functionally complete, 2026-07-31)

- [x] Queue generalized: work unit is a PACK of indices (live path enqueues
      singletons — K=1 stays deliberate per §5); per-index dedup across live
      and backfill ("one queue, deduplicated"); `buildPacks` chunks by packSize
      AND splits on index gaps > contextWindow so packs never drag unrelated
      prose in
- [x] Packed extraction (§5 axis B): rules addendum + `=== TARGET <id> ===`
      user text with gap messages folded in as context; packed strict JSON
      schema keyed by owMsgId; §5 safety rules in `attributeResults` — unknown
      ids discarded, missing ids UNPROCESSED (scan re-picks), batch failure →
      K=1 fallback per message; hashes captured at request time so mid-flight
      edits self-heal as stale
- [x] Backfill (§5): estimate popup ("N messages · K requests · ~Xk tokens")
      → confirm → newest-first packs → candidacy suppressed during the run
      (events onIdle checks the flag) → ONE candidacy at finish + summary echo;
      /ow-stop = partial backfill (valid end state, P2 re-scan resumes free);
      chat switch cancels the run
- [x] Settings: `backfill { packSize: 5, parallel: 2, timeDelayMs: 0 }`
      (additive — no version bump, deep-merge fills it in)
- [x] /ow-backfill command; 86 tests green
- [x] Live-verified (2026-07-31, Maggie 07-24 chat, 10 msgs, zero records):
      estimate said 4 · 1 · ~3.5k; one packed request through ST→OpenRouter
      with **native json_schema on the first try** (no fallback events); 4/4
      attributed and recorded; candidacy ran once at finish → "The Bunny
      Cruise" proposed (ev 2); world minted w_oklin81k prefix "Maggie3"
      (prefix dedup vs Maggie/Maggie2 confirmed)
- [ ] Live artifacts of the verify runs (real data, harmless — keep or delete at
      leisure): world w_oklin81k "Maggie"/Maggie3 (07-24@13h13 chat, 4 records,
      1 proposal); world w_pu053vib "The Super"/TheSuper (fully backfilled 70/70,
      12 entities, 12 pending proposals); world w_wf60vsn5 "Dana"/Dana (Branch #1,
      55 records, 7 entities, 7 pending proposals, 38 messages unextracted)
- [x] Multi-pack + /ow-stop exercised live (2026-08-01), and it caught a real bug:
      **hidden-tab timer throttling delayed the poll-only finalize by minutes** —
      finalize now fires from the queue's onIdle (timer-free, from the last pack's
      completion; poll demoted to 2s fallback). Verified: The Super, 70/70 in 14
      packed requests, zero JSON fallbacks across both runs; Dana Branch #1
      backfill stopped mid-run → finalize 2s after stop, honest partial summary
      (55/93, 38 remaining), ONE candidacy pass, re-estimate showed exactly the
      38 leftovers (P2 free resume confirmed)
- [ ] Progress display is start/finish echoes only — a real progress bar is a
      settings-drawer-era nicety

## M4 — Roster + external-edit capture (functionally complete, 2026-08-01)

(Chronicle appends with dedup already landed in M2's fold — M4's real scope
was the roster, external-edit capture, and stating [CORE] protection.)

- [x] Roster (§12, roster.ts): one constant entry in `{prefix}_World`,
      regenerated from the registry — promoted entities only, tags from
      registry.blurb, DEBOUNCED per approval session (4s). Live-verified on
      The Super: two approvals → ONE roster_updated; book created lazily and
      auto-activated; content "Known to this world: … (blurb) · …"
- [x] Blurb sync: approve writes folded core.Role back to registry.blurb, so
      a decidedPayload edit at approval flows through to the roster
- [x] External-edit capture (§5 Stage 4, read-before-write projHash check in
      approve/revert/merge): mismatched entries are parsed (parseContent, the
      lenient inverse of renderContent) and filed as auto-approved
      external-edit proposals dated to fold BEFORE the triggering decision —
      approvals apply on top of hand edits, never over them. A hand-edited
      entry also survives revert-to-nothing (the capture is decided history,
      so the fold can't come up empty). Live-verified: native-editor-path edit
      to Valentina Reyes captured; revert preserved the edited Role and the
      user's added line
- [x] [CORE] protection is mechanical through the fold (compact replaces
      chronicle only; update touches core via targeted field sets) — now
      pinned by explicit tests
- [x] 100 tests green
- [ ] Known limit (found live): an edit made SERVER-SIDE (external tool
      writing the book file/API directly) is invisible to capture until ST's
      client world-info cache refreshes — the native editor path, which is
      what users actually do, writes through the cache and is captured. Note
      for the future reconcile pass (§13.2)
- [ ] M5 motivation observed live: Valentina's chronicle is 70+ lines after a
      70-message backfill (near-duplicate facts galore) — compaction is next
- [ ] The Super test world artifacts updated: Margot Hale + Valentina Reyes
      promoted, roster live, one external-edit capture in history

## M5 — Compaction (functionally complete, 2026-08-01)

- [x] compact.ts (§11): flag promoted entries over ~300 est. tokens, worst
      first, maxPerRun cap; redundancy scored IN CODE (bigram-Jaccard over
      chronicle lines with the entity's own name tokens stripped — "Valentina
      is a hydrokinetic" vs "Valentina Reyes is a hydrokinetic" was 0.4 raw)
      and handed to the model as NEAR-DUPLICATE GROUPS; cheap-model compress
      (30–60% target, native json_schema first); validateCompaction rejects
      empty / non-shrinking / suspiciously-aggressive (<10%) output
- [x] compact proposals carry `basisHash` (the content hash they were computed
      against): candidacy's pending rebuild preserves fresh compacts (they are
      not observation-derived), drops orphans; approve REFUSES a stale compact
      — it must never erase facts the compression never saw. Never auto-approved
- [x] Inbox: §11 visible diff card (chronicle N → M, −removed/+merged lines,
      "⇣ Compact / ✗ Keep as is"); /ow-compact command (explicit — spends LLM)
- [x] 109 tests green
- [x] Live on The Super: 2 entries flagged, both proposed; Valentina's diff
      read "71 → 19 lines" with correct time-range merges ("[10:52 AM –
      2:30 PM, …] roommate and lives in 2A"); approve shrank the entry with
      [CORE] verbatim (incl. the M4 hand-edited Role) and the user's own
      chronicle note preserved as a unique fact. Margot's compact left pending
      (artifact)
- [ ] Compaction uses the extraction connection profile; a separate cheap-model
      profile knob is a settings-drawer-era option

## M6 — Hints (functionally complete, 2026-08-01)

- [x] hints.ts: deterministic parser implementing the frozen v1 contract
      (HintGrammar.md §4 leniency rules are the tests: unknown kind / empty
      name / unclosed = ordinary prose; duplicate tags union; #id and ::
      reserved syntax tolerated)
- [x] Extraction seeding (§5 Stage 1b): NARRATOR TAGS block appended to the
      single-message prompt; the packed path skips the prompt block but the
      CODE-enforced merge applies on both paths — hint kind/aliases win,
      missed entities added factless (recall), salience floor notable, player
      backstop applies to hints too
- [x] Display stripping: tags removed from rendered .mes_text via text-node
      walk (messageFormatter.addHook absent in ST 1.18.0 — spikes #4; becomes
      an afterMarkdown hook when it ships); message.mes retains tags as the
      parse source
- [x] /ow-status shows "Cooperative card: hint grammar vN" when the V2 card
      marker (extensions.openworld.hints) is present
- [x] 121 tests green
- [x] Live-verified (synthetic hinted narrator message): journal hinted:2;
      Ezra Pitch [character] got exactly the tagged aliases (the harbormaster,
      old Ezra), Grismold Landing [location] likewise; DOM read clean with
      tags gone while mes kept them. Synthetic world (Maggie4) + test chat
      fully cleaned up afterward
- [ ] Cooperative-card marker not yet exercised live (needs a card that sets
      the V2 extension field — the card-generator skill update produces one)

## M7 — Optional extras (functionally complete, 2026-08-02)

- [x] Per-entry revise (revise.ts, /ow-revise name="X" <instruction>): the
      model applies the instruction to the parsed entry; result is a `revise`
      proposal — diff card ("✓ Apply revision / ✗ Discard"), basisHash
      staleness guard shared with compact, one pending revise per entity
      (new instruction supersedes), folds as wholesale replacement with the
      entry's keys carried in the payload (a wholesale fold must never wipe
      triggers). Live-verified: Role tightened per instruction, nurse lines
      merged, keys intact, blurb→roster synced
- [x] Batched merge tie-break (tiebreak.ts, /ow-advise): ONE call judges all
      pending merges with registry data + entry heads + resolved evidence
      excerpts; verdicts annotate the cards ("Model advice: likely the SAME
      (85%) — …") and cache on the registry (tieAdvice) so candidacy's
      re-derivation keeps them. NEVER decides — merges stay human-only (§5).
      Live-verified on a seeded drift pair with grounded reasoning
- [x] `generate_interceptor` pruning: SKIPPED deliberately, closing the M7
      list. §12's own analysis stands — the hook is contended (MessageSummarize
      and Multihog both claim it; documented WTracker incompatibility), and
      adding a third claimant is a compatibility bug presented as a feature.
      Revisit only if entry injection measurably bloats prompts beyond what
      M5 compaction controls
- [x] 128 tests green

## UX pass (functionally complete, 2026-08-03)

- [x] Settings drawer (settings-ui.ts) in the Extensions panel: profile
      dropdown, every extraction/candidacy/backfill/compaction knob, general
      settings, plus a per-chat section (mode select, world status, action
      buttons Inbox/Extract/Backfill/Compact) that re-syncs on drawer open and
      CHAT_CHANGED. Mounted idempotently at init + APP_READY
- [x] Edit-before-approve: ✎ Edit on pending create/update cards swaps in a
      form (name, keys, Role, chronicle); Save & approve writes decidedPayload
      — verified live that the edited payload is what folds, keys included,
      blurb synced
- [x] One-click inbox in the wand menu; passive indicator: one toast when the
      auto pipeline GROWS a world's pending count (never on manual runs, never
      repeating a count already announced)
- [x] Backfill progress pill (fixed bottom-right, "⏪ Backfill 32/70"),
      updated by the fallback poll, removed on finish/cancel
- [x] 128 tests green; drawer + wand + edit form verified in the browser;
      all synthetic test data (incl. a roster line) fully cleaned up
- [ ] Settings drawer edits apply immediately but have no validation beyond
      Number.isFinite — nonsense values (lag 999) are the user's own foot-gun;
      revisit if it bites
- [ ] Pending-toast is per-session state — a reload re-announces the current
      count once. Harmless; noted

Deferred by design: inbox UI wireframe (sketch during M2), i18n, README.

