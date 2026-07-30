# Research: SillyTavern-MessageSummarize (qvink_memory)

**Source:** https://github.com/qvink/SillyTavern-MessageSummarize
**Commit reviewed:** `81b3326`
**Extension version:** 1.3.29 (manifest) · internal name `qvink_memory`
**Author:** qvink
**Requires:** SillyTavern ≥ 1.14.0
**Reviewed:** 2026-07-27 (full source read)

File references are `index.js` line numbers in the MessageSummarize repo.

---

## 1. TL;DR for the OpenWorld Agent project

MessageSummarize summarizes **each message individually** and stores the result **on the message object itself**. Everything else — which summaries are in context, when to summarize, what gets evicted — is recomputed deterministically by plain code. The LLM is used only as a per-item transform; it never manages aggregate state.

That single architectural decision is the answer to the questions left open by the WREC report, and it's the thing to copy:

1. **There is no cursor, and that's the point.** I expected to find a `lastProcessedIndex` watermark. There isn't one. The work-list is *derived* every time by scanning backward for messages that lack a summary (`collect_messages_to_auto_summarize`, `index.js:4029`). Nothing can go stale, so swipes, edits, deletions, branches, and checkouts are robust essentially for free.
2. **`generate_interceptor` is the most valuable API discovery in either extension.** A manifest key (`manifest.json`) pointing at a global function that gets handed the chat array at generation time and can rewrite it. MessageSummarize uses it to *remove* summarized messages from the prompt. That's a supported, documented hook we can use.
3. **The frozen injection threshold is a prompt-cache trick worth stealing outright.** Injected memory normally changes every turn, busting the provider's cache. MessageSummarize freezes the injection boundary and only advances it when an explicit trigger fires (`get_injection_threshold`, `index.js:3663`). An auto-lorebook system has the identical problem — every promoted entry churns the World Info block.

Combined with WREC: WREC knows how to *write lorebook entries*; MessageSummarize knows *when to act, where to keep state, and how to get results into and out of the prompt*. Section 10 sketches the merge.

---

## 2. The design thesis

The README's motivation section is unusually clear about what it's reacting against, and the reasoning transfers directly to us:

- Summarizing the whole chat at once is inaccurate and loses details.
- Letting an LLM iteratively update a rolling summary means **it degrades over time**, and one bad generation poisons everything downstream.
- If the LLM owns the summary, editing the chat doesn't reliably affect it.
- Letting the LLM pick what's worth remembering long-term doesn't match what the user wants.

The fix: **per-message summaries, deterministic aggregation.** Each summary is attached to the message that produced it, so editing or deleting a message affects exactly one memory and nothing else. Memory storage is not LLM-mediated, so it cannot drift.

This is the opposite posture from WREC, which hands the LLM the whole lorebook and asks it to manage the set. For a system meant to run unattended across hundreds of messages, MessageSummarize's posture is clearly the right one.

Explicitly **not** RAG or embeddings — pure summarization.

---

## 3. Architecture

One 4,980-line `index.js`, no build step, no tests, no types. The author notes in the README that this is known and that refactor PRs won't be accepted. Read it for patterns; don't plan to fork it.

| Region | Contents |
|---|---|
| `:100-172` | `default_settings` / `global_settings` — the full config surface |
| `:176-600` | Utilities, token counting, connection-profile resolution |
| `:597-1410` | Settings, config profiles (save/load/import/export/lock) |
| `:1413-1660` | Message visuals, progress bar |
| `:1665-3176` | `MemoryEditInterface`, `SummaryPromptEditInterface` (UI classes) |
| `:3177-3463` | **`SummaryQueue`** — worker pool, dispatch, abort |
| `:3492-3660` | **`set_data` / `get_data`** — per-message state |
| `:3663-3950` | **Injection threshold, exclusion criteria, inclusion flags, eviction** |
| `:3978-3997` | **`memory_intercept_messages`** — the generate interceptor |
| `:4001-4090` | `refresh_memory`, auto-summarize collection |
| `:4097-4244` | **`on_chat_event`** — the trigger state machine |
| `:4467-4823` | ~20 slash commands |
| `:4958-4978` | Event wiring and macro registration |

---

## 4. Triggering — how it decides to act

Wired at `index.js:4958-4968`:

