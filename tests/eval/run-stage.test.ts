import { describe, expect, it } from 'vitest';
import {
  costMicroUsd,
  detailsPromptFor,
  estimatedCostMicroUsd,
  estimateRequest,
  lookupPrompt,
  priceForModel,
  shortTranslationPrompt,
  UnknownModelPriceError,
} from '../../server/core/modules/llm/index';
import type { LlmProvider, ProviderRequest, ProviderResult, ProviderUsage } from '../../server/core/modules/llm/index';
import { createFixedClock } from '../support/fixed-clock';
import { createMemoryLlmStore } from '../support/memory-llm-store';
import { createEvalBudget, EvalStop } from './budget';
import { costBreakdown } from './cost-breakdown';
import { evaluationFailures } from './exit-status';
import { createEvalGateway } from './gateway';
import { detailsExpectations } from './golden/details';
import { goldenItem, llmBoundItems } from './golden/morphology';
import { formatSummary } from './report';
import { estimatePlanCostMicroUsd, runStage } from './run-stage';
import { detailsStageLexemes, interleavedModels, PILOT_DETAILS, PILOT_ITEM_IDS, planStage } from './stages';

// Offline: every call goes through the real LLM gateway (step 3.10, D-50) with
// a stub provider and an in-memory ledger. No network, no key, no database.

const FAST = 'gpt-6-luna';
const DETAIL = 'gpt-6.1-sol';
const usage: ProviderUsage = { inputTokens: 900, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 300, reasoningTokens: 0 };
const tags = { verbForm: null, case: 'nom', number: 'sg', gender: null, person: null, tense: null, mood: null, degree: null };

type Responder = (request: ProviderRequest<unknown>, input: Record<string, unknown>) => ProviderResult<unknown> | 'valid';

const twoExamples = [{ pl: 'Pierwsze zdanie.', translation: 'Первое предложение.' }, { pl: 'Drugie zdanie.', translation: 'Второе предложение.' }];
const meaningV2 = { translation: 'перевод', examples: twoExamples, explanation: null, register: null };
const slots = (keys: readonly string[], value: string) => Object.fromEntries(keys.map(key => [key, value]));
const CASES = ['nom', 'gen', 'dat', 'acc', 'inst', 'loc', 'voc'];

/** Complete, schema-valid details v2 outputs (content is placeholder text). */
function validDetailsV2(schemaName: string, lemma: string): unknown {
  switch (schemaName) {
    case 'polish_details_noun': return { meanings: [meaningV2], pluralAgreement: null, sg: { ...slots(CASES, 'forma'), nom: lemma }, pl: { ...slots(CASES, 'formy'), nom: lemma }, notes: null };
    case 'polish_details_adjective': return {
      meanings: [meaningV2],
      sgM: { ...slots(['nom', 'gen', 'dat', 'accAnim', 'accInan', 'inst', 'loc', 'voc'], 'x'), nom: lemma },
      sgF: slots(CASES, 'f'), sgN: slots(CASES, 'n'), plVir: slots(CASES, 'v'), plNonvir: slots(CASES, 'nv'),
      comparative: null, superlative: null, notes: null,
    };
    case 'polish_details_verb': return {
      meanings: [meaningV2],
      nonPast: slots(['sg1', 'sg2', 'sg3', 'pl1', 'pl2', 'pl3'], 'np'),
      past: slots(['sg1m', 'sg1f', 'sg2m', 'sg2f', 'sg3m', 'sg3f', 'sg3n', 'pl1vir', 'pl1nonvir', 'pl2vir', 'pl2nonvir', 'pl3vir', 'pl3nonvir'], 'p'),
      imperative: slots(['sg2', 'pl1', 'pl2'], 'i'),
      aspectPartner: null, notes: null,
    };
    case 'polish_details_other': return { meanings: [meaningV2], forms: [], notes: null };
    default: throw new Error(`unexpected schema ${schemaName}`);
  }
}

