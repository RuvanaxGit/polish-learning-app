import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { GrammaticalTags } from '../../shared/contracts/dictionary';
import { createDatabaseClient } from '../../server/core/db/client';
import { createDictionaryModule } from '../../server/core/modules/dictionary/index';
import type { LookupWordResult } from '../../server/core/modules/dictionary/index';
import { createFakeProvider, createLlmModule } from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../../server/core/modules/llm/index';
import { LlmFailedError, NotFoundError, ValidationError } from '../../server/core/shared/errors';
import { createFixedClock } from '../support/fixed-clock';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Dictionary module on PostgreSQL (Phase 3 step 3.6): adoption (I1-I3), one
// charged call per search (I5, D-36), revisions and invalidation (R2-3).
// The LLM is scripted; details fall back to the fake provider. No network.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 10 });
const db = client.db;

afterAll(async () => {
  await client.close();
});

beforeEach(async () => {
  await resetDatabase(db);
});

const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
const LANGUAGE_CODES: Readonly<Record<string, string>> = { Russian: 'ru', Ukrainian: 'uk', English: 'en' };
const usage = { inputTokens: 1_000, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 300, reasoningTokens: 0 };

type LookupAnswer = (text: string, language: string, call: number) => unknown;

/** Lookup output for a form of "pies"; raw model tags without gender (refine canonicalizes them). */
function piesAnswer(text: string, language: string, gender: 'm1' | 'm2' = 'm2'): unknown {
  const readings = text === 'psy' ? [['nom', 'pl'], ['acc', 'pl']] : [['gen', 'sg'], ['acc', 'sg']];
  return {
    isPolish: true,
    suggestion: null,
    analyses: readings.map(([grammaticalCase, number]) => ({
      lemma: 'pies', pos: 'noun', gender, aspect: null, form: text, tags: { ...none, case: grammaticalCase, number }, shortTranslation: `${language}:pies`, confidence: 'high',
    })),
  };
}

function gate() {
  let open: () => void = () => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });
  return { opened, open };
}

function scriptedProvider(script: Readonly<{ lookup?: LookupAnswer; lookupGate?: (call: number) => Promise<void> | undefined; translationGate?: (call: number) => Promise<void> | undefined; translation?: (lemma: string, language: string, call: number) => string }>) {
  const fake = createFakeProvider();
  const calls = { lookup: [] as Record<string, unknown>[], shortTranslation: [] as Record<string, unknown>[], details: 0 };
  const provider: LlmProvider = {
    id: 'scripted',
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>> {
      const payload = JSON.parse(request.input) as Record<string, unknown>;
      const language = LANGUAGE_CODES[String(payload.translationLanguage)] ?? '?';
      if (request.schemaName === 'polish_lookup') {
        const call = calls.lookup.push(payload);
        await script.lookupGate?.(call);
        const output = (script.lookup ?? ((text, lang) => piesAnswer(text, lang)))(String(payload.text), language, call);
        return { kind: 'ok', output: request.schema.parse(output), usage, latencyMs: 5 };
      }
      if (request.schemaName === 'polish_short_translations') {
        const call = calls.shortTranslation.push(payload);
        await script.translationGate?.(call);
        const items = (payload.items as { index: number; lemma: string }[]).map(item => ({ index: item.index, shortTranslation: (script.translation ?? ((lemma, lang) => `${lang}:${lemma}:st`))(item.lemma, language, call) }));
        return { kind: 'ok', output: request.schema.parse({ items }), usage, latencyMs: 5 };
      }
      calls.details += 1;
      return fake.complete(request);
    },
  };
  return { provider, calls };
}