| ST event | Handler tag |
|---|---|
| `CHARACTER_MESSAGE_RENDERED` (via **`eventSource.makeLast`**) | `char_message` |
| `USER_MESSAGE_RENDERED` | `user_message` |
| `MESSAGE_DELETED` | `message_deleted` |
| `MESSAGE_EDITED` | `message_edited` |
| `MESSAGE_SWIPED` | `message_swiped` |
| `CHAT_CHANGED` | `chat_changed` |
| `MORE_MESSAGES_LOADED` | → `refresh_memory` directly |
| `GENERATION_STARTED` | `before_message` (receives `type` + `dry`) |
| `GENERATION_STOPPED` | `stream_aborted` |

`makeLast` on `CHARACTER_MESSAGE_RENDERED` puts this handler after other extensions' — worth remembering if ordering matters to us.

All of it funnels into one `switch` in `on_chat_event` (`index.js:4097`).

### 4.1 Two timing modes

- **Default (after generation):** the `char_message` branch fires post-reply and summarizes backward.
- **`auto_summarize_on_send` (before generation):** the `before_message` branch fires on `GENERATION_STARTED`, and with `auto_summarize_block_generation` it **awaits the summary before the reply proceeds** (`index.js:4150-4151`).

That second mode is a synchronous pre-generation hook, and it's directly useful to us: an openworld agent could promote an entity to the lorebook *before* the reply is generated, so the new entry is available to the very message that triggered it.

### 4.2 The guard flags — where the real complexity lives

Four module-level vars (`index.js:4093-4096`) carry the state machine: `last_message_swiped`, `last_message`, `just_opened`, `just_aborted`. The guards they enable are exactly the edge cases anyone building an event-driven ST extension will hit:

- **`just_opened`** — set on `chat_changed`, cleared by a 1000 ms `setTimeout` (`index.js:4110-4114`). Stops the extension from auto-summarizing the moment you open a chat.
- **`just_aborted`** — set on `GENERATION_STOPPED`, suppresses summarizing a stream the user killed.
- **Streaming in progress** — `if (streamingProcessor && !streamingProcessor.isFinished) break;` (`index.js:4173`).
- **Group-chat double-fire** — `Generate()` runs twice in group chats and the first call has `type === undefined`; skipped only when `context.groupId` is set, because normal chats also have undefined type (`index.js:4140-4145`). A genuinely non-obvious trap.
- **Dry runs** — skipped.

### 4.3 Swipe vs. continue vs. new message

Disambiguated purely by index bookkeeping (`index.js:4176-4199`):

- `last_message_swiped === index` → **swipe**
- `last_message === index` (and not a swipe) → **continue** (same index rendered twice)
- otherwise → **new message**

Each has its own opt-in setting (`auto_summarize_on_swipe` default on, `auto_summarize_on_continue` and `auto_summarize_on_edit` default off).

---

## 5. State — where progress lives

### 5.1 On the message, not in a cursor

`set_data(message, key, value)` (`index.js:3492`) writes to `message.extra.qvink_memory[key]` and calls `saveChatDebounced()`. Keys in use:

| Key | Meaning |
|---|---|
| `memory` | the summary text |
| `reasoning` / `prefill` | reasoning-model bookkeeping |
| `error` | last failure message |
| `edited` | summary was hand-edited |
| `remember` | user marked it for long-term (the "brain" icon) |
| `exclude` | user force-excluded it |
| `include` | computed: `'short'` \| `'long'` \| `null` |
| `lagging` | computed: not yet past the injection threshold |
| `hash` | `getStringHash(message.mes)` at summarization time |

Nothing lives in extension settings or chat metadata (apart from the chat-locked profile name). Memory travels with the chat file.

⚠️ **`hash` is written (`index.js:3413`) and never read anywhere in the file.** Edit detection is entirely event-driven via `MESSAGE_EDITED`. The hash looks like a vestige or an unfinished idea — worth noting because a content-hash check is genuinely useful for detecting drift after imports or external edits, and we may want to actually implement what this gestures at.

### 5.2 The work-list is derived, never stored

`collect_messages_to_auto_summarize` (`index.js:4029`) walks backward from the end of the chat and collects indexes where:

- the message passes `check_message_exclusion`, **and**
- depth > `summarization_delay` (the lag setting), **and**
- depth ≤ `auto_summarize_message_limit + lag` (else stop), **and**
- the message has no `memory` yet

Because "needs work" is recomputed from present state rather than tracked against a watermark, **there is no pointer that can desynchronize**. Delete a message in the middle, branch the chat, check out an old branch, import a chat — the scan just produces the right answer. This is the cheapest possible correctness story and it's why the extension survives history editing so well.

### 5.3 Surviving swipes, edits, deletions

