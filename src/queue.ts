/**
 * Extraction queue — MessageSummarize's SummaryQueue, reduced to what M1
 * needs: bounded worker pool, in-flight dedup, cooperative stop that drains
 * without hanging, optional inter-start delay.
 */
export class ExtractionQueue {
    #pending: number[] = [];
    #inFlight = new Set<number>();
    #active = 0;
    #stopped = false;
    #runner: (index: number) => Promise<unknown>;
    #onIdle: (() => void) | null;

    parallel = 1;
    delayMs = 0;

    constructor(runner: (index: number) => Promise<unknown>, onIdle: (() => void) | null = null) {
        this.#runner = runner;
        this.#onIdle = onIdle;
    }

    get size(): number { return this.#pending.length + this.#active; }
    get running(): boolean { return this.#active > 0; }

    enqueue(indices: number[]): number {
        this.#stopped = false;
        let added = 0;
        for (const i of indices) {
            if (this.#inFlight.has(i) || this.#pending.includes(i)) continue;
            this.#pending.push(i);
            added++;
        }
        void this.#pump();
        return added;
    }

    /** Drain everything not yet started; in-flight calls finish naturally. */
    stop(): number {
        this.#stopped = true;
        const dropped = this.#pending.length;
        this.#pending.length = 0;
        return dropped;
    }

    async #pump(): Promise<void> {
        while (!this.#stopped && this.#active < Math.max(1, this.parallel) && this.#pending.length > 0) {
            const index = this.#pending.shift()!;
            this.#inFlight.add(index);
            this.#active++;
            void this.#run(index);
            if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
        }
    }

    async #run(index: number): Promise<void> {
        try {
            await this.#runner(index);
        } finally {
            this.#inFlight.delete(index);
            this.#active--;
            if (this.size === 0) this.#onIdle?.();
            else void this.#pump();
        }
    }
}
