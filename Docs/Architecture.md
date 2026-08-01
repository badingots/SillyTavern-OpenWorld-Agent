# OpenWorld Agent — Proposed Architecture

**Status:** Draft for review. Synthesis of the three research reports in [Docs/Research](Research/).
**Date:** 2026-07-29

---

## 1. What we're building

An extension for openworld SillyTavern scenarios — character cards that define a *setting* and generate NPCs on demand rather than playing one character. As the narrator invents people, places, and things, they should become durable Lorebook entries so the world stays consistent across a long chat.

**The loop:** watch the chat → extract entities per message → accumulate evidence → when an entity earns it, file a proposal → user reviews an inbox → approved proposals become World Info entries.

**One-line positioning:** WREC without the manual trigger, MessageSummarize's automation applied to structured entities instead of prose, Multihog's lorebook discipline without the D&D framework.

### Non-goals for v1

- Automatic salience judgment without human review. The inbox is the salience filter.
- Managing the user's existing hand-curated lorebooks. We operate in our own namespace only.
- Replacing a chat summarizer. Summaries and entity records are complementary; MessageSummarize or similar should keep running alongside.
- RAG/embeddings.

---

## 2. Design principles

Each of these is a conclusion from the research, not a preference:

**P1 — The LLM does per-item extraction. Code does aggregation.**
MessageSummarize's central insight. Once an LLM owns accumulating state, that state degrades and can't be repaired without re-running everything. Every aggregate in this design is deterministic and recomputable.

**P2 — Derive the work-list; don't track a cursor.**
MessageSummarize has no watermark — it scans backward for messages lacking a summary. Nothing can desynchronize. Multihog *does* keep a watermark and consequently needs snapshot-and-rollback machinery to keep it honest. We take the cheaper correctness story.

**P3 — Per-message state lives on the message.**
`message.extra.*`, mirrored into `swipe_info`. Edits, swipes, deletions, branches, and checkouts then work for free.

**P4 — Identity is a UID, never a name string.**
WREC's global-revise matches entries by `comment` and will mis-target the moment an NPC is renamed or two share a name. Multihog keys on `Book::UID` and resolves labels only as a fallback. We key on UID throughout.

**P5 — The agent is sandboxed in code, not in the prompt.**
Multihog's prefix system. We must be structurally incapable of writing to a lorebook the user didn't hand us.

**P6 — Bounded context via an index, full content on demand.**
Multihog's keyring. WREC dumps every entry into the prompt and stops scaling around a few dozen.

**P7 — Stable identity and accumulating chronicle need separate write paths.**
Multihog's `[CORE]` block, protected in code against the model shortening it.

**P8 — Everything the user sees, they can revert per item.**
Multihog's undo is per-*pass*, so reverting one bad entry also reverts three good ones. Ours should be per-proposal.

---

## 3. Three layers

The core structural decision. Each layer is a pure function of the one below it, except where a human intervenes.

```
┌─ Layer 3 · LOREBOOK ────────────────────────────────────┐
│  Native ST World Info files, {prefix}_Characters etc.    │
│  Fully derivable from Layer 2. Disposable.               │
└──────────────────────▲──────────────────────────────────┘
                       │  projection (deterministic)
┌─ Layer 2 · LEDGER ───┴──────────────────────────────────┐
│  worlds[worldId] — registry + inbox.  Scoped to a WORLD, │
│  which may be one chat or many (§7).                     │
│  Holds HUMAN DECISIONS. Not derivable. The source        │
│  of truth for what exists and what was approved.         │
└──────────────────────▲──────────────────────────────────┘
                       │  candidacy policy (deterministic, tunable)
┌─ Layer 1 · OBSERVATIONS ────────────────────────────────┐
│  message.extra.openworld — what the extractor saw       │
│  in message N. Idempotent. Re-derivable by re-extracting.│
└─────────────────────────────────────────────────────────┘
```

Why this shape matters:

- **A bad promotion is cheap to fix.** Reverting a proposal replays the ledger and rewrites the lorebook. No LLM calls.
- **A bad *extraction* is cheap to fix.** Re-extract that one message; candidacy recomputes.
- **The lorebook can be rebuilt from scratch** at any time, which makes "the user hand-edited an entry" and "the user deleted a book" both recoverable situations rather than corruption.
- **Human decisions are never recomputed.** They live in Layer 2 and only a human changes them.

This is the property MessageSummarize gets by refusing to let the LLM manage aggregates, extended to a durable shared store.

---

## 4. Data model

Concrete shapes, versioned from day one (`v: 1`) with a migration chain in WREC's style. The manifest `hooks.update` lifecycle function is the natural migration trigger — but with its 5-second timeout, it only *marks* migration pending; the actual chain runs lazily on first load of each ledger, per WREC's pattern.

### 4.1 Layer 1 — Observation, on `message.extra.openworld`

```js
{
  v: 1,
  owMsgId: "m_8fk2x",  // stable message ID, minted at first touch — see below
  hash: "<getStringHash(message.mes)>",  // drift detection; see §10
  at: 1753900000000,
  when: "Day 3, evening",  // in-world time, if the narrative states one — feeds chronicle anchors (§4.4)
  entities: [
    {
      kind: "character",                  // character|location|item|faction|event
      name: "Bram",
      aliases: ["the innkeeper"],
      salience: "notable",                // incidental|notable|central
      facts: [
        "Runs the Gilded Anvil in Thornwick",
        "Missing two fingers on his left hand"
      ],
      relations: [{ to: "The Gilded Anvil", type: "owns" }]
    }
  ]
}
```

Also written: `{ v: 1, owMsgId, skipped: "too_short" }` for messages that failed inclusion, so the derive-the-work-list scan (P2) doesn't retry them forever. `set_data`-equivalent mirrors the blob into `swipe_info[swipe_id].extra` exactly as MessageSummarize does.

**`owMsgId` is the stable message identity** — a nanoid stamped into `message.extra` the first time we touch a message. Chat array indices renumber whenever an earlier message is deleted, so an index stored in the ledger would silently re-point at the wrong message. P4 says identity is a UID, never a name string; message indices are the same mistake one level down. MessageSummarize gets away with indices because its state lives *on* the message — ours crosses into a durable store, so every Layer 2 reference (`evidence`, `trigger`, `firstSeen`, `lastSeen`) uses `owMsgId`. Resolution back to a live message is a scan over `message.extra` — O(chat), cached per session, and a miss means the message was deleted (which is information, not an error).

Note `hash` is *actually used* here — see §10. MessageSummarize writes one and never reads it.

### 4.2 Layer 2 — Ledger, stored per world (see §7)

```js
{
  v: 1,
  worldId: "w_thornwick",
  displayName: "Thornwick",
  prefix: "Thornwick",        // lorebook prefix; renameable (see §7.3)
  rev: 42,                    // monotonic, for optimistic concurrency
  registry: {
    "e_x7q9k": {                            // opaque nanoid — never derived from the name
      id: "e_x7q9k",
      slug: "bram-aldercott",               // display/debug only; may collide, never keys anything
      kind: "character",
      canonical: "Bram Aldercott",
      blurb: "innkeeper, Thornwick",        // one-phrase tag; feeds the roster (§12)
      aliases: ["Bram", "the innkeeper"],
      entryRef: { kind: "character", uid: 12 },  // null until committed — NOT a book name
      projHash: "h_92ab",                   // hash of last projected entry content — external-edit detection (§5 Stage 4)
      state: "promoted",         // candidate|promoted|rejected|blacklisted|merged
                                 // rejected  = soft; may re-propose after N further mentions
                                 // blacklisted = "Never propose this"; permanent until the user clears it
      mergedInto: null,
      firstSeen: { chat: "c_a1", owMsgId: "m_8fk2x", swipe: 0 },
      lastSeen:  { chat: "c_a1", owMsgId: "m_9dh1p", swipe: 0 }
    }
  },
  inbox: [
    {
      pid: "p_1753900000_a3f",
      kind: "create",                       // create|update|merge|compact|external-edit
      entityId: "e_x7q9k",
      status: "pending",                    // pending|approved|auto-approved|rejected|withdrawn|superseded
      evidence: [
        { chat: "c_a1", owMsgId: "m_8fk2x", swipe: 0 },
        { chat: "c_a1", owMsgId: "m_3nv8r", swipe: 0 }
      ],
      trigger: { chat: "c_a1", owMsgId: "m_9dh1p", swipe: 0 },
      payload: { /* §4.4 */ },
      decidedAt: null,
      decidedPayload: null                  // set if the user edited before approving
    }
  ]
}
```

