import { describe, expect, it } from 'vitest';
import { estimateBackfill } from './backfill.js';
import { buildPackedUserText } from './prompt.js';
import { ExtractionQueue, buildPacks } from './queue.js';
import { attributeResults, type PackedExtractionResponse } from './schema.js';
import type { ExtractionSettings, StMessage } from './types.js';

const SETTINGS: ExtractionSettings = {
    profileId: 'p', autoExtract: true, includeUser: false, minChars: 10, lag: 1,
    maxLookback: 20, triggerThreshold: 2, parallel: 1, timeDelayMs: 0,
    retryBudget: 3, maxResponseTokens: 2048, contextWindow: 3,
};

const msg = (text: string): StMessage => ({ name: 'Narrator', is_user: false, mes: text });

describe('buildPacks', () => {
    it('chunks a dense work-list by packSize', () => {
        expect(buildPacks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 5, 3)).toEqual([
            [1, 2, 3, 4, 5], [6, 7, 8, 9, 10], [11, 12],
        ]);
    });
    it('splits on wide gaps so packs never drag unrelated prose in', () => {
        expect(buildPacks([1, 2, 10, 11], 5, 3)).toEqual([[1, 2], [10, 11]]);
        expect(buildPacks([1, 4, 8], 5, 3)).toEqual([[1, 4], [8]]);
    });
    it('empty and singleton lists survive', () => {
        expect(buildPacks([], 5, 3)).toEqual([]);
        expect(buildPacks([7], 5, 3)).toEqual([[7]]);
    });
});

describe('attributeResults (§5 safety rules)', () => {
    const parsed: PackedExtractionResponse = {
        results: [
            { id: 'm_a', when: null, entities: [] },
            { id: 'm_intruder', when: null, entities: [] },
            { id: 'm_b', when: 'Day 2', entities: [] },
        ],
    };
    it('unknown ids are discarded; absent ids are UNPROCESSED, not empty', () => {
        const { byId, unknown, missing } = attributeResults(['m_a', 'm_b', 'm_c'], parsed);
        expect([...byId.keys()]).toEqual(['m_a', 'm_b']);
        expect(unknown).toEqual(['m_intruder']);
        expect(missing).toEqual(['m_c']);
        expect(byId.get('m_b')!.when).toBe('Day 2');
    });
});

describe('buildPackedUserText', () => {
    it('marks targets by id and folds gap messages in as context', () => {
        const chat = [msg('zero'), msg('one'), msg('two'), msg('three'), msg('four'), msg('five')];
        const text = buildPackedUserText(chat, [3, 5], ['m_x', 'm_y'], 2);
        expect(text).toContain('=== TARGET m_x ===\n[Narrator]: three');
        expect(text).toContain('=== TARGET m_y ===\n[Narrator]: five');
        expect(text).toContain('CONTEXT (for resolving names and pronouns only):\n[Narrator]: one\n\n[Narrator]: two');
        expect(text).toContain('CONTEXT:\n[Narrator]: four'); // the gap message
        expect(text).not.toContain('zero'); // outside the window
    });
});

describe('estimateBackfill', () => {
    it('unbounded scan + packs + honest-approximate tokens', () => {
        const chat: StMessage[] = [];
        for (let i = 0; i < 30; i++) chat.push(msg(`A long narrator paragraph number ${i}. `.repeat(3)));
        const est = estimateBackfill(chat, SETTINGS, 5, Date.now());
        expect(est.work.length).toBe(29); // all eligible minus lag 1
        expect(est.packs.length).toBe(Math.ceil(29 / 5));
        expect(est.tokens).toBeGreaterThan(est.packs.length * 1000);
    });
});

describe('ExtractionQueue pack dedup', () => {
    it('drops indices already queued or in flight; runs packs through the pool', async () => {
        const seen: number[][] = [];
        let release: () => void;
        const gate = new Promise<void>((r) => { release = r; });
        let queue!: ExtractionQueue;
        const idle = new Promise<void>((resolve) => {
            queue = new ExtractionQueue(async (pack) => { seen.push(pack); await gate; }, resolve);
        });
        queue.parallel = 1;
        expect(queue.enqueue([[1, 2, 3]])).toBe(3);
        // 2 and 3 already owed (one in flight, rest queued): only 4 is new.
        expect(queue.enqueue([[2, 3, 4]])).toBe(1);
        expect(queue.size).toBe(4);
        release!();
        await idle;
        expect(seen.flat().sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    });
});
