import { getBinding, getMode, ensureWorldForWrite } from './binding.js';
import { applyCandidacy, runCandidacy, type ObservationInput } from './candidacy.js';
import { loadEntryLines } from './inboxops.js';
import type { Journal } from './journal.js';
import { loadLedger, saveLedger } from './ledger.js';
import { getRecord } from './msgdata.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import type { Ledger } from './types.js';

/**
 * The candidacy pipeline: gather the open chat's observations (Layer 1) and
 * run the reducer against the bound world (Layer 2). Scoped per §4.2 — this
 * chat's observations plus the registry cache, never other chats' files.
 */

export function gatherObservations(): ObservationInput[] {
    const chatId = st.currentChatId() ?? 'unknown';
    const out: ObservationInput[] = [];
    const chat = st.chat();
    for (const message of chat) {
        const record = getRecord(message);
        if (!record?.entities?.length) continue;
        out.push({
            ref: { chat: chatId, owMsgId: record.owMsgId, swipe: message.swipe_id ?? 0 },
            when: record.when,
            entities: record.entities,
        });
    }
    return out;
}

export interface PipelineOptions {
    manual?: boolean;
    /** Side-effect-free explain (/ow-why): runs on a clone, saves nothing. */
    explainName?: string;
}

export async function runCandidacyPipeline(journal: Journal, opts: PipelineOptions = {}): Promise<string> {
    const mode = getMode();
    if (mode !== 'on') {
        journal.record('guard_blocked', { guard: 'chat_mode', mode, stage: 'candidacy' });
        return `blocked: mode is ${mode}`;
    }

    const observations = gatherObservations();
    if (observations.length === 0) {
        journal.record('candidacy_held', { reason: 'no_observations' });
        return 'no observations in this chat yet — run /ow-extract first';
    }

    // Resolve or mint the world — observations exist, so this counts as the
    // first write (§7.1).
    let ledger: Ledger | null;
    if (opts.explainName) {
        const binding = getBinding();
        ledger = binding?.worldId ? await loadLedger(binding.worldId) : null;
        if (!ledger) return 'no world bound yet — approve something first (or run /ow-candidacy)';
        ledger = structuredClone(ledger);
    } else {
        ledger = await ensureWorldForWrite(loadLedger);
        if (!ledger) {
            journal.record('candidacy_held', { reason: 'no_ledger' });
            return '⚠ could not resolve or mint a world (see /ow-status)';
        }
    }

    const entryLines = await loadEntryLines(ledger);
    const result = runCandidacy({
        observations,
        ledger,
        entryLines,
        settings: getSettings().candidacy,
        fallbackAnchor: new Date().toISOString().slice(0, 10),
        explainName: opts.explainName,
    });

    if (opts.explainName) {
        return result.explain.length
            ? result.explain.join('\n')
            : `no observations matched "${opts.explainName}" — check /ow-journal and the badges`;
    }

    applyCandidacy(ledger, result);
    const save = await saveLedger(ledger);
    journal.record('candidacy', {
        observations: observations.length,
        pending: result.pending.length,
        withdrawn: result.withdrawnPids.length,
        newEntities: result.newEntityIds.length,
        tally: result.tally,
        saved: save.ok,
        manual: !!opts.manual,
    });
    if (!save.ok) return '⚠ candidacy ran but the ledger save failed (§13.3)';
    notifyPending(ledger.worldId, result.pending.length, !!opts.manual);
    return `${result.pending.length} pending proposal(s) (${result.newEntityIds.length} new entities, ${result.withdrawnPids.length} withdrawn)`;
}

/**
 * Passive indicator (UX pass): one toast when the auto pipeline GROWS a
 * world's pending count — never on manual runs (their result is already
 * printed) and never repeating for a count the user has been told about.
 */
const lastNotified = new Map<string, number>();
function notifyPending(worldId: string, pending: number, manual: boolean): void {
    const last = lastNotified.get(worldId) ?? 0;
    lastNotified.set(worldId, pending);
    if (manual || pending <= last) return;
    st.toast('info', `OpenWorld: ${pending} proposal(s) waiting — wand menu → OpenWorld Inbox`);
}
