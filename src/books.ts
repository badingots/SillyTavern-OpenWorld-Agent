import { WI_DEFAULTS } from './constants.js';
import { contentHash } from './hash.js';
import { bookNameFor } from './sandbox.js';
import * as st from './st.js';
import type { EntityKind, ProposalPayload, WiFields } from './types.js';

/**
 * The Layer 3 write path. Books are created lazily on first commit of a kind
 * (§8); every entry is written with EXPLICIT WI activation fields (§8) rather
 * than inheriting from a neighbor (the WREC failure mode).
 */

// ---------- pure helpers (unit-tested) ----------

/** Render core + chronicle into entry content (§11 shape). */
export function renderContent(core: Record<string, string>, chronicle: string[]): string {
    const parts: string[] = [];
    const coreKeys = Object.keys(core);
    if (coreKeys.length > 0) {
        parts.push('[CORE]');
        for (const key of coreKeys) parts.push(`${key}: ${core[key]}`);
        parts.push('[/CORE]');
    }
    for (const line of chronicle) parts.push(line);
    return parts.join('\n');
}

/**
 * Inverse of renderContent — parse entry content back into core + chronicle
 * (external-edit capture, §5 Stage 4). Lenient: a malformed core line falls
 * through to the chronicle rather than being lost; text is never dropped.
 */
export function parseContent(content: string): { core: Record<string, string>; chronicle: string[] } {
    const core: Record<string, string> = {};
    const chronicle: string[] = [];
    let inCore = false;
    for (const raw of content.split('\n')) {
        const line = raw.trim();
        if (line === '[CORE]') { inCore = true; continue; }
        if (line === '[/CORE]') { inCore = false; continue; }
        if (!line) continue;
        if (inCore) {
            const m = line.match(/^([^:]+):\s*(.*)$/);
            if (m) core[m[1]!.trim()] = m[2]!;
            else chronicle.push(line);
        } else {
            chronicle.push(line);
        }
    }
    return { core, chronicle };
}

/** Next free uid in an ST-format entries map. */
export function nextUid(entries: Record<string, { uid?: number }>): number {
    let max = -1;
    for (const [key, entry] of Object.entries(entries)) {
        const uid = typeof entry?.uid === 'number' ? entry.uid : Number(key);
        if (Number.isFinite(uid) && uid > max) max = uid;
    }
    return max + 1;
}

/** Build an ST world info entry object with explicit activation fields. */
export function buildEntry(
    uid: number,
    label: string,
    keys: string[],
    content: string,
    wi: WiFields,
): Record<string, unknown> {
    return {
        uid,
        key: keys.slice(0, 6), // keyword cap (§11)
        keysecondary: [],
        comment: label,
        content,
        constant: wi.constant,
        selective: wi.selective,
        selectiveLogic: 0,
        addMemo: true,
        order: wi.order,
        position: wi.position,
        disable: false,
        excludeRecursion: !wi.scanRecursion,
        preventRecursion: wi.preventRecursion,
        probability: wi.probability,
        useProbability: true,
        depth: wi.depth,
        group: '',
        groupOverride: false,
        groupWeight: 100,
        scanDepth: null,
        caseSensitive: null,
        matchWholeWords: null,
        useGroupScoring: null,
        automationId: '',
        role: 0,
        vectorized: false,
        sticky: 0,
        cooldown: 0,
        delay: 0,
    };
}

export function effectiveWi(kind: EntityKind, overrides?: Partial<WiFields>): WiFields {
    return { ...WI_DEFAULTS[kind], ...(overrides ?? {}) };
}

// ---------- ST-facing write path ----------

export interface WriteOutcome {
    ok: boolean;
    book: string;
    uid: number | null;
    contentHash: string | null;
    created: boolean;
    error?: unknown;
}

/**
 * Write (create or update) an entry from a proposal payload.
 * Ledger-first ordering is the CALLER's job (§13.2): record intent, then call
 * this, then record the outcome.
 */
export async function writeEntry(prefix: string, payload: ProposalPayload): Promise<WriteOutcome> {
    const book = bookNameFor(prefix, payload.kind);
    try {
        // loadWorldInfo returns a DUMMY empty book for missing files (server /get
        // with allowDummy=true, verified live) — existence must come from the
        // file list, not from load nullness.
        const existing_books = await st.bookNames();
        const created = !existing_books.includes(book);
        let data = await st.loadBook(book);
        if (!data || typeof data !== 'object' || !data.entries) {
            data = { entries: {} };
        }

        const uid = payload.uid ?? nextUid(data.entries);
        const content = renderContent(payload.core, payload.chronicle);
        const wi = effectiveWi(payload.kind, payload.wi);
        const existing = data.entries[String(uid)];

        if (existing && payload.uid !== null) {
            // Update: replace content/label/keys, preserve activation fields the
            // user may have hand-tuned in the native editor.
            existing.comment = payload.label;
            existing.key = payload.keys.slice(0, 6);
            existing.content = content;
        } else {
            data.entries[String(uid)] = buildEntry(uid, payload.label, payload.keys, content, wi);
        }

        await st.saveBook(book, data);
        return { ok: true, book, uid, contentHash: contentHash(content), created };
    } catch (error) {
        return { ok: false, book, uid: null, contentHash: null, created: false, error };
    }
}
