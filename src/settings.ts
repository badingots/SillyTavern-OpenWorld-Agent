import { MODULE, SETTINGS_VERSION } from './constants.js';
import { setDebugLogging } from './logger.js';
import * as st from './st.js';
import type { OwSettings } from './types.js';

export function defaultSettings(): OwSettings {
    return {
        v: SETTINGS_VERSION,
        debugMode: false,
        enableInNewChats: 'on',
        worlds: {},
    };
}

/**
 * Versioned migration chain, WREC-style: each step upgrades v → v+1. The chain
 * runs lazily on load (manifest hooks.update only marks pending — 5s timeout,
 * §4). v1 is current, so the chain is a scaffold; it exists from day one so the
 * first real migration has somewhere to live.
 */
type Migration = (prev: Record<string, any>) => Record<string, any>;
const MIGRATIONS: Record<number, Migration> = {
    // 1: (prev) => ({ ...prev, v: 2, newField: default }),
};

export function migrateSettings(raw: Record<string, any> | undefined): OwSettings {
    if (!raw || typeof raw !== 'object' || typeof raw.v !== 'number') {
        return defaultSettings();
    }
    let current = { ...raw };
    while (current.v < SETTINGS_VERSION) {
        const step = MIGRATIONS[current.v];
        if (!step) return { ...defaultSettings(), ...current, v: SETTINGS_VERSION };
        current = step(current);
    }
    // Fill any missing keys with defaults without clobbering existing values.
    return { ...defaultSettings(), ...current } as OwSettings;
}

let cached: OwSettings | null = null;

export function getSettings(): OwSettings {
    if (cached) return cached;
    const all = st.extensionSettings();
    cached = migrateSettings(all[MODULE]);
    all[MODULE] = cached;
    setDebugLogging(cached.debugMode);
    return cached;
}

export function saveSettings(): void {
    st.saveSettingsDebounced();
}

/** Test hook. */
export function resetSettingsCache(): void {
    cached = null;
}
