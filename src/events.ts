import { syncBookActivation } from './activation.js';
import { cancelBackfill, finishBackfill, isBackfillActive } from './backfill.js';
import { getBinding, getMode } from './binding.js';
import { refreshAll, refreshMessage } from './display.js';
import { extractPack } from './extract.js';
import type { Journal } from './journal.js';
import { loadLedger } from './ledger.js';
import { error as logError } from './logger.js';
import { clearRecord, isNewSwipe } from './msgdata.js';
import { runCandidacyPipeline } from './pipeline.js';
import { ExtractionQueue } from './queue.js';
import { deriveWorkList } from './scan.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import type { Ledger } from './types.js';

/**
 * The event layer (§9). Guard order is the design: per-chat mode first, then
 * the flags each earned by someone else's bug report. Every refusal journals
 * its reason — no silent no-ops (§13.7).
 */

let justOpened = false;
let justAborted = false;
let cachedLedger: Ledger | null = null;

let candidacyTimer: ReturnType<typeof setTimeout> | null = null;

export function makeQueue(journal: Journal): ExtractionQueue {
    const queue = new ExtractionQueue(
        async (pack) => {
            const chat = st.chat();
            const alive = pack.filter((i) => !!chat[i]); // deleted mid-flight (§13.5)
            if (!alive.length) return;
            await extractPack(chat, alive, getSettings().extraction, cachedLedger, journal);
            for (const i of alive) if (chat[i]) refreshMessage(i, chat[i]);
        },
        () => {
            refreshAll();
            // §5 Backfill: collect observations only; the run's ONE candidacy
            // pass fires here, from the last pack's completion — timer-free,
            // so hidden-tab throttling can't delay it (backfill.ts).
            if (isBackfillActive()) {
                void finishBackfill(journal).catch((e) => logError('backfill finalize failed', e));
                return;
            }
            // §9: candidacy runs after each extraction batch — debounced so a
            // trickle of late results produces one run, not five.
            if (candidacyTimer) clearTimeout(candidacyTimer);
            candidacyTimer = setTimeout(() => {
                void runCandidacyPipeline(journal).catch((e) => logError('candidacy after batch failed', e));
            }, 800);
        },
    );
    return queue;
}

export interface ScanOptions {
    manual?: boolean;
}

/** Scan-and-enqueue. The auto path holds below the trigger threshold; manual ignores it. */
export async function runScan(journal: Journal, queue: ExtractionQueue, opts: ScanOptions = {}): Promise<string> {
    const settings = getSettings();
    const mode = getMode();

    if (mode !== 'on') {
        journal.record('guard_blocked', { guard: 'chat_mode', mode, manual: !!opts.manual });
        return `blocked: mode is ${mode}`;
    }
    if (!opts.manual && !settings.extraction.autoExtract) {
        journal.record('scan_held', { reason: 'auto_extract_off' });
        return 'auto-extract off';
    }
    if (!settings.extraction.profileId) {
        journal.record('scan_held', { reason: 'no_profile' });
        return 'no connection profile set — /ow-profile <name>';
    }

    // Refresh the ledger cache for the known-entity index (read-only use, §5).
    const binding = getBinding();
    cachedLedger = binding?.worldId ? await loadLedger(binding.worldId) : null;

    const { work, tally } = deriveWorkList(st.chat(), settings.extraction, Date.now());
    journal.record('scan', { work: work.length, tally, manual: !!opts.manual });

    if (work.length === 0) return 'nothing to extract';
    if (!opts.manual && work.length < settings.extraction.triggerThreshold) {
        journal.record('scan_held', { reason: 'below_threshold', pending: work.length, threshold: settings.extraction.triggerThreshold });
        return `held: ${work.length} pending < threshold ${settings.extraction.triggerThreshold}`;
    }

    queue.parallel = settings.extraction.parallel;
    queue.delayMs = settings.extraction.timeDelayMs;
    // Live path packs at 1 deliberately (§5): latency and blast radius beat a
    // saving that's negligible at two messages a turn.
    const added = queue.enqueue(work.map((i) => [i]));
    journal.record('enqueued', { added, queueSize: queue.size });
    return `extracting ${added} message(s)`;
}

export function wireEvents(journal: Journal, queue: ExtractionQueue): void {
    st.onEvent('CHAT_CHANGED', () => {
        void (async () => {
            try {
                justOpened = true;
                setTimeout(() => { justOpened = false; }, 1000);
                queue.stop(); // in-flight results for the old chat drop safely (§13.5)
                cancelBackfill(journal, 'chat_changed');
                journal.record('chat_changed', { chat: st.currentChatId() });
                await syncBookActivation(journal);
                refreshAll();
            } catch (e) {
                logError('CHAT_CHANGED handler failed', e);
            }
        })();
    });

    // makeLast: let other extensions (trackers!) finish mutating the message first.
    st.onEventLast('CHARACTER_MESSAGE_RENDERED', () => {
        void guardedScan('char_message', journal, queue);
    });

    st.onEvent('USER_MESSAGE_RENDERED', () => {
        if (!getSettings().extraction.includeUser) return; // scan would exclude it anyway; skip the wakeup
        void guardedScan('user_message', journal, queue);
    });

    st.onEvent('MESSAGE_EDITED', (id: any) => {
        // Hash drift makes the scan re-pick it — no special bookkeeping (§9).
        journal.record('message_edited', { index: Number(id) });
        void guardedScan('message_edited', journal, queue);
    });

    st.onEvent('MESSAGE_SWIPED', (id: any) => {
        const index = Number(id);
        const message = st.chat()[index];
        if (message && isNewSwipe(message)) {
            clearRecord(message);
            st.saveChatDebounced();
            journal.record('swipe_record_cleared', { index });
        }
        refreshAll();
    });

    st.onEvent('MESSAGE_DELETED', (id: any) => {
        journal.record('message_deleted', { index: Number(id) });
        refreshAll();
    });

    st.onEvent('GENERATION_STOPPED', () => {
        justAborted = true;
        journal.record('generation_stopped', {});
    });
}

async function guardedScan(trigger: string, journal: Journal, queue: ExtractionQueue): Promise<void> {
    try {
        if (justOpened) { journal.record('guard_blocked', { guard: 'just_opened', trigger }); return; }
        if (justAborted) { justAborted = false; journal.record('guard_blocked', { guard: 'just_aborted', trigger }); return; }
        await runScan(journal, queue);
    } catch (e) {
        logError(`scan (${trigger}) failed`, e);
    }
}
