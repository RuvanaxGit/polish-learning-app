// GENERATED from local evaluation reports (eval-results/, git-ignored) on
// 2026-11-20 and reviewed (DECISIONS D-42, details smoke review). Fake-provider
// fixtures: model-facing outputs that the fake provider (step 3.5) returns
// instead of calling OpenAI. Short translation: gpt-6-luna, smoke 2026-11-15.
// Do not edit by hand; regenerate or add new reviewed outputs. Validated
// against the current prompts by fixtures.test.ts.
import type { ShortTranslationInput, ShortTranslationOutput } from '../prompts/short-translation.v1';
import type { LlmFixture } from './types';

export const shortTranslationFixtures: readonly LlmFixture<ShortTranslationInput, ShortTranslationOutput>[] = [
  {
    id: 'pies-uk',
    model: 'gpt-6-luna',
    recordedPromptVersion: 'short-translation-1-draft.1',
    recordedAt: '2026-11-15',
    source: 'eval-results/2026-11-15T23-43-18.651Z-smoke (smoke-001-translation-uk-pies noun m2)',
    input: {
      lexemes: [
        {
          lemma: 'pies',
          pos: 'noun',
          discriminator: 'm2',
        },
      ],
      language: 'uk',
    },
    output: {
      items: [
        {
          index: 0,
          shortTranslation: 'собака',
        },
      ],
    },
  },
];
