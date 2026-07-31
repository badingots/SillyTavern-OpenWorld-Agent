import { syncBookActivation } from './activation.js';
import { getMode } from './binding.js';
import { renderContent, writeEntry } from './books.js';
import { foldEntity } from './fold.js';
import type { Journal } from './journal.js';
import { saveLedger } from './ledger.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import { bookNameFor } from './sandbox.js';
import type { Ledger, Proposal } from './types.js';

/**
 * Inbox operations (§5 Stages 3–4). Every write follows §13.2 ordering:
 * ledger first (intent), then books, then projection recorded. Per-item revert
 * is a status flip + re-fold (P8).
 */

export interface OpResult { ok: boolean; message: string }

function pendingProposal(ledger: Ledger, pid: string): Proposal | null {
    return ledger.inbox.find((p) => p.pid === pid && p.status === 'pending') ?? null;
}

export async function approveProposal(ledger: Ledger, pid: string, journal: Journal): Promise<OpResult> {
    if (getMode() !== 'on') return { ok: false, message: `blocked: mode is ${getMode()}` };
    const proposal = pendingProposal(ledger, pid);
    if (!proposal) return { ok: false, message: 'proposal not pending' };
    const entity = ledger.registry[proposal.entityId];
    if (!entity) return { ok: false, message: 'entity missing from registry' };

    // Ledger first: record the decision…
    proposal.status = 'approved';
    proposal.decidedAt = Date.now();
    const intent = await saveLedger(ledger);
    if (!intent.ok) {
        proposal.status = 'pending';
        proposal.decidedAt = null;
        journal.record('ledger_save_failed', { stage: 'approve_intent', pid });
        return { ok: false, message: 'ledger save failed — nothing written (§13.3)' };
    }
    journal.record('proposal_approved', { pid, entityId: entity.id, kind: proposal.kind });

    // …then fold and write the book.
    const folded = foldEntity(ledger, entity.id);
    if (!folded) return { ok: false, message: 'fold produced nothing (no create approved yet?)' };
    folded.uid = entity.entryRef?.uid ?? null;
    const prefix = getSettings().worlds[ledger.worldId]?.prefix;
    if (!prefix) return { ok: false, message: 'world missing from index' };

    const outcome = await writeEntry(prefix, folded);
    if (!outcome.ok || outcome.uid === null) {
        journal.record('book_write_failed', { pid, book: outcome.book });
        return { ok: false, message: `book write failed (${outcome.book}); intent recorded — reconcile will repair (§13.2)` };
    }

    entity.entryRef = { kind: folded.kind, uid: outcome.uid };
    entity.projHash = outcome.contentHash;
    entity.state = 'promoted';
    const final = await saveLedger(ledger);
    if (!final.ok) journal.record('ledger_save_failed', { stage: 'approve_projection', pid });
    journal.record('commit_applied', { pid, entityId: entity.id, book: outcome.book, uid: outcome.uid });
    await syncBookActivation(journal); // a first-of-kind approve creates the book — activate it
    return { ok: true, message: `${entity.canonical} → ${outcome.book}::${outcome.uid}` };
}

export async function rejectProposal(ledger: Ledger, pid: string, journal: Journal): Promise<OpResult> {
    const proposal = pendingProposal(ledger, pid);
    if (!proposal) return { ok: false, message: 'proposal not pending' };
    proposal.status = 'rejected';
    proposal.decidedAt = Date.now();
    const entity = ledger.registry[proposal.entityId];
    if (entity && proposal.kind === 'create') {
        entity.state = 'rejected';
        entity.mentionsSinceRejected = 0;
    }
    const save = await saveLedger(ledger);
    journal.record('proposal_rejected', { pid, entityId: proposal.entityId, saved: save.ok });
    return { ok: save.ok, message: save.ok ? 'rejected' : 'rejected (ledger save failed!)' };
}

