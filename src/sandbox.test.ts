import { describe, expect, it } from 'vitest';
import { bookBelongsToPrefix, bookNameFor, isManagedBook, sanitizePrefix } from './sandbox.js';

describe('bookBelongsToPrefix', () => {
    it('matches the prefix itself and single-word suffixes', () => {
        expect(bookBelongsToPrefix('Thornwick', 'Thornwick')).toBe(true);
        expect(bookBelongsToPrefix('Thornwick_Characters', 'Thornwick')).toBe(true);
        expect(bookBelongsToPrefix('thornwick_characters', 'Thornwick')).toBe(true);
    });

    it('rejects multi-underscore suffixes (the Assistant_2026_05_13 trap)', () => {
        expect(bookBelongsToPrefix('Assistant_2026_05_13_NPCs', 'Assistant')).toBe(false);
        expect(bookBelongsToPrefix('Thornwick_Old_Characters', 'Thornwick')).toBe(false);
    });

    it('rejects unrelated books, empty prefixes, and prefix-substring traps', () => {
        expect(bookBelongsToPrefix('Riverlands_Characters', 'Thornwick')).toBe(false);
        expect(bookBelongsToPrefix('Thornwick_Characters', '')).toBe(false);
        expect(bookBelongsToPrefix('ThornwickCharacters', 'Thornwick')).toBe(false);
        expect(bookBelongsToPrefix('Thornwick_', 'Thornwick')).toBe(false);
    });
});

describe('bookNameFor / isManagedBook', () => {
    it('resolves kind books through BOOK_FOR', () => {
        expect(bookNameFor('Thornwick', 'character')).toBe('Thornwick_Characters');
        expect(bookNameFor('Thornwick', 'event')).toBe('Thornwick_Events');
    });

    it('recognizes managed books across all known prefixes', () => {
        const prefixes = ['Thornwick', 'Riverlands'];
        expect(isManagedBook('Riverlands_Items', prefixes)).toBe(true);
        expect(isManagedBook('UserPrivateLore', prefixes)).toBe(false);
    });
});

describe('sanitizePrefix', () => {
    it('strips separators (underscore is the namespace delimiter)', () => {
        expect(sanitizePrefix('The Super - 2026')).toBe('TheSuper2026');
        expect(sanitizePrefix('harrow_island')).toBe('harrowisland');
    });
    it('never returns empty', () => {
        expect(sanitizePrefix('!!!')).toBe('World');
    });
});