- **Swipes.** `set_data` mirrors the entire module blob into `message.swipe_info[swipe_id].extra[MODULE_NAME]` via `structuredClone` (`index.js:3506-3513`), so each swipe carries its own memory and navigating back restores it. On `message_swiped`, a *new* swipe is detected by `message.swipe_id === message.swipes.length` (equal to the length, not length−1) and its memory is cleared (`index.js:4222-4224`). The subsequent `char_message` event then re-summarizes — but only if the *previous* swipe had a memory (`get_previous_swipe_memory`, `index.js:3585`), so it won't start summarizing something the user had deliberately left alone.
- **Edits.** Re-summarize only if the message already had a memory and still passes exclusion (`index.js:4203-4211`). Deliberately not awaited so the edit textarea can close.
- **Deletions.** Nothing to clean up — the memory lived on the deleted object. Just `refresh_memory()`, plus a decrement of `last_message` if the deleted index was it.
- **Manual summary edits** set `edited: true` and, since the message now has a `memory`, the auto-scan skips it. Hand-written summaries are safe.

---

## 6. Injection — getting memory in, and messages out

### 6.1 In: extension prompts + macros

`refresh_memory()` (`index.js:4001`) calls `setExtensionPrompt()` twice — one for short-term, one for long-term — each with configurable position, depth, role, and scan flag. Alternatively, "Macro Only" mode skips injection and registers `{{qm-short-term-memory}}` / `{{qm-long-term-memory}}` through `MacrosParser.registerMacro` (`index.js:4977`) so the user places them by hand in their preset.

Summaries are concatenated with a separator (default `\n* ` → a bullet list) and wrapped in a template:

```
[Following is a list of recent events]:
{{memories}}
```

Nice detail: separator token cost is *measured*, not counted — `count_tokens(a + sep + a) − 2·count_tokens(a)` (`calculate_injection_separator_size`, `index.js:3923`), because a separator's real cost depends on how it merges with surrounding text.

### 6.2 Out: the generate interceptor ⭐

`manifest.json` declares `"generate_interceptor": "memory_intercept_messages"`, implemented at `index.js:3978`:

```js
globalThis.memory_intercept_messages = function (chat, _contextSize, _abort, type) {
    ...
    let IGNORE_SYMBOL = getContext().symbols.ignore
    for (let i = start; i >= 0; i--) {
        chat[i] = structuredClone(chat[i])          // don't leak into the saved chat
        chat[i].extra[IGNORE_SYMBOL] = !lagging     // flag for removal from the prompt
    }
};
```

At generation time the extension is handed the chat array and flags every message past the injection threshold as ignored — the summaries stand in for the full text. `structuredClone` keeps the mutation scoped to this generation; `getContext().symbols.ignore` is used rather than a magic string.

**This is the API we'd want for an openworld agent** — e.g. dropping or compressing messages whose content is now fully captured by a promoted lorebook entry. It's a supported extension point, not a hack.

⚠️ It is also **contended space.** The README lists incompatibility with the WTracker extension specifically over message removal. Anything we write here needs to coexist with whatever else the user runs, MessageSummarize included.

### 6.3 Two-tier memory and eviction

`update_message_inclusion_flags` (`index.js:3799`) walks the chat in reverse and assigns each message `include` and `lagging`:

- **Short-term** accumulates until `short_term_context_limit` (percent of context, or absolute tokens). Past that, `short_limit_reached`.
- **Long-term** holds only messages the user manually marked `remember`, under its own separate budget. Past that, dropped entirely.
- `separate_long_term` ("Always Separate") routes marked memories to long-term immediately rather than after short-term overflow — at the cost of chronological ordering, which the README flags.

Long-term selection is **entirely manual** (click the brain icon). This is a deliberate choice per the motivation section — and it's precisely the gap for us. We *want* automatic salience detection, since nobody is going to hand-mark every NPC worth remembering.

### 6.4 The frozen injection threshold ⭐

`get_injection_threshold` (`index.js:3663`). Normally, each new message pushes an older one past the injection boundary, changing the injected text and **invalidating the provider's prompt cache every single turn.**

So the boundary index is frozen in a module variable (`INJECTION_THRESHOLD_INDEX`) and only jumps forward when a trigger fires:

- `injection_threshold_update_trigger_messages` — N new messages since last update
- `injection_threshold_update_trigger_summaries` — N new summaries ready
- `injection_threshold_update_trigger_context` — last prompt reached X% of max context

