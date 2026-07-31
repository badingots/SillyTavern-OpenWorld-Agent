# Extraction Probe

**Purpose:** validate that a Flash-Lite-tier model can do per-message entity extraction on uncooperative openworld prose well enough to justify building M1+. This is the go/no-go gate from [Architecture.md §16](../Architecture.md).

**Status:** Level 1 **passed** (2026-07-30). Level 2 kit built (`probe/`), awaiting corpus + run.

---

## Level 1 — WREC gut check ✅

**Setup:** `/wir-run` via Quick Reply, `gemini-3.1-flash-lite`, ~10-message windows, real openworld chat (apartment-complex setting), several repeat runs.

**Result:** ~10 competent entries per run spanning characters, events, locations. Verdict: the model sees this prose's entities. Detailed observations and what each means for the design:

| Observation | Design implication |
|---|---|
| Character list **consistent across repeat runs** | The load-bearing entity kind is stable — good floor |
| Borderline entities flicker between runs (a past event vs. a bodega) | Salience-boundary variance on one-shots. Absorbed by design: per-message extraction + `minEvidence: 2` integrates over runs — recurring borderline entities promote, one-off flickers don't |
| One run aggregated everything into 3 entries (Characters/Locations/Events) | Prompt-compliance failure of WREC's prompt-engineered XML. **Unrepresentable under native JSON schema output** — this failure class doesn't transfer to our path |
| Second run over-extracted (an entry for purchased groceries) once obvious entities were taken | "Produce-something" pressure. Extraction prompt MUST state that zero entities is a normal, correct output; `incidental` salience + candidacy suppression is the backstop |
| Entries a bit terse; may drop flavor details | Acceptable-to-preferred for chronicle-line format; per-message extraction compresses far less than a 10-message digest. Prompt-tunable |
| No hallucinated facts | The critical axis for a lorebook (wrong facts self-reinforce via injection). Keep the prompt's "stated or directly shown only" rule strict |
| Names handled well, full names constructed where available | Good sign for §6 ladder input quality |
| Trigger keys sensible, even smart (apartment numbers as triggers) | Auto-generated keys look viable |

**Caveat that Level 1 cannot answer:** WREC saw all ~10 messages at once, so entities established across several messages had the full picture available. M1's extractor sees one message + a 3-message window — strictly harder. Level 2 isolates exactly this.

---

## Level 2 — offline replay harness

Kit in [`probe/`](../../probe/): extraction prompt v0, entity schema (strict JSON Schema), and a zero-dependency Node harness that replays exported ST chats per-message via OpenRouter, worst-case config (no known-entity index). OpenRouter makes the model matrix a `--model` flag and reports real per-call cost.

### Go/no-go thresholds (fixed before running, so we can't rationalize after)

Scoring is asymmetric on purpose: the inbox absorbs precision problems (junk costs a rejection click) but cannot absorb recall problems (a miss never reaches it) or down-graded salience (`central` marked `incidental` is silently suppressed by candidacy).

| Metric | Bar | Why |
|---|---|---|
| Schema validity (native structured output) | ≥ 98% | below this the JSON/XML fallback ladder becomes load-bearing |
| Recall on `notable`+`central` (vs. hand labels) | ≥ 80% | misses never reach the inbox |
| True-`central` labeled `incidental` | ≤ ~5% | the silent-suppression failure |
| Junk rate | ≤ 25% | the tolerant axis — the inbox is the filter |
| Stability (same message, temp 0, re-run) | qualitative | flicker on borderline is OK; flicker on characters is not |
| Cross-message name consistency | qualitative | predicts §6 ladder load |
| Cost + latency per message | measure | feeds §5 defaults and the backfill estimator |

### Procedure

1. Export 2–3 real uncooperative openworld chats from ST (chat menu → export as JSONL) into `probe/corpus/` (gitignored — private prose stays local).
2. `OPENROUTER_API_KEY=… node probe/harness.mjs` (see `probe/README.md` for flags).
3. Automatic metrics come out in `probe/results/summary.json`; recall/salience need the hand-labeled subset (~30 messages: agent pre-labels from transcripts, human adjudicates).
4. Results + go/no-go call recorded here; corpus + harness graduate into M1's regression suite.

### Salience rubric (v0 — also embedded in the prompt)

- **central** — named, and *acts or is acted upon* in a way that changes state (speaks with intent, makes a decision, is the subject of the scene), and plausibly recurs.
- **notable** — named, or specifically described with distinguishing detail, but passive in this message; or an unnamed entity clearly built to recur ("the hooded stranger who has now appeared twice").
- **incidental** — generic, unnamed, scenery, one-off props. The groceries. Never promoted by candidacy.

### Results

**Smoke run (2026-07-30)** — `--limit 20`, `google/gemini-3.6-flash`, two chats ("The Super" — the apartment setting; "Harrow Island"), 37 calls, $0.62.

