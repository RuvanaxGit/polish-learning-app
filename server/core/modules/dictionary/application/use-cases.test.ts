import { describe, expect, it } from 'vitest';
import type { GrammaticalTags } from '../../../../../shared/contracts/dictionary';
import { LlmFailedError, LlmUnavailableError, NotFoundError, QuotaExceededError, ValidationError } from '../../../shared/errors';
import type { GatewayResult, LookupOutput } from '../../llm/index';
import { getDetails } from './get-details';
import { lookupWord } from './lookup-word';
import type { DictionaryLlm, DictionaryRepository, LookupRead, ProjectionInput, StoredAnalysis, StoredLookup, TranslationWrite } from './ports';
import { reportContent } from './report-content';

// Use-case logic with stub ports. PostgreSQL behavior (adoption, revisions,
// concurrency) is covered by tests/integration/dictionary.test.ts.

const tags: GrammaticalTags = { verbForm: null, case: 'gen', number: 'sg', gender: 'm2', person: null, tense: null, mood: null, degree: null };
const pies = { id: '00000000-0000-7000-8000-000000000001', lemma: 'pies', lemmaKey: 'pies', pos: 'noun', discriminator: 'm2' } as const;
const kot = { id: '00000000-0000-7000-8000-000000000002', lemma: 'kot', lemmaKey: 'kot', pos: 'noun', discriminator: 'm2' } as const;
const WORD_FORM_ID = '00000000-0000-7000-8000-0000000000f1';

function analysis(lexeme: typeof pies | typeof kot, translation: string | null, revision = 0): StoredAnalysis {
  return { rank: 0, lexeme, wordForm: { id: `${lexeme.id}-wf`, form: 'psa', formKey: 'psa', tags }, translation, translationRevision: revision };
}

function stored(analyses: StoredAnalysis[]): StoredLookup {
  return { id: 'lookup-1', formKey: 'psa', isPolish: true, suggestion: null, analyses: analyses.map((entry, rank) => ({ ...entry, rank })) };
}

const psaOutput: LookupOutput = { isPolish: true, suggestion: null, analyses: [{ lemma: 'pies', pos: 'noun', gender: 'm2', aspect: null, form: 'psa', tags, shortTranslation: 'собака', confidence: 'high' }] };

function setup(options: Readonly<{ reads: LookupRead[]; lookup?: () => Promise<GatewayResult<LookupOutput>>; shortTranslation?: () => Promise<GatewayResult<{ items: { index: number; shortTranslation: string }[] }>> }>) {
  const calls = { lookup: [] as unknown[], shortTranslation: [] as unknown[], details: [] as unknown[], projections: [] as ProjectionInput[], translations: [] as TranslationWrite[] };
  const reads = [...options.reads];
  const repository: DictionaryRepository = {
    findLookup: async () => reads.shift() ?? { kind: 'missing', revision: 0 },
    projectLookup: async (input) => {
      calls.projections.push(input);
      return 'adopted';
    },
    saveTranslations: async (writes) => {
      calls.translations.push(...writes);
      return writes.length;
    },
    findLexeme: async id => (id === pies.id ? pies : null),
    wordFormExists: async id => id === WORD_FORM_ID,
    translationExists: async (lexemeId, language) => lexemeId === pies.id && language === 'ru',
    findFormReadings: async () => null,
    findTranslation: async () => ({ text: null, revision: 0 }),
    invalidateLookup: async () => 1,
    invalidateTranslation: async () => 1,
  };
  const llm: DictionaryLlm = {
    lookup: async (input) => {
      calls.lookup.push(input);
      return options.lookup ? options.lookup() : { kind: 'value', value: psaOutput, negative: false, source: 'provider', cacheId: 'cache-lookup' };
    },
    shortTranslation: async (input) => {
      calls.shortTranslation.push(input);
      return options.shortTranslation ? options.shortTranslation() : { kind: 'value', value: { items: input.lexemes.map((_, index) => ({ index, shortTranslation: `t${index}` })) }, negative: false, source: 'provider', cacheId: 'cache-st' };
    },
    details: async (input) => {
      calls.details.push(input);
      return { kind: 'refusal', source: 'provider', cacheId: 'cache-details' };
    },
    cacheEntryExists: async id => id === '00000000-0000-7000-8000-00000000000d',
  };
  return { calls, repository, llm, search: lookupWord({ repository, llm }) };
}

const user = 'user-1';