The inbox is aggregate, so it lives here rather than on a message; `evidence` and `trigger` are the back-references to Layer 1, keyed by `owMsgId` (§4.1) so deletions can't re-point them. Every reference is chat-qualified because a world may span chats (§7).

**What the registry actually holds — decisions plus cache, and the distinction matters.** `state`, `mergedInto`, and decided proposals are human decisions: not derivable, the reason Layer 2 exists. `aliases`, `firstSeen`/`lastSeen`, and `blurb` are *accumulated cache* of cross-chat derived state — kept here because a shared world's other chats aren't loadable on demand (their Layer 1 lives in unopened chat files), so candidacy for the open chat runs against this cache rather than against all observations everywhere. Consequence: "recompute from Layer 1" is a **per-chat** operation (§7.5 attach re-runs candidacy for *that chat's* observations); there is no global recompute without opening every bound chat, and the design doesn't require one.

### 4.3 The binding, in `chat_metadata.openworld`

Per chat, only this:

```js
{ v: 1, worldId: "w_thornwick", mode: "on" }   // mode: "on" | "read-only" | "off"
```

The `worldId` string is explained in §7; `mode` — the per-chat switch — in §7.7. (The decision journal, §13.7, also lives in `chat_metadata`, but it's diagnostics, not state: losing it changes nothing.)

### 4.4 Proposal payload — the write op

WREC's operation-list shape, UID-keyed, extended with the World Info fields WREC never controlled:

```js
{
  kind: "character",            // book resolved at COMMIT time: `${prefix}_${BOOK_FOR[kind]}` (§7.3)
  uid: null,                    // null = create; number = update
  label: "Bram Aldercott",
  keys: ["Bram", "Bram Aldercott", "the innkeeper"],  // capped at 6
  core: {                       // stable identity — protected (§11)
    Appearance: "Heavyset, greying, missing two fingers on his left hand.",
    Role: "Proprietor of the Gilded Anvil."
  },
  chronicle: [                  // accumulating, append-only
    "[Day 3, evening] Agreed to shelter the party after the bridge collapse."
  ],
  wi: {                         // ST World Info activation fields
    constant: false, position: 4, depth: 4, order: 100,
    probability: 100, selective: true, recursion: { scan: true, prevent: false }
  }
}
```

Two shapes here are deliberate, both for the same reason (§7.3: nothing durable stores a book name):

- **`kind`, not `book`.** The book name is resolved from `ledger.prefix` at commit time. Storing `"Thornwick_Characters"` would orphan every pending proposal on a world rename.
- **Chronicle anchors are in-world time, not message indices.** The anchor ships inside entry content, so the *narrator reads it* — `[Day 3, evening]` is narratively meaningful where `[msg 52]` is meta-noise; and indices renumber on deletion anyway (§4.1). In-world time is extracted when the narrative provides it (Multihog's approach); when it doesn't, fall back to a real date (`[2026-07-30]`), never an index. The machine-readable provenance is the proposal's `evidence` list — the anchor is for readers, human and model.

---

## 5. The pipeline

### Stage 1 — Extraction (per message, LLM)

Triggered by the event layer (§9). Derives its work-list by scanning backward for messages with no `openworld` record, honoring inclusion criteria lifted from MessageSummarize: minimum token length, skip user/system/narrator messages by setting, lag N messages behind, cap lookback depth, batch size.

One cheap structured call per message via a dedicated **connection profile** (all three extensions converged on this; the docs across them recommend a Flash-Lite tier at temperature 0). Native structured output first, prompt-engineered JSON/XML fallback, one Zod validation point — WREC's `makeStructuredRequest` pattern.

**The extractor never sees the message alone.** MessageSummarize's troubleshooting section documents exactly what happens when it does: summaries about "a person / someone / an individual" — which is why its `{{history}}` macro exists. A solitary message is pronoun soup, and the aliases §6 depends on can't be produced from it. Each extraction call carries:

1. **A rolling window** — the last 2–4 messages (configurable), context-only: entities are extracted *from* the target message, never from the window.
2. **The known-entity index** — canonical names + aliases from the registry, compact (no content bodies; this is the keyring-lite). *"Known so far: Bram Aldercott (aka Bram, the innkeeper) · Sister Maelle · …"* — so the extractor writes "Bram" instead of re-deriving "the innkeeper," and pronouns resolve against names it can actually emit.

The second item does double duty: it's the same mechanism that makes extraction improve as the world grows, and it works for **uncooperative cards** — the §5-Stage-1b roster loop is just this, moved one level up to the narrator.

Output written to `message.extra.openworld`. **No aggregate is touched.** This stage is idempotent and its cost is bounded by inclusion criteria. (The known-entity index makes extraction *reads* from Layer 2 — fine; the invariant is that it never *writes* there.)

**The player character is not an entity** (default; config toggle to include). The probe showed why this needs saying: the extractor records the protagonist in nearly every message, correctly, absent instruction otherwise — burning tokens re-observing the one character whose facts the user already curates in their persona, and risking a lorebook entry that drifts from it. Multihog's safeguard is the model (its prompt forbids recording the player under any name or alias and mandates the literal `{{user}}` macro in entry text). Ours is enforced twice, per P5:

- **Prompt:** the extraction prompt names the player (persona name + `{{user}}`) and instructs the extractor to resolve player-referring expressions and then *omit* the entity — the same treatment as pronouns.
- **Code:** candidacy drops any entity whose resolved identity matches the player's persona name or aliases — a permanent, built-in `blacklisted` registry entry seeded from the persona. The prompt asks; the reducer enforces.

Facts *about* the player stay where they belong: as `relations` on other entities ("owes Jo two months' rent" lives on the tenant, not on Jo).

#### Two kinds of batching — they solve different problems

Worth separating, because the word covers both and MessageSummarize only implements the first:

**(A) Batch as *trigger threshold*.** Wait until N messages are pending, then process all of them — *still one call each*. This is what `auto_summarize_batch_size` does; its README is explicit that messages "are still summarized individually." It saves **zero tokens**. What it buys is fewer wake-ups, coherent progress reporting, and bursty rather than constant background activity.

**(B) Batch as *request packing*.** Put K messages into **one** call and get K results back. This is the one that actually cuts cost: the system prompt, entity schema, and instructions are paid **once instead of K times**. For extraction that overhead is substantial — call it 800–1500 tokens of schema and instruction against 200–600 tokens of message — so packing K=5 can roughly halve total spend.

MessageSummarize doesn't do (B) because a summary is inherently per-message. Entity extraction has no such constraint, and the 500-message case is exactly where (B) pays.

⚠️ **Caveat that shrinks (B)'s value:** with a stable system prompt, provider prefix caching already amortizes most of that overhead. Where caching is available and warm, (B)'s advantage narrows considerably. It matters most for providers without caching, and for backfill, where the run is long enough that per-call overhead compounds regardless.

**Packing requires per-message attribution to survive.** P3 depends on each message owning its own record, so a packed call must return results keyed by message:

```js
// input:  messages labeled by stable ID: [m_8fk2x] … [m_3nv8r]
// output: [{ owMsgId: "m_8fk2x", entities: [...] }, { owMsgId: "m_9dh1p", entities: [] }, …]
```

(Labeled by `owMsgId`, not array index — indices can renumber between request and response if the user deletes a message mid-flight; stable IDs make the attribution immune to that, §4.1.)

Safety rules: validate every returned index against the requested set and discard unknown ones; a message absent from the response is *unprocessed*, not empty (leave it for the next scan rather than writing a false negative); on parse or validation failure, retry the batch once, then **fall back to K=1 for that group** so one bad message can't poison four good ones. Re-extraction after an edit is always K=1 — the unit stays the message.

#### Defaults: the live path and the backfill path differ

These are two different workloads and shouldn't share settings. Live extraction is latency-sensitive and cost-trivial; backfill is the reverse.

| Setting | Live | Backfill | Effect |
|---|---|---|---|
| `minLength` | 50 tokens | 50 tokens | skip one-liners |
| `includeUser` | false | false | narrator messages carry the entities |
| `lag` | 1 message | — | let a message settle before spending on it |
| `maxLookback` | 20 messages | unbounded | **caps the damage on install** |
| **`triggerThreshold`** (A) | 2 | — | wait for N pending before running |
| **`packSize`** (B) | 1 | **5** | messages per request |
| `parallel` | 1 | 2 | worker pool |
| `timeDelay` | 0s | 0s | inter-request delay for rate-limited APIs |

Live stays at `packSize: 1` deliberately: packing trades latency and blast radius for a saving that's negligible at two messages a turn. Backfill packs because 500 calls versus 100 is the whole point.

Two defaults worth defending explicitly:

- **`minLength: 50`** is 5× MessageSummarize's default (10), on purpose — openworld narrator prose runs long, and a 20-token beat rarely introduces a durable entity. It *will* skip terse narrators; it's the first knob to lower if extraction seems to miss things.
- **`includeUser: false`** trades recall for cost, and in this genre the trade is real: openworld players *do* introduce entities ("I greet Bram," "I head to the Rust-Lantern district"). The narrator usually echoes what matters, which is what makes the default survivable — but users who narrate heavily in their own messages should flip it on.

#### Backfill

⚠️ **Install-on-a-long-chat is the failure mode to design for.** A derive-the-work-list scan (P2) over a 500-message chat with no cap means 500 calls the moment the extension loads. `maxLookback` bounds the automatic pass; anything deeper is an explicit, user-initiated **Backfill**. MessageSummarize caps lookback at 10 by default for exactly this reason; Multihog makes full-history audit a chunked manual operation. Both are right.

Backfill requirements:

- **Estimate before committing.** *"342 eligible messages · ~69 requests · ~180k tokens"* up front. A 500-message chat is a real spend and the user should see it before agreeing.
- **Progress bar and a stop button**, per MessageSummarize's queue (`stop()` drains and resolves every pending task so nothing hangs).
- **Resumable for free.** Because the work-list is derived (P2), stopping halfway leaves 250 messages with records and 250 without; restarting re-scans and picks up exactly where it left off. **Zero bookkeeping** — no checkpoint, no cursor, nothing to corrupt. This is P2 paying for itself in a way I didn't anticipate when writing it.
- **Newest-first.** The current cast matters most, so stopping early still leaves something useful. Partial backfill is a valid end state, not a broken one.
- **Suppress candidacy until the run ends.** Otherwise an entity introduced at message 20 and re-mentioned at 480 gets proposed from its late mentions, then immediately wants updating as the early ones arrive. Backfill collects observations; candidacy runs once when it finishes (or on stop).
- **One queue, deduplicated.** If a new message lands mid-backfill, it must not be extracted twice — MessageSummarize's `current_indexes` / `completed_indexes` sets exist for precisely this.

Backfill is also what makes §7.5's "attach an existing chat to a world" genuinely useful — the reducer needs observations to work with, and an old chat won't have them.

### Stage 1b — Structured hints (optional; cooperative cards only)

**The rule: hints are an accelerator, never a requirement.** Extraction must work on a card that has never heard of this extension. Everything below is a fast path that degrades to Stage 1 when absent.

A cooperative card — e.g. one produced by a scenario-card generator updated to emit them — can tag entities inline:

```
(NPC: Bram Aldercott | innkeeper | Gilded Anvil)
(LOC: Thornwick :: Gilded Anvil)
```

A deterministic parser runs **before** the LLM call, costs nothing, and produces the same entity shape as §4.1.

**What hints are used for, in descending order of reliability:**

1. **`kind` assignment** — the most error-prone thing we ask a model to infer, handed to us for free.
2. **Recall** — an entity the extractor would have missed is at least known to exist.
3. **Aliases** — the card knows "the innkeeper" is Bram; the extractor is guessing.
4. **Salience** — an explicitly tagged entity is at minimum `notable`.
5. **Stable identity** — *if* a card can be induced to re-emit a consistent tag for an established entity, §6's resolution ladder collapses to an exact lookup. This is the largest possible win and the least reliable to obtain; treat it as a stretch goal, not a design assumption.

**Hints seed the LLM call; they don't replace it.** A tag says an entity appeared, not what happened to it — the facts and chronicle still need extracting. So hints are injected into the extraction prompt as "the narrator explicitly tagged these," and the merged result is the union: hint-derived `kind`/aliases win on conflict, LLM-derived facts fill the rest. Skipping the call entirely for messages whose hints are already fact-complete is a later optimization, not v1.

**Three constraints that come with shipping this:**

- **The hint grammar is a public contract** between two separately-distributed artifacts (the card and the extension). It ships versioned, the parser is lenient, and a malformed hint is *ignored*, never surfaced as an error — a broken tag must not disrupt the narrative.
- **Hints must not reach the reader.** They appear in narrator prose, so they're stripped from *display only* — `message.mes` must retain them for parsing. ST provides a first-class hook for exactly this: `messageFormatter.addHook()` (stages `beforeRegex` / `afterRegex` / `afterMarkdown`), which beats shipping a regex script — no user-visible script to install, disable, or conflict with. Multihog does the equivalent for its `[RELATIONS]` blocks the hard way.
- **The uncooperative path stays the default under test.** The failure mode is tuning the extraction prompt against hinted output until it quietly degrades on plain prose. Whatever eval corpus we build for M1 is uncooperative; hinted cards are the second corpus, never the first.

**The virtuous cycle worth noting:** the roster (§12) already injects established names *into* the card. A cooperative card reads the roster, reuses those exact names, and tags them on the way out — so the more the world knows, the cheaper and more accurate extraction gets. That loop only closes for cooperative cards, which is a decent argument for offering the generator as an optional companion rather than folding hints into the core design.

### Stage 2 — Candidacy (deterministic, no LLM)

A pure reducer over **the open chat's observations plus the registry** — not over every bound chat's observations, which live in unopened chat files (§4.2 explains the cache this implies). For each resolved entity (§6), decide whether to file a proposal:

| Rule | Default |
|---|---|
| Promote after N distinct messages of evidence | `minEvidence: 2` |
| ...unless the extractor marked it `central` | promote at 1 |
| Never promote `incidental` | on |
| Update an existing entry when new facts appear | ≥1 fact not already present (bigram-Jaccard check against entry content — appropriate there; §6 explains why the same metric is *wrong* for names) |
| Suppress if entity is `rejected` in the registry | on, until `rejectCooldown: 5` further mentions |
| Suppress if entity is `blacklisted` | **always** — "Never propose this" means never; only the user clears it |
| Cap open proposals | `maxInbox: 25`, oldest auto-withdrawn |

`rejected` and `blacklisted` are different intents and must not share a state: rejecting a proposal says "not this, not now" (the entity may earn another shot after more mentions); the **Never propose this** button says "stop asking" and is permanent until the user clears it in the registry UI.

**Kind reconciliation** (probe follow-up): extraction runs occasionally disagree about an entity's kind (the bodega flickered between location and event in the probe). The rule is structural, not a vote: an entity's `kind` is fixed when the registry entry is created (majority across that run's mentions), and every later proposal for a resolved entity uses `entity.kind` — so once a human approves a create, the approved kind governs all updates, and a stray later observation calling Duke a location can't flip him. Changing a kind after promotion is a manual registry operation, not something drift can do.

**This is the whole salience mechanism, and it's a config block.** No LLM call, no research problem. Because approval is a click and rejection is a click, precision/recall is a UX knob the user tunes to taste. That's the point of the inbox: it converts an unsolved judgment problem into a tuning problem.

### Stage 3 — Inbox (human)

A panel listing proposals, each showing: proposed entry (label, keys, core, chronicle), why it fired (the evidence messages, clickable), and what it would change (a diff against the current entry, for updates).

Actions per item: **Approve** · **Edit & approve** · **Reject** · **Merge into…** (opens entity picker) · **Never propose this** (registry blacklist).

Batch actions: approve all, reject all, filter by kind.

#### Auto-approve (opt-in, default off)

A policy block mirroring candidacy — deterministic, no LLM:

| Rule | Default when enabled |
|---|---|
| Auto-approve `create` for `central` entities | on |
| Auto-approve `update` (chronicle append only, no `[CORE]` change) | on |
| Auto-approve `merge` | **never** — identity mistakes are the expensive kind |
| Auto-approve `compact` | **never** — nothing verifies a compression kept its facts (§11) |

Two rules make this safe rather than merely convenient:

1. **Auto-approved items still appear in the inbox**, marked `auto-approved`, with the same one-click revert. They are *filed*, not skipped. Losing the audit trail would forfeit the main advantage the inbox has over Multihog's approach.
2. **Auto-approval is a weaker claim than human approval**, and §10 treats it as such. A human said yes; the policy merely didn't say no.

The inbox therefore has two zones: **needs decision** and **recently applied**. That's Multihog's commit-then-review model available per item, inside a design that also supports strict gating — the user picks per world.

### Stage 4 — Commit (deterministic)

**The content model, stated explicitly:** an entity's entry content is a **fold over its decided proposals in decision order** — `create` establishes core + initial chronicle, each `update` appends chronicle lines (dedup applied, §11), `compact` replaces the chronicle wholesale, core edits replace fields; where the user edited before approving, `decidedPayload` is what folds, not the original. Everything else in this stage — commit, revert, rebuild — is this fold plus a write.

Commit: run the fold, create the book if absent (WREC can't do this reliably — we must), write the entry with explicit WI fields, record `entryRef` and the content hash `projHash` in the registry, mark the proposal `approved` or `auto-approved`.

**Revert** is symmetrical and per-item: flip status, re-fold that entity, rewrite. No snapshots, no LLM — this is what buys us P8 where Multihog's per-pass snapshot approach can't.

#### External edits — the fold must not clobber the user

§8 encourages editing entries in ST's native UI, and §3 calls Layer 3 disposable. Left unreconciled, those collide: any re-fold — including reverting an *unrelated* proposal for the same entity — would silently overwrite hand edits. The reconciliation is `projHash`:

- Every write records a hash of the content written.
- Every read-before-write compares. **Mismatch = the user (or another tool) edited the entry.**
- On mismatch, the edit is *captured, never overwritten*: file an `external-edit` proposal containing the diff, auto-approved by definition (the user already made the change — we're recording it, not asking permission), and fold it in decision order like everything else.

Hand edits thereby become part of the ledger's history instead of invisible drift, "disposable Layer 3" stays true, and a rebuild reproduces the user's edits rather than erasing them. The one thing this can't preserve is a hand edit *inside* a region a later compact rewrites — the compact diff shown at approval is where the user catches that.

---

## 6. Entity identity

The genuinely unsolved problem across all three extensions. The design stance: **resolve cheaply where confident, and escalate ambiguity to the inbox rather than guessing.**

A ladder, cheapest first, run against the registry (not the lorebook — the registry *is* our index, which is why we don't need Multihog's `grep_lore` for this):

1. **Exact match** on normalized canonical name or any alias → resolved.
2. **Alias-set intersection** — observation aliases overlap a registry entry's aliases → resolved.
3. **Token containment** — one name's token set contains the other's ("Bram" ⊆ "Bram Aldercott"; "Sister Maelle" ⊇ "Maelle") → resolved, alias recorded. Guard: the contained form must be ≥ 4 chars or multi-token, so "the" can't match everything.
4. **Character-trigram Jaccard on normalized names, 0.55 – 0.85** → new candidate **plus** a `merge` proposal: *"Bram Aldercott may be the same as Bramm Aldercot — merge?"* (this band mostly catches spelling drift, which is what the narrator actually produces).
5. **Below the band** → new entity.

⚠️ **Why not word-bigram Jaccard, which §11 uses for content:** Multihog's `jaccardSimilarity` (`router.js:3345`) builds *word* bigrams, and on 1–2-word names it degenerates — "Bram" has zero bigrams, so "Bram" vs. "Bram Aldercott" scores **0.0** and would fall through to "new entity," exactly the duplicate the ladder exists to prevent. Word-bigrams are right for content lines (multi-word, sentence-shaped) and wrong for names (short, where the signal is containment and spelling). Two metrics, two jobs.

Relation hints help: an observation whose `relations` place "the innkeeper" at "The Gilded Anvil", where Bram is already recorded as owning it, raises the band.

**The escape hatch is the honest part.** "The innkeeper" in message 40 and "Bram" in message 52 will not always resolve automatically. A merge proposal is a legitimate outcome — the human resolves it in one click, and the merge is recorded in the registry so it never asks again. Trying to solve this perfectly in code is the wrong investment when a review queue already exists.

An optional batched LLM tie-break for band 4 is possible later; it is explicitly not in v1.

---

## 7. World scope — binding, not mode

Both cases are wanted: a throwaway world per chat, or one persistent world replayed across many chats. They differ only in **what string the world ID is**, so this is not a mode switch and must not be built as one.

### 7.1 Every chat holds a binding

`chat_metadata.openworld = { worldId }` — one string, nothing else. Resolution is a single function:

```js
worldIdFor(chat) → chat_metadata.openworld?.worldId ?? null   // read never mints
```

**Minting happens on first *write*** — the first observation recorded (or, at the latest, the first proposal filed) — never on resolve. A resolver that mints would create an empty ledger for every chat the user ever opens with the extension enabled, filling `worlds[]` with husks; it's the same reasoning that makes books lazy (§8), applied one level up. Until first write, an unbound chat simply has no world, and that's a valid state.

Per-chat worlds and shared worlds are then the same code path with different bindings. There is no global mode flag anywhere in the system, only a **default policy for new chats** (§7.4).

Keeping the binding in `chat_metadata` earns one thing specifically: **branches inherit it for free.** ST copies the chat file (metadata included) when you branch, so a branched chat stays bound to the same world without any special handling — which is almost always what you want. *Worth verifying early in M0; if branch copying drops metadata, the fallback is to re-bind on `CHAT_CHANGED` when a parent chat is identifiable.*

### 7.2 The ledger lives per world, never in `chat_metadata`

Stored in **localforage** (`SillyTavern.libs.localforage` — ST bundles it), one record per world under `openworld_world_<worldId>`. Extension settings hold only a small index: `{ worlds: { [worldId]: { displayName, prefix } }, ...config }`.

Not "settings or IndexedDB" — the ST extension guide is explicit: *don't store large datasets in `extensionSettings`; use localforage instead.* A ledger grows with the world (registry + full inbox history), which is exactly the shape that bloats the settings file every `saveSettingsDebounced()` writes. Both WREC and MessageSummarize already migrated their session state to localforage for this reason; we start there instead of migrating later.

The tempting alternative is to keep the ledger in `chat_metadata` for the per-chat case, since it would then travel with an exported chat. **That portability is an illusion.** The lorebooks — the ledger's entire projection — already live outside the chat file. Exporting a chat has never carried its World Info along. A ledger in `chat_metadata` would export a registry full of `entryRef`s pointing at books the recipient doesn't have.

So: one storage location, one code path, and **first-class world export/import** as a JSON bundle (ledger + entries) — which the shared-world case needs regardless. That's real portability rather than partial.

Layer 1 is unaffected and stays on the messages in both cases. This gives a useful property: an exported chat still carries its raw observations, so re-binding it to any world can rebuild candidacy from scratch.

### 7.3 `entryRef` stores kind + UID, not a book name

A consequence of letting worlds be renamed. If the registry stored `"Thornwick_Characters::12"`, renaming the prefix to `Riverlands` would orphan every reference. Instead:

```js
entryRef: { kind: "character", uid: 12 }
bookName  = `${ledger.prefix}_${BOOK_FOR[kind]}`   // resolved at access time
```

Renaming a world becomes: rename the books on disk, update `ledger.prefix`, done. No reference rewriting. (This also fixes a latent bug in the §4.2 draft.)

`worldId` is the stable internal key and never changes. `displayName` and `prefix` are user-facing and freely renameable.

### 7.4 Default for new chats

A setting with three values:

1. **New world per chat** — *recommended default.* Mints `w_<slug-of-chat-name>`, de-duplicated with a numeric suffix.
2. **Attach to world X** — for someone actively running one persistent setting.
3. **Ask** — but lazily: prompt the first time we would actually file a proposal, **not** on chat open. Nagging at chat creation is how a feature gets turned off.

Default to (1) because it's non-destructive and the upgrade path is easy (§7.5). Starting shared risks polluting a good world with a throwaway session, and that's the expensive direction to undo.

### 7.5 Lifecycle operations — where the layering pays off

| Operation | What happens |
|---|---|
| **Promote to shared** ("this world got good") | Rename `worldId` key, update binding, rename books (copy+delete — ST has no rename op) **and retarget any user-made Character-Lore links to them**, mirroring ST's own `updateWorldInfoLinks` (see ST-API-Spikes #2/#3). |
| **Fork** | Deep-copy ledger under a new ID, copy books, rebind this chat. |
| **Attach existing chat to existing world** | Rebind, then **re-run candidacy over this chat's observations against the target registry.** |
| **Detach** | Mint a fresh world, re-run candidacy from observations. |

That third row is the one worth pausing on. Attaching a chat that already has 200 messages of history to an established world requires **zero LLM calls** — the observations are already sitting on the messages, so it's just the deterministic reducer running against a different registry. Entities the world already knows resolve to existing entries; genuinely new ones file proposals; the user works through an inbox once.

That falls straight out of the three-layer split (§3), and it's the strongest practical argument for it. In a design where the LLM owned aggregate state, "merge this chat's world into that one" would mean re-reading the entire history.

### 7.6 Concurrency

Two chats bound to one world can both write. The realistic risk is low — you switch chats, you rarely run two at once, and multi-tab ST is already discouraged elsewhere in the ecosystem. So: optimistic concurrency, not locking.

- Ledger carries a monotonic `rev`.
- Commit is read-modify-write; if `rev` moved, re-read and re-apply the projection before writing.
- Re-read the ledger on `CHAT_CHANGED` (which we do anyway).
- **Book files themselves are not versioned** — `rev` guards the ledger only. A book write is a projection, so the rule is: after any `rev` conflict, re-fold and rewrite. Last projection wins, and since projections are derived from the (now-merged) ledger, that's the correct content, not a lost update.

If that proves insufficient in practice, the next step is a `lastWriter` stamp with a warning banner — still not locking.

### 7.7 Per-chat mode: on / read-only / off

The per-chat switch, stored in the binding (§4.3). Three states, because the shared-world design creates two distinct reasons to switch a chat off:

| Mode | Extraction / candidacy / proposals | World entries + roster inject | Use case |
|---|---|---|---|
| `on` | ✓ | ✓ | normal |
| `read-only` | ✗ | ✓ | **non-canon chat in a shared world** — a side story or what-if that should *see* the world but not write to it. The world serves the narrator; nothing this chat does becomes lore |
| `off` | ✗ | ✗ | the extension is simply not part of this chat |

Semantics:

- **The mode check is the first guard in the event layer (§9)** — before `just_opened`, before anything. A non-`on` chat generates zero extraction calls, zero journal churn beyond the mode-blocked record, zero cost.
- **It gates the whole write path, manual included.** Backfill and forced extraction refuse on a non-`on` chat — "read-only" that can be violated by habit isn't a mode, it's a suggestion. The exceptions are diagnostics (`/ow-dump`, `/ow-journal`, `/ow-why` always work — they read) and the toggle itself.
- **`off` composes with mint-on-first-write (§7.1):** a chat switched off before anything happened never mints a world, never creates books, leaves no trace. Off-by-default users get true zero-footprint.
- **Pending proposals from this chat survive a switch to non-`on`.** They live in the *world's* inbox and were filed when the chat was participating; the mode governs new work, not history. The inbox tags them with their source chat, so batch-rejecting a chat's proposals after the fact is easy if that's what the user meant.
- **Defaults:** global setting `enableInNewChats` (MessageSummarize's `default_chat_enabled`), default `on`. Mode changes are journaled (§13.7).
- The toggle surfaces as a wand-menu button and `/ow-mode [on|read-only|off]` (bare `/ow-mode` cycles, matching `/qm-toggle`'s ergonomics).

`read-only` is also the honest fallback when things go wrong: a user who distrusts a misbehaving extractor can freeze learning without losing the world their narrator already depends on.

---

## 8. Lorebook layout and safety boundary

### Namespace

**One book per kind** (decided): `{prefix}_Characters`, `_Locations`, `_Items`, `_Factions`, `_Events`, plus `_World` for the roster. Multihog's rule, adopted wholesale: **we are structurally blind to anything else** — enforced at load, at search, at write, using their strict prefix matcher (suffix may contain no underscore, so `Thornwick` doesn't match `Thornwick_2026_05_Characters`).

A user who wants us to manage an existing book renames it into the convention or explicitly registers it. No prompt instruction can widen this.

The prefix comes from the bound world's ledger (`ledger.prefix`, §7.3), not from the chat ID — which is what lets one world span several chats, and what makes renaming a world safe.

Two consequences of the per-kind decision:

- **Books are created lazily**, on first commit of that kind. Six empty books appearing the moment the extension loads is clutter, and it makes an untouched world indistinguishable from an active one.
- **`BOOK_FOR[kind]` is load-bearing.** Since `entryRef` is `{ kind, uid }` and the book name is resolved at access time (§7.3), changing this mapping later orphans every reference in that kind. It ships versioned alongside the ledger schema and only changes behind a migration.

The upside that justifies the split: **World Info token budgets are per-book**, so characters and events can be capped independently — one chatty faction can't crowd out the cast. Manual editing in ST's native UI is also far more pleasant when the books are small and thematic.

### World Info field defaults per kind

The gap flagged in the WREC report — it can only set `key`/`content`/`comment`, so new entries inherit `scan_depth`/`position`/`constant` from whatever entry happened to be last in the book. We set them explicitly:

| Kind | `constant` | Notes |
|---|---|---|
| character | false | keyword-triggered; recursion scan on so relations chain |
| location | false | ancestor names as keys, `A :: B :: C` labels (Multihog's hierarchy trick) |
| item | false | lower `order` — least likely to matter |
| faction | false | |
| event | false | dated; never merged with other events (they must trigger independently) |
| **roster** | **true** | §12 |

All overridable per kind in settings, and per entry at approval time.

---

## 9. Triggering

MessageSummarize's event layer, near-verbatim — it's the most battle-tested part of any of the three:

| ST event | Action |
|---|---|
| `CHARACTER_MESSAGE_RENDERED` (via `eventSource.makeLast`) | extraction pass |
| `USER_MESSAGE_RENDERED` | extraction pass if user messages included |
| `MESSAGE_EDITED` | **re-run inclusion first**, then re-extract if it passes — a skip marker is not exempt (a one-liner edited into three paragraphs must not stay `skipped: "too_short"` forever; keying re-extraction on "had a record," as MessageSummarize does, would freeze it) |
| `MESSAGE_SWIPED` | clear record on *new* swipe; refresh |
| `MESSAGE_DELETED` | recompute candidacy |
| `CHAT_CHANGED` | load ledger, rebuild derived state |
| `GENERATION_STARTED` | optional pre-generation mode |
| `GENERATION_STOPPED` | set `just_aborted` |

Guards carried over, each earned by someone else's bug report:

- **Per-chat mode first** — `mode !== "on"` short-circuits every handler before any other guard runs (§7.7). One journal record (`guard_blocked: chat_mode`), nothing else.
- `just_opened` — 1000 ms timeout after `CHAT_CHANGED`, so opening a chat doesn't fire a pass.
- `just_aborted` — don't extract from a stream the user killed.
- Streaming in progress — skip.
- Group-chat double-fire — `Generate()` runs twice in groups and the first has `type === undefined`; skip only when `groupId` is set.
- Swipe vs. continue vs. new — disambiguated by `last_message_swiped` / `last_message` index bookkeeping.

**Cadence:** extraction runs per eligible message (bounded by inclusion criteria and batch size). Candidacy is cheap and runs after each extraction batch. From Multihog, a `runEvery` throttle on *proposal generation* so the inbox fills in bursts rather than one item at a time — with their denylist detail: swipes and regenerates must not advance the counter.

**Pre-generation mode** (Multihog and MessageSummarize both offer it): optionally run before the reply so a just-approved entry is live for the very next turn. Off by default; it adds latency to every send.

---

## 10. Swipes, edits, and deletions

P3 gives us most of this for free, but the durable store needs more than per-message state does.

| Event | Layer 1 | Layer 2 | Layer 3 |
|---|---|---|---|
| **Swipe (new)** | record cleared; swipe blob preserved under old `swipe_id` | pending proposals whose *only* evidence was that swipe → `withdrawn` | untouched |
| **Swipe (back)** | record restored from `swipe_info` | withdrawn proposals citing it → `pending` again | untouched |
| **Edit** | re-extract if a record existed | candidacy recomputes; stale pending proposals `superseded` | untouched |
| **Delete** | dies with the message | evidence entries pruned; proposals with zero remaining evidence `withdrawn` | untouched |

**Committed entries follow the strength of the claim behind them** — which is why Stage 3 distinguishes `approved` from `auto-approved`:

| Committed how | Evidence invalidated (swipe / rewrite / delete) | Rationale |
|---|---|---|
| `approved` (human) | **Entry stays.** File an inbox notice: *"Bram was approved from a message that's since been rewritten — re-check?"* | Silently un-writing a human decision is worse than a slightly stale entry |
| `auto-approved` (policy) | **Re-evaluate, then revert if disqualified** — see below | Nobody blessed it; the policy just didn't object. Reverting costs nothing and forfeits nothing |

"Source message" is deliberately not the trigger — a proposal can cite evidence in several messages, and losing one of three shouldn't behave like losing the only one. The precise rule for auto-approved commits:

> When any cited evidence is invalidated, **re-run candidacy over the surviving evidence.** Still qualifies (e.g. two of three messages stand, `minEvidence: 2`) → the entry stays, evidence list pruned. No longer qualifies → auto-revert, per-item.

The same recomputation Stage 2 always does — invalidation just triggers it early for the affected entities.

The `auto-approved` row is Multihog's rule (`rpgRouterRunId` stamping, automatic rollback on swipe) applied where it actually fits — to writes no human vouched for. The `approved` row is where we diverge from them, and we can only afford to because someone said yes. Getting this backwards in either direction is a real bug: auto-reverting human decisions is infuriating, and leaving policy-written entries behind abandoned swipes is how the world silently fills with things that never happened.

`hash` earns its place here: on `CHAT_CHANGED` we can spot-check that observation hashes still match their messages, catching drift from imports, external edits, or another extension rewriting history. MessageSummarize stores this and never reads it.

---

## 11. Entry lifecycle

### Core vs. chronicle

Multihog's split, adopted. An entry is:

```
[CORE]
Appearance: ...
Role: ...
[/CORE]
[Day 3, evening] Agreed to shelter the party after the bridge collapse.
[Day 5, morning] Refused to name the Ashvale contact.
```

`core` is stable identity, edited only through targeted field ops. `chronicle` appends, one timestamped fact per line — line-oriented because that's what makes line-level dedup work.

**Protection is mechanical, not prompted.** On any rewrite, splice the original `[CORE]` back in verbatim (Multihog's `protectCoreBlock`, `router.js:3299`). Their prompt tells the model *"the system programmatically overwrites any modifications to the CORE block, so editing it is useless"* — which is the right way to state a code-enforced invariant to a model.

### Append dedup

Before appending a chronicle line, drop lines already present (Multihog's `deduplicateContent`, `router.js:3278`: normalize, strip timestamp prefix, skip fragments under 15 chars). Cheap defense against re-recording the same fact from overlapping evidence.

### Compaction

Entries grow without bound — the lifecycle stage WREC and MessageSummarize both ignore entirely. Multihog's answer, adopted with one change:

- Flag entries over a token threshold (default ~300).
- Score intra-entry redundancy with bigram-Jaccard over line pairs — **in code**, then hand the model the annotation rather than asking it to find duplicates.
- Ask a cheap model to compress to 30–60%, preserving every unique fact and at least one time anchor.
- Never merge across kinds; never merge distinct events "to reduce fragmentation" (they must keep triggering on their own keywords).

**The change:** compaction results go through the inbox as `compact` proposals with a visible diff, rather than being written directly. Nothing verifies that a compressed entry kept its facts — Multihog's prompt asks nicely and hopes. A diff in front of a human is the only verification available, and we already have the mechanism.

---

## 12. Injections

Two things go into the narrator's context:

1. **The entries themselves** — via ST's native World Info engine. Keyword activation is the whole point of using lorebooks; we don't reimplement it.

   Which requires saying **how the books become active for a chat at all** — a gap §7.7's `off` mode forced into the open. The world's books are activated *per chat*, on `CHAT_CHANGED`, for bound chats whose mode isn't `off` (Multihog's `campaignBooks` auto-activate pattern); switching to `off` deactivates them, and unbound chats never see them. Books are never added to the user's global World Info selection — that would leak one world into every chat, shared-world fragmentation in reverse.

   ST's manifest **lifecycle hooks** (`hooks: { disable, delete, update, ... }` — a capability none of the three researched extensions used) close the loop at the extension level: `disable` deactivates our books everywhere, so a disabled extension doesn't leave orphaned injections; `delete` additionally offers ledger export before teardown. Hooks run with a 5-second timeout, so heavy cleanup must be a deactivation flip, not a data migration.

2. **A roster** — one `constant: true` entry in `{prefix}_World`, regenerated deterministically from the registry:

   > **Known to this world:** Bram Aldercott (innkeeper, Thornwick) · Sister Maelle (Ashvale) · The Gilded Anvil (tavern) · …

   Compact, names and one-phrase tags only. This is specific to the openworld problem: a card whose job is *generating* NPCs will happily invent a second innkeeper for the same tavern. The roster is what stops that. It's the one component here with no precedent in the three extensions, and it may be the highest-value-per-line piece of the design.

   Three rules the roster must follow:

   - **Promoted entities only.** Candidates haven't been approved; putting their names in the narrator's context would inject entities the user never signed off on — the gating philosophy, bypassed through a side door. An unapproved candidate reaches the narrator only one way: by getting approved.
   - **The tag is `registry.blurb`** (§4.2), seeded at proposal time from `core.Role` and editable at approval like everything else. Without a stored source the roster would have to parse entry content, which is projection output — derived data feeding derived data.
   - **Regeneration is debounced**, not per-approval. A `constant` entry at a fixed position is the most cache-hostile write pattern available — the cache-churn note below covers keyword-triggered entries, not this. Rewrite the roster once per approval *session* (inbox close, or N seconds after the last approval), not once per click.

**Not in v1:** a `generate_interceptor` to prune messages already captured by entries. MessageSummarize demonstrates the technique and it's tempting, but that hook is contended — MessageSummarize and Multihog both declare one, and Multihog's README documents a real incompatibility with WTracker over exactly this. Adding a third claimant to a user's stack is a compatibility problem, not a feature. Revisit once the core works.

**Cache churn:** every committed entry changes the World Info block and invalidates the provider's prompt cache — the problem MessageSummarize solves with a frozen injection threshold. Human-gated approval already makes our writes bursty and infrequent, so this is much less acute. Worth measuring before engineering around.

---

## 13. Failure handling and observability

The three-layer split makes every failure in this design *recoverable in principle* — Layer 3 re-folds from Layer 2, Layer 1 re-extracts from the chat. This section turns "in principle" into procedures. Two mechanisms cover almost everything: an **error state in Layer 1 with a retry budget**, and a **reconcile pass** as the standard repair for Layers 2↔3. §13.7 covers the instrumentation that makes any of it debuggable.

### 13.1 Extraction failure — the poison-message trap

P2's derive-the-work-list scan retries anything without a record. A message whose extraction *always* fails — a provider content filter, pathological length, a serialization edge case — therefore gets retried on every scan, forever, spending money each time. This is the one place where P2's "nothing can desynchronize" property turns hostile, so failure must be a **recorded state**, exactly as MessageSummarize's `error` field is:

```js
{ v: 1, owMsgId: "m_8fk2x", hash: "…",
  error: { message: "429 rate limited", kind: "transient", attempts: 2, lastAt: 1753900000000 } }
```

- **`transient`** (network, 429, timeout, empty response): eligible for retry with exponential backoff on `lastAt`, up to `retryBudget: 3` attempts. Budget exhausted → flips to `permanent`.
- **`permanent`** (content filter, schema validation failed after the full native→JSON→XML ladder, budget exhausted): the scan treats it like `skipped` — **never auto-retried**. Shown under the message with a manual retry button that resets the record; editing the message also clears it (the content changed, so the verdict is stale).
- A failed *packed* call already degrades to K=1 (§5); this state is where the K=1 failures land.

### 13.2 Commit ordering and the reconcile pass

Commit is multi-write — N book writes plus a ledger save — and any step can fail, leaving a proposal marked approved with no entry, or an entry with no approving record. Two rules:

**Write order: ledger first, books second.** The ledger records *intent* (proposal decided, `projHash` expected); book writes follow. Under this order, every divergence has the same shape — the ledger is ahead of the books — and one mechanism repairs it:

**Reconcile pass** (deterministic, no LLM): for each registry entity with an `entryRef`, load the book, compare content hash against `projHash`.
- Entry missing (failed write, user deleted the entry or the whole book) → **re-fold and rewrite**.
- Hash mismatch → **external edit**; capture per §5 Stage 4.
- Entry exists with no registry claim, inside our namespace → surface as an orphan in the registry UI (import or delete — user's call; it may be a hand-created entry we should adopt).

Runs: on `CHAT_CHANGED` (cheap — hash comparisons, no LLM), after any commit that reported a write error, and manually from settings. This single pass is the answer to failed commits, hand-deleted books, and drift alike — it's what "Layer 3 is disposable" looks like as a procedure.

### 13.3 Ledger durability

The ledger is the **one non-derivable layer**; a silently failed save loses human decisions. Ledger saves go through localforage (§7.2), whose `setItem` rejects on quota — so every save is awaited and checked (WREC's `saveMainSession` result-object pattern; MessageSummarize toasts the same failure), and failure raises a persistent warning, not a transient toast — approving more proposals while saves are failing digs the hole deeper, so the inbox banner-warns until a save succeeds. The world export bundle (§7.2) doubles as backup; the settings UI nudges toward exporting after every N approvals (default 50).

### 13.4 Dangling bindings

A chat bound to a `worldId` with no ledger (settings restored from an old backup, world deleted from another chat): treat the chat as **unbound and say so** — banner offering re-mint or import-from-bundle. Never silently mint a replacement world under the old ID; the user's lorebooks for that prefix may still exist on disk, and a fresh empty ledger would immediately reconcile-adopt them as orphans at best, clobber them at worst. Unbound-with-books-present is exactly the import case.

### 13.5 Mid-flight chat switches

An in-flight extraction can complete after `CHAT_CHANGED`, holding a result for a message in a chat that is no longer open. Writing to the stale chat object is lost work at best. Rules: `CHAT_CHANGED` calls the queue's `stop()` (drain-and-resolve, per MessageSummarize — nothing hangs); any result that does arrive late is written only if its `owMsgId` resolves in the *current* chat, else dropped. Dropping is safe by construction — the message still has no record, so the scan re-queues it when its chat reopens.

### 13.6 What the user sees

One policy, one surface:

| Failure | Surface |
|---|---|
| Transient (retry pending) | step stream / console only |
| Permanent extraction failure | inline under the message, with retry button |
| Ledger save failing | persistent inbox banner until a save succeeds |
| Reconcile found divergence | inbox notice per entity (external-edit proposals are this already) |
| Backfill errors | the run's own progress UI; summary on completion |

The inbox is already the place the user reviews system-initiated events; failures that need a decision go there too. Nothing user-actionable dies in the console.

### 13.7 Debug instrumentation

Built for two consumers: the user watching live, and a coding agent debugging from a dump. Both need the same thing — **decisions recorded with their reasons**, not just outcomes.

**The decision journal** is the backbone — Multihog's `recordSchedulerEvent` pattern (`swipe-scheduler-debug.js`), which exists because the #1 debugging question in an event-driven extension is *"why didn't it fire?"*, and that's unanswerable from console scrollback after the fact. A capped ring buffer (default 500 events, persisted per chat in `chat_metadata`) records every pipeline decision **including the negative ones**:

```js
{ at, seq, event: "extraction_skipped", data: { owMsgId, reason: "below_minLength", tokens: 31 } }
{ at, seq, event: "guard_blocked",      data: { guard: "just_opened", stEvent: "char_message" } }
{ at, seq, event: "candidacy_held",     data: { entityId, rule: "minEvidence", have: 1, need: 2 } }
{ at, seq, event: "identity_resolved",  data: { name: "Bram", band: 3, matched: "e_x7q9k", score: 1.0 } }
{ at, seq, event: "commit_applied",     data: { pid, entityId, book: "Thornwick_Characters", uid: 12 } }
```

The rule: **no silent no-ops.** Every skip, hold, guard rejection, suppression, and fallback logs its reason. The journal is cheap (plain objects, ring-buffered) and always on — it's `debugMode` that gates *console* verbosity, not journaling. When something misbehaves, the answer is already recorded; nobody has to reproduce the bug with logging enabled this time.

**Console logging** — MessageSummarize's shape: a namespaced logger (`[OpenWorld]` prefix), `log/debug/error` levels, `debugMode` setting gating the debug level. Off by default.

**Live step stream** — Multihog's `broadcastStep` CustomEvents driving a terminal-style panel (thought / action / result / error per pipeline stage). This is the user-facing view of the journal; same events, rendered live.

**The dump command** — `/ow-dump` writes a single JSON bundle: extension version + settings (secrets stripped), the bound world's ledger, per-message Layer 1 states for the current chat (entity names and error states — prose content elided by default, `full=true` to include it, since dumps get pasted into bug reports and chats are private), the decision journal, and the last reconcile report. This is the artifact you hand to a coding agent — or the agent reads itself — instead of describing symptoms from memory. `/ow-journal 50` prints the recent tail inline for quick checks.

**Debug Menu registration** — ST's `registerFunctionTool` cousin for diagnostics, `registerDebugFunction()`, exposes maintenance actions in the native Debug Menu: run reconcile, dump journal, force candidacy, clear a message's error state. Costs a few lines and puts recovery tools where ST users already look for them.

**The explain helper** — because candidacy and identity are deterministic, "why isn't Bram promoted yet?" has a computable answer. `/ow-why <name>` resolves the name through the §6 ladder and replays the §5 Stage 2 rules against current state, reporting which rule holds it back (*"evidence 1/2 — mentioned only in m_8fk2x"*, *"suppressed: rejected 3 mentions ago, cooldown 5"*). This is the single highest-leverage testing tool in the design: it converts every "it's not doing anything" report into a specific, checkable rule evaluation — and it costs almost nothing because the reducers are pure functions we can call with a flag.

| Component | Source | What specifically |
|---|---|---|
| Event layer + guard flags | MessageSummarize | `makeLast`, `just_opened`, group double-fire, swipe/continue disambiguation |
| Derive work-list, no cursor | MessageSummarize | backward scan for missing records |
| Per-message state + swipe mirror | MessageSummarize | `message.extra` + `swipe_info` clone |
| LLM-as-transform, code-as-aggregator | MessageSummarize | the whole thesis |
| Op-list payload shape | WREC | op-type-keyed arrays beat discriminated unions for LLM reliability |
| Structured-output ladder | WREC | native → JSON → XML, one Zod validation point |
| Connection-profile indirection | all three | cheap extraction model, separate from RP model |
| Versioned settings migration | WREC | `from`/`to` chain, `isDefault` checks |
| Keyring / bounded context | Multihog | index by default, full content on demand |
| Namespace sandbox | Multihog | `bookBelongsToPrefix`, enforced at every access point |
| `[CORE]` protection | Multihog | `protectCoreBlock` splice-back |
| Append dedup | Multihog | `deduplicateContent` |
| Bloat scoring + compaction | Multihog | bigram-Jaccard redundancy pairs |
| Live step stream | Multihog | `broadcastStep` CustomEvents |
| Decision journal | Multihog | `recordSchedulerEvent` ring buffer — negatives logged, always on |
| Debug logger + `debugMode` gate | MessageSummarize | namespaced `log/debug/error`, console verbosity opt-in |
| Location hierarchy in labels | Multihog | `A :: B :: C` with ancestors as keys |
| Per-item revert | **new** | Multihog's is per-pass |
| Inbox / proposal queue | **new** | nobody has one |
| Roster injection | **new** | specific to openworld generation |
| Three-layer projection | **new** | generalizes MessageSummarize's thesis to a durable store |

---

## 15. Open questions — decisions needed

### 15.1 World scope — ✅ resolved, see §7

Both cases are supported by a per-chat **binding** to a per-world **ledger**; no mode switch. Remaining sub-decisions, none blocking:

- Default for new chats — proposed: new world per chat (§7.4).
- Whether "Ask" is worth building in v1 or a later nicety.
- Verify in M0 that ST's branch operation copies `chat_metadata` (§7.1); if not, add parent-chat detection.

### 15.2 Extraction cost — ✅ resolved: per message, with two-axis batching

Per-message keeps P3 intact. Cost control is split (§5 Stage 1):

- **Trigger threshold** (MessageSummarize's `batch_size` — saves no tokens, reduces churn): live only, default 2.
- **Request packing** (K messages per call — the axis that actually cuts cost): live 1, backfill 5. Requires per-message attribution in the response, with K=1 fallback on failure.
- **`maxLookback`** bounds the automatic pass; deeper is an explicit **Backfill** with an up-front estimate, progress, and stop.

Open: measure whether provider prefix caching makes packing redundant on the live path. If caching is warm and cheap, `packSize` stays 1 everywhere except backfill.

### 15.3 Gating vs. optimistic commit — ✅ resolved: auto-approve as opt-in, default off

Policy block in §5 Stage 3. Two things it forced:

- Auto-approved items are **filed in the inbox, not skipped** — the audit trail is the whole advantage over Multihog.
- Swipe handling now keys on **who approved** (§10), not just approved-vs-pending. Human decisions survive an abandoned swipe; policy-written entries are auto-reverted.
- `merge` and `compact` are never auto-approved: identity errors are expensive, and nothing verifies a compression preserved its facts.

### 15.4 Book granularity — ✅ resolved: per-kind books

`_Characters`, `_Locations`, `_Items`, `_Factions`, `_Events`, `_World`. Created lazily on first commit of that kind. Note that `BOOK_FOR[kind]` becomes load-bearing for `entryRef` resolution (§8) and must be versioned.

### 15.5 Cooperative cards — ✅ resolved: both, with uncooperative as the baseline

Extraction assumes nothing about the card. Structured hints are an optional fast path (§5 Stage 1b), potentially emitted by a companion scenario-card generator.

Sub-decisions still open, none blocking:

- **Publish the hint grammar early, implement the parser late.** The contract is what the card generator needs in order to be updated in parallel; the parser itself is a small, late milestone. Getting the grammar wrong after cards exist in the wild is the expensive mistake.
- Whether the card generator ships as a separate tool, a bundled preset, or just documentation.
- Whether cooperative cards carry a marker in their card data via ST's `writeExtensionField()` (V2-spec extension fields) — e.g. `extensions.openworld = { hints: "1" }` — so the extension can detect a cooperative card and its grammar version instead of inferring from prose.
- Whether to attempt stable entity tags (the §6-collapsing stretch goal) or restrict hints to `kind` + aliases, which is the reliably obtainable part.

---

## 16. Build order

Each milestone is independently useful and independently abandonable.

- **M0 — Skeleton.** Manifest, settings with migration chain, namespace sandbox, ledger read/write, registry. **The decision journal, logger, and `/ow-dump` land here** (§13.7) — instrumentation is only useful if it predates the bugs, and M1's event layer is undebuggable without the journal's guard-rejection records. The per-chat mode toggle and book activation (§7.7, §12) also land here — they're pure metadata and gate everything after. A manual "add entity" button proving the write path and WI field control end to end. *No LLM.*
- **M1 — Extraction.** Event layer with all guards, inclusion criteria, per-message records, swipe mirroring, the extraction queue (worker pool, dedup, stop), and extraction shown under each message (MessageSummarize's display). Still no proposals — just watch it observe correctly for a few sessions, *reading the journal, not just the chat*.
- **M1.5 — Backfill + packing.** Request packing with per-message attribution and K=1 fallback, then backfill on top of it: estimate, progress, stop, newest-first, candidacy suppressed until done. (Nothing *consumes* backfill until M2 exists — it sits here because it's pure Stage-1 machinery, but it can land in either order; the "usable on pre-existing chats" milestone is really M1.5 + M2 together.)
- **M2 — Candidacy + inbox.** The reducer, the panel, approve/reject/edit, commit and per-item revert — plus `/ow-why` (§13.7), which is the same reducer called with an explain flag and should be built *with* it, not after. **This is the first genuinely useful build.**
- **M3 — Identity.** The resolution ladder, merge proposals, alias accumulation.
- **M4 — Updates + roster.** Chronicle appends with dedup, `[CORE]` protection, the constant roster entry.
- **M5 — Compaction.** Bloat detection, compact proposals with diffs.
- **M6 — Hints.** Parser, display-strip regex, prompt seeding (§5 Stage 1b). Small, once the grammar is fixed.
- **M7 — Optional.** Per-entry revise chat (WREC's best UI idea), batched LLM tie-break for ambiguous identity, `generate_interceptor` pruning.

**Off the critical path, but do it at M0/M1:** freeze the hint grammar. It's a contract between the extension and a separately-shipped card generator, so it needs to exist long before M6 in order for cards to be updated in parallel — and changing it after cards are in the wild is the expensive kind of mistake. Writing the spec costs an hour; the parser can wait.

M1 is where to spend evaluation effort: if extraction quality is poor, everything above it is wasted, and the eval corpus must be **uncooperative** prose so hints never become a crutch. The WREC report notes a cheap way to test the hypothesis before writing anything — `/world-info-recommender-run` bound to a Quick Reply gives a crude always-on promoter today, and tells us whether a Flash-tier model extracts this setting's entities well enough to be worth the plumbing.

---

## 17. Risks

| Risk | Mitigation |
|---|---|
| Inbox floods; user stops reading it | Candidacy thresholds are config; `maxInbox` cap; batch reject; measure in M2 |
| Extraction quality too low to be useful | Validate in M1 (or before, via the `/wir-run` probe) — cheapest possible failure. The rolling window + known-entity index (§5 Stage 1) is the specific defense against the "a person / someone" failure MessageSummarize documents |
| User hand-edits an entry; a later re-fold erases it | `projHash` mismatch detection → captured as an `external-edit` proposal, folded like any other (§5 Stage 4) |
| Backfill cost surprises the user | Up-front estimate before the run; stop at any time; partial backfill is a valid end state (§5) |
| Packed extraction mis-attributes facts to the wrong message | Index-labeled inputs, validate returned indices, absent ≠ empty, K=1 fallback on failure (§5) |
| Identity resolution produces duplicate entities | Merge proposals make this recoverable rather than corrupting; registry remembers |
| Lorebook bloat degrades narrator context | M5 compaction; WI token budgets are per-book |
| Interceptor / extension conflicts | Don't claim `generate_interceptor` in v1 |
| ST API drift | All three extensions pin minimum ST versions and track upstream PRs; expect the same |
| Ledger corruption | Layer 3 is rebuildable from Layer 2; Layer 2 is small and JSON — snapshot on migration |
