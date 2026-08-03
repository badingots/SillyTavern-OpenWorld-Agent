import { getBinding } from './binding.js';
import { approveProposal, blacklistEntity, loadCompactDiffs, rejectProposal, revertProposal } from './inboxops.js';
import type { Journal } from './journal.js';
import { loadLedger } from './ledger.js';
import * as st from './st.js';
import type { Ledger, Proposal, ProposalPayload } from './types.js';

/**
 * The inbox (§5 Stage 3), M2 shape: an ST popup with two zones — needs
 * decision, and recently applied (with per-item revert). Edit-before-approve
 * arrives later; the native WI editor plus external-edit capture covers edits
 * meanwhile.
 */

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The §11 visible diff: exact-line set difference, bounded per side. */
function compactDiff(oldLines: string[], newLines: string[], cap = 5): string {
    const oldSet = new Set(oldLines);
    const newSet = new Set(newLines);
    const removed = oldLines.filter((l) => !newSet.has(l));
    const added = newLines.filter((l) => !oldSet.has(l));
    const side = (lines: string[], sign: string, color: string): string => {
        const shown = lines.slice(0, cap).map((l) => `<div style="color:${color}">${sign} ${esc(l)}</div>`).join('');
        const more = lines.length > cap ? `<div style="opacity:.5">… ${sign}${lines.length - cap} more</div>` : '';
        return shown + more;
    };
    return `<div style="font-size:.8em; font-family:monospace; margin:4px 0">
        <div style="opacity:.7">chronicle: ${oldLines.length} → ${newLines.length} lines</div>
        ${side(removed, '−', 'var(--warning,#c66)')}${side(added, '+', 'var(--okGreen,#6a6)')}
    </div>`;
}

function proposalCard(ledger: Ledger, p: Proposal, zone: 'pending' | 'recent', diffs: Map<string, string[]>): string {
    const entity = ledger.registry[p.entityId];
    const isMerge = p.kind === 'merge';
    const isCompact = p.kind === 'compact';
    const isRevise = p.kind === 'revise';
    // Merge labels already read "Loser → Survivor" — that IS the headline.
    const name = isMerge ? p.payload.label : (entity?.canonical ?? p.payload.label);
    const oldLines = diffs.get(p.pid);
    const body = (isCompact || isRevise) && oldLines
        ? compactDiff(oldLines, p.payload.chronicle)
        : (() => {
            const chronicle = p.payload.chronicle.slice(0, 2).map((l) => `<div style="opacity:.75">· ${esc(l)}</div>`).join('');
            const more = p.payload.chronicle.length > 2 ? `<div style="opacity:.5">… +${p.payload.chronicle.length - 2} more</div>` : '';
            return `<div style="font-size:.85em; margin:4px 0">${chronicle}${more}</div>`;
        })();
    const buttons = zone === 'pending'
        ? isMerge
            ? `<button class="menu_button" data-ow="approve" data-pid="${p.pid}">⇥ Merge</button>
               <button class="menu_button" data-ow="reject" data-pid="${p.pid}" title="These are different entities — never ask again">✗ Keep separate</button>`
            : isCompact || isRevise
                ? `<button class="menu_button" data-ow="approve" data-pid="${p.pid}">${isCompact ? '⇣ Compact' : '✓ Apply revision'}</button>
                   <button class="menu_button" data-ow="reject" data-pid="${p.pid}">${isCompact ? '✗ Keep as is' : '✗ Discard'}</button>`
                : `<button class="menu_button" data-ow="approve" data-pid="${p.pid}">✓ Approve</button>
                   <button class="menu_button" data-ow="edit" data-pid="${p.pid}" title="Edit before approving">✎ Edit</button>
                   <button class="menu_button" data-ow="reject" data-pid="${p.pid}">✗ Reject</button>
                   <button class="menu_button" data-ow="blacklist" data-pid="${p.pid}" title="Never propose this entity again">🚫 Never</button>`
        : (p.status === 'approved' || p.status === 'auto-approved') && !isMerge
            ? `<button class="menu_button" data-ow="revert" data-pid="${p.pid}">↩ Revert</button>`
            : '';
    const statusTag = zone === 'recent' ? ` <small style="opacity:.6">[${p.status}]</small>` : '';
    const keysLine = p.payload.keys.length ? `<div style="font-size:.85em; margin:4px 0">keys: ${esc(p.payload.keys.join(', '))}</div>` : '';
    return `<div style="border:1px solid var(--SmartThemeBorderColor,#444); border-radius:6px; padding:8px 10px; margin:6px 0">
        <div><b>${esc(name)}</b> <small>[${p.payload.kind}] ${p.kind}${statusTag} · evidence: ${p.evidence.length} msg(s)</small></div>
        ${keysLine}
        ${Object.entries(p.payload.core).map(([k, v]) => `<div style="font-size:.85em">${esc(k)}: ${esc(v)}</div>`).join('')}
        ${body}
        <div style="display:flex; gap:6px; margin-top:6px">${buttons}</div>
    </div>`;
}

