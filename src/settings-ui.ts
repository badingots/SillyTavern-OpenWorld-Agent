import { startBackfill } from './backfill.js';
import { getMode, setMode } from './binding.js';
import { runCompaction } from './compact.js';
import { runScan } from './events.js';
import { openInbox } from './inbox-ui.js';
import type { Journal } from './journal.js';
import type { ExtractionQueue } from './queue.js';
import { getSettings, saveSettings } from './settings.js';
import { setDebugLogging } from './logger.js';
import * as st from './st.js';
import type { ChatMode } from './types.js';

/**
 * The settings drawer (UX pass) — every knob that until now lived only in
 * settings JSON, mounted in ST's Extensions panel. Values write through to
 * getSettings() and save debounced; the "This chat" section re-syncs each
 * time the drawer opens, because mode and binding are per-chat state.
 */

const ROOT_ID = 'openworld_settings';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function numRow(id: string, label: string, title: string): string {
    return `<label class="flex-container alignItemsCenter" title="${esc(title)}" style="justify-content:space-between; margin:2px 0">
        <span>${esc(label)}</span>
        <input type="number" id="${id}" class="text_pole" style="width:5em; text-align:right">
    </label>`;
}
function checkRow(id: string, label: string, title: string): string {
    return `<label class="checkbox_label" title="${esc(title)}"><input type="checkbox" id="${id}"><span>${esc(label)}</span></label>`;
}
const section = (title: string, body: string): string =>
    `<div style="margin-top:8px"><b style="opacity:.8">${esc(title)}</b>${body}</div>`;

function html(): string {
    return `<div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>OpenWorld Agent</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
            <div style="margin:4px 0">
                <label class="flex-container alignItemsCenter" style="justify-content:space-between">
                    <span>Extraction profile</span>
                    <select id="ow_profile" class="text_pole" style="width:12em"></select>
                </label>
            </div>

            ${section('This chat', `
                <label class="flex-container alignItemsCenter" style="justify-content:space-between; margin:2px 0">
                    <span>Mode</span>
                    <select id="ow_chat_mode" class="text_pole" style="width:12em">
                        <option value="on">on</option>
                        <option value="read-only">read-only</option>
                        <option value="off">off</option>
                    </select>
                </label>
                <div id="ow_chat_world" style="font-size:.85em; opacity:.7"></div>
                <div class="flex-container" style="gap:6px; margin-top:6px; flex-wrap:wrap">
                    <div class="menu_button" id="ow_btn_inbox" title="Review pending proposals">📥 Inbox</div>
                    <div class="menu_button" id="ow_btn_extract" title="Run an extraction scan now">🌐 Extract</div>
                    <div class="menu_button" id="ow_btn_backfill" title="Extract the whole history (estimate first)">⏪ Backfill</div>
                    <div class="menu_button" id="ow_btn_compact" title="Propose compaction for bloated entries">⇣ Compact</div>
                </div>`)}

            ${section('Extraction', `
                ${checkRow('ow_autoExtract', 'Auto-extract new messages', 'Watch the chat and extract automatically')}
                ${checkRow('ow_includeUser', 'Include user messages', 'Off by default: the narrator usually echoes what matters')}
                ${numRow('ow_minChars', 'Min message length (chars)', 'Shorter messages are skipped')}
                ${numRow('ow_lag', 'Lag (messages)', 'Let a message settle before spending on it')}
                ${numRow('ow_maxLookback', 'Max lookback', 'Auto-scan depth cap; deeper needs Backfill. 0 = unbounded')}
                ${numRow('ow_triggerThreshold', 'Trigger threshold', 'Wait for N pending messages before extracting')}`)}

            ${section('Candidacy', `
                ${numRow('ow_minEvidence', 'Min evidence (messages)', 'Promote after N distinct messages of evidence')}
                ${checkRow('ow_centralAtOne', 'Central promotes at 1', 'Entities marked central need only one mention')}
                ${numRow('ow_rejectCooldown', 'Reject cooldown', 'A rejected entity may re-propose after N further mentions')}
                ${numRow('ow_maxInbox', 'Max pending proposals', 'Inbox cap; lowest-priority held back')}`)}

            ${section('Backfill', `
                ${numRow('ow_packSize', 'Messages per request', 'Request packing (cost saver); live extraction stays at 1')}
                ${numRow('ow_bfParallel', 'Parallel requests', 'Backfill worker pool')}`)}

            ${section('Compaction', `
                ${numRow('ow_tokenThreshold', 'Flag entries over (tokens)', 'Entries above this estimate are offered compaction')}
                ${numRow('ow_maxPerRun', 'Max entries per run', 'Bound the LLM spend per /ow-compact')}`)}

            ${section('General', `
                <label class="flex-container alignItemsCenter" style="justify-content:space-between; margin:2px 0">
                    <span title="Default mode for chats that have no binding yet">New chats start</span>
                    <select id="ow_enableInNewChats" class="text_pole" style="width:12em">
                        <option value="on">on</option>
                        <option value="read-only">read-only</option>
                        <option value="off">off</option>
                    </select>
                </label>
                ${checkRow('ow_debugMode', 'Debug logging', 'Verbose console logging')}`)}
        </div>
    </div>`;
}

