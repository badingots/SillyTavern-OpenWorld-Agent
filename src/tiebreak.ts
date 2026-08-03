import { getBinding, getMode } from './binding.js';
import { parseContent } from './books.js';
import type { Journal } from './journal.js';
import { loadLedger, saveLedger } from './ledger.js';
import { getRecord } from './msgdata.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import { bookNameFor } from './sandbox.js';
import type { Ledger, Proposal } from './types.js';
import { z } from 'zod';

/**
 * Batched LLM tie-break for ambiguous identity (M7; §6 called it "possible
 * later"). One call judges every pending merge at once. The verdict NEVER
 * decides — merges stay human-only (§5: identity mistakes are the expensive
 * kind) — it annotates the card and is cached on the registry (tieAdvice) so
 * candidacy's re-derivation keeps the annotation across rebuilds.
 */

export const TIEBREAK_RULES = `You judge whether pairs of named entities from a roleplay world are the SAME entity recorded twice, or genuinely different entities.

For each PAIR, answer: same (true/false), confidence (0-100), and a one-sentence reason grounded in the evidence given. Be conservative: thin or conflicting evidence means same=false with low confidence. Never guess from name similarity alone — the names are already known to be similar; your job is the evidence.`;

export const TIEBREAK_JSON_SCHEMA = {
    type: 'object',
    properties: {
        verdicts: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    pair: { type: 'number' },
                    same: { type: 'boolean' },
                    confidence: { type: 'number' },
                    reason: { type: 'string' },
                },
                required: ['pair', 'same', 'confidence', 'reason'],
                additionalProperties: false,
            },
        },
    },
    required: ['verdicts'],
    additionalProperties: false,
} as const;

const TieBreakResponseSchema = z.object({
    verdicts: z.array(z.object({
        pair: z.number(), same: z.boolean(), confidence: z.number(), reason: z.string(),
    })),
});

export const adviceText = (v: { same: boolean; confidence: number; reason: string }): string =>
    `${v.same ? 'likely the SAME' : 'likely DIFFERENT'} (${Math.round(v.confidence)}%) — ${v.reason}`;

/** Up to `cap` evidence message excerpts for a proposal, resolved from the open chat. */
function evidenceExcerpts(proposal: Proposal, cap = 3): string[] {
    const wanted = new Set(proposal.evidence.map((r) => r.owMsgId));
    const out: string[] = [];
    for (const message of st.chat()) {
        if (out.length >= cap) break;
        const record = getRecord(message);
        if (record && wanted.has(record.owMsgId)) out.push(message.mes.slice(0, 300));
    }
    return out;
}

export async function runTieBreak(journal: Journal): Promise<string> {
    const mode = getMode();
    if (mode !== 'on') {
        journal.record('guard_blocked', { guard: 'chat_mode', mode, stage: 'tiebreak' });
        return `blocked: mode is ${mode}`;
    }
    const settings = getSettings();
    if (!settings.extraction.profileId) return 'no connection profile set — /ow-profile <name>';
    const binding = getBinding();
    const ledger = binding?.worldId ? await loadLedger(binding.worldId) : null;
    if (!ledger) return 'no world bound to this chat';
    const prefix = settings.worlds[ledger.worldId]?.prefix;

    const merges = ledger.inbox.filter((p) => p.kind === 'merge' && p.status === 'pending' && p.payload.mergeInto);
    if (!merges.length) return 'no pending merge proposals to advise on';

    const sections: string[] = [];
    for (let i = 0; i < merges.length; i++) {
        const p = merges[i]!;
        const a = ledger.registry[p.entityId];
        const b = ledger.registry[p.payload.mergeInto!];
        if (!a || !b) continue;
        const describe = async (e: typeof a): Promise<string> => {
            const aka = e.aliases.length ? ` (aka ${e.aliases.join(', ')})` : '';
            let lore = '';
            if (prefix && e.entryRef) {
                const data = await st.loadBook(bookNameFor(prefix, e.entryRef.kind));
                const content = data?.entries?.[String(e.entryRef.uid)]?.content;
                if (typeof content === 'string') lore = `\n  entry: ${parseContent(content).chronicle.slice(0, 5).join(' | ')}`;
            }
            return `"${e.canonical}" [${e.kind}]${aka}${e.blurb ? ` — ${e.blurb}` : ''}${lore}`;
        };
        const excerpts = evidenceExcerpts(p);
        sections.push([
            `PAIR ${i}:`,
            `A: ${await describe(a)}`,
            `B: ${await describe(b)}`,
            excerpts.length ? `Evidence messages mentioning A:\n${excerpts.map((e) => `  > ${e}`).join('\n')}` : '',
        ].filter(Boolean).join('\n'));
    }
    if (!sections.length) return 'no resolvable merge pairs';

    let parsed;
    try {
        const raw = await st.sendCompletion(
            settings.extraction.profileId,
            [{ role: 'system', content: TIEBREAK_RULES }, { role: 'user', content: sections.join('\n\n') }],
            2048,
            { json_schema: { name: 'tiebreak', strict: true, value: TIEBREAK_JSON_SCHEMA } },
        );
        parsed = typeof raw === 'object'
            ? TieBreakResponseSchema.parse(raw)
            : TieBreakResponseSchema.parse(JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')));
    } catch (e: any) {
        journal.record('tiebreak_llm_failed', { pairs: merges.length, error: String(e?.message ?? e).slice(0, 160) });
        return '⚠ tie-break call failed — see /ow-journal';
    }

    let advised = 0;
    for (const verdict of parsed.verdicts) {
        const proposal = merges[verdict.pair];
        if (!proposal) continue; // unknown pair index — discard (same rule as packed extraction)
        const loser = ledger.registry[proposal.entityId];
        const survivor = ledger.registry[proposal.payload.mergeInto!];
        if (!loser || !survivor) continue;
        const text = adviceText(verdict);
        loser.tieAdvice = { ...(loser.tieAdvice ?? {}), [survivor.id]: text };
        proposal.payload.core['Model advice'] = text; // visible on the card now
        advised++;
    }
    const save = await saveLedger(ledger);
    journal.record('tiebreak_advised', { pairs: merges.length, advised, saved: save.ok });
    return `${advised}/${merges.length} merge proposal(s) annotated — the decision stays yours (/ow-inbox)`;
}