describe('lookupWord: validation and local answers', () => {
  it('rejects an invalid language or query before any LLM work', async () => {
    const { search, calls } = setup({ reads: [] });
    await expect(search({ query: 'psa', translationLanguage: 'de', userId: user })).rejects.toBeInstanceOf(ValidationError);
    await expect(search({ query: '   ', translationLanguage: 'ru', userId: user })).rejects.toBeInstanceOf(ValidationError);
    await expect(search({ query: 'x'.repeat(101), translationLanguage: 'ru', userId: user })).rejects.toBeInstanceOf(ValidationError);
    expect(calls.lookup).toHaveLength(0);
  });

  it('answers a non-candidate locally (no LLM call)', async () => {
    const { search, calls } = setup({ reads: [] });
    await expect(search({ query: 'собака', translationLanguage: 'ru', userId: user })).resolves.toMatchObject({ status: 'no_result', reason: 'not_a_candidate' });
    expect(calls.lookup).toHaveLength(0);
  });
});

describe('lookupWord: at most one charged call per search (D-36)', () => {
  it('cold form: one lookup call with the morph revision, projected; missing translations stay null, no short_translation', async () => {
    const { search, calls } = setup({ reads: [{ kind: 'missing', revision: 2 }, { kind: 'active', lookup: stored([analysis(pies, null)]) }] });
    const result = await search({ query: 'Psa', translationLanguage: 'uk', userId: user });
    expect(calls.lookup).toEqual([{ key: 'psa', language: 'uk', morphRevision: 2 }]);
    expect(calls.projections[0]).toMatchObject({ revision: 2, language: 'uk', llmCacheId: 'cache-lookup', provider: 'llm', providerVersion: 'lookup-1-draft.2' });
    expect(calls.shortTranslation).toHaveLength(0);
    expect(result).toMatchObject({ status: 'ok', analyses: [{ translation: null, isLemma: false }], translationsUnavailable: null });
  });

  it('warm form with every translation: no LLM call at all', async () => {
    const { search, calls } = setup({ reads: [{ kind: 'active', lookup: stored([analysis(pies, 'собака')]) }] });
    await expect(search({ query: 'psa', translationLanguage: 'ru', userId: user })).resolves.toMatchObject({ analyses: [{ translation: 'собака' }] });
    expect(calls.lookup).toHaveLength(0);
    expect(calls.shortTranslation).toHaveLength(0);
  });

  it('warm form with missing translations: one short_translation call, lexemes sorted with their revisions', async () => {
    const { search, calls } = setup({ reads: [
      { kind: 'active', lookup: stored([analysis(pies, null, 1), analysis(kot, null), analysis(pies, null, 1)]) },
      { kind: 'active', lookup: stored([analysis(pies, 'пес', 1), analysis(kot, 'кіт')]) },
    ] });
    const result = await search({ query: 'psa', translationLanguage: 'uk', userId: user });
    expect(calls.lookup).toHaveLength(0);
    expect(calls.shortTranslation).toEqual([{ language: 'uk', lexemes: [
      { lemma: 'kot', pos: 'noun', discriminator: 'm2', revision: 0 },
      { lemma: 'pies', pos: 'noun', discriminator: 'm2', revision: 1 },
    ] }]);
    expect(calls.translations).toEqual([
      { lexemeId: kot.id, language: 'uk', text: 't0', revision: 0, sourceVersion: 'short-translation-1-draft.1', llmCacheId: 'cache-st' },
      { lexemeId: pies.id, language: 'uk', text: 't1', revision: 1, sourceVersion: 'short-translation-1-draft.1', llmCacheId: 'cache-st' },
    ]);
    expect(result).toMatchObject({ analyses: [{ translation: 'пес' }, { translation: 'кіт' }] });
  });

  it('keeps cached analyses when translations cannot be fetched, with the reason (US-12)', async () => {
    const quota = setup({ reads: [{ kind: 'active', lookup: stored([analysis(pies, null)]) }], shortTranslation: () => Promise.reject(new QuotaExceededError('lookup', new Date('2026-11-22T00:00:00Z'))) });
    await expect(quota.search({ query: 'psa', translationLanguage: 'uk', userId: user })).resolves.toMatchObject({
      status: 'ok', analyses: [{ translation: null }], translationsUnavailable: { code: 'quota_exceeded', resetsAt: '2026-11-22T00:00:00.000Z' },
    });
    const disabled = setup({ reads: [{ kind: 'active', lookup: stored([analysis(pies, null)]) }], shortTranslation: () => Promise.reject(new LlmUnavailableError('disabled')) });
    await expect(disabled.search({ query: 'psa', translationLanguage: 'uk', userId: user })).resolves.toMatchObject({ translationsUnavailable: { code: 'llm_unavailable' } });
    const unexpected = setup({ reads: [{ kind: 'active', lookup: stored([analysis(pies, null)]) }], shortTranslation: () => Promise.reject(new Error('database down')) });
    await expect(unexpected.search({ query: 'psa', translationLanguage: 'uk', userId: user })).rejects.toThrow('database down');
  });

  it('propagates cold-lookup errors (quota 429, unavailable 503, failed 502)', async () => {
    const { search } = setup({ reads: [{ kind: 'missing', revision: 0 }], lookup: () => Promise.reject(new QuotaExceededError('lookup', new Date('2026-11-22T00:00:00Z'))) });
    await expect(search({ query: 'psa', translationLanguage: 'ru', userId: user })).rejects.toBeInstanceOf(QuotaExceededError);
  });

  it('answers a model refusal as no result without projecting', async () => {
    const { search, calls } = setup({ reads: [{ kind: 'missing', revision: 0 }], lookup: async () => ({ kind: 'refusal', source: 'provider', cacheId: 'c' }) });
    await expect(search({ query: 'psa', translationLanguage: 'ru', userId: user })).resolves.toMatchObject({ status: 'no_result', reason: 'refused' });
    expect(calls.projections).toHaveLength(0);
  });

  it('fails retryably if the form was invalidated again while the request ran', async () => {
    const { search } = setup({ reads: [{ kind: 'missing', revision: 0 }, { kind: 'missing', revision: 1 }] });
    await expect(search({ query: 'psa', translationLanguage: 'ru', userId: user })).rejects.toBeInstanceOf(LlmFailedError);
  });
});

