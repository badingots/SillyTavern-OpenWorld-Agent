import { describe, expect, it } from 'vitest';
import { parseContent, renderContent } from './books.js';
import { rosterContent } from './roster.js';
import { createEntity } from './registry.js';
import type { Ledger } from './types.js';

function emptyLedger(): Ledger {
    return { v: 1, worldId: 'w', displayName: 'W', prefix: 'W', rev: 0, registry: {}, inbox: [] };
}

describe('rosterContent (§12)', () => {
    it('promoted entities only — candidates never reach the narrator through a side door', () => {
        const ledger = emptyLedger();
        const bram = createEntity(ledger, { kind: 'character', canonical: 'Bram Aldercott', blurb: 'innkeeper of the Gilded Anvil' });
        bram.state = 'promoted';
        createEntity(ledger, { kind: 'character', canonical: 'Unapproved Rando', blurb: 'lurker' }); // stays candidate
        const rejected = createEntity(ledger, { kind: 'location', canonical: 'Nowhere' });
        rejected.state = 'rejected';
        expect(rosterContent(ledger)).toBe('Known to this world: Bram Aldercott (innkeeper of the Gilded Anvil)');
    });

    it('null when nothing is promoted; blurbless entities list bare', () => {
        const ledger = emptyLedger();
        expect(rosterContent(ledger)).toBeNull();
        const e = createEntity(ledger, { kind: 'item', canonical: 'brass key' });
        e.state = 'promoted';
        expect(rosterContent(ledger)).toBe('Known to this world: brass key');
    });

    it('joins with the §12 separator', () => {
        const ledger = emptyLedger();
        for (const name of ['Ada', 'Bec']) {
            const e = createEntity(ledger, { kind: 'character', canonical: name, blurb: 'x' });
            e.state = 'promoted';
        }
        expect(rosterContent(ledger)).toBe('Known to this world: Ada (x) · Bec (x)');
    });
});

describe('parseContent — inverse of renderContent', () => {
    it('round-trips core + chronicle', () => {
        const core = { Role: 'innkeeper', Appearance: 'weathered hands' };
        const chronicle = ['[d1] opened the tavern', '[d2] refused to name the contact'];
        expect(parseContent(renderContent(core, chronicle))).toEqual({ core, chronicle });
    });
    it('never loses text: malformed core lines fall through to the chronicle', () => {
        const parsed = parseContent('[CORE]\nRole: innkeeper\nnot a field line\n[/CORE]\n[d1] a fact');
        expect(parsed.core).toEqual({ Role: 'innkeeper' });
        expect(parsed.chronicle).toEqual(['not a field line', '[d1] a fact']);
    });
    it('no CORE block → everything is chronicle', () => {
        expect(parseContent('[d1] a\n[d2] b')).toEqual({ core: {}, chronicle: ['[d1] a', '[d2] b'] });
    });
});
