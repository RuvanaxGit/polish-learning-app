import { describe, expect, it } from 'vitest';
import { grammaticalTagsSchema } from '../contracts/dictionary';
import type { Discriminator, GrammaticalTags, PartOfSpeech } from '../contracts/dictionary';
import { paradigmSchema } from '../contracts/paradigm';
import type { AdjectiveParadigm, NounParadigm, Paradigm, VerbParadigm } from '../contracts/paradigm';
import { canonicalizeTags } from './canonical-tags';
import { paradigmToWordForms } from './paradigm';
import type { TaggedForm } from './paradigm';
import { buildTagKey } from './tags';

// Hand-verified paradigms. DRAFT pending native-speaker / SGJP review (plan Q-6).

type Seven = readonly [string, string, string, string, string, string, string];

function cases(forms: Seven | null): NounParadigm['sg'] {
  const at = (index: 0 | 1 | 2 | 3 | 4 | 5 | 6) => (forms ? [forms[index]] : []);
  return { nom: at(0), gen: at(1), dat: at(2), acc: at(3), inst: at(4), loc: at(5), voc: at(6) };
}

function noun(sg: Seven | null, pl: Seven | null, pluralAgreement: NounParadigm['pluralAgreement'] = null): NounParadigm {
  return { kind: 'noun', pluralAgreement, sg: cases(sg), pl: cases(pl) };
}

const pies = noun(['pies', 'psa', 'psu', 'psa', 'psem', 'psie', 'psie'], ['psy', 'psów', 'psom', 'psy', 'psami', 'psach', 'psy']);
const brat = noun(['brat', 'brata', 'bratu', 'brata', 'bratem', 'bracie', 'bracie'], ['bracia', 'braci', 'braciom', 'braci', 'braćmi', 'braciach', 'bracia']);
const zamek = noun(['zamek', 'zamku', 'zamkowi', 'zamek', 'zamkiem', 'zamku', 'zamku'], ['zamki', 'zamków', 'zamkom', 'zamki', 'zamkami', 'zamkach', 'zamki']);
const drzwi = noun(null, ['drzwi', 'drzwi', 'drzwiom', 'drzwi', 'drzwiami', 'drzwiach', 'drzwi'], 'nonvir');
// Virile plurale tantum ("Mr and Mrs"): agreement class not supported (D-41).
const panstwo = noun(null, ['państwo', 'państwa', 'państwu', 'państwa', 'państwem', 'państwu', 'państwo'], 'vir');

const dobry: AdjectiveParadigm = {
  kind: 'adjective',
  sgM: { nom: ['dobry'], gen: ['dobrego'], dat: ['dobremu'], accAnim: ['dobrego'], accInan: ['dobry'], inst: ['dobrym'], loc: ['dobrym'], voc: ['dobry'] },
  sgF: cases(['dobra', 'dobrej', 'dobrej', 'dobrą', 'dobrą', 'dobrej', 'dobra']),
  sgN: cases(['dobre', 'dobrego', 'dobremu', 'dobre', 'dobrym', 'dobrym', 'dobre']),
  plVir: cases(['dobrzy', 'dobrych', 'dobrym', 'dobrych', 'dobrymi', 'dobrych', 'dobrzy']),
  plNonvir: cases(['dobre', 'dobrych', 'dobrym', 'dobre', 'dobrymi', 'dobrych', 'dobre']),
  comparative: ['lepszy'],
  superlative: ['najlepszy'],
};

const pojsc: VerbParadigm = {
  kind: 'verb',
  infinitive: ['pójść'],
  nonPast: { sg1: ['pójdę'], sg2: ['pójdziesz'], sg3: ['pójdzie'], pl1: ['pójdziemy'], pl2: ['pójdziecie'], pl3: ['pójdą'] },
  past: {
    sg1m: ['poszedłem'], sg1f: ['poszłam'], sg2m: ['poszedłeś'], sg2f: ['poszłaś'], sg3m: ['poszedł'], sg3f: ['poszła'], sg3n: ['poszło'],
    pl1vir: ['poszliśmy'], pl1nonvir: ['poszłyśmy'], pl2vir: ['poszliście'], pl2nonvir: ['poszłyście'], pl3vir: ['poszli'], pl3nonvir: ['poszły'],
  },
  imperative: { sg2: ['pójdź'], pl1: ['pójdźmy'], pl2: ['pójdźcie'] },
};

const lexeme = (pos: PartOfSpeech, discriminator: Discriminator) => ({ pos, discriminator });

/** Compact "form:key" strings for readable assertions. */
function keys(forms: readonly TaggedForm[]): string[] {
  return forms.map(entry => `${entry.form}:${buildTagKey(entry.tags)}`);
}

function tagsOf(forms: readonly TaggedForm[], form: string): string[] {
  return forms.filter(entry => entry.form === form).map(entry => buildTagKey(entry.tags));
}

