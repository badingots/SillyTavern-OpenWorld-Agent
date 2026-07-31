import { describe, expect, it } from 'vitest';
import { groupObservations, runCandidacy, applyCandidacy, type CandidacyInput, type ObservationInput } from './candidacy.js';
import type { ExtractedEntity, Ledger, MsgRef } from './types.js';

const SETTINGS = { minEvidence: 2, centralAtOne: true, rejectCooldown: 5, maxInbox: 25 };

const ref = (id: string): MsgRef => ({ chat: 'c1', owMsgId: id, swipe: 0 });
const ent = (over: Partial<ExtractedEntity>): ExtractedEntity => ({
    kind: 'character', name: 'X', aliases: [], salience: 'notable', facts: [], relations: [], ...over,
});
const obs = (id: string, entities: ExtractedEntity[], when: string | null = null): ObservationInput => ({ ref: ref(id), when, entities });

function emptyLedger(): Ledger {
    return { v: 1, worldId: 'w', displayName: 'W', prefix: 'W', rev: 0, registry: {}, inbox: [] };
}
function input(observations: ObservationInput[], ledger = emptyLedger(), over: Partial<CandidacyInput> = {}): CandidacyInput {
    return { observations, ledger, entryLines: new Map(), settings: SETTINGS, fallbackAnchor: '2026-07-31', ...over };
}

describe('groupObservations', () => {
    it('unifies mention-streams by name and alias overlap, longest name canonical', () => {
        const groups = groupObservations([
            obs('m1', [ent({ name: 'Bram', aliases: ['the innkeeper'] })]),
            obs('m2', [ent({ name: 'Bram Aldercott', aliases: ['Bram'] })]),
            obs('m3', [ent({ name: 'the innkeeper' })]),
        ], '2026-07-31');
        expect(groups).toHaveLength(1);
        expect(groups[0]!.evidence).toHaveLength(3);
    });
});