describe('getDetails', () => {
  it('passes the natural key and the current language; unknown lexemes are 404', async () => {
    const { repository, llm, calls } = setup({ reads: [] });
    const details = getDetails({ repository, llm });
    await expect(details({ lexemeId: pies.id, translationLanguage: 'uk', userId: user })).resolves.toMatchObject({ status: 'refused', lexeme: pies });
    expect(calls.details).toEqual([{ lemma: 'pies', pos: 'noun', discriminator: 'm2', language: 'uk' }]);
    await expect(details({ lexemeId: kot.id, translationLanguage: 'uk', userId: user })).rejects.toBeInstanceOf(NotFoundError);
    await expect(details({ lexemeId: pies.id, translationLanguage: 'xx', userId: user })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('reportContent', () => {
  function reporter() {
    const { repository, llm } = setup({ reads: [] });
    const created: unknown[] = [];
    return {
      created,
      report: reportContent({ repository, llm, reports: { createOrFindOpen: async (report) => {
        created.push(report);
        return { id: 'report-1', created: created.length === 1 };
      } } }),
    };
  }

  it('checks each target type exists before creating the report', async () => {
    const { report, created } = reporter();
    await expect(report({ userId: user, targetType: 'lexeme', targetId: pies.id, reason: '  wrong gender ' })).resolves.toEqual({ id: 'report-1', created: true });
    await expect(report({ userId: user, targetType: 'word_form', targetId: WORD_FORM_ID })).resolves.toMatchObject({ id: 'report-1' });
    await expect(report({ userId: user, targetType: 'word_form', targetId: kot.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(report({ userId: user, targetType: 'translation', targetId: `${pies.id}:ru` })).resolves.toMatchObject({ id: 'report-1' });
    await expect(report({ userId: user, targetType: 'details', targetId: '00000000-0000-7000-8000-00000000000d' })).resolves.toMatchObject({ id: 'report-1' });
    expect(created[0]).toEqual({ userId: user, targetType: 'lexeme', targetId: pies.id, reason: 'wrong gender' });
  });

  it('answers 404 for missing targets and 400 for malformed input', async () => {
    const { report } = reporter();
    await expect(report({ userId: user, targetType: 'lexeme', targetId: kot.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(report({ userId: user, targetType: 'translation', targetId: `${pies.id}:uk` })).rejects.toBeInstanceOf(NotFoundError);
    await expect(report({ userId: user, targetType: 'details', targetId: kot.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(report({ userId: user, targetType: 'card', targetId: pies.id })).rejects.toBeInstanceOf(ValidationError);
    await expect(report({ userId: user, targetType: 'lexeme', targetId: 'not-a-uuid' })).rejects.toBeInstanceOf(ValidationError);
    await expect(report({ userId: user, targetType: 'translation', targetId: `${pies.id}:de` })).rejects.toBeInstanceOf(ValidationError);
    await expect(report({ userId: user, targetType: 'lexeme', targetId: pies.id, reason: 'r'.repeat(501) })).rejects.toBeInstanceOf(ValidationError);
  });
});
