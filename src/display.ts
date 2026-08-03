import { hasHints, stripHints } from './hints.js';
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
#ow-progress-pill { position: fixed; bottom: 70px; right: 12px; z-index: 4000;
  background: var(--SmartThemeBlurTintColor, rgba(30,30,30,.9)); color: var(--SmartThemeBodyColor, #ddd);
  border: 1px solid var(--SmartThemeBorderColor, #555); border-radius: 14px; padding: 4px 12px;
  font-size: .85em; opacity: .9; pointer-events: none; }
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

/**
 * Display stripping (HintGrammar §4): tags vanish from the RENDERED message
 * only; message.mes keeps them as the parse source. This walks text nodes
 * because `messageFormatter.addHook` is absent from ST 1.18.0 (spikes #4) —
 * when the hook ships, this becomes an afterMarkdown formatter instead.
 */
function stripHintsInDom(index: number, message: StMessage): void {
    if (!hasHints(message.mes)) return;
    const el = document.querySelector(`div.mes[mesid="${index}"] .mes_text`);
    if (!el) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
        const stripped = stripHints(node.nodeValue ?? '');
        if (stripped !== node.nodeValue) node.nodeValue = stripped;
    }
}

export function refreshMessage(index: number, message: StMessage): void {
    stripHintsInDom(index, message);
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

/** Small fixed pill for long-running work (backfill progress — UX pass). */
export function showProgressPill(text: string): void {
    let el = document.getElementById('ow-progress-pill');
    if (!el) {
        el = document.createElement('div');
        el.id = 'ow-progress-pill';
        document.body.appendChild(el);
    }
    el.textContent = text;
}

export function hideProgressPill(): void {
    document.getElementById('ow-progress-pill')?.remove();
}
