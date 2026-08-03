import { proposalId } from './ids.js';
import { AMBIGUOUS_AT, digitTwins, resolveEntity, tokenContainment, trigramJaccard } from './identity.js';
import { newFacts } from './jaccard.js';
import { addAlias } from './registry.js';
import { selectKeys } from './wikeys.js';
import type {
    CandidacySettings, EntityKind, ExtractedEntity, Ledger, MsgRef,
    Proposal, ProposalPayload, RegistryEntity, Salience,
} from './types.js';

/**
 * The candidacy reducer (§5 Stage 2): pure, deterministic, no LLM. The whole
 * salience mechanism is this config block applied to observations.
 *
 * Two-tier state model: DECIDED proposals are immutable history; PENDING
 * proposals are DERIVED — rebuilt from live observations every run. That makes
 * §10's withdrawal free: evidence that vanished (swipe, delete) simply isn't
 * there to rebuild from.
 *
 * `explain` mode traces every rule decision for /ow-why (§13.7).
 */

export interface ObservationInput {
    ref: MsgRef;
    when: string | null | undefined;
    entities: ExtractedEntity[];
}

export interface CandidacyInput {
    observations: ObservationInput[];
    ledger: Ledger;
    /** Current entry content lines per promoted entityId (update detection). */
    entryLines: Map<string, string[]>;
    settings: CandidacySettings;
    /** ISO date for fact anchors when no in-world time exists. */
    fallbackAnchor: string;
    explainName?: string;
}

export interface CandidacyResult {
    /** The rebuilt pending set — REPLACES all current pending proposals. */
    pending: Proposal[];
    /** pids of previously-pending proposals no longer derivable (journal as withdrawn). */
    withdrawnPids: string[];
    /** New candidate entities created this run (already added to the ledger registry). */
    newEntityIds: string[];
    /** Held below caps/thresholds — journaled, no silent no-ops. */
    tally: Record<string, number>;
    explain: string[];
}

const SALIENCE_RANK: Record<Salience, number> = { incidental: 0, notable: 1, central: 2 };
const normalize = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

interface Group {
    names: Map<string, string>; // normalized → display
    aliases: Map<string, string>;
    kinds: Map<EntityKind, number>;
    salience: Salience;
    facts: { text: string; anchor: string }[];
    evidence: MsgRef[];
    evidenceIds: Set<string>;
}

/** Within-chat grouping: same normalized name, or name↔alias overlap, is one entity mention-stream. */
export function groupObservations(observations: ObservationInput[], fallbackAnchor: string): Group[] {
    const groups: Group[] = [];
    const byKey = new Map<string, Group>();

    for (const obs of observations) {
        for (const entity of obs.entities) {
            const keys = [normalize(entity.name), ...entity.aliases.map(normalize)].filter(Boolean);
            let group = keys.map((k) => byKey.get(k)).find(Boolean) ?? null;
            if (!group) {
                group = { names: new Map(), aliases: new Map(), kinds: new Map(), salience: 'incidental', facts: [], evidence: [], evidenceIds: new Set() };
                groups.push(group);
            }
            group.names.set(normalize(entity.name), entity.name);
            for (const a of entity.aliases) group.aliases.set(normalize(a), a);
            group.kinds.set(entity.kind, (group.kinds.get(entity.kind) ?? 0) + 1);
            if (SALIENCE_RANK[entity.salience] > SALIENCE_RANK[group.salience]) group.salience = entity.salience;
            const anchor = obs.when ? `[${obs.when}]` : `[${fallbackAnchor}]`;
            for (const fact of entity.facts) group.facts.push({ text: fact, anchor });
            if (!group.evidenceIds.has(obs.ref.owMsgId)) {
                group.evidenceIds.add(obs.ref.owMsgId);
                group.evidence.push(obs.ref);
            }
            for (const k of keys) byKey.set(k, group);
        }
    }
    return groups;
}

function mergeGroupInto(target: Group, source: Group): void {
    for (const [k, v] of source.names) target.names.set(k, v);
    for (const [k, v] of source.aliases) target.aliases.set(k, v);
    for (const [k, n] of source.kinds) target.kinds.set(k, (target.kinds.get(k) ?? 0) + n);
    if (SALIENCE_RANK[source.salience] > SALIENCE_RANK[target.salience]) target.salience = source.salience;
    target.facts.push(...source.facts);
    for (const ref of source.evidence) {
        if (!target.evidenceIds.has(ref.owMsgId)) {
            target.evidenceIds.add(ref.owMsgId);
            target.evidence.push(ref);
        }
    }
}

