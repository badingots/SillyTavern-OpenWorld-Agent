import { syncBookActivation } from './activation.js';
import { registerCommands } from './commands.js';
import { JOURNAL_KEY } from './constants.js';
import { Journal, type JournalStore } from './journal.js';
import { log, error, setDebugLogging } from './logger.js';
import { getSettings } from './settings.js';
import * as st from './st.js';
import type { JournalEvent } from './types.js';

/** Journal store backed by chat_metadata — diagnostics travel with the chat (§13.7). */
function chatJournalStore(): JournalStore {
    return {
        get(): JournalEvent[] {
            const meta = st.chatMetadata();
            if (!Array.isArray(meta[JOURNAL_KEY])) meta[JOURNAL_KEY] = [];
            return meta[JOURNAL_KEY];
        },
        set(events: JournalEvent[]): void {
            st.chatMetadata()[JOURNAL_KEY] = events;
            st.saveMetadataDebounced();
        },
    };
}

function init(): void {
    const settings = getSettings();
    setDebugLogging(settings.debugMode);

    const journal = new Journal(chatJournalStore());
    registerCommands(journal);

    st.onEvent('CHAT_CHANGED', () => {
        void (async () => {
            try {
                journal.record('chat_changed', { chat: st.currentChatId() });
                await syncBookActivation(journal);
            } catch (e) {
                error('CHAT_CHANGED handler failed', e);
            }
        })();
    });

    log('OpenWorld Agent initialized (M0). Commands: /ow-status /ow-mode /ow-add /ow-journal /ow-dump /ow-debug');
}

/**
 * Manifest lifecycle hook (§12, spikes #4): a disabled extension must not leave
 * orphaned injections. Deactivates every managed book. 5-second budget — this
 * is a flag flip, not a migration.
 */
(globalThis as any).openworldOnDisable = async function openworldOnDisable(): Promise<void> {
    try {
        const { knownPrefixes } = await import('./ledger.js');
        const { isManagedBook } = await import('./sandbox.js');
        const prefixes = knownPrefixes();
        for (const book of st.activeBookNames()) {
            if (isManagedBook(book, prefixes)) await st.setBookActive(book, false);
        }
        log('disabled: managed books deactivated');
    } catch (e) {
        error('disable hook failed', e);
    }
};

// ST can evaluate the extension module twice (activation runs more than once at
// boot); a second init would double every event listener. Hard guard.
const INIT_FLAG = '__openworld_initialized';
if (!(globalThis as any)[INIT_FLAG]) {
    (globalThis as any)[INIT_FLAG] = true;
    try {
        init();
    } catch (e) {
        console.error('[OpenWorld] init failed', e);
    }
}
