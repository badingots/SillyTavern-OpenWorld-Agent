import { getMode } from './binding.js';
import { hideProgressPill, showProgressPill } from './display.js';
import { checkInclusion } from './inclusion.js';
import type { Journal } from './journal.js';
import { error as logError } from './logger.js';
import { runCandidacyPipeline } from './pipeline.js';
import { buildPacks, type ExtractionQueue } from './queue.js';
import { deriveWorkList } from './scan.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import type { ExtractionSettings, StMessage } from './types.js';

/**
 * Backfill (§5): the explicit, user-initiated deep pass. Estimate before
 * committing, newest-first so stopping early still leaves the current cast,
 * candidacy suppressed until the run ends, and — because the work-list is
 * derived (P2) — stopping and restarting costs nothing: no cursor, no
 * checkpoint, the re-scan just picks up whatever still lacks a record.
 */

/** Rough per-request overhead in tokens: rules + schema + known entities. */
const REQUEST_OVERHEAD_TOKENS = 1300;
/** Rough response tokens per target. */
const RESPONSE_TOKENS_PER_MESSAGE = 150;

let active = false;
let poll: ReturnType<typeof setInterval> | null = null;
let startedWork = 0;

export const isBackfillActive = (): boolean => active;

export interface BackfillEstimate {
    /** Chronological work-list, unbounded lookback. */
    work: number[];
    packs: number[][];
    tokens: number;
}

/** Unbounded scan + pack + honest-approximate token math. */
export function estimateBackfill(chat: StMessage[], settings: ExtractionSettings, packSize: number, now: number): BackfillEstimate {
    const { work } = deriveWorkList(chat, { ...settings, maxLookback: 0 }, now);
    const packs = buildPacks(work, packSize, settings.contextWindow);
    let messageChars = 0;
    for (const i of work) messageChars += chat[i]?.mes.length ?? 0;
    const tokens = Math.round(
        packs.length * REQUEST_OVERHEAD_TOKENS
        + messageChars / 4
        + work.length * RESPONSE_TOKENS_PER_MESSAGE,
    );
    return { work, packs, tokens };
}

export async function startBackfill(journal: Journal, queue: ExtractionQueue): Promise<string> {
    const mode = getMode();
    if (mode !== 'on') {
        journal.record('guard_blocked', { guard: 'chat_mode', mode, stage: 'backfill' });
        return `blocked: mode is ${mode}`;
    }
    const settings = getSettings();
    if (!settings.extraction.profileId) return 'no connection profile set — /ow-profile <name>';
    if (active) return 'backfill already running — /ow-stop to end it';

    const estimate = estimateBackfill(st.chat(), settings.extraction, settings.backfill.packSize, Date.now());
    if (estimate.work.length === 0) return 'nothing to backfill — every eligible message already has a record';

    const kTokens = (estimate.tokens / 1000).toFixed(estimate.tokens >= 10_000 ? 0 : 1);
    const html = `<div style="text-align:left">
        <h3>OpenWorld Backfill</h3>
        <p><b>${estimate.work.length}</b> eligible message(s) · <b>${estimate.packs.length}</b> request(s) · ~<b>${kTokens}k</b> tokens</p>
        <p style="opacity:.75">Runs newest-first — stopping early (/ow-stop) keeps what's done.
        Proposals arrive once, when the run finishes.</p>
    </div>`;
    const c = st.ctx();
    const answer = await c.callGenericPopup(html, c.POPUP_TYPE?.CONFIRM ?? 2, '', { okButton: 'Start backfill', cancelButton: 'Cancel' });
    if (answer !== 1 && answer !== true) {
        journal.record('backfill_declined', { work: estimate.work.length });
        return 'backfill cancelled';
    }

    active = true;
    startedWork = estimate.work.length;
    queue.parallel = settings.backfill.parallel;
    queue.delayMs = settings.backfill.timeDelayMs;
    const newestFirst = [...estimate.packs].reverse(); // §5: the current cast matters most
    const added = queue.enqueue(newestFirst);
    journal.record('backfill_started', { work: estimate.work.length, packs: estimate.packs.length, added, estTokens: estimate.tokens });
    st.echoSystem(`Backfill started: ${estimate.work.length} message(s) in ${estimate.packs.length} request(s), newest first. /ow-stop to end early.`);

    // Fallback only: the primary finalize trigger is the queue's onIdle
    // callback (events.ts), which fires from the last pack's completion with
    // no timer involved — hidden-tab timer throttling delayed a poll-only
    // finalize by minutes in testing (2026-08-01). The poll survives as a
    // belt-and-braces sweep for any path that empties the queue without an
    // onIdle (e.g. /ow-stop with nothing in flight).
    if (poll) clearInterval(poll);
    showProgressPill(`⏪ Backfill 0/${startedWork}`);
    poll = setInterval(() => {
        showProgressPill(`⏪ Backfill ${Math.max(0, startedWork - queue.size)}/${startedWork}`);
        if (queue.size === 0) void finishBackfill(journal).catch((e) => logError('backfill finalize failed', e));
    }, 2000);
    return `backfilling ${estimate.work.length} message(s)`;
}

/** Idempotent: the first caller (onIdle or the fallback poll) wins. */
export async function finishBackfill(journal: Journal): Promise<void> {
    if (!active) return;
    active = false;
    if (poll) { clearInterval(poll); poll = null; }
    hideProgressPill();

    const settings = getSettings();
    const remaining = deriveWorkList(st.chat(), { ...settings.extraction, maxLookback: 0 }, Date.now()).work.length;
    const done = Math.max(0, startedWork - remaining);
    journal.record('backfill_finished', { started: startedWork, done, remaining });

    // §5: candidacy runs ONCE, when the run ends (or is stopped).
    const candidacy = await runCandidacyPipeline(journal, { manual: true });
    st.echoSystem(`Backfill finished: ${done}/${startedWork} message(s) extracted${remaining ? ` (${remaining} remaining — rerun /ow-backfill to continue)` : ''}. ${candidacy}`);
}

/** Chat switch mid-run: the queue already drops in-flight work; drop the run too. */
export function cancelBackfill(journal: Journal, reason: string): void {
    if (!active) return;
    active = false;
    if (poll) { clearInterval(poll); poll = null; }
    hideProgressPill();
    journal.record('backfill_cancelled', { reason });
}

/** Eligible-message count for /ow-status style displays. */
export function backfillEligible(chat: StMessage[], settings: ExtractionSettings): number {
    let n = 0;
    for (const message of chat) if (checkInclusion(message, settings).ok) n++;
    return n;
}
