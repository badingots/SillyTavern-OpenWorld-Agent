# M0 API Spikes — answered from ST source (1.18.0, cloned 2026-07-31)

Questions from [TODO](../TODO.md) / [Architecture §16](../Architecture.md), answered by reading `SillyTavern/public/scripts/`.

## 1. Does branching copy `chat_metadata`? ✅ YES

`createBranch` (`bookmarks.js:186`) → `saveChat({ withMetadata: { main_chat } })`, and `saveChat` (`script.js:7336`) builds `{ ...chat_metadata, ...withMetadata }` — the branch inherits the **full** current metadata. §7.1's binding-inheritance assumption holds with no fallback needed. Bonus: every branch gets a `main_chat` parent pointer — future "this branch belongs to the same world as its parent" UI can use it.

## 2. Lorebook rename? ⚠️ No API — ST itself does copy+delete

`renameWorldInfo` (`world-info.js:4112`) is `saveWorldInfo(newName, data, true)` → `deleteWorldInfo(oldName)` → retarget character links. It's popup-driven UI, not exported. Server endpoints are only `list/get/delete/import/edit`. **§7.5 promote-to-shared stands but we implement copy+delete ourselves** — which is fine: our `entryRef`s are `{kind, uid}` and never store book names, so nothing on our side needs retargeting.

## 3. Per-chat book activation? ⚠️ Design amendment required

Two findings:

- ST's native chat-lorebook binding (`chat_metadata['world_info']`, `METADATA_KEY`) holds **one book name**, not a list. Six per-kind books don't fit.
- Multi-book activation in ST means membership in **`selected_world_info` — the global selection**. The `/world` slash command just pushes/splices that array. There is no per-chat multi-book mechanism; "campaign books auto-activate per chat" (Multihog) necessarily means *managing the global list on chat switch*.

**Amendment to §12:** "books are never added to the global selection" is unachievable as stated. The mechanism *is* the global selection; the invariant becomes behavioral: on `CHAT_CHANGED`, add the bound world's books, remove managed books that don't belong to the current chat's world. The activation routine must **reconcile, not just toggle** — a crash mid-chat leaves our books in the global list, so every chat switch cleans up stray managed books (identifiable by prefix against the worlds index). Implemented in M0 as `activation.ts`.

**Alternatives considered and rejected:**

- **Chat Lore** (`chat_metadata['world_info']`): one slot; even using it for only the `_World` book would split activation across two mechanisms and squat on a slot the user may want.
- **Character Lore aux books** (`world_info.charLore[].extraBooks`): per-*character*, stored in global settings. Openworld's topology is one narrator card ↔ many chats, so per-chat worlds attached via the card leak across every chat using it. Working around that means rewriting `extraBooks` per chat switch — the same reconcile, but mutating persistent, user-visible card config where a crash leaves visible junk. Only correct when card↔world is 1:1, which we can't assume.

**Obligation discovered:** users can manually attach managed books via Character Lore, and ST's rename retargets those links (`updateWorldInfoLinks`: `charLore.extraBooks` + character primary `data.extensions.world`). Our §7.5 copy+delete rename must do the same or it orphans user-made attachments. (Chat-Lore links in other chats can't be retargeted — ST's own rename has the identical limitation.) → requirement on the promote-to-shared implementation.

## 4. `messageFormatter.addHook` / manifest hooks? ⚠️ Half yes

- **Manifest `hooks`** (install/update/disable/…): confirmed in `extensions.js:386-425`. `generate_interceptor` confirmed (`extensions.js:2024`).
- **`messageFormatter.addHook`: not present in the 1.18.0 release source.** The extension-docs page describes it, but no implementation exists in this tree — docs may track staging. **Impact: M6's hint display-stripping cannot assume it**; fall back to a regex script or re-check when M6 nears. Not an M0/M1 concern.

## Consequences

- `minimum_client_version: "1.18.0"` (current release; the APIs M0 uses are all present here).
- `activation.ts` reconciles the global selection per chat switch (finding 3).
- Promote-to-shared implements copy+delete (finding 2).
- M6 hint-stripping mechanism re-verified when reached (finding 4).