function validOutput(request: ProviderRequest<unknown>, input: Record<string, unknown>): unknown {
  const text = String(input.text ?? '');
  const analysis = { lemma: text, pos: 'noun', gender: 'm3', aspect: null, form: text, tags, confidence: 'high' };
  switch (request.schemaName) {
    case 'polish_lookup': return { isPolish: true, suggestion: null, analyses: [{ ...analysis, shortTranslation: 'перевод' }] };
    case 'polish_short_translations': return { items: (input.items as unknown[]).map((_, index) => ({ index, shortTranslation: 'translation' })) };
    default: return validDetailsV2(request.schemaName, String(input.lemma ?? ''));
  }
}

function stubProvider(respond: Responder = () => 'valid') {
  const calls: ProviderRequest<unknown>[] = [];
  const provider: LlmProvider = {
    id: 'stub',
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>> {
      calls.push(request);
      const input = JSON.parse(request.input) as Record<string, unknown>;
      const response = respond(request, input);
      if (response !== 'valid') {
        if (response.kind === 'ok') {
          return { ...response, output: request.schema.parse(response.output) };
        }
        return response as ProviderResult<T>;
      }
      return { kind: 'ok', output: request.schema.parse(validOutput(request, input)), usage, latencyMs: 25 };
    },
  };
  return { provider, calls };
}

/** The harness on the real gateway: stub provider, in-memory ledger. */
function setup(respond?: Responder, store: Parameters<typeof createMemoryLlmStore>[0] = {}) {
  const { provider, calls } = stubProvider(respond);
  const memory = createMemoryLlmStore(store);
  const gateway = createEvalGateway({ store: memory.store, mode: { kind: 'stub', provider }, capMicroUsd: 10_000_000, clock: createFixedClock('2026-11-21T12:00:00Z') });
  return { gateway, calls, ledger: memory.usage };
}

const config = { fastModels: [FAST], detailModels: [DETAIL], capMicroUsd: 250_000 };
const fixedNow = () => new Date('2026-11-14T12:00:00Z');

function firstLookupEstimate(): number {
  const input = lookupPrompt.toModelInput({ key: 'psa', language: 'ru' });
  return estimatedCostMicroUsd(estimateRequest({ instructions: lookupPrompt.instructions, input, schema: lookupPrompt.schema, maxOutputTokens: lookupPrompt.maxOutputTokens }), priceForModel(FAST));
}

describe('runStage: smoke through the gateway', () => {
  it('makes exactly three accounted calls as a system job and charges what the ledger records', async () => {
    const { gateway, calls, ledger } = setup();
    const report = await runStage('smoke', config, { gateway, now: fixedNow });

    // Offline modes run under fake: model ids, so nothing can share a cache key with real output.
    expect(calls.map(call => [call.schemaName, call.model])).toEqual([
      ['polish_lookup', `fake:${FAST}`], ['polish_short_translations', `fake:${FAST}`], ['polish_details_noun', `fake:${DETAIL}`],
    ]);
    expect(report.records.map(record => [record.status, record.accounting, record.source])).toEqual([['ok', 'actual', 'provider'], ['ok', 'actual', 'provider'], ['ok', 'actual', 'provider']]);
    // One reserved-then-settled ledger row per provider call, all system jobs, and the harness counts exactly their charges.
    expect(ledger.map(row => [row.status, row.userId])).toEqual([['succeeded', null], ['succeeded', null], ['succeeded', null]]);
    expect(report.spentMicroUsd).toBe(ledger.reduce((total, row) => total + row.chargedCostMicroUsd, 0));
    expect(report.records.map(record => record.chargedCostMicroUsd)).toEqual(ledger.map(row => row.chargedCostMicroUsd));
    expect(report).toMatchObject({ provider: 'stub', stopReason: null, skippedSteps: 0 });
    // Output limits from the prompt definitions reach the provider.
    expect(calls[2]?.maxOutputTokens).toBe(detailsPromptFor('noun').maxOutputTokens);
  });

  it('uses the production prompt timeouts (no evaluation-only override exists any more)', async () => {
    const { gateway, calls } = setup();
    const report = await runStage('smoke', config, { gateway });
    expect(calls.map(call => [call.schemaName, call.timeoutMs])).toEqual([
      ['polish_lookup', lookupPrompt.timeoutMs],
      ['polish_short_translations', shortTranslationPrompt.timeoutMs],
      ['polish_details_noun', detailsPromptFor('noun').timeoutMs],
    ]);
    expect(lookupPrompt.timeoutMs).toBe(10_000);
    expect(report.timeouts).toEqual({ lookupMs: 10_000, detailsMs: 30_000 });
    expect(report.records[0]).toMatchObject({ timeoutMs: 10_000, productionTimeoutMs: 10_000 });
  });
});

