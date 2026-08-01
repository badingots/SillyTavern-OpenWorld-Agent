import { syncBookActivation } from './activation.js';
import { buildEntry, nextUid } from './books.js';
import { WI_ROSTER } from './constants.js';
import type { Journal } from './journal.js';
import { loadLedger, saveLedger } from './ledger.js';
import { error as logError } from './logger.js';
import { worldBookName } from './sandbox.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import type { Ledger } from './types.js';

/**
 * The roster (§12): one constant entry in {prefix}_World, regenerated
 * deterministically from the registry. A card whose job is generating NPCs
 * will happily invent a second innkeeper for the same tavern — the roster is
 * what stops that. Three rules, all from §12: promoted entities only (the
 * gating philosophy has no side door), tags come from registry.blurb (never
 * parsed back out of projection output), and regeneration is DEBOUNCED per
 * approval session, not per click (a constant entry is the most cache-hostile
 * write pattern available).
 */

export const ROSTER_LABEL = 'World Roster (OpenWorld)';
const DEBOUNCE_MS = 4000;

/** Pure: the roster line, or null when nothing is promoted. */
export function rosterContent(ledger: Ledger): string | null {
    const promoted = Object.values(ledger.registry).filter((e) => e.state === 'promoted');
    if (!promoted.length) return null;
    const items = promoted.map((e) => (e.blurb ? `${e.canonical} (${e.blurb})` : e.canonical));
    return `Known to this world: ${items.join(' · ')}`;
}

/** Write (or remove) the roster entry for a ledger's world. Saves rosterUid. */
export async function updateRoster(ledger: Ledger, journal: Journal): Promise<void> {
    const prefix = getSettings().worlds[ledger.worldId]?.prefix;
    if (!prefix) return;
    const book = worldBookName(prefix);
    const content = rosterContent(ledger);

    const existingBooks = await st.bookNames();
    const bookExists = existingBooks.includes(book);
    if (content === null && !bookExists) return; // nothing to write, nothing to clean

    let data = await st.loadBook(book);
    if (!data || typeof data !== 'object' || !data.entries) data = { entries: {} };

    if (content === null) {
        // Last promoted entity reverted away — take the roster down with it.
        if (ledger.rosterUid != null && data.entries[String(ledger.rosterUid)]) {
            delete data.entries[String(ledger.rosterUid)];
            await st.saveBook(book, data);
        }
        ledger.rosterUid = null;
        await saveLedger(ledger);
        journal.record('roster_removed', { book });
        return;
    }

    const uid = ledger.rosterUid ?? nextUid(data.entries);
    const existing = data.entries[String(uid)];
    if (existing) {
        if (existing.content === content) return; // no churn for identical content
        existing.content = content;
        existing.comment = ROSTER_LABEL;
    } else {
        data.entries[String(uid)] = buildEntry(uid, ROSTER_LABEL, [], content, WI_ROSTER);
    }
    await st.saveBook(book, data);
    if (ledger.rosterUid !== uid) {
        ledger.rosterUid = uid;
        await saveLedger(ledger);
    }
    journal.record('roster_updated', { book, uid, entities: content.split('·').length });
    if (!bookExists) await syncBookActivation(journal); // first write created the book
}

let timer: ReturnType<typeof setTimeout> | null = null;

/**
 * Debounced regeneration (§12): one rewrite per approval session. Reloads the
 * ledger at fire time — the inbox reloads per action, so a captured reference
 * would be stale by then.
 */
export function scheduleRosterUpdate(worldId: string, journal: Journal): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
        timer = null;
        void (async () => {
            const ledger = await loadLedger(worldId);
            if (ledger) await updateRoster(ledger, journal);
        })().catch((e) => logError('roster update failed', e));
    }, DEBOUNCE_MS);
}