Any one fires it; all-zero means always update. Also forced when the threshold setting itself changes, the index is null, or it's out of range. Manual override via `/qm-update-injection-threshold`.

Directly applicable to us: promoting an entry to a lorebook changes the World Info block and busts cache the same way. Batching promotions behind a trigger is the same fix.

---

## 7. Execution — the SummaryQueue

`class SummaryQueue` (`index.js:3177`) is a small, complete job runner:

- **Bounded worker pool** — `parallel_summaries_count` (default 1 = sequential). `run()` dispatches while capacity exists, and `handle_task`'s `finally` calls `run()` again to refill.
- **Per-task promises** — callers `await` their own indexes without owning the queue.
- **Dedup** with two policies: `filter_duplicates=true` refuses any index already seen; `false` allows re-runs of completed indexes (used for forced re-summarization on edit/swipe/continue) (`index.js:3209-3218`).
- **Rate limiting** — `summarization_time_delay` seconds between tasks, with `skip_first` so the first one isn't penalized.
- **Cooperative abort** — `stop()` sets a flag, calls `stopGeneration()`, clears the pending timeout, resolves its promise so awaits unblock, and drains the queue resolving every task (`index.js:3328-3346`). Nothing hangs.
- **Progress bar** tracking started / completed / succeeded separately.
- Optionally blocks chat input while running (`block_chat`).

Requests go through `ctx.ConnectionManagerRequestService.sendRequest(profile, messages)` (`index.js:3454`) — the same mechanism WREC uses, so a dedicated cheap summarization model with its own preset, temperature, and token cap. Since v1.3.24 this no longer switches profiles back and forth, which is what enables parallel requests.

Output post-processing: optional `trimToEndSentence` per ST settings, and `parse_reasoning` (`index.js:3464`) strips `<think>` blocks using the summary profile's reasoning template, prepending the prefill first (since a prefill often opens the reasoning tag).

---

## 8. The prompt system

The summary prompt is one template with a typed macro system (`default_summary_macros`, `index.js:94`):

| Macro | Type | Purpose |
|---|---|---|
| `{{message}}` | `special` | The message being summarized |
| `{{words}}` | `custom` | `/qm-max-summary-tokens` — max response tokens from the preset |
| `{{history}}` | `preset` | Configurable window of prior messages/summaries (default off) |
| `{{lorebook}}` | `custom` | `/qm-get-message-world-info {{id}}` — **WI entries active when that message was generated** (default off) |

Users can define their own macros backed by arbitrary STScript, with `{{id}}` and `{{message}}` available inside the command.

Mechanics worth noting:

- **Per-macro "Separate Block"** (`instruct_template`) decides whether a macro becomes its own message wrapped in the instruct template, or is inlined. `evaluate_prompt` (`index.js:3125`) splits the template on `{{...}}` and builds a role-tagged message array, merging adjacent role-less parts. This is how one flat template produces a properly structured multi-message prompt for both text and chat completion.
- **Handlebars `{{#if macro}}...{{/if}}`** is evaluated *before* splitting, so conditional blocks can contain literal text (`index.js:3064-3067`).
- Only macros actually present in the template are computed (`compute_used_macros`, `index.js:3073`) — no wasted STScript execution.
- Assistant **prefill** appended as the final message.

The `{{lorebook}}` macro is the one most relevant to us: it reads `worldInfoString` from ST's `itemizedPrompts` (`index.js:4671-4680`), giving per-message visibility into which lorebook entries were live. ⚠️ The README flags that `itemizedPrompts` is browser-local, so this doesn't survive across browsers — not a durable link between messages and entries.

The README's prompt-tuning notes are worth keeping: temperature 0, no repetition penalty, keep the prompt short, don't bother with "pause your roleplay" (the summary prompt is fully independent), avoid reasoning models for speed, and expect to adjust roles (System vs. User) per provider.

---

## 9. Configuration profiles and slash commands

**Profiles** — named config sets, lockable to a character *or* a specific chat, auto-loaded on `CHAT_CHANGED`. They deliberately **do not autosave** (explicit save/restore icons), and support import/export. A `use_global_toggle_state` option shares on/off state across profiles that opt in.

**Slash commands** (~20, all aliased `/qvink-memory-*`). The automation-relevant ones:

