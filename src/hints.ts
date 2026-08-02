import type { EntityKind, ExtractedEntity } from './types.js';

/**
 * The hint parser (M6) — implements the frozen v1 contract in
 * Docs/HintGrammar.md, whose §4 leniency rules are normative here: a
 * malformed or unknown tag is ordinary prose, ignored silently, never an
 * error. Hints are an accelerator, never a requirement (§5 Stage 1b).
 */

const KIND_MAP: Record<string, EntityKind> = {
    NPC: 'character', LOC: 'location', ITEM: 'item', FACTION: 'faction', EVENT: 'event',
};

/** Spec §4 recognition pattern. The #id is reserved syntax — captured, unused (spec §6). */
const HINT_RE = /\((NPC|LOC|ITEM|FACTION|EVENT)(#[A-Za-z0-9_-]{1,16})?\s*:\s*([^)]*)\)/gi;
const HINT_TEST = /\((NPC|LOC|ITEM|FACTION|EVENT)(#[A-Za-z0-9_-]{1,16})?\s*:/i;

export interface Hint {
    kind: EntityKind;
    name: string;
    aliases: string[];
    /** Reserved stable id (spec §6) — recorded, not yet consumed. */
    id: string | null;
}

export const hasHints = (text: string): boolean => HINT_TEST.test(text);

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function parseHints(text: string): Hint[] {
    const out: Hint[] = [];
    const byKey = new Map<string, Hint>();
    for (const m of text.matchAll(HINT_RE)) {
        const kind = KIND_MAP[m[1]!.toUpperCase()]!;
        const segments = m[3]!.split('|').map((s) => s.trim());
        const name = segments[0] ?? '';
        if (!name) continue; // empty name → ignore the tag (spec §4)
        const aliases: string[] = [];
        const seen = new Set([norm(name)]);
        for (const a of segments.slice(1)) {
            if (!a || seen.has(norm(a))) continue; // empty segments dropped (spec §4)
            seen.add(norm(a));
            aliases.push(a);
        }
        const key = `${kind}|${norm(name)}`;
        const existing = byKey.get(key);
        if (existing) {
            // Duplicate tags for one entity in one message → union the aliases (spec §4).
            const have = new Set([norm(existing.name), ...existing.aliases.map(norm)]);
            for (const a of aliases) if (!have.has(norm(a))) { existing.aliases.push(a); have.add(norm(a)); }
        } else {
            const hint: Hint = { kind, name, aliases, id: m[2] ? m[2].slice(1) : null };
            byKey.set(key, hint);
            out.push(hint);
        }
    }
    return out;
}

/**
 * Display stripping (spec §4): recognized tags and one adjacent space vanish
 * from RENDERED text only — the caller must never write this back to
 * message.mes, which is the parse source.
 */
export function stripHints(text: string): string {
    return text
        .replace(/ ?\((?:NPC|LOC|ITEM|FACTION|EVENT)(?:#[A-Za-z0-9_-]{1,16})?\s*:\s*[^)]*\)/gi, '')
        .replace(/[ \t]+([.,;!?])/g, '$1')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+$/gm, '');
}

/**
 * The §5 Stage 1b union, code-enforced: hint-derived kind and aliases WIN on
 * conflict, a tagged entity the extractor missed is added (recall), and a
 * tagged entity is at minimum `notable`. The player backstop applies to hints
 * too — the spec forbids tagging the player, and the code enforces it.
 */
export function mergeHints(entities: ExtractedEntity[], hints: Hint[], playerNames: string[]): ExtractedEntity[] {
    const player = new Set(playerNames.map(norm).filter(Boolean));
    const out = entities.map((e) => ({ ...e, aliases: [...e.aliases] }));
    for (const hint of hints) {
        if (player.has(norm(hint.name))) continue;
        const hintNames = new Set([norm(hint.name), ...hint.aliases.map(norm)]);
        const target = out.find((e) => [e.name, ...e.aliases].some((n) => hintNames.has(norm(n))));
        if (target) {
            target.kind = hint.kind; // hints are authoritative for kind (§5 1b)
            const have = new Set([norm(target.name), ...target.aliases.map(norm)]);
            for (const a of [hint.name, ...hint.aliases]) {
                if (!have.has(norm(a)) && !player.has(norm(a))) { target.aliases.push(a); have.add(norm(a)); }
            }
            if (target.salience === 'incidental') target.salience = 'notable'; // salience floor
        } else {
            out.push({
                kind: hint.kind,
                name: hint.name,
                aliases: hint.aliases.filter((a) => !player.has(norm(a))),
                salience: 'notable',
                facts: [],
                relations: [],
            });
        }
    }
    return out;
}

/** Prompt seed block: "the narrator explicitly tagged these" (§5 Stage 1b). */
export function hintsBlock(hints: Hint[]): string {
    if (!hints.length) return '';
    const lines = hints.map((h) => {
        const aka = h.aliases.length ? ` (aka ${h.aliases.join(', ')})` : '';
        return `- ${h.name} [${h.kind}]${aka}`;
    });
    return `NARRATOR TAGS (authoritative for kind and names; still extract the facts yourself):\n${lines.join('\n')}`;
}
