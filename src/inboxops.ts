import { syncBookActivation } from './activation.js';
import { getMode } from './binding.js';
import { parseContent, renderContent, writeEntry } from './books.js';
import { foldEntity } from './fold.js';
import { contentHash } from './hash.js';
import { proposalId } from './ids.js';
import type { Journal } from './journal.js';
import { saveLedger } from './ledger.js';
import { mergeEntities } from './registry.js';
import { scheduleRosterUpdate } from './roster.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import { bookNameFor } from './sandbox.js';
import type { Ledger, Proposal, ProposalPayload, RegistryEntity } from './types.js';

/**
 * Inbox operations (§5 Stages 3–4). Every write follows §13.2 ordering:
 * ledger first (intent), then books, then projection recorded. Per-item revert
 * is a status flip + re-fold (P8).
 */

export interface OpResult { ok: boolean; message: string }

function pendingProposal(ledger: Ledger, pid: string): Proposal | null {
    return ledger.inbox.find((p) => p.pid === pid && p.status === 'pending') ?? null;
}

/**
 * Read-before-write reconciliation (§5 Stage 4): if the entry on disk no
 * longer matches projHash, the user (or another tool) edited it. The edit is
 * CAPTURED as an auto-approved external-edit proposal — recorded, never asked
 * about, never overwritten — dated `beforeMs` so it folds ahead of whatever
 * decision triggered this check. Mutates the ledger; the caller's save
 * persists it.
 */
async function captureExternalEdit(ledger: Ledger, entity: RegistryEntity, prefix: string, beforeMs: number, journal: Journal): Promise<void> {
    if (!entity.entryRef || !entity.projHash) return;
    const book = bookNameFor(prefix, entity.entryRef.kind);
    const data = await st.loadBook(book);
    const entry = data?.entries?.[String(entity.entryRef.uid)];
    if (!entry || typeof entry.content !== 'string') return; // gone = nothing to preserve
    if (contentHash(entry.content) === entity.projHash) return;

    const { core, chronicle } = parseContent(entry.content);
    ledger.inbox.push({
        pid: proposalId(),
        kind: 'external-edit',
        entityId: entity.id,
        status: 'auto-approved', // the user already made this change — record, don't ask (§5)
        evidence: [],
        trigger: null,
        payload: {
            kind: entity.entryRef.kind,
            uid: entity.entryRef.uid,
            label: entity.canonical,
            keys: Array.isArray(entry.key) ? entry.key.slice(0, 6) : [],
            core,
            chronicle,
        },
        decidedAt: beforeMs,
        decidedPayload: null,
    });
    journal.record('external_edit_captured', { entityId: entity.id, book, uid: entity.entryRef.uid });
}