/** "Never propose this" — permanent until the user clears it (§5 Stage 2). */
export async function blacklistEntity(ledger: Ledger, pid: string, journal: Journal): Promise<OpResult> {
    const proposal = ledger.inbox.find((p) => p.pid === pid);
    const entity = proposal ? ledger.registry[proposal.entityId] : null;
    if (!proposal || !entity) return { ok: false, message: 'not found' };
    if (proposal.status === 'pending') {
        proposal.status = 'rejected';
        proposal.decidedAt = Date.now();
    }
    entity.state = 'blacklisted';
    const save = await saveLedger(ledger);
    journal.record('entity_blacklisted', { entityId: entity.id, canonical: entity.canonical, saved: save.ok });
    return { ok: save.ok, message: `${entity.canonical}: never propose again` };
}

/**
 * Per-item revert (P8): flip the decision, re-fold, rewrite — or remove the
 * entry entirely when nothing approved remains.
 */
export async function revertProposal(ledger: Ledger, pid: string, journal: Journal): Promise<OpResult> {
    const proposal = ledger.inbox.find((p) => p.pid === pid && (p.status === 'approved' || p.status === 'auto-approved'));
    if (!proposal) return { ok: false, message: 'proposal is not approved' };
    const entity = ledger.registry[proposal.entityId];
    if (!entity) return { ok: false, message: 'entity missing' };

    proposal.status = 'rejected';
    proposal.decidedAt = Date.now();
    const intent = await saveLedger(ledger);
    if (!intent.ok) return { ok: false, message: 'ledger save failed' };
    journal.record('proposal_reverted', { pid, entityId: entity.id });

    const prefix = getSettings().worlds[ledger.worldId]?.prefix;
    if (!prefix) return { ok: false, message: 'world missing from index' };
    const folded = foldEntity(ledger, entity.id);

    if (!folded) {
        // Nothing approved remains — remove the entry from the book.
        if (entity.entryRef) {
            const book = bookNameFor(prefix, entity.entryRef.kind);
            const data = await st.loadBook(book);
            if (data?.entries && data.entries[String(entity.entryRef.uid)]) {
                delete data.entries[String(entity.entryRef.uid)];
                await st.saveBook(book, data);
            }
        }
        entity.entryRef = null;
        entity.projHash = null;
        entity.state = 'candidate';
        await saveLedger(ledger);
        journal.record('entry_removed', { entityId: entity.id });
        return { ok: true, message: `${entity.canonical}: entry removed, back to candidate` };
    }

    folded.uid = entity.entryRef?.uid ?? null;
    const outcome = await writeEntry(prefix, folded);
    if (outcome.ok && outcome.uid !== null) {
        entity.entryRef = { kind: folded.kind, uid: outcome.uid };
        entity.projHash = outcome.contentHash;
        await saveLedger(ledger);
        journal.record('entry_refolded', { entityId: entity.id, uid: outcome.uid });
        return { ok: true, message: `${entity.canonical}: re-folded without this proposal` };
    }
    return { ok: false, message: `re-fold write failed (${outcome.book})` };
}

/** Current entry content lines per promoted entity — candidacy's update-detection input. */
export async function loadEntryLines(ledger: Ledger): Promise<Map<string, string[]>> {
    const prefix = getSettings().worlds[ledger.worldId]?.prefix;
    const out = new Map<string, string[]>();
    if (!prefix) return out;
    const cache = new Map<string, { entries: Record<string, any> } | null>();
    for (const entity of Object.values(ledger.registry)) {
        if (entity.state !== 'promoted' || !entity.entryRef) continue;
        const book = bookNameFor(prefix, entity.entryRef.kind);
        if (!cache.has(book)) cache.set(book, await st.loadBook(book));
        const content: string = cache.get(book)?.entries?.[String(entity.entryRef.uid)]?.content ?? '';
        out.set(entity.id, content.split('\n').filter(Boolean));
    }
    return out;
}

export { renderContent };
