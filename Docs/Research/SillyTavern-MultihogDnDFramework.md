# Research: SillyTavern-MultihogDnDFramework — the Lorebook Agent

**Source:** https://github.com/MultihogAurelius/SillyTavern-MultihogDnDFramework
**Commit reviewed:** `8004533`
**Version:** 6.2.52 · author "Disgusting Fatbody" (GitHub: MultihogAurelius)
**Reviewed:** 2026-07-27

Scoped deliberately to the **Lorebook Agent (LA)** — the subsystem relevant to us. The framework is ~57k lines across state tracking, dice, combat, quests, portraits, themes, and cartridges; those are noted only where they touch LA. LA lives almost entirely in `router.js` (4,900 lines), with scheduling in `narrative-hooks.js`.

---

## 1. TL;DR

This is the closest prior art to what we're building, and the most important finding is that **it is a real agent, not a one-shot extractor.** LA runs a ReAct tool loop (`grep_lore` → `inspect_book` → `read_entry` → `commit`) over native SillyTavern lorebooks, on a cadence, with a token budget, an undo stack, and swipe-aware rollback.

Four things worth taking:

1. **The keyring attention model.** Active entries show full content; inactive entries show *label + keywords only*. The agent must spend an `activate` to see a body. This is how it manages a large world in a small context, and it's a much better answer than WREC's "dump every entry into the prompt."
2. **Namespace sandboxing as a safety boundary.** LA can only touch books matching `{prefix}_*` where prefix derives from the chat ID. Everything else in the user's lorebook library is invisible to it — enforced in code, not prompting. Given we're proposing autonomous writes, this is the pattern that makes that socially acceptable.
3. **Snapshot / rollback / redo, including automatic rollback on swipe.** Every pass snapshots the affected books; if the user swipes away from the message that triggered a pass, the pass is *automatically undone* and the cadence counter re-primed. This is the missing piece from the MessageSummarize report — that extension handles swipes for per-message state, but nobody else handles "the LLM already wrote to a shared durable store based on a message that no longer exists."
4. **Bloat is treated as a first-class lifecycle problem.** A separate Cleanup mode flags entries over a token threshold, scores intra-entry redundancy with Jaccard bigram similarity, and asks the model to compress or consolidate. Auto-triggered every N passes.

Relative to your inbox idea: **Multihog deliberately chose the opposite trade** — commit immediately, review after, undo if wrong. Section 8 argues that's worth knowing but not worth copying, and that the two models are closer than they look.

---

## 2. Where LA sits in the framework

The framework has four pillars: the System Prompt (GM brain), Hybrid RNG (dice), the State Tracker (mechanical accountant — HP, inventory, time), and the **Lorebook Agent** (narrative librarian). World Progression is built on top of LA.

The division of labor is the interesting part, and it maps onto our problem:

- **State Tracker** handles *mechanical* state — a rolling `STATE MEMO` re-injected each turn, holding HP/inventory/time/combat.
- **Lorebook Agent** handles *narrative* state — durable, keyword-triggered entries for NPCs, locations, factions, quests, events.

Both use a separate cheap model via connection profile (docs recommend a Flash-Lite tier for both). Both run after the reply. The docs are explicit that LA is meant to pair with a summarizer — the summarizer keeps a rough arc, LA fills in "microscopic records."

---

## 3. The keyring attention model ⭐

`buildKeyringText` (`router.js:307`) and `updateActiveEntries` (`router.js:395`).

Native ST lorebooks are the database. Entries default to inactive. The agent sees:

| Pool | What the agent sees |
|---|---|
| **NEWLY ACTIVATED THIS TURN** | Full content — entries whose keywords appeared in the latest narrator output |
| **ACTIVE MEMORY** | Full content — `ID: Book::UID` + body |
| **ARCHIVE INDEX** (the "keyring") | `[ARCHIVE] Label: X \| Keys: [a, b, c]` — **label and keywords only** |

To read an archived entry the agent must `activate` it (visible next turn) or call `read_entry` / `grep_lore` within the current loop.

There's a hard budget — `routerMaxActivations`, default 8 — and crucially **nothing is evicted automatically**. Instead the context carries a computed budget line, and on overflow an explicit instruction (`router.js:514`):

