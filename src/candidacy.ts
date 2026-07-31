import { proposalId } from './ids.js';
import { newFacts } from './jaccard.js';
import { addAlias, findByName } from './registry.js';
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

    for (const group of groups) {
        const canonical = canonicalOf(group);
        const allNames = [...group.names.values(), ...group.aliases.values()];

        // Resolve against the registry (M0 exact/alias matching; ladder lands in M3).
        let entity: RegistryEntity | null = null;
        for (const name of allNames) {
            entity = findByName(ledger, name);
            if (entity) break;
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
                    keys: [entity.canonical, ...entity.aliases].slice(0, 6),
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
        }
        trace(canonical, `✓ create proposal: ${salience}, evidence ${evidenceCount} (needed ${needed})`);
        drafts.push({
            priority: SALIENCE_RANK[salience] * 1000 + evidenceCount,
            proposal: makeProposal('create', target.id, group, {
                kind: target.kind,
                uid: null,
                label: target.canonical,
                keys: [target.canonical, ...target.aliases].slice(0, 6),
                core: target.blurb ? { Role: target.blurb } : {},
                chronicle: group.facts.map((f) => `${f.anchor} ${f.text}`),
            }),
        });
    }

    // ---- pending rebuild with the inbox cap ----
    drafts.sort((a, b) => b.priority - a.priority);
    const kept = drafts.slice(0, settings.maxInbox);
    if (drafts.length > kept.length) {
        tally['held_max_inbox'] = drafts.length - kept.length;
    }

    // Carry over pids for stable identity where the same entity+kind was already pending.
    const oldPending = ledger.inbox.filter((p) => p.status === 'pending');
    const newPending: Proposal[] = kept.map(({ proposal }) => {
        const prior = oldPending.find((p) => p.entityId === proposal.entityId && p.kind === proposal.kind);
        return prior ? { ...proposal, pid: prior.pid } : proposal;
    });
    const keptPids = new Set(newPending.map((p) => p.pid));
    const withdrawnPids = oldPending.filter((p) => !keptPids.has(p.pid)).map((p) => p.pid);

    return { pending: newPending, withdrawnPids, newEntityIds, tally, explain };
}

function makeProposal(kind: 'create' | 'update', entityId: string, group: Group, payload: ProposalPayload): Proposal {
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

/** Apply a result to the ledger: decided history stays, pending is replaced. */
export function applyCandidacy(ledger: Ledger, result: CandidacyResult): void {
    const decided = ledger.inbox.filter((p) => p.status !== 'pending');
    ledger.inbox = [...decided, ...result.pending];
}