describe('runStage: fail-closed accounting', () => {
  it('aborts before any call when a model has no recorded price', async () => {
    const { gateway, calls } = setup();
    await expect(runStage('smoke', { ...config, fastModels: ['gpt-unpriced'] }, { gateway })).rejects.toThrow(UnknownModelPriceError);
    expect(calls).toHaveLength(0);
  });

  it('charges the estimate (as the gateway does) and stops when usage is unknown', async () => {
    const { gateway, calls, ledger } = setup(() => ({ kind: 'error', error: 'timeout', usage: null, latencyMs: 10_000, httpStatus: null }));
    const report = await runStage('smoke', config, { gateway });
    expect(calls).toHaveLength(1);
    expect(report.stopReason).toBe('usage_unknown');
    expect(report.skippedSteps).toBe(2);
    expect(report.records[0]).toMatchObject({ status: 'provider_error', errorKind: 'timeout', accounting: 'estimate', chargedCostMicroUsd: firstLookupEstimate() });
    expect(ledger[0]).toMatchObject({ status: 'failed', chargedCostMicroUsd: firstLookupEstimate() });
    expect(report.spentMicroUsd).toBe(firstLookupEstimate());
  });

  it('does not start at all when the whole plan\'s estimate exceeds the cap', async () => {
    const { gateway, calls, ledger } = setup();
    const plannedEstimate = estimatePlanCostMicroUsd(planStage('smoke', config));
    const report = await runStage('smoke', { ...config, capMicroUsd: plannedEstimate - 1 }, { gateway });
    expect(calls).toHaveLength(0);
    expect(ledger).toHaveLength(0);
    expect(report).toMatchObject({ stopReason: 'plan_exceeds_cap', skippedSteps: 3, spentMicroUsd: 0, plannedEstimateMicroUsd: plannedEstimate });
  });

  it('stops when the actual cost exceeds the estimate (estimates no longer trustworthy)', async () => {
    const huge: ProviderUsage = { inputTokens: 200_000, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    const { gateway, calls } = setup((request, input) => ({ kind: 'ok', output: validOutput(request, input), usage: huge, latencyMs: 5 }));
    const report = await runStage('smoke', { ...config, capMicroUsd: 3_000_000 }, { gateway });
    expect(calls).toHaveLength(1);
    expect(report.stopReason).toBe('actual_cost_exceeded_estimate');
  });

  it('charges the estimate and stops when reported usage cannot be priced (beyond the short-context limit)', async () => {
    const longContext: ProviderUsage = { inputTokens: 300_000, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    const { gateway, calls } = setup((request, input) => ({ kind: 'ok', output: validOutput(request, input), usage: longContext, latencyMs: 5 }));
    const report = await runStage('smoke', config, { gateway });
    expect(calls).toHaveLength(1);
    expect(report.stopReason).toBe('accounting_error:RangeError');
    expect(report.records[0]).toMatchObject({ accounting: 'estimate', chargedCostMicroUsd: firstLookupEstimate() });
  });

  it('stops on account-level provider errors (charged 0 by the gateway, D-45)', async () => {
    const zero: ProviderUsage = { inputTokens: 0, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    const { gateway, calls } = setup(() => ({ kind: 'error', error: 'insufficient_quota', usage: zero, latencyMs: 5, httpStatus: 429 }));
    const report = await runStage('smoke', config, { gateway });
    expect(calls).toHaveLength(1);
    expect(report.stopReason).toBe('provider_insufficient_quota');
    expect(report.records[0]).toMatchObject({ chargedCostMicroUsd: 0 });
  });

  it('records billed but invalid output as a schema failure and keeps going', async () => {
    const { gateway, calls } = setup(request => (request.schemaName === 'polish_lookup'
      ? { kind: 'error', error: 'invalid_output', usage, latencyMs: 5, httpStatus: null }
      : 'valid'));
    const report = await runStage('smoke', config, { gateway });
    expect(calls).toHaveLength(3);
    expect(report.records[0]).toMatchObject({ status: 'schema_invalid', errorKind: 'invalid_output', accounting: 'actual' });
    expect(report.scores[0]?.score.ok).toBe(false);
  });

  it('stops when the gateway refuses the reservation, and the provider is never called', async () => {
    const { gateway, calls, ledger } = setup(undefined, { refuseBudget: true });
    const report = await runStage('smoke', config, { gateway });
    expect(calls).toHaveLength(0);
    expect(ledger.map(row => row.status)).toEqual(['refused_budget']);
    expect(report.records[0]).toMatchObject({ status: 'refused', chargedCostMicroUsd: 0 });
    expect(report.stopReason).toBe('gateway_refused_budget');
    expect(report.skippedSteps).toBe(2);
  });
});

// Regression (review finding 2): partial results survive failures after paid calls.
describe('runStage: failures after paid calls', () => {
  it('records a provider exception as a charged call (the gateway charges the estimate) and stops', async () => {
    let call = 0;
    const { gateway } = setup(() => {
      call += 1;
      if (call === 2) {
        throw new TypeError('provider bug');
      }
      return 'valid';
    });
    const report = await runStage('smoke', config, { gateway });
    expect(report.records.map(record => [record.status, record.accounting])).toEqual([['ok', 'actual'], ['provider_error', 'estimate']]);
    expect(report.stopReason).toBe('usage_unknown');
    expect(report.skippedSteps).toBe(1);
    expect(report.spentMicroUsd).toBe(report.records.reduce((total, record) => total + record.chargedCostMicroUsd, 0));
  });

  it('counts a call whose settlement failed at its estimate (the ledger row stays reserved) and stops', async () => {
    const { gateway, ledger } = setup(undefined, { failSettlement: true });
    const report = await runStage('smoke', config, { gateway });
    expect(ledger.map(row => row.status)).toEqual(['reserved']);
    expect(report.records[0]).toMatchObject({ status: 'provider_error', accounting: 'estimate', chargedCostMicroUsd: firstLookupEstimate() });
    expect(report.stopReason).toBe('gateway_unsettled');
    expect(report.spentMicroUsd).toBe(ledger[0]?.chargedCostMicroUsd);
  });
});

// Regression (review finding 4): expected vs. completed cases per model.
describe('runStage: completeness', () => {
  const twoFast = { fastModels: [FAST, 'gpt-6.1-terra'], detailModels: [DETAIL], capMicroUsd: 1_000_000 };

  it('passes run_complete only when every planned case ran', async () => {
    const { gateway } = setup();
    const report = await runStage('pilot', twoFast, { gateway });
    expect(report.lookupMetrics.map(entry => [entry.model, entry.completeness.value])).toEqual([[FAST, 1], ['gpt-6.1-terra', 1]]);
    expect(report.lookupMetrics.every(entry => entry.gates.find(gate => gate.name === 'run_complete')?.passed)).toBe(true);
  });

  it('scores details, keeps manual-review rows separate, and renders every summary section', async () => {
    const { gateway } = setup();
    const report = await runStage('pilot', twoFast, { gateway });
    expect(report.detailsScores.map(score => score.lexeme).sort()).toEqual([...PILOT_DETAILS].sort());
    expect(report.detailsRows.length).toBeGreaterThan(0);
    expect(report.lookupMetrics[0]?.latency.calls).toBe(PILOT_ITEM_IDS.length);
    expect(report.lookupMetrics[0]?.latencyWarm.calls).toBe(PILOT_ITEM_IDS.length - 1);
    const summary = formatSummary(report);
    for (const heading of ['Schema validity', 'Lookup: linguistic correctness', 'Details: linguistic correctness', 'Manual review pending', 'Truncation and output headroom', 'Token-cap analysis', '### Per word', '| amb-mam | A-amb |', 'through the LLM gateway as a system job']) {
      expect(summary).toContain(heading);
    }
  });

  it('fails run_complete for a run cut short, including models that never ran', async () => {
    // The first call costs more than estimated, so the guard stops after it.
    const overrun: ProviderUsage = { inputTokens: 200_000, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens: 0, reasoningTokens: 0 };
    let call = 0;
    const { gateway } = setup((request, input) => (call++ === 0 ? { kind: 'ok', output: validOutput(request, input), usage: overrun, latencyMs: 5 } : 'valid'));
    const report = await runStage('pilot', twoFast, { gateway });
    expect(report.stopReason).toBe('actual_cost_exceeded_estimate');
    const byModel = new Map(report.lookupMetrics.map(entry => [entry.model, entry]));
    expect(byModel.get(FAST)?.completeness).toMatchObject({ denominator: PILOT_ITEM_IDS.length });
    expect(byModel.get(FAST)?.completeness.value).toBeLessThan(1);
    expect(byModel.get('gpt-6.1-terra')?.completeness).toMatchObject({ numerator: 0, denominator: PILOT_ITEM_IDS.length });
    for (const entry of report.lookupMetrics) {
      expect(entry.gates.find(gate => gate.name === 'run_complete')?.passed).toBe(false);
    }
  });

  it('makes a fresh provider call for every repetition (distinct cache keys), never a cache hit', async () => {
    const { gateway, calls, ledger } = setup();
    const items = llmBoundItems.length;
    const report = await runStage('full', { fastModels: [FAST], detailModels: [DETAIL], capMicroUsd: 3_000_000 }, { gateway });
    expect(calls.filter(call => call.schemaName === 'polish_lookup')).toHaveLength(items * 2);
    expect(ledger.some(row => row.status === 'cache_hit')).toBe(false);
    expect(report.records.every(record => record.source === 'provider')).toBe(true);
    expect(report.lookupMetrics[0]?.stability).not.toBeNull();
  });
});

describe('runStage: production timeout diagnostics', () => {
  it('counts lookups slower than the 10 s production timeout', async () => {
    let call = 0;
    const { gateway } = setup((request, input) => {
      if (request.schemaName !== 'polish_lookup') {
        return 'valid';
      }
      call += 1;
      return { kind: 'ok', output: validOutput(request, input), usage, latencyMs: call % 2 === 0 ? 12_500 : 3_000 };
    });
    const report = await runStage('pilot', { fastModels: [FAST], detailModels: [DETAIL], capMicroUsd: 1_000_000 }, { gateway });
    const entry = report.lookupMetrics[0];
    expect(entry?.overProductionTimeout).toMatchObject({ numerator: 14, denominator: 29 });
    expect(entry?.latency.withinTarget.numerator).toBe(15);
    expect(formatSummary(report)).toContain('slower than the 10 s production timeout: 48.3% (14/29)');
  });
});

describe('details-only stage', () => {
  const detailsConfig = { fastModels: [FAST], detailModels: ['gpt-6.1-terra'], capMicroUsd: 250_000 };

  it('plans every golden details lexeme on every detail model, models alternating per lexeme', () => {
    const models = ['gpt-6.1-terra', FAST];
    const plan = planStage('details', { ...detailsConfig, detailModels: models });
    const lexemes = detailsStageLexemes();
    expect(lexemes).toHaveLength(detailsExpectations.length);
    expect(plan).toHaveLength(lexemes.length * 2);
    for (const model of models) {
      expect(plan.filter(step => step.model === model).map(step => (step.type === 'details' ? step.lexeme.lemma : ''))).toEqual(lexemes.map(lexeme => lexeme.lemma));
    }
    expect(plan.slice(0, 4).map(step => step.model)).toEqual(['gpt-6.1-terra', FAST, FAST, 'gpt-6.1-terra']);
  });

  // Owner request 2026-11-18: a v2 details smoke run on 6 lexemes × Terra and Luna, under a run-specific cap.
  it('details smoke subset: 12 calls in the given order, worst case within a $0.17 run cap (stage maximum unchanged)', () => {
    const lemmas = ['zamek', 'iść', 'dobry', 'bać się', 'drzwi', 'móc'];
    const plan = planStage('details', { ...detailsConfig, detailModels: ['gpt-6.1-terra', FAST], detailsLexemes: lemmas });
    expect(plan).toHaveLength(12);
    expect(plan.map(step => (step.type === 'details' ? `${step.lexeme.lemma}:${step.model}` : ''))).toEqual([
      'zamek:gpt-6.1-terra', `zamek:${FAST}`, `iść:${FAST}`, 'iść:gpt-6.1-terra', 'dobry:gpt-6.1-terra', `dobry:${FAST}`,
      `bać się:${FAST}`, 'bać się:gpt-6.1-terra', 'drzwi:gpt-6.1-terra', `drzwi:${FAST}`, `móc:${FAST}`, 'móc:gpt-6.1-terra',
    ]);
    expect(estimatePlanCostMicroUsd(plan)).toBeLessThanOrEqual(170_000);
    expect(() => planStage('details', { ...detailsConfig, detailsLexemes: ['kot'] })).toThrow(/not in the details set/u);
  });

  it('flags details slower than the 30 s production timeout', async () => {
    const { gateway } = setup((request, input) => ({ kind: 'ok', output: validOutput(request, input), usage, latencyMs: 45_000 }));
    // 19 lexemes are above the $0.25 stage cap at worst-case estimates (it would fail closed); raise it for this test.
    const report = await runStage('details', { ...detailsConfig, capMicroUsd: 1_000_000 }, { gateway });
    expect(formatSummary(report)).toContain('YES (> 30 s)');
    expect(formatSummary(report)).toContain('### Details per call');
  });
});

// D-40 / owner D1: the two v1 failures (examples written into the explanation,
// `examples: []`) replayed in the v2 shape.
describe('details v2: content completeness (replayed v1 failures)', () => {
  const detailsConfig = { fastModels: [FAST], detailModels: ['gpt-6.1-terra'], capMicroUsd: 1_000_000 };
  const zamekMeanings = [
    { translation: 'замок', examples: [], explanation: 'Укреплённое историческое здание. «Zwiedzamy stary zamek.» — «Мы осматриваем старый замок».', register: 'neutral' },
    { translation: 'замок', examples: [], explanation: 'Механизм для запирания двери. «Klucz nie pasuje do zamka.» — «Ключ не подходит к замку».', register: 'neutral' },
    { translation: 'молния', examples: [], explanation: 'Застёжка на одежде. «Zamek w kurtce się zepsuł.» — «Молния на куртке сломалась».', register: 'neutral' },
  ];
  const iscMeanings = [
    { translation: 'идти', examples: [], explanation: 'Передвигаться пешком. Idę do domu. — Я иду домой.', register: 'neutral' },
    { translation: 'идти, проходить', examples: [], explanation: 'Происходить. Praca idzie dobrze. — Работа идёт хорошо.', register: 'neutral' },
  ];

  function replay(request: ProviderRequest<unknown>, input: Record<string, unknown>): ProviderResult<unknown> | 'valid' {
    if (!request.schemaName.startsWith('polish_details_')) {
      return 'valid';
    }
    const valid = validDetailsV2(request.schemaName, String(input.lemma)) as Record<string, unknown>;
    if (input.lemma === 'zamek') {
      return { kind: 'ok', output: { ...valid, meanings: zamekMeanings }, usage, latencyMs: 25 };
    }
    if (input.lemma === 'iść') {
      return { kind: 'ok', output: { ...valid, meanings: iscMeanings }, usage, latencyMs: 25 };
    }
    return 'valid';
  }

  it('rejects them as content_incomplete (not schema-invalid), keeps every other call, and fails the evaluation', async () => {
    const { gateway } = setup(replay);
    const report = await runStage('details', detailsConfig, { gateway });
    const failed = report.records.filter(record => record.status !== 'ok');
    expect(failed.map(record => [record.subject, record.status])).toEqual([['iść verb impf', 'content_incomplete'], ['zamek noun m3', 'content_incomplete']]);
    // The gateway passes the failure category, not refine's detailed reason.
    expect(failed[1]?.refineReason).toBe('content_incomplete');
    expect(report.records.filter(record => record.status === 'schema_invalid')).toHaveLength(0);

    const layers = report.detailsLayers[0];
    expect(layers?.schemaValid.value).toBe(1);
    expect(layers?.contentComplete).toMatchObject({ numerator: detailsExpectations.length - 2, denominator: detailsExpectations.length });

    const failures = evaluationFailures(report);
    expect(failures).toEqual(expect.arrayContaining([
      'details zamek noun m3 [gpt-6.1-terra]: content_incomplete (content_incomplete)',
      expect.stringMatching(/^details gpt-6\.1-terra content_complete: /),
    ]));
    const summary = formatSummary(report);
    expect(summary).toContain('content incomplete');
    expect(summary).toContain('Details: validation layers');
  });

  it('reports a p95 above the 15 s PRD target as a failed check', async () => {
    const { gateway } = setup((request, input) => (request.schemaName.startsWith('polish_details_')
      ? { kind: 'ok', output: validDetailsV2(request.schemaName, String(input.lemma)), usage, latencyMs: 18_000 }
      : 'valid'));
    const report = await runStage('details', detailsConfig, { gateway });
    expect(evaluationFailures(report)).toContain('details gpt-6.1-terra latency p95 18000 ms > PRD target 15000 ms');
    expect(evaluationFailures(report).some(failure => failure.includes('over the production timeout'))).toBe(false);
  });
});

describe('evaluationFailures (exit status)', () => {
  it('fails an incomplete run and every failed gate, after the report exists', async () => {
    const { gateway } = setup(() => ({ kind: 'error', error: 'timeout', usage: null, latencyMs: 30_000, httpStatus: null }));
    const report = await runStage('pilot', { fastModels: [FAST], detailModels: [DETAIL], capMicroUsd: 1_000_000 }, { gateway });
    const failures = evaluationFailures(report);
    expect(failures).toEqual(expect.arrayContaining(['stopped: usage_unknown', expect.stringMatching(/^incomplete: \d+ of 35 planned steps skipped$/)]));
    expect(failures.some(failure => failure.includes('completeness gate run_complete'))).toBe(true);
    expect(formatSummary(report)).toContain('Evaluation result: FAIL');
  });

  it('fails schema-valid but linguistically wrong outputs and missed details targets', async () => {
    const { gateway } = setup(); // stub analyses use the input as lemma: schema-valid, mostly wrong
    const report = await runStage('pilot', { fastModels: [FAST], detailModels: [DETAIL], capMicroUsd: 1_000_000 }, { gateway });
    const failures = evaluationFailures(report);
    expect(failures.some(failure => failure.includes('schema gate'))).toBe(false);
    expect(failures.some(failure => failure.includes('correctness gate tier_a_lemma_recall'))).toBe(true);
    expect(failures.some(failure => failure.startsWith(`details ${DETAIL} form_recall`))).toBe(true);
  });

  it('passes only when the run is complete and every mandatory check passes', async () => {
    const { gateway } = setup();
    const base = await runStage('pilot', { fastModels: [FAST], detailModels: [DETAIL], capMicroUsd: 1_000_000 }, { gateway });
    const perfect = {
      ...base,
      lookupMetrics: base.lookupMetrics.map(entry => ({ ...entry, gates: entry.gates.map(gate => ({ ...gate, passed: true })) })),
      detailsMetrics: base.detailsMetrics.map(entry => ({
        ...entry,
        formRecall: { numerator: 1, denominator: 1, value: 1 },
        v2FormRecall: { numerator: 1, denominator: 1, value: 1 },
        absentChecks: { numerator: 1, denominator: 1, value: 1 },
        aspectPartnerAccuracy: { numerator: 1, denominator: 1, value: 1 },
        meaningChecks: { numerator: 1, denominator: 1, value: 1 },
      })),
    };
    expect(evaluationFailures(perfect)).toEqual([]);
    expect(evaluationFailures({ ...perfect, skippedSteps: 1 })).toEqual(['incomplete: 1 of 35 planned steps skipped']);
  });
});

describe('costBreakdown', () => {
  it('splits cost into cache reads, cache writes (with premium), plain input, and output', () => {
    const price = priceForModel('gpt-6-luna');
    const callUsage: ProviderUsage = { inputTokens: 1039, cachedInputTokens: 0, cacheWrite30mTokens: 1036, cacheWrite12hTokens: 0, outputTokens: 276, reasoningTokens: 100 };
    const parts = costBreakdown(callUsage, price);
    expect(parts).toMatchObject({ plainInputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 1036, outputTokens: 276 });
    expect(parts.cacheWritePremiumMicroUsd).toBeCloseTo(1036 * (0.125 - 0.1), 6);
    const sumParts = parts.plainInputMicroUsd + parts.cacheReadMicroUsd + parts.cacheWriteMicroUsd + parts.outputMicroUsd;
    expect(Math.ceil(sumParts - 1e-9)).toBe(costMicroUsd(callUsage, price));
  });
});

describe('createEvalBudget', () => {
  it('authorizes only while spent + estimate stays within the cap, then stays stopped', () => {
    const budget = createEvalBudget(100);
    budget.authorize(60);
    budget.settle(60);
    budget.authorize(40);
    expect(() => budget.authorize(41)).toThrow(EvalStop);
    expect(budget.stopReason()).toBe('cap_reached');
    expect(() => budget.authorize(0)).toThrow(EvalStop);
  });

  it('keeps the first stop reason', () => {
    const budget = createEvalBudget(100);
    budget.stop('usage_unknown');
    budget.stop('provider_auth');
    expect(budget.stopReason()).toBe('usage_unknown');
  });

  it('rejects invalid caps and charges', () => {
    expect(() => createEvalBudget(0)).toThrow(RangeError);
    expect(() => createEvalBudget(100).settle(-1)).toThrow(RangeError);
  });
});

describe('planStage', () => {
  it('smoke is exactly three calls: lookup, short translation, details', () => {
    expect(planStage('smoke', config).map(step => step.type)).toEqual(['lookup', 'translation', 'details']);
  });

  // The pilot grew from 10–15 to 29 words by owner decision (2026-11-16) so the
  // ambiguity gate is meaningful; this test previously asserted 10–15.
  it('pilot runs the approved 29 words on every fast model plus 6 details per detail model', () => {
    const plan = planStage('pilot', { fastModels: [FAST, 'gpt-6.1-terra'], detailModels: ['gpt-6.1-terra'] });
    expect(PILOT_ITEM_IDS).toHaveLength(29);
    expect(PILOT_ITEM_IDS.filter(id => goldenItem(id).tier === 'A-amb')).toHaveLength(8);
    expect(plan.filter(step => step.type === 'lookup')).toHaveLength(58);
    expect(plan.filter(step => step.type === 'details')).toHaveLength(6);
    expect(plan.filter(step => step.type === 'details').every(step => step.model === 'gpt-6.1-terra')).toBe(true);
  });

  // Pilot refinement 5: a fair comparison (identical inputs, alternating order).
  it('gives both fast models identical inputs and alternates which runs first', () => {
    const lookups = planStage('pilot', { fastModels: [FAST, 'gpt-6.1-terra'], detailModels: [DETAIL] })
      .flatMap(step => (step.type === 'lookup' ? [step] : []));
    for (const model of [FAST, 'gpt-6.1-terra']) {
      expect(lookups.filter(step => step.model === model).map(step => [step.item.id, step.language, step.repetition]))
        .toEqual(PILOT_ITEM_IDS.map(id => [id, 'ru', 1]));
    }
    const firstOfPair = lookups.filter((_, index) => index % 2 === 0).map(step => step.model);
    expect(firstOfPair.slice(0, 4)).toEqual([FAST, 'gpt-6.1-terra', FAST, 'gpt-6.1-terra']);
    expect(interleavedModels([FAST, 'gpt-6.1-terra'], 1)).toEqual(['gpt-6.1-terra', FAST]);
  });

  // Pilot refinement 6: the cap covers every planned call at its worst-case estimate.
  it('the approved pilot configuration fits its $0.75 cap at worst-case estimates', () => {
    const plan = planStage('pilot', { fastModels: [FAST, 'gpt-6.1-terra'], detailModels: ['gpt-6.1-terra'] });
    expect(plan).toHaveLength(64);
    expect(estimatePlanCostMicroUsd(plan)).toBeLessThanOrEqual(750_000);
  });

  it('full never sends locally rejected items, repeats lookups twice, and plans only production features', () => {
    const plan = planStage('full', config);
    const lookups = plan.filter(step => step.type === 'lookup');
    expect(lookups).toHaveLength(llmBoundItems.length * 2);
    expect(plan.some(step => step.type === 'lookup' && step.item.localReject)).toBe(false);
    expect(new Set(plan.map(step => step.type))).toEqual(new Set(['lookup', 'translation', 'details']));
  });
});