> `BUDGET VIOLATION: 11 entries active, limit is 8. You MUST deactivate at least 3 entries before this pass ends. Eliminate the narratively least relevant entries first. Justify each deactivation.`

So attention management is delegated to the model but *bounded and audited* by code. This is a genuinely good answer to a problem WREC has no answer to at all: how do you keep the agent's working context bounded as the world grows past a few dozen entries?

**For us:** an inbox-based system needs the same thing. When the promoter asks "does this entity already exist?", it can't afford to send 400 entries. Label+keys for everything, full content on demand, is the right shape.

---

## 4. Namespace sandboxing ⭐

`bookBelongsToPrefix` (`router.js:178`), `isSkeletonBookName` (`router.js:36`).

The campaign prefix derives from the chat ID (user-overridable). Books are `{prefix}_NPCs`, `_Locations`, `_Factions`, `_Quests`, `_Events`, `_World`, `_Skeleton`. LA is **structurally blind** to anything else:

- `fetchRouterArchiveBooks` filters to in-scope books before loading.
- `grepLoreInBooks` and `inspect_book` skip out-of-scope and skeleton books.
- `read_entry` on a skeleton ID returns *"World Skeleton entries are not accessible to the Lorebook Agent."*
- `stripSkeletonFromRouterPools` scrubs any skeleton ID that leaks into the active pools.
- Rollback refuses to run its delete-new-books step without a prefix, with an explicit comment that scanning "all" books would let it delete the user's entire library.

The prefix matcher is deliberately strict: a suffix may not contain underscores, so `Assistant` doesn't match `Assistant_2026_05_13_NPCs`. The docs state the blindness is by design, and that managing an existing book requires explicitly registering it under the naming convention.

**For us:** this is the pattern that makes autonomous writes defensible. Whatever we build should be unable to touch a user's hand-curated lorebooks unless they opt in by name. Enforce it in code, not in the prompt.

---

## 5. How a pass runs

### 5.1 Scheduling

`onGenerationEnded` in `narrative-hooks.js:2352`:

- **Run-every throttle** — `routerRunEvery` (default 3). A counter increments per qualifying generation; at threshold it resets to 0 and fires.
- **Denylist, not allowlist** — swipes and regenerates don't advance the counter. The comment explains why: a fresh send may report its type as `'normal'`, `''`, or `undefined` depending on entry path, but swipes/regens are *always* explicitly typed. Same class of trap as MessageSummarize's group-chat double-fire.
- Only fires when the latest assistant message is from `{{char}}`; `/sendas` announcements don't trigger it (`/sendas` doesn't emit `GENERATION_ENDED` at all).
- Keyword-triggered IDs **accumulate across throttled turns** (`_pendingKeywordTriggered`) and are all handed to the pass when it finally fires — so throttling doesn't lose activations.
- A `routerWatermarkBaselinePending` flag makes the first eligible run baseline the watermark and return without doing work.

### 5.2 Lookback — a real watermark

Unlike MessageSummarize (which derives its work-list by scanning), LA uses an explicit **chat-length watermark**, `routerLastRunChatLength`. Three modes (`router.js:444`):

1. **Since last run** (recommended default) — from the watermark to the end.
2. **Since last user** — from the last user message.
3. **Fixed count** — last N *user turns*.

The code notes why these differ: the watermark counts every array slot including tool-call messages, whereas fixed lookback counts user turns, since tool calls inflate raw slot counts.

Staleness handling is minimal but present: if `lastLen > chat.length` the watermark resets to 0. The heavier machinery for keeping it honest is the swipe rollback (§6).

### 5.3 The ReAct loop

`runRouterPass` (`router.js:325`), agent mode. Tools:

| Tool | Purpose |
|---|---|
| `grep_lore({query})` | Substring search over in-scope book content and labels |
| `inspect_book({book_name})` | List labels + UIDs in one book |
| `read_entry({uid})` | Full content of `Book::UID` |
| `commit({...})` | Write everything and finish — "the ONLY way to persist data" |

Loop runs to `routerMaxTurns` (default 5); `commit` always breaks. Each turn appends the assistant message (with `tool_calls`) and a `role: 'tool'` observation.

