/**
 * WI key selection — the minimal key-quality heuristic (flagged in M2 when
 * Duke's entry got "the dog" as a trigger key). A lorebook key fires entry
 * injection on every whole-word match in recent chat, so generic descriptor
 * phrases over-fire badly. Aliases always stay on the registry entity for
 * identity resolution (§6) — this only gates which of them become KEYS.
 *
 * The signal: the extractor records aliases with their in-prose
 * capitalization. A referential alias carries a capital or digit somewhere
 * ("Black Lab", "Auntie", "apartment 5B", "Merle Foss's house"); a generic
 * descriptor is all lowercase ("the dog", "sea captain", "the house").
 * Cheap, deterministic, and honest about its limits: "old Lab" survives
 * because the breed is capitalized — the full treatment is M4 roster work.
 */

/** Would this alias make a reliable trigger key? */
export function isSpecificKey(alias: string): boolean {
    const trimmed = alias.trim();
    if (trimmed.length < 2) return false;
    return /[A-Z0-9]/.test(trimmed);
}

/** Canonical first, then specific aliases, case-insensitively deduped, capped. */
export function selectKeys(canonical: string, aliases: string[], max = 6): string[] {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const candidate of [canonical, ...aliases]) {
        const trimmed = candidate.trim();
        if (!trimmed) continue;
        const norm = trimmed.toLowerCase();
        if (seen.has(norm)) continue;
        if (trimmed !== canonical.trim() && !isSpecificKey(trimmed)) continue;
        seen.add(norm);
        keys.push(trimmed);
        if (keys.length >= max) break;
    }
    return keys;
}