function setup(script: Parameters<typeof scriptedProvider>[0] = {}) {
  const { provider, calls } = scriptedProvider(script);
  const llm = createLlmModule({
    db,
    config: { provider: 'openai', apiKey: 'unused-in-tests', models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' }, enabled: true, limits: { requestsPerDay: { lookup: 1_000, details: 1_000 }, tokensPerDay: 10_000_000, dailyBudgetMicroUsd: 100_000_000, monthlyBudgetMicroUsd: 1_000_000_000 } },
    clock: createFixedClock('2026-11-21T12:00:00Z'),
    provider,
    log: () => {},
  });
  return { calls, dictionary: createDictionaryModule({ db, llm }) };
}

async function users(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    const result = await db.execute<{ id: string }>(sql`INSERT INTO "user" (name, email) VALUES ('Test', ${`dict${index}@example.com`}) RETURNING id`);
    if (!result.rows[0]) {
      throw new Error('insert failed');
    }
    ids.push(result.rows[0].id);
  }
  return ids;
}

async function query<T extends Record<string, unknown>>(statement: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute<T>(statement)).rows;
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (condition()) {
      return;
    }
    await new Promise(done => setTimeout(done, 10));
  }
  throw new Error('condition not reached');
}

function analysesOf(result: LookupWordResult) {
  if (result.status !== 'ok') {
    throw new Error(`unexpected ${result.status}`);
  }
  return result.analyses;
}

