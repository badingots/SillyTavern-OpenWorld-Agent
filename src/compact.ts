import { getMode } from './binding.js';
import { parseContent } from './books.js';
import { contentHash } from './hash.js';
import { proposalId } from './ids.js';
import { jaccardSimilarity } from './jaccard.js';
import type { Journal } from './journal.js';
import { getBinding } from './binding.js';
import { loadLedger, saveLedger } from './ledger.js';
import { debug } from './logger.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import { bookNameFor } from './sandbox.js';
import type { Ledger, Proposal, RegistryEntity } from './types.js';
import { z } from 'zod';

/**
 * Compaction (§11): entries grow without bound — the lifecycle stage the
 * researched extensions ignore. The shape here: code flags bloat and scores
 * redundancy (the model is HANDED the near-duplicate annotation, never asked
 * to find duplicates); a cheap model compresses the chronicle; the result is
 * a `compact` proposal with a visible diff — never auto-approved, because
 * nothing verifies a compression kept its facts except the human reading it.
 */

/** Chars/4, the same deliberate estimate the backfill uses. */
export const estimateTokens = (text: string): number => Math.round(text.length / 4);

/**
 * Greedy near-duplicate clustering over chronicle lines (bigram-Jaccard, the
 * CONTENT metric — §6 explains why it's wrong for names and fine here).
 * Every line is about the same entity, so `stripTokens` (the entity's name
 * words) are removed before comparison — otherwise "Valentina is a
 * hydrokinetic" vs "Valentina Reyes is a hydrokinetic" dilutes below any
 * sane threshold on the subject words alone. Returns only groups with 2+
 * members, in first-appearance order, with original lines intact.
 */
export function redundancyGroups(lines: string[], threshold = 0.5, stripTokens: string[] = []): string[][] {
    const strip = new Set(stripTokens.map((t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean));
    const comparable = lines.map((l) => l
        .toLowerCase()
        .replace(/\[[^\]]*\]/g, ' ')
        .split(/\s+/)
        .filter((w) => w && !strip.has(w.replace(/[^\p{L}\p{N}]/gu, '')))
        .join(' '));
    const groups: number[][] = [];
    for (let i = 0; i < lines.length; i++) {
        const home = groups.find((g) => jaccardSimilarity(comparable[g[0]!]!, comparable[i]!) >= threshold);
        if (home) home.push(i);
        else groups.push([i]);
    }
    return groups.filter((g) => g.length > 1).map((g) => g.map((i) => lines[i]!));
}

/** A compressed chronicle must exist, shrink meaningfully, and stay line-shaped. */
export function validateCompaction(oldChronicle: string[], newChronicle: string[]): { ok: boolean; reason?: string } {
    if (newChronicle.length === 0) return { ok: false, reason: 'empty result' };
    if (newChronicle.length >= oldChronicle.length) return { ok: false, reason: 'did not shrink' };
    const oldChars = oldChronicle.join('\n').length;
    const newChars = newChronicle.join('\n').length;
    if (newChars >= oldChars) return { ok: false, reason: 'longer than original' };
    if (newChars < oldChars * 0.1) return { ok: false, reason: 'suspiciously aggressive (<10% of original)' };
    return { ok: true };
}

export const COMPACTION_RULES = `You compress the chronicle of a roleplay lorebook entry. The chronicle is a list of timestamped fact lines about ONE entity.

RULES
1. Preserve every unique fact. Merge lines that restate the same fact; drop nothing that adds information.
2. Keep the line format: each output line is "[time] fact". When merging lines from different times, keep the earliest time or use a range like "[t1 – t2]".
3. NEAR-DUPLICATE GROUPS below were detected mechanically — each group should usually become one line. Lines not listed in any group are more likely unique; keep their content.
4. Target 30–60% of the original line count. Concise, past tense, no commentary.
5. Do not invent, embellish, or reinterpret. When unsure whether two lines are the same fact, keep both.`;

export const COMPACTION_JSON_SCHEMA = {
    type: 'object',
    properties: { chronicle: { type: 'array', items: { type: 'string' } } },
    required: ['chronicle'],
    additionalProperties: false,
} as const;

const CompactionResponseSchema = z.object({ chronicle: z.array(z.string()) });

export function buildCompactionUserText(label: string, chronicle: string[]): string {
    const groups = redundancyGroups(chronicle, 0.5, label.split(/\s+/));
    const parts = [`ENTITY: ${label}`, `CHRONICLE (${chronicle.length} lines):`, chronicle.join('\n')];
    if (groups.length) {
        parts.push(`NEAR-DUPLICATE GROUPS (detected mechanically; merge each into one line):`);
        parts.push(groups.map((g, i) => `${i + 1}. ${g.map((l) => JSON.stringify(l)).join(' / ')}`).join('\n'));
    }
    return parts.join('\n\n');
}

