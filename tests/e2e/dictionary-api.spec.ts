import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, APIResponse, PlaywrightWorkerArgs } from '@playwright/test';
import {
  detailsResponseSchema,
  lookupResponseSchema,
  reportResponseSchema,
} from '../../shared/contracts/dictionary-api';
import type { LookupResponse } from '../../shared/contracts/dictionary-api';
import { llmUsageResponseSchema } from '../../shared/contracts/llm-usage';
import { signInAsNewUser } from './support/session';

// HTTP-level checks of the dictionary and usage endpoints (Phase 3 step 3.7).
// The server runs with the fake LLM provider (LLM_PROVIDER defaults to fake;
// never OpenAI) and the production default limits. Runs in the desktop project
// only (see playwright.config.ts). Tests run in parallel against one shared
// dictionary, so anything that depends on dictionary state uses unique words.

let api: APIRequestContext;
let origin: string;

test.beforeEach(async ({ playwright, baseURL }) => {
  origin = baseURL ?? '';
  api = await playwright.request.newContext({ baseURL });
});

test.afterEach(async () => {
  await api.dispose();
});

const json = (extra: Record<string, string> = {}) => ({ 'content-type': 'application/json', ...extra });

/** A word nobody else looks up in this run: lowercase Latin letters only, so it is a lookup candidate. */
function uniqueWord(): string {
  return `zz${Array.from(randomUUID().replaceAll('-', '').slice(0, 12), char => String.fromCharCode(97 + (Number.parseInt(char, 16) % 26))).join('')}`;
}

async function newUser(playwright: PlaywrightWorkerArgs['playwright'], baseURL: string | undefined) {
  const context = await playwright.request.newContext({ baseURL });
  await signInAsNewUser(context, origin);
  return context;
}

async function post(context: APIRequestContext, path: string, data: unknown): Promise<APIResponse> {
  return context.post(path, { headers: json({ origin }), data: data as Record<string, unknown> });
}

async function lookup(context: APIRequestContext, q: string): Promise<LookupResponse> {
  const response = await post(context, '/api/dictionary/lookup', { q });
  expect(response.status()).toBe(200);
  return lookupResponseSchema.parse(await response.json());
}

async function usage(context: APIRequestContext) {
  const response = await context.get('/api/llm/usage');
  expect(response.status()).toBe(200);
  return llmUsageResponseSchema.parse(await response.json());
}

async function setLanguage(context: APIRequestContext, translationLanguage: 'ru' | 'en' | 'uk') {
  const response = await context.patch('/api/settings', { headers: json({ origin }), data: { translationLanguage } });
  expect(response.status()).toBe(200);
}

/** The pies lexeme and its genitive form, from the recorded fake-provider answer for "psa" (ru). */
async function piesFromPsa(context: APIRequestContext) {
  const result = await lookup(context, 'psa');
  const analysis = result.analyses.find(item => item.lexeme.lemma === 'pies');
  if (!analysis) throw new Error('pies analysis missing');
  return analysis;
}

function nextUtcMidnight(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
}

const issuePaths = async (response: APIResponse) => ((await response.json()).error.issues as { path: string }[]).map(issue => issue.path);

test.describe('authentication required', () => {
  test('every endpoint answers 401 without a session', async () => {
    const lexemeId = randomUUID();
    const requests = [
      post(api, '/api/dictionary/lookup', { q: 'psa' }),
      post(api, '/api/dictionary/details', { lexemeId }),
      post(api, '/api/dictionary/reports', { targetType: 'lexeme', targetId: lexemeId }),
      api.get('/api/llm/usage'),
    ];
    for (const response of await Promise.all(requests)) {
      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ error: { code: 'unauthenticated', message: 'Authentication required' } });
    }
  });
});

