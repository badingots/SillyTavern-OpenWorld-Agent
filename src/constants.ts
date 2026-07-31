import type { EntityKind, WiFields } from './types.js';

export const MODULE = 'openworld';
export const JOURNAL_KEY = 'openworld_journal';
export const LOG_PREFIX = '[OpenWorld]';

export const SETTINGS_VERSION = 1;
export const LEDGER_VERSION = 1;
export const BINDING_VERSION = 1;

export const JOURNAL_CAP = 500;

/** Ledger localforage key. */
export const ledgerKey = (worldId: string): string => `openworld_world_${worldId}`;

/**
 * Kind → book suffix. LOAD-BEARING (§8): entryRef stores {kind, uid} and book names
 * are resolved through this at access time. Changing a mapping orphans every
 * reference of that kind — versioned with the ledger schema, migration required.
 */
export const BOOK_FOR: Record<EntityKind, string> = {
    character: 'Characters',
    location: 'Locations',
    item: 'Items',
    faction: 'Factions',
    event: 'Events',
};

/** The roster/world book suffix (not an entity kind). */
export const WORLD_BOOK = 'World';

/**
 * World Info activation defaults per kind (§8). position 1 = after character defs
 * (world_info_position.after); overridable per kind in settings later, per entry
 * at approval time.
 */
export const WI_DEFAULTS: Record<EntityKind, WiFields> = {
    character: { constant: false, position: 1, depth: 4, order: 100, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
    location: { constant: false, position: 1, depth: 4, order: 100, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
    item: { constant: false, position: 1, depth: 4, order: 80, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
    faction: { constant: false, position: 1, depth: 4, order: 100, probability: 100, selective: true, scanRecursion: true, preventRecursion: false },
    event: { constant: false, position: 1, depth: 4, order: 90, probability: 100, selective: true, scanRecursion: false, preventRecursion: false },
};

/** Roster entry: constant-on, injected every prompt (§12). */
export const WI_ROSTER: WiFields = { constant: true, position: 1, depth: 4, order: 60, probability: 100, selective: false, scanRecursion: false, preventRecursion: true };