interface ResolvedGroup {
    group: Group;
    entity: RegistryEntity | null;
    band: number;
    score: number;
}

const groupNames = (g: Group): string[] => [...g.names.values(), ...g.aliases.values()];

/**
 * Resolution pass (§6): run the ladder per mention-stream, then coalesce
 * streams that land on the same entity — "Lorraine Lunt" and a later bare
 * "Lorraine" are one evidence pool, not two half-streams that each sit below
 * the promotion threshold. Unresolved streams coalesce with each other by the
 * same exact/containment logic, so within-run splits self-heal too.
 */
function coalesceByIdentity(ledger: Ledger, groups: Group[]): ResolvedGroup[] {
    const out: ResolvedGroup[] = [];
    for (const group of groups) {
        const names = groupNames(group);
        const kind = kindOf(group);
        const resolution = resolveEntity(ledger, names, kind);
        let target: ResolvedGroup | undefined;
        if (resolution.entity) {
            target = out.find((r) => r.entity?.id === resolution.entity!.id);
        } else {
            const norm = names.map((n) => n.toLowerCase().replace(/\s+/g, ' ').trim());
            target = out.find((r) => !r.entity && kindOf(r.group) === kind
                && groupNames(r.group).some((h) => {
                    const hn = h.toLowerCase().replace(/\s+/g, ' ').trim();
                    return norm.includes(hn) || names.some((n) => tokenContainment(n, h));
                }));
        }
        if (target) mergeGroupInto(target.group, group);
        else out.push({ group, entity: resolution.entity, band: resolution.band, score: resolution.score });
    }
    return out;
}

const canonicalOf = (g: Group): string => {
    // Longest name wins: "Bram Aldercott" over "Bram".
    return [...g.names.values()].sort((a, b) => b.length - a.length)[0] ?? 'Unnamed';
};

const kindOf = (g: Group): EntityKind => {
    let best: EntityKind = 'character';
    let n = -1;
    for (const [kind, count] of g.kinds) if (count > n) { best = kind; n = count; }
    return best;
};

