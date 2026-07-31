import type { Journal } from './journal.js';
import { debug } from './logger.js';
import { ensureOwMsgId, getRecord, messageHash, setRecord } from './msgdata.js';
import { postprocessEntities } from './postprocess.js';
import { buildSystemPrompt, buildUserText, JSON_FALLBACK_INSTRUCTION } from './prompt.js';
import { EXTRACTION_JSON_SCHEMA, ExtractionResponseSchema, parseExtractionResponse } from './schema.js';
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
    const user = buildUserText(chat, index, settings.contextWindow);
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

        const entities = postprocessEntities(parsed, st.playerNames());
        record = { v: 1, owMsgId, hash, at: Date.now(), when: parsed.when, entities };
        journal.record('extracted', { owMsgId, index, entities: entities.length, salience: entities.map((e) => e.salience) });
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
