import { describe, expect, it } from 'vitest';
import { defaultSettings, migrateSettings } from './settings.js';

describe('migrateSettings', () => {
    it('returns defaults for undefined/garbage input', () => {
        expect(migrateSettings(undefined)).toEqual(defaultSettings());
        expect(migrateSettings({} as any)).toEqual(defaultSettings());
        expect(migrateSettings({ v: 'nope' } as any)).toEqual(defaultSettings());
    });

    it('preserves user values while filling missing keys', () => {
        const migrated = migrateSettings({ v: 1, debugMode: true });
        expect(migrated.debugMode).toBe(true);
        expect(migrated.enableInNewChats).toBe('on');
        expect(migrated.worlds).toEqual({});
    });

    it('is idempotent', () => {
        const once = migrateSettings({ v: 1, debugMode: true, worlds: { w_a: { displayName: 'A', prefix: 'A' } } });
        const twice = migrateSettings(once as any);
        expect(twice).toEqual(once);
    });
});
