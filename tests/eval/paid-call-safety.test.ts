import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as llmModule from '../../server/core/modules/llm/index';
import { LlmUnavailableError } from '../../server/core/shared/errors';
import { createFixedClock } from '../support/fixed-clock';
import { createMemoryLlmStore } from '../support/memory-llm-store';
import { EvalConfigError } from './config';
import { createEvalGateway, SYSTEM_JOB } from './gateway';
import { runLiveStage } from './live/run-live-stage';
import { runStage } from './run-stage';

// Paid-call invariants of the evaluation harness (step 3.10, D-50). Every key
// here is synthetic; nothing reads the developer's real .env values, and a
// fetch spy fails the test on any outgoing request.

const SYNTHETIC_KEY = `sk-proj-${'EvalSyntheticNotARealKey0'.repeat(3)}`;
const config = { fastModels: ['gpt-6-luna'], detailModels: ['gpt-6.1-terra'], capMicroUsd: 250_000 };
const clock = createFixedClock('2026-11-21T12:00:00Z');

function networkSpy() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('network access is forbidden in offline evaluation tests');
  });
}

function sourcesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourcesUnder(path) : entry.name.endsWith('.ts') ? [path] : [];
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('no direct provider path', () => {
  it('the llm module exports no constructor for a real provider: only createLlmModule builds one', () => {
    expect('createOpenAiProvider' in llmModule).toBe(false);
    expect(Object.keys(llmModule).filter(name => /^create\w*Provider$/u.test(name))).toEqual(['createFakeProvider']);
  });

  it('no evaluation source imports the OpenAI SDK, the adapter, or llm internals', () => {
    const root = resolve(import.meta.dirname);
    const offenders = sourcesUnder(root).filter((path) => {
      if (path.endsWith('paid-call-safety.test.ts')) {
        return false;
      }
      const text = readFileSync(path, 'utf8');
      return /from 'openai'|createOpenAiProvider|modules\/llm\/(infrastructure|application|domain)\//u.test(text);
    });
    expect(offenders.map(path => relative(root, path))).toEqual([]);
  });
});

describe('offline evaluation', () => {
  it('never reaches OpenAI, even when the inherited environment selects it with a real-looking key', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai');
    vi.stubEnv('OPENAI_API_KEY', SYNTHETIC_KEY);
    vi.stubEnv('LLM_EVAL_LIVE', 'smoke');
    const fetch = networkSpy();
    const memory = createMemoryLlmStore();
    const gateway = createEvalGateway({ store: memory.store, mode: { kind: 'fake' }, capMicroUsd: config.capMicroUsd, clock });

    const report = await runStage('smoke', config, { gateway });

    expect(fetch).not.toHaveBeenCalled();
    expect(report.provider).toBe('fake');
    expect(report.records.map(record => record.status)).toEqual(['ok', 'ok', 'ok']);
    // The recorded fixtures under fake: model ids, accounted in the ledger as system jobs.
    expect(memory.usage.map(row => [row.model, row.userId, row.status])).toEqual([
      ['fake:gpt-6-luna', null, 'succeeded'],
      ['fake:gpt-6-luna', null, 'succeeded'],
      ['fake:gpt-6.1-terra', null, 'succeeded'],
    ]);
  });
});

describe('live path', () => {
  const liveConfig = { ...config, stage: 'smoke' as const, apiKey: SYNTHETIC_KEY, outputDir: 'eval-results' };

  it('refuses to run unless LLM_EVAL_LIVE names the stage, before touching the database or any provider', async () => {
    const fetch = networkSpy();
    for (const env of [{}, { LLM_EVAL_LIVE: 'true' }, { LLM_EVAL_LIVE: 'pilot' }]) {
      await expect(runLiveStage(liveConfig, env)).rejects.toThrow(EvalConfigError);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('builds the real adapter only inside the gateway, which reserves (and here refuses) before any request', async () => {
    const fetch = networkSpy();
    const memory = createMemoryLlmStore({ refuseBudget: true });
    const gateway = createEvalGateway({ store: memory.store, mode: { kind: 'live', apiKey: SYNTHETIC_KEY }, capMicroUsd: 1, clock });
    const llm = gateway.forModel('gpt-6-luna');
    expect(llm.providerId).toBe('openai');

    await expect(llm.lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, SYSTEM_JOB)).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(fetch).not.toHaveBeenCalled();
    expect(memory.usage.map(row => [row.status, row.userId, row.model])).toEqual([['refused_budget', null, 'gpt-6-luna']]);
  });

  it('passes the stage cap to the gateway as its daily and monthly budget (refusal itself: integration test)', async () => {
    const memory = createMemoryLlmStore();
    const reservations: number[] = [];
    const store = { ...memory.store, async reserve(...args: Parameters<typeof memory.store.reserve>) {
      reservations.push(args[1].dailyBudgetMicroUsd, args[1].monthlyBudgetMicroUsd);
      return memory.store.reserve(...args);
    } };
    const gateway = createEvalGateway({ store, mode: { kind: 'fake' }, capMicroUsd: 123_456, clock });
    await gateway.forModel('gpt-6-luna').lookup({ key: 'psa', language: 'ru', morphRevision: 0 }, SYSTEM_JOB);
    expect(reservations).toEqual([123_456, 123_456]);
  });
});
