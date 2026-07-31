import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, buildUserText, knownEntitiesBlock } from './prompt.js';
import type { Ledger, StMessage } from './types.js';

const msg = (name: string, mes: string): StMessage => ({ name, mes, is_user: false, is_system: false });

describe('buildUserText', () => {
    it('window precedes target; target is last; window clamps at chat start', () => {
        const chat = [msg('A', 'one'), msg('B', 'two'), msg('C', 'three')];
        const text = buildUserText(chat, 2, 3);
        expect(text).toContain('CONTEXT');
        expect(text.indexOf('[A]: one')).toBeLessThan(text.indexOf('TARGET'));
        expect(text).toMatch(/TARGET[\s\S]*\[C\]: three$/);
        const noContext = buildUserText(chat, 0, 3);
        expect(noContext).not.toContain('CONTEXT');
    });
});

describe('knownEntitiesBlock', () => {
    const ledger = {
        v: 1, worldId: 'w', displayName: 'W', prefix: 'W', rev: 0, inbox: [],
        registry: {
            a: { id: 'a', slug: 'bram', kind: 'character', canonical: 'Bram', blurb: '', aliases: ['the innkeeper'], entryRef: null, projHash: null, state: 'promoted', mergedInto: null, firstSeen: null, lastSeen: null },
            b: { id: 'b', slug: 'x', kind: 'location', canonical: 'The Anvil', blurb: '', aliases: [], entryRef: null, projHash: null, state: 'blacklisted', mergedInto: null, firstSeen: null, lastSeen: null },
        },
    } as unknown as Ledger;

    it('lists names+aliases, skips blacklisted/merged, empty for null ledger', () => {
        const block = knownEntitiesBlock(ledger);
        expect(block).toContain('Bram (aka the innkeeper) [character]');
        expect(block).not.toContain('The Anvil');
        expect(knownEntitiesBlock(null)).toBe('');
    });

    it('system prompt includes player line only when names exist', () => {
        expect(buildSystemPrompt(null, ['Jo'])).toContain('player character is Jo');
        expect(buildSystemPrompt(null, [])).not.toContain('PLAYER:');
    });
});