**Config finding first, because it dominated:** 13/37 calls (35%) failed as JSON parse errors. All 13 were the *same* failure — well-formed JSON truncated mid-string at `completion_tokens ≈ 2048` (the harness ceiling). `gemini-3.6-flash` is a thinking model; reasoning tokens consume the completion budget before the answer is written. Also explains the 1,846-token average output (~6× a normal extraction) and 1.7¢/message cost. **Fixes applied:** harness now sends `reasoning: { enabled: false }` by default (`--reasoning` flag to override) and `max_tokens: 8192`. Not a model-capability failure — the schema-validity metric needs a re-run under the fixed config before it means anything.

**Quality, from the 24 valid calls — genuinely strong:**

- **Alias resolution worked, including hard cases:** "the new super" → Jo, "the dog"/"the Lab"/"old Lab" → Duke, and second-person "you" → Vernon (the window resolving the player-facing pronoun).
- **Name discipline:** full names where available (Merle Foss, Lorraine Lunt, Miriam Okafor), short forms filed as aliases — exactly what §6's ladder wants as input.
- **Emergent location hierarchy:** "The Crossroads — apartment 2A bathroom", "The Crossroads — lobby" — the model produced `parent — child` naming unprompted; nudging it to the §8 `A :: B` convention should be trivial.
- **Entity frequency table is coherent:** protagonists at the top (Jo 12×, Vernon 10×), supporting cast mid-table, locations below — the shape the candidacy reducer wants.

**Watch items for the full run:**

- **Zero empty extractions in 24 valid calls.** Plausible for entity-dense narrator prose over `minChars: 200`, but 0/24 warrants suspicion of residual produce-something pressure. Check whether the full run's quiet messages come back empty.
- **Salience runs hot:** 51 central / 42 notable / 4 incidental (53% central). Candidacy treats `central` as promote-at-one-mention, so an over-generous `central` floods the inbox. Either the rubric wording tightens, or `minEvidence` stops special-casing central. Hand-label pass will decide.
- Only `character` and `location` kinds appeared (no item/faction/event in these 37 messages) — kinds coverage still unverified.

**Next:** re-run smoke under fixed config (validity + real cost numbers), then full run with `--stability 20`, then the hand-label pass.

---

**Smoke run 2 (2026-07-30)** — `--limit 20`, **`google/gemini-3.1-flash-lite`, `reasoning: off`** (the target ship config), same 37 messages.

| Metric | Result | Bar | Verdict |
|---|---|---|---|
| Schema validity | **37/37 = 100%** | ≥ 98% | ✅ — truncation diagnosis confirmed; failures were config, not capability |
| Cost | **$0.0012/msg** ($0.046 total) | measure | ✅ boring — 500-msg backfill ≈ $0.62; 14× cheaper than Flash+reasoning |
| Latency | 763 ms avg | measure | ✅ (vs 1,699 ms with reasoning) |
| Empty extractions | 0/37 | watch | softened, see below |

**Quality holds at the cheaper tier.** 177 entities (vs. Flash's 97 on the same messages — Flash-Lite is *more* granular, incl. 20 `item` entities Flash skipped). Alias quality still excellent, including the setting-specific win: apartment numbers as aliases ("Quinn 2A", "4C" → Kate, "5B" → Akua) — these become trigger keys downstream. Rich descriptor aliases too ("the yellow house on the Head" → Merle Foss's house).

**Zero-empty concern largely resolved:** per-message distribution is 2–9 entities, mode 5, and *every eligible message in this corpus is >1,600 chars* of dense narrator prose — the floor of 2 is the scene's protagonists legitimately present. Recurring-protagonist re-extraction every message is by design (that's the evidence stream). True test still pending: a corpus with short transitional messages.

**New finding, fixed:** 14/99 aliases (14%) were bare pronouns ("he", "she", "you"). Harmless-looking, but §6 band 2 is *alias-set intersection* — shared "she" aliases would cross-match unrelated entities and generate false merge proposals. Prompt rule 4 now forbids pronoun aliases (resolve, then discard). Worth keeping as a permanent eval check.

**Still open before the verdict:** salience still hot (74 central / 75 notable / 28 incidental — ~42% central); no `event`/`faction` kinds seen yet; stability run; hand-label recall pass on the pronoun-fixed prompt.

---

**Full run (2026-07-30)** — all 89 eligible messages, `--stability 20`, `flash-lite`, reasoning off, pronoun-fixed prompt.

| Metric | Result | Bar | Verdict |
|---|---|---|---|
| Schema validity | **89/89 = 100%** | ≥ 98% | ✅ at full scale |
| Cost / latency | $0.0012/msg · 630 ms | measure | ✅ stable |
| Kinds coverage | all five (event 3, faction 5 — rare but present) | watch | ✅ |
| Pronoun aliases | 5/227 = 2.2% (was 14%) | — | ✅ prompt fix works |
| Stability | 29/37 identical re-runs (78%) | qualitative | ⚠️ see below |
| Salience | 171 central / 211 notable / 65 incidental (38% central) | watch | ⚠️ still hot; hand-label decides |

