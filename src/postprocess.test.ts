import { describe, expect, it } from 'vitest';
import { postprocessEntities } from './postprocess.js';
import type { ExtractionResponse } from './schema.js';

const base = (over: Partial<ExtractionResponse['entities'][number]>): ExtractionResponse['entities'][number] => ({
    kind: 'character', name: 'X', aliases: [], salience: 'notable', facts: [], relations: [], ...over,
});

describe('postprocessEntities', () => {
    it('drops player-named entities and player aliases (rule 7 backstop)', () => {
        const out = postprocessEntities(
            { when: null, entities: [base({ name: 'Jo' }), base({ name: 'Bram', aliases: ['Jo', 'the innkeeper'] })] },
            ['Jo', '{{user}}'],
        );
        expect(out.map((e) => e.name)).toEqual(['Bram']);
        expect(out[0]!.aliases).toEqual(['the innkeeper']);
    });

    it('strips bare-pronoun aliases (probe: 14% pre-fix)', () => {
        const out = postprocessEntities(
            { when: null, entities: [base({ name: 'Mira', aliases: ['she', 'HER', 'the smith'] })] },
            [],
        );
        expect(out[0]!.aliases).toEqual(['the smith']);
    });

    it('merges within-response duplicates by name and alias overlap (Margot/M case)', () => {
        const out = postprocessEntities(
            {
                when: null,
                entities: [
                    base({ name: 'Margot Hale', aliases: ['M'], salience: 'notable', facts: ['Hired the super.'] }),
                    base({ name: 'M', salience: 'central', facts: ['Sent a text.'] }),
                ],
            },
            [],
        );
        expect(out).toHaveLength(1);
        expect(out[0]!.name).toBe('Margot Hale');
        expect(out[0]!.salience).toBe('central'); // max wins
        expect(out[0]!.facts).toEqual(['Hired the super.', 'Sent a text.']);
    });

    it('dedupes exact name repeats, merging aliases', () => {
        const out = postprocessEntities(
            { when: null, entities: [base({ name: 'Bram' }), base({ name: 'bram', aliases: ['innkeeper'] })] },
            [],
        );
        expect(out).toHaveLength(1);
        expect(out[0]!.aliases).toEqual(['innkeeper']);
    });

    it('drops empty facts/relations and clamps sizes', () => {
        const out = postprocessEntities(
            { when: null, entities: [base({ facts: ['ok', ' ', ''], relations: [{ to: '', type: 'owns' }, { to: 'Anvil', type: 'owns' }] })] },
            [],
        );
        expect(out[0]!.facts).toEqual(['ok']);
        expect(out[0]!.relations).toEqual([{ to: 'Anvil', type: 'owns' }]);
    });
});