export function runCandidacy(input: CandidacyInput): CandidacyResult {
    const { ledger, settings, explainName } = input;
    const tally: Record<string, number> = {};
    const bump = (k: string): void => { tally[k] = (tally[k] ?? 0) + 1; };
    const explain: string[] = [];
    const trace = (name: string, line: string): void => {
        if (explainName && normalize(name).includes(normalize(explainName))) explain.push(line);
    };

    const groups = groupObservations(input.observations, input.fallbackAnchor);
    const drafts: { proposal: Proposal; priority: number }[] = [];
    const newEntityIds: string[] = [];
    /** Entities this run's observations touched — the merge pass runs over these. */
    const touched = new Map<string, Group>();

    for (const { group, entity, band, score } of coalesceByIdentity(ledger, groups)) {
        const canonical = canonicalOf(group);
        const allNames = groupNames(group);

        if (entity && band > 1) {
            const how = band === 3 ? 'containment' : `similarity ${score.toFixed(2)}`;
            trace(canonical, `→ resolved to "${entity.canonical}" via ${how} (band ${band})`);
        }

        // Accumulate cross-chat cache (§4.2) on resolved entities.
        if (entity) {
            for (const name of allNames) addAlias(entity, name);
            entity.lastSeen = group.evidence[group.evidence.length - 1] ?? entity.lastSeen;
            if (!entity.firstSeen) entity.firstSeen = group.evidence[0] ?? null;
        }

        // ---- suppression rules ----
        if (entity?.state === 'blacklisted') {
            bump('suppressed_blacklisted');
            trace(canonical, `✗ suppressed: blacklisted ("never propose this") — clear it in the registry to resume`);
            continue;
        }
        if (entity?.state === 'merged') { bump('suppressed_merged'); continue; }
        if (entity?.state === 'rejected') {
            entity.mentionsSinceRejected = (entity.mentionsSinceRejected ?? 0) + group.evidence.length;
            if (entity.mentionsSinceRejected < settings.rejectCooldown) {
                bump('suppressed_rejected');
                trace(canonical, `✗ suppressed: rejected; ${entity.mentionsSinceRejected}/${settings.rejectCooldown} mentions toward cooldown`);
                continue;
            }
            entity.state = 'candidate';
            entity.mentionsSinceRejected = 0;
            trace(canonical, `↻ cooldown complete — candidate again`);
        }

        if (entity) touched.set(entity.id, group);

        if (entity?.state === 'promoted' && entity.entryRef) {
            // ---- update path: new facts vs the current entry content ----
            const lines = input.entryLines.get(entity.id) ?? [];
            const pendingFacts = group.facts.map((f) => `${f.anchor} ${f.text}`);
            const fresh = newFacts(pendingFacts, lines);
            if (fresh.length === 0) {
                bump('no_new_facts');
                trace(canonical, `= promoted; no new facts beyond the entry`);
                continue;
            }
            trace(canonical, `+ update proposal: ${fresh.length} new fact(s)`);
            drafts.push({
                priority: 100 + group.evidence.length,
                proposal: makeProposal('update', entity.id, group, {
                    kind: entity.kind,
                    uid: entity.entryRef.uid,
                    label: entity.canonical,
                    keys: selectKeys(entity.canonical, entity.aliases),
                    core: {},
                    chronicle: fresh,
                }),
            });
            continue;
        }

        // ---- create path ----
        const salience = group.salience;
        if (salience === 'incidental') {
            bump('suppressed_incidental');
            trace(canonical, `✗ never promoted: incidental (${group.evidence.length} mention(s))`);
            continue;
        }
        const evidenceCount = group.evidence.length;
        const needed = salience === 'central' && settings.centralAtOne ? 1 : settings.minEvidence;
        if (evidenceCount < needed) {
            bump('held_min_evidence');
            trace(canonical, `… held: evidence ${evidenceCount}/${needed} (${salience})`);
            continue;
        }

        // Entity exists as candidate or is brand new.
        let target = entity;
        if (!target) {
            const { createEntity } = requireRegistry();
            target = createEntity(ledger, {
                kind: kindOf(group),
                canonical,
                blurb: blurbOf(group),
                aliases: allNames.filter((n) => normalize(n) !== normalize(canonical)),
                seen: group.evidence[0] ?? null,
            });
            target.lastSeen = group.evidence[group.evidence.length - 1] ?? null;
            newEntityIds.push(target.id);
            touched.set(target.id, group);
        }
        trace(canonical, `✓ create proposal: ${salience}, evidence ${evidenceCount} (needed ${needed})`);
        drafts.push({
            priority: SALIENCE_RANK[salience] * 1000 + evidenceCount,
            proposal: makeProposal('create', target.id, group, {
                kind: target.kind,
                uid: null,
                label: target.canonical,
                keys: selectKeys(target.canonical, target.aliases),
                core: target.blurb ? { Role: target.blurb } : {},
                chronicle: group.facts.map((f) => `${f.anchor} ${f.text}`),
            }),
        });
    }

    // ---- §6 band-4 merge derivation ----
    // Re-derived from registry similarity every run (like all pending state), so
    // withdrawal is free; a rejected merge writes notSameAs and never re-asks.
    const pairSeen = new Set<string>();
    const creationOrder = Object.keys(ledger.registry);
    for (const [touchedId, group] of touched) {
        const entity = ledger.registry[touchedId];
        if (!entity || (entity.state !== 'candidate' && entity.state !== 'promoted')) continue;
        const found = findAmbiguity(ledger, entity);
        if (!found) continue;
        const pairKey = [entity.id, found.entity.id].sort().join('|');
        if (pairSeen.has(pairKey)) continue;
        pairSeen.add(pairKey);
        const { loser, survivor } = mergeDirection(entity, found.entity, creationOrder);
        bump('merge_proposed');
        trace(entity.canonical, `? "${loser.canonical}" may be the same as "${survivor.canonical}" (${found.why}) — merge proposed`);
        trace(found.entity.canonical, `? "${loser.canonical}" may be the same as "${survivor.canonical}" (${found.why}) — merge proposed`);
        // A cached M7 tie-break verdict survives the rebuild via the registry.
        const advice = loser.tieAdvice?.[survivor.id] ?? survivor.tieAdvice?.[loser.id];
        drafts.push({
            priority: 5000 + found.score * 100, // identity questions outrank everything (§6)
            proposal: makeProposal('merge', loser.id, group, {
                kind: loser.kind,
                uid: null,
                label: `${loser.canonical} → ${survivor.canonical}`,
                keys: [],
                core: { Why: found.why, ...(advice ? { 'Model advice': advice } : {}) },
                chronicle: [],
                mergeInto: survivor.id,
            }),
        });
    }

    // ---- pending rebuild with the inbox cap ----
    drafts.sort((a, b) => b.priority - a.priority);
    const kept = drafts.slice(0, settings.maxInbox);
    if (drafts.length > kept.length) {
        tally['held_max_inbox'] = drafts.length - kept.length;
    }

    // Carry over pids for stable identity where the same entity+kind was already
    // pending. Compact proposals are excluded: they are not observation-derived,
    // so the rebuild neither recreates nor withdraws them (applyCandidacy keeps them).
    const oldPending = ledger.inbox.filter((p) => p.status === 'pending' && p.kind !== 'compact' && p.kind !== 'revise');
    const newPending: Proposal[] = kept.map(({ proposal }) => {
        const prior = oldPending.find((p) => p.entityId === proposal.entityId && p.kind === proposal.kind);
        return prior ? { ...proposal, pid: prior.pid } : proposal;
    });
    const keptPids = new Set(newPending.map((p) => p.pid));
    const withdrawnPids = oldPending.filter((p) => !keptPids.has(p.pid)).map((p) => p.pid);

    return { pending: newPending, withdrawnPids, newEntityIds, tally, explain };
}

