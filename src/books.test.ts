import { describe, expect, it } from 'vitest';
import { buildEntry, effectiveWi, nextUid, renderContent } from './books.js';

describe('renderContent', () => {
    it('renders core block plus chronicle lines', () => {
        const out = renderContent({ Appearance: 'Heavyset.', Role: 'Innkeeper.' }, ['[Day 3] Sheltered the party.']);
        expect(out).toBe('[CORE]\nAppearance: Heavyset.\nRole: Innkeeper.\n[/CORE]\n[Day 3] Sheltered the party.');
    });
    it('omits the core block when empty (QUEST/EVENT shape)', () => {
        expect(renderContent({}, ['[Day 1] It happened.'])).toBe('[Day 1] It happened.');
    });
});

describe('nextUid', () => {
    it('starts at 0 and fills after the max', () => {
        expect(nextUid({})).toBe(0);
        expect(nextUid({ '0': { uid: 0 }, '4': { uid: 4 } })).toBe(5);
    });
    it('falls back to numeric keys when uid fields are missing', () => {
        expect(nextUid({ '7': {} })).toBe(8);
    });
});

describe('WI fields (§8 — the WREC gap)', () => {
    it('every kind gets explicit activation fields, never inherited', () => {
        const entry = buildEntry(3, 'Bram', ['Bram', 'innkeeper'], 'content', effectiveWi('character'));
        expect(entry.constant).toBe(false);
        expect(entry.excludeRecursion).toBe(false); // scanRecursion: true
        expect(entry.order).toBe(100);
        expect(entry.uid).toBe(3);
    });

    it('caps keywords at 6 (§11)', () => {
        const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
        const entry = buildEntry(0, 'X', keys, '', effectiveWi('item'));
        expect(entry.key).toHaveLength(6);
    });

    it('per-entry overrides win over kind defaults', () => {
        const wi = effectiveWi('location', { constant: true, order: 10 });
        expect(wi.constant).toBe(true);
        expect(wi.order).toBe(10);
        expect(wi.depth).toBe(4); // untouched default
    });

    it('events do not scan-recurse (they must trigger on their own keywords)', () => {
        expect(effectiveWi('event').scanRecursion).toBe(false);
    });
});