describe('runCandidacy rules', () => {
    it('notable needs minEvidence; central promotes at one', () => {
        const r = runCandidacy(input([
            obs('m1', [ent({ name: 'Once Notable' }), ent({ name: 'The Star', salience: 'central' })]),
        ]));
        expect(r.pending.map((p) => p.payload.label)).toEqual(['The Star']);
        expect(r.tally['held_min_evidence']).toBe(1);
    });

    it('never promotes incidental regardless of evidence', () => {
        const r = runCandidacy(input([
            obs('m1', [ent({ name: 'Groceries', salience: 'incidental' })]),
            obs('m2', [ent({ name: 'Groceries', salience: 'incidental' })]),
            obs('m3', [ent({ name: 'Groceries', salience: 'incidental' })]),
        ]));
        expect(r.pending).toHaveLength(0);
        expect(r.tally['suppressed_incidental']).toBe(1);
    });

    it('two notable mentions promote; evidence is distinct messages', () => {
        const r = runCandidacy(input([
            obs('m1', [ent({ name: 'Bram', facts: ['ran the tavern like clockwork'] })]),
            obs('m2', [ent({ name: 'Bram', facts: ['poured a drink for the stranger'] })]),
        ]));
        expect(r.pending).toHaveLength(1);
        expect(r.pending[0]!.evidence).toHaveLength(2);
        expect(r.pending[0]!.payload.chronicle).toHaveLength(2);
        expect(r.pending[0]!.payload.chronicle[0]).toMatch(/^\[2026-07-31\]/);
        expect(r.newEntityIds).toHaveLength(1);
    });

    it('in-world time anchors chronicle lines when present', () => {
        const r = runCandidacy(input([
            obs('m1', [ent({ name: 'Star', salience: 'central', facts: ['did the thing that mattered'] })], 'Day 3, evening'),
        ]));
        expect(r.pending[0]!.payload.chronicle[0]).toBe('[Day 3, evening] did the thing that mattered');
    });

    it('blacklisted is suppressed forever; rejected re-proposes after cooldown', () => {
        const ledger = emptyLedger();
        const black = runCandidacy(input([obs('m1', [ent({ name: 'Spam', salience: 'central' })])], ledger));
        applyCandidacy(ledger, black);
        ledger.registry[black.newEntityIds[0]!]!.state = 'blacklisted';
        const again = runCandidacy(input([obs('m2', [ent({ name: 'Spam', salience: 'central' })])], ledger));
        expect(again.pending).toHaveLength(0);
        expect(again.tally['suppressed_blacklisted']).toBe(1);

        const ledger2 = emptyLedger();
        const first = runCandidacy(input([obs('m1', [ent({ name: 'Maybe', salience: 'central' })])], ledger2));
        const entity = ledger2.registry[first.newEntityIds[0]!]!;
        entity.state = 'rejected';
        entity.mentionsSinceRejected = 0;
        // 4 mentions: still cooling down (cooldown 5)
        const cooling = runCandidacy(input(
            [obs('m2', [ent({ name: 'Maybe', salience: 'central' })]), obs('m3', [ent({ name: 'Maybe', salience: 'central' })]),
             obs('m4', [ent({ name: 'Maybe', salience: 'central' })]), obs('m5', [ent({ name: 'Maybe', salience: 'central' })])],
            ledger2,
        ));
        expect(cooling.pending).toHaveLength(0);
        // one more mention crosses the cooldown → candidate again → proposes
        const thawed = runCandidacy(input([obs('m6', [ent({ name: 'Maybe', salience: 'central' })])], ledger2));
        expect(thawed.pending).toHaveLength(1);
    });

    it('promoted entities get update proposals only for genuinely new facts', () => {
        const ledger = emptyLedger();
        const first = runCandidacy(input([obs('m1', [ent({ name: 'Bram', salience: 'central', facts: ['ran the tavern like clockwork every night'] })])], ledger));
        applyCandidacy(ledger, first);
        const entity = ledger.registry[first.newEntityIds[0]!]!;
        ledger.inbox[0]!.status = 'approved';
        ledger.inbox[0]!.decidedAt = 1;
        entity.state = 'promoted';
        entity.entryRef = { kind: 'character', uid: 0 };
        const entryLines = new Map([[entity.id, ['[2026-07-31] ran the tavern like clockwork every night']]]);

        const echo = runCandidacy(input([obs('m2', [ent({ name: 'Bram', facts: ['ran the tavern like clockwork every night'] })])], ledger, { entryLines }));
        expect(echo.pending).toHaveLength(0);
        expect(echo.tally['no_new_facts']).toBe(1);

        const fresh = runCandidacy(input([obs('m3', [ent({ name: 'Bram', facts: ['secretly feared the harbor bell tolling'] })])], ledger, { entryLines }));
        expect(fresh.pending).toHaveLength(1);
        expect(fresh.pending[0]!.kind).toBe('update');
        expect(fresh.pending[0]!.payload.uid).toBe(0);
    });

    it('withdrawal is free: pending vanishes when its evidence does', () => {
        const ledger = emptyLedger();
        const r1 = runCandidacy(input([obs('m1', [ent({ name: 'Ghost', salience: 'central' })])], ledger));
        applyCandidacy(ledger, r1);
        expect(ledger.inbox.filter((p) => p.status === 'pending')).toHaveLength(1);
        // Same chat, but the observation is gone (swiped away): rebuild derives nothing.
        const r2 = runCandidacy(input([], ledger));
        expect(r2.pending).toHaveLength(0);
        expect(r2.withdrawnPids).toHaveLength(1);
        applyCandidacy(ledger, r2);
        expect(ledger.inbox.filter((p) => p.status === 'pending')).toHaveLength(0);
    });

    it('pending pids stay stable across reruns (same entity+kind)', () => {
        const ledger = emptyLedger();
        const r1 = runCandidacy(input([obs('m1', [ent({ name: 'Stable', salience: 'central' })])], ledger));
        applyCandidacy(ledger, r1);
        const pid = ledger.inbox[0]!.pid;
        const r2 = runCandidacy(input([obs('m1', [ent({ name: 'Stable', salience: 'central' })]), obs('m2', [ent({ name: 'Stable' })])], ledger));
        expect(r2.pending[0]!.pid).toBe(pid);
        expect(r2.pending[0]!.evidence).toHaveLength(2);
    });

    it('caps the inbox, keeping highest priority (salience then evidence)', () => {
        const many: ObservationInput[] = [];
        for (let i = 0; i < 30; i++) many.push(obs(`m${i}`, [ent({ name: `Person${i}`, salience: 'central' })]));
        const r = runCandidacy(input(many, emptyLedger(), { settings: { ...SETTINGS, maxInbox: 5 } }));
        expect(r.pending).toHaveLength(5);
        expect(r.tally['held_max_inbox']).toBe(25);
    });

    it('spelling drift derives a merge proposal alongside the create (§6 band 4)', () => {
        const ledger = emptyLedger();
        const first = runCandidacy(input([obs('m1', [ent({ name: 'Bram Aldercott', salience: 'central' })])], ledger));
        applyCandidacy(ledger, first);
        // Drifted spelling: not close enough to resolve, close enough to ask.
        const r = runCandidacy(input([
            obs('m1', [ent({ name: 'Bram Aldercott', salience: 'central' })]),
            obs('m2', [ent({ name: 'Bramm Aldercot', salience: 'central' })]),
        ], ledger));
        const merge = r.pending.find((p) => p.kind === 'merge');
        expect(merge).toBeDefined();
        expect(merge!.payload.label).toBe('Bramm Aldercot → Bram Aldercott'); // older survives
        expect(merge!.payload.mergeInto).toBeDefined();
        expect(r.tally['merge_proposed']).toBe(1);
        // Merge sorts first: identity questions outrank creates.
        expect(r.pending[0]!.kind).toBe('merge');
    });

    it('a rejected merge (notSameAs) never re-asks', () => {
        const ledger = emptyLedger();
        const observations = [
            obs('m1', [ent({ name: 'Bram Aldercott', salience: 'central' })]),
            obs('m2', [ent({ name: 'Bramm Aldercot', salience: 'central' })]),
        ];
        const r1 = runCandidacy(input(observations, ledger));
        applyCandidacy(ledger, r1);
        const merge = ledger.inbox.find((p) => p.kind === 'merge')!;
        const a = ledger.registry[merge.entityId]!;
        const b = ledger.registry[merge.payload.mergeInto!]!;
        a.notSameAs = [b.id]; // what rejectProposal records
        const r2 = runCandidacy(input(observations, ledger));
        expect(r2.pending.find((p) => p.kind === 'merge')).toBeUndefined();
    });

    it('numbered names are distinct on purpose — no merge for Guard 1 vs Guard 2', () => {
        const r = runCandidacy(input([
            obs('m1', [ent({ name: 'Guard 1', salience: 'central' })]),
            obs('m2', [ent({ name: 'Guard 2', salience: 'central' })]),
        ]));
        expect(r.pending.filter((p) => p.kind === 'create')).toHaveLength(2);
        expect(r.pending.find((p) => p.kind === 'merge')).toBeUndefined();
    });

    it('short mentions resolve into the full name via containment — no duplicate entity', () => {
        const ledger = emptyLedger();
        const first = runCandidacy(input([obs('m1', [ent({ name: 'Lorraine Lunt', salience: 'central' })])], ledger));
        applyCandidacy(ledger, first);
        const r = runCandidacy(input([
            obs('m1', [ent({ name: 'Lorraine Lunt', salience: 'central' })]),
            obs('m2', [ent({ name: 'Lorraine' })]),
        ], ledger));
        expect(r.newEntityIds).toHaveLength(0);
        expect(r.pending.filter((p) => p.kind === 'create')).toHaveLength(1);
        expect(r.pending[0]!.evidence).toHaveLength(2); // both messages count as one stream
    });

    it('explain traces the held rule for /ow-why', () => {
        const r = runCandidacy(input(
            [obs('m1', [ent({ name: 'Wendy Colwell' })])],
            emptyLedger(),
            { explainName: 'wendy' },
        ));
        expect(r.explain.join('\n')).toContain('held: evidence 1/2');
    });
});
