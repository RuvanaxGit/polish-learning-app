import { describe, expect, it } from 'vitest';
import type { GrammaticalTags } from '../../shared/contracts/dictionary';
import type { Details } from '../../shared/contracts/details';
import type { DetailsOutput } from '../../server/core/modules/llm/index';
import type { CallRecord } from './call';
import { aggregateDetailsLayers, aggregateDetailsScores, checkContent, scoreDetails, viewOfV1, viewOfV2 } from './details-scoring';
import type { DetailsContentRow } from './details-scoring';
import { detailsExpectationFor, detailsExpectations } from './golden/details';
import type { DetailsExpectation } from './golden/details';
import { DETAILS_LEXEMES, PILOT_DETAILS } from './stages';

const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };

function expectation(lemma: string): DetailsExpectation {
  const found = detailsExpectations.find(entry => entry.lexeme.lemma === lemma);
  if (!found) {
    throw new Error(lemma);
  }
  return found;
}

type FormInput = { form: string; tags: Partial<GrammaticalTags> };

function output(forms: readonly FormInput[], overrides: Partial<DetailsOutput> = {}): DetailsOutput {
  return {
    meanings: [{ translation: 'x', explanation: null, register: null, examples: [] }],
    forms: forms.map(entry => ({ form: entry.form, tags: { ...none, ...entry.tags } })),
    aspectPartner: null,
    notes: null,
    ...overrides,
  };
}

const v1 = (forms: readonly FormInput[], overrides: Partial<DetailsOutput> = {}) => viewOfV1(output(forms, overrides));

const iscForms: readonly FormInput[] = [
  { form: 'idę', tags: { tense: 'present', person: '1', number: 'sg' } },
  { form: 'idzie', tags: { tense: 'present', person: '3', number: 'sg' } },
  { form: 'idą', tags: { tense: 'present', person: '3', number: 'pl' } },
  { form: 'szedł', tags: { tense: 'past', person: '3', number: 'sg', gender: 'm1' } },
  { form: 'szła', tags: { tense: 'past', number: 'sg', gender: 'f' } },
  { form: 'szli', tags: { tense: 'past', number: 'pl', gender: 'm1' } },
  { form: 'idź', tags: { mood: 'imperative', person: '2', number: 'sg' } },
];

const examples = [{ pl: 'Idę do domu.', translation: 'Я иду домой.' }, { pl: 'Szedł powoli.', translation: 'Он шёл медленно.' }];

const iscV2: Details = {
  meanings: [{ translation: 'идти', examples, explanation: null, register: null }],
  paradigm: {
    kind: 'verb',
    infinitive: ['iść'],
    nonPast: { sg1: ['idę'], sg2: ['idziesz'], sg3: ['idzie'], pl1: ['idziemy'], pl2: ['idziecie'], pl3: ['idą'] },
    past: {
      sg1m: ['szedłem'], sg1f: ['szłam'], sg2m: ['szedłeś'], sg2f: ['szłaś'], sg3m: ['szedł'], sg3f: ['szła'], sg3n: ['szło'],
      pl1vir: ['szliśmy'], pl1nonvir: ['szłyśmy'], pl2vir: ['szliście'], pl2nonvir: ['szłyście'], pl3vir: ['szli'], pl3nonvir: ['szły'],
    },
    imperative: { sg2: ['idź'], pl1: ['idźmy'], pl2: ['idźcie'] },
  },
  aspectPartner: 'pójść',
  notes: null,
};

describe('golden details expectations', () => {
  it('include the pilot details lexemes, are unique, and can all be requested', () => {
    const lemmas = detailsExpectations.map(entry => `${entry.lexeme.lemma}|${entry.lexeme.pos}|${entry.lexeme.discriminator}`);
    expect(new Set(lemmas).size).toBe(lemmas.length);
    for (const lemma of PILOT_DETAILS) {
      expect(detailsExpectations.some(entry => entry.lexeme.lemma === lemma), lemma).toBe(true);
    }
    for (const entry of detailsExpectations) {
      expect(detailsExpectationFor(entry.lexeme), entry.lexeme.lemma).toBeDefined();
    }
    for (const lemma of PILOT_DETAILS) {
      expect(DETAILS_LEXEMES.some(lexeme => lexeme.lemma === lemma), lemma).toBe(true);
    }
  });

  it('define the aspect partner explicitly for every verb and never for other parts of speech', () => {
    for (const entry of detailsExpectations) {
      expect(entry.aspectPartner !== undefined, entry.lexeme.lemma).toBe(entry.lexeme.pos === 'verb');
    }
  });
});

