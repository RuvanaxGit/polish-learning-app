import { describe, expect, it } from 'vitest';
import { detailsSchema } from '../../../../../shared/contracts/details';
import { canonicalizeTags } from '../../../../../shared/dictionary/canonical-tags';
import { deriveConditional } from '../../../../../shared/dictionary/conditional';
import { deriveDiscriminator } from '../../../../../shared/dictionary/lexeme-identity';
import { detailsAdjectivePrompt, detailsNounPrompt, detailsVerbPrompt } from '../prompts/details.v2';
import { lookupPrompt } from '../prompts/lookup.v1';
import { shortTranslationPrompt } from '../prompts/short-translation.v1';
import { detailsFixtures } from './details.fixtures';
import type { DetailsFixture } from './details.fixtures';
import { lookupFixtures } from './lookup.fixtures';
import { shortTranslationFixtures } from './short-translation.fixtures';

// Recorded outputs must stay valid for the CURRENT prompts: a schema or refine
// change that breaks them must be noticed before the fake provider serves them.

describe('lookup fixtures (gpt-6-luna, pilot 2026-11-16)', () => {
  it.each(lookupFixtures.map(fixture => [fixture.id, fixture] as const))('%s passes the current schema and refine', (_id, fixture) => {
    expect(lookupPrompt.schema.safeParse(fixture.output).success).toBe(true);
    const result = lookupPrompt.refine(fixture.output, fixture.input);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    if (fixture.id === 'neg-hund') {
      expect(result.value).toMatchObject({ isPolish: false, analyses: [] });
    }
    else if (fixture.id === 'sugg-zolw') {
      expect(result.value.suggestion).toBe('żółw');
    }
    else {
      expect(result.value.analyses.length).toBeGreaterThan(0);
    }
    // Every refined reading is in the canonical tag convention (D-41).
    for (const analysis of result.value.analyses) {
      const discriminator = deriveDiscriminator(analysis) ?? '';
      expect(canonicalizeTags(analysis.pos, discriminator, analysis.tags)).toEqual(analysis.tags);
    }
  });

  it('the recorded raw tags include the non-canonical cases the migration fixes', () => {
    const raw = lookupFixtures.flatMap(fixture => fixture.output.analyses.map(analysis => `${fixture.id}:${analysis.tags.gender ?? ''}:${analysis.tags.tense ?? ''}`));
    expect(raw).toContain('noun-oczu:nonvir:');
    expect(raw.some(entry => entry.startsWith('verb-moglbym:') && entry.endsWith(':past'))).toBe(true);
  });
});

describe('short translation fixtures (gpt-6-luna, smoke 2026-11-15)', () => {
  it.each(shortTranslationFixtures.map(fixture => [fixture.id, fixture] as const))('%s passes the current schema and refine', (_id, fixture) => {
    expect(shortTranslationPrompt.schema.safeParse(fixture.output).success).toBe(true);
    expect(shortTranslationPrompt.refine(fixture.output, fixture.input).ok).toBe(true);
  });
});

function refineDetails(fixture: DetailsFixture) {
  switch (fixture.variant) {
    case 'noun':
      return { parsed: detailsNounPrompt.schema.safeParse(fixture.output).success, result: detailsNounPrompt.refine(fixture.output, fixture.input) };
    case 'adjective':
      return { parsed: detailsAdjectivePrompt.schema.safeParse(fixture.output).success, result: detailsAdjectivePrompt.refine(fixture.output, fixture.input) };
    case 'verb':
      return { parsed: detailsVerbPrompt.schema.safeParse(fixture.output).success, result: detailsVerbPrompt.refine(fixture.output, fixture.input) };
  }
}

describe('details v2 fixtures (gpt-6.1-terra, smoke 2026-11-18)', () => {
  it('cover every paradigm table kind', () => {
    expect(new Set(detailsFixtures.map(fixture => fixture.variant))).toEqual(new Set(['noun', 'adjective', 'verb']));
  });

  it.each(detailsFixtures.map(fixture => [fixture.id, fixture] as const))('%s passes the current schema and refine without warnings', (_id, fixture) => {
    const { parsed, result } = refineDetails(fixture);
    expect(parsed).toBe(true);
    expect(result).toMatchObject({ ok: true, warnings: [] });
    if (result.ok) {
      expect(detailsSchema.safeParse(result.value).success).toBe(true);
    }
  });

  it('verb fixtures derive the reviewed conditional forms', () => {
    const verbs = Object.fromEntries(detailsFixtures.flatMap((fixture) => {
      const { result } = refineDetails(fixture);
      return result.ok && result.value.paradigm.kind === 'verb' ? [[fixture.id, deriveConditional(result.value.paradigm.past)]] : [];
    }));
    expect(verbs['iść']).toMatchObject({ sg1m: ['szedłbym'], sg2f: ['szłabyś'], pl1vir: ['szlibyśmy'] });
    expect(verbs['móc']).toMatchObject({ sg1m: ['mógłbym'], sg1f: ['mogłabym'], pl1vir: ['moglibyśmy'] });
    expect(verbs['bać się']).toMatchObject({ sg1m: ['bałbym'], sg3f: ['bałaby'] });
  });
});
