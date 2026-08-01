# OpenWorld Hint Grammar — v1 (FROZEN 2026-08-01)

The contract between a **cooperative scenario card** (which emits hints in
narrator prose) and the **OpenWorld extension** (which parses them, M6). The
two ship separately, so this grammar is public and versioned: **v1 is frozen —
breaking changes require v2**, and additive changes are listed under
*Reserved* below so a v1 parser already tolerates them.

Hints are an accelerator, never a requirement (Architecture §5 Stage 1b).
Extraction works identically on cards that have never heard of this document;
a card emitting hints simply makes extraction cheaper and more accurate.

## 1. Tag syntax

A hint is a single parenthesized tag in narrator output:

```
(KIND: Name)
(KIND: Name | alias | alias | …)
```

- `KIND` is one of: `NPC` `LOC` `ITEM` `FACTION` `EVENT`
  (→ extension kinds character / location / item / faction / event).
- The first segment is the entity's **name** — the fullest form the card
  knows. Segments after the first `|` are **aliases**: other referring
  expressions the prose actually uses ("the innkeeper", "Auntie").
- Segments are separated by `|`; leading/trailing whitespace per segment is
  insignificant. A tag ends at the first `)`.

Examples:

```
Bram wiped down the bar. (NPC: Bram Aldercott | Bram | the innkeeper)
The ferry docked at Harrow Island. (LOC: Harrow Island | the island)
She clutched the brass key her mother left her. (ITEM: brass key)
The Dockhands' Union wanted answers. (FACTION: Dockhands' Union | the union)
Nobody spoke of the Night of Broken Lanterns. (EVENT: Night of Broken Lanterns)
```

## 2. Semantics — what a tag claims (and what it doesn't)

A tag claims exactly: *this durable entity, of this kind, under these names,
appears in this message.* In the extension's terms (§5 Stage 1b):

1. **kind** — authoritative; hint-derived kind wins over LLM-inferred kind.
2. **existence/recall** — a tagged entity is known to appear even if the
   extractor would have missed it.
3. **aliases** — authoritative additions; merged with LLM-derived aliases.
4. **salience floor** — a tagged entity is at minimum `notable`.

A tag carries **no facts, no salience levels, no relations**. Facts and
chronicle still come from extraction; hints seed the call, they never replace
it. Tags do not create lorebook entries by themselves — candidacy rules and
the human inbox still apply.

## 3. Rules for emitters (card authors / the card generator)

- **MUST NOT** tag the player character under any name.
- **SHOULD** tag a durable entity in the message where it is introduced;
  re-tagging on later appearances is allowed and harmless (idempotent).
- **SHOULD** place the tag immediately after the entity's first mention, or
  gather tags at the end of the message — either is fine.
- **SHOULD** reuse names exactly as given in the world roster / known-entities
  context when the entity is already established (this is the virtuous cycle:
  established names in, consistent tags out).
- **SHOULD NOT** tag scenery, one-off props, or generics — tags assert
  durability. As a guide: would a human keep a lorebook entry for it?
- **SHOULD** keep it to at most ~5 tags per message.

## 4. Rules for parsers (normative for the M6 implementation)

- Recognition pattern (case-insensitive on `KIND`):
  `\((NPC|LOC|ITEM|FACTION|EVENT)(#[A-Za-z0-9_-]{1,16})?\s*:\s*[^)]*\)`
- **Lenient, silent, never disruptive**: a malformed or unknown tag is
  ordinary prose — ignored, never an error, never surfaced to the reader as a
  problem. Specifically:
  - unknown `KIND` → not a hint; leave the text alone;
  - empty name segment → ignore the tag;
  - empty alias segments → drop the segments, keep the tag;
  - unclosed `(NPC: …` with no `)` in the same message → not a hint;
  - duplicate tags for one entity in one message → union the aliases.
- **Display stripping**: recognized tags (and one adjacent space) are removed
  from *rendered display only*. `message.mes` MUST retain them — they are the
  parse source, and prose round-trips (edits, branches, exports) must not
  lose them.
- Parsing is deterministic and runs before (and regardless of) any LLM call.

## 5. Cooperative-card marker

A cooperative card SHOULD declare itself in V2 card data extension fields:

```json
"extensions": { "openworld": { "hints": "1" } }
```

`"1"` is this grammar version. The extension MAY use the marker to surface
"cooperative card detected"; the parser runs on prose evidence alone either
way, so the marker is informative, not load-bearing. Absent marker + valid
tags = treat as v1.

## 6. Reserved (tolerated by v1 parsers, not yet assigned meaning)

- **Stable entity ids**: `(NPC#b7k2: Bram Aldercott)` — an opaque id after
  `#` on the kind. Reserved for the §6 stretch goal (a card re-emitting a
  consistent id collapses identity resolution to a lookup). v1 parsers MUST
  accept the syntax and MAY ignore the id.
- **`::` inside segments** (e.g. `(LOC: Thornwick :: Gilded Anvil)`) —
  reserved for containment/relations. v1 parsers MUST treat the full segment
  text as a plain name/alias or ignore the tag; emitters SHOULD NOT use it yet.
- Additional `KIND` keywords may be added in later minor revisions; parsers
  already ignore unknown kinds by rule, so this is non-breaking.

## 7. Non-goals of v1

Facts in tags, salience levels in tags, relations, multi-message spans,
player tagging, and any syntax requiring the reader-visible prose to change
meaning when tags are stripped. A message with its tags removed MUST read as
complete, natural prose.