describe('scoreDetails', () => {
  it('scores required forms with their key tags', () => {
    const score = scoreDetails(expectation('iść'), 'm', v1([...iscForms], { aspectPartner: 'pójść' }));
    expect(score).toMatchObject({ ok: true, formRecall: { value: 1 }, missingForms: [], aspectPartnerCorrect: true });
  });

  it('reports missing forms and forms with wrong tags as missing', () => {
    const wrongTags = iscForms.map((entry): FormInput => (entry.form === 'idą' ? { form: 'idą', tags: { tense: 'present', person: '3', number: 'sg' } } : entry));
    const score = scoreDetails(expectation('iść'), 'm', v1(wrongTags.filter(entry => entry.form !== 'idź'), { aspectPartner: 'pójść' }));
    expect(score.missingForms).toEqual(['idą', 'idź']);
    expect(score.formRecall).toMatchObject({ numerator: 5, denominator: 7 });
  });

  it('accepts reflexive forms with or without "się"', () => {
    const forms: FormInput[] = [
      { form: 'boję', tags: { tense: 'present', person: '1', number: 'sg' } },
      { form: 'boi się', tags: { tense: 'present', person: '3', number: 'sg' } },
    ];
    expect(scoreDetails(expectation('bać się'), 'm', v1(forms)).missingForms).not.toContain('boję się');
  });

  it('accepts "future" or "present" for perfective non-past forms', () => {
    const forms: FormInput[] = [{ form: 'pójdę', tags: { tense: 'present', person: '1', number: 'sg' } }, { form: 'pójdzie', tags: { tense: 'future', person: '3', number: 'sg' } }];
    const missing = scoreDetails(expectation('pójść'), 'm', v1(forms)).missingForms;
    expect(missing).not.toContain('pójdę');
    expect(missing).not.toContain('pójdzie');
  });

  // Pilot refinement 3: no assumption that every imperfective verb has a perfective partner.
  it('scores aspect partners only against explicit expectations', () => {
    expect(scoreDetails(expectation('mieć'), 'm', v1([], { aspectPartner: null })).aspectPartnerCorrect).toBe(true);
    expect(scoreDetails(expectation('mieć'), 'm', v1([], { aspectPartner: 'zmieć' })).aspectPartnerCorrect).toBe(false);
    expect(scoreDetails(expectation('iść'), 'm', v1([], { aspectPartner: null })).aspectPartnerCorrect).toBe(false);
    // Owner 2026-11-18: related perfectives are not strict aspect partners.
    expect(scoreDetails(expectation('bać się'), 'm', v1([], { aspectPartner: 'przestraszyć się' })).aspectPartnerCorrect).toBe(false);
    expect(scoreDetails(expectation('bać się'), 'm', v1([], { aspectPartner: null })).aspectPartnerCorrect).toBe(true);
    expect(scoreDetails(expectation('dobry'), 'm', v1([])).aspectPartnerCorrect).toBeNull();
  });

  it('checks the minimum number of meanings and fails everything for a failed call', () => {
    const three = v1([], { meanings: Array.from({ length: 3 }, () => ({ translation: 'x', explanation: null, register: null, examples: [] })) });
    expect(scoreDetails(expectation('zamek'), 'm', three).meaningsSufficient).toBe(true);
    expect(scoreDetails(expectation('zamek'), 'm', v1([])).meaningsSufficient).toBe(false);
    const failed = scoreDetails(expectation('iść'), 'm', null);
    expect(failed).toMatchObject({ ok: false, formRecall: { value: 0 }, aspectPartnerCorrect: false, meanings: 0 });
  });

  it('scores v2-only forms (derived conditional) for v2 outputs only, so v1 results stay comparable', () => {
    const lexeme = { lemma: 'iść', pos: 'verb', discriminator: 'impf' } as const;
    const v2Score = scoreDetails(expectation('iść'), 'm', viewOfV2(iscV2, lexeme));
    expect(v2Score).toMatchObject({ formRecall: { value: 1 }, v2FormRecall: { value: 1 }, missingV2Forms: [], aspectPartnerCorrect: true });
    expect(scoreDetails(expectation('iść'), 'm', v1([...iscForms], { aspectPartner: 'pójść' })).v2FormRecall).toBeNull();
  });

  it('flags forms that must not exist (absent specs), through the mapper', () => {
    const drzwi: Details = {
      meanings: [{ translation: 'дверь', examples, explanation: null, register: null }],
      paradigm: {
        kind: 'noun',
        pluralAgreement: 'nonvir',
        sg: { nom: ['drzwi'], gen: [], dat: [], acc: [], inst: [], loc: [], voc: [] },
        pl: { nom: ['drzwi'], gen: ['drzwi'], dat: ['drzwiom'], acc: ['drzwi'], inst: ['drzwiami'], loc: ['drzwiach'], voc: ['drzwi'] },
      },
      aspectPartner: null,
      notes: null,
    };
    const lexeme = { lemma: 'drzwi', pos: 'noun', discriminator: 'pt' } as const;
    const withSingular = scoreDetails(expectation('drzwi'), 'm', viewOfV2(drzwi, lexeme));
    expect(withSingular).toMatchObject({ absentFormsOk: false, unexpectedForms: ['drzwi'], formRecall: { value: 1 } });
    const clean = scoreDetails(expectation('drzwi'), 'm', viewOfV2({ ...drzwi, paradigm: { ...drzwi.paradigm, sg: { nom: [], gen: [], dat: [], acc: [], inst: [], loc: [], voc: [] } } as Details['paradigm'] }, lexeme));
    expect(clean.absentFormsOk).toBe(true);
    expect(scoreDetails(expectation('iść'), 'm', viewOfV2(iscV2, { lemma: 'iść', pos: 'verb', discriminator: 'impf' })).absentFormsOk).toBeNull();
  });

  it('aggregates per model', () => {
    const scores = [
      scoreDetails(expectation('iść'), 'a', v1([...iscForms], { aspectPartner: 'pójść' })),
      scoreDetails(expectation('mieć'), 'a', v1([], { aspectPartner: null })),
    ];
    expect(aggregateDetailsScores(scores)).toEqual([expect.objectContaining({
      model: 'a', entries: 2, formRecall: { numerator: 7, denominator: 14, value: 0.5 }, aspectPartnerAccuracy: { numerator: 2, denominator: 2, value: 1 },
    })]);
  });
});

