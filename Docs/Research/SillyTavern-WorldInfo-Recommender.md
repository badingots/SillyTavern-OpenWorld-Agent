# Research: SillyTavern-WorldInfo-Recommender (WREC)

**Source:** https://github.com/bmen25124/SillyTavern-WorldInfo-Recommender
**Commit reviewed:** `357e80f` ("Move main sessions to IndexedDB storage")
**Extension version:** 0.2.0 · settings format `F_1.4`
**Author:** bmen25124 · MIT
**Reviewed:** 2026-07-27 (full source read, not just the readme)

All file references below are paths inside the WREC repo.

---

## 1. TL;DR for the OpenWorld Agent project

WREC is a **manually-triggered, human-in-the-loop lorebook authoring assistant**. You open a popup, it packages the chat + your existing lorebooks into a prompt, a *separate* LLM (via a Connection Profile) returns lorebook entries as XML, and you review each suggestion before it's written to disk.

Three findings that matter most for us:

1. **There is already a headless automation entry point.** `/world-info-recommender-run` (`src/commands.ts:95`) runs the entire pipeline with no UI and auto-saves the results. A Quick Reply bound to a message event could give us a crude auto-promoter *today, with zero extension code*. It is the right thing to prototype against before writing anything.
2. **The prompt architecture is worth copying wholesale.** Context is assembled from an ordered, user-editable list of named Handlebars blocks with per-block role assignment (`src/settings.ts:236`). Swapping in our own blocks is a config change, not a code change.
3. **The automation-critical pieces are exactly the pieces WREC doesn't have.** No cursor/watermark for "what's new since last run", no entity typing, no control over World Info activation mechanics, no cross-run dedup beyond prompting, and entry identity resolved by *name string match*. That gap list is essentially the spec for what we'd need to build.

WREC solves "help me write entries." We need "notice that something worth remembering happened, and promote it." The generation half is largely solved; the *triggering and bookkeeping* half is not.

---

## 2. What it does, from the user's seat