describe('lookupWord: R2-1 scenarios', () => {
  it('1-3: cold ru search adopts; a uk search makes one short_translation call; the next uk search makes none', async () => {
    const [ru, uk, uk2] = await users(3) as [string, string, string];
    const { dictionary, calls } = setup();

    const first = await dictionary.lookupWord({ query: 'Psa', translationLanguage: 'ru', userId: ru });
    expect(calls.lookup).toHaveLength(1);
    expect(calls.shortTranslation).toHaveLength(0);
    expect(analysesOf(first).map(entry => [entry.lexeme.lemma, entry.wordForm.form, entry.isLemma, entry.translation])).toEqual([
      ['pies', 'psa', false, 'ru:pies'], ['pies', 'psa', false, 'ru:pies'],
    ]);

    const second = await dictionary.lookupWord({ query: 'psa', translationLanguage: 'uk', userId: uk });
    expect(calls.lookup).toHaveLength(1);
    expect(calls.shortTranslation).toHaveLength(1);
    expect(analysesOf(second).map(entry => entry.translation)).toEqual(['uk:pies:st', 'uk:pies:st']);

    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'uk', userId: uk2 });
    expect(calls.lookup).toHaveLength(1);
    expect(calls.shortTranslation).toHaveLength(1);

    // One analysis set, one lexeme, canonical tags with the lexeme gender (D-41), first-writer translations.
    expect(await query(sql`SELECT revision, invalidated_at FROM morph_lookups`)).toEqual([{ revision: 0, invalidated_at: null }]);
    expect(await query(sql`SELECT tag_key FROM word_forms ORDER BY tag_key`)).toEqual([{ tag_key: 'case=acc|number=sg|gender=m2' }, { tag_key: 'case=gen|number=sg|gender=m2' }]);
    expect(await query(sql`SELECT language, short_translation FROM lexeme_translations ORDER BY language`)).toEqual([
      { language: 'ru', short_translation: 'ru:pies' }, { language: 'uk', short_translation: 'uk:pies:st' },
    ]);
  });

  it('4: a cold search of another form reuses the known lexeme and adds its translation only if absent', async () => {
    const [user] = await users(1) as [string];
    const { dictionary, calls } = setup();
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    const psy = await dictionary.lookupWord({ query: 'psy', translationLanguage: 'ru', userId: user });
    const en = await dictionary.lookupWord({ query: 'psem', translationLanguage: 'en', userId: user });
    expect(calls.lookup).toHaveLength(3);
    expect(calls.shortTranslation).toHaveLength(0);
    expect(await query(sql`SELECT count(*)::int AS n FROM lexemes`)).toEqual([{ n: 1 }]);
    expect(analysesOf(psy)[0]?.translation).toBe('ru:pies');
    expect(analysesOf(en)[0]?.translation).toBe('en:pies');
    expect(await query(sql`SELECT count(*)::int AS n FROM lexeme_translations WHERE language = 'ru'`)).toEqual([{ n: 1 }]);
  });

  it('7: a lost projection is rebuilt from the cache in the same language with no provider call', async () => {
    const [user] = await users(1) as [string];
    const { dictionary, calls } = setup();
    const before = await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    await db.execute(sql`DELETE FROM morph_lookups`);
    const after = await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    expect(calls.lookup).toHaveLength(1);
    expect(analysesOf(after).map(entry => entry.wordForm.id)).toEqual(analysesOf(before).map(entry => entry.wordForm.id));
  });

  it('answers non-Polish input as no analyses and non-candidates locally', async () => {
    const [user] = await users(1) as [string];
    const { dictionary, calls } = setup({ lookup: () => ({ isPolish: false, suggestion: null, analyses: [] }) });
    await expect(dictionary.lookupWord({ query: 'hund', translationLanguage: 'ru', userId: user })).resolves.toMatchObject({ status: 'ok', isPolish: false, analyses: [] });
    await expect(dictionary.lookupWord({ query: 'hund', translationLanguage: 'ru', userId: user })).resolves.toMatchObject({ isPolish: false });
    await expect(dictionary.lookupWord({ query: 'собака', translationLanguage: 'ru', userId: user })).resolves.toMatchObject({ status: 'no_result', reason: 'not_a_candidate' });
    expect(calls.lookup).toHaveLength(1);
    await expect(dictionary.lookupWord({ query: ' ', translationLanguage: 'ru', userId: user })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('concurrent adoption (I1, I2)', () => {
  it('two simultaneous cold searches in different languages with different results: one set adopted, nothing overwritten, no second call', async () => {
    const [ru, uk] = await users(2) as [string, string];
    const release = gate();
    // The two calls disagree on the gender (m2 vs m1): two different lexemes.
    const { dictionary, calls } = setup({
      lookup: (text, language) => piesAnswer(text, language, language === 'ru' ? 'm2' : 'm1'),
      lookupGate: () => release.opened,
    });
    const requests = [
      dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: ru }),
      dictionary.lookupWord({ query: 'psa', translationLanguage: 'uk', userId: uk }),
    ];
    await waitFor(() => calls.lookup.length === 2);
    release.open();
    const [ruResult, ukResult] = await Promise.all(requests) as [LookupWordResult, LookupWordResult];

    // Both users see the same adopted analyses.
    const adoptedForms = analysesOf(ruResult).map(entry => entry.wordForm.id);
    expect(analysesOf(ukResult).map(entry => entry.wordForm.id)).toEqual(adoptedForms);
    const lexemeRows = await query<{ discriminator: string }>(sql`SELECT discriminator FROM lexemes`);
    expect(lexemeRows).toHaveLength(1); // the losing output's lexeme was never written
    const winner = lexemeRows[0]?.discriminator === 'm2' ? 'ru' : 'uk';
    const loser = winner === 'ru' ? 'uk' : 'ru';
    const [morph] = await query<{ llm_cache_id: string; target_language: string }>(sql`SELECT m.llm_cache_id, c.target_language FROM morph_lookups m JOIN llm_cache c ON c.id = m.llm_cache_id`);
    expect(morph?.target_language).toBe(winner);

    // The losing language gets no translation (its lexeme differs) and no second, paid call (D-36).
    const loserResult = loser === 'ru' ? ruResult : ukResult;
    expect(analysesOf(loserResult).every(entry => entry.translation === null)).toBe(true);
    expect(calls.shortTranslation).toHaveLength(0);
    // A later warm search in that language fetches it with one short_translation call.
    const later = await dictionary.lookupWord({ query: 'psa', translationLanguage: loser, userId: loser === 'ru' ? ru : uk });
    expect(calls.shortTranslation).toHaveLength(1);
    expect(analysesOf(later).every(entry => entry.translation !== null)).toBe(true);
    expect(calls.lookup).toHaveLength(2);
  });

  it('two simultaneous cold searches in one language with different generated outputs converge on the stored output', async () => {
    const [first, second] = await users(2) as [string, string];
    const release = gate();
    const { dictionary, calls } = setup({
      lookup: (text, language, call) => piesAnswer(text, language, call === 1 ? 'm2' : 'm1'),
      lookupGate: () => release.opened,
    });
    const requests = [first, second].map(userId => dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId }));
    await waitFor(() => calls.lookup.length === 2);
    release.open();
    const results = await Promise.all(requests);
    expect(analysesOf(results[0] as LookupWordResult).map(entry => entry.wordForm.id)).toEqual(analysesOf(results[1] as LookupWordResult).map(entry => entry.wordForm.id));
    expect(await query(sql`SELECT count(*)::int AS n FROM lexemes`)).toEqual([{ n: 1 }]);
    expect(await query(sql`SELECT count(*)::int AS n FROM llm_cache`)).toEqual([{ n: 1 }]);
    expect(await query(sql`SELECT count(*)::int AS n FROM morph_lookup_results`)).toEqual([{ n: 2 }]);
  });
});

