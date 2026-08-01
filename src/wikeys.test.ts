import { describe, expect, it } from 'vitest';
import { isSpecificKey, selectKeys } from './wikeys.js';

describe('isSpecificKey', () => {
    it('all-lowercase descriptor phrases are not keys', () => {
        expect(isSpecificKey('the dog')).toBe(false);
        expect(isSpecificKey('sea captain')).toBe(false);
        expect(isSpecificKey('single-story ranch')).toBe(false);
        expect(isSpecificKey('the island')).toBe(false);
    });
    it('capitals and digits mark referential aliases', () => {
        expect(isSpecificKey('Black Lab')).toBe(true);
        expect(isSpecificKey("Merle Foss's house")).toBe(true);
        expect(isSpecificKey('apartment 5B')).toBe(true); // probe: identifying labels
        expect(isSpecificKey('Auntie')).toBe(true);
    });
});

describe('selectKeys', () => {
    it('the live Duke case: generic descriptors dropped, canonical always kept', () => {
        const keys = selectKeys('Duke', ['the Lab', 'the old dog', 'the old Lab', 'the dog', 'old Lab', 'Black Lab']);
        expect(keys).toEqual(['Duke', 'the Lab', 'the old Lab', 'old Lab', 'Black Lab']);
        expect(keys).not.toContain('the dog');
    });
    it('the live Colwell House case: "the house" never triggers the entry', () => {
        const keys = selectKeys('The Colwell House', ['Colwell house', 'the Colwell place', 'the house', "Merle Foss's house", 'single-story ranch']);
        expect(keys).toEqual(['The Colwell House', 'Colwell house', 'the Colwell place', "Merle Foss's house"]);
    });
    it('dedupes case-insensitively and respects the cap', () => {
        expect(selectKeys('Bram', ['bram', 'BRAM', 'Bram Aldercott'])).toEqual(['Bram', 'Bram Aldercott']);
        expect(selectKeys('X1', ['A1', 'B2', 'C3', 'D4', 'E5', 'F6', 'G7'])).toHaveLength(6);
    });
    it('an all-lowercase canonical still keys itself', () => {
        expect(selectKeys('brass key', ['the key'])).toEqual(['brass key']);
    });
});
