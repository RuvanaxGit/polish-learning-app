import { z } from 'zod';
import { canonicalJson } from '../../../shared/canonical-json';
import type { LlmProvider, ProviderRequest, ProviderResult } from '../application/ports';
import { detailsFixtures } from '../fixtures/details.fixtures';
import { lookupFixtures } from '../fixtures/lookup.fixtures';
import { shortTranslationFixtures } from '../fixtures/short-translation.fixtures';
import { detailsPromptFor } from '../prompts/details.v2';
import { lookupPrompt } from '../prompts/lookup.v1';
import { shortTranslationPrompt } from '../prompts/short-translation.v1';

// Deterministic provider for development and tests (LLM_PROVIDER=fake; never
// allowed in production, see config.ts). Recorded, reviewed outputs
// (fixtures/) are served for their exact requests; any other request gets a
// clearly marked placeholder ("[fake] ...") that passes the prompt's schema
// and refine step. No network, no key, no cost; usage is a deterministic
// character-based approximation so accounting runs end to end.

const NO_TAGS = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
const CASES = ['nom', 'gen', 'dat', 'acc', 'inst', 'loc', 'voc'] as const;

const lookupInputSchema = z.object({ text: z.string() });
const translationInputSchema = z.object({ items: z.array(z.object({ index: z.number().int(), lemma: z.string() })) });
const detailsInputSchema = z.object({ lemma: z.string(), gender: z.string().nullable() });

function requestKey(schemaName: string, payload: unknown): string {
  // Canonical form of the model payload, so key order in the JSON does not matter.
  return `${schemaName}|${canonicalJson(payload)}`;
}

const parsePayload = (input: string): unknown => JSON.parse(input) as unknown;

function recordedOutputs(): Map<string, unknown> {
  const outputs = new Map<string, unknown>();
  for (const fixture of lookupFixtures) {
    outputs.set(requestKey(lookupPrompt.schemaName, parsePayload(lookupPrompt.toModelInput(fixture.input))), fixture.output);
  }
  for (const fixture of shortTranslationFixtures) {
    outputs.set(requestKey(shortTranslationPrompt.schemaName, parsePayload(shortTranslationPrompt.toModelInput(fixture.input))), fixture.output);
  }
  for (const fixture of detailsFixtures) {
    const prompt = detailsPromptFor(fixture.input.pos);
    outputs.set(requestKey(prompt.schemaName, parsePayload(prompt.toModelInput(fixture.input))), fixture.output);
  }
  return outputs;
}

function meanings(lemma: string) {
  return [{
    translation: `[fake] ${lemma}`,
    examples: [{ pl: `To jest ${lemma}.`, translation: `[fake] This is ${lemma}.` }, { pl: `Widzę ${lemma}.`, translation: `[fake] I see ${lemma}.` }],
    explanation: null,
    register: null,
  }];
}

const slots = (keys: readonly string[], first: string | null) => Object.fromEntries(keys.map((key, index) => [key, index === 0 ? first : null]));

/** A schema-valid placeholder for requests without a recorded output, or null for unknown schemas. */
function placeholder(schemaName: string, payload: unknown): unknown {
  switch (schemaName) {
    case 'polish_lookup':
    case 'polish_lookup_analysis': {
      const { text } = lookupInputSchema.parse(payload);
      const analysis = { lemma: text, pos: 'phrase', gender: null, aspect: null, form: text, tags: NO_TAGS, confidence: 'low' };
      return { isPolish: true, suggestion: null, analyses: [schemaName === 'polish_lookup' ? { ...analysis, shortTranslation: `[fake] ${text}` } : analysis] };
    }
    case 'polish_short_translations': {
      const { items } = translationInputSchema.parse(payload);
      return { items: items.map(item => ({ index: item.index, shortTranslation: `[fake] ${item.lemma}` })) };
    }
    case 'polish_details_noun': {
      const { lemma, gender } = detailsInputSchema.parse(payload);
      const pluralOnly = gender === 'pt';
      return {
        meanings: meanings(lemma),
        pluralAgreement: pluralOnly ? 'nonvir' : null,
        sg: slots(CASES, pluralOnly ? null : lemma),
        pl: slots(CASES, pluralOnly ? lemma : null),
        notes: null,
      };
    }
    case 'polish_details_adjective': {
      const { lemma } = detailsInputSchema.parse(payload);
      return {
        meanings: meanings(lemma),
        sgM: slots(['nom', 'gen', 'dat', 'accAnim', 'accInan', 'inst', 'loc', 'voc'], lemma),
        sgF: slots(CASES, null),
        sgN: slots(CASES, null),
        plVir: slots(CASES, null),
        plNonvir: slots(CASES, null),
        comparative: null,
        superlative: null,
        notes: null,
      };
    }
    case 'polish_details_verb': {
      const { lemma } = detailsInputSchema.parse(payload);
      return {
        meanings: meanings(lemma),
        nonPast: slots(['sg1', 'sg2', 'sg3', 'pl1', 'pl2', 'pl3'], lemma),
        past: slots(['sg3m', 'sg1m', 'sg1f', 'sg2m', 'sg2f', 'sg3f', 'sg3n', 'pl1vir', 'pl1nonvir', 'pl2vir', 'pl2nonvir', 'pl3vir', 'pl3nonvir'], lemma),
        imperative: slots(['sg2', 'pl1', 'pl2'], null),
        aspectPartner: null,
        notes: '[fake] placeholder entry',
      };
    }
    case 'polish_details_other': {
      const { lemma } = detailsInputSchema.parse(payload);
      return { meanings: meanings(lemma), forms: [], notes: null };
    }
    default:
      return null;
  }
}

/** Fake provider id prefix: fake results never share cache keys with real models. */
export const FAKE_MODEL_PREFIX = 'fake:';

export function createFakeProvider(): LlmProvider {
  const recorded = recordedOutputs();
  return {
    id: 'fake',
    async complete<T>(request: ProviderRequest<T>): Promise<ProviderResult<T>> {
      let payload: unknown;
      try {
        payload = parsePayload(request.input);
      }
      catch {
        return { kind: 'error', error: 'bad_request', usage: null, latencyMs: 0, httpStatus: 400 };
      }
      let raw: unknown;
      try {
        raw = recorded.get(requestKey(request.schemaName, payload)) ?? placeholder(request.schemaName, payload);
      }
      catch {
        // Unexpected payload shape: the port never throws, so report invalid output.
        raw = null;
      }
      const output = raw === null ? null : request.schema.safeParse(raw);
      const inputTokens = Math.ceil((request.instructions.length + request.input.length) / 4);
      if (!output?.success) {
        return { kind: 'error', error: 'invalid_output', usage: null, latencyMs: 0, httpStatus: null };
      }
      const outputTokens = Math.min(request.maxOutputTokens, Math.ceil(JSON.stringify(output.data).length / 4));
      return {
        kind: 'ok',
        output: output.data,
        usage: { inputTokens, cachedInputTokens: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, outputTokens, reasoningTokens: 0 },
        latencyMs: 0,
      };
    },
  };
}