type Q = (id: string) => HTMLInputElement;

function bindNum(q: Q, id: string, get: () => number, set: (v: number) => void): void {
    const el = q(id);
    el.value = String(get());
    el.addEventListener('input', () => {
        const v = Number(el.value);
        if (Number.isFinite(v)) { set(v); saveSettings(); }
    });
}
function bindCheck(q: Q, id: string, get: () => boolean, set: (v: boolean) => void): void {
    const el = q(id);
    el.checked = get();
    el.addEventListener('change', () => { set(el.checked); saveSettings(); });
}

function syncChatSection(root: HTMLElement): void {
    const modeSel = root.querySelector<HTMLSelectElement>('#ow_chat_mode');
    if (modeSel) modeSel.value = getMode();
    const worldDiv = root.querySelector<HTMLElement>('#ow_chat_world');
    if (worldDiv) {
        const settings = getSettings();
        const binding = st.chatMetadata()?.openworld;
        const world = binding?.worldId ? settings.worlds[binding.worldId] : null;
        worldDiv.textContent = world
            ? `World: ${world.displayName} (prefix ${world.prefix})`
            : 'No world bound yet — minted on first write.';
    }
}

export function mountSettingsDrawer(journal: Journal, queue: ExtractionQueue): void {
    if (document.getElementById(ROOT_ID)) return;
    const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!host) return;

    const root = document.createElement('div');
    root.id = ROOT_ID;
    root.innerHTML = html();
    host.appendChild(root);

    const settings = getSettings();
    const q: Q = (id) => root.querySelector(`#${id}`) as HTMLInputElement;

    // Profile dropdown.
    const profileSel = root.querySelector<HTMLSelectElement>('#ow_profile')!;
    profileSel.innerHTML = `<option value="">— none —</option>`
        + st.connectionProfiles().map((p) => `<option value="${esc(p.id)}">${esc(p.name ?? p.id)}</option>`).join('');
    profileSel.value = settings.extraction.profileId;
    profileSel.addEventListener('change', () => {
        settings.extraction.profileId = profileSel.value;
        saveSettings();
        journal.record('profile_set', { profile: profileSel.selectedOptions[0]?.textContent ?? profileSel.value, via: 'drawer' });
    });

    // Extraction.
    bindCheck(q, 'ow_autoExtract', () => settings.extraction.autoExtract, (v) => { settings.extraction.autoExtract = v; });
    bindCheck(q, 'ow_includeUser', () => settings.extraction.includeUser, (v) => { settings.extraction.includeUser = v; });
    bindNum(q, 'ow_minChars', () => settings.extraction.minChars, (v) => { settings.extraction.minChars = v; });
    bindNum(q, 'ow_lag', () => settings.extraction.lag, (v) => { settings.extraction.lag = v; });
    bindNum(q, 'ow_maxLookback', () => settings.extraction.maxLookback, (v) => { settings.extraction.maxLookback = v; });
    bindNum(q, 'ow_triggerThreshold', () => settings.extraction.triggerThreshold, (v) => { settings.extraction.triggerThreshold = v; });
    // Candidacy.
    bindNum(q, 'ow_minEvidence', () => settings.candidacy.minEvidence, (v) => { settings.candidacy.minEvidence = v; });
    bindCheck(q, 'ow_centralAtOne', () => settings.candidacy.centralAtOne, (v) => { settings.candidacy.centralAtOne = v; });
    bindNum(q, 'ow_rejectCooldown', () => settings.candidacy.rejectCooldown, (v) => { settings.candidacy.rejectCooldown = v; });
    bindNum(q, 'ow_maxInbox', () => settings.candidacy.maxInbox, (v) => { settings.candidacy.maxInbox = v; });
    // Backfill.
    bindNum(q, 'ow_packSize', () => settings.backfill.packSize, (v) => { settings.backfill.packSize = v; });
    bindNum(q, 'ow_bfParallel', () => settings.backfill.parallel, (v) => { settings.backfill.parallel = v; });
    // Compaction.
    bindNum(q, 'ow_tokenThreshold', () => settings.compaction.tokenThreshold, (v) => { settings.compaction.tokenThreshold = v; });
    bindNum(q, 'ow_maxPerRun', () => settings.compaction.maxPerRun, (v) => { settings.compaction.maxPerRun = v; });
    // General.
    const newChats = root.querySelector<HTMLSelectElement>('#ow_enableInNewChats')!;
    newChats.value = settings.enableInNewChats;
    newChats.addEventListener('change', () => { settings.enableInNewChats = newChats.value as ChatMode; saveSettings(); });
    bindCheck(q, 'ow_debugMode', () => settings.debugMode, (v) => { settings.debugMode = v; setDebugLogging(v); });

    // This chat.
    const modeSel = root.querySelector<HTMLSelectElement>('#ow_chat_mode')!;
    modeSel.addEventListener('change', () => {
        setMode(modeSel.value as ChatMode);
        journal.record('mode_set', { mode: modeSel.value, via: 'drawer' });
    });
    root.querySelector('#ow_btn_inbox')!.addEventListener('click', () => void openInbox(journal));
    root.querySelector('#ow_btn_extract')!.addEventListener('click', () => {
        void runScan(journal, queue, { manual: true }).then((r) => st.toast('info', `Extraction: ${r}`));
    });
    root.querySelector('#ow_btn_backfill')!.addEventListener('click', () => {
        void startBackfill(journal, queue).then((r) => st.toast('info', `Backfill: ${r}`));
    });
    root.querySelector('#ow_btn_compact')!.addEventListener('click', () => {
        void runCompaction(journal).then((r) => st.toast('info', `Compaction: ${r}`));
    });

    // Per-chat values re-sync whenever the drawer opens (and on chat switch).
    root.querySelector('.inline-drawer-toggle')!.addEventListener('click', () => syncChatSection(root));
    st.onEvent('CHAT_CHANGED', () => syncChatSection(root));
    syncChatSection(root);
}

/** One-click inbox from the wand menu next to the chat input (UX pass). */
export function mountWandButton(journal: Journal): void {
    if (document.getElementById('ow_wand_inbox')) return;
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;
    const item = document.createElement('div');
    item.id = 'ow_wand_inbox';
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.title = 'Review OpenWorld proposals';
    item.innerHTML = `<i class="fa-solid fa-inbox"></i><span>OpenWorld Inbox</span>`;
    item.addEventListener('click', () => void openInbox(journal));
    menu.appendChild(item);
}