test.describe('CSRF origin check on the POST endpoints', () => {
  test.beforeEach(async () => {
    await signInAsNewUser(api, origin);
  });

  for (const path of ['/api/dictionary/lookup', '/api/dictionary/details', '/api/dictionary/reports']) {
    test(`${path} rejects a missing or foreign Origin and non-JSON bodies with 403`, async () => {
      for (const headers of [json(), json({ origin: 'https://evil.example' })]) {
        const response = await api.post(path, { headers, data: { q: 'psa' } });
        expect(response.status()).toBe(403);
        expect(await response.json()).toEqual({ error: { code: 'forbidden', message: 'Forbidden' } });
      }
      const form = await api.fetch(path, { method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, data: 'q=psa' });
      expect(form.status()).toBe(403);
    });
  }

  test('a rejected lookup never reaches the LLM gateway', async () => {
    await api.post('/api/dictionary/lookup', { headers: json({ origin: 'https://evil.example' }), data: { q: uniqueWord() } });
    expect((await usage(api)).lookups.used).toBe(0);
  });
});

test.describe('POST /api/dictionary/lookup', () => {
  test.beforeEach(async () => {
    await signInAsNewUser(api, origin);
  });

  test('returns analyses with translations in the user\'s language (happy path)', async () => {
    const response = await post(api, '/api/dictionary/lookup', { q: '  Psa ' });
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    const body = lookupResponseSchema.parse(await response.json());
    expect(body).toMatchObject({ status: 'ok', query: { input: '  Psa ', normalized: 'Psa' }, isPolish: true, translationLanguage: 'ru', source: 'ai', translationsUnavailable: null });
    const pies = body.analyses.filter(analysis => analysis.lexeme.lemma === 'pies');
    expect(pies.length).toBeGreaterThan(0);
    for (const analysis of pies) {
      expect(analysis).toMatchObject({ form: 'psa', isLemma: false, lexeme: { pos: 'noun', discriminator: 'm2' }, translation: { language: 'ru' } });
    }
  });

  test('a warm lookup is served from the shared dictionary without counting against the quota', async ({ playwright, baseURL }) => {
    const word = uniqueWord();
    const first = await lookup(api, word);
    expect((await usage(api)).lookups.used).toBe(1);

    const other = await newUser(playwright, baseURL);
    const second = await lookup(other, word);
    expect(second.analyses).toEqual(first.analyses);
    expect((await usage(other)).lookups.used).toBe(0);
    await other.dispose();
  });

  test('takes the translation language from settings, never from the request', async () => {
    await setLanguage(api, 'en');
    const word = uniqueWord();
    const body = await lookup(api, word);
    expect(body.translationLanguage).toBe('en');
    // The fake provider's placeholder: proof that no real model answered (D-47).
    expect(body.analyses[0]?.translation).toEqual({ text: `[fake] ${word}`, language: 'en' });

    const override = await post(api, '/api/dictionary/lookup', { q: uniqueWord(), translationLanguage: 'uk' });
    expect(override.status()).toBe(400);
  });

  test('answers no_result for input without Latin letters, with no LLM work', async () => {
    for (const q of ['12345', 'собака']) {
      expect(await lookup(api, q)).toMatchObject({ status: 'no_result', isPolish: false, suggestion: null, analyses: [], translationsUnavailable: null });
    }
    expect((await usage(api)).lookups.used).toBe(0);
  });

  test('rejects invalid input with 400 before any LLM work', async () => {
    const cases: Array<[unknown, string[]]> = [
      [{ q: 'a'.repeat(301) }, ['q']], // transport limit
      [{ q: 'a'.repeat(101) }, ['q']], // 100 code points after normalization
      [{ q: '   ' }, ['q']],
      [{ q: 42 }, ['q']],
      [{}, ['q']],
      [{ q: 'psa', userId: randomUUID() }, ['']],
    ];
    for (const [data, paths] of cases) {
      const response = await post(api, '/api/dictionary/lookup', data);
      expect(response.status()).toBe(400);
      expect((await response.json()).error.code).toBe('validation_failed');
      expect(await issuePaths(response)).toEqual(paths);
    }
    const broken = await api.post('/api/dictionary/lookup', { headers: json({ origin }), data: Buffer.from('{"q":') });
    expect(broken.status()).toBe(400);
    expect((await broken.json()).error.code).toBe('invalid_json');

    expect(await usage(api)).toMatchObject({ lookups: { used: 0 }, tokens: { used: 0 } });
  });

  test('returns analyses without translations when the quota is spent (partial success)', async ({ playwright, baseURL }) => {
    test.setTimeout(90_000);
    // Another user puts a word into the shared dictionary with a Russian translation.
    const word = uniqueWord();
    const author = await newUser(playwright, baseURL);
    expect((await lookup(author, word)).analyses[0]?.translation?.language).toBe('ru');
    await author.dispose();

    // This user reads Ukrainian and spends the daily lookup count on new words.
    // (A fake lookup charges ~700 tokens, so the count cap binds before the token cap.)
    await setLanguage(api, 'uk');
    const { limit } = (await usage(api)).lookups;
    for (let index = 0; index < limit; index++) await lookup(api, uniqueWord());
    const refused = await post(api, '/api/dictionary/lookup', { q: uniqueWord() });
    expect(refused.status()).toBe(429);
    expect(await refused.json()).toEqual({ error: { code: 'quota_exceeded', message: 'Daily limit reached', resetsAt: nextUtcMidnight() } });

    // The word's analyses are stored; only the Ukrainian translation would need a call.
    const partial = await lookup(api, word);
    expect(partial.status).toBe('ok');
    expect(partial.analyses.length).toBeGreaterThan(0);
    expect(partial.analyses.every(analysis => analysis.translation === null)).toBe(true);
    expect(partial.translationsUnavailable).toEqual({ code: 'quota_exceeded', resetsAt: nextUtcMidnight() });

    // Refusals do not count; details are a separate bucket.
    expect(await usage(api)).toMatchObject({
      resetsAt: nextUtcMidnight(),
      available: true,
      lookups: { used: limit, limit: 30, available: false },
      details: { used: 0, available: true },
    });
  });
});

