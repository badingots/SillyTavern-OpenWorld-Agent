import type { ExtractedEntity } from './types.js';
import type { ExtractionResponse } from './schema.js';

const PRONOUNS = new Set(['he', 'she', 'they', 'you', 'it', 'him', 'her', 'his', 'hers', 'them', 'i', 'me', 'we', 'us']);
const normalize = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Code-level backstops behind the prompt rules (P5's spirit: the prompt asks,
 * the code enforces). Probe findings, each:
 *  - drop player-named entities (rule 7 backstop)
 *  - drop bare-pronoun aliases (14% of aliases pre-fix)
 *  - merge within-response duplicates ("Margot Hale" + "M" was real)
 *  - cap list sizes
 */
export function postprocessEntities(response: ExtractionResponse, playerNames: string[]): ExtractedEntity[] {
    const playerSet = new Set(playerNames.map(normalize).filter(Boolean));
    const out: ExtractedEntity[] = [];
    const byName = new Map<string, ExtractedEntity>();

    for (const raw of response.entities) {
        const name = raw.name.trim();
        if (!name) continue;
        if (playerSet.has(normalize(name))) continue;

        const aliases = raw.aliases
            .map((a) => a.trim())
            .filter((a) => a && !PRONOUNS.has(normalize(a)) && normalize(a) !== normalize(name) && !playerSet.has(normalize(a)))
            .slice(0, 8);

        const entity: ExtractedEntity = {
            kind: raw.kind,
            name,
            aliases,
            salience: raw.salience,
            facts: raw.facts.map((f) => f.trim()).filter(Boolean).slice(0, 12),
            relations: raw.relations.filter((r) => r.to.trim() && r.type.trim()).slice(0, 8),
        };

        // Within-response dedup: same normalized name, or new name matching an
        // existing entity's alias set → merge into the first occurrence.
        const key = normalize(name);
        let target = byName.get(key) ?? null;
        if (!target) {
            for (const existing of out) {
                if (existing.aliases.some((a) => normalize(a) === key) || entity.aliases.some((a) => normalize(a) === normalize(existing.name))) {
                    target = existing;
                    break;
                }
            }
        }
        if (target) {
            mergeInto(target, entity);
        } else {
            out.push(entity);
            byName.set(key, entity);
        }
    }
    return out;
}

const SALIENCE_RANK = { incidental: 0, notable: 1, central: 2 } as const;

function mergeInto(target: ExtractedEntity, extra: ExtractedEntity): void {
    const seen = new Set([normalize(target.name), ...target.aliases.map(normalize)]);
    for (const a of [extra.name, ...extra.aliases]) {
        if (!seen.has(normalize(a))) { target.aliases.push(a); seen.add(normalize(a)); }
    }
    const facts = new Set(target.facts.map(normalize));
    for (const f of extra.facts) if (!facts.has(normalize(f))) target.facts.push(f);
    if (SALIENCE_RANK[extra.salience] > SALIENCE_RANK[target.salience]) target.salience = extra.salience;
    target.relations.push(...extra.relations);
}
