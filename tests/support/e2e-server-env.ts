// Environment of the E2E web server (D-47). playwright.config.ts loads the
// developer's .env, which may select the real LLM provider and hold a real
// OpenAI key. Playwright starts the web server with
// `{ ...process.env, ...webServer.env }` and Node's spawn drops keys whose
// value is undefined, so the overrides below win over anything from .env:
// the fake provider, no OPENAI_* variable at all, and the D-27 limits the
// tests rely on. The server enforces the same rule at startup (config.ts).

/** The D-27 defaults, pinned so a .env override cannot change what E2E tests expect. */
export const E2E_LLM_ENV = {
  LLM_PROVIDER: 'fake',
  LLM_ENABLED: 'true',
  LLM_DAILY_LOOKUPS_PER_USER: '30',
  LLM_DAILY_DETAILS_PER_USER: '10',
  LLM_DAILY_TOKENS_PER_USER: '50000',
  LLM_DAILY_BUDGET_USD: '1',
  LLM_MONTHLY_BUDGET_USD: '10',
} as const;

/** Removed from the server environment whatever their case (Windows env names are case-insensitive). */
const OPENAI_VARIABLE = /^openai_/iu;

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The `webServer.env` overrides. Typed as Playwright expects (string values);
 * the undefined entries are deliberate: they remove inherited OPENAI_* keys.
 */
export function e2eWebServerEnv(inherited: Env, settings: Readonly<Record<string, string>>): Record<string, string> {
  const removed = Object.fromEntries(Object.keys(inherited).filter(key => OPENAI_VARIABLE.test(key)).map(key => [key, undefined]));
  return { ...removed, OPENAI_API_KEY: undefined, ...settings, ...E2E_LLM_ENV } as unknown as Record<string, string>;
}

/** What the server process receives: Playwright's merge, then spawn's removal of undefined values. */
export function effectiveServerEnv(inherited: Env, overrides: Env): Record<string, string> {
  const merged: Record<string, string | undefined> = { ...inherited, ...overrides };
  return Object.fromEntries(Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined));
}

export class UnsafeE2eEnvironmentError extends Error {
  override readonly name = 'UnsafeE2eEnvironmentError';
}

/** Fails (naming variables, never values) unless the server env can only use the fake provider. */
export function assertSafeE2eServerEnv(env: Env): void {
  const problems: string[] = [];
  if (env.LLM_PROVIDER !== 'fake') {
    problems.push('LLM_PROVIDER must be "fake"');
  }
  const openAi = Object.keys(env).filter(key => OPENAI_VARIABLE.test(key) && env[key] !== undefined);
  if (openAi.length > 0) {
    problems.push(`${openAi.join(', ')} must not be set`);
  }
  for (const [key, value] of Object.entries(E2E_LLM_ENV)) {
    if (env[key] !== value) {
      problems.push(`${key} must be ${value}`);
    }
  }
  if (problems.length > 0) {
    throw new UnsafeE2eEnvironmentError(`Unsafe E2E web server environment: ${problems.join('; ')}`);
  }
}
