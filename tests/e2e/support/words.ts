import { randomUUID } from 'node:crypto';

/**
 * A word nobody else looks up in this run: lowercase Latin letters only, so it
 * is a lookup candidate. The fake provider answers it with a "[fake] <word>"
 * placeholder analysis (pos phrase).
 */
export function uniqueWord(): string {
  return `zz${Array.from(randomUUID().replaceAll('-', '').slice(0, 12), char => String.fromCharCode(97 + (Number.parseInt(char, 16) % 26))).join('')}`;
}

/** Start of the next UTC quota day, as the API formats it. */
export function nextUtcMidnight(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}
