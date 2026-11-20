import { describe, expect, it } from 'vitest';
import type { GrammaticalTags } from '../contracts/dictionary';
import { canonicalizeTags } from './canonical-tags';
import { buildTagKey } from './tags';

const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
const t = (tags: Partial<GrammaticalTags>): GrammaticalTags => ({ ...none, ...tags });

describe('canonicalizeTags: nouns', () => {
  it('uses the lexeme gender in both numbers and drops categories nouns do not have', () => {
    expect(buildTagKey(canonicalizeTags('noun', 'm2', t({ case: 'gen', number: 'sg' })))).toBe('case=gen|number=sg|gender=m2');
    // Lookup sometimes tags the plural of a neuter noun as nonvir (oczu): the lexeme gender wins.
    expect(buildTagKey(canonicalizeTags('noun', 'n', t({ case: 'gen', number: 'pl', gender: 'nonvir' })))).toBe('case=gen|number=pl|gender=n');
    // Lookup added degree=pos to a noun reading (księża).
    expect(buildTagKey(canonicalizeTags('noun', 'm1', t({ case: 'nom', number: 'pl', gender: 'm1', degree: 'pos' })))).toBe('case=nom|number=pl|gender=m1');
  });

  it('plural-only nouns keep nonvir, and never get a guessed gender', () => {
    expect(canonicalizeTags('noun', 'pt', t({ case: 'nom', number: 'pl', gender: 'nonvir' })).gender).toBe('nonvir');
    expect(canonicalizeTags('noun', 'pt', t({ case: 'nom', number: 'pl', gender: 'm1' })).gender).toBeNull();
    expect(canonicalizeTags('noun', 'pt', t({ case: 'nom', number: 'pl' })).gender).toBeNull();
  });
});

describe('canonicalizeTags: adjectives', () => {
  it('defaults the degree to positive and keeps case, number, gender', () => {
    expect(buildTagKey(canonicalizeTags('adj', '', t({ case: 'inst', number: 'pl', gender: 'nonvir' })))).toBe('case=inst|number=pl|gender=nonvir|degree=pos');
    expect(canonicalizeTags('adj', '', t({ case: 'gen', number: 'sg', gender: 'm1', degree: 'com', person: '1' }))).toEqual(t({ case: 'gen', number: 'sg', gender: 'm1', degree: 'com' }));
  });
});

describe('canonicalizeTags: verbs', () => {
  it('conditional forms carry person, number, gender and no tense', () => {
    // Lookup emitted both variants for mógłbym; both canonicalize to one key.
    const withTense = canonicalizeTags('verb', 'impf', t({ verbForm: 'finite', mood: 'conditional', tense: 'past', person: '1', number: 'sg', gender: 'm1' }));
    const without = canonicalizeTags('verb', 'impf', t({ verbForm: 'finite', mood: 'conditional', person: '1', number: 'sg', gender: 'm1' }));
    expect(withTense).toEqual(without);
    expect(buildTagKey(without)).toBe('verbForm=finite|number=sg|gender=m1|person=1|mood=conditional');
  });

  it('perfective non-past is future; imperfective future (będę) stays future', () => {
    expect(canonicalizeTags('verb', 'pf', t({ verbForm: 'finite', tense: 'present', mood: 'indicative', person: '1', number: 'sg' })).tense).toBe('future');
    expect(canonicalizeTags('verb', 'impf', t({ verbForm: 'finite', tense: 'future', mood: 'indicative', person: '1', number: 'sg' })).tense).toBe('future');
    expect(canonicalizeTags('verb', 'biasp', t({ verbForm: 'finite', tense: 'present', mood: 'indicative', person: '1', number: 'sg' })).tense).toBe('present');
  });

  it('fills verbForm and mood for finite forms, drops gender outside past and conditional', () => {
    expect(buildTagKey(canonicalizeTags('verb', 'impf', t({ tense: 'present', person: '3', number: 'sg', gender: 'm1' }))))
      .toBe('verbForm=finite|number=sg|person=3|tense=present|mood=indicative');
    expect(buildTagKey(canonicalizeTags('verb', 'pf', t({ verbForm: 'finite', mood: 'imperative', person: '2', number: 'sg', tense: 'present' }))))
      .toBe('verbForm=finite|number=sg|person=2|mood=imperative');
  });

  it('non-finite forms keep only what they inflect for', () => {
    expect(canonicalizeTags('verb', 'pf', t({ verbForm: 'impersonal', tense: 'past' }))).toEqual(t({ verbForm: 'impersonal' }));
    expect(canonicalizeTags('verb', 'impf', t({ verbForm: 'pcon', tense: 'present' }))).toEqual(t({ verbForm: 'pcon' }));
    expect(canonicalizeTags('verb', 'impf', t({ verbForm: 'infinitive', person: '1' }))).toEqual(t({ verbForm: 'infinitive' }));
    expect(canonicalizeTags('verb', 'pf', t({ verbForm: 'ppas', case: 'nom', number: 'sg', gender: 'f', tense: 'past' })))
      .toEqual(t({ verbForm: 'ppas', case: 'nom', number: 'sg', gender: 'f' }));
  });
});

describe('canonicalizeTags: general', () => {
  it('returns other parts of speech unchanged', () => {
    const tags = t({ degree: 'com' });
    expect(canonicalizeTags('adv', '', tags)).toEqual(tags);
  });

  it('is idempotent', () => {
    const inputs: readonly [Parameters<typeof canonicalizeTags>[0], Parameters<typeof canonicalizeTags>[1], GrammaticalTags][] = [
      ['noun', 'pt', t({ case: 'nom', number: 'pl', gender: 'nonvir' })],
      ['adj', '', t({ case: 'nom', number: 'pl', gender: 'm1' })],
      ['verb', 'pf', t({ tense: 'present', person: '1', number: 'sg' })],
      ['verb', 'impf', t({ verbForm: 'finite', mood: 'conditional', tense: 'past', person: '1', number: 'sg', gender: 'm1' })],
    ];
    for (const [pos, discriminator, tags] of inputs) {
      const once = canonicalizeTags(pos, discriminator, tags);
      expect(canonicalizeTags(pos, discriminator, once)).toEqual(once);
    }
  });
});
