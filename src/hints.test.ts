import { describe, expect, it } from 'vitest';
import { hintsBlock, mergeHints, parseHints, stripHints } from './hints.js';
import type { ExtractedEntity } from './types.js';

const ent = (over: Partial<ExtractedEntity>): ExtractedEntity => ({
    kind: 'character', name: 'X', aliases: [], salience: 'notable', facts: [], relations: [], ...over,
});

describe('parseHints — the frozen v1 contract (HintGrammar §1/§4)', () => {
    it('parses the spec §1 examples', () => {
        const hints = parseHints('Bram wiped down the bar. (NPC: Bram Aldercott | Bram | the innkeeper)');
        expect(hints).toEqual([{ kind: 'character', name: 'Bram Aldercott', aliases: ['Bram', 'the innkeeper'], id: null }]);
        expect(parseHints('(LOC: Harrow Island | the island)')[0]!.kind).toBe('location');
        expect(parseHints("(FACTION: Dockhands' Union | the union)")[0]!.kind).toBe('faction');
    });

    it('is lenient and silent: unknown kind, empty name, unclosed — all ordinary prose', () => {
        expect(parseHints('(OOC: this is a player aside)')).toEqual([]);
        expect(parseHints('(WEAPON: sword)')).toEqual([]);
        expect(parseHints('(NPC: | just aliases)')).toEqual([]);
        expect(parseHints('an unclosed (NPC: Bram tag with no end')).toEqual([]);
        expect(parseHints('ordinary prose (with parens) stays prose')).toEqual([]);
    });

    it('drops empty alias segments, dedupes, unions duplicate tags (spec §4)', () => {
        const hints = parseHints('(NPC: Bram | | Bram |the innkeeper) then later (npc: Bram | Auntie)');
        expect(hints).toHaveLength(1);
        expect(hints[0]!.aliases).toEqual(['the innkeeper', 'Auntie']);
    });

    it('reserved syntax tolerated: #id captured but unused; :: stays plain text (spec §6)', () => {
        const withId = parseHints('(NPC#b7k2: Bram Aldercott)');
        expect(withId[0]!.id).toBe('b7k2');
        const withSep = parseHints('(LOC: Thornwick :: Gilded Anvil)');
        expect(withSep[0]!.name).toBe('Thornwick :: Gilded Anvil');
    });

    it('kind is case-insensitive', () => {
        expect(parseHints('(item: brass key)')[0]!.kind).toBe('item');
    });
});

describe('stripHints — display only (spec §4/§7)', () => {
    it('removes the tag and one adjacent space; prose reads complete', () => {
        expect(stripHints('Bram wiped down the bar. (NPC: Bram Aldercott | Bram)'))
            .toBe('Bram wiped down the bar.');
        expect(stripHints('The ferry docked at Harrow Island (LOC: Harrow Island | the island) before dawn.'))
            .toBe('The ferry docked at Harrow Island before dawn.');
    });
    it('leaves unrecognized parentheticals alone', () => {
        expect(stripHints('She sighed (again) and left. (OOC: brb)'))
            .toBe('She sighed (again) and left. (OOC: brb)');
    });
});

describe('mergeHints — the §5 Stage 1b union, code-enforced', () => {
    it('hint kind wins; aliases union; salience floor is notable', () => {
        const merged = mergeHints(
            [ent({ name: 'Harrow Island', kind: 'event', salience: 'incidental', facts: ['was reached by ferry'] })],
            parseHints('(LOC: Harrow Island | the island)'),
            [],
        );
        expect(merged).toHaveLength(1);
        expect(merged[0]!.kind).toBe('location');
        expect(merged[0]!.aliases).toContain('the island');
        expect(merged[0]!.salience).toBe('notable');
        expect(merged[0]!.facts).toEqual(['was reached by ferry']); // LLM facts fill the rest
    });

    it('recall: a tagged entity the extractor missed is added, factless', () => {
        const merged = mergeHints([], parseHints('(NPC: Sister Maelle)'), []);
        expect(merged).toEqual([ent({ name: 'Sister Maelle', salience: 'notable' })]);
    });

    it('never upgrades salience downward; matches through aliases', () => {
        const merged = mergeHints(
            [ent({ name: 'the innkeeper', salience: 'central' })],
            parseHints('(NPC: Bram Aldercott | the innkeeper)'),
            [],
        );
        expect(merged).toHaveLength(1);
        expect(merged[0]!.salience).toBe('central');
        expect(merged[0]!.aliases).toContain('Bram Aldercott');
    });

    it('the player backstop applies to hints too (spec §3 MUST NOT)', () => {
        const merged = mergeHints([], parseHints('(NPC: Maggie | the newcomer)'), ['Maggie']);
        expect(merged).toEqual([]);
    });
});

describe('hintsBlock', () => {
    it('renders the prompt seed', () => {
        const block = hintsBlock(parseHints('(NPC: Bram Aldercott | Bram)'));
        expect(block).toContain('NARRATOR TAGS');
        expect(block).toContain('- Bram Aldercott [character] (aka Bram)');
    });
});
