import { describe, expect, it } from 'vitest';
import { applyCandidacy } from './candidacy.js';
import { buildCompactionUserText, compactIsFresh, estimateTokens, redundancyGroups, validateCompaction } from './compact.js';
import { createEntity } from './registry.js';
import type { Ledger, Proposal } from './types.js';

const compactProposal = (over: Partial<Proposal>): Proposal => ({
    pid: 'pc1', kind: 'compact', entityId: 'e1', status: 'pending', evidence: [], trigger: null,
    payload: { kind: 'character', uid: 0, label: 'X', keys: [], core: {}, chronicle: ['[d1] merged line'] },
    decidedAt: null, decidedPayload: null, basisHash: 'abc123', ...over,
});

function ledgerWith(): Ledger {
    return { v: 1, worldId: 'w', displayName: 'W', prefix: 'W', rev: 0, registry: {}, inbox: [] };
}

describe('redundancyGroups', () => {
    it('clusters restatements of the same fact (the live Valentina shape)', () => {
        const groups = redundancyGroups([
            '[11:00] Valentina is a hydrokinetic.',
            '[11:18] Valentina Reyes is a nurse.',
            '[12:15] Valentina Reyes is a hydrokinetic.',
            '[11:20] Valentina Reyes is a nurse.',
            '[11:07] Valentina ordered Quinn and Jo to leave her apartment',
        ], 0.5, ['Valentina', 'Reyes']);
        expect(groups).toHaveLength(2);
        expect(groups[0]!.every((l) => l.includes('hydrokinetic'))).toBe(true);
        expect(groups[1]!.every((l) => l.includes('nurse'))).toBe(true);
    });
    it('no groups when every line is unique', () => {
        expect(redundancyGroups(['[d1] bought the lighthouse', '[d2] sailed to the mainland for supplies'])).toEqual([]);
    });
});

describe('validateCompaction', () => {
    const old = ['[d1] aaaa bbbb cccc', '[d2] dddd eeee ffff', '[d3] gggg hhhh iiii'];
    it('accepts a genuine shrink', () => {
        expect(validateCompaction(old, ['[d1–d3] aaaa bbbb dddd gggg']).ok).toBe(true);
    });
    it('rejects empty, non-shrinking, and suspiciously aggressive results', () => {
        expect(validateCompaction(old, []).ok).toBe(false);
        expect(validateCompaction(old, [...old]).ok).toBe(false);
        expect(validateCompaction(old, ['[d]']).reason).toMatch(/aggressive/);
    });
});

describe('buildCompactionUserText', () => {
    it('hands the model the mechanical annotation, never asks it to find duplicates', () => {
        const text = buildCompactionUserText('Valentina', ['[a] she is a nurse', '[b] she is a nurse', '[c] she left for work early']);
        expect(text).toContain('NEAR-DUPLICATE GROUPS');
        expect(text).toContain('"[a] she is a nurse" / "[b] she is a nurse"');
    });
    it('omits the annotation block when nothing repeats', () => {
        expect(buildCompactionUserText('X', ['[a] unique fact one', '[b] different fact two'])).not.toContain('NEAR-DUPLICATE');
    });
});

describe('compact lifecycle (basisHash)', () => {
    it('compactIsFresh: fresh only while the entity projection matches', () => {
        const ledger = ledgerWith();
        const e = createEntity(ledger, { kind: 'character', canonical: 'X' });
        e.state = 'promoted';
        e.projHash = 'abc123';
        const p = compactProposal({ entityId: e.id });
        expect(compactIsFresh(p, e)).toBe(true);
        e.projHash = 'changed1';
        expect(compactIsFresh(p, e)).toBe(false);
        expect(compactIsFresh(p, undefined)).toBe(false);
    });

    it('applyCandidacy preserves pending compacts for promoted entities; drops orphans', () => {
        const ledger = ledgerWith();
        const e = createEntity(ledger, { kind: 'character', canonical: 'X' });
        e.state = 'promoted';
        const keep = compactProposal({ entityId: e.id });
        const orphan = compactProposal({ pid: 'pc2', entityId: 'e_gone' });
        const decided = compactProposal({ pid: 'pc3', entityId: e.id, status: 'approved', decidedAt: 1 });
        ledger.inbox = [keep, orphan, decided];
        applyCandidacy(ledger, { pending: [], withdrawnPids: [], newEntityIds: [], tally: {}, explain: [] });
        const pids = ledger.inbox.map((p) => p.pid);
        expect(pids).toContain('pc1');  // fresh compact survives the rebuild
        expect(pids).toContain('pc3');  // decided history always stays
        expect(pids).not.toContain('pc2'); // orphaned compact dropped
    });
});

describe('estimateTokens', () => {
    it('chars/4, same deliberate estimate as backfill', () => {
        expect(estimateTokens('a'.repeat(1200))).toBe(300);
    });
});
