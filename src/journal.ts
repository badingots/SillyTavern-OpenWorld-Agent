import { JOURNAL_CAP } from './constants.js';
import type { JournalEvent } from './types.js';

export interface JournalStore {
    get(): JournalEvent[];
    set(events: JournalEvent[]): void;
}

/**
 * The decision journal (§13.7): a capped ring buffer recording every pipeline
 * decision INCLUDING the negatives ("no silent no-ops"). Always on — debugMode
 * gates console verbosity, never journaling.
 */
export class Journal {
    #store: JournalStore;
    #cap: number;

    constructor(store: JournalStore, cap: number = JOURNAL_CAP) {
        this.#store = store;
        this.#cap = cap;
    }

    record(event: string, data: Record<string, unknown> = {}): JournalEvent {
        const events = this.#store.get();
        const seq = (events.length > 0 ? events[events.length - 1]!.seq : 0) + 1;
        const entry: JournalEvent = { at: Date.now(), seq, event, data };
        events.push(entry);
        if (events.length > this.#cap) events.splice(0, events.length - this.#cap);
        this.#store.set(events);
        return entry;
    }

    tail(n: number): JournalEvent[] {
        const events = this.#store.get();
        return events.slice(Math.max(0, events.length - n));
    }

    all(): JournalEvent[] {
        return [...this.#store.get()];
    }
}

/** In-memory store for tests. */
export function memoryStore(initial: JournalEvent[] = []): JournalStore {
    let events = [...initial];
    return {
        get: () => events,
        set: (e) => { events = e; },
    };
}
