/** djb2-xor string hash → 8-hex. Drift detection only (projHash, observation hash). */
export function contentHash(text: string): string {
    let h = 5381;
    for (let i = 0; i < text.length; i++) {
        h = ((h << 5) + h) ^ text.charCodeAt(i);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}
