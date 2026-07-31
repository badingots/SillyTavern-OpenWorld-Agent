import { MODULE } from './constants.js';
import { contentHash } from './hash.js';
import { msgId } from './ids.js';
import type { ObservationRecord, StMessage } from './types.js';

/**
 * Layer 1 storage (§4.1): the observation record lives ON the message at
 * message.extra.openworld, mirrored into the current swipe's extra so each
 * swipe carries its own record (MessageSummarize's set_data pattern). ST
 * itself restores extra from swipe_info on swipe navigation.
 */

export function getRecord(message: StMessage): ObservationRecord | null {
    const raw = message?.extra?.[MODULE];
    if (!raw || typeof raw !== 'object' || typeof raw.owMsgId !== 'string') return null;
    return raw as ObservationRecord;
}

export function setRecord(message: StMessage, record: ObservationRecord): void {
    if (!message.extra) message.extra = {};
    message.extra[MODULE] = record;
    mirrorToSwipe(message);
}

export function clearRecord(message: StMessage): void {
    if (message.extra) delete message.extra[MODULE];
    mirrorToSwipe(message);
}

/** Mint (or return) the stable message id — stamped on first touch (§4.1). */
export function ensureOwMsgId(message: StMessage): string {
    const existing = getRecord(message)?.owMsgId ?? message.extra?.[`${MODULE}_id`];
    if (typeof existing === 'string' && existing) return existing;
    const id = msgId();
    if (!message.extra) message.extra = {};
    message.extra[`${MODULE}_id`] = id;
    return id;
}

export function messageHash(message: StMessage): string {
    return contentHash(message.mes ?? '');
}

/** Record content has drifted from the message (edit/continue/import) → stale. */
export function isStale(message: StMessage, record: ObservationRecord): boolean {
    return record.hash !== messageHash(message);
}

/**
 * Detect a NEW swipe: ST sets swipe_id to swipes.length while generating the
 * new alternative (equal to length, not length-1 — MessageSummarize's finding).
 */
export function isNewSwipe(message: StMessage): boolean {
    return typeof message.swipe_id === 'number'
        && Array.isArray(message.swipes)
        && message.swipe_id === message.swipes.length;
}

function mirrorToSwipe(message: StMessage): void {
    const swipeId = message.swipe_id;
    if (typeof swipeId !== 'number' || !message.swipe_info?.[swipeId]) return;
    const info = message.swipe_info[swipeId]!;
    if (!info.extra) info.extra = {};
    const blob = message.extra?.[MODULE];
    if (blob === undefined) delete info.extra[MODULE];
    else info.extra[MODULE] = structuredClone(blob);
    const id = message.extra?.[`${MODULE}_id`];
    if (id !== undefined) info.extra[`${MODULE}_id`] = id;
}