**`commit` is a batched operation list** with these arrays: `record`, `update`, `rewrite`, `consolidate`, `rename`, `activate`, `deactivate`, `delete_ids`, `core`, `appearance`, and optionally `rel`. Note this is the same shape WREC's global-revise schema arrived at independently — op-type-keyed arrays rather than a discriminated union — but far richer, and **keyed on `Book::UID`** rather than WREC's name-string matching. `resolveLoreEntryId` (`router.js:73`) accepts a plain label as a fallback and resolves it to a UID.

The `record` schema's description is doing heavy lifting against duplication:

> Creates a BRAND-NEW entry only. Never use this for a name that already appears in ACTIVE MEMORY, NEWLY ACTIVATED THIS TURN, or the ARCHIVE INDEX — that would duplicate their `[CORE]` block.

`category` is an enum built dynamically from the user's enabled modules, and it determines which book the entry is routed to.

### 5.4 Two modes, and a third path

- **Agent mode** — the tool loop above.
- **Basic mode** — one-shot, tag-based: `[[NPC: Name | [CORE]...[/CORE] | keywords]]`, `[[UPDATE_CORE: Name | Field | text]]`, `[[ACTIVATE: Name]]`, `[[DEACTIVATE:]]`, `[[DELETE:]]`. Parsed by `parseBasicTags` (`router.js:2429`). No tool calling required.
- **Text-format fallback** — `usesNativeTools` is true only for direct `openai`/`ollama` connections (`router.js:1234`). For ST connection profiles the code assumes tools may not forward correctly, so it swaps in an `Action: toolname({...})` text protocol parsed by `parseTextAction` (`router.js:196`), which tolerates markdown-mangled labels (`**Action:**`, `### Action`, etc.) and does balanced-paren extraction.

The retry logic distinguishes two failure modes (`router.js:1354`): empty content (incomplete API response — retry with unchanged history) vs. content with no parseable action (nudge with *"Please output your Action now"*). Neither is charged against the turn budget. That's a level of defensive engineering worth remembering — this is what running a tool loop against arbitrary user-chosen models actually costs.

---

## 6. Snapshot, rollback, and swipe-awareness ⭐

The part with no equivalent in either previously-reviewed extension.

**Before every pass** (`router.js:363`) it snapshots: `activeRouterKeys`, `activeWorldKeys`, the watermark, a deep clone of **every in-scope book**, and a generated `runId`. Pushed onto `routerHistory`, capped at 5.

**After a successful pass** (`router.js:1464`) it stamps the *triggering assistant message*:

```js
msg.extra.rpgRouterRunId              = snapshotRunId;
msg.extra.rpgRouterRanForSwipe        = msg.swipe_id ?? 0;
msg.extra.rpgRouterPrePassWatermark   = preWm;
msg.extra.rpgRouterPostPassWatermark  = postWm;
```

**On swipe** (`narrative-hooks.js:1540`): if the user swipes away from a message that triggered a pass, and that pass is still the most recent in history (matched by `runId`), it calls `rollbackRouterPass` — restoring every book from the snapshot, deleting books created during the pass, restoring the watermark — then **re-primes the cadence counter to `runEvery - 1`** so the next generation immediately re-runs the agent on the new swipe.

`rollbackRouterPass` (`router.js:2272`) writes through `/api/worldinfo/edit` and `/api/worldinfo/delete` directly, with a fallback to clearing entries if the delete endpoint is unavailable. `reapplyRouterPass` provides redo, and the UI shows `[ LIVE ]` or `[ -N ]` with back/forward buttons (`src/ui/panel/panel-agent-activity.js`).

**This is the answer to a problem we will definitely have.** MessageSummarize gets swipe-safety for free because its state lives on the message. Ours won't — a promoted lorebook entry is durable, shared, and outlives the message that caused it. Multihog's answer is: snapshot before, stamp the triggering message, roll back if that message is abandoned.

---

## 7. Entry lifecycle: `[CORE]` blocks, dedup, and cleanup

### 7.1 Protected `[CORE]` blocks

Entries separate **permanent identity** from **accumulating chronicle**. NPCs get a structured `[CORE]` block with configurable named sections (Appearance/Species, Personality, Brief Background, Habits/Behaviors by default); locations get a plain 1–2 sentence `[CORE]`; quests and events get no `[CORE]` at all, only timestamped lines.

