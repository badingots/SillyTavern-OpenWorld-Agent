import { z } from 'zod';

/**
 * The extraction response contract — one source of truth, two renderings:
 * zod for validation (the single validation point, WREC's pattern) and a
 * strict JSON Schema literal for native structured output.
 * Graduated from probe/schema.json (100% validity on flash-lite in the probe).
 */

export const ExtractionResponseSchema = z.object({
    when: z.string().nullable(),
    entities: z.array(z.object({
        kind: z.enum(['character', 'location', 'item', 'faction', 'event']),
        name: z.string().min(1),
        aliases: z.array(z.string()),
        salience: z.enum(['incidental', 'notable', 'central']),
        facts: z.array(z.string()),
        relations: z.array(z.object({ to: z.string(), type: z.string() })),
    })),
});

export type ExtractionResponse = z.infer<typeof ExtractionResponseSchema>;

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
