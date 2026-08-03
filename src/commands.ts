import { syncBookActivation } from './activation.js';
import { startBackfill } from './backfill.js';
import { getBinding, getMode, setMode, ensureWorldForWrite } from './binding.js';
import { writeEntry } from './books.js';
import { runCompaction } from './compact.js';
import { runScan } from './events.js';
import { runRevise } from './revise.js';
import { runTieBreak } from './tiebreak.js';
import { proposalId } from './ids.js';
import { openInbox } from './inbox-ui.js';
import { runCandidacyPipeline } from './pipeline.js';
import type { Journal } from './journal.js';
import { loadLedger, saveLedger } from './ledger.js';
import type { ExtractionQueue } from './queue.js';
import { createEntity, findByName, recordProjection } from './registry.js';
import { setDebugLogging } from './logger.js';
import { getSettings, saveSettings } from './settings.js';
import * as st from './st.js';
import type { ChatMode, EntityKind, Proposal, ProposalPayload } from './types.js';

const MODES: ChatMode[] = ['on', 'read-only', 'off'];
const KINDS: EntityKind[] = ['character', 'location', 'item', 'faction', 'event'];

export function registerCommands(journal: Journal, queue: ExtractionQueue): void {
    st.registerCommand({
        name: 'ow-profile',
        help: 'OpenWorld: get or set the connection profile used for extraction. Bare invocation lists profiles.',
        unnamedDescription: 'profile name or id',
        callback: (_named, text) => {
            const settings = getSettings();
            const arg = text.trim();
            if (!arg) {
                const current = settings.extraction.profileId;
                const lines = st.connectionProfiles().map((p) =>
                    `${p.id === current ? '→ ' : '  '}${p.name ?? p.id}`,
                );
                const out = lines.length ? `Extraction profile:\n${lines.join('\n')}` : 'No connection profiles exist — create one in Connection Manager.';
                st.echoSystem(out);
                return out;
            }
            const profile = st.findProfile(arg);
            if (!profile) {
                st.echoSystem(`No connection profile matching "${arg}".`);
                return 'not found';
            }
            settings.extraction.profileId = profile.id;
            saveSettings();
            journal.record('profile_set', { profile: profile.name ?? profile.id });
            st.toast('success', `Extraction profile: ${profile.name ?? profile.id}`);
            return profile.id;
        },
    });

    st.registerCommand({
        name: 'ow-extract',
        help: 'OpenWorld: run an extraction scan now (ignores the trigger threshold; still respects mode and inclusion criteria).',
        callback: async () => {
            const result = await runScan(journal, queue, { manual: true });
            st.echoSystem(`Extraction: ${result}`);
            return result;
        },
    });

    st.registerCommand({
        name: 'ow-backfill',
        help: 'OpenWorld: extract the whole chat history (unbounded lookback, packed requests). Shows an estimate first; /ow-stop ends it early and keeps what’s done.',
        callback: async () => {
            const result = await startBackfill(journal, queue);
            st.echoSystem(`Backfill: ${result}`);
            return result;
        },
    });

    st.registerCommand({
        name: 'ow-stop',
        help: 'OpenWorld: stop queued extractions (in-flight calls finish; a running backfill ends with what it has).',
        callback: () => {
            const dropped = queue.stop();
            journal.record('queue_stopped', { dropped });
            st.toast('info', `Dropped ${dropped} queued extraction(s).`);
            return String(dropped);
        },
    });

    st.registerCommand({
        name: 'ow-revise',
        help: 'OpenWorld: revise a promoted entry with an instruction (M7). Example: /ow-revise name="Merle Foss" tighten the Role to one clause. Files a diff for approval.',
        namedArgs: [{ name: 'name', description: 'promoted entity to revise', isRequired: true }],
        unnamedDescription: 'the revision instruction',
        unnamedRequired: true,
        callback: async (named, text) => {
            const result = await runRevise(String(named.name ?? ''), text, journal);
            st.echoSystem(`Revise: ${result}`);
            return result;
        },
    });

    st.registerCommand({
        name: 'ow-advise',
        help: 'OpenWorld: ask the model to judge all pending merge proposals in one call (M7). Annotates the cards; never decides.',
        callback: async () => {
            const result = await runTieBreak(journal);
            st.echoSystem(`Advise: ${result}`);
            return result;
        },
    });

    st.registerCommand({
        name: 'ow-compact',
        help: 'OpenWorld: find bloated entries (§11) and file compact proposals with diffs into the inbox. Costs one LLM call per flagged entry.',
        callback: async () => {
            const result = await runCompaction(journal);
            st.echoSystem(`Compaction: ${result}`);
            return result;
        },
    });

    st.registerCommand({
        name: 'ow-inbox',
        help: 'OpenWorld: open the proposal inbox for this chat’s world.',
        callback: async () => await openInbox(journal),
    });

    st.registerCommand({
        name: 'ow-candidacy',
        help: 'OpenWorld: run the candidacy reducer now (observations → proposals).',
        callback: async () => {
            const result = await runCandidacyPipeline(journal, { manual: true });
            st.echoSystem(`Candidacy: ${result}`);
            return result;
        },
    });

    st.registerCommand({
        name: 'ow-why',
        help: 'OpenWorld: explain why an entity is or is not being proposed — replays the candidacy rules with a trace (§13.7).',
        unnamedDescription: 'entity name (or part of one)',
        unnamedRequired: true,
        callback: async (_named, text) => {
            const name = text.trim();
            if (!name) return 'name required';
            const result = await runCandidacyPipeline(journal, { explainName: name });
            st.echoSystem(`Why "${name}":\n${result}`);
            return result;
        },
    });

    st.registerCommand({
        name: 'ow-auto',
        help: 'OpenWorld: toggle automatic extraction on new messages.',
        callback: () => {
            const settings = getSettings();
            settings.extraction.autoExtract = !settings.extraction.autoExtract;
            saveSettings();
            journal.record('auto_extract_toggled', { on: settings.extraction.autoExtract });
            st.toast('info', `Auto-extract: ${settings.extraction.autoExtract}`);
            return String(settings.extraction.autoExtract);
        },
    });
    st.registerCommand({
        name: 'ow-status',
        help: 'OpenWorld: show binding, world, and mode for the current chat.',
        callback: async () => {
            const binding = getBinding();
            const settings = getSettings();
            if (!binding?.worldId) {
                const text = `Unbound chat. Mode policy for new chats: ${settings.enableInNewChats}. A world is minted on first write.`;
                st.echoSystem(text);
                return text;
            }
            const index = settings.worlds[binding.worldId];
            const ledger = await loadLedger(binding.worldId);
            if (!index || !ledger) {
                const text = `⚠ Dangling binding: world "${binding.worldId}" has no ledger. Re-bind or import (§13.4). Nothing will be written.`;
                st.echoSystem(text);
                return text;
            }
            const entities = Object.values(ledger.registry).filter((e) => e.state !== 'merged');
            const text = [
                `World: ${index.displayName} (${binding.worldId}) · prefix "${index.prefix}" · rev ${ledger.rev}`,
                `Mode: ${binding.mode}`,
                `Registry: ${entities.length} entities (${entities.filter((e) => e.state === 'promoted').length} promoted) · inbox: ${ledger.inbox.length}`,
                ...(st.cardHintVersion() ? [`Cooperative card: hint grammar v${st.cardHintVersion()}`] : []),
            ].join('\n');
            st.echoSystem(text);
            return text;
        },
    });

    st.registerCommand({
        name: 'ow-mode',
        help: 'OpenWorld: get or set the per-chat mode (on | read-only | off). Bare invocation cycles.',
        unnamedDescription: 'on | read-only | off (omit to cycle)',
        callback: async (_named, text) => {
            const current = getMode();
            let next: ChatMode;
            const arg = text.trim().toLowerCase();
            if (arg) {
                if (!MODES.includes(arg as ChatMode)) return `Invalid mode "${arg}". Use: ${MODES.join(' | ')}`;
                next = arg as ChatMode;
            } else {
                next = MODES[(MODES.indexOf(current) + 1) % MODES.length]!;
            }
            setMode(next);
            journal.record('mode_changed', { from: current, to: next });
            await syncBookActivation(journal);
            st.toast('success', `Mode: ${next}`);
            return next;
        },
    });

    st.registerCommand({
        name: 'ow-journal',
        help: 'OpenWorld: print the last N decision-journal events (default 20).',
        unnamedDescription: 'number of events',
        callback: (_named, arg) => {
            const n = Math.max(1, Math.min(500, parseInt(arg, 10) || 20));
            const lines = journal.tail(n).map((e) =>
                `#${e.seq} ${new Date(e.at).toLocaleTimeString()} ${e.event} ${JSON.stringify(e.data)}`,
            );
            const text = lines.join('\n') || '(journal empty)';
            st.echoSystem(text);
            return text;
        },
    });

    st.registerCommand({
        name: 'ow-dump',
        help: 'OpenWorld: dump diagnostics as JSON (settings, ledger, journal). Prose is not included at M0.',
        callback: async () => {
            const settings = getSettings();
            const binding = getBinding();
            const ledger = binding?.worldId ? await loadLedger(binding.worldId) : null;
            const dump = {
                extension: 'SillyTavern-OpenWorld-Agent',
                at: new Date().toISOString(),
                settings,
                binding,
                ledger,
                journal: journal.all(),
            };
            const text = JSON.stringify(dump, null, 2);
            console.log('[OpenWorld] dump:\n' + text);
            st.echoSystem(`Dump written to browser console (${text.length} chars). Pipe to a variable or copy from console.`);
            return text;
        },
    });

    st.registerCommand({
        name: 'ow-add',
        help: 'OpenWorld: manually add an entity and write its lorebook entry (the M0 write-path proof). Usage: /ow-add kind=character keys="a,b" blurb="innkeeper" name — content as unnamed text after the name is not supported at M0; core goes in via blurb.',
        namedArgs: [
            { name: 'kind', description: 'character|location|item|faction|event', isRequired: true, enumList: [...KINDS] },
            { name: 'blurb', description: 'one-phrase tag (also seeds core Role)' },
            { name: 'keys', description: 'comma-separated trigger keywords (defaults to the name)' },
        ],
        unnamedDescription: 'entity name',
        unnamedRequired: true,
        callback: async (named, text) => {
            const mode = getMode();
            if (mode !== 'on') {
                journal.record('write_blocked', { command: 'ow-add', mode });
                return `Blocked: chat mode is "${mode}" — the write path is disabled (§7.7).`;
            }

            const name = text.trim();
            if (!name) return 'Name required.';
            const kind = String(named.kind ?? '').toLowerCase() as EntityKind;
            if (!KINDS.includes(kind)) return `Invalid kind. Use: ${KINDS.join(' | ')}`;

            // First write: resolve or mint the world (§7.1).
            const ledger = await ensureWorldForWrite(loadLedger);
            if (!ledger) {
                journal.record('write_failed', { reason: 'no_ledger' });
                return '⚠ Could not resolve or mint a world (dangling binding or storage failure). See /ow-status.';
            }

            if (findByName(ledger, name)) {
                journal.record('add_skipped', { name, reason: 'exists' });
                return `"${name}" already exists in the registry.`;
            }

            const blurb = String(named.blurb ?? '').trim();
            const keys = String(named.keys ?? '').split(',').map((k) => k.trim()).filter(Boolean);
            const chatId = st.currentChatId() ?? 'unknown';

            // Ledger first (§13.2): record intent…
            const entity = createEntity(ledger, { kind, canonical: name, blurb });
            const payload: ProposalPayload = {
                kind,
                uid: null,
                label: name,
                keys: keys.length ? keys : [name],
                core: blurb ? { Role: blurb } : {},
                chronicle: [],
            };
            const proposal: Proposal = {
                pid: proposalId(),
                kind: 'create',
                entityId: entity.id,
                status: 'approved', // manual add = the human already said yes
                evidence: [],
                trigger: null,
                payload,
                decidedAt: Date.now(),
                decidedPayload: null,
            };
            ledger.inbox.push(proposal);
            const intent = await saveLedger(ledger);
            if (!intent.ok) {
                journal.record('ledger_save_failed', { stage: 'intent', conflict: intent.conflict ?? false });
                st.toast('error', 'Ledger save failed — nothing written. See §13.3.');
                return '⚠ Ledger save failed; aborted before any book write.';
            }
            journal.record('commit_intent', { pid: proposal.pid, entityId: entity.id, kind });

            // …then books.
            const prefix = getSettings().worlds[ledger.worldId]!.prefix;
            const outcome = await writeEntry(prefix, payload);
            if (!outcome.ok || outcome.uid === null) {
                journal.record('book_write_failed', { pid: proposal.pid, book: outcome.book });
                st.toast('error', `Book write failed for ${outcome.book}. Reconcile will retry (§13.2).`);
                return `⚠ Book write failed (${outcome.book}). Intent is recorded; run reconcile once implemented.`;
            }

            recordProjection(entity, kind, outcome.uid, '');
            entity.projHash = outcome.contentHash;
            const final = await saveLedger(ledger);
            if (!final.ok) {
                journal.record('ledger_save_failed', { stage: 'projection', conflict: final.conflict ?? false });
            }
            journal.record('commit_applied', {
                pid: proposal.pid, entityId: entity.id, book: outcome.book, uid: outcome.uid, createdBook: outcome.created,
            });

            await syncBookActivation(journal);
            st.toast('success', `${kind} "${name}" → ${outcome.book}::${outcome.uid}`);
            journal.record('manual_add', { name, kind, chat: chatId });
            return `Added ${kind} "${name}" as ${outcome.book}::${outcome.uid}${outcome.created ? ' (book created)' : ''}.`;
        },
    });

    st.registerCommand({
        name: 'ow-debug',
        help: 'OpenWorld: toggle debug console logging (journal is always on).',
        callback: () => {
            const settings = getSettings();
            settings.debugMode = !settings.debugMode;
            setDebugLogging(settings.debugMode); // live, not reload-later
            saveSettings();
            st.toast('info', `debugMode: ${settings.debugMode}`);
            return `debugMode: ${settings.debugMode}`;
        },
    });
}
