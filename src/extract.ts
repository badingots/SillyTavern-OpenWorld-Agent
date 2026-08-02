import { hintsBlock, mergeHints, parseHints } from './hints.js';
import type { Journal } from './journal.js';
import { debug } from './logger.js';
import { ensureOwMsgId, getRecord, messageHash, setRecord } from './msgdata.js';
import { postprocessEntities } from './postprocess.js';
import {
    buildPackedSystemPrompt, buildPackedUserText, buildSystemPrompt, buildUserText,
    JSON_FALLBACK_INSTRUCTION, PACKED_JSON_FALLBACK_INSTRUCTION,
} from './prompt.js';
import {
    attributeResults, EXTRACTION_JSON_SCHEMA, ExtractionResponseSchema,
    PACKED_EXTRACTION_JSON_SCHEMA, PackedExtractionResponseSchema,
    parseExtractionResponse, parsePackedExtractionResponse,
} from './schema.js';
import * as st from './st.js';
import type { ExtractionSettings, Ledger, ObservationRecord, StMessage } from './types.js';

/**
 * One message through the extractor (§5 Stage 1): native structured output
 * first, prompt-engineered JSON fallback, one zod validation point, error
 * state with retry budget (§13.1). Writes the observation record; touches no
 * aggregate.
 */
export async function extractMessage(
    chat: StMessage[],
    index: number,
    settings: ExtractionSettings,
    ledger: Ledger | null,
    journal: Journal,
): Promise<ObservationRecord> {
    const message = chat[index]!;
    const owMsgId = ensureOwMsgId(message);
    const hash = messageHash(message);
    const prior = getRecord(message);
    const attempts = (prior?.error?.attempts ?? 0) + 1;

    const system = buildSystemPrompt(ledger, st.playerNames());
    // §5 Stage 1b: hints seed the call; they don't replace it.
    const hints = parseHints(message.mes);
    const user = buildUserText(chat, index, settings.contextWindow)
        + (hints.length ? `\n\n${hintsBlock(hints)}` : '');
    const baseMessages = [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];

    let record: ObservationRecord;
    try {
        let parsed;
        try {
            // Ladder step 1: native structured output. ST parses client-side and
            // returns an object; a string means the provider ignored the schema.
            const raw = await st.sendCompletion(settings.profileId, baseMessages, settings.maxResponseTokens, {
                json_schema: { name: 'extraction', strict: true, value: EXTRACTION_JSON_SCHEMA },
            });
            parsed = typeof raw === 'object'
                ? ExtractionResponseSchema.parse(raw)
                : parseExtractionResponse(raw);
        } catch (nativeError) {
            // Ladder step 2: prompt-engineered JSON (provider may not support
            // json_schema, or emitted junk around it).
            debug('native structured output failed, falling back', nativeError);
            journal.record('extract_fallback_json', { owMsgId, index });
            const raw = await st.sendCompletion(
                settings.profileId,
                [...baseMessages, { role: 'system', content: JSON_FALLBACK_INSTRUCTION }],
                settings.maxResponseTokens,
            );
            parsed = typeof raw === 'object'
                ? ExtractionResponseSchema.parse(raw)
                : parseExtractionResponse(raw);
        }

        // Merged result is the union (§5 1b): hint kind/aliases win, LLM facts fill the rest.
        const entities = mergeHints(postprocessEntities(parsed, st.playerNames()), hints, st.playerNames());
        record = { v: 1, owMsgId, hash, at: Date.now(), when: parsed.when, entities };
        journal.record('extracted', { owMsgId, index, entities: entities.length, salience: entities.map((e) => e.salience), ...(hints.length ? { hinted: hints.length } : {}) });
    } catch (e: any) {
        const messageText = String(e?.message ?? e).slice(0, 200);
        record = {
            v: 1, owMsgId, hash, at: Date.now(),
            error: { message: messageText, kind: 'transient', attempts, lastAt: Date.now() },
        };
        journal.record('extract_failed', { owMsgId, index, attempts, error: messageText });
    }

    setRecord(message, record);
    st.saveChatDebounced();
    return record;
}

