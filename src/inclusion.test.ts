import { describe, expect, it } from 'vitest';
import { checkInclusion, isOocMessage } from './inclusion.js';
import type { ExtractionSettings, StMessage } from './types.js';

const S = { includeUser: false, minChars: 100 } as ExtractionSettings;
const msg = (over: Partial<StMessage>): StMessage => ({ mes: 'x'.repeat(200), is_user: false, is_system: false, ...over });

describe('checkInclusion', () => {
    it('accepts long narrator prose', () => {
        expect(checkInclusion(msg({}), S)).toEqual({ ok: true });
    });
    it('rejects system, user (by setting), short, and OOC', () => {
        expect(checkInclusion(msg({ is_system: true }), S)).toMatchObject({ reason: 'system' });
        expect(checkInclusion(msg({ is_user: true }), S)).toMatchObject({ reason: 'user' });
        expect(checkInclusion(msg({ is_user: true }), { ...S, includeUser: true })).toEqual({ ok: true });
        expect(checkInclusion(msg({ mes: 'short' }), S)).toMatchObject({ reason: 'too_short' });
        expect(checkInclusion(msg({ mes: 'OOC: ' + 'x'.repeat(200) }), S)).toMatchObject({ reason: 'ooc' });
    });
});

describe('isOocMessage', () => {
    it('matches the meta-planning prefixes', () => {
        expect(isOocMessage('OOC: should we wrap the binder scene?')).toBe(true);
        expect(isOocMessage('ooc - yes')).toBe(true);
        expect(isOocMessage('((let\'s skip ahead))')).toBe(true);
        expect(isOocMessage('[OOC] note')).toBe(true);
        expect(isOocMessage('// meta')).toBe(true);
    });
    it('does not match narrative prose', () => {
        expect(isOocMessage('Theooc word appears mid-sentence.')).toBe(false);
        expect(isOocMessage('She said (quietly) hello.')).toBe(false);
    });
});