describe('double submission (step 3.9 verification)', () => {
  it('the same user searching the same cold word twice while the first is in flight makes one charged call', async () => {
    const [user] = await users(1) as [string];
    const release = gate();
    const { dictionary, calls } = setup({ lookupGate: () => release.opened });
    const first = dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    await waitFor(() => calls.lookup.length === 1);
    // Second submission arrives while the provider call is still running.
    const second = dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    // Give the second request time to reach the gateway and join the flight.
    await new Promise(done => setTimeout(done, 50));
    release.open();
    const [a, b] = await Promise.all([first, second]) as [LookupWordResult, LookupWordResult];

    expect(calls.lookup).toHaveLength(1);
    expect(analysesOf(b).map(entry => entry.wordForm.id)).toEqual(analysesOf(a).map(entry => entry.wordForm.id));
    const ledger = await query<{ status: string; charged_cost_micro_usd: string }>(sql`SELECT status, charged_cost_micro_usd::text FROM llm_usage ORDER BY created_at, status`);
    expect(ledger.map(row => row.status).sort()).toEqual(['deduplicated', 'succeeded']);
    expect(ledger.find(row => row.status === 'deduplicated')?.charged_cost_micro_usd).toBe('0');
  });
});

describe('one charged call per search (D-36)', () => {
  it('a cold search never also calls short_translation; the missing translation comes on the next warm search', async () => {
    const [user] = await users(1) as [string];
    const { dictionary, calls } = setup();
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    const [lexeme] = await query<{ id: string }>(sql`SELECT id FROM lexemes`);
    await dictionary.invalidateTranslation(lexeme?.id ?? '', 'ru');

    // Cold psy: the lookup output carries a translation, but the tombstone blocks it (no revival).
    const cold = await dictionary.lookupWord({ query: 'psy', translationLanguage: 'ru', userId: user });
    expect(calls.lookup).toHaveLength(2);
    expect(calls.shortTranslation).toHaveLength(0);
    expect(analysesOf(cold).every(entry => entry.translation === null)).toBe(true);

    const warm = await dictionary.lookupWord({ query: 'psy', translationLanguage: 'ru', userId: user });
    expect(calls.lookup).toHaveLength(2);
    expect(calls.shortTranslation).toHaveLength(1);
    expect(analysesOf(warm).every(entry => entry.translation === 'ru:pies:st')).toBe(true);
    expect(await query(sql`SELECT revision, invalidated_at FROM lexeme_translations WHERE language = 'ru'`)).toEqual([{ revision: 1, invalidated_at: null }]);
    // Each search was charged at most once: two lookups and one short translation.
    expect(await query(sql`SELECT feature, count(*)::int AS n FROM llm_usage WHERE status = 'succeeded' GROUP BY feature ORDER BY feature`)).toEqual([
      { feature: 'lookup', n: 2 }, { feature: 'short_translation', n: 1 },
    ]);
  });
});