/**
 * A pack of K messages through ONE request (§5 batch axis B — M1.5). Results
 * come back keyed by owMsgId; safety rules apply: unknown ids are discarded,
 * a missing id stays UNPROCESSED (the scan re-picks it), and on failure the
 * whole pack falls back to K=1 so one bad message can't poison the rest.
 * Message refs and hashes are captured at request time — a mid-flight edit
 * lands as a stale record and self-heals on the next scan.
 */
export async function extractPack(
    chat: StMessage[],
    indices: number[],
    settings: ExtractionSettings,
    ledger: Ledger | null,
    journal: Journal,
): Promise<void> {
    if (indices.length === 1) {
        await extractMessage(chat, indices[0]!, settings, ledger, journal);
        return;
    }
    const targets = indices
        .map((index) => ({ index, message: chat[index] }))
        .filter((t): t is { index: number; message: StMessage } => !!t.message);
    if (!targets.length) return;

    const ids = targets.map((t) => ensureOwMsgId(t.message));
    const hashes = targets.map((t) => messageHash(t.message));
    const system = buildPackedSystemPrompt(ledger, st.playerNames());
    const user = buildPackedUserText(chat, targets.map((t) => t.index), ids, settings.contextWindow);
    const baseMessages = [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];
    const maxTokens = Math.min(settings.maxResponseTokens * targets.length, 8192);

    let parsed;
    try {
        try {
            const raw = await st.sendCompletion(settings.profileId, baseMessages, maxTokens, {
                json_schema: { name: 'packed_extraction', strict: true, value: PACKED_EXTRACTION_JSON_SCHEMA },
            });
            parsed = typeof raw === 'object'
                ? PackedExtractionResponseSchema.parse(raw)
                : parsePackedExtractionResponse(raw);
        } catch (nativeError) {
            debug('packed native structured output failed, falling back', nativeError);
            journal.record('pack_fallback_json', { size: targets.length });
            const raw = await st.sendCompletion(
                settings.profileId,
                [...baseMessages, { role: 'system', content: PACKED_JSON_FALLBACK_INSTRUCTION }],
                maxTokens,
            );
            parsed = typeof raw === 'object'
                ? PackedExtractionResponseSchema.parse(raw)
                : parsePackedExtractionResponse(raw);
        }
    } catch (e: any) {
        // The batch is unusable — K=1 fallback for the whole group (§5).
        journal.record('pack_failed_k1_fallback', { size: targets.length, error: String(e?.message ?? e).slice(0, 200) });
        for (const t of targets) await extractMessage(chat, t.index, settings, ledger, journal);
        return;
    }

    const { byId, unknown, missing } = attributeResults(ids, parsed);
    if (unknown.length) journal.record('pack_unknown_ids', { unknown });
    for (let n = 0; n < targets.length; n++) {
        const { index, message } = targets[n]!;
        const id = ids[n]!;
        const result = byId.get(id);
        if (!result) continue; // unprocessed, NOT empty — next scan re-picks it
        // Packed path skips prompt seeding but the code-enforced hint merge
        // still applies — kind/aliases/recall/salience floor are guarantees,
        // not prompt suggestions (§5 1b).
        const hints = parseHints(message.mes);
        const entities = mergeHints(postprocessEntities(result, st.playerNames()), hints, st.playerNames());
        const record: ObservationRecord = { v: 1, owMsgId: id, hash: hashes[n]!, at: Date.now(), when: result.when, entities };
        setRecord(message, record);
        journal.record('extracted', { owMsgId: id, index, entities: entities.length, packed: true });
    }
    if (missing.length) journal.record('pack_missing_ids', { missing });
    st.saveChatDebounced();
}
