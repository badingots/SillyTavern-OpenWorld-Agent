import type { Ledger, StMessage } from './types.js';

/**
 * Extraction prompt v1 — graduated from probe/prompt.txt (validated in the
 * probe) plus the two §5 Stage 1 context blocks: the rolling window and the
 * known-entity index, and the player line for rule 7.
 */

export const EXTRACTION_RULES = `You are an entity extractor for a roleplay chat log. You will be given a TARGET message and a few CONTEXT messages that precede it.

Your job: identify durable narrative entities in the TARGET message — characters, locations, items, factions, and events — and report them as structured JSON.

RULES

1. Extract from the TARGET message only. CONTEXT exists solely to resolve names and pronouns.
2. Most messages introduce nothing worth recording. Returning an empty entities list is a normal, correct, and common output. Do not invent significance to have something to report.
3. Record only facts that are stated or directly shown in the TARGET message. Never infer backstory, motives, or relationships that the text does not establish. An entry with fewer, certain facts is better than one with plausible guesses.
4. Names: use the fullest form of the name available anywhere in TARGET or CONTEXT — and if the entity appears in KNOWN ENTITIES, use exactly that name. Put other referring expressions actually used in the text (nicknames, titles, descriptors, identifying labels like an apartment number) in aliases. Never list bare pronouns (he, she, they, you, it, him, her) as aliases — resolve them to the name and discard the pronoun.
5. Facts: short, one clause each, past tense, concrete. No flavor commentary.
6. Salience — assign per entity:
   - central: named, and acts or is acted upon in a way that changes state (speaks with intent, makes a decision, is the subject of the scene), and plausibly recurs.
   - notable: named, or specifically described with distinguishing detail, but passive in this message; or an unnamed entity clearly built to recur.
   - incidental: generic, unnamed, scenery, or one-off props. Use sparingly; when in doubt between omitting and incidental, omit.
7. The player character is NOT an entity. The PLAYER line names them — never create an entity for the player under any name, alias, or descriptor; resolve references to them and omit the entity. Record facts involving the player as relations on the OTHER entity.
8. Events are only entities when they are discrete, referable happenings (a fire, a betrayal, a festival) — not routine actions.
9. relations: only relationships the text establishes (owns, located_in, member_of, ally_of, enemy_of, family_of). Use the related entity's name as it appears.
10. when: if the TARGET message states or clearly implies an in-world time, record it as written; otherwise null.`;

const MAX_KNOWN_ENTITIES = 100;

/** The keyring-lite (§5): names + aliases only, never content bodies. */
export function knownEntitiesBlock(ledger: Ledger | null): string {
    if (!ledger) return '';
    const lines: string[] = [];
    for (const e of Object.values(ledger.registry)) {
        if (e.state === 'merged' || e.state === 'blacklisted') continue;
        const aka = e.aliases.length ? ` (aka ${e.aliases.join(', ')})` : '';
        lines.push(`- ${e.canonical}${aka} [${e.kind}]`);
        if (lines.length >= MAX_KNOWN_ENTITIES) break;
    }
    if (!lines.length) return '';
    return `KNOWN ENTITIES (reuse these exact names when they appear):\n${lines.join('\n')}`;
}

export function playerBlock(playerNames: string[]): string {
    const names = playerNames.filter(Boolean);
    if (!names.length) return '';
    return `PLAYER: The player character is ${names.join(' / ')}. Never create an entity for them (rule 7).`;
}

const formatMessage = (m: StMessage): string => `[${m.name ?? '?'}]: ${m.mes}`;

/** CONTEXT window + TARGET, exactly the probe harness shape. */
export function buildUserText(chat: StMessage[], index: number, windowSize: number): string {
    const from = Math.max(0, index - windowSize);
    const window = chat.slice(from, index);
    const parts: string[] = [];
    if (window.length) {
        parts.push(`CONTEXT (for resolving names and pronouns only):\n${window.map(formatMessage).join('\n\n')}`);
    }
    parts.push(`TARGET (extract entities from this message only):\n${formatMessage(chat[index]!)}`);
    return parts.join('\n\n');
}

export function buildSystemPrompt(ledger: Ledger | null, playerNames: string[]): string {
    return [EXTRACTION_RULES, playerBlock(playerNames), knownEntitiesBlock(ledger)]
        .filter(Boolean)
        .join('\n\n');
}

/** Fallback instruction when native structured output failed (§5 ladder step 2). */
export const JSON_FALLBACK_INSTRUCTION = `Respond with ONLY a JSON object, no prose, no code fences, matching exactly:
{"when": string|null, "entities": [{"kind": "character|location|item|faction|event", "name": string, "aliases": string[], "salience": "incidental|notable|central", "facts": string[], "relations": [{"to": string, "type": string}]}]}`;

// ---------- Request packing (§5 batch axis B — M1.5) ----------

export const PACKED_ADDENDUM = `PACKED REQUEST: this request contains SEVERAL target messages, each marked "=== TARGET <id> ===". Apply all rules to each target independently — extract each target's entities from that target message only; everything above a target (context and earlier targets) may resolve its names and pronouns. Return one results element per target carrying its exact id. Include EVERY target id exactly once, even when its entities list is empty.`;

export function buildPackedSystemPrompt(ledger: Ledger | null, playerNames: string[]): string {
    return [EXTRACTION_RULES, PACKED_ADDENDUM, playerBlock(playerNames), knownEntitiesBlock(ledger)]
        .filter(Boolean)
        .join('\n\n');
}

/**
 * The packed user text: a shared CONTEXT window before the first target, then
 * every message from first to last target in order — targets marked with their
 * owMsgId, gap messages folded in as context lines. `ids` must align with
 * `indices` (owMsgId per target).
 */
export function buildPackedUserText(chat: StMessage[], indices: number[], ids: string[], windowSize: number): string {
    const first = indices[0]!;
    const last = indices[indices.length - 1]!;
    const targetAt = new Map<number, string>();
    indices.forEach((idx, n) => targetAt.set(idx, ids[n]!));

    const parts: string[] = [];
    const from = Math.max(0, first - windowSize);
    const lead = chat.slice(from, first);
    if (lead.length) {
        parts.push(`CONTEXT (for resolving names and pronouns only):\n${lead.map(formatMessage).join('\n\n')}`);
    }
    for (let i = first; i <= last; i++) {
        const message = chat[i];
        if (!message) continue;
        const id = targetAt.get(i);
        parts.push(id
            ? `=== TARGET ${id} ===\n${formatMessage(message)}`
            : `CONTEXT:\n${formatMessage(message)}`);
    }
    return parts.join('\n\n');
}

export const PACKED_JSON_FALLBACK_INSTRUCTION = `Respond with ONLY a JSON object, no prose, no code fences, matching exactly:
{"results": [{"id": string, "when": string|null, "entities": [{"kind": "character|location|item|faction|event", "name": string, "aliases": string[], "salience": "incidental|notable|central", "facts": string[], "relations": [{"to": string, "type": string}]}]}]}
One results element per TARGET, carrying that target's exact id.`;