/**
 * The strongest still-ambiguous double for an entity: same kind, trigram score
 * in/above the band OR token containment (which heals pre-ladder registries),
 * excluding pairs the user already ruled out via notSameAs.
 */
function findAmbiguity(ledger: Ledger, entity: RegistryEntity): { entity: RegistryEntity; score: number; why: string } | null {
    const names = [entity.canonical, ...entity.aliases];
    let best: { entity: RegistryEntity; score: number; why: string } | null = null;
    for (const other of Object.values(ledger.registry)) {
        if (other.id === entity.id || other.kind !== entity.kind) continue;
        if (other.state === 'merged' || other.state === 'blacklisted') continue;
        if (entity.notSameAs?.includes(other.id) || other.notSameAs?.includes(entity.id)) continue;
        const otherNames = [other.canonical, ...other.aliases];
        let score = 0;
        let why = '';
        for (const a of names) for (const b of otherNames) {
            if (digitTwins(a, b)) continue; // "Guard 1"/"Guard 2": distinct on purpose
            const s = trigramJaccard(a, b);
            if (s > score) { score = s; why = `${Math.round(s * 100)}% name similarity`; }
            if (score < 1 && tokenContainment(a, b)) {
                score = 1;
                why = 'one name contains the other';
            }
        }
        if (score >= AMBIGUOUS_AT && (!best || score > best.score)) best = { entity: other, score, why };
    }
    return best;
}

/** Merge into the promoted one; between equals, into the older registry entry. */
function mergeDirection(a: RegistryEntity, b: RegistryEntity, creationOrder: string[]): { loser: RegistryEntity; survivor: RegistryEntity } {
    const aPromoted = a.state === 'promoted';
    const bPromoted = b.state === 'promoted';
    if (aPromoted !== bPromoted) return aPromoted ? { loser: b, survivor: a } : { loser: a, survivor: b };
    return creationOrder.indexOf(a.id) <= creationOrder.indexOf(b.id)
        ? { loser: b, survivor: a }
        : { loser: a, survivor: b };
}

function makeProposal(kind: 'create' | 'update' | 'merge', entityId: string, group: Group, payload: ProposalPayload): Proposal {
    return {
        pid: proposalId(),
        kind,
        entityId,
        status: 'pending',
        evidence: [...group.evidence],
        trigger: group.evidence[group.evidence.length - 1] ?? null,
        payload,
        decidedAt: null,
        decidedPayload: null,
    };
}

function blurbOf(group: Group): string {
    const central = group.facts[0]?.text ?? '';
    return central.length > 72 ? `${central.slice(0, 69)}…` : central;
}

// Lazy import shim so candidacy stays testable without a require cycle.
import { createEntity as _createEntity } from './registry.js';
function requireRegistry() { return { createEntity: _createEntity }; }

/**
 * Apply a result to the ledger: decided history stays, pending is replaced —
 * except pending compacts, which are not derivable from observations and
 * survive as long as their entity is still promoted (staleness is enforced
 * with basisHash at approve time, where the entry content is at hand).
 */
export function applyCandidacy(ledger: Ledger, result: CandidacyResult): void {
    const decided = ledger.inbox.filter((p) => p.status !== 'pending');
    const kept = ledger.inbox.filter((p) =>
        p.status === 'pending' && (p.kind === 'compact' || p.kind === 'revise')
        && ledger.registry[p.entityId]?.state === 'promoted');
    ledger.inbox = [...decided, ...kept, ...result.pending];
}