describe('paradigmToWordForms: nouns', () => {
  it('tags every cell with case, number, and the lexeme gender (m2, animate)', () => {
    const forms = paradigmToWordForms(lexeme('noun', 'm2'), pies);
    expect(forms).toHaveLength(14);
    expect(tagsOf(forms, 'psa')).toEqual(['case=gen|number=sg|gender=m2', 'case=acc|number=sg|gender=m2']);
    expect(tagsOf(forms, 'psy')).toEqual(['case=nom|number=pl|gender=m2', 'case=acc|number=pl|gender=m2', 'case=voc|number=pl|gender=m2']);
  });

  it('keeps the lexeme gender in the plural of an m1 noun (virile plural)', () => {
    const forms = paradigmToWordForms(lexeme('noun', 'm1'), brat);
    expect(tagsOf(forms, 'bracia')).toEqual(['case=nom|number=pl|gender=m1', 'case=voc|number=pl|gender=m1']);
    expect(tagsOf(forms, 'braćmi')).toEqual(['case=inst|number=pl|gender=m1']);
  });

  it('m3 (inanimate): accusative singular equals the nominative', () => {
    const forms = paradigmToWordForms(lexeme('noun', 'm3'), zamek);
    expect(tagsOf(forms, 'zamek')).toEqual(['case=nom|number=sg|gender=m3', 'case=acc|number=sg|gender=m3']);
  });

  it('plural-only noun with non-virile agreement (drzwi): plural forms only, gender nonvir', () => {
    const forms = paradigmToWordForms(lexeme('noun', 'pt'), drzwi);
    expect(forms).toHaveLength(7);
    expect(forms.every(entry => entry.tags.number === 'pl' && entry.tags.gender === 'nonvir')).toBe(true);
  });

  it('plural-only noun with virile agreement (państwo): gender is null, never guessed', () => {
    const forms = paradigmToWordForms(lexeme('noun', 'pt'), panstwo);
    expect(forms).toHaveLength(7);
    expect(forms.every(entry => entry.tags.gender === null)).toBe(true);
  });

  it('plural-only noun with unknown agreement: gender is null', () => {
    const forms = paradigmToWordForms(lexeme('noun', 'pt'), { ...drzwi, pluralAgreement: null });
    expect(forms.every(entry => entry.tags.gender === null)).toBe(true);
  });

  it('skips empty cells (defective or unknown forms)', () => {
    expect(paradigmToWordForms(lexeme('noun', 'm2'), { ...pies, pl: cases(null) })).toHaveLength(7);
  });
});

describe('paradigmToWordForms: adjectives', () => {
  const forms = paradigmToWordForms(lexeme('adj', ''), dobry);

  it('expands masculine singular to m1, m2, m3 and splits the accusative by animacy', () => {
    expect(tagsOf(forms, 'dobrego')).toEqual([
      'case=gen|number=sg|gender=m1|degree=pos', 'case=gen|number=sg|gender=m2|degree=pos', 'case=gen|number=sg|gender=m3|degree=pos',
      'case=acc|number=sg|gender=m1|degree=pos', 'case=acc|number=sg|gender=m2|degree=pos',
      'case=gen|number=sg|gender=n|degree=pos',
    ]);
    expect(tagsOf(forms, 'dobry')).toEqual([
      'case=nom|number=sg|gender=m1|degree=pos', 'case=nom|number=sg|gender=m2|degree=pos', 'case=nom|number=sg|gender=m3|degree=pos',
      'case=voc|number=sg|gender=m1|degree=pos', 'case=voc|number=sg|gender=m2|degree=pos', 'case=voc|number=sg|gender=m3|degree=pos',
      'case=acc|number=sg|gender=m3|degree=pos',
    ]);
  });

  it('maps plural virile to m1 and non-virile to nonvir', () => {
    expect(tagsOf(forms, 'dobrzy')).toEqual(['case=nom|number=pl|gender=m1|degree=pos', 'case=voc|number=pl|gender=m1|degree=pos']);
    expect(tagsOf(forms, 'dobrych')).toEqual([
      'case=gen|number=pl|gender=m1|degree=pos', 'case=gen|number=pl|gender=nonvir|degree=pos',
      'case=acc|number=pl|gender=m1|degree=pos',
      'case=loc|number=pl|gender=m1|degree=pos', 'case=loc|number=pl|gender=nonvir|degree=pos',
    ]);
  });

  it('adds comparative and superlative as base forms only (nominative singular masculine)', () => {
    expect(tagsOf(forms, 'lepszy')).toEqual(['case=nom|number=sg|gender=m1|degree=com', 'case=nom|number=sg|gender=m2|degree=com', 'case=nom|number=sg|gender=m3|degree=com']);
    expect(tagsOf(forms, 'najlepszy')).toHaveLength(3);
    // 6 masculine cells × 3 + accAnim × 2 + accInan × 1 + 4 columns × 7 + 2 degrees × 3
    expect(forms).toHaveLength(21 + 28 + 6);
  });

  it('keeps analytic comparisons out of word forms', () => {
    const analytic = paradigmToWordForms(lexeme('adj', ''), { ...dobry, comparative: ['bardziej dobry'], superlative: ['najbardziej dobry'] });
    expect(analytic.some(entry => entry.tags.degree === 'com' || entry.tags.degree === 'sup')).toBe(false);
  });
});

