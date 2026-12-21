import { createHash } from 'node:crypto';

/**
 * A stable UUID (v5 layout, SHA-1) from its parts. Used where a redelivered message must produce the same ids:
 * derived ids make retries rewrite instead of duplicate (ADR-014, ADR-015).
 */
export function stableUuid(...parts: string[]): string {
  const h = createHash('sha1').update(parts.join('\u0000')).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
