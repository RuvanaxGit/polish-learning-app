import { LOOKUP_QUERY_MAX_CODE_POINTS } from '../contracts/dictionary-api';

export type PreparedSearchQuery
  = | Readonly<{ ok: true; query: string }>
    | Readonly<{ ok: false; reason: 'empty' | 'too_long' }>;

/**
 * Client-side check of a search query before it is sent (PRD US-03: longer
 * input is rejected before any LLM call). Same display normalization as the
 * server (NFC, trim, collapse whitespace; casing kept), so the URL holds what
 * the server will search for. The server re-checks; this only saves a request.
 */
export function prepareSearchQuery(raw: string): PreparedSearchQuery {
  const query = raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (query === '') {
    return { ok: false, reason: 'empty' };
  }
  if ([...query].length > LOOKUP_QUERY_MAX_CODE_POINTS) {
    return { ok: false, reason: 'too_long' };
  }
  return { ok: true, query };
}
