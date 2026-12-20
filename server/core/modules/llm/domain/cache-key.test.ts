import { describe, expect, it } from 'vitest';
import { cacheKey } from './cache-key';

const base = { feature: 'lookup', promptVersion: 'lookup-1-draft.2', model: 'gpt-6-luna', targetLanguage: 'ru', input: { key: 'psa', language: 'ru' } } as const;

describe('cacheKey', () => {
  it('is a lowercase sha256 hex string (the llm_cache CHECK format)', () => {
    expect(cacheKey(base)).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('does not depend on property order in the input', () => {
    expect(cacheKey({ ...base, input: { language: 'ru', key: 'psa' } })).toBe(cacheKey(base));
  });

  it('changes with every part', () => {
    const key = cacheKey(base);
    expect(cacheKey({ ...base, feature: 'details' })).not.toBe(key);
    expect(cacheKey({ ...base, promptVersion: 'lookup-1-draft.3' })).not.toBe(key);
    expect(cacheKey({ ...base, model: 'fake:gpt-6-luna' })).not.toBe(key);
    expect(cacheKey({ ...base, targetLanguage: 'uk' })).not.toBe(key);
    expect(cacheKey({ ...base, targetLanguage: null })).not.toBe(key);
    expect(cacheKey({ ...base, input: { key: 'psy', language: 'ru' } })).not.toBe(key);
  });

  it('cannot collide by moving text between parts (no separator joining)', () => {
    expect(cacheKey({ ...base, promptVersion: 'a|b', model: 'c' })).not.toBe(cacheKey({ ...base, promptVersion: 'a', model: 'b|c' }));
  });

  it('rejects inputs that canonical JSON cannot represent', () => {
    expect(() => cacheKey({ ...base, input: { at: new Date(0) } })).toThrow();
  });
});
