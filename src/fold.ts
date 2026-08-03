import { newFacts } from './jaccard.js';
import type { Ledger, ProposalPayload } from './types.js';

/**
 * The content model, stated in §5 Stage 4: an entity's entry content is a fold
 * over its DECIDED proposals in decision order. decidedPayload wins where the
 * user edited before approving. Everything else — commit, revert, rebuild — is
 * this fold plus a write.
 */
export function foldEntity(ledger: Ledger, entityId: string): ProposalPayload | null {
    const decided = ledger.inbox
        .filter((p) => p.entityId === entityId && (p.status === 'approved' || p.status === 'auto-approved'))
        .sort((a, b) => (a.decidedAt ?? 0) - (b.decidedAt ?? 0));

    let base: ProposalPayload | null = null;
    for (const proposal of decided) {
        const payload = proposal.decidedPayload ?? proposal.payload;
        switch (proposal.kind) {
            case 'create':
                base = structuredClone(payload);
                break;
            case 'update': {
                if (!base) { base = structuredClone(payload); break; }
                // Chronicle appends with line-level dedup (§11).
                const fresh = newFacts(payload.chronicle, base.chronicle);
                base.chronicle.push(...fresh);
                // Core: targeted field sets win; absent keys untouched.
                for (const [field, value] of Object.entries(payload.core)) base.core[field] = value;
                if (payload.keys.length) {
                    const seen = new Set(base.keys.map((k) => k.toLowerCase()));
                    for (const key of payload.keys) {
                        if (!seen.has(key.toLowerCase()) && base.keys.length < 6) {
                            base.keys.push(key);
                            seen.add(key.toLowerCase());
                        }
                    }
                }
                break;
            }
            case 'compact':
                // Compact replaces the chronicle wholesale (§11); core is protected.
                if (base) base.chronicle = [...payload.chronicle];
                break;
            case 'external-edit':
            case 'revise':
                // Captured user edit / approved LLM revision: replaces content
                // wholesale (§5 Stage 4; M7). The payload carries the entry's
                // keys at proposal time so a wholesale fold can't wipe them.
                base = structuredClone(payload);
                break;
            case 'merge':
                // Structural, not content: apply re-points the loser's decided
                // proposals at the survivor, so the fold absorbs them by itself.
                break;
        }
    }
    return base;
}