test.describe('POST /api/dictionary/details', () => {
  test.beforeEach(async () => {
    await signInAsNewUser(api, origin);
  });

  test('returns the details v2 entry in the user\'s current language (happy path)', async () => {
    const { lexeme } = await piesFromPsa(api);
    const response = await post(api, '/api/dictionary/details', { lexemeId: lexeme.id });
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    const body = detailsResponseSchema.parse(await response.json());
    expect(body).toMatchObject({ status: 'ok', lexeme, language: 'ru', source: 'ai' });
    if (body.status !== 'ok') throw new Error('expected details');
    expect(body.details.paradigm.kind).toBe('noun');
    expect(body.details.meanings.length).toBeGreaterThan(0);

    await setLanguage(api, 'uk');
    const switched = detailsResponseSchema.parse(await (await post(api, '/api/dictionary/details', { lexemeId: lexeme.id })).json());
    expect(switched).toMatchObject({ status: 'ok', language: 'uk' });
    expect(switched.detailsId).not.toBe(body.detailsId);
  });

  test('answers 404 for an unknown lexeme and 400 for invalid input', async () => {
    const missing = await post(api, '/api/dictionary/details', { lexemeId: randomUUID() });
    expect(missing.status()).toBe(404);
    expect(await missing.json()).toEqual({ error: { code: 'not_found', message: 'Not found' } });

    for (const data of [{ lexemeId: 'pies' }, {}, { lexemeId: randomUUID(), language: 'en' }]) {
      const response = await post(api, '/api/dictionary/details', data);
      expect(response.status()).toBe(400);
      expect((await response.json()).error.code).toBe('validation_failed');
    }
    expect((await usage(api)).details.used).toBe(0);
  });
});

