import { BINDING_VERSION, MODULE } from './constants.js';
import { mintWorld } from './ledger.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import type { Binding, ChatMode, Ledger } from './types.js';

/** Read the per-chat binding, or null. Reading NEVER mints (§7.1). */
export function getBinding(): Binding | null {
    const meta = st.chatMetadata();
    const raw = meta?.[MODULE];
    if (!raw || typeof raw !== 'object' || typeof raw.worldId !== 'string') return null;
    return { v: raw.v ?? BINDING_VERSION, worldId: raw.worldId, mode: raw.mode ?? 'on' };
}

export function setBinding(binding: Binding): void {
    st.chatMetadata()[MODULE] = binding;
    st.saveMetadataDebounced();
}

export function getMode(): ChatMode {
    const binding = getBinding();
    if (binding) return binding.mode;
    // Unbound chat: the default policy decides how it WOULD behave (§7.4).
    return getSettings().enableInNewChats;
}

export function setMode(mode: ChatMode): void {
    const binding = getBinding();
    if (binding) {
        setBinding({ ...binding, mode });
    } else {
        // No world yet — store the mode intent without minting (mint-on-first-write).
        st.chatMetadata()[MODULE] = { v: BINDING_VERSION, worldId: null, mode };
        st.saveMetadataDebounced();
    }
}

/**
 * First-write path (§7.1): resolve the bound world's ledger, minting a world
 * and binding the chat only when an actual write is about to happen.
 */
export async function ensureWorldForWrite(loadLedger: (id: string) => Promise<Ledger | null>): Promise<Ledger | null> {
    const binding = getBinding();
    if (binding?.worldId) {
        const ledger = await loadLedger(binding.worldId);
        if (ledger) return ledger;
        // Dangling binding (§13.4): do NOT silently re-mint under the old id.
        return null;
    }
    const chatId = st.currentChatId();
    const displayName = (chatId ?? 'World').replace(/ - \d{4}-\d{2}-\d{2}.*$/, '').trim() || 'World';
    const { ledger, save } = await mintWorld(displayName);
    if (!save.ok) return null;
    const mode = (st.chatMetadata()[MODULE]?.mode as ChatMode | undefined) ?? getSettings().enableInNewChats;
    setBinding({ v: BINDING_VERSION, worldId: ledger.worldId, mode });
    return ledger;
}