describe('invalidation and revisions (R2-3)', () => {
  it('regenerates an invalidated analysis under the new revision, bypassing the old cached output', async () => {
    const [user] = await users(1) as [string];
    const { dictionary, calls } = setup({ lookup: (text, language, call) => piesAnswer(text, language, call === 1 ? 'm1' : 'm2') });
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    expect(await dictionary.invalidateAnalysis('psa')).toBe(1);
    const regenerated = await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    expect(calls.lookup).toHaveLength(2);
    expect(analysesOf(regenerated).every(entry => entry.lexeme.discriminator === 'm2')).toBe(true);
    expect(await query(sql`SELECT revision, invalidated_at FROM morph_lookups`)).toEqual([{ revision: 1, invalidated_at: null }]);
    expect(await query(sql`SELECT count(*)::int AS n FROM morph_lookup_results`)).toEqual([{ n: 2 }]);
  });

  it('never lets a stale in-flight analysis restore an invalidated form', async () => {
    const [ru, uk] = await users(2) as [string, string];
    const holdFirst = gate();
    const { dictionary, calls } = setup({ lookupGate: call => (call === 1 ? holdFirst.opened : undefined) });
    // A (ru) is cold at revision 0 and waits in the provider.
    const stale = dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: ru }).catch((error: unknown) => error);
    await waitFor(() => calls.lookup.length === 1);
    // B (uk) adopts revision 0; then the operator invalidates the form.
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'uk', userId: uk });
    const [adopted] = await query<{ llm_cache_id: string }>(sql`SELECT llm_cache_id FROM morph_lookups`);
    expect(await dictionary.invalidateAnalysis('psa')).toBe(1);
    holdFirst.open();

    expect(await stale).toBeInstanceOf(LlmFailedError);
    expect(await query(sql`SELECT revision, invalidated_at IS NOT NULL AS invalidated, llm_cache_id FROM morph_lookups`)).toEqual([
      { revision: 1, invalidated: true, llm_cache_id: adopted?.llm_cache_id },
    ]);
    // The next search regenerates under revision 1.
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: ru });
    expect(await query(sql`SELECT revision, invalidated_at FROM morph_lookups`)).toEqual([{ revision: 1, invalidated_at: null }]);
  });

  it('never lets a stale in-flight translation overwrite a newer revision', async () => {
    const [setupUser, slow, fast] = await users(3) as [string, string, string];
    const holdFirst = gate();
    const { dictionary, calls } = setup({
      translationGate: call => (call === 1 ? holdFirst.opened : undefined),
      translation: (lemma, language, call) => `${language}:${lemma}:call${call}`,
    });
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: setupUser });
    const [lexeme] = await query<{ id: string }>(sql`SELECT id FROM lexemes`);
    const lexemeId = lexeme?.id ?? '';
    expect(await dictionary.invalidateTranslation(lexemeId, 'ru')).toBe(1);

    // The slow refill (revision 1) waits in the provider.
    const slowSearch = dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: slow });
    await waitFor(() => calls.shortTranslation.length === 1);
    // Another user's refill for revision 1 completes; the operator invalidates again (revision 2).
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: fast });
    expect(await dictionary.invalidateTranslation(lexemeId, 'ru')).toBe(2);
    holdFirst.open();
    const slowResult = await slowSearch;

    // The revision-1 result was not written over the revision-2 tombstone.
    expect(analysesOf(slowResult).every(entry => entry.translation === null)).toBe(true);
    expect(await query(sql`SELECT revision, invalidated_at IS NOT NULL AS invalidated, short_translation FROM lexeme_translations WHERE language = 'ru'`)).toEqual([
      { revision: 2, invalidated: true, short_translation: 'ru:pies:call2' },
    ]);
    // Revision 2 is refilled by the next warm search.
    const refilled = await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: fast });
    expect(analysesOf(refilled).every(entry => entry.translation === 'ru:pies:call3')).toBe(true);
  });
});

