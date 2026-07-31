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
}

export type ProposalKind = 'create' | 'update' | 'merge' | 'compact' | 'external-edit';
export type ProposalStatus = 'pending' | 'approved' | 'auto-approved' | 'rejected' | 'withdrawn' | 'superseded';

export interface ProposalPayload {
    kind: EntityKind;
    uid: number | null;
    label: string;
    keys: string[];
    core: Record<string, string>;
    chronicle: string[];
    wi?: Partial<WiFields>;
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

export interface OwSettings {
    v: number;
    debugMode: boolean;
    enableInNewChats: ChatMode;
    worlds: Record<string, WorldIndexEntry>;
}