`protectCoreBlock` (`router.js:3299`) enforces this **in code**: on any rewrite, the original `[CORE]` block is spliced back in verbatim, or prepended if the model dropped it. The cleanup prompt tells the model as much — *"The system programmatically overwrites any modifications to the CORE block, so editing it is useless."*

Surgical field edits go through separate `core` / `appearance` ops rather than rewriting the entry.

The design insight: **an entry has a stable part and a growing part, and they need different write paths.** For an openworld agent this maps almost exactly — a character's description is stable; what they did last Tuesday accumulates.

### 7.2 Append-time dedup

`deduplicateContent` (`router.js:3278`) — on `update`, splits the delta into lines and drops any line already present in the existing content (case-insensitive, timestamp prefixes stripped, lines under 15 chars kept as-is). Cheap defense against the model echoing the whole entry back.

`cleanKeys` (`router.js:3266`) dedupes and **hard-caps keywords at 6** to prevent trigger bloat.

### 7.3 Cleanup mode

A separate pass (`router.js:541`) with its own prompts and a reduced toolset (`rewrite`, `consolidate`, `rename`):

- Flags entries over `routerCleanupTokenThreshold` (default 300 tokens, estimated at ~4 chars/token).
- Scores intra-entry redundancy with `countRedundantPairs` — **Jaccard similarity over word bigrams**, timestamps stripped, threshold 0.6 (`router.js:3325-3369`). Annotates each flagged entry with `⚠ N redundant line pairs` or `✓ low redundancy`. Computed in code, not asked of the LLM.
- Target: 30–60% of original token count.
- Guardrails in the prompt: never merge across categories, never merge distinct chronological events "to reduce fragmentation" (they must keep triggering on their own keywords), always retain at least one in-world time anchor, never write generic placeholder content like "Merged details."
- Requires `read_entry` before rewriting — *"Do NOT modify or merge any entry that you have not loaded and read."*
- **Auto-triggers** every `routerCleanupEvery` normal passes when bloated entries exist, queued via `setTimeout` so the current pass finishes cleanly first (`router.js:1509`).

This is the lifecycle stage WREC and MessageSummarize both ignore entirely. Anything that writes continuously to a lorebook will bloat it; someone has to garbage-collect.

---

## 8. On the inbox model — what Multihog chose instead

Multihog explicitly chose **commit-then-review** over **propose-then-approve**:

- The agent writes to real lorebooks on `commit`.
- `routerLog` keeps the last 50 passes with per-op ID lists and the model's stated `reason`.
- `routerHistory` keeps 5 full snapshots with undo/redo and a `[ LIVE ] / [ -N ]` indicator.
- A broadcast event stream (`rt_lore_agent_step` — thought / tool / result / finish) drives a live terminal view.
- Automatic rollback on swipe.

There's no approval queue anywhere. The user watches it work, and reverts if it misbehaves.

**Worth knowing, but I'd still recommend the inbox** — with two caveats drawn from this codebase.

The case for commit-then-review is that it's *cheap for the common case*: when the agent is right (most of the time), the user does nothing. An inbox taxes every suggestion with a click, including the correct ones. Multihog also gets something from committing immediately that a proposal queue doesn't: the entry is live for the *next* turn, so the world reacts to it right away. In a system where a promoted NPC should be available to the very next reply, that latency matters.

But the caveats cut the other way:

1. **Undo is only as good as its granularity.** `rollbackRouterPass` restores whole books to a snapshot — so undoing one bad entry from a pass that also made three good edits reverts all four. And history is capped at 5 passes; at `runEvery: 3` that's ~15 turns of undo. An inbox is naturally per-item.
2. **The two models converge if the inbox is asynchronous.** Nothing stops you from committing immediately *and* filing an inbox item — "I added Bram, review when you like" — with per-item revert. That gets Multihog's zero-latency and low-friction common case plus your per-item audit trail. The inbox becomes a review queue over committed changes rather than a gate in front of them.

Given the "rebuild the lorebook from stored extractions" property from the MessageSummarize report, option 2 looks strongest: commit optimistically, keep the per-item record, make revert cheap and per-entry rather than per-pass.

One more thing to steal regardless: the **live agent terminal**. `broadcastStep` fires a DOM CustomEvent for every thought, tool call, and observation. Watching an agent reason about your world is both good UX and the fastest possible debugging tool for prompt work.

---

