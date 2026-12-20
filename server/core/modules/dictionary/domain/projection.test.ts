import { describe, expect, it } from 'vitest';
import type { GrammaticalTags } from '../../../../../shared/contracts/dictionary';
import type { LookupOutput } from '../../llm/index';
import { compareLexemeKeys, projectLookupOutput } from './projection';
import { checkQuery } from './query';

const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
type Analysis = LookupOutput['analyses'][number];
const analysis = (overrides: Partial<Analysis>): Analysis => ({
  lemma: 'pies', pos: 'noun', gender: 'm2', aspect: null, form: 'psa', tags: { ...none, case: 'gen', number: 'sg' }, shortTranslation: 'собака', confidence: 'high', ...overrides,
});

describe('checkQuery', () => {
  it('normalizes, and rejects empty or over-long queries', () => {
    expect(checkQuery('  Psa  ')).toMatchObject({ kind: 'candidate', query: { display: 'Psa', key: 'psa' } });
    expect(checkQuery('   ').kind).toBe('invalid');
    expect(checkQuery('a'.repeat(101)).kind).toBe('invalid');
    expect(checkQuery('a'.repeat(100)).kind).toBe('candidate');
  });

  it('answers queries without any Latin letter locally (no LLM call)', () => {
    expect(checkQuery('собака').kind).toBe('not_a_candidate');
    expect(checkQuery('12345 !?').kind).toBe('not_a_candidate');
    expect(checkQuery('żółw').kind).toBe('candidate');
    expect(checkQuery('bać się').kind).toBe('candidate');
  });
});

describe('projectLookupOutput', () => {
  it('derives discriminators, canonical tags (D-41), keys, and ranks', () => {
    const projected = projectLookupOutput('psa', { isPolish: true, suggestion: null, analyses: [analysis({}), analysis({ tags: { ...none, case: 'acc', number: 'sg' } })] });
    expect(projected.analyses).toEqual([
      { rank: 0, lexeme: { lemma: 'pies', lemmaKey: 'pies', pos: 'noun', discriminator: 'm2' }, form: { form: 'psa', formKey: 'psa', tags: { ...none, case: 'gen', number: 'sg', gender: 'm2' }, tagKey: 'case=gen|number=sg|gender=m2' }, translation: 'собака' },
      { rank: 1, lexeme: { lemma: 'pies', lemmaKey: 'pies', pos: 'noun', discriminator: 'm2' }, form: { form: 'psa', formKey: 'psa', tags: { ...none, case: 'acc', number: 'sg', gender: 'm2' }, tagKey: 'case=acc|number=sg|gender=m2' }, translation: 'собака' },
    ]);
  });

  it('merges readings that are the same word form once canonical (no duplicate logical forms)', () => {
    const projected = projectLookupOutput('psa', { isPolish: true, suggestion: null, analyses: [
      analysis({}),
      analysis({ tags: { ...none, case: 'gen', number: 'sg', gender: 'm2', degree: 'pos' } }),
    ] });
    expect(projected.analyses).toHaveLength(1);
  });

  it('keeps proper-noun casing for display and lowercases the key', () => {
    const projected = projectLookupOutput('krakowa', { isPolish: true, suggestion: null, analyses: [analysis({ lemma: 'Kraków', gender: 'm3', form: 'Krakowa' })] });
    expect(projected.analyses[0]?.lexeme).toMatchObject({ lemma: 'Kraków', lemmaKey: 'kraków' });
    expect(projected.analyses[0]?.form).toMatchObject({ form: 'Krakowa', formKey: 'krakowa' });
  });

  it('projects a non-Polish answer as no analyses, keeping the suggestion', () => {
    expect(projectLookupOutput('zolw', { isPolish: true, suggestion: 'żółw', analyses: [] })).toEqual({ formKey: 'zolw', isPolish: true, suggestion: 'żółw', analyses: [] });
    expect(projectLookupOutput('hund', { isPolish: false, suggestion: null, analyses: [analysis({ form: 'hund' })] }).analyses).toEqual([]);
  });

  it('orders lexeme keys by natural key (deadlock-free write order)', () => {
    const keys = [{ lemmaKey: 'pies', pos: 'noun', discriminator: 'm2' }, { lemmaKey: 'mama', pos: 'noun', discriminator: 'f' }, { lemmaKey: 'mieć', pos: 'verb', discriminator: 'impf' }] as const;
    expect([...keys].sort(compareLexemeKeys).map(key => key.lemmaKey)).toEqual(['mama', 'mieć', 'pies']);
  });
});
