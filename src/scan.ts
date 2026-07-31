import { checkInclusion } from './inclusion.js';
import { getRecord, isNewSwipe, isStale, messageHash } from './msgdata.js';
import type { ExtractionSettings, ObservationRecord, StMessage } from './types.js';

/**
 * The derived work-list (P2): no cursor, no watermark. Walk backward, collect
 * messages that need extraction. Because state lives on the message, deletes,
 * branches, and checkouts can't desynchronize anything.
 *
 * A message needs extraction when:
 *  - it passes inclusion, is past the lag, within maxLookback, AND
 *  - it has no record, OR its record is STALE (hash drift — covers edits,
 *    continues, and external rewrites with zero event bookkeeping), OR its
 *    record is a transient error whose backoff has elapsed and budget remains.
 *
 * Skip markers are re-evaluated on staleness too: a message once skipped as
 * too_short that grew past the threshold becomes eligible again (§9).
 */

export interface ScanResult {
    /** Chronological indices to extract. */
    work: number[];
    /** Per-scan tallies for the journal — no silent no-ops (§13.7). */
    tally: Record<string, number>;
}

/** Exponential backoff for transient errors: 30s · 2^(attempts-1), cap 10 min. */
export function retryDueAt(error: { attempts: number; lastAt: number }): number {
    const backoffMs = Math.min(30_000 * 2 ** Math.max(0, error.attempts - 1), 600_000);
    return error.lastAt + backoffMs;
}

function recordNeedsWork(message: StMessage, record: ObservationRecord | null, settings: ExtractionSettings, now: number): { needs: boolean; why: string } {
    if (!record) return { needs: true, why: 'no_record' };
    if (isStale(message, record)) return { needs: true, why: 'stale' };
    if (record.error) {
        if (record.error.kind === 'permanent') return { needs: false, why: 'error_permanent' };
        if (record.error.attempts >= settings.retryBudget) return { needs: false, why: 'error_budget_exhausted' };
        if (now >= retryDueAt(record.error)) return { needs: true, why: 'error_retry_due' };
        return { needs: false, why: 'error_backoff' };
    }
    return { needs: false, why: record.skipped ? 'skipped' : 'done' };
}

export function deriveWorkList(
    chat: StMessage[],
    settings: ExtractionSettings,
    now: number,
): ScanResult {
    const work: number[] = [];
    const tally: Record<string, number> = {};
    const bump = (k: string): void => { tally[k] = (tally[k] ?? 0) + 1; };

    let depth = 0; // counts ELIGIBLE messages, for lag/lookback (MessageSummarize's shape)
    for (let i = chat.length - 1; i >= 0; i--) {
        const message = chat[i]!;

        // A new swipe mid-generation isn't extractable content yet.
        if (isNewSwipe(message)) { bump('new_swipe'); continue; }

        const inclusion = checkInclusion(message, settings);
        if (!inclusion.ok) { bump(`excluded_${inclusion.reason}`); continue; }

        depth++;
        if (depth <= settings.lag) { bump('lagging'); continue; }
        if (settings.maxLookback > 0 && depth > settings.maxLookback + settings.lag) {
            bump('beyond_lookback');
            break;
        }

        const verdict = recordNeedsWork(message, getRecord(message), settings, now);
        bump(verdict.why);
        if (verdict.needs) work.push(i);
    }

    work.reverse(); // chronological
    return { work, tally };
}

/** A skip marker so the scan doesn't re-evaluate forever; hash makes it stale-able. */
export function skipRecord(owMsgId: string, message: StMessage, reason: string): ObservationRecord {
    return { v: 1, owMsgId, hash: messageHash(message), at: Date.now(), skipped: reason };
}
