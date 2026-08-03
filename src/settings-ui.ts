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

/**
 * Layout language (after Moonlit Echoes' settings factory): each setting is a
 * block — semibold label, a small dim hint underneath, then the control —
 * grouped into collapsible category sections. Hints are visible text, not
 * tooltips: a drawer someone opens twice a month must explain itself.
 */
const DRAWER_CSS = `
#${ROOT_ID} .ow-cat { margin: 4px 0; }
#${ROOT_ID} .ow-cat-head { display:flex; justify-content:space-between; align-items:center;
  padding:7px 4px; cursor:pointer; font-weight:700; border-bottom:1px solid color-mix(in srgb, var(--SmartThemeBodyColor) 12%, transparent); }
#${ROOT_ID} .ow-cat-head i { transition: transform .2s ease; opacity:.6; font-size:.85em; }
#${ROOT_ID} .ow-cat.closed .ow-cat-head i { transform: rotate(-90deg); }
#${ROOT_ID} .ow-cat.closed .ow-cat-body { display:none; }
#${ROOT_ID} .ow-cat-body { padding: 8px 4px 4px; }
#${ROOT_ID} .ow-set { margin: 0 0 14px; }
#${ROOT_ID} .ow-set:last-child { margin-bottom: 4px; }
#${ROOT_ID} .ow-label { display:block; font-weight:600; font-size:.95em; margin-bottom:2px; }
#${ROOT_ID} .ow-hint { display:block; opacity:.65; font-size:.85em; line-height:1.35; margin:0 0 6px; }
#${ROOT_ID} .checkbox_label + .ow-hint { margin-left: 1.9em; margin-top: 1px; }
#${ROOT_ID} input[type="number"].text_pole { width: 6em; }
#${ROOT_ID} select.text_pole { width: 100%; max-width: 320px; }
#${ROOT_ID} .ow-status { font-size:.85em; opacity:.7; margin:-4px 0 8px; }
#${ROOT_ID} .ow-actions { display:flex; gap:6px; flex-wrap:wrap; }
`;

function numSet(id: string, label: string, hint: string): string {
    return `<div class="ow-set">
        <label class="ow-label" for="${id}">${esc(label)}</label>
        <small class="ow-hint">${esc(hint)}</small>
        <input type="number" id="${id}" class="text_pole">
    </div>`;
}
function checkSet(id: string, label: string, hint: string): string {
    return `<div class="ow-set">
        <label class="checkbox_label" for="${id}"><input type="checkbox" id="${id}"><span>${esc(label)}</span></label>
        <small class="ow-hint">${esc(hint)}</small>
    </div>`;
}
function selectSet(id: string, label: string, hint: string, options: string): string {
    return `<div class="ow-set">
        <label class="ow-label" for="${id}">${esc(label)}</label>
        <small class="ow-hint">${esc(hint)}</small>
        <select id="${id}" class="text_pole">${options}</select>
    </div>`;
}
const MODE_OPTIONS = `<option value="on">on — watch, propose, write</option>
    <option value="read-only">read-only — use existing entries, write nothing</option>
    <option value="off">off — fully inactive</option>`;

function category(title: string, body: string, open: boolean): string {
    return `<div class="ow-cat${open ? '' : ' closed'}">
        <div class="ow-cat-head"><span>${esc(title)}</span><i class="fa-solid fa-chevron-down"></i></div>
        <div class="ow-cat-body">${body}</div>
    </div>`;
}

function html(): string {
    return `<style>${DRAWER_CSS}</style><div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>OpenWorld Agent</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
            ${selectSet('ow_profile', 'Extraction profile',
                'Connection profile used for extraction, compaction, revision, and merge advice. Pick a fast, cheap model — every call is small and structured.', '')}

            ${category('This chat', `
                ${selectSet('ow_chat_mode', 'Mode',
                    'What OpenWorld may do in the current chat. Read-only keeps existing lorebook entries active but writes nothing new.', MODE_OPTIONS)}
                <div id="ow_chat_world" class="ow-status"></div>
                <div class="ow-actions">
                    <div class="menu_button" id="ow_btn_inbox" title="Review pending proposals">📥 Inbox</div>
                    <div class="menu_button" id="ow_btn_extract" title="Scan and extract now, ignoring the trigger threshold">🌐 Extract</div>
                    <div class="menu_button" id="ow_btn_backfill" title="Extract the whole history — shows a cost estimate first">⏪ Backfill</div>
                    <div class="menu_button" id="ow_btn_compact" title="Offer compaction for oversized entries">⇣ Compact</div>
                </div>`, true)}

            ${category('Extraction', `
                ${checkSet('ow_autoExtract', 'Auto-extract new messages',
                    'Watch the chat and extract entities from new narrator messages automatically. The 🌐 badge under each message shows what was found.')}
                ${checkSet('ow_includeUser', 'Include user messages',
                    'Also extract from your own messages. Off by default — the narrator usually echoes anything that matters.')}
                ${numSet('ow_minChars', 'Minimum message length',
                    'Messages shorter than this many characters are skipped as too thin to contain durable entities.')}
                ${numSet('ow_lag', 'Lag',
                    'Wait until this many newer messages exist before extracting one — lets swipes and edits settle first.')}
                ${numSet('ow_maxLookback', 'Maximum lookback',
                    'How many recent messages the automatic scan may reach back over. Anything deeper needs an explicit Backfill. 0 = unbounded.')}
                ${numSet('ow_triggerThreshold', 'Trigger threshold',
                    'Wait until this many messages need extraction before running — fewer, burstier background calls.')}`, false)}

            ${category('Candidacy', `
                ${numSet('ow_minEvidence', 'Minimum evidence',
                    'An entity must appear in this many different messages before it is proposed for the lorebook.')}
                ${checkSet('ow_centralAtOne', 'Central promotes at one mention',
                    'Entities the extractor marks central — named, active, clearly built to recur — skip the evidence minimum.')}
                ${numSet('ow_rejectCooldown', 'Reject cooldown',
                    'After you reject a proposal, the entity may be proposed again once it earns this many further mentions.')}
                ${numSet('ow_maxInbox', 'Maximum pending proposals',
                    'Cap on the inbox. When full, lower-priority proposals wait; identity questions always surface first.')}`, false)}

            ${category('Backfill', `
                ${numSet('ow_packSize', 'Messages per request',
                    'Backfill packs several messages into one request to cut cost. Live extraction always sends one at a time.')}
                ${numSet('ow_bfParallel', 'Parallel requests',
                    'How many backfill requests run at once. Raise for speed, lower for rate-limited APIs.')}`, false)}

            ${category('Compaction', `
                ${numSet('ow_tokenThreshold', 'Flag entries over',
                    'Entries above this size (rough token estimate) are offered for compaction when you run ⇣ Compact.')}
                ${numSet('ow_maxPerRun', 'Entries per run',
                    'At most this many entries are compacted per run — each costs one model call.')}`, false)}

            ${category('General', `
                ${selectSet('ow_enableInNewChats', 'New chats start',
                    'The mode a chat gets the first time OpenWorld sees it. Existing chats keep whatever you set them to.', MODE_OPTIONS)}
                ${checkSet('ow_debugMode', 'Debug logging',
                    'Verbose OpenWorld logging in the browser console. The /ow-journal decision log is always on regardless.')}`, false)}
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

    // Collapsible category sections (Moonlit's pattern).
    for (const head of root.querySelectorAll('.ow-cat-head')) {
        head.addEventListener('click', () => head.parentElement?.classList.toggle('closed'));
    }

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