describe('getDetails', () => {
  it('runs details v2 for the lexeme natural key in the requested language, without writing word forms', async () => {
    const [user] = await users(1) as [string];
    const { dictionary, calls } = setup();
    await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    const [lexeme] = await query<{ id: string }>(sql`SELECT id FROM lexemes`);
    const formsBefore = await query(sql`SELECT count(*)::int AS n FROM word_forms`);

    const result = await dictionary.getDetails({ lexemeId: lexeme?.id ?? '', translationLanguage: 'uk', userId: user });
    expect(result).toMatchObject({ status: 'ok', source: 'provider', lexeme: { lemmaKey: 'pies' }, details: { paradigm: { kind: 'noun' } } });
    expect(calls.details).toBe(1);
    expect(await query(sql`SELECT count(*)::int AS n FROM word_forms`)).toEqual(formsBefore);
    expect(await query(sql`SELECT feature, prompt_version, target_language, input FROM llm_cache WHERE feature = 'details'`)).toEqual([
      { feature: 'details', prompt_version: 'details-2-noun-draft.2', target_language: 'uk', input: { lemma: 'pies', pos: 'noun', discriminator: 'm2', language: 'uk' } },
    ]);
    // The same lexeme and language again: a cache hit.
    await expect(dictionary.getDetails({ lexemeId: lexeme?.id ?? '', translationLanguage: 'uk', userId: user })).resolves.toMatchObject({ source: 'cache' });
    await expect(dictionary.getDetails({ lexemeId: '00000000-0000-7000-8000-000000000000', translationLanguage: 'uk', userId: user })).rejects.toBeInstanceOf(NotFoundError);
    await expect(dictionary.getDetails({ lexemeId: 'not-a-uuid', translationLanguage: 'uk', userId: user })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('reportContent', () => {
  it('reports existing targets once per user while open, and rejects missing or malformed ones', async () => {
    const [user, other] = await users(2) as [string, string];
    const { dictionary } = setup();
    const search = await dictionary.lookupWord({ query: 'psa', translationLanguage: 'ru', userId: user });
    const [first] = analysesOf(search);
    if (!first) {
      throw new Error('no analysis');
    }
    const details = await dictionary.getDetails({ lexemeId: first.lexeme.id, translationLanguage: 'ru', userId: user });

    const lexemeReport = await dictionary.reportContent({ userId: user, targetType: 'lexeme', targetId: first.lexeme.id, reason: 'wrong gender' });
    expect(lexemeReport.created).toBe(true);
    await expect(dictionary.reportContent({ userId: user, targetType: 'lexeme', targetId: first.lexeme.id })).resolves.toEqual({ id: lexemeReport.id, created: false });
    await expect(dictionary.reportContent({ userId: other, targetType: 'lexeme', targetId: first.lexeme.id })).resolves.toMatchObject({ created: true });
    await expect(dictionary.reportContent({ userId: user, targetType: 'word_form', targetId: first.wordForm.id })).resolves.toMatchObject({ created: true });
    await expect(dictionary.reportContent({ userId: user, targetType: 'translation', targetId: `${first.lexeme.id}:ru` })).resolves.toMatchObject({ created: true });
    await expect(dictionary.reportContent({ userId: user, targetType: 'details', targetId: details.cacheId })).resolves.toMatchObject({ created: true });

    await expect(dictionary.reportContent({ userId: user, targetType: 'translation', targetId: `${first.lexeme.id}:uk` })).rejects.toBeInstanceOf(NotFoundError);
    await expect(dictionary.reportContent({ userId: user, targetType: 'details', targetId: first.lexeme.id })).rejects.toBeInstanceOf(NotFoundError);
    await expect(dictionary.reportContent({ userId: user, targetType: 'lexeme', targetId: 'nope' })).rejects.toBeInstanceOf(ValidationError);
    expect(await query(sql`SELECT count(*)::int AS n FROM content_reports`)).toEqual([{ n: 5 }]);
  });
});
