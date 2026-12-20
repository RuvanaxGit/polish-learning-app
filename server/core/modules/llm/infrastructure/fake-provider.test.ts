import { describe, expect, it } from 'vitest';
import type { PromptDefinition } from '../domain/prompt';
import { lookupFixtures } from '../fixtures/lookup.fixtures';
import { detailsPromptFor } from '../prompts/details.v2';
import type { DetailsV2PromptInput } from '../prompts/details.v2';
import { lookupAnalysisOnlyPrompt } from '../prompts/lookup-analysis-only.v1';
import { lookupPrompt } from '../prompts/lookup.v1';
import { shortTranslationPrompt } from '../prompts/short-translation.v1';
import { createFakeProvider } from './fake-provider';

const provider = createFakeProvider();

async function complete<I, O, R>(prompt: PromptDefinition<I, O, R>, input: I) {
  const result = await provider.complete({
    model: 'fake:gpt-6-luna',
    instructions: prompt.instructions,
    input: prompt.toModelInput(input),
    schema: prompt.schema,
    schemaName: prompt.schemaName,
    maxOutputTokens: prompt.maxOutputTokens,
    timeoutMs: prompt.timeoutMs,
  });
  if (result.kind !== 'ok') {
    throw new Error(`fake provider returned ${result.kind}`);
  }
  return { result, refined: prompt.refine(result.output, input) };
}

describe('fake provider', () => {
  it('serves the recorded fixture for its exact request', async () => {
    const fixture = lookupFixtures.find(entry => entry.id === 'noun-psa');
    if (!fixture) {
      throw new Error('fixture missing');
    }
    const { result } = await complete(lookupPrompt, fixture.input);
    expect(result.output).toEqual(fixture.output);
    expect(result.usage?.inputTokens).toBeGreaterThan(0);
    expect(result.usage?.outputTokens).toBeGreaterThan(0);
  });

  it('answers any other word with a marked placeholder that passes schema and refine', async () => {
    const { refined } = await complete(lookupPrompt, { key: 'kot', language: 'en' });
    expect(refined).toMatchObject({ ok: true, value: { isPolish: true, analyses: [{ lemma: 'kot', form: 'kot', shortTranslation: '[fake] kot' }] } });
    expect((await complete(lookupAnalysisOnlyPrompt, { key: 'kot' })).refined.ok).toBe(true);
    const translation = await complete(shortTranslationPrompt, { language: 'uk', lexemes: [{ lemma: 'kot', pos: 'noun', discriminator: 'm2' }, { lemma: 'pies', pos: 'noun', discriminator: 'm2' }] });
    expect(translation.refined).toMatchObject({ ok: true, value: { items: [{ index: 0, shortTranslation: '[fake] kot' }, { index: 1, shortTranslation: '[fake] pies' }] } });
  });

  it.each([
    { lemma: 'kot', pos: 'noun', discriminator: 'm2', language: 'ru' },
    { lemma: 'nożyczki', pos: 'noun', discriminator: 'pt', language: 'ru' },
    { lemma: 'zielony', pos: 'adj', discriminator: '', language: 'en' },
    { lemma: 'czytać', pos: 'verb', discriminator: 'impf', language: 'uk' },
    { lemma: 'szybko', pos: 'adv', discriminator: '', language: 'ru' },
  ] satisfies DetailsV2PromptInput[])('produces a complete details placeholder for $pos $discriminator', async (input) => {
    const { refined } = await complete(detailsPromptFor(input.pos), input);
    expect(refined).toMatchObject({ ok: true });
  });

  it('never throws: malformed input is a bad request, an unknown schema is invalid output', async () => {
    const base = { model: 'fake:m', instructions: 'x', schema: lookupPrompt.schema, maxOutputTokens: 10, timeoutMs: 10 };
    await expect(provider.complete({ ...base, input: 'not json', schemaName: 'polish_lookup' })).resolves.toMatchObject({ kind: 'error', error: 'bad_request' });
    await expect(provider.complete({ ...base, input: '{}', schemaName: 'unknown_schema' })).resolves.toMatchObject({ kind: 'error', error: 'invalid_output' });
    await expect(provider.complete({ ...base, input: '{"unexpected":1}', schemaName: 'polish_lookup' })).resolves.toMatchObject({ kind: 'error', error: 'invalid_output' });
  });
});