## 9. Assorted details worth keeping

- **Keyword scanner with retroactive lookback** (`scanAssistantOutputForKeywords`, `router.js:2840`). Scans the new narrative for entry keywords; on a miss, also checks a recent-message window sized by the entry's own `depth` (or the book's `scan_depth`, default 4). Direct matches outrank history matches and are moved to the end of the activation set to protect them from eviction. Includes an explicit performance note: `updateWorldInfoList()` is *not* called here because a full disk re-index on every message send was causing multi-second latency — it caches per-chat book ownership in `chatStates[chatId].campaignBooks` instead. Worth remembering that lorebook discovery in ST is expensive.
- **`getWorldInfoNamesSafe`** (`router.js:253`) probes the frontend registry *and* two backend endpoints, because the frontend cache misses cloned or renamed books.
- **Location hierarchy in labels** — `"Khelt :: Rust-Lantern District :: The Guilded Anvil"`, with ancestor names included as keywords. A cheap way to get hierarchical places without a schema.
- **Player-character safeguard** — a whole prompt section forbidding an entry for the player, including inferred aliases, and requiring the literal `{{user}}` macro rather than the character's name.
- **Combat profile routing** — when the State Tracker's `[COMBAT]` block is live, it's injected as canonical mechanical truth with instructions to copy stats *verbatim* and never infer from GM prose. A nice pattern: when a more reliable structured source exists, tell the agent to transcribe rather than extract.
- **Format nit that generalizes** — "each timestamped event must start on its own line," with correct/wrong examples. Line-oriented content is what makes the line-level dedup in §7.2 work.
- Relationship values are injected as *current totals plus cap warnings*, so the agent calibrates delta magnitude but can't drift the totals (`router.js:411`).

---

## 10. Cautions

- **Enormous and tightly coupled.** ~57k lines; LA assumes the State Tracker's memo (`[TIME]`, `[COMBAT]`, `[QUESTS]`), the campaign prefix system, and the chat-state partition. Not extractable as a component — read it for patterns.
- **`grep_lore` is naive substring matching** over full content, returning 120-char excerpts. Fine at campaign scale; no ranking or fuzzy matching.
- **`estimateTokens` is chars/4**, not a real tokenizer. Adequate for thresholds, not for budgets.
- **Rollback history is 5 passes**, and snapshots deep-clone every in-scope book — memory grows with world size.
- **Cleanup can't be verified.** Nothing checks that a "compressed" entry retained the facts it claims to; the prompt asks nicely (*"Preserve every unique fact. When in doubt, keep it."*) and `protectCoreBlock` mechanically defends only `[CORE]`.
- **The framework declares `generate_interceptor: rpgTrackerInterceptor`** — so it contends with MessageSummarize for that hook, as flagged in the previous report.
- Does have a test suite (~25 vitest files), but none covering `router.js`.

---

## 11. Net additions to the design

Consolidating across all three reports, this one contributes:

| Pattern | Source | Why it matters |
|---|---|---|
| Keyring attention (label+keys, full content on demand) | `buildKeyringText` | The only reviewed answer to "world larger than context" |
| Namespace sandbox enforced in code | `bookBelongsToPrefix` | Makes autonomous writes defensible |
| Pre-pass snapshot + swipe-triggered rollback | `routerHistory`, `rpgRouterRunId` | Durable-store equivalent of MessageSummarize's swipe safety |
| Protected `[CORE]` vs. accumulating chronicle | `protectCoreBlock` | Stable and growing parts need different write paths |
| Bloat detection + scheduled cleanup | Jaccard bigram scoring | The lifecycle stage everyone else ignores |
| Budget violation as an explicit instruction | `overflowInstruction` | Delegate the judgment, bound it in code |
| Live agent step stream | `broadcastStep` | Best debugging affordance seen in any of the three |
| Text-protocol fallback + typed retries | `parseTextAction` | What tool loops actually cost against arbitrary models |

Still unsolved everywhere, and still ours to figure out:

1. **Salience** — your inbox sidesteps this, which remains the right call.
2. **Entity identity across mentions** — Multihog gets closest via `resolveLoreEntryId` label matching and the keyword scanner, but "the innkeeper" → "Bram" is still unhandled.
3. **Verified compression** — nothing checks that a consolidated entry kept its facts.
