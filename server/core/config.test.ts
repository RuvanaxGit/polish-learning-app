import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from './config';

const validUrl = 'postgresql://app:fake-password-for-tests@localhost:5432/app';
const fakeSecret = 'fake-auth-secret-for-tests-0123456789abcdef';

const base = {
  DATABASE_URL: validUrl,
  BETTER_AUTH_SECRET: fakeSecret,
  BETTER_AUTH_URL: 'http://localhost:3000/',
  GOOGLE_CLIENT_ID: 'fake-client-id',
  GOOGLE_CLIENT_SECRET: 'fake-client-secret-for-tests',
};

describe('parseConfig', () => {
  it('parses a valid environment and applies defaults', () => {
    expect(parseConfig(base)).toEqual({
      nodeEnv: 'development',
      database: { url: validUrl, poolMax: 10 },
      auth: {
        secret: fakeSecret,
        baseUrl: 'http://localhost:3000',
        googleClientId: 'fake-client-id',
        googleClientSecret: 'fake-client-secret-for-tests',
      },
      allowedEmails: [],
      e2eAuthBypass: false,
      llm: {
        provider: 'fake',
        apiKey: null,
        models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' },
        enabled: true,
        limits: { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 50_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 },
      },
    });
  });

  it('accepts the postgres:// scheme and coerces numeric values', () => {
    const config = parseConfig({ ...base, NODE_ENV: 'test', DATABASE_URL: 'postgres://app@localhost/app_test', DATABASE_POOL_MAX: '3' });
    expect(config.nodeEnv).toBe('test');
    expect(config.database.poolMax).toBe(3);
  });

  it('splits ALLOWED_EMAILS and drops empty entries', () => {
    expect(parseConfig({ ...base, ALLOWED_EMAILS: ' a@example.com, ,b@example.com,' }).allowedEmails).toEqual(['a@example.com', 'b@example.com']);
  });

  it.each([
    ['DATABASE_URL', { DATABASE_URL: undefined }],
    ['DATABASE_URL', { DATABASE_URL: 'mysql://app:pw@localhost/app' }],
    ['DATABASE_POOL_MAX', { DATABASE_POOL_MAX: '0' }],
    ['BETTER_AUTH_SECRET', { BETTER_AUTH_SECRET: 'too-short' }],
    ['BETTER_AUTH_URL', { BETTER_AUTH_URL: 'ftp://example.com' }],
    ['GOOGLE_CLIENT_ID', { GOOGLE_CLIENT_ID: ' ' }],
    ['GOOGLE_CLIENT_SECRET', { GOOGLE_CLIENT_SECRET: undefined }],
    ['E2E_AUTH_BYPASS', { E2E_AUTH_BYPASS: 'yes' }],
  ])('rejects an invalid %s', (variable, override) => {
    expect(() => parseConfig({ ...base, ...override })).toThrow(ConfigError);
    expect(() => parseConfig({ ...base, ...override })).toThrow(new RegExp(variable));
  });

  it('enables the E2E auth bypass only with NODE_ENV=test', () => {
    expect(parseConfig({ ...base, NODE_ENV: 'test', E2E_AUTH_BYPASS: 'true' }).e2eAuthBypass).toBe(true);
    expect(parseConfig({ ...base, NODE_ENV: 'test' }).e2eAuthBypass).toBe(false);
    expect(() => parseConfig({ ...base, NODE_ENV: 'production', E2E_AUTH_BYPASS: 'true' })).toThrow(/E2E_AUTH_BYPASS/);
    expect(() => parseConfig({ ...base, NODE_ENV: 'development', E2E_AUTH_BYPASS: 'true' })).toThrow(/E2E_AUTH_BYPASS/);
  });

  it('never includes variable values in the error message', () => {
    try {
      parseConfig({ ...base, NODE_ENV: 'staging-fake-password-for-tests', BETTER_AUTH_SECRET: 'short-secret-value' });
      expect.unreachable();
    }
    catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(String(error)).not.toContain('fake-password-for-tests');
      expect(String(error)).not.toContain('short-secret-value');
    }
  });

  describe('LLM settings (step 3.5)', () => {
    it('defaults to the fake provider, D-42 models, and D-27 limits', () => {
      expect(parseConfig(base).llm).toMatchObject({ provider: 'fake', apiKey: null, enabled: true, models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' } });
    });

    it('refuses the fake provider in production (fail at startup)', () => {
      expect(() => parseConfig({ ...base, NODE_ENV: 'production' })).toThrow('LLM_PROVIDER: "fake" is not allowed when NODE_ENV=production');
      expect(parseConfig({ ...base, NODE_ENV: 'production', LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-placeholder' }).llm.provider).toBe('openai');
    });

    it('refuses a real provider or any API key on the E2E server (bypass enabled), without printing the key', () => {
      const e2e = { ...base, NODE_ENV: 'test', E2E_AUTH_BYPASS: 'true' };
      const syntheticKey = `sk-proj-${'e2eSyntheticKey0'.repeat(4)}`;
      expect(parseConfig(e2e).llm).toMatchObject({ provider: 'fake', apiKey: null });
      for (const [env, variable] of [
        [{ ...e2e, LLM_PROVIDER: 'openai', OPENAI_API_KEY: syntheticKey }, 'LLM_PROVIDER: must be "fake" when E2E_AUTH_BYPASS=true'],
        [{ ...e2e, LLM_PROVIDER: 'fake', OPENAI_API_KEY: syntheticKey }, 'OPENAI_API_KEY: must not be set when E2E_AUTH_BYPASS=true'],
        [{ ...e2e, OPENAI_API_KEY: syntheticKey }, 'OPENAI_API_KEY: must not be set when E2E_AUTH_BYPASS=true'],
      ] as const) {
        let thrown: unknown;
        try {
          parseConfig(env);
        }
        catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(ConfigError);
        expect(String(thrown)).toContain(variable);
        expect(String(thrown)).not.toContain(syntheticKey);
      }
    });

    it('requires an API key for openai and never prints it', () => {
      expect(() => parseConfig({ ...base, LLM_PROVIDER: 'openai' })).toThrow('OPENAI_API_KEY: is required when LLM_PROVIDER=openai');
      const config = parseConfig({ ...base, LLM_PROVIDER: 'openai', OPENAI_API_KEY: ' sk-test-placeholder ' });
      expect(config.llm.apiKey).toBe('sk-test-placeholder');
      // The key is kept only for openai.
      expect(parseConfig({ ...base, OPENAI_API_KEY: 'sk-test-placeholder' }).llm.apiKey).toBeNull();
    });

    it('rejects models without a recorded price, naming the variable only', () => {
      const attempt = () => parseConfig({ ...base, OPENAI_MODEL_DETAIL: 'gpt-unpriced' });
      expect(attempt).toThrow(ConfigError);
      expect(attempt).toThrow('OPENAI_MODEL_DETAIL: has no recorded price');
      expect(() => parseConfig({ ...base, OPENAI_MODEL_FAST: 'bad model!' })).toThrow('OPENAI_MODEL_FAST');
    });

    it('parses the kill switch, counts, and budgets (USD to integer micro-USD)', () => {
      const config = parseConfig({
        ...base,
        LLM_ENABLED: 'false',
        LLM_DAILY_LOOKUPS_PER_USER: '5',
        LLM_DAILY_DETAILS_PER_USER: '2',
        LLM_DAILY_TOKENS_PER_USER: '1000',
        LLM_DAILY_BUDGET_USD: '0.25',
        LLM_MONTHLY_BUDGET_USD: '3.5',
      });
      expect(config.llm).toMatchObject({
        enabled: false,
        limits: { requestsPerDay: { lookup: 5, details: 2 }, tokensPerDay: 1000, dailyBudgetMicroUsd: 250_000, monthlyBudgetMicroUsd: 3_500_000 },
      });
      expect(() => parseConfig({ ...base, LLM_ENABLED: 'yes' })).toThrow('LLM_ENABLED');
      expect(() => parseConfig({ ...base, LLM_DAILY_BUDGET_USD: '-1' })).toThrow('LLM_DAILY_BUDGET_USD');
      expect(() => parseConfig({ ...base, LLM_DAILY_LOOKUPS_PER_USER: '1.5' })).toThrow('LLM_DAILY_LOOKUPS_PER_USER');
    });
  });
});
