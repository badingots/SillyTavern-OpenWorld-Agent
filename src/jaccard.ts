/**
 * Word-bigram Jaccard similarity — Multihog's jaccardSimilarity, for CONTENT
 * lines only. §6 documents why this must never be used on names (short names
 * degenerate to 0.0); name similarity lives in the identity ladder (M3).
 */

/** Word bigrams, timestamps like "[Day 2, 11:42]" stripped. */
export function bigrams(text: string): Set<string> {
    const words = text.toLowerCase().replace(/\[[^\]]*\]/g, '').trim().split(/\s+/).filter(Boolean);
    const out = new Set<string>();
    for (let i = 0; i < words.length - 1; i++) out.add(`${words[i]} ${words[i + 1]}`);
    return out;
}

export function jaccardSimilarity(a: string, b: string): number {
    const setA = bigrams(a);
    const setB = bigrams(b);
    if (setA.size === 0 && setB.size === 0) return 0;
    let intersection = 0;
    for (const x of setA) if (setB.has(x)) intersection++;
    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
}

/**
 * Which candidate facts are genuinely NEW against existing lines?
 * (Candidacy's update-detection; also the append dedup §11.)
 */
export function newFacts(candidates: string[], existingLines: string[], threshold = 0.6): string[] {
    return candidates.filter((fact) => {
        const norm = fact.trim();
        if (norm.length < 8) return false;
        return !existingLines.some((line) => jaccardSimilarity(norm, line) >= threshold);
    });
}
