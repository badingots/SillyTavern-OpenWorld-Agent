import { describe, expect, it } from 'vitest';
import { nameTokens, resolveEntity, tokenContainment, trigramJaccard } from './identity.js';
import { createEntity } from './registry.js';
import type { EntityKind, Ledger } from './types.js';

function ledgerWith(entities: { kind: EntityKind; canonical: string; aliases?: string[] }[]): Ledger {
    const ledger: Ledger = { v: 1, worldId: 'w', displayName: 'W', prefix: 'W', rev: 0, registry: {}, inbox: [] };
    for (const e of entities) createEntity(ledger, e);
    return ledger;
}

describe('nameTokens', () => {
    it('strips edge punctuation and stopwords', () => {
        expect(nameTokens('The Gilded Anvil')).toEqual(['gilded', 'anvil']);
        expect(nameTokens('Wendy C.')).toEqual(['wendy', 'c']);
        expect(nameTokens('the')).toEqual([]);
    });
});

describe('tokenContainment (band 3)', () => {
    it('short form contained in full name', () => {
        expect(tokenContainment('Bram', 'Bram Aldercott')).toBe(true);
        expect(tokenContainment('Sister Maelle', 'Maelle')).toBe(true);
        expect(tokenContainment('Ida', 'Ida Joyce')).toBe(true); // 3-char given names are real
    });
    it('guard: bare articles and initials never match', () => {
        expect(tokenContainment('the', 'The Gilded Anvil')).toBe(false);
        expect(tokenContainment('C.', 'Wendy Colwell')).toBe(false);
    });
    it('abbreviation is not containment: Wendy C. vs Wendy Colwell', () => {
        expect(tokenContainment('Wendy C.', 'Wendy Colwell')).toBe(false);
    });
});

describe('trigramJaccard (band 4 metric)', () => {
    it('does not degenerate on short names the way word-bigrams do', () => {
        expect(trigramJaccard('Bram', 'Bram Aldercott')).toBeGreaterThan(0);
        expect(trigramJaccard('Bram', 'Bram')).toBe(1);
    });
    it('spelling drift lands in the ambiguity band', () => {
        const s = trigramJaccard('Bram Aldercott', 'Bramm Aldercot');
        expect(s).toBeGreaterThanOrEqual(0.55);
        expect(s).toBeLessThan(0.85);
    });
    it('the boat is not the person: Wendy C. vs Wendy Colwell stays below the band', () => {
        expect(trigramJaccard('Wendy C.', 'Wendy Colwell')).toBeLessThan(0.55);
    });
});

describe('resolveEntity — the ladder', () => {
    it('band 1: exact canonical or alias, regardless of kind', () => {
        const ledger = ledgerWith([{ kind: 'character', canonical: 'Bram Aldercott', aliases: ['the innkeeper'] }]);
        expect(resolveEntity(ledger, ['bram aldercott'], 'character').band).toBe(1);
        const viaAlias = resolveEntity(ledger, ['The Innkeeper'], 'character');
        expect(viaAlias.entity?.canonical).toBe('Bram Aldercott');
        // Exact match crosses kinds — kind reconciliation is candidacy's job.
        expect(resolveEntity(ledger, ['Bram Aldercott'], 'location').band).toBe(1);
    });

    it('band 3: containment, same kind only', () => {
        const ledger = ledgerWith([{ kind: 'character', canonical: 'Bram Aldercott' }]);
        const hit = resolveEntity(ledger, ['Bram'], 'character');
        expect(hit.band).toBe(3);
        expect(hit.entity?.canonical).toBe('Bram Aldercott');
        // Same short name as a location does NOT fuzzy-match the character.
        expect(resolveEntity(ledger, ['Bram'], 'location').entity).toBeNull();
    });

    it('band 3 is asymmetric: a long observed name never resolves through a short alias', () => {
        const ledger = ledgerWith([{ kind: 'character', canonical: 'Merle Foss', aliases: ['Merle'] }]);
        // Short mention into long canonical: fine.
        expect(resolveEntity(ledger, ['Merle'], 'character').band).toBe(1); // exact alias
        // A DIFFERENT Merle must not be swallowed by the alias — new entity,
        // and candidacy escalates the doubt as a merge question.
        const cooper = resolveEntity(ledger, ['Merle Cooper'], 'character');
        expect(cooper.entity).toBeNull();
        // Long observed form MAY swallow the canonical (Sister Maelle ⊇ Maelle).
        const ledger2 = ledgerWith([{ kind: 'character', canonical: 'Maelle' }]);
        expect(resolveEntity(ledger2, ['Sister Maelle'], 'character').band).toBe(3);
    });

    it('band 4 ambiguity: spelling drift yields no match plus a merge candidate', () => {
        const ledger = ledgerWith([{ kind: 'character', canonical: 'Bram Aldercott' }]);
        const r = resolveEntity(ledger, ['Bramm Aldercot'], 'character');
        expect(r.entity).toBeNull();
        expect(r.band).toBe(4);
        expect(r.ambiguous).toHaveLength(1);
        expect(r.ambiguous[0]!.entity.canonical).toBe('Bram Aldercott');
    });

    it('band 4 resolve: near-identical names above the upper bound resolve outright', () => {
        const ledger = ledgerWith([{ kind: 'character', canonical: 'Bramm Aldercot' }]);
        const r = resolveEntity(ledger, ['Bramm Aldercots'], 'character');
        expect(r.band).toBe(4);
        expect(r.entity?.canonical).toBe('Bramm Aldercot');
    });

    it('band 5: distinct entities stay distinct (the live Wendy case)', () => {
        const ledger = ledgerWith([{ kind: 'character', canonical: 'Wendy Colwell' }]);
        const r = resolveEntity(ledger, ['Wendy C.'], 'item'); // the boat
        expect(r.entity).toBeNull();
        expect(r.ambiguous).toHaveLength(0);
    });

    it('merged entities are invisible to every band', () => {
        const ledger = ledgerWith([{ kind: 'character', canonical: 'Bram Aldercott' }]);
        Object.values(ledger.registry)[0]!.state = 'merged';
        expect(resolveEntity(ledger, ['Bram Aldercott'], 'character').entity).toBeNull();
    });
});
