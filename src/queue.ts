/**
 * Extraction queue — MessageSummarize's SummaryQueue, generalized for M1.5:
 * the work unit is a PACK of message indices (the live path enqueues
 * singletons; backfill enqueues packs of ~5). Bounded worker pool, per-index
 * in-flight dedup ("one queue, deduplicated" — §5 Backfill), cooperative stop
 * that drains without hanging, optional inter-start delay.
 */
export class ExtractionQueue {
    #pending: number[][] = [];
    #queued = new Set<number>();
    #inFlight = new Set<number>();
    #activePacks = 0;
    #stopped = false;
    #runner: (pack: number[]) => Promise<unknown>;
    #onIdle: (() => void) | null;

    parallel = 1;
    delayMs = 0;

    constructor(runner: (pack: number[]) => Promise<unknown>, onIdle: (() => void) | null = null) {
        this.#runner = runner;
        this.#onIdle = onIdle;
    }

    /** Messages still owed work (queued + in flight). */
    get size(): number { return this.#queued.size + this.#inFlight.size; }
    get running(): boolean { return this.#activePacks > 0; }

    /** Enqueue packs; indices already queued or in flight are dropped. Returns indices added. */
    enqueue(packs: number[][]): number {
        this.#stopped = false;
        let added = 0;
        for (const pack of packs) {
            const fresh = pack.filter((i) => !this.#queued.has(i) && !this.#inFlight.has(i));
            if (!fresh.length) continue;
            for (const i of fresh) this.#queued.add(i);
            this.#pending.push(fresh);
            added += fresh.length;
        }
        void this.#pump();
        return added;
    }

    /** Drain everything not yet started; in-flight calls finish naturally. */
    stop(): number {
        this.#stopped = true;
        const dropped = this.#queued.size;
        this.#pending.length = 0;
        this.#queued.clear();
        return dropped;
    }

    async #pump(): Promise<void> {
        while (!this.#stopped && this.#activePacks < Math.max(1, this.parallel) && this.#pending.length > 0) {
            const pack = this.#pending.shift()!;
            for (const i of pack) {
                this.#queued.delete(i);
                this.#inFlight.add(i);
            }
            this.#activePacks++;
            void this.#run(pack);
            if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
        }
    }

    async #run(pack: number[]): Promise<void> {
        try {
            await this.#runner(pack);
        } finally {
            for (const i of pack) this.#inFlight.delete(i);
            this.#activePacks--;
            if (this.size === 0) this.#onIdle?.();
            else void this.#pump();
        }
    }
}

/**
 * Chunk a chronological work-list into packs: at most `packSize` targets, and
 * a new pack whenever the index gap exceeds `maxGap` — targets in one pack
 * share interleaved context, and a wide gap would drag unrelated prose in.
 */
export function buildPacks(work: number[], packSize: number, maxGap: number): number[][] {
    const packs: number[][] = [];
    let current: number[] = [];
    for (const index of work) {
        const prev = current[current.length - 1];
        if (current.length >= Math.max(1, packSize) || (prev !== undefined && index - prev > maxGap)) {
            packs.push(current);
            current = [];
        }
        current.push(index);
    }
    if (current.length) packs.push(current);
    return packs;
}
