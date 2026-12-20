import { describe, expect, it } from 'vitest';
import {
  detailsRequestSchema,
  detailsResponseSchema,
  LOOKUP_QUERY_MAX_LENGTH,
  lookupRequestSchema,
  lookupResponseSchema,
  REPORT_REASON_MAX_LENGTH,
  REPORT_TARGET_ID_MAX_LENGTH,
  reportRequestSchema,
  reportResponseSchema,
} from './dictionary-api';
import { llmUsageResponseSchema } from './llm-usage';

const LEXEME_ID = '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c5d';
const FORM_ID = '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c5e';
const tags = { verbForm: null, case: 'gen', number: 'sg', gender: 'm2', person: null, tense: null, mood: null, degree: null };

describe('lookupRequestSchema', () => {
  it('accepts up to the transport limit, including an empty string (the module rejects it with the same path)', () => {
    expect(lookupRequestSchema.safeParse({ q: 'psa' }).success).toBe(true);
    expect(lookupRequestSchema.safeParse({ q: '' }).success).toBe(true);
    expect(lookupRequestSchema.safeParse({ q: 'a'.repeat(LOOKUP_QUERY_MAX_LENGTH) }).success).toBe(true);
  });

  it('rejects longer input, other types, and extra keys', () => {
    expect(lookupRequestSchema.safeParse({ q: 'a'.repeat(LOOKUP_QUERY_MAX_LENGTH + 1) }).success).toBe(false);
    expect(lookupRequestSchema.safeParse({ q: 42 }).success).toBe(false);
    expect(lookupRequestSchema.safeParse({}).success).toBe(false);
    expect(lookupRequestSchema.safeParse({ q: 'psa', translationLanguage: 'en' }).success).toBe(false);
    expect(lookupRequestSchema.safeParse({ q: 'psa', userId: LEXEME_ID }).success).toBe(false);
  });
});

describe('lookupResponseSchema', () => {
  const analysis = {
    rank: 0, wordFormId: FORM_ID, form: 'psa', tags, isLemma: false,
    lexeme: { id: LEXEME_ID, lemma: 'pies', pos: 'noun', discriminator: 'm2' },
    translation: { text: 'собака', language: 'ru' },
  };
  const ok = {
    status: 'ok', query: { input: ' psa ', normalized: 'psa' }, isPolish: true, suggestion: null,
    translationLanguage: 'ru', source: 'ai', analyses: [analysis], translationsUnavailable: null,
  };

  it('accepts a full result and a partial one (null translation + translationsUnavailable)', () => {
    expect(lookupResponseSchema.safeParse(ok).success).toBe(true);
    const partial = { ...ok, analyses: [{ ...analysis, translation: null }], translationsUnavailable: { code: 'quota_exceeded', resetsAt: '2026-11-22T00:00:00.000Z' } };
    expect(lookupResponseSchema.safeParse(partial).success).toBe(true);
    expect(lookupResponseSchema.safeParse({ ...partial, translationsUnavailable: { code: 'llm_unavailable' } }).success).toBe(true);
  });

  it('rejects leaked internal fields', () => {
    expect(lookupResponseSchema.safeParse({ ...ok, analyses: [{ ...analysis, lexeme: { ...analysis.lexeme, lemmaKey: 'pies' } }] }).success).toBe(false);
    expect(lookupResponseSchema.safeParse({ ...ok, analyses: [{ ...analysis, translationRevision: 0 }] }).success).toBe(false);
    expect(lookupResponseSchema.safeParse({ ...ok, cacheId: LEXEME_ID }).success).toBe(false);
    expect(lookupResponseSchema.safeParse({ ...ok, translationsUnavailable: { code: 'llm_failed', kind: 'timeout' } }).success).toBe(false);
  });
});

describe('detailsRequestSchema', () => {
  it('requires a uuid and nothing else', () => {
    expect(detailsRequestSchema.safeParse({ lexemeId: LEXEME_ID }).success).toBe(true);
    expect(detailsRequestSchema.safeParse({ lexemeId: 'pies' }).success).toBe(false);
    expect(detailsRequestSchema.safeParse({ lexemeId: LEXEME_ID, language: 'en' }).success).toBe(false);
    expect(detailsRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('detailsResponseSchema', () => {
  const common = { lexeme: { id: LEXEME_ID, lemma: 'pies', pos: 'noun', discriminator: 'm2' }, language: 'ru', source: 'ai', detailsId: FORM_ID };

  it('accepts a refused entry without details, and rejects details on it', () => {
    expect(detailsResponseSchema.safeParse({ status: 'no_details', ...common }).success).toBe(true);
    expect(detailsResponseSchema.safeParse({ status: 'ok', ...common }).success).toBe(false);
  });
});

describe('reportRequestSchema', () => {
  const base = { targetType: 'lexeme', targetId: LEXEME_ID };

  it('accepts every target type, with an optional or null reason', () => {
    for (const targetType of ['lexeme', 'word_form', 'translation', 'details']) {
      expect(reportRequestSchema.safeParse({ ...base, targetType }).success).toBe(true);
    }
    expect(reportRequestSchema.safeParse({ ...base, reason: null }).success).toBe(true);
    expect(reportRequestSchema.safeParse({ ...base, reason: 'Wrong gender' }).success).toBe(true);
  });

  it('limits the reason to 500 code points (astral characters count once)', () => {
    expect(reportRequestSchema.safeParse({ ...base, reason: 'x'.repeat(REPORT_REASON_MAX_LENGTH) }).success).toBe(true);
    expect(reportRequestSchema.safeParse({ ...base, reason: '😀'.repeat(REPORT_REASON_MAX_LENGTH) }).success).toBe(true);
    const tooLong = reportRequestSchema.safeParse({ ...base, reason: 'x'.repeat(REPORT_REASON_MAX_LENGTH + 1) });
    expect(tooLong.success).toBe(false);
    expect(tooLong.error?.issues.map(issue => issue.path.join('.'))).toEqual(['reason']);
  });

  it('rejects unknown types, empty or long ids, and extra keys (no user id from the client)', () => {
    expect(reportRequestSchema.safeParse({ ...base, targetType: 'user' }).success).toBe(false);
    expect(reportRequestSchema.safeParse({ ...base, targetId: '' }).success).toBe(false);
    expect(reportRequestSchema.safeParse({ ...base, targetId: 'x'.repeat(REPORT_TARGET_ID_MAX_LENGTH + 1) }).success).toBe(false);
    expect(reportRequestSchema.safeParse({ ...base, userId: LEXEME_ID }).success).toBe(false);
  });

  it('answers with an id only', () => {
    expect(reportResponseSchema.safeParse({ id: LEXEME_ID }).success).toBe(true);
    expect(reportResponseSchema.safeParse({ id: LEXEME_ID, userId: FORM_ID }).success).toBe(false);
  });
});

describe('llmUsageResponseSchema', () => {
  const usage = {
    day: '2026-11-21', resetsAt: '2026-11-22T00:00:00.000Z', available: true,
    lookups: { used: 3, limit: 30, available: true }, details: { used: 0, limit: 10, available: true }, tokens: { used: 5_000, limit: 50_000 },
  };

  it('accepts the summary and rejects global budget fields', () => {
    expect(llmUsageResponseSchema.safeParse(usage).success).toBe(true);
    expect(llmUsageResponseSchema.safeParse({ ...usage, budget: { dayCostMicroUsd: 1 } }).success).toBe(false);
    expect(llmUsageResponseSchema.safeParse({ ...usage, day: '2026-11-21T00:00:00Z' }).success).toBe(false);
  });
});
