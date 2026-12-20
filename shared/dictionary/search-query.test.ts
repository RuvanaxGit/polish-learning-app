import { describe, expect, it } from 'vitest';
import { LOOKUP_QUERY_MAX_CODE_POINTS } from '../contracts/dictionary-api';
import { prepareSearchQuery } from './search-query';

describe('prepareSearchQuery', () => {
  it('trims, collapses whitespace, and keeps casing and diacritics', () => {
    expect(prepareSearchQuery('  Dzień \t  dobry ')).toEqual({ ok: true, query: 'Dzień dobry' });
    expect(prepareSearchQuery('żółw')).toEqual({ ok: true, query: 'żółw' });
  });

  it('normalizes to NFC', () => {
    expect(prepareSearchQuery('żółw')).toEqual({ ok: true, query: 'żółw' });
  });

  it('rejects empty input and input over the limit in code points', () => {
    expect(prepareSearchQuery('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(prepareSearchQuery('ż'.repeat(LOOKUP_QUERY_MAX_CODE_POINTS))).toMatchObject({ ok: true });
    expect(prepareSearchQuery('ż'.repeat(LOOKUP_QUERY_MAX_CODE_POINTS + 1))).toEqual({ ok: false, reason: 'too_long' });
    expect(prepareSearchQuery('😀'.repeat(LOOKUP_QUERY_MAX_CODE_POINTS))).toMatchObject({ ok: true });
  });
});