describe('paradigmToWordForms: verbs', () => {
  const forms = paradigmToWordForms(lexeme('verb', 'pf'), pojsc);

  it('tags perfective non-past forms as future, imperfective as present', () => {
    expect(tagsOf(forms, 'pójdę')).toEqual(['verbForm=finite|number=sg|person=1|tense=future|mood=indicative']);
    const impf = paradigmToWordForms(lexeme('verb', 'impf'), pojsc);
    expect(tagsOf(impf, 'pójdę')).toEqual(['verbForm=finite|number=sg|person=1|tense=present|mood=indicative']);
    const biasp = paradigmToWordForms(lexeme('verb', 'biasp'), pojsc);
    expect(tagsOf(biasp, 'pójdę')).toEqual(['verbForm=finite|number=sg|person=1|tense=present|mood=indicative']);
  });

  it('expands masculine past forms to m1, m2, m3; virile plural is m1, non-virile nonvir', () => {
    expect(tagsOf(forms, 'poszedłem')).toEqual(['m1', 'm2', 'm3'].map(gender => `verbForm=finite|number=sg|gender=${gender}|person=1|tense=past|mood=indicative`));
    expect(tagsOf(forms, 'poszła')).toEqual(['verbForm=finite|number=sg|gender=f|person=3|tense=past|mood=indicative']);
    expect(tagsOf(forms, 'poszli')).toEqual(['verbForm=finite|number=pl|gender=m1|person=3|tense=past|mood=indicative']);
    expect(tagsOf(forms, 'poszły')).toEqual(['verbForm=finite|number=pl|gender=nonvir|person=3|tense=past|mood=indicative']);
  });

  it('derives conditional forms with gender and person, without tense', () => {
    expect(tagsOf(forms, 'poszedłbym')).toEqual(['m1', 'm2', 'm3'].map(gender => `verbForm=finite|number=sg|gender=${gender}|person=1|mood=conditional`));
    expect(tagsOf(forms, 'poszłybyście')).toEqual(['verbForm=finite|number=pl|gender=nonvir|person=2|mood=conditional']);
  });

  it('tags the imperative without tense or gender, and the infinitive alone', () => {
    expect(tagsOf(forms, 'pójdź')).toEqual(['verbForm=finite|number=sg|person=2|mood=imperative']);
    expect(tagsOf(forms, 'pójdźmy')).toEqual(['verbForm=finite|number=pl|person=1|mood=imperative']);
    expect(tagsOf(forms, 'pójść')).toEqual(['verbForm=infinitive']);
  });

  it('produces every cell once: 1 + 6 + 19 past + 19 conditional + 3', () => {
    expect(forms).toHaveLength(48);
  });

  it('produces no imperative forms for a verb without one (defective)', () => {
    const noImperative = paradigmToWordForms(lexeme('verb', 'impf'), { ...pojsc, imperative: { sg2: [], pl1: [], pl2: [] } });
    expect(noImperative.some(entry => entry.tags.mood === 'imperative')).toBe(false);
  });
});

describe('paradigmToWordForms: invariants', () => {
  const samples: readonly (readonly [PartOfSpeech, Discriminator, Paradigm])[] = [
    ['noun', 'm2', pies], ['noun', 'm1', brat], ['noun', 'm3', zamek], ['noun', 'pt', drzwi], ['noun', 'pt', panstwo],
    ['adj', '', dobry], ['verb', 'pf', pojsc], ['verb', 'impf', pojsc],
  ];

  it('every sample paradigm is a valid contract value', () => {
    for (const [, , paradigm] of samples) {
      expect(paradigmSchema.safeParse(paradigm).success).toBe(true);
    }
  });

  it('every entry has valid tags in canonical form, and no (form, tags) pair repeats', () => {
    for (const [pos, discriminator, paradigm] of samples) {
      const forms = paradigmToWordForms({ pos, discriminator }, paradigm);
      for (const entry of forms) {
        expect(grammaticalTagsSchema.safeParse(entry.tags).success).toBe(true);
        expect(canonicalizeTags(pos, discriminator, entry.tags)).toEqual(entry.tags);
      }
      expect(new Set(keys(forms).map(key => key.toLowerCase())).size).toBe(forms.length);
    }
  });

  it('removes duplicate cells and canonicalizes tagged lists', () => {
    const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
    const forms = paradigmToWordForms(lexeme('adv', ''), {
      kind: 'list',
      forms: [{ form: 'lepiej', tags: { ...none, degree: 'com' } }, { form: 'Lepiej', tags: { ...none, degree: 'com' } }],
    });
    expect(keys(forms)).toEqual(['lepiej:degree=com']);
  });
});