/** Is a pending compact proposal still computed against the live entry? */
export function compactIsFresh(proposal: Proposal, entity: RegistryEntity | undefined): boolean {
    if (!entity || entity.state !== 'promoted' || !entity.projHash) return false;
    return proposal.basisHash === entity.projHash;
}

/**
 * The /ow-compact run: flag promoted entries over the token threshold, worst
 * first, compress up to maxPerRun of them, file compact proposals. Explicit
 * and user-initiated — this spends LLM calls, so it never fires on its own.
 */
export async function runCompaction(journal: Journal): Promise<string> {
    const mode = getMode();
    if (mode !== 'on') {
        journal.record('guard_blocked', { guard: 'chat_mode', mode, stage: 'compact' });
        return `blocked: mode is ${mode}`;
    }
    const settings = getSettings();
    if (!settings.extraction.profileId) return 'no connection profile set — /ow-profile <name>';
    const binding = getBinding();
    const ledger = binding?.worldId ? await loadLedger(binding.worldId) : null;
    if (!ledger) return 'no world bound to this chat';
    const prefix = settings.worlds[ledger.worldId]?.prefix;
    if (!prefix) return 'world missing from index';

    // Flag: promoted entries over the threshold, no fresh pending compact yet.
    const flagged: { entity: RegistryEntity; content: string; tokens: number }[] = [];
    const bookCache = new Map<string, any>();
    for (const entity of Object.values(ledger.registry)) {
        if (entity.state !== 'promoted' || !entity.entryRef) continue;
        const already = ledger.inbox.some((p) => p.kind === 'compact' && p.status === 'pending'
            && p.entityId === entity.id && compactIsFresh(p, entity));
        if (already) continue;
        const book = bookNameFor(prefix, entity.entryRef.kind);
        if (!bookCache.has(book)) bookCache.set(book, await st.loadBook(book));
        const content: string | undefined = bookCache.get(book)?.entries?.[String(entity.entryRef.uid)]?.content;
        if (typeof content !== 'string') continue;
        const tokens = estimateTokens(content);
        if (tokens > settings.compaction.tokenThreshold) flagged.push({ entity, content, tokens });
    }
    flagged.sort((a, b) => b.tokens - a.tokens);
    const targets = flagged.slice(0, settings.compaction.maxPerRun);
    journal.record('compact_scan', { flagged: flagged.length, targeting: targets.length });
    if (!targets.length) return `nothing to compact (threshold ~${settings.compaction.tokenThreshold} tokens)`;

    let proposed = 0;
    for (const { entity, content, tokens } of targets) {
        const { chronicle } = parseContent(content);
        const user = buildCompactionUserText(entity.canonical, chronicle);
        let result: { chronicle: string[] } | null = null;
        try {
            const raw = await st.sendCompletion(
                settings.extraction.profileId,
                [{ role: 'system', content: COMPACTION_RULES }, { role: 'user', content: user }],
                4096,
                { json_schema: { name: 'compaction', strict: true, value: COMPACTION_JSON_SCHEMA } },
            );
            result = typeof raw === 'object'
                ? CompactionResponseSchema.parse(raw)
                : CompactionResponseSchema.parse(JSON.parse(String(raw).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')));
        } catch (e: any) {
            journal.record('compact_llm_failed', { entityId: entity.id, error: String(e?.message ?? e).slice(0, 160) });
            continue;
        }
        const verdict = validateCompaction(chronicle, result.chronicle);
        if (!verdict.ok) {
            journal.record('compact_rejected_output', { entityId: entity.id, reason: verdict.reason });
            continue;
        }
        ledger.inbox.push({
            pid: proposalId(),
            kind: 'compact',
            entityId: entity.id,
            status: 'pending',
            evidence: [],
            trigger: null,
            payload: {
                kind: entity.entryRef!.kind,
                uid: entity.entryRef!.uid,
                label: entity.canonical,
                keys: [],
                core: {}, // compact NEVER touches core — the fold enforces it (§11)
                chronicle: result.chronicle,
            },
            decidedAt: null,
            decidedPayload: null,
            basisHash: contentHash(content),
        });
        proposed++;
        journal.record('compact_proposed', { entityId: entity.id, from: chronicle.length, to: result.chronicle.length, tokens });
        debug('compact proposed', { entity: entity.canonical, from: chronicle.length, to: result.chronicle.length });
    }

    const save = await saveLedger(ledger);
    if (!save.ok) return '⚠ compaction ran but the ledger save failed (§13.3)';
    return `${proposed} compact proposal(s) filed (${flagged.length} entries over threshold) — review in /ow-inbox`;
}
