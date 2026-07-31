import type { EntityKind, Ledger, RegistryEntity } from './types.js';

/**
 * The §6 identity ladder — resolve cheaply where confident, escalate ambiguity
 * to the inbox rather than guessing. Bands, cheapest first:
 *
 *   1/2. Exact normalized match on canonical or any alias (the observation's
 *        names already include its aliases, so both spec bands are one pass).
 *   3.   Token containment — "Bram" ⊆ "Bram Aldercott" — same kind only.
 *   4.   Character-trigram Jaccard on normalized names, same kind only:
 *        ≥ RESOLVE_AT is spelling-drift-close-enough to resolve outright;
 *        [AMBIGUOUS_AT, RESOLVE_AT) surfaces a merge proposal instead.
 *   5.   Below the band → new entity.
 *
 * Word-bigram Jaccard (jaccard.ts) is deliberately NOT used here: on 1–2-word
 * names it degenerates to 0.0 and would recreate the duplicates this ladder
 * exists to prevent. Two metrics, two jobs (§6).
 */

export const RESOLVE_AT = 0.85;
export const AMBIGUOUS_AT = 0.55;

const normalize = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Words that must never carry a containment match on their own. */
const STOPWORDS = new Set(['the', 'a', 'an', 'of', 'and', 'la', 'le', 'el']);

/** Meaning-bearing tokens, punctuation stripped from the edges. */
export function nameTokens(name: string): string[] {
    return normalize(name)
        .split(' ')
        .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
        .filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

/**
 * Band 3: one name's token set contains the other's. Guard: the contained
 * form must be multi-token or a single token ≥ 3 chars after stopword
 * stripping — so bare articles and initials ("C.") can't match everything.
 */
export function tokenContainment(a: string, b: string): boolean {
    const ta = nameTokens(a);
    const tb = nameTokens(b);
    if (ta.length === 0 || tb.length === 0) return false;
    const [small, large] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
    if (small.length === 1 && small[0]!.length < 3) return false;
    const largeSet = new Set(large);
    return small.every((t) => largeSet.has(t));
}

/** Directed containment: a's tokens all appear in b (a is the short form). Same guard as above. */
export function isSubsetOf(a: string, b: string): boolean {
    const ta = nameTokens(a);
    const tb = nameTokens(b);
    if (ta.length === 0 || ta.length > tb.length) return false;
    if (ta.length === 1 && ta[0]!.length < 3) return false;
    const large = new Set(tb);
    return ta.every((t) => large.has(t));
}

/** "Guard 1" vs "Guard 2": names identical except for numerals are distinct on purpose. */
export function digitTwins(a: string, b: string): boolean {
    const fa = nameTokens(a).join(' ');
    const fb = nameTokens(b).join(' ');
    if (fa === fb) return false;
    return fa.replace(/\d+/g, '') === fb.replace(/\d+/g, '');
}

export function trigrams(name: string): Set<string> {
    const s = nameTokens(name).join(' ');
    const out = new Set<string>();
    for (let i = 0; i <= s.length - 3; i++) out.add(s.slice(i, i + 3));
    return out;
}

/** Band 4 metric: character-trigram Jaccard. 0 when either side is too short to compare. */
export function trigramJaccard(a: string, b: string): number {
    const ta = trigrams(a);
    const tb = trigrams(b);
    if (ta.size === 0 || tb.size === 0) return 0;
    let intersection = 0;
    for (const t of ta) if (tb.has(t)) intersection++;
    const union = ta.size + tb.size - intersection;
    return union === 0 ? 0 : intersection / union;
}

export interface Resolution {
    entity: RegistryEntity | null;
    /** Which rung resolved it (5 = none did). */
    band: 1 | 3 | 4 | 5;
    /** Best trigram score behind a band-4 outcome. */
    score: number;
    /** Band-4 ambiguity: similar enough to ask, not enough to assume. Best first. */
    ambiguous: { entity: RegistryEntity; score: number }[];
}

/**
 * Run the ladder for one observed mention-stream (all its names and aliases)
 * against the registry. Fuzzy bands (3–4) only consider same-kind entities;
 * exact matches resolve regardless of kind (kind reconciliation is candidacy's
 * job, not identity's).
 */
export function resolveEntity(ledger: Ledger, names: string[], kind: EntityKind): Resolution {
    const needles = [...new Set(names.map(normalize).filter(Boolean))];
    const live = Object.values(ledger.registry).filter((e) => e.state !== 'merged');

    // Bands 1/2: exact.
    for (const entity of live) {
        const haystack = [entity.canonical, ...entity.aliases].map(normalize);
        if (needles.some((n) => haystack.includes(n))) {
            return { entity, band: 1, score: 1, ambiguous: [] };
        }
    }

    // Band 3: token containment, same kind — asymmetric on purpose. A short
    // observed form may resolve INTO any longer registry name ("Bram" ⊆ "Bram
    // Aldercott"), and a longer observed form may swallow the CANONICAL
    // ("Sister Maelle" ⊇ "Maelle") — but never a mere alias: "Merle Cooper"
    // must not silently resolve to Merle Foss through the bare alias "Merle".
    // That case falls through and escalates as a merge question instead.
    for (const entity of live) {
        if (entity.kind !== kind) continue;
        const haystack = [entity.canonical, ...entity.aliases];
        const hit = names.some((n) =>
            haystack.some((h) => isSubsetOf(n, h)) || isSubsetOf(entity.canonical, n));
        if (hit) return { entity, band: 3, score: 1, ambiguous: [] };
    }

    // Band 4: trigram similarity, same kind.
    const scored: { entity: RegistryEntity; score: number }[] = [];
    for (const entity of live) {
        if (entity.kind !== kind) continue;
        const haystack = [entity.canonical, ...entity.aliases];
        let best = 0;
        for (const n of names) for (const h of haystack) {
            if (digitTwins(n, h)) continue;
            const s = trigramJaccard(n, h);
            if (s > best) best = s;
        }
        if (best >= AMBIGUOUS_AT) scored.push({ entity, score: best });
    }
    scored.sort((a, b) => b.score - a.score);

    const top = scored[0];
    if (top && top.score >= RESOLVE_AT) {
        return { entity: top.entity, band: 4, score: top.score, ambiguous: [] };
    }
    if (top) {
        return { entity: null, band: 4, score: top.score, ambiguous: scored };
    }
    return { entity: null, band: 5, score: 0, ambiguous: [] };
}