describe('checkContent (layer 2, independent of refine)', () => {
  const lexeme = { lemma: 'iść', pos: 'verb', discriminator: 'impf' } as const;

  it('accepts a complete entry and measures example usage of the word', () => {
    const check = checkContent(lexeme, viewOfV2(iscV2, lexeme));
    expect(check).toMatchObject({ complete: true, problems: [], meaningsWithExamples: { value: 1 }, examplesUsingLexeme: { numerator: 2, denominator: 2 } });
  });

  it('flags meanings with fewer than 2 distinct, non-empty examples', () => {
    const duplicate = [{ pl: 'Idę do domu.', translation: 'a' }, { pl: ' idę do  domu. ', translation: 'b' }];
    const view = viewOfV2({ ...iscV2, meanings: [{ ...iscV2.meanings[0], translation: 'идти', examples: duplicate, explanation: null, register: null }] }, lexeme);
    expect(checkContent(lexeme, view)).toMatchObject({ complete: false, problems: ['meaning_0_examples_lt_2'] });
    const empty = v1([...iscForms], { meanings: [{ translation: 'x', explanation: 'Idę do domu. — Я иду домой.', register: null, examples: [] }] });
    expect(checkContent(lexeme, empty).problems).toEqual(['meaning_0_examples_lt_2']);
  });

  it('flags a missing minimum paradigm', () => {
    expect(checkContent(lexeme, v1([], { meanings: [{ translation: 'x', explanation: null, register: null, examples }] })).problems)
      .toEqual(['paradigm_missing_nonPast', 'paradigm_missing_past']);
  });
});

describe('aggregateDetailsLayers', () => {
  function record(status: CallRecord['status'], latencyMs: number, errorKind: CallRecord['errorKind'] = null): CallRecord {
    return { feature: 'details', model: 'm', status, latencyMs, errorKind, productionTimeoutMs: 30_000 } as CallRecord;
  }

  it('separates schema validity, content completeness, and latency', () => {
    const complete = checkContent({ lemma: 'iść', pos: 'verb', discriminator: 'impf' }, viewOfV2(iscV2, { lemma: 'iść', pos: 'verb', discriminator: 'impf' }));
    const rows: DetailsContentRow[] = [
      { subject: 'a', model: 'm', status: 'ok', content: complete },
      { subject: 'b', model: 'm', status: 'content_incomplete', content: null },
      { subject: 'c', model: 'm', status: 'schema_invalid', content: null },
      { subject: 'd', model: 'm', status: 'provider_error', content: null },
    ];
    const records = [record('ok', 12_000), record('content_incomplete', 14_000), record('schema_invalid', 20_000), record('provider_error', 30_000, 'timeout')];
    const [layers] = aggregateDetailsLayers(rows, records);
    expect(layers).toMatchObject({
      calls: 4,
      schemaValid: { numerator: 2, denominator: 4 },
      contentComplete: { numerator: 1, denominator: 2 },
      overProductionTimeout: { numerator: 1, denominator: 4 },
      latency: { calls: 4, withinTarget: { numerator: 2, denominator: 4 } },
    });
  });
});
