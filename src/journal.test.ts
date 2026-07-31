import { describe, expect, it } from 'vitest';
import { Journal, memoryStore } from './journal.js';

describe('Journal', () => {
    it('records with monotonic seq', () => {
        const j = new Journal(memoryStore());
        j.record('a');
        j.record('b', { x: 1 });
        const tail = j.tail(10);
        expect(tail.map((e) => e.event)).toEqual(['a', 'b']);
        expect(tail[1]!.seq).toBe(tail[0]!.seq + 1);
    });

    it('caps at the ring size and keeps seq monotonic across the wrap', () => {
        const j = new Journal(memoryStore(), 5);
        for (let i = 0; i < 12; i++) j.record(`e${i}`);
        const all = j.all();
        expect(all).toHaveLength(5);
        expect(all[0]!.event).toBe('e7');
        expect(all[4]!.seq).toBe(12);
    });

    it('tail clamps to available events', () => {
        const j = new Journal(memoryStore());
        j.record('only');
        expect(j.tail(50)).toHaveLength(1);
    });
});
