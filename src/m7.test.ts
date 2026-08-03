import { describe, expect, it } from 'vitest';
import { applyCandidacy, runCandidacy } from './candidacy.js';
import { foldEntity } from './fold.js';
import { buildReviseUserText, coreFromPairs, findPromoted } from './revise.js';
import { createEntity } from './registry.js';
import { adviceText } from './tiebreak.js';
import type { ExtractedEntity, Ledger, MsgRef, Proposal, ProposalPayload } from './types.js';

function emptyLedger(): Ledger {
    return { v: 1, worldId: 'w', displayName: 'W', prefix: 'W', rev: 0, registry: {}, inbox: [] };
}
const payload = (over: Partial<ProposalPayload>): ProposalPayload => ({
    kind: 'character', uid: null, label: 'Bram', keys: ['Bram'], core: {}, chronicle: [], ...over,
});
const proposal = (over: Partial<Proposal>): Proposal => ({
    pid: 'p1', kind: 'create', entityId: 'e1', status: 'approved', evidence: [], trigger: null,
    payload: payload({}), decidedAt: 1, decidedPayload: null, ...over,
});

describe('revise proposals (M7)', () => {
    it('fold: an approved revise replaces wholesale, keys carried from the payload', () => {
        const ledger = emptyLedger();
        ledger.inbox = [
            proposal({ payload: payload({ core: { Role: 'innkeeper' }, chronicle: ['[d1] original'] }) }),
            proposal({
                pid: 'p2', kind: 'revise', decidedAt: 2,
                payload: payload({ keys: ['Bram', 'Bram Aldercott'], core: { Role: 'retired innkeeper' }, chronicle: ['[d1] rewritten line'] }),
            }),
        ];
        const folded = foldEntity(ledger, 'e1')!;
        expect(folded.core).toEqual({ Role: 'retired innkeeper' });
        expect(folded.chronicle).toEqual(['[d1] rewritten line']);
        expect(folded.keys).toEqual(['Bram', 'Bram Aldercott']); // wholesale fold must not wipe keys
    });

    it('pending revise survives the candidacy rebuild like compact', () => {
        const ledger = emptyLedger();
        const e = createEntity(ledger, { kind: 'character', canonical: 'Bram' });
        e.state = 'promoted';
        ledger.inbox = [proposal({ kind: 'revise', status: 'pending', decidedAt: null, entityId: e.id, basisHash: 'h' })];
        applyCandidacy(ledger, { pending: [], withdrawnPids: [], newEntityIds: [], tally: {}, explain: [] });
        expect(ledger.inbox).toHaveLength(1);
    });

    it('coreFromPairs: strict-schema pairs become the core map; blank fields dropped', () => {
        expect(coreFromPairs([{ field: 'Role', value: 'innkeeper' }, { field: '  ', value: 'x' }]))
            .toEqual({ Role: 'innkeeper' });
    });

    it('findPromoted: exact beats contains; only promoted entities match', () => {
        const ledger = emptyLedger();
        const full = createEntity(ledger, { kind: 'character', canonical: 'Merle Foss' });
        full.state = 'promoted';
        full.entryRef = { kind: 'character', uid: 0 };
        createEntity(ledger, { kind: 'character', canonical: 'Merle' }); // candidate — invisible
        expect(findPromoted(ledger, 'merle foss')?.canonical).toBe('Merle Foss');
        expect(findPromoted(ledger, 'foss')?.canonical).toBe('Merle Foss');
        expect(findPromoted(ledger, 'nobody')).toBeNull();
    });

    it('buildReviseUserText carries entry state and the instruction', () => {
        const text = buildReviseUserText('Bram', { Role: 'innkeeper' }, ['[d1] a'], 'shorten the role');
        expect(text).toContain('ENTITY: Bram');
        expect(text).toContain('Role: innkeeper');
        expect(text).toContain('INSTRUCTION:\nshorten the role');
    });
});

describe('merge tie-break (M7)', () => {
    const ref = (id: string): MsgRef => ({ chat: 'c1', owMsgId: id, swipe: 0 });
    const ent = (over: Partial<ExtractedEntity>): ExtractedEntity => ({
        kind: 'character', name: 'X', aliases: [], salience: 'central', facts: [], relations: [], ...over,
    });

    it('adviceText renders a verdict', () => {
        expect(adviceText({ same: true, confidence: 85, reason: 'both run the tavern' }))
            .toBe('likely the SAME (85%) — both run the tavern');
    });

    it('cached tieAdvice survives merge re-derivation onto the fresh card', () => {
        const ledger = emptyLedger();
        const input = {
            observations: [
                { ref: ref('m1'), when: null, entities: [ent({ name: 'Bram Aldercott' })] },
                { ref: ref('m2'), when: null, entities: [ent({ name: 'Bramm Aldercot' })] },
            ],
            ledger, entryLines: new Map<string, string[]>(),
            settings: { minEvidence: 2, centralAtOne: true, rejectCooldown: 5, maxInbox: 25 },
            fallbackAnchor: '2026-08-01',
        };
        const r1 = runCandidacy(input);
        applyCandidacy(ledger, r1);
        const merge = ledger.inbox.find((p) => p.kind === 'merge')!;
        // /ow-advise caches the verdict on the loser entity…
        ledger.registry[merge.entityId]!.tieAdvice = { [merge.payload.mergeInto!]: 'likely the SAME (90%) — spelling drift' };
        // …and the NEXT rebuild carries it onto the re-derived card.
        const r2 = runCandidacy(input);
        const rebuilt = r2.pending.find((p) => p.kind === 'merge')!;
        expect(rebuilt.payload.core['Model advice']).toBe('likely the SAME (90%) — spelling drift');
    });
});
