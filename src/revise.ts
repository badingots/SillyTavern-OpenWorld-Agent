import { getBinding, getMode } from './binding.js';
import { parseContent } from './books.js';
import { contentHash } from './hash.js';
import { proposalId } from './ids.js';
import type { Journal } from './journal.js';
import { loadLedger, saveLedger } from './ledger.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import { bookNameFor } from './sandbox.js';
import type { Ledger, RegistryEntity } from './types.js';
import { z } from 'zod';

/**
 * Per-entry revise (M7 — WREC's best UI idea, command-shaped for now): the
 * user gives an instruction, the model produces a revised entry, and the
 * result is a `revise` proposal reviewed like everything else — diff card,
 * basisHash staleness guard, never auto-approved. Approval folds it as a
 * wholesale replacement (same fold case as a captured external edit).
 */

export const REVISE_RULES = `You revise ONE lorebook entry for a roleplay world, following the user's instruction exactly.

The entry has CORE fields (stable identity: Role, Appearance, …) and a CHRONICLE (timestamped fact lines).

RULES
1. Apply the instruction. Change nothing the instruction does not cover.
2. Keep the chronicle line format "[time] fact"; preserve time anchors (ranges like "[t1 – t2]" are fine).
3. Never invent facts. Removing, condensing, or rewording per the instruction is fine.
4. Return EVERY core field the entry should have after revision (a field you omit is deleted), and the FULL revised chronicle.`;

/** Strict json_schema forbids free-form maps — core travels as field/value pairs. */
export const REVISE_JSON_SCHEMA = {
    type: 'object',
    properties: {
        core: {
            type: 'array',
            items: {
                type: 'object',
                properties: { field: { type: 'string' }, value: { type: 'string' } },
                required: ['field', 'value'],
                additionalProperties: false,
            },
        },
        chronicle: { type: 'array', items: { type: 'string' } },
    },
    required: ['core', 'chronicle'],
    additionalProperties: false,
} as const;

const ReviseResponseSchema = z.object({
    core: z.array(z.object({ field: z.string(), value: z.string() })),
    chronicle: z.array(z.string()),
});

export function coreFromPairs(pairs: { field: string; value: string }[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const { field, value } of pairs) {
        const key = field.trim();
        if (key) out[key] = value;
    }
    return out;
}

export function buildReviseUserText(label: string, core: Record<string, string>, chronicle: string[], instruction: string): string {
    return [
        `ENTITY: ${label}`,
        `CORE:\n${Object.entries(core).map(([k, v]) => `${k}: ${v}`).join('\n') || '(none)'}`,
        `CHRONICLE (${chronicle.length} lines):\n${chronicle.join('\n') || '(empty)'}`,
        `INSTRUCTION:\n${instruction}`,
    ].join('\n\n');
}

/** Loose promoted-entity lookup for a command argument: exact, then contains. */
export function findPromoted(ledger: Ledger, nameArg: string): RegistryEntity | null {
    const needle = nameArg.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!needle) return null;
    const promoted = Object.values(ledger.registry).filter((e) => e.state === 'promoted' && e.entryRef);
    return promoted.find((e) => e.canonical.toLowerCase() === needle)
        ?? promoted.find((e) => [e.canonical, ...e.aliases].some((n) => n.toLowerCase().includes(needle)))
        ?? null;
}

export async function runRevise(nameArg: string, instruction: string, journal: Journal): Promise<string> {
    const mode = getMode();
    if (mode !== 'on') {
        journal.record('guard_blocked', { guard: 'chat_mode', mode, stage: 'revise' });
        return `blocked: mode is ${mode}`;
    }
    if (!instruction.trim()) return 'usage: /ow-revise name="Entity" <instruction>';
    const settings = getSettings();
    if (!settings.extraction.profileId) return 'no connection profile set — /ow-profile <name>';
    const binding = getBinding();
    const ledger = binding?.worldId ? await loadLedger(binding.worldId) : null;
    if (!ledger) return 'no world bound to this chat';
    const prefix = settings.worlds[ledger.worldId]?.prefix;
    if (!prefix) return 'world missing from index';

    const entity = findPromoted(ledger, nameArg);
    if (!entity?.entryRef) return `no promoted entity matches "${nameArg}" — /ow-status lists the registry`;

    const book = bookNameFor(prefix, entity.entryRef.kind);
    const data = await st.loadBook(book);
    const entry = data?.entries?.[String(entity.entryRef.uid)];
    if (!entry || typeof entry.content !== 'string') return `entry missing from ${book}`;
    const { core, chronicle } = parseContent(entry.content);

    let revised;
    try {
        const raw = await st.sendCompletion(
            settings.extraction.profileId,
            [
                { role: 'system', content: REVISE_RULES },
                { role: 'user', content: buildReviseUserText(entity.canonical, core, chronicle, instruction) },
            ],
            4096,
            { json_schema: { name: 'revise', strict: true, value: REVISE_JSON_SCHEMA } },
        );
        revised = typeof raw === 'object'
            ? ReviseResponseSchema.parse(raw)
            : ReviseResponseSchema.parse(JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')));
    } catch (e: any) {
        journal.record('revise_llm_failed', { entityId: entity.id, error: String(e?.message ?? e).slice(0, 160) });
        return '⚠ revision call failed — see /ow-journal';
    }

    const revisedCore = coreFromPairs(revised.core);
    if (!Object.keys(revisedCore).length && !revised.chronicle.length) {
        journal.record('revise_rejected_output', { entityId: entity.id, reason: 'empty result' });
        return '⚠ the model returned an empty entry — nothing filed';
    }

    // One pending revise per entity: a fresh instruction supersedes the old one.
    for (const p of ledger.inbox) {
        if (p.kind === 'revise' && p.status === 'pending' && p.entityId === entity.id) {
            p.status = 'superseded';
            p.decidedAt = Date.now();
        }
    }
    ledger.inbox.push({
        pid: proposalId(),
        kind: 'revise',
        entityId: entity.id,
        status: 'pending',
        evidence: [],
        trigger: null,
        payload: {
            kind: entity.entryRef.kind,
            uid: entity.entryRef.uid,
            label: entity.canonical,
            // Carry the CURRENT keys: revise folds wholesale, and an empty key
            // list here would wipe the entry's triggers on approve.
            keys: Array.isArray(entry.key) ? entry.key.slice(0, 6) : [],
            core: revisedCore,
            chronicle: revised.chronicle,
        },
        decidedAt: null,
        decidedPayload: null,
        basisHash: contentHash(entry.content),
    });
    const save = await saveLedger(ledger);
    journal.record('revise_proposed', { entityId: entity.id, instruction: instruction.slice(0, 120), saved: save.ok });
    if (!save.ok) return '⚠ revision computed but the ledger save failed (§13.3)';
    return `revision for ${entity.canonical} filed — review the diff in /ow-inbox`;
}
