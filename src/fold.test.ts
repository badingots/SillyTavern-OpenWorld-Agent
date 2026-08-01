import { describe, expect, it } from 'vitest';
import { foldEntity } from './fold.js';
import type { Ledger, Proposal, ProposalPayload } from './types.js';

const payload = (over: Partial<ProposalPayload>): ProposalPayload => ({
    kind: 'character', uid: null, label: 'Bram', keys: ['Bram'], core: {}, chronicle: [], ...over,
});
const proposal = (over: Partial<Proposal>): Proposal => ({
    pid: 'p1', kind: 'create', entityId: 'e1', status: 'approved', evidence: [], trigger: null,
    payload: payload({}), decidedAt: 1, decidedPayload: null, ...over,
});
const ledgerWith = (inbox: Proposal[]): Ledger =>
    ({ v: 1, worldId: 'w', displayName: 'W', prefix: 'W', rev: 0, registry: {}, inbox });

describe('foldEntity', () => {
    it('create then update: chronicle appends with dedup, decision order', () => {
        const ledger = ledgerWith([
            proposal({ pid: 'p2', kind: 'update', decidedAt: 2, payload: payload({ chronicle: ['[d2] poured a drink for the hooded stranger', '[d1] opened the tavern before first light'] }) }),
            proposal({ pid: 'p1', decidedAt: 1, payload: payload({ chronicle: ['[d1] opened the tavern before first light'] }) }),
        ]);
        const folded = foldEntity(ledger, 'e1')!;
        expect(folded.chronicle).toEqual([
            '[d1] opened the tavern before first light',
            '[d2] poured a drink for the hooded stranger',
        ]);
    });

    it('decidedPayload (user-edited) wins over payload', () => {
        const ledger = ledgerWith([
            proposal({ decidedPayload: payload({ label: 'Bram Aldercott', chronicle: ['[d1] edited by the user before approval'] }) }),
        ]);
        expect(foldEntity(ledger, 'e1')!.label).toBe('Bram Aldercott');
    });

    it('pending and rejected proposals never fold; empty → null', () => {
        const ledger = ledgerWith([
            proposal({ status: 'pending' }),
            proposal({ pid: 'p3', status: 'rejected' }),
        ]);
        expect(foldEntity(ledger, 'e1')).toBeNull();
    });

    it('compact replaces the chronicle wholesale', () => {
        const ledger = ledgerWith([
            proposal({ decidedAt: 1, payload: payload({ chronicle: ['[d1] a', '[d2] b'] }) }),
            proposal({ pid: 'p2', kind: 'compact', decidedAt: 2, payload: payload({ chronicle: ['[d1–d2] compressed summary line'] }) }),
        ]);
        expect(foldEntity(ledger, 'e1')!.chronicle).toEqual(['[d1–d2] compressed summary line']);
    });

    it('[CORE] is protected mechanically: compact replaces chronicle, never core (§11)', () => {
        const ledger = ledgerWith([
            proposal({ decidedAt: 1, payload: payload({ core: { Role: 'innkeeper' }, chronicle: ['[d1] a', '[d2] b'] }) }),
            proposal({ pid: 'p2', kind: 'compact', decidedAt: 2, payload: payload({ core: { Role: 'MODEL TRIED TO REWRITE THIS' }, chronicle: ['[d1–d2] summary'] }) }),
        ]);
        const folded = foldEntity(ledger, 'e1')!;
        expect(folded.core).toEqual({ Role: 'innkeeper' });
        expect(folded.chronicle).toEqual(['[d1–d2] summary']);
    });

    it('a captured external edit folds under a later update: hand edits win, new facts still land (§5 Stage 4)', () => {
        const ledger = ledgerWith([
            proposal({ decidedAt: 1, payload: payload({ core: { Role: 'innkeeper' }, chronicle: ['[d1] the original line'] }) }),
            proposal({ pid: 'pEdit', kind: 'external-edit', decidedAt: 9, payload: payload({ core: { Role: 'RETIRED innkeeper' }, chronicle: ['[d1] the line as the user rewrote it'] }) }),
            proposal({ pid: 'pUp', kind: 'update', decidedAt: 10, payload: payload({ chronicle: ['[d3] a genuinely new fact arrived'] }) }),
        ]);
        const folded = foldEntity(ledger, 'e1')!;
        expect(folded.core).toEqual({ Role: 'RETIRED innkeeper' });
        expect(folded.chronicle).toEqual(['[d1] the line as the user rewrote it', '[d3] a genuinely new fact arrived']);
    });

    it('reverting (status flip) changes the fold — P8 per-item revert', () => {
        const ledger = ledgerWith([
            proposal({ decidedAt: 1, payload: payload({ chronicle: ['[d1] the good line stays here'] }) }),
            proposal({ pid: 'p2', kind: 'update', decidedAt: 2, payload: payload({ chronicle: ['[d2] the bad line gets reverted'] }) }),
        ]);
        expect(foldEntity(ledger, 'e1')!.chronicle).toHaveLength(2);
        ledger.inbox[1]!.status = 'rejected'; // revert p2 (the update)
        expect(foldEntity(ledger, 'e1')!.chronicle).toEqual(['[d1] the good line stays here']);
    });
});
