import { describe, expect, it } from 'vitest';
import { detailsSchema } from '../../shared/contracts/details';
import {
  detailsResponseSchema,
  LOOKUP_QUERY_MAX_CODE_POINTS,
  LOOKUP_QUERY_MAX_LENGTH,
  lookupRequestSchema,
  lookupResponseSchema,
  REPORT_REASON_MAX_LENGTH,
  reportTargetTypes,
} from '../../shared/contracts/dictionary-api';
import { llmUsageResponseSchema } from '../../shared/contracts/llm-usage';
import { caseSlots } from '../../shared/contracts/paradigm';
import { MAX_REPORT_REASON_LENGTH, REPORT_TARGET_TYPES } from '../core/modules/dictionary/index';
import type { LookupWordResult, StoredLexeme } from '../core/modules/dictionary/index';
import { ValidationError } from '../core/shared/errors';
import { MAX_QUERY_LENGTH } from '../core/shared/text';
import { toDetailsResponse, toLookupResponse } from './dictionary-responses';
import { toLlmUsageResponse } from './llm-usage-response';
import { parseRequest } from './parse-request';

const pies: StoredLexeme = { id: '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c5d', lemma: 'pies', lemmaKey: 'pies', pos: 'noun', discriminator: 'm2' };
const tags = { verbForm: null, case: 'gen', number: 'sg', gender: 'm2', person: null, tense: null, mood: null, degree: null } as const;
const query = { display: 'psa', key: 'psa', length: 3 };

function okResult(translation: string | null, translationsUnavailable: Extract<LookupWordResult, { status: 'ok' }>['translationsUnavailable'] = null): LookupWordResult {
  return {
    status: 'ok',
    query,
    isPolish: true,
    suggestion: null,
    analyses: [{ rank: 0, lexeme: pies, wordForm: { id: '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c5e', form: 'psa', formKey: 'psa', tags }, isLemma: false, translation }],
    translationsUnavailable,
  };
}

describe('contract constants agree with the core', () => {
  it('uses the dictionary module\'s report limits and the normalized-query limit fits the transport limit', () => {
    expect(REPORT_REASON_MAX_LENGTH).toBe(MAX_REPORT_REASON_LENGTH);
    expect([...reportTargetTypes]).toEqual([...REPORT_TARGET_TYPES]);
    expect(MAX_QUERY_LENGTH).toBeLessThanOrEqual(LOOKUP_QUERY_MAX_LENGTH);
    expect(LOOKUP_QUERY_MAX_CODE_POINTS).toBe(MAX_QUERY_LENGTH);
  });
});

describe('toLookupResponse', () => {
  it('maps analyses with translations and passes the contract', () => {
    const response = toLookupResponse(' psa ', 'ru', okResult('собака'));
    expect(lookupResponseSchema.parse(response)).toEqual(response);
    expect(response).toEqual({
      status: 'ok',
      query: { input: ' psa ', normalized: 'psa' },
      isPolish: true,
      suggestion: null,
      translationLanguage: 'ru',
      source: 'ai',
      analyses: [{
        rank: 0, wordFormId: '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c5e', form: 'psa', tags, isLemma: false,
        lexeme: { id: pies.id, lemma: 'pies', pos: 'noun', discriminator: 'm2' },
        translation: { text: 'собака', language: 'ru' },
      }],
      translationsUnavailable: null,
    });
  });

  it('keeps analyses when translations are unavailable (partial success)', () => {
    const response = toLookupResponse('psa', 'uk', okResult(null, { code: 'quota_exceeded', resetsAt: '2026-11-22T00:00:00.000Z' }));
    expect(lookupResponseSchema.parse(response)).toEqual(response);
    expect(response.status).toBe('ok');
    expect(response.analyses[0]?.translation).toBeNull();
    expect(response.translationsUnavailable).toEqual({ code: 'quota_exceeded', resetsAt: '2026-11-22T00:00:00.000Z' });

    const failed = toLookupResponse('psa', 'uk', okResult(null, { code: 'llm_failed' }));
    expect(failed.translationsUnavailable).toEqual({ code: 'llm_failed' });
  });

  it('answers no_result for local rejects, refusals, non-Polish input, and suggestion-only results', () => {
    for (const reason of ['not_a_candidate', 'refused'] as const) {
      const response = toLookupResponse('123', 'ru', { status: 'no_result', reason, query: { display: '123', key: '123', length: 3 } });
      expect(lookupResponseSchema.parse(response)).toMatchObject({ status: 'no_result', isPolish: false, suggestion: null, analyses: [] });
    }
    const suggestion = toLookupResponse('zolw', 'ru', { status: 'ok', query: { display: 'zolw', key: 'zolw', length: 4 }, isPolish: true, suggestion: 'żółw', analyses: [], translationsUnavailable: null });
    expect(lookupResponseSchema.parse(suggestion)).toMatchObject({ status: 'no_result', isPolish: true, suggestion: 'żółw' });
  });
});

describe('toDetailsResponse', () => {
  const forms = (suffix: string) => Object.fromEntries(caseSlots.map(slot => [slot, [`pies-${slot}-${suffix}`]]));
  const details = detailsSchema.parse({
    meanings: [{ translation: 'собака', examples: [{ pl: 'Mam psa.', translation: 'У меня есть собака.' }, { pl: 'Pies szczeka.', translation: 'Собака лает.' }], explanation: null, register: null }],
    paradigm: { kind: 'noun', pluralAgreement: null, sg: forms('sg'), pl: forms('pl') },
    aspectPartner: null,
    notes: null,
  });

  it('returns the details v2 entry unchanged with its report id', () => {
    const response = toDetailsResponse('ru', { status: 'ok', lexeme: pies, details, source: 'provider', cacheId: '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c60' });
    expect(detailsResponseSchema.parse(response)).toEqual(response);
    expect(response).toMatchObject({ status: 'ok', language: 'ru', source: 'ai', detailsId: '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c60', details });
    expect(JSON.stringify(response)).not.toContain('provider');
  });

  it('answers no_details for a cached refusal', () => {
    const response = toDetailsResponse('en', { status: 'refused', lexeme: pies, cacheId: '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c61' });
    expect(detailsResponseSchema.parse(response)).toEqual({ status: 'no_details', lexeme: { id: pies.id, lemma: 'pies', pos: 'noun', discriminator: 'm2' }, language: 'en', source: 'ai', detailsId: '019a8f3e-1c2d-7a4b-8c9d-0e1f2a3b4c61' });
  });
});

describe('toLlmUsageResponse', () => {
  it('formats the UTC day and reset instant and passes the contract', () => {
    const response = toLlmUsageResponse({
      dayStart: new Date('2026-11-21T00:00:00Z'),
      resetsAt: new Date('2026-11-22T00:00:00Z'),
      available: true,
      lookups: { used: 30, limit: 30, available: false },
      details: { used: 1, limit: 10, available: true },
      tokens: { used: 12_345, limit: 50_000 },
    });
    expect(llmUsageResponseSchema.parse(response)).toEqual(response);
    expect(response).toMatchObject({ day: '2026-11-21', resetsAt: '2026-11-22T00:00:00.000Z' });
  });
});

describe('parseRequest', () => {
  it('returns the parsed value or throws ValidationError with issue paths', () => {
    expect(parseRequest(lookupRequestSchema, { q: 'psa' })).toEqual({ q: 'psa' });
    const error = (() => {
      try {
        parseRequest(lookupRequestSchema, { q: 'x'.repeat(301) });
      }
      catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).issues.map(issue => issue.path)).toEqual(['q']);
  });
});
