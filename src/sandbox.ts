import { BOOK_FOR, WORLD_BOOK } from './constants.js';
import type { EntityKind } from './types.js';

/**
 * The namespace sandbox (P5). We are structurally blind to any book that fails
 * this test — enforced at load, search, and write, never merely prompted.
 *
 * Multihog's strict rule, adopted: bookName matches `prefix` exactly, or
 * `prefix + '_' + suffix` where the suffix contains NO underscore — so
 * "Thornwick" does not match "Thornwick_2026_05_Characters" (that belongs to a
 * different, longer prefix).
 */
export function bookBelongsToPrefix(bookName: string, prefix: string): boolean {
    if (!prefix) return false;
    const book = String(bookName).toLowerCase();
    const pref = String(prefix).toLowerCase();
    if (book === pref) return true;
    if (!book.startsWith(pref + '_')) return false;
    const suffix = book.slice(pref.length + 1);
    return suffix.length > 0 && !suffix.includes('_');
}

/** Resolve a kind to its book name at access time (§7.3 — never stored). */
export function bookNameFor(prefix: string, kind: EntityKind): string {
    return `${prefix}_${BOOK_FOR[kind]}`;
}

export function worldBookName(prefix: string): string {
    return `${prefix}_${WORLD_BOOK}`;
}

/** Is this book managed by ANY known world? (Activation reconcile, spikes #3.) */
export function isManagedBook(bookName: string, prefixes: string[]): boolean {
    return prefixes.some((p) => bookBelongsToPrefix(bookName, p));
}

/**
 * Sanitize a display name into a lorebook prefix: alphanumeric only, no
 * underscores (underscores are the namespace separator), no spaces (book names
 * are filenames).
 */
export function sanitizePrefix(name: string): string {
    const cleaned = name
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '')
        .slice(0, 32);
    return cleaned || 'World';
}
