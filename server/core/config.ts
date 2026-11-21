import { z } from 'zod';
import { priceForModel, UnknownModelPriceError, usdToMicroUsd } from './modules/llm/index';
import type { LlmLimits } from './modules/llm/index';

const booleanFlag = z.enum(['true', 'false']).default('false').transform(value => value === 'true');
const enabledFlag = z.enum(['true', 'false']).default('true').transform(value => value === 'true');
const count = (fallback: number) => z.coerce.number().int().min(0).max(1_000_000).default(fallback);
const usd = (fallback: number) => z.coerce.number().min(0).max(10_000).default(fallback);
const modelId = (fallback: string) => z.string().trim().regex(/^[\w.:-]{1,64}$/u, 'must be a model id').default(fallback);

// Variables are added here together with the features that need them.
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// or postgresql:// URL' }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  BETTER_AUTH_SECRET: z.string().min(32, 'must be at least 32 characters'),
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL' }),
  GOOGLE_CLIENT_ID: z.string().trim().min(1, 'is required'),
  GOOGLE_CLIENT_SECRET: z.string().trim().min(1, 'is required'),
  ALLOWED_EMAILS: z.string().default(''),
  E2E_AUTH_BYPASS: booleanFlag,
  // LLM (Phase 3 step 3.5). Models default to D-42; limits default to D-27.
  LLM_PROVIDER: z.enum(['fake', 'openai']).default('fake'),
  OPENAI_API_KEY: z.string().trim().min(1, 'must not be empty').optional(),
  OPENAI_MODEL_FAST: modelId('gpt-6-luna'),
  OPENAI_MODEL_DETAIL: modelId('gpt-6.1-terra'),
  LLM_ENABLED: enabledFlag,
  LLM_DAILY_LOOKUPS_PER_USER: count(30),
  LLM_DAILY_DETAILS_PER_USER: count(10),
  LLM_DAILY_TOKENS_PER_USER: count(50_000),
  LLM_DAILY_BUDGET_USD: usd(1),
  LLM_MONTHLY_BUDGET_USD: usd(10),
});

export type LlmConfig = Readonly<{
  /** `fake` serves recorded fixtures and placeholders; refused in production. */
  provider: 'fake' | 'openai';
  /** Server-only secret; set only for `openai`. Never logged or returned. */
  apiKey: string | null;
  /** Real model ids (D-42); every one has a recorded price (checked at startup). */
  models: Readonly<{ fast: string; detail: string }>;
  /** Kill switch for uncached LLM work (cache hits are still served). */
  enabled: boolean;
  limits: LlmLimits;
}>;

export type AppConfig = Readonly<{
  nodeEnv: 'development' | 'test' | 'production';
  database: Readonly<{ url: string; poolMax: number }>;
  auth: Readonly<{
    secret: string;
    baseUrl: string;
    googleClientId: string;
    googleClientSecret: string;
  }>;
  /** Raw ALLOWED_EMAILS entries; validated and normalized by the identity module. */
  allowedEmails: readonly string[];
  /** True only when NODE_ENV=test and E2E_AUTH_BYPASS=true (see parseConfig). */
  e2eAuthBypass: boolean;
  llm: LlmConfig;
}>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/**
 * Parses configuration from an environment record. Error messages name the
 * offending variables but never include their values, because values such as
 * DATABASE_URL or BETTER_AUTH_SECRET are credentials.
 */
export function parseConfig(env: Readonly<Record<string, string | undefined>>): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map(issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Invalid environment configuration. ${details}`);
  }
  const parsed = result.data;

  // AGENTS.md security rule 9. The bypass route is also absent from production
  // builds (it is only compiled into the e2e build), so this is a second layer.
  if (parsed.E2E_AUTH_BYPASS && parsed.NODE_ENV !== 'test') {
    throw new ConfigError('Invalid environment configuration. E2E_AUTH_BYPASS: may only be enabled when NODE_ENV=test');
  }

  // D-47: the E2E server must never reach a paid provider. The bypass flag
  // marks the E2E server, so it requires the fake provider and no API key at
  // all; startup fails (server/plugins/container.ts) before any request.
  if (parsed.E2E_AUTH_BYPASS && parsed.LLM_PROVIDER !== 'fake') {
    throw new ConfigError('Invalid environment configuration. LLM_PROVIDER: must be "fake" when E2E_AUTH_BYPASS=true');
  }
  if (parsed.E2E_AUTH_BYPASS && parsed.OPENAI_API_KEY !== undefined) {
    throw new ConfigError('Invalid environment configuration. OPENAI_API_KEY: must not be set when E2E_AUTH_BYPASS=true');
  }

  // Plan P-8: deterministic fixtures must never answer real users.
  if (parsed.LLM_PROVIDER === 'fake' && parsed.NODE_ENV === 'production') {
    throw new ConfigError('Invalid environment configuration. LLM_PROVIDER: "fake" is not allowed when NODE_ENV=production');
  }
  if (parsed.LLM_PROVIDER === 'openai' && parsed.OPENAI_API_KEY === undefined) {
    throw new ConfigError('Invalid environment configuration. OPENAI_API_KEY: is required when LLM_PROVIDER=openai');
  }
  // Plan P-9: every configured model must be priced, or accounting cannot fail closed.
  for (const [name, model] of [['OPENAI_MODEL_FAST', parsed.OPENAI_MODEL_FAST], ['OPENAI_MODEL_DETAIL', parsed.OPENAI_MODEL_DETAIL]] as const) {
    try {
      priceForModel(model);
    }
    catch (error) {
      if (error instanceof UnknownModelPriceError) {
        throw new ConfigError(`Invalid environment configuration. ${name}: has no recorded price (model-prices.ts)`);
      }
      throw error;
    }
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    database: { url: parsed.DATABASE_URL, poolMax: parsed.DATABASE_POOL_MAX },
    auth: {
      secret: parsed.BETTER_AUTH_SECRET,
      baseUrl: new URL(parsed.BETTER_AUTH_URL).origin,
      googleClientId: parsed.GOOGLE_CLIENT_ID,
      googleClientSecret: parsed.GOOGLE_CLIENT_SECRET,
    },
    allowedEmails: parsed.ALLOWED_EMAILS.split(',').map(entry => entry.trim()).filter(entry => entry !== ''),
    e2eAuthBypass: parsed.E2E_AUTH_BYPASS,
    llm: {
      provider: parsed.LLM_PROVIDER,
      apiKey: parsed.LLM_PROVIDER === 'openai' ? parsed.OPENAI_API_KEY ?? null : null,
      models: { fast: parsed.OPENAI_MODEL_FAST, detail: parsed.OPENAI_MODEL_DETAIL },
      enabled: parsed.LLM_ENABLED,
      limits: {
        requestsPerDay: { lookup: parsed.LLM_DAILY_LOOKUPS_PER_USER, details: parsed.LLM_DAILY_DETAILS_PER_USER },
        tokensPerDay: parsed.LLM_DAILY_TOKENS_PER_USER,
        dailyBudgetMicroUsd: usdToMicroUsd(parsed.LLM_DAILY_BUDGET_USD),
        monthlyBudgetMicroUsd: usdToMicroUsd(parsed.LLM_MONTHLY_BUDGET_USD),
      },
    },
  };
}
