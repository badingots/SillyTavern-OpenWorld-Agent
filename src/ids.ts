/** Small opaque IDs. Not cryptographic; collision odds are negligible at our scale. */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function randomId(len = 8): string {
    const bytes = new Uint8Array(len);
    globalThis.crypto.getRandomValues(bytes);
    let out = '';
    for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
    return out;
}

export const entityId = (): string => `e_${randomId()}`;
export const proposalId = (): string => `p_${Date.now().toString(36)}_${randomId(4)}`;
export const worldId = (): string => `w_${randomId()}`;
export const msgId = (): string => `m_${randomId()}`;

/** Display slug from a name — never used as a key (§4.2). */
export function slugify(name: string): string {
    return name
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'unnamed';
}
