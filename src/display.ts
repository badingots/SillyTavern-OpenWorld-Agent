import { getRecord } from './msgdata.js';
import * as st from './st.js';
import type { ObservationRecord, StMessage } from './types.js';

/**
 * Under-message extraction display (MessageSummarize's pattern): a small dim
 * line below each message showing what the extractor saw. This is the user's
 * window into Layer 1 — M1's whole deliverable is watching it observe.
 */

const STYLE_ID = 'openworld-style';
const BADGE_CLASS = 'ow-badge';

export function injectStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
.${BADGE_CLASS} { font-size: calc(var(--mainFontSize, 1rem) * 0.72); opacity: 0.55; margin-top: 4px; font-style: italic; }
.${BADGE_CLASS}.ow-error { opacity: 0.8; color: var(--warning, #e57373); font-style: normal; }
`;
    document.head.appendChild(style);
}

export function badgeText(record: ObservationRecord): { text: string; error: boolean } {
    if (record.error) {
        return { text: `🌐 extraction failed (${record.error.attempts}): ${record.error.message}`, error: true };
    }
    if (record.skipped) {
        return { text: `🌐 skipped: ${record.skipped}`, error: false };
    }
    const entities = record.entities ?? [];
    if (!entities.length) return { text: '🌐 no entities', error: false };
    const names = entities.slice(0, 4).map((e) => e.name);
    const more = entities.length > names.length ? ` +${entities.length - names.length}` : '';
    return { text: `🌐 ${names.join(' · ')}${more}`, error: false };
}

export function refreshMessage(index: number, message: StMessage): void {
    const mes = document.querySelector(`div.mes[mesid="${index}"] .mes_block`);
    if (!mes) return;
    let badge = mes.querySelector(`.${BADGE_CLASS}`);
    const record = getRecord(message);
    if (!record) { badge?.remove(); return; }
    if (!badge) {
        badge = document.createElement('div');
        badge.className = BADGE_CLASS;
        mes.appendChild(badge);
    }
    const { text, error } = badgeText(record);
    badge.textContent = text;
    badge.classList.toggle('ow-error', error);
}

export function refreshAll(): void {
    const chat = st.chat();
    for (let i = 0; i < chat.length; i++) refreshMessage(i, chat[i]);
}
