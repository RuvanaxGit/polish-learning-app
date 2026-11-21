import { MAX_QUERY_LENGTH, normalize } from '../../../shared/text';
import type { NormalizedText } from '../../../shared/text';

export type QueryCheck
  = | Readonly<{ kind: 'invalid' }>
    | Readonly<{ kind: 'not_a_candidate'; query: NormalizedText }>
    | Readonly<{ kind: 'candidate'; query: NormalizedText }>;

const LATIN_LETTER = /\p{Script=Latin}/u;

/**
 * Normalizes and classifies a search query (plan 4.1 steps 2-3, US-03).
 * - invalid: empty or longer than MAX_QUERY_LENGTH code points after
 *   normalization (a 400, before any LLM work);
 * - not a candidate: no Latin letter at all (digits, punctuation, Cyrillic,
 *   ...), answered with "no result" and no LLM call or usage row;
 * - otherwise a candidate for analysis.
 */
export function checkQuery(raw: string): QueryCheck {
  const query = normalize(raw);
  if (query.length === 0 || query.length > MAX_QUERY_LENGTH) {
    return { kind: 'invalid' };
  }
  if (!LATIN_LETTER.test(query.display)) {
    return { kind: 'not_a_candidate', query };
  }
  return { kind: 'candidate', query };
}
