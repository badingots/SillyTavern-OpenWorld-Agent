import { describe, expect, it } from 'vitest';
import { MODULE } from './constants.js';
import { contentHash } from './hash.js';
import { deriveWorkList, retryDueAt } from './scan.js';
import type { ExtractionSettings, StMessage } from './types.js';

const SETTINGS: ExtractionSettings = {
    profileId: 'p', autoExtract: true, includeUser: false, minChars: 10,
    lag: 1, maxLookback: 20, triggerThreshold: 2, parallel: 1, timeDelayMs: 0,
    retryBudget: 3, maxResponseTokens: 2048, contextWindow: 3,
};

function narrator(mes: string, extra?: Record<string, any>): StMessage {
    return { name: 'N', is_user: false, is_system: false, mes, extra };
}
function withRecord(mes: string, record: Partial<Record<string, any>>): StMessage {
    return narrator(mes, { [MODULE]: { v: 1, owMsgId: 'm_x', hash: contentHash(mes), at: 1, ...record } });
}

const NOW = 1_000_000_000;

describe('deriveWorkList', () => {
    it('collects unrecorded eligible messages, chronological, honoring lag', () => {
        const chat = [narrator('a'.repeat(50)), narrator('b'.repeat(50)), narrator('c'.repeat(50))];
        const { work, tally } = deriveWorkList(chat, SETTINGS, NOW);
        expect(work).toEqual([0, 1]); // newest lagged out
        expect(tally['lagging']).toBe(1);
        expect(tally['no_record']).toBe(2);
    });

    it('excludes user/system/short/OOC messages without consuming lag depth', () => {
        const chat = [
            narrator('x'.repeat(50)),
            { name: 'U', is_user: true, is_system: false, mes: 'y'.repeat(50) } as StMessage,
            narrator('short'),
            narrator('OOC: planning talk '.repeat(5)),
            narrator('z'.repeat(50)),
        ];
        const { work, tally } = deriveWorkList(chat, SETTINGS, NOW);
        expect(work).toEqual([0]); // index 4 lagged; user/short/ooc excluded
        expect(tally['excluded_user']).toBe(1);
        expect(tally['excluded_too_short']).toBe(1);
        expect(tally['excluded_ooc']).toBe(1);
    });

    it('skips completed records but re-picks stale ones (hash drift = edit/continue)', () => {
        const done = withRecord('d'.repeat(50), { entities: [] });
        const edited = withRecord('e'.repeat(50), { entities: [] });
        edited.mes = 'EDITED ' + edited.mes; // drift
        const chat = [done, edited, narrator('tail'.repeat(20))];
        const { work, tally } = deriveWorkList(chat, SETTINGS, NOW);
        expect(work).toEqual([1]);
        expect(tally['done']).toBe(1);
        expect(tally['stale']).toBe(1);
    });

    it('honors maxLookback from the end', () => {
        const chat = Array.from({ length: 30 }, (_, i) => narrator(`m${i} `.repeat(20)));
        const { work } = deriveWorkList(chat, { ...SETTINGS, maxLookback: 5 }, NOW);
        expect(work).toHaveLength(5);
        expect(work[0]).toBe(24); // 29 lagged; 24..28 in window
    });

    it('retries transient errors only after backoff, never past budget, never permanent', () => {
        const due = withRecord('f'.repeat(50), { error: { message: 'x', kind: 'transient', attempts: 1, lastAt: NOW - 60_000 } });
        const waiting = withRecord('g'.repeat(50), { error: { message: 'x', kind: 'transient', attempts: 2, lastAt: NOW - 1_000 } });
        const exhausted = withRecord('h'.repeat(50), { error: { message: 'x', kind: 'transient', attempts: 3, lastAt: 0 } });
        const permanent = withRecord('i'.repeat(50), { error: { message: 'x', kind: 'permanent', attempts: 1, lastAt: 0 } });
        const chat = [due, waiting, exhausted, permanent, narrator('tail'.repeat(20))];
        const { work, tally } = deriveWorkList(chat, SETTINGS, NOW);
        expect(work).toEqual([0]);
        expect(tally['error_retry_due']).toBe(1);
        expect(tally['error_backoff']).toBe(1);
        expect(tally['error_budget_exhausted']).toBe(1);
        expect(tally['error_permanent']).toBe(1);
    });

    it('ignores a brand-new swipe mid-generation', () => {
        const swiping = narrator('s'.repeat(50));
        swiping.swipe_id = 2;
        swiping.swipes = ['a', 'b'];
        const chat = [narrator('x'.repeat(50)), swiping];
        const { work, tally } = deriveWorkList(chat, SETTINGS, NOW);
        expect(tally['new_swipe']).toBe(1);
        expect(work).toEqual([]); // index 0 is the only eligible → lagged
    });
});

describe('retryDueAt', () => {
    it('doubles and caps', () => {
        expect(retryDueAt({ attempts: 1, lastAt: 0 })).toBe(30_000);
        expect(retryDueAt({ attempts: 2, lastAt: 0 })).toBe(60_000);
        expect(retryDueAt({ attempts: 10, lastAt: 0 })).toBe(600_000);
    });
});
