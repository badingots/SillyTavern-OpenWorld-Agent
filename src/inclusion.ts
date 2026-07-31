import type { ExtractionSettings, StMessage } from './types.js';

export type Inclusion = { ok: true } | { ok: false; reason: string };

/**
 * Per-message inclusion criteria (§5 Stage 1). Pure. Runs on every scan AND on
 * edit (a skip verdict is stale the moment content changes — §9).
 */
export function checkInclusion(message: StMessage, settings: ExtractionSettings): Inclusion {
    if (!message || typeof message.mes !== 'string') return { ok: false, reason: 'malformed' };
    if (message.is_system) return { ok: false, reason: 'system' };
    if (message.is_user && !settings.includeUser) return { ok: false, reason: 'user' };
    if (isOocMessage(message.mes)) return { ok: false, reason: 'ooc' };
    if (message.mes.length < settings.minChars) return { ok: false, reason: 'too_short' };
    return { ok: true };
}

/**
 * OOC / meta-planning messages must not feed extraction (probe finding: the
 * model happily extracts hypotheticals from them). Conservative prefix match:
 * "OOC:", "OOC -", "((...", "[OOC", "//" at message start.
 */
export function isOocMessage(text: string): boolean {
    return /^\s*(ooc\s*[:\-]|\(\(|\[\s*ooc|\/\/)/i.test(text);
}