function render(ledger: Ledger, diffs: Map<string, string[]>): string {
    const pending = ledger.inbox.filter((p) => p.status === 'pending');
    const recent = ledger.inbox
        .filter((p) => p.status !== 'pending')
        .sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0))
        .slice(0, 10);
    // No height cap here: the popup body owns scrolling (allowVerticalScrolling),
    // so the list fills the dialog instead of leaving dead space above Close.
    return `<div style="text-align:left">
        <h3>OpenWorld Inbox — ${esc(ledger.displayName)}</h3>
        <h4>Needs decision (${pending.length})</h4>
        ${pending.map((p) => proposalCard(ledger, p, 'pending', diffs)).join('') || '<p style="opacity:.6">Nothing pending. Chat a while, or /ow-extract then /ow-candidacy.</p>'}
        <h4>Recently decided</h4>
        ${recent.map((p) => proposalCard(ledger, p, 'recent', diffs)).join('') || '<p style="opacity:.6">No history yet.</p>'}
    </div>`;
}

/** Edit-before-approve (UX pass): swap the card body for a small form. */
function showEditForm(card: HTMLElement, p: Proposal): void {
    if (card.querySelector('.ow-edit-form')) return;
    const roleValue = p.payload.core['Role'] ?? '';
    const form = document.createElement('div');
    form.className = 'ow-edit-form';
    form.innerHTML = `
        <div style="display:grid; gap:4px; margin:6px 0; font-size:.9em">
            <label>Name <input class="text_pole" data-owf="label" value="${esc(p.payload.label)}"></label>
            <label>Keys (comma-separated) <input class="text_pole" data-owf="keys" value="${esc(p.payload.keys.join(', '))}"></label>
            <label>Role <input class="text_pole" data-owf="role" value="${esc(roleValue)}"></label>
            <label>Chronicle (one fact per line)
                <textarea class="text_pole" data-owf="chronicle" rows="6">${esc(p.payload.chronicle.join('\n'))}</textarea>
            </label>
            <div style="display:flex; gap:6px">
                <button class="menu_button" data-ow="editsave" data-pid="${p.pid}">✓ Save &amp; approve</button>
                <button class="menu_button" data-ow="editcancel" data-pid="${p.pid}">Cancel</button>
            </div>
        </div>`;
    card.appendChild(form);
}

/** Read the form back into a decidedPayload — untouched fields carry over. */
function collectEditForm(card: HTMLElement, p: Proposal): ProposalPayload {
    const get = (name: string): string => (card.querySelector(`[data-owf="${name}"]`) as HTMLInputElement | HTMLTextAreaElement)?.value ?? '';
    const core = { ...p.payload.core };
    const role = get('role').trim();
    if (role) core['Role'] = role;
    else delete core['Role'];
    return {
        ...p.payload,
        label: get('label').trim() || p.payload.label,
        keys: get('keys').split(',').map((k) => k.trim()).filter(Boolean).slice(0, 6),
        core,
        chronicle: get('chronicle').split('\n').map((l) => l.trim()).filter(Boolean),
    };
}

export async function openInbox(journal: Journal): Promise<string> {
    const binding = getBinding();
    const ledger = binding?.worldId ? await loadLedger(binding.worldId) : null;
    if (!ledger) return 'No world bound to this chat yet — nothing to review.';

    const container = document.createElement('div');
    container.innerHTML = render(ledger, await loadCompactDiffs(ledger));

    let current: Ledger = ledger;
    container.addEventListener('click', (ev) => {
        const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-ow]');
        if (!btn) return;
        ev.preventDefault();
        const pid = btn.dataset.pid!;
        const action = btn.dataset.ow!;
        const card = btn.closest<HTMLElement>('div[style*="border"]');

        // Form toggles are local UI — no ledger op, no reload.
        if (action === 'edit' || action === 'editcancel') {
            const proposal = current.inbox.find((p) => p.pid === pid);
            if (action === 'edit' && card && proposal) showEditForm(card, proposal);
            if (action === 'editcancel') card?.querySelector('.ow-edit-form')?.remove();
            return;
        }

        btn.setAttribute('disabled', 'true');
        void (async () => {
            // Re-load per action so concurrent runs can't clobber (rev guards the rest).
            const fresh = binding?.worldId ? await loadLedger(binding.worldId) : null;
            if (!fresh) return;
            let result;
            if (action === 'editsave') {
                const proposal = fresh.inbox.find((p) => p.pid === pid);
                if (!proposal || !card) return;
                result = await approveProposal(fresh, pid, journal, collectEditForm(card, proposal));
            } else {
                const op = action === 'approve' ? approveProposal
                    : action === 'reject' ? rejectProposal
                    : action === 'blacklist' ? blacklistEntity
                    : revertProposal;
                result = await op(fresh, pid, journal);
            }
            st.toast(result.ok ? 'success' : 'error', result.message);
            const reloaded = binding?.worldId ? await loadLedger(binding.worldId) : null;
            if (reloaded) {
                current = reloaded;
                container.innerHTML = render(reloaded, await loadCompactDiffs(reloaded));
            }
        })();
    });

    const c = st.ctx();
    void c.callGenericPopup(container, c.POPUP_TYPE?.TEXT ?? 1, '', { wide: true, large: true, allowVerticalScrolling: true, okButton: 'Close' });
    journal.record('inbox_opened', { pending: ledger.inbox.filter((p) => p.status === 'pending').length });
    return 'inbox opened';
}
