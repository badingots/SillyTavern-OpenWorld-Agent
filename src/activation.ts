import { getBinding } from './binding.js';
import { knownPrefixes } from './ledger.js';
import { debug } from './logger.js';
import { bookBelongsToPrefix, isManagedBook } from './sandbox.js';
import { getSettings } from './settings.js';
import * as st from './st.js';

/**
 * Per-chat book activation (§12 as amended by ST-API-Spikes #3): ST has no
 * per-chat multi-book binding, so the mechanism IS the global selection,
 * managed on every chat switch. This routine RECONCILES rather than toggles —
 * a crash mid-chat leaves stray managed books in the global list, and the next
 * chat switch must clean them up regardless of how they got there.
 */
export async function syncBookActivation(journal: { record(e: string, d?: Record<string, unknown>): unknown }): Promise<void> {
    const binding = getBinding();
    const settings = getSettings();
    const prefixes = knownPrefixes();

    const boundPrefix = binding?.worldId ? settings.worlds[binding.worldId]?.prefix ?? null : null;
    const wantActive = binding !== null && binding.mode !== 'off' && boundPrefix !== null;

    const allBooks = await st.bookNames();
    const active = new Set(st.activeBookNames());

    const desired = wantActive
        ? allBooks.filter((b) => bookBelongsToPrefix(b, boundPrefix!))
        : [];
    const desiredSet = new Set(desired);

    // Deactivate stray managed books (other worlds', or ours when mode=off).
    for (const book of active) {
        if (isManagedBook(book, prefixes) && !desiredSet.has(book)) {
            await st.setBookActive(book, false);
            journal.record('book_deactivated', { book, reason: desiredSet.size ? 'other_world' : 'mode_or_unbound' });
        }
    }
    // Activate the bound world's books.
    for (const book of desired) {
        if (!active.has(book)) {
            await st.setBookActive(book, true);
            journal.record('book_activated', { book });
        }
    }
    debug('book activation synced', { boundPrefix, mode: binding?.mode ?? null, desired });
}
