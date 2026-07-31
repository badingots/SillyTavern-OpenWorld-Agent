/** Minimal typings for the SillyTavern globals we touch. Kept loose on purpose —
 *  the st.ts adapter is the only module allowed to reach through these. */
declare const SillyTavern: {
    getContext(): any;
    libs: { localforage: LocalForage; [k: string]: any };
};

interface LocalForage {
    getItem<T>(key: string): Promise<T | null>;
    setItem<T>(key: string, value: T): Promise<T>;
    removeItem(key: string): Promise<void>;
    keys(): Promise<string[]>;
}