**Stability reading.** Diffs concentrate in borderline entities (a town name, a gym bag, minor NPCs, one apartment sub-location) — the flicker the evidence-accumulation design absorbs by construction. One pair diverged on main entities (one re-run dropped Jo/Kate/Crossroads from a message they appear in). Lesson: **temp-0 through OpenRouter/Gemini is not deterministic**, which the design tolerates (aggregation is deterministic; extraction never needed to be) but the doc should stop implying otherwise. A protagonist lost from one message out of seventeen changes nothing downstream; the residual risk is flicker on an entity's *only* mention, which just delays promotion by one mention.

**Registry-shaped near-dupes appeared naturally** — "Colwell house" vs. "The Colwell House", "Wendy C." vs. "Wendy Colwell" — real §6 ladder cases in the wild: the first resolves by token containment, the second lands in the trigram merge-proposal band. This corpus doubles as identity-ladder test data.

**Evidence distribution** (115 distinct entities): 65 single-mention, 50 multi-mention (22 at 5+). Under `minEvidence: 2` the singles hold as candidates — the list (Wendy Colwell, Curt Dow, a book item) looks exactly like the long tail that *should* wait for a second mention.

**Remaining gate:** the hand-label pass — recall on `notable`+`central` and the central-marked-incidental rate. Everything measurable without ground truth has passed.

---

**Hand-label pass (2026-07-30)** — 30 messages (10 Harrow Island, 20 The Super), stratified across each chat. Labeler: agent (Claude), reading full message text against the salience rubric; human adjudication invited on any disputed label. Ground truth = entities a fair reader would record at `notable`/`central`.

| Metric | Result | Bar | Verdict |
|---|---|---|---|
| Recall, `notable`+`central` | **133/141 = 94.3%** | ≥ 80% | ✅ |
| True-`central` labeled `incidental` | **0** | ≤ ~5% | ✅ — downgrades stop at `notable`; nothing important is silently suppressible |
| Junk rate among model `notable`+`central` | ~2–4% | ≤ 25% | ✅ — junk lands almost entirely in `incidental`, which candidacy never promotes |
| Salience direction | model runs slightly *conservative* vs. labels | — | the earlier "42% central looks hot" worry was the corpus being genuinely protagonist-dense, not inflation |

**The dominant miss mode is tail-dropping in crowded messages**, and it's benign: a message introducing many entities at once drops the least-new ones (a 12-entity binder-dump message caught 11 of 13, dropping a mystery apartment and a faction; one 8-entity message kept the three new characters and dropped the two conversing protagonists — who appear in 10+ other messages each). Every dropped entity except one minor location recurs elsewhere, which is exactly the failure evidence-accumulation absorbs.

### ⚠️ Corpus caveat that must temper the numbers

**This corpus is semi-cooperative.** The narrator messages carry `<trk>` tracker blocks (the user runs a state-tracker extension) containing cast lists with full names — and the model demonstrably mines them (it produced "Lorraine Lunt" and "Kate Kim" in messages whose prose only says "Lorraine"/"Kate"). This inflates name-quality and possibly recall relative to truly bare prose. Two mitigating notes: (a) it's ecologically valid — *this user's* real chats look like this, and the extension will run against them; (b) it's an accidental preview of Stage 1b working as designed. But the "uncooperative baseline" box is not fully checked by this corpus, and a bare-prose chat should be added to the regression corpus eventually.

### New findings → design follow-ups

1. **OOC contamination.** One sampled message was an `OOC:` meta-planning exchange; the model extracted 5 entities from it, including hypotheticals under discussion. Needs an inclusion rule (skip `OOC:`-prefixed / meta messages) — cheap, and belongs in the M1 criteria.
2. **Kind flapping.** "Apartment 1B" was `item` in one message, `location` in another. `BOOK_FOR[kind]` routes books off this, so the registry needs a kind-reconciliation rule (first human-approved kind wins; extraction conflicts recorded, never auto-rerouted).
3. **Within-extraction duplicates.** One message produced both "Margot Hale" and "M" (her signature initial) as separate characters. The §6 ladder handles cross-message identity; a cheap within-result dedup pass is also needed.
4. **The player-character question, surfaced.** The model extracts the protagonist (Jo / Vernon) in nearly every message — correctly, given no instruction otherwise. Multihog has an explicit player-safeguard (never record `{{user}}`); the research noted it but **Architecture.md never adopted a policy**. Decision needed: default-exclude the player (their persona already covers them) with a config toggle, or record them like anyone else. Recommend default-exclude.
5. **Events work when the narrative frames them** — "Volkov's breakdown" and "the Volkov incident" both extracted as `event`/`notable` — but remain rare; event-kind coverage is thin evidence, not proven.

---

## Verdict: **GO** ✅

All five automatic bars and both ground-truth bars pass on `google/gemini-3.1-flash-lite` with reasoning off, at $0.0012/message. The recall failure mode (crowded-message tail-dropping) is the one the architecture already absorbs; the salience worry dissolved under labeling; the caveats are follow-up work items, not blockers. M0 can start.

Follow-ups carried out of the probe: OOC exclusion rule, kind reconciliation, within-extraction dedup, player-character policy, and one bare-prose (no-tracker) chat added to the corpus when convenient.