test.describe('POST /api/dictionary/reports', () => {
  test.beforeEach(async () => {
    await signInAsNewUser(api, origin);
  });

  test('creates a report once per user and target (201), then returns the open one (200)', async ({ playwright, baseURL }) => {
    const { lexeme } = await piesFromPsa(api);
    const target = { targetType: 'lexeme', targetId: lexeme.id };

    const created = await post(api, '/api/dictionary/reports', target);
    expect(created.status()).toBe(201);
    expect(created.headers()['cache-control']).toBe('private, no-store');
    const { id } = reportResponseSchema.parse(await created.json());

    const again = await post(api, '/api/dictionary/reports', { ...target, reason: 'Still wrong' });
    expect(again.status()).toBe(200);
    expect(reportResponseSchema.parse(await again.json())).toEqual({ id });

    // Reports are per user: another user's report on the same target is separate.
    const other = await newUser(playwright, baseURL);
    const theirs = await post(other, '/api/dictionary/reports', target);
    expect(theirs.status()).toBe(201);
    expect(reportResponseSchema.parse(await theirs.json()).id).not.toBe(id);
    await other.dispose();
  });

  test('accepts word form, translation, and details targets', async () => {
    const analysis = await piesFromPsa(api);
    const details = detailsResponseSchema.parse(await (await post(api, '/api/dictionary/details', { lexemeId: analysis.lexeme.id })).json());
    const targets = [
      { targetType: 'word_form', targetId: analysis.wordFormId },
      { targetType: 'translation', targetId: `${analysis.lexeme.id}:ru`, reason: 'Too literal' },
      { targetType: 'details', targetId: details.detailsId },
    ];
    for (const target of targets) {
      const response = await post(api, '/api/dictionary/reports', target);
      expect(response.status()).toBe(201);
    }
  });

  test('answers 404 for missing targets and 400 for invalid input', async () => {
    const { lexeme } = await piesFromPsa(api);
    for (const target of [
      { targetType: 'lexeme', targetId: randomUUID() },
      { targetType: 'word_form', targetId: randomUUID() },
      { targetType: 'translation', targetId: `${randomUUID()}:ru` },
      { targetType: 'details', targetId: randomUUID() },
    ]) {
      const response = await post(api, '/api/dictionary/reports', target);
      expect(response.status()).toBe(404);
    }

    const invalid: Array<[unknown, string[]]> = [
      [{ targetType: 'lexeme', targetId: 'abc' }, ['targetId']],
      [{ targetType: 'translation', targetId: `${lexeme.id}:de` }, ['targetId']],
      [{ targetType: 'translation', targetId: lexeme.id }, ['targetId']],
      [{ targetType: 'lexeme', targetId: lexeme.id, reason: 'x'.repeat(501) }, ['reason']],
      [{ targetType: 'user', targetId: lexeme.id }, ['targetType']],
      [{ targetType: 'lexeme', targetId: lexeme.id, userId: randomUUID() }, ['']],
    ];
    for (const [data, paths] of invalid) {
      const response = await post(api, '/api/dictionary/reports', data);
      expect(response.status()).toBe(400);
      expect(await issuePaths(response)).toEqual(paths);
    }
  });
});

test.describe('GET /api/llm/usage', () => {
  test.beforeEach(async () => {
    await signInAsNewUser(api, origin);
  });

  test('reports the caller\'s own usage and limits for the UTC day', async ({ playwright, baseURL }) => {
    const response = await api.get('/api/llm/usage');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    expect(llmUsageResponseSchema.parse(await response.json())).toEqual({
      day: new Date().toISOString().slice(0, 10),
      resetsAt: nextUtcMidnight(),
      available: true,
      lookups: { used: 0, limit: 30, available: true },
      details: { used: 0, limit: 10, available: true },
      tokens: { used: 0, limit: 50_000 },
    });

    await lookup(api, uniqueWord());
    const after = await usage(api);
    expect(after.lookups.used).toBe(1);
    expect(after.tokens.used).toBeGreaterThan(0);

    // Another user's activity is not visible.
    const other = await newUser(playwright, baseURL);
    expect(await usage(other)).toMatchObject({ lookups: { used: 0 }, tokens: { used: 0 } });
    await other.dispose();
  });
});
