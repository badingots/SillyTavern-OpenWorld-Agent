import { z } from 'zod';

/**
 * The extraction response contract — one source of truth, two renderings:
 * zod for validation (the single validation point, WREC's pattern) and a
 * strict JSON Schema literal for native structured output.
 * Graduated from probe/schema.json (100% validity on flash-lite in the probe).
 */

const EntitiesSchema = z.array(z.object({
    kind: z.enum(['character', 'location', 'item', 'faction', 'event']),
    name: z.string().min(1),
    aliases: z.array(z.string()),
    salience: z.enum(['incidental', 'notable', 'central']),
    facts: z.array(z.string()),
    relations: z.array(z.object({ to: z.string(), type: z.string() })),
}));

export const ExtractionResponseSchema = z.object({
    when: z.string().nullable(),
    entities: EntitiesSchema,
});

export type ExtractionResponse = z.infer<typeof ExtractionResponseSchema>;

/** Packed variant (§5 axis B): K results keyed by owMsgId, order irrelevant. */
export const PackedExtractionResponseSchema = z.object({
    results: z.array(z.object({
        id: z.string(),
        when: z.string().nullable(),
        entities: EntitiesSchema,
    })),
});

export type PackedExtractionResponse = z.infer<typeof PackedExtractionResponseSchema>;

/** Strict JSON Schema (OpenAI-style: all-required + additionalProperties:false). */
export const EXTRACTION_JSON_SCHEMA = {
    type: 'object',
    properties: {
        when: { type: ['string', 'null'] },
        entities: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    kind: { type: 'string', enum: ['character', 'location', 'item', 'faction', 'event'] },
                    name: { type: 'string' },
                    aliases: { type: 'array', items: { type: 'string' } },
                    salience: { type: 'string', enum: ['incidental', 'notable', 'central'] },
                    facts: { type: 'array', items: { type: 'string' } },
                    relations: {
                        type: 'array',
                        items: {
                            type: 'object',
                            properties: { to: { type: 'string' }, type: { type: 'string' } },
                            required: ['to', 'type'],
                            additionalProperties: false,
                        },
                    },
                },
                required: ['kind', 'name', 'aliases', 'salience', 'facts', 'relations'],
                additionalProperties: false,
            },
        },
    },
    required: ['when', 'entities'],
    additionalProperties: false,
} as const;

/** Parse model output: strip fences, JSON.parse, zod-validate. Throws on failure. */
export function parseExtractionResponse(raw: string): ExtractionResponse {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    return ExtractionResponseSchema.parse(JSON.parse(cleaned));
}

export const PACKED_EXTRACTION_JSON_SCHEMA = {
    type: 'object',
    properties: {
        results: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    id: { type: 'string' },
                    when: EXTRACTION_JSON_SCHEMA.properties.when,
                    entities: EXTRACTION_JSON_SCHEMA.properties.entities,
                },
                required: ['id', 'when', 'entities'],
                additionalProperties: false,
            },
        },
    },
    required: ['results'],
    additionalProperties: false,
} as const;

export function parsePackedExtractionResponse(raw: string): PackedExtractionResponse {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    return PackedExtractionResponseSchema.parse(JSON.parse(cleaned));
}

export interface AttributedResults {
    /** requested id → its result. */
    byId: Map<string, { when: string | null; entities: z.infer<typeof EntitiesSchema> }>;
    /** Returned ids we never asked about — discarded (§5 safety rules). */
    unknown: string[];
    /** Requested ids absent from the response — UNPROCESSED, not empty (§5). */
    missing: string[];
}

/** Per-message attribution with the §5 safety rules; last write wins on duplicate ids. */
export function attributeResults(requestedIds: string[], parsed: PackedExtractionResponse): AttributedResults {
    const wanted = new Set(requestedIds);
    const byId = new Map<string, { when: string | null; entities: z.infer<typeof EntitiesSchema> }>();
    const unknown: string[] = [];
    for (const result of parsed.results) {
        if (!wanted.has(result.id)) { unknown.push(result.id); continue; }
        byId.set(result.id, { when: result.when, entities: result.entities });
    }
    const missing = requestedIds.filter((id) => !byId.has(id));
    return { byId, unknown, missing };
}
