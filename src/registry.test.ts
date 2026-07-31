import { describe, expect, it } from 'vitest';
import { createEntity, findByName, addAlias, mergeEntities, recordProjection } from './registry.js';
import type { Ledger, Proposal } from './types.js';

function emptyLedger(): Ledger {
    return { v: 1, worldId: 'w_test', displayName: 'Test', prefix: 'Test', rev: 0, registry: {}, inbox: [] };
}

describe('registry', () => {
    it('creates entities with opaque ids and display slugs', () => {
        const ledger = emptyLedger();
        const e = createEntity(ledger, { kind: 'character', canonical: 'Bram Aldercott', blurb: 'innkeeper' });
        expect(e.id).toMatch(/^e_/);
        expect(e.slug).toBe('bram-aldercott');
        expect(e.state).toBe('candidate');
        expect(ledger.registry[e.id]).toBe(e);
    });

    it('finds by canonical or alias, normalized; ignores merged entities', () => {
        const ledger = emptyLedger();
        const e = createEntity(ledger, { kind: 'character', canonical: 'Bram Aldercott', aliases: ['the innkeeper'] });
        expect(findByName(ledger, '  bram   aldercott ')).toBe(e);
        expect(findByName(ledger, 'THE INNKEEPER')).toBe(e);
        expect(findByName(ledger, 'Bram')).toBeNull(); // exact only — fuzzy bands live in identity.ts
        e.state = 'merged';
        expect(findByName(ledger, 'Bram Aldercott')).toBeNull();
    });

    it('addAlias dedupes against canonical and existing aliases', () => {
        const ledger = emptyLedger();
        const e = createEntity(ledger, { kind: 'character', canonical: 'Bram' });
        addAlias(e, 'bram');
        addAlias(e, 'the innkeeper');
        addAlias(e, 'The Innkeeper');
        expect(e.aliases).toEqual(['the innkeeper']);
    });

    it('mergeEntities: aliases transfer, decided proposals re-point, pending supersede, loser tombstones', () => {
        const ledger = emptyLedger();
        const survivor = createEntity(ledger, { kind: 'character', canonical: 'Bram Aldercott' });
        const loser = createEntity(ledger, { kind: 'character', canonical: 'Bramm Aldercot', aliases: ['the innkeeper'] });
        const mk = (over: Partial<Proposal>): Proposal => ({
            pid: 'p', kind: 'create', entityId: loser.id, status: 'approved', evidence: [],
            trigger: null, decidedAt: 1, decidedPayload: null,
            payload: { kind: 'character', uid: null, label: 'Bramm Aldercot', keys: [], core: {}, chronicle: [] },
            ...over,
        });
        ledger.inbox = [
            mk({ pid: 'p1' }),
            mk({ pid: 'p2', kind: 'update', status: 'pending', decidedAt: null }),
            mk({ pid: 'p3', kind: 'merge', status: 'approved' }), // the merge itself: untouched
        ];
        const { repointed } = mergeEntities(ledger, loser.id, survivor.id, 99);
        expect(repointed).toBe(1);
        expect(ledger.inbox[0]!.entityId).toBe(survivor.id);
        expect(ledger.inbox[1]!.status).toBe('superseded');
        expect(ledger.inbox[2]!.entityId).toBe(loser.id); // merge proposal keeps its record
        expect(survivor.aliases).toEqual(['Bramm Aldercot', 'the innkeeper']);
        expect(loser.state).toBe('merged');
        expect(loser.mergedInto).toBe(survivor.id);
        expect(loser.entryRef).toBeNull();
        expect(findByName(ledger, 'the innkeeper')).toBe(survivor);
    });

    it('recordProjection sets entryRef {kind,uid} — never a book name (§7.3)', () => {
        const ledger = emptyLedger();
        const e = createEntity(ledger, { kind: 'location', canonical: 'The Gilded Anvil' });
        recordProjection(e, 'location', 12, '[CORE]\nA tavern.\n[/CORE]');
        expect(e.entryRef).toEqual({ kind: 'location', uid: 12 });
        expect(e.state).toBe('promoted');
        expect(e.projHash).toMatch(/^[0-9a-f]{8}$/);
    });
});
