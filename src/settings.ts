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
        extraction: {
            profileId: '',
            autoExtract: true, // safe even when on: no profile → journaled no-op
            includeUser: false,
            minChars: 200,
            lag: 1,
            maxLookback: 20,
            triggerThreshold: 2,
            parallel: 1,
            timeDelayMs: 0,
            retryBudget: 3,
            maxResponseTokens: 2048,
            contextWindow: 3,
        },
        backfill: {
            packSize: 5, // §5: 500 calls versus 100 is the whole point
            parallel: 2,
            timeDelayMs: 0,
        },
        candidacy: {
            minEvidence: 2,
            centralAtOne: true,
            rejectCooldown: 5,
            maxInbox: 25,
        },
        compaction: {
            tokenThreshold: 300, // §11 default
            maxPerRun: 5,
        },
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
    // Nested blocks merge one level deep so additive sub-keys arrive on upgrade.
    const defaults = defaultSettings();
    return {
        ...defaults,
        ...current,
        extraction: { ...defaults.extraction, ...(current.extraction ?? {}) },
        backfill: { ...defaults.backfill, ...(current.backfill ?? {}) },
        candidacy: { ...defaults.candidacy, ...(current.candidacy ?? {}) },
        compaction: { ...defaults.compaction, ...(current.compaction ?? {}) },
    } as OwSettings;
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
