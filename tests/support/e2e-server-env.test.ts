import { parseEnv } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigError, parseConfig } from '../../server/core/config';
import { assertSafeE2eServerEnv, E2E_LLM_ENV, e2eWebServerEnv, effectiveServerEnv, UnsafeE2eEnvironmentError } from './e2e-server-env';

// Regression guard for D-47 (2026-11-21: E2E inherited LLM_PROVIDER=openai and
// a real key from .env and made paid calls). Every key here is synthetic; the
// developer's real .env values are never read, printed, or used.

const SYNTHETIC_KEY = `sk-proj-${'E2eSyntheticNotARealKey0'.repeat(3)}`;

/** A developer .env that selects the real provider and overrides limits. */
const developerEnv = parseEnv([
  'LLM_PROVIDER=openai',
  `OPENAI_API_KEY=${SYNTHETIC_KEY}`,
  'OPENAI_MODEL_FAST=gpt-6-astra',
  'openai_org_id=org-synthetic',
  'LLM_ENABLED=false',
  'LLM_DAILY_LOOKUPS_PER_USER=999',
  'LLM_DAILY_BUDGET_USD=500',
  'PATH=/usr/bin',
].join('\n'));

const serverSettings = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://e2e:synthetic@localhost:5432/slowko_test',
  BETTER_AUTH_URL: 'http://127.0.0.1:3100',
  BETTER_AUTH_SECRET: 'synthetic-e2e-auth-secret-0123456789abcdef',
  GOOGLE_CLIENT_ID: 'e2e-google-client-id',
  GOOGLE_CLIENT_SECRET: 'e2e-google-client-secret',
  E2E_AUTH_BYPASS: 'true',
};

function caught(action: () => unknown): unknown {
  try {
    action();
  }
  catch (error) {
    return error;
  }
  return undefined;
}

describe('E2E web server environment', () => {
  it('cannot be switched to OpenAI by a developer .env: fake provider, no key, D-27 limits', () => {
    const effective = effectiveServerEnv(developerEnv, e2eWebServerEnv(developerEnv, serverSettings));

    expect(() => assertSafeE2eServerEnv(effective)).not.toThrow();
    expect(Object.keys(effective).filter(key => /^openai_/iu.test(key))).toEqual([]);
    expect(JSON.stringify(effective)).not.toContain(SYNTHETIC_KEY);
    expect(effective.PATH).toBe('/usr/bin'); // everything else is still inherited

    // What the server builds from it at startup.
    const config = parseConfig(effective);
    expect(config.e2eAuthBypass).toBe(true);
    expect(config.llm).toEqual({
      provider: 'fake',
      apiKey: null,
      models: { fast: 'gpt-6-luna', detail: 'gpt-6.1-terra' },
      enabled: true,
      limits: { requestsPerDay: { lookup: 30, details: 10 }, tokensPerDay: 50_000, dailyBudgetMicroUsd: 1_000_000, monthlyBudgetMicroUsd: 10_000_000 },
    });
  });

  it('fails fast, naming variables but never values, when the overrides are missing', () => {
    const unprotected = effectiveServerEnv(developerEnv, serverSettings);

    const error = caught(() => assertSafeE2eServerEnv(unprotected));
    expect(error).toBeInstanceOf(UnsafeE2eEnvironmentError);
    expect(String(error)).toContain('LLM_PROVIDER must be "fake"');
    expect(String(error)).toContain('OPENAI_API_KEY');
    expect(String(error)).not.toContain(SYNTHETIC_KEY);

    // Second layer: the server itself refuses to start with this environment.
    const startup = caught(() => parseConfig(unprotected));
    expect(startup).toBeInstanceOf(ConfigError);
    expect(String(startup)).not.toContain(SYNTHETIC_KEY);
  });

  it('rejects a fake provider that still has a key, or changed limits', () => {
    const safe = effectiveServerEnv(developerEnv, e2eWebServerEnv(developerEnv, serverSettings));
    expect(() => assertSafeE2eServerEnv({ ...safe, OPENAI_API_KEY: SYNTHETIC_KEY })).toThrow(UnsafeE2eEnvironmentError);
    expect(() => assertSafeE2eServerEnv({ ...safe, LLM_DAILY_LOOKUPS_PER_USER: '999' })).toThrow(/LLM_DAILY_LOOKUPS_PER_USER/);
  });

  it('settings cannot override the pinned LLM values', () => {
    const overrides = e2eWebServerEnv(developerEnv, { ...serverSettings, LLM_PROVIDER: 'openai', LLM_ENABLED: 'false' });
    expect(overrides).toMatchObject(E2E_LLM_ENV);
  });
});

describe('playwright.config.ts', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('starts the web server with the safe environment even when .env selects OpenAI', async () => {
    // Values already in the environment take precedence over .env in process.loadEnvFile.
    vi.stubEnv('LLM_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', SYNTHETIC_KEY);
    vi.stubEnv('LLM_DAILY_LOOKUPS_PER_USER', '999');
    vi.stubEnv('TEST_DATABASE_URL', 'postgresql://e2e:synthetic@localhost:5432/slowko_test');
    vi.stubEnv('DATABASE_URL', 'postgresql://e2e:synthetic@localhost:5432/slowko');

    const { default: config } = await import('../../playwright.config');
    const webServer = Array.isArray(config.webServer) ? config.webServer[0] : config.webServer;
    const effective = effectiveServerEnv(process.env, webServer?.env ?? {});

    expect(effective).toMatchObject({ ...E2E_LLM_ENV, E2E_AUTH_BYPASS: 'true', NODE_ENV: 'test' });
    expect(Object.keys(effective).filter(key => /^openai_/iu.test(key))).toEqual([]);
    expect(parseConfig(effective).llm).toMatchObject({ provider: 'fake', apiKey: null });
  });
});
