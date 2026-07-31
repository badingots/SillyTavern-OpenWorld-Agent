import { LEDGER_VERSION, ledgerKey } from './constants.js';
import { worldId as mintWorldId } from './ids.js';
import { sanitizePrefix } from './sandbox.js';
import { getSettings, saveSettings } from './settings.js';
import * as st from './st.js';
import type { Ledger } from './types.js';

/**
 * Ledger storage (§7.2): localforage, one record per world. The ledger is the
 * one non-derivable layer — every save is awaited and CHECKED (§13.3); callers
 * must surface failure, not swallow it.
 */

export interface SaveResult {
    ok: boolean;
    conflict?: boolean;
    error?: unknown;
}

export async function loadLedger(worldIdStr: string): Promise<Ledger | null> {
    try {
        const raw = await st.storage().getItem<Ledger>(ledgerKey(worldIdStr));
        if (!raw || typeof raw !== 'object') return null;
        return migrateLedger(raw);
    } catch {
        return null;
    }
}

/**
 * Optimistic concurrency (§7.6): compare stored rev before writing. If another
 * chat advanced it, report conflict — caller re-reads, re-applies, retries.
 */
export async function saveLedger(ledger: Ledger): Promise<SaveResult> {
    try {
        const stored = await st.storage().getItem<Ledger>(ledgerKey(ledger.worldId));
        if (stored && stored.rev > ledger.rev) {
            return { ok: false, conflict: true };
        }
        ledger.rev += 1;
        await st.storage().setItem(ledgerKey(ledger.worldId), ledger);
        return { ok: true };
    } catch (error) {
        return { ok: false, error };
    }
}

/** Lazy migration on load, mirroring settings.ts. v1 = current. */
export function migrateLedger(raw: Ledger): Ledger {
    if (raw.v === LEDGER_VERSION) return raw;
    // Future: stepwise chain. Unknown/newer versions pass through untouched.
    return raw;
}

/**
 * Mint a new world (§7.1: ONLY on first write, never on resolve). Registers it
 * in the settings worlds index and persists the empty ledger.
 */
export async function mintWorld(displayName: string): Promise<{ ledger: Ledger; save: SaveResult }> {
    const settings = getSettings();
    const id = mintWorldId();

    // De-duplicate the prefix against existing worlds with a numeric suffix.
    const base = sanitizePrefix(displayName);
    const taken = new Set(Object.values(settings.worlds).map((w) => w.prefix.toLowerCase()));
    let prefix = base;
    for (let n = 2; taken.has(prefix.toLowerCase()); n++) prefix = `${base}${n}`;

    const ledger: Ledger = {
        v: LEDGER_VERSION,
        worldId: id,
        displayName,
        prefix,
        rev: 0,
        registry: {},
        inbox: [],
    };

    const save = await saveLedger(ledger);
    if (save.ok) {
        settings.worlds[id] = { displayName, prefix };
        saveSettings();
    }
    return { ledger, save };
}

/** All known prefixes — the sandbox boundary for activation reconcile. */
export function knownPrefixes(): string[] {
    return Object.values(getSettings().worlds).map((w) => w.prefix);
}