| Command | Use |
|---|---|
| `/qm-summarize` | Summarize an index or range; optional progress-bar suppression |
| `/qm-summarize-chat` | One auto-summarization pass, even if auto is off |
| `/qm-get` / `/qm-set` | Read/write a memory by index |
| `/qm-toggle-remember` / `/qm-toggle-exclude` | Long-term marking / exclusion, by index or range |
| `/qm-update-injection-threshold` | Force the threshold forward |
| `/qm-refresh` | Force a memory-state refresh |
| `/qm-profile` | Switch config profile |
| `/qm-stop-summarization` | Abort in-flight work |

---

## 10. Synthesis — what the OpenWorld Agent should take from each

### Side by side

| Concern | WREC | MessageSummarize | For us |
|---|---|---|---|
| Trigger | Manual popup / slash command | ST event handlers + guard flags | **MessageSummarize's event layer, near-wholesale** |
| Work-list | None (user decides) | Derived by backward scan | **Derive it** — scan for messages lacking an extraction record |
| State location | Extension settings + IndexedDB | `message.extra.<MODULE>` + swipe mirror | **Per-message**, same as MessageSummarize |
| LLM's job | Manages the aggregate lorebook | Per-item transform only | **Per-item extraction only** |
| Aggregation | LLM-mediated | Deterministic recompute | **Deterministic** |
| Output shape | XML entries | Prose | **Structured entities** — WREC's op-list schema, keyed by UID |
| Getting into context | ST World Info engine | `setExtensionPrompt` + interceptor | **WI for entries; interceptor for message pruning** |
| Prompt cache | Not considered | Frozen threshold + triggers | **Steal the frozen threshold** |
| Model | Connection profile | Connection profile | Same |
| Salience | User reviews suggestions | User clicks brain icon | **Must be automatic** — neither solves this |

### Proposed shape: two phases

**Phase 1 — Extraction (MessageSummarize's architecture).** On message events, scan backward for messages without an extraction record. Run a cheap structured model per message. Store the result at `message.extra.openworld = { entities: [...], hash }`. Mirror into `swipe_info` exactly as MessageSummarize does. Because the work-list is derived and the state is per-message, edits, swipes, deletions, and branches are handled for free.

**Phase 2 — Promotion (WREC's output layer).** A deterministic reducer over accumulated extractions decides when an entity has enough evidence to earn a lorebook entry, then emits UID-keyed add/change operations against the world files — using WREC's op-list schema shape, but keyed on UID rather than WREC's fragile name-string matching.

**Why the split matters.** Extraction is per-message, cheap, and idempotent. Promotion is aggregate, deterministic, and re-runnable from stored extractions — so a bad promotion can be rolled back and the lorebook rebuilt **without re-calling the LLM**. That's exactly the property MessageSummarize gets from refusing to let the LLM manage the aggregate, and exactly the property WREC lacks.

### Open questions this research raises

1. **Salience is unsolved in both.** WREC asks the user to review; MessageSummarize asks the user to click a brain icon. An openworld agent must decide *by itself* that an NPC is worth a permanent entry. That's the genuinely new component, and probably where design effort should concentrate.
2. **Entity identity across messages.** Extraction gives per-message entities; promotion needs to know "the innkeeper" in message 40 and "Bram" in message 52 are one person. Neither extension has anything to offer here.
3. **Interceptor coexistence.** If the user runs MessageSummarize alongside our extension, both want to rewrite the chat array. The WTracker incompatibility is a warning that this space is contended and needs deliberate handling.
4. **Durable message↔entry linkage.** `{{lorebook}}` shows which entries were live for a message, but via browser-local `itemizedPrompts`. If we want a persistent link between a message and the entries it produced, we'd need to record it ourselves at extraction time.
5. **World Info activation fields.** Still open from the WREC report — neither extension controls `constant`, `position`, `depth`, or recursion, and an openworld agent probably needs to.

---

## 11. Cautions

- **One 4,980-line file**, no build, no tests, no types. Borrow patterns; don't fork.
- **Long-term memory is manual by design.** Not an oversight — the README argues for it. But it means there's no automatic-importance prior art here to lean on.
- **Summaries are unstructured prose** with no entities, types, or cross-message linking. Message N's summary knows nothing of message N−1's.
- **`hash` is dead state** — written, never read.
- **`{{lorebook}}` doesn't persist across browsers.**
- **`get_last_prompt_size` is best-effort** — depends on ST's `itemizedPrompts` and silently returns 0 when it can't find a match (`index.js:222-234`), which quietly disables the context-percent injection trigger.
- **Tracks ST closely.** The changelog repeatedly pins minimum ST versions to specific upstream PRs (v1.3.24 → ST ≥ 1.14.0). Anything we build on the same APIs inherits that coupling.
