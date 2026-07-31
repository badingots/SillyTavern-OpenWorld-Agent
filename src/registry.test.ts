import { describe, expect, it } from 'vitest';
import { createEntity, findByName, addAlias, recordProjection } from './registry.js';
import type { Ledger } from './types.js';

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
        expect(findByName(ledger, 'Bram')).toBeNull(); // exact only at M0 — ladder is M3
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

    it('recordProjection sets entryRef {kind,uid} — never a book name (§7.3)', () => {
        const ledger = emptyLedger();
        const e = createEntity(ledger, { kind: 'location', canonical: 'The Gilded Anvil' });
        recordProjection(e, 'location', 12, '[CORE]\nA tavern.\n[/CORE]');
        expect(e.entryRef).toEqual({ kind: 'location', uid: 12 });
        expect(e.state).toBe('promoted');
        expect(e.projHash).toMatch(/^[0-9a-f]{8}$/);
    });
});
