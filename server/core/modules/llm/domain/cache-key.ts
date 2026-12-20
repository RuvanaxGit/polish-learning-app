import { createHash } from 'node:crypto';
import { canonicalJson } from '../../../shared/canonical-json';
import type { LlmFeature } from './prompt';

export type CacheKeyParts = Readonly<{
  feature: LlmFeature;
  promptVersion: string;
  model: string;
  targetLanguage: string | null;
  /** The prompt input (not the model payload), so cache-only fields such as revisions are part of the key (plan R2-1). */
  input: unknown;
}>;

/**
 * sha256 (lowercase hex) of the canonical JSON of every part (ARCHITECTURE
 * 7.6). Serializing the parts as one canonical object avoids the ambiguity of
 * joining strings with a separator. `v` lets the key format change later
 * without colliding with old keys.
 */
export function cacheKey(parts: CacheKeyParts): string {
  const material = canonicalJson({
    v: 1,
    feature: parts.feature,
    promptVersion: parts.promptVersion,
    model: parts.model,
    targetLanguage: parts.targetLanguage,
    input: parts.input,
  });
  return createHash('sha256').update(material, 'utf8').digest('hex');
}