- Adds an icon (`fa-wpexplorer`) to the character panel; click opens a React popup (`src/index.tsx:35`).
- **Left column** — pick a Connection Profile, choose what context to send (ST/lorebook primer, chat messages with `all`/`first N`/`last N`/`range`, char card, author's note, world info, existing suggestions), set token limits, and type a prompt (savable as named presets).
- **Right column** — "Suggested Entries." Each suggestion can be individually accepted (into any lorebook you choose), edited, blacklisted, *continued* (if it got truncated), or *revised* via a chat sub-session.
- **Add All** applies everything at once.
- **Global Revise** opens a conversational session over the whole selected entry set — you chat, the model returns add/change/remove operations, and you apply the resulting state.

Nothing writes to a lorebook without an explicit click. That's the core difference in posture from what we want.

---

## 3. Architecture map

| File | Role |
|---|---|
| `src/index.tsx` | Bootstrap: injects settings panel, popup icon, mounts React roots, registers commands |
| `src/generate.ts` | **Core pipeline.** Context assembly → LLM request → parse → reconcile → prepare entry writes |
| `src/constants.ts` | All default prompt text (Handlebars templates) |
| `src/settings.ts` | Settings schema, defaults, prompt-block ordering, versioned migration chain |
| `src/xml.ts` | The main-path XML contract: parse, prefill, full-render |
| `src/parsers.ts` | Generic XML/JSON parser used by Revise Sessions (schema-aware coercion) |
| `src/request.ts` | Request layer for Revise Sessions: native structured output, or prompt-engineered JSON/XML |
| `src/revise-types.ts` | Zod schemas for revision responses |
| `src/revise-prompt-builder.ts` | Builds the opening message stack for a revise session |
| `src/commands.ts` | **STScript slash commands** (the automation surface) |
| `src/main-session-storage.ts` | Per-character session persistence (localforage/IndexedDB) |
| `src/components/*.tsx` | React UI (~3.6k lines; `MainPopup` and `ReviseSessionChat` carry most logic) |

Built with Vite → `dist/index.js`. React 19. Heavy reliance on **`sillytavern-utils-lib`** (same author) for `buildPrompt`, `getWorldInfos`, `ExtensionSettingsManager`, `Generator`, `st_createWorldInfoEntry`, and a set of ST-styled React components. If we build an extension, this library is a large head start and is the same dependency MessageSummarize-class extensions would benefit from.

---

## 4. The generation pipeline in detail

`runWorldInfoRecommendation()` — `src/generate.ts:40`

### 4.1 Model selection via Connection Profile

The request goes through `ConnectionManagerRequestService.sendRequest(profileId, messages, maxResponseToken)` (`generate.ts:174`), **not** the active RP model. This decoupling is important for us: the structured-extraction model can be a cheap, instruction-following model (the readme recommends Gemini Flash) while roleplay runs on whatever you like. The readme is explicit that small local RP models generally fail here because they can't hold an XML contract.

### 4.2 Context assembly

Messages are built by walking `mainContextTemplatePresets[preset].prompts` in order (`generate.ts:126`). Each block is `{ promptName, enabled, role }`. Default order (`settings.ts:236`):

| # | Block | Role | Content |
|---|---|---|---|
| 1 | `chatHistory` | system | **Special-cased** — not a template; calls `buildPrompt()` and splices real chat messages in |
| 2 | `stDescription` | system | Static primer explaining SillyTavern + what lorebooks are |
| 3 | `currentLorebooks` | system | Existing entries, grouped by world name, with UID/triggers/content |
| 4 | `blackListedEntries` | system | Things the user rejected this session |
| 5 | `suggestedLorebooks` | system | Suggestions not yet accepted |
| 6 | `responseRules` | system | The XML output contract |
| 7 | `taskDescription` | user | Rules + `{{userInstructions}}` |

Every non-`chatHistory` block is a Handlebars template compiled against `templateData`, then passed through ST's `substituteParams` so `{{user}}`/`{{char}}`/`{{persona}}` resolve (`generate.ts:140`). Empty rendered blocks are dropped.

`currentLorebooks` is filtered three ways: world must be in `session.selectedWorldNames`, entry must not be `disable`d, and if `selectedEntryUids[world]` is non-empty, only those UIDs (`generate.ts:81-104`). So the user can hand-narrow context to a handful of entries.

Custom Handlebars helpers `join` and `is_not_empty` are registered in `MainPopup.tsx:36-61`.

### 4.3 The output contract — XML

Main path uses hand-rolled XML, not native structured output (`constants.ts:123`):

```xml
<lorebooks>
  <entry>
    <worldName>World 1</worldName>
    <id>15</id>          <!-- present = update, absent = new -->
    <name>Book 1</name>
    <triggers>word1,word2</triggers>
    <content>Content of book 1</content>
  </entry>
</lorebooks>
```

Parsing — `parseXMLOwn()` (`xml.ts:17`):
- strips ` ```xml ` fences
- balance-checks for `</entry>` and `</content>`, throwing "Incomplete XML" on truncation
- `fast-xml-parser` → maps to `WIEntry { uid, key[], content, comment, disable:false, keysecondary:[] }`
- **missing `<id>` → a random 6-digit UID** (`xml.ts:7`)

⚠️ Two sharp edges here. First, there is no CDATA and no escaping — RP prose containing `<`, `>`, or `&` will break the parser. Second, random 6-digit UID assignment is collision-prone and is the *only* mechanism distinguishing "new" from "update" on the main path.

### 4.4 Continue / revise via assistant prefill

A genuinely nice trick (`generate.ts:148-169`). If a suggestion was truncated by the token limit, WREC pushes an **assistant** message containing the entry's XML cut off mid-`<content>` (`getPrefilledXML`, `xml.ts:71`), asks the model to keep going, then concatenates the prefix onto the response before parsing (`xml.ts:25`). For "revise," it pushes the *complete* XML as an assistant turn followed by the user's revision instruction — turning a one-shot into a two-turn edit without any special server support.

### 4.5 Reconciliation

After parsing, for each entry whose UID matches an existing entry in that world, missing `key` and `comment` are backfilled from the existing entry (`generate.ts:196-214`). This lets the model emit content-only updates.

### 4.6 Writing to disk

`prepareEntryModification()` (`generate.ts:231`) / `applyEntryToWorldInfoCopy()` (`MainPopup.tsx:67`):

- New entries are created via `st_createWorldInfoEntry(world, stFormat)`, then **`Object.assign(newEntry, lastEntry)` while preserving the new UID** (`generate.ts:260-266`) — i.e. a new entry inherits `scan_depth`, `order`, `position`, `probability`, `constant`, etc. from whatever entry happens to be last in that book.
- Only `key`, `content`, and `comment` are ever set from the model. There's a commented-out block at `generate.ts:277-280` acknowledging the other fields could be AI-controlled but aren't.
- Persist: `saveWorldInfo(world, { entries: { [uid]: entry } })` then `reloadWorldInfoEditor(world, true)`.
- The popup path additionally computes `'unchanged'` (content/comment/keys all equal) and skips the write.
- **Creating a genuinely new lorebook file is not handled** — the code adds the world to the in-memory map and leaves a comment hoping `saveWorldInfo` copes (`generate.ts:239-241`).

For an openworld setup this is the biggest functional gap: WI activation mechanics are exactly what we'd want to control programmatically (a "current location" entry probably wants `constant: true`; a character entry probably wants specific recursion and depth settings), and WREC gives us none of it.

---

## 5. Revise Sessions — the second, more modern subsystem

Distinct from the main path and noticeably better-engineered. It's a persistent chat session scoped either to one entry or to the whole selected entry set.

### 5.1 Three prompt-engineering modes

`makeStructuredRequest()` (`request.ts:88`) branches on `promptEngineeringMode`:

- **`native`** — passes `json_schema: { name, strict: true, value: jsonSchema }` in the override payload. Real provider-side structured output.
- **`json` / `xml`** — generates an example response from the JSON Schema (`schema-to-example.ts`) and injects a strict "output only this" system message.

All three paths land in `schema.safeParse()` (`request.ts:154`). Streaming is supported on plain requests and **automatically disabled when a JSON schema is in play** (`request.ts:22`).

### 5.2 Operation-list response schema

Rather than asking for the full new state, the global revision schema (`revise-types.ts:45`) asks for a **diff**:

```ts
{ justification: string,
  add?:    [{ worldName, name, triggers[], content }],
  change?: [{ worldName, originalName, newName?, triggers?, content? }],
  remove?: [{ worldName, name }] }
```

A source comment explains the grouping choice: op-type-keyed arrays are "easier for LLMs to generate correctly than a discriminated union or a single flat list" (`revise-types.ts:22`). That's a useful, hard-won piece of prompt engineering to inherit.

Ops apply in **remove → change → add** order (`ReviseSessionChat.tsx:42-94`).

⚠️ **Identity is by `comment` (the entry name) string match**, not UID (`ReviseSessionChat.tsx:53, 62`). Renames, duplicate names across an evolving world, or an NPC known by two names will silently mis-target or no-op. For a long-running openworld campaign this would degrade badly. Any system we build should key operations on UID.

### 5.3 State snapshots

Each assistant turn carries a `stateSnapshot` of the full post-op state (`revise-types.ts:57-62`). That gives free time-travel, per-turn diffing against the previous snapshot (`ReviseSessionChat.tsx:495-505`), and manual state editing mid-conversation. Sessions persist in IndexedDB via localforage with a migration path off localStorage.

---

## 6. The automation surface — the most useful finding

`src/commands.ts` registers two STScript commands:

- `/world-info-recommender-popup-open` — opens the UI.
- **`/world-info-recommender-run`** — runs the full pipeline headless and **auto-applies and saves** the results. No review step.

Arguments (`commands.ts:136-215`):

| Arg | Meaning |
|---|---|
| `profile` *(required)* | Connection profile ID or name |
| *(unnamed)* *(required)* | The prompt |
| `lorebooks` | Books to use as context; defaults to all active |
| `allowed-ops` | `add`, `update`, or both (default both) |
| `editable-entries` | Whitelist for updates: `WorldName.Comment` or `WorldName.UID` |
| `context` | Which context parts to include |
| `messages` | `all` / `none` / `first:N` / `last:N` / `range:S-E` |
| `max-context`, `max-response` | Token overrides |
| `main-context-template` | Which prompt-block preset to use |
| `silent` | Suppress toasts |

Example from the help text:

```
/wir-run profile=your_profile lorebooks=[CommonEvents,Characters] allowed-ops=[add] "Create 3 new entries about recent events in the tavern based on the last 5 messages."
```

Behaviour notes:
- The session is **constructed fresh on every call** (`commands.ts:388`) — no `suggestedEntries`, no blacklist. Cross-run dedup relies entirely on the `currentLorebooks` context block plus the rule *"Don't suggest already existing or suggested entries."*
- A suggestion targeting a world not in `lorebooks` is **skipped**; a suggestion targeting a nonexistent world **falls back to the first specified lorebook** (`commands.ts:450-479`).
- `allowed-ops` and `editable-entries` are real safety rails — you can pin an automated loop to `add`-only, or to updating a specific set of entries.
- Reports an Added/Updated/Skipped summary as a toast unless `silent=true`.

**Prototype path:** a Quick Reply bound to a message-received event that fires `/wir-run` with `messages=last:N`, `allowed-ops=[add]`, and a scoped `lorebooks` list gets us an always-on (if unsubtle) promoter without writing an extension. Expect it to be noisy, expensive, and duplicate-prone — but it establishes a baseline and tells us fast whether the LLM-side extraction quality is good enough before we invest in plumbing.

---

## 7. State & persistence

- **Settings** — `ExtensionSettingsManager` under key `worldInfoRecommender`, with a declarative `from`/`to` migration chain (`settings.ts:311-430`) walking `F_1.0 → F_1.4`. Migrations check `isDefault` before overwriting user-customized prompts. Failure falls back to a "reset to default?" confirm dialog. Clean pattern; worth copying.
- **Main session** — per-character (avatar filename, or group ID, or `_global`), key `worldInfoRecommend_<avatarKey>`, stored in localforage with automatic migration off localStorage (`main-session-storage.ts`). Holds pending suggestions, blacklist, world selection, entry selection. Survives popup close and character switching.
- **Revise sessions** — separate IndexedDB store, same migration treatment.

---

## 8. Limitations relevant to an auto-promotion system

Ordered by how much they'd bite us:

1. **No trigger mechanism.** Manual popup, or an externally-driven slash command. No event subscription, no scheduling, no debounce.
2. **No incremental cursor.** Nothing tracks "last processed message index." Every run re-reads a window of chat and re-sends the full lorebook context. Cost and latency scale linearly with book size, forever.
3. **No entity typing.** One flat entry shape. No notion of character vs. location vs. item vs. event, so no per-type routing (which book), per-type prompting, or per-type WI settings.
4. **No control over WI activation fields.** `constant`, `position`, `depth`, `order`, `probability`, recursion, inclusion groups — all inherited from the last entry in the book. For an openworld setup this is a serious constraint.
5. **Fragile identity.** Random 6-digit UIDs for new entries on the main path; name-string matching for revise operations.
6. **Fragile XML on the main path.** No CDATA/escaping; prose with angle brackets or ampersands breaks parsing. (Revise sessions can use native structured output and avoid this — the main path can't.)
7. **Dedup is prompt-only.** "Don't suggest already existing entries" in a system block. Works reasonably at small scale; will drift as the world grows and context gets truncated.
8. **Headless mode is unreviewed.** `/wir-run` writes straight to disk. Over a long campaign, unreviewed auto-writes compound errors.
9. **Cannot reliably create a new lorebook file.**
10. **Model-capability floor.** Needs a model that reliably emits structured output — rules out most small local RP models for the extraction pass.

---

## 9. What to borrow vs. what to replace

### Borrow

- **Connection-profile indirection.** Cheap structured model for extraction, separate from the RP model. Non-negotiable for an always-on loop.
- **Ordered, named, user-editable prompt blocks with per-block roles + presets.** Makes the whole system tunable without code changes, and makes it possible to ship sane defaults that power users can rewrite.
- **Operation-list response schema (add/change/remove + justification)**, with op-type-keyed arrays rather than a discriminated union. But key ops on **UID**, not name.
- **Native structured output first, prompt-engineered JSON/XML as fallback**, all funnelling into one Zod validation point.
- **Per-turn state snapshots** for diff, undo, and audit — valuable for an autonomous writer where the user needs to see what it did.
- **The assistant-prefill continuation trick** for truncated generations.
- **The versioned settings migration chain.**
- **`sillytavern-utils-lib`** as the foundation.

### Replace / add

- An **event-driven trigger** with a persistent per-chat cursor (`lastProcessedIndex`) and configurable cadence — this is where MessageSummarize's design should inform ours.
- **Typed entities** (character / location / item / faction / event) with per-type target books, prompts, and WI field defaults.
- **Explicit WI field control** in the write path.
- **Durable dedup** — a per-chat registry of promoted entities keyed by UID, so re-detection becomes an update rather than a duplicate.
- **A review queue** rather than blind auto-apply: promote automatically, but surface a "pending / recently promoted" tray so mistakes are cheap to catch.
- **Incremental context** — send the delta since the cursor plus a compact index of known entities, not the whole book every run.

---

## 10. Next step

Research SillyTavern-MessageSummarize (`Docs/TODO.md`). The specific questions to answer there, chosen to complement what's now known:

1. **How is it triggered?** Which ST events, and how does it debounce/queue?
2. **How does it track progress?** Where does the "already summarized through message N" state live — message metadata (`mes.extra`), chat metadata, or extension settings? Does it survive swipes, edits, deletions, and branch/checkout?
3. **How does it survive editing history?** Swipe and regenerate are the hard cases for any incremental system.
4. **How does it inject results back into context**, and how does that interact with World Info's own injection?
5. **What's its cost-control story** — batching, thresholds, short-circuits?

That answers the "when and how often" half. WREC answers the "what to write and how to write it" half. The combination is the OpenWorld Agent.
