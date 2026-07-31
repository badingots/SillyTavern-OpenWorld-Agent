import { contentHash } from './hash.js';
import { entityId, slugify } from './ids.js';
import type { EntityKind, Ledger, MsgRef, RegistryEntity } from './types.js';

const normalize = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

export interface CreateEntityInput {
    kind: EntityKind;
    canonical: string;
    blurb?: string;
    aliases?: string[];
    seen?: MsgRef | null;
}

export function createEntity(ledger: Ledger, input: CreateEntityInput): RegistryEntity {
    const entity: RegistryEntity = {
        id: entityId(),
        slug: slugify(input.canonical),
        kind: input.kind,
        canonical: input.canonical,
        blurb: input.blurb ?? '',
        aliases: dedupeAliases(input.canonical, input.aliases ?? []),
        entryRef: null,
        projHash: null,
        state: 'candidate',
        mergedInto: null,
        firstSeen: input.seen ?? null,
        lastSeen: input.seen ?? null,
    };
    ledger.registry[entity.id] = entity;
    return entity;
}

/** M0 identity: exact canonical/alias match only. The §6 ladder arrives in M3. */
export function findByName(ledger: Ledger, name: string): RegistryEntity | null {
    const needle = normalize(name);
    if (!needle) return null;
    for (const entity of Object.values(ledger.registry)) {
        if (entity.state === 'merged') continue;
        if (normalize(entity.canonical) === needle) return entity;
        if (entity.aliases.some((a) => normalize(a) === needle)) return entity;
    }
    return null;
}

export function addAlias(entity: RegistryEntity, alias: string): void {
    const cleaned = alias.trim();
    if (!cleaned) return;
    const norm = normalize(cleaned);
    if (normalize(entity.canonical) === norm) return;
    if (entity.aliases.some((a) => normalize(a) === norm)) return;
    entity.aliases.push(cleaned);
}

function dedupeAliases(canonical: string, aliases: string[]): string[] {
    const out: string[] = [];
    const seen = new Set([normalize(canonical)]);
    for (const a of aliases) {
        const norm = normalize(a);
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        out.push(a.trim());
    }
    return out;
}

/** Record the projection hash after a book write (§5 Stage 4 / §13.2). */
export function recordProjection(entity: RegistryEntity, kind: EntityKind, uid: number, content: string): void {
    entity.entryRef = { kind, uid };
    entity.projHash = contentHash(content);
    entity.state = 'promoted';
}
