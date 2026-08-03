export type EntityKind = 'character' | 'location' | 'item' | 'faction' | 'event';
export type Salience = 'incidental' | 'notable' | 'central';
export type ChatMode = 'on' | 'read-only' | 'off';

export type EntityState = 'candidate' | 'promoted' | 'rejected' | 'blacklisted' | 'merged';

/** Chat-qualified, stable message reference (§4.1: owMsgId, never an array index). */
export interface MsgRef {
    chat: string;
    owMsgId: string;
    swipe: number;
}

export interface EntryRef {
    kind: EntityKind;
    uid: number;
}

export interface RegistryEntity {
    id: string;
    /** Display/debug only; may collide, never keys anything. */
    slug: string;
    kind: EntityKind;
    canonical: string;
    /** One-phrase tag; feeds the roster (§12). */
    blurb: string;
    aliases: string[];
    entryRef: EntryRef | null;
    /** Hash of last projected entry content — external-edit detection (§5 Stage 4). */
    projHash: string | null;
    state: EntityState;
    mergedInto: string | null;
    firstSeen: MsgRef | null;
    lastSeen: MsgRef | null;
    /** Mentions observed since rejection — drives the reject cooldown (§5 Stage 2). */
    mentionsSinceRejected?: number;
    /** Entity ids the user has ruled OUT merging with — a rejected merge never re-asks (§6). */
    notSameAs?: string[];
    /** M7 tie-break verdicts, keyed by the other entity's id — survives merge re-derivation. */
    tieAdvice?: Record<string, string>;
}

export type ProposalKind = 'create' | 'update' | 'merge' | 'compact' | 'external-edit' | 'revise';
export type ProposalStatus = 'pending' | 'approved' | 'auto-approved' | 'rejected' | 'withdrawn' | 'superseded';

export interface ProposalPayload {
    kind: EntityKind;
    uid: number | null;
    label: string;
    keys: string[];
    core: Record<string, string>;
    chronicle: string[];
    wi?: Partial<WiFields>;
    /** merge proposals only: the surviving entity this one would merge into. */
    mergeInto?: string;
}

export interface Proposal {
    pid: string;
    kind: ProposalKind;
    entityId: string;
    status: ProposalStatus;
    evidence: MsgRef[];
    trigger: MsgRef | null;
    payload: ProposalPayload;
    decidedAt: number | null;
    decidedPayload: ProposalPayload | null;
    /**
     * compact only: the entry's projHash this compaction was computed against.
     * Stale (entity.projHash moved on) → withdrawn on rebuild, refused at
     * approve — a compact must never erase facts it has not seen (§11).
     */
    basisHash?: string | null;
}

export interface Ledger {
    v: number;
    worldId: string;
    displayName: string;
    prefix: string;
    /** Monotonic; optimistic concurrency (§7.6). */
    rev: number;
    registry: Record<string, RegistryEntity>;
    inbox: Proposal[];
    /** UID of the roster entry in {prefix}_World, once written (§12). */
    rosterUid?: number | null;
}

/** Per-chat binding — the ONLY per-chat state (§4.3). */
export interface Binding {
    v: number;
    worldId: string;
    mode: ChatMode;
}

export interface WiFields {
    constant: boolean;
    position: number;
    depth: number;
    order: number;
    probability: number;
    selective: boolean;
    scanRecursion: boolean;
    preventRecursion: boolean;
}

export interface JournalEvent {
    at: number;
    seq: number;
    event: string;
    data: Record<string, unknown>;
}

export interface WorldIndexEntry {
    displayName: string;
    prefix: string;
}

// ---------- Layer 1: observations (§4.1) ----------

export interface ExtractedEntity {
    kind: EntityKind;
    name: string;
    aliases: string[];
    salience: Salience;
    facts: string[];
    relations: { to: string; type: string }[];
}

export interface ObservationError {
    message: string;
    /** transient → retry with backoff up to budget; permanent → never auto-retried (§13.1). */
    kind: 'transient' | 'permanent';
    attempts: number;
    lastAt: number;
}

/** The per-message record at message.extra.openworld. Exactly one of entities/skipped/error describes the state. */
export interface ObservationRecord {
    v: number;
    owMsgId: string;
    /** contentHash of message.mes at extraction/skip time — drift detection (§10). */
    hash: string;
    at: number;
    /** In-world time, if the narrative stated one. */
    when?: string | null;
    entities?: ExtractedEntity[];
    skipped?: string;
    error?: ObservationError;
}

export interface ExtractionSettings {
    /** Connection profile for extraction calls. Empty = extraction can't run. */
    profileId: string;
    autoExtract: boolean;
    includeUser: boolean;
    /** Chars, not tokens — deterministic and cheap (~4 chars/token). */
    minChars: number;
    lag: number;
    maxLookback: number;
    /** Batch-as-trigger-threshold (§5 type A): wait for N pending before running. */
    triggerThreshold: number;
    parallel: number;
    timeDelayMs: number;
    retryBudget: number;
    maxResponseTokens: number;
    /** Rolling context window size in messages (§5 Stage 1). */
    contextWindow: number;
}

/** The backfill workload is the live path's opposite: cost-sensitive, latency-free (§5). */
export interface BackfillSettings {
    /** Messages per request (§5 axis B). Live extraction stays at 1 deliberately. */
    packSize: number;
    parallel: number;
    timeDelayMs: number;
}

export interface CompactionSettings {
    /** Flag entries above ~this many tokens (chars/4 estimate, §11). */
    tokenThreshold: number;
    /** Bound the LLM spend: compact at most N entries per /ow-compact run. */
    maxPerRun: number;
}

export interface CandidacySettings {
    /** Promote after N distinct messages of evidence. */
    minEvidence: number;
    /** …unless the extractor marked it central (§5 Stage 2). */
    centralAtOne: boolean;
    /** Rejected entities may re-propose after this many further mentions. */
    rejectCooldown: number;
    /** Cap on open pending proposals. */
    maxInbox: number;
}

export interface OwSettings {
    v: number;
    debugMode: boolean;
    enableInNewChats: ChatMode;
    worlds: Record<string, WorldIndexEntry>;
    extraction: ExtractionSettings;
    backfill: BackfillSettings;
    candidacy: CandidacySettings;
    compaction: CompactionSettings;
}

/** Minimal shape of an ST chat message that Layer 1 touches. */
export interface StMessage {
    name?: string;
    is_user?: boolean;
    is_system?: boolean;
    mes: string;
    swipe_id?: number;
    swipes?: string[];
    swipe_info?: { extra?: Record<string, any> }[];
    extra?: Record<string, any>;
}