export async function approveProposal(ledger: Ledger, pid: string, journal: Journal, decidedPayload?: ProposalPayload): Promise<OpResult> {
    if (getMode() !== 'on') return { ok: false, message: `blocked: mode is ${getMode()}` };
    const proposal = pendingProposal(ledger, pid);
    if (!proposal) return { ok: false, message: 'proposal not pending' };
    // Edit-before-approve (UX pass): the user's edited payload is what folds (§5 Stage 4).
    if (decidedPayload) proposal.decidedPayload = decidedPayload;
    const entity = ledger.registry[proposal.entityId];
    if (!entity) return { ok: false, message: 'entity missing from registry' };

    // A compact/revise must still match the entry it was computed against
    // (§11/M7) — approving a stale one would erase facts it has not seen.
    if (proposal.kind === 'compact' || proposal.kind === 'revise') {
        const prefixC = getSettings().worlds[ledger.worldId]?.prefix;
        if (!prefixC || !entity.entryRef) return { ok: false, message: 'entry missing — nothing to apply this to' };
        const data = await st.loadBook(bookNameFor(prefixC, entity.entryRef.kind));
        const current = data?.entries?.[String(entity.entryRef.uid)]?.content;
        if (typeof current !== 'string') return { ok: false, message: 'entry missing — nothing to apply this to' };
        if (contentHash(current) !== proposal.basisHash) {
            const rerun = proposal.kind === 'compact' ? '/ow-compact' : '/ow-revise';
            return { ok: false, message: `entry changed since this was computed — reject it and rerun ${rerun}` };
        }
    }

    // Merge target must be valid BEFORE we record any intent.
    let survivor: RegistryEntity | null = null;
    if (proposal.kind === 'merge') {
        survivor = proposal.payload.mergeInto ? ledger.registry[proposal.payload.mergeInto] ?? null : null;
        if (!survivor || survivor.state === 'merged' || survivor.state === 'blacklisted') {
            return { ok: false, message: 'merge target missing or unavailable' };
        }
    }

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

    if (proposal.kind === 'merge' && survivor) {
        // ---- merge path (§6): loser folds into survivor; books follow. ----
        const loserEntry = entity.entryRef;
        const { repointed } = mergeEntities(ledger, entity.id, survivor.id, Date.now());
        journal.record('entities_merged', { loser: entity.id, survivor: survivor.id, repointed });
        const prefix = getSettings().worlds[ledger.worldId]?.prefix;
        if (!prefix) {
            await saveLedger(ledger);
            return { ok: false, message: 'merged in ledger, but world missing from index — books not updated' };
        }
        if (loserEntry) {
            const book = bookNameFor(prefix, loserEntry.kind);
            const data = await st.loadBook(book);
            if (data?.entries?.[String(loserEntry.uid)]) {
                delete data.entries[String(loserEntry.uid)];
                await st.saveBook(book, data);
                journal.record('entry_removed', { entityId: entity.id, book, uid: loserEntry.uid });
            }
        }
        // Hand edits to the survivor's entry are captured before the re-fold (§5 Stage 4).
        await captureExternalEdit(ledger, survivor, prefix, (proposal.decidedAt ?? Date.now()) - 1, journal);
        // Re-fold the survivor: repointed decided content lands in its entry.
        const merged = foldEntity(ledger, survivor.id);
        if (merged) {
            merged.uid = survivor.entryRef?.uid ?? null;
            merged.label = survivor.canonical;
            const outcome = await writeEntry(prefix, merged);
            if (outcome.ok && outcome.uid !== null) {
                survivor.entryRef = { kind: merged.kind, uid: outcome.uid };
                survivor.projHash = outcome.contentHash;
                survivor.state = 'promoted';
                if (merged.core['Role']) survivor.blurb = merged.core['Role'];
            } else {
                journal.record('book_write_failed', { pid, book: outcome.book });
            }
        }
        const done = await saveLedger(ledger);
        if (!done.ok) journal.record('ledger_save_failed', { stage: 'merge_projection', pid });
        scheduleRosterUpdate(ledger.worldId, journal); // §12: debounced, once per session
        return { ok: true, message: `${entity.canonical} merged into ${survivor.canonical}` };
    }

    // …then fold and write the book.
    const prefix = getSettings().worlds[ledger.worldId]?.prefix;
    if (!prefix) return { ok: false, message: 'world missing from index' };
    // Hand edits fold in FIRST (dated just before this decision), so the new
    // approval applies on top of the user's version, never over it (§5 Stage 4).
    await captureExternalEdit(ledger, entity, prefix, (proposal.decidedAt ?? Date.now()) - 1, journal);
    const folded = foldEntity(ledger, entity.id);
    if (!folded) return { ok: false, message: 'fold produced nothing (no create approved yet?)' };
    folded.uid = entity.entryRef?.uid ?? null;

    const outcome = await writeEntry(prefix, folded);
    if (!outcome.ok || outcome.uid === null) {
        journal.record('book_write_failed', { pid, book: outcome.book });
        return { ok: false, message: `book write failed (${outcome.book}); intent recorded — reconcile will repair (§13.2)` };
    }

    entity.entryRef = { kind: folded.kind, uid: outcome.uid };
    entity.projHash = outcome.contentHash;
    entity.state = 'promoted';
    // §12: the roster tag is registry.blurb, seeded from core.Role — an edit
    // at approval (decidedPayload) flows through to the roster here.
    if (folded.core['Role']) entity.blurb = folded.core['Role'];
    const final = await saveLedger(ledger);
    if (!final.ok) journal.record('ledger_save_failed', { stage: 'approve_projection', pid });
    journal.record('commit_applied', { pid, entityId: entity.id, book: outcome.book, uid: outcome.uid });
    await syncBookActivation(journal); // a first-of-kind approve creates the book — activate it
    scheduleRosterUpdate(ledger.worldId, journal); // §12: debounced, once per session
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
    if (entity && proposal.kind === 'merge' && proposal.payload.mergeInto) {
        // "These are different" is an identity fact — record it both ways so
        // candidacy never re-asks (§6).
        const other = ledger.registry[proposal.payload.mergeInto];
        if (other) {
            if (!entity.notSameAs?.includes(other.id)) entity.notSameAs = [...(entity.notSameAs ?? []), other.id];
            if (!other.notSameAs?.includes(entity.id)) other.notSameAs = [...(other.notSameAs ?? []), entity.id];
        }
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
    if (proposal.kind === 'merge') return { ok: false, message: 'un-merge is not supported — recreate the entity manually if needed' };
    const entity = ledger.registry[proposal.entityId];
    if (!entity) return { ok: false, message: 'entity missing' };

    proposal.status = 'rejected';
    proposal.decidedAt = Date.now();
    const intent = await saveLedger(ledger);
    if (!intent.ok) return { ok: false, message: 'ledger save failed' };
    journal.record('proposal_reverted', { pid, entityId: entity.id });

    const prefix = getSettings().worlds[ledger.worldId]?.prefix;
    if (!prefix) return { ok: false, message: 'world missing from index' };
    // Capture hand edits before re-folding — a hand-edited entry survives the
    // revert (the capture is decided history now), it is never clobbered or
    // deleted out from under the user (§5 Stage 4).
    await captureExternalEdit(ledger, entity, prefix, Date.now(), journal);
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
        scheduleRosterUpdate(ledger.worldId, journal); // demotion changes the roster
        return { ok: true, message: `${entity.canonical}: entry removed, back to candidate` };
    }

    folded.uid = entity.entryRef?.uid ?? null;
    const outcome = await writeEntry(prefix, folded);
    if (outcome.ok && outcome.uid !== null) {
        entity.entryRef = { kind: folded.kind, uid: outcome.uid };
        entity.projHash = outcome.contentHash;
        await saveLedger(ledger);
        journal.record('entry_refolded', { entityId: entity.id, uid: outcome.uid });
        scheduleRosterUpdate(ledger.worldId, journal);
        return { ok: true, message: `${entity.canonical}: re-folded without this proposal` };
    }
    return { ok: false, message: `re-fold write failed (${outcome.book})` };
}

/** Old chronicle per pending compact pid — the inbox diff's "before" side (§11). */
export async function loadCompactDiffs(ledger: Ledger): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    const prefix = getSettings().worlds[ledger.worldId]?.prefix;
    if (!prefix) return out;
    const cache = new Map<string, any>();
    for (const proposal of ledger.inbox) {
        if ((proposal.kind !== 'compact' && proposal.kind !== 'revise') || proposal.status !== 'pending') continue;
        const entity = ledger.registry[proposal.entityId];
        if (!entity?.entryRef) continue;
        const book = bookNameFor(prefix, entity.entryRef.kind);
        if (!cache.has(book)) cache.set(book, await st.loadBook(book));
        const content: string | undefined = cache.get(book)?.entries?.[String(entity.entryRef.uid)]?.content;
        if (typeof content === 'string') out.set(proposal.pid, parseContent(content).chronicle);
    }
    return out;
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
