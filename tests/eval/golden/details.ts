import type { ShortTranslationLexeme } from '../../../server/core/modules/llm/index';
import type { TagSpec } from './morphology';

// Automated expectations for the `details` prompt (pilot, 2026-11-16).
// DRAFT: new data, pending native-speaker review (plan Q-6), like the lookup set.
//
// - requiredForms: key forms that must appear, each with acceptable tag
//   combinations (any one may match; only listed categories are compared).
//   Reflexive "się" is ignored when comparing forms.
// - aspectPartner: explicit. `accepted` lists every acceptable value, where
//   null means "no partner". Omitted = not scored (e.g. non-verbs). An
//   imperfective verb is NOT assumed to have a perfective partner.
// - minMeanings: minimum number of distinct meanings (multi-sense words).
// - v2Forms (details v2, 2026-11-17): forms only the v2 paradigm provides:
//   conditionals derived from the model's past tense
//   (shared/dictionary/conditional.ts) and comparative/superlative base
//   forms. Scored only for v2 outputs, so v1 results stay comparable.
// - absent: tag specs no returned form may match (forms that do not exist,
//   e.g. the singular of a plural-only noun). Checks the model and the mapper.
//
// v2 additions (2026-11-17) are difficult cases for the paradigm mapper:
// animacy, virile plurals, plural-only nouns, suppletive and analytic
// comparison, reflexive and defective verbs, alternations, biaspectual verbs.

export type ExpectedForm = Readonly<{ form: string; tags: readonly TagSpec[] }>;

export type DetailsExpectation = Readonly<{
  lexeme: ShortTranslationLexeme;
  requiredForms: readonly ExpectedForm[];
  v2Forms?: readonly ExpectedForm[];
  absent?: readonly TagSpec[];
  aspectPartner?: Readonly<{ accepted: readonly (string | null)[]; note?: string }>;
  minMeanings?: number;
  note?: string;
}>;

const present = (person: '1' | '3', number: 'sg' | 'pl'): TagSpec => ({ tense: 'present', person, number });
const past = (number: 'sg' | 'pl'): TagSpec => ({ tense: 'past', number });
const imperative2sg: TagSpec = { mood: 'imperative', person: '2', number: 'sg' };
// Perfective non-past forms are morphologically present but semantically future;
// either label is accepted.
const nonPast = (person: '1' | '3', number: 'sg' | 'pl'): TagSpec[] => [{ tense: 'future', person, number }, present(person, number)];
const conditional = (person: '1' | '2' | '3', number: 'sg' | 'pl', gender: TagSpec['gender']): TagSpec[] => [{ mood: 'conditional', person, number, gender }];
const cn = (grammaticalCase: NonNullable<TagSpec['case']>, number: 'sg' | 'pl', gender?: TagSpec['gender']): TagSpec => ({ case: grammaticalCase, number, ...(gender ? { gender } : {}) });
const degree = (value: 'com' | 'sup'): TagSpec[] => [{ degree: value, case: 'nom', number: 'sg' }];

export const detailsExpectations: readonly DetailsExpectation[] = [
  {
    lexeme: { lemma: 'iść', pos: 'verb', discriminator: 'impf' },
    requiredForms: [
      { form: 'idę', tags: [present('1', 'sg')] },
      { form: 'idzie', tags: [present('3', 'sg')] },
      { form: 'idą', tags: [present('3', 'pl')] },
      { form: 'szedł', tags: [past('sg')] },
      { form: 'szła', tags: [past('sg')] },
      { form: 'szli', tags: [past('pl')] },
      { form: 'idź', tags: [imperative2sg] },
    ],
    v2Forms: [
      { form: 'szedłbym', tags: conditional('1', 'sg', 'm1') },
      { form: 'szłabyś', tags: conditional('2', 'sg', 'f') },
      { form: 'szlibyśmy', tags: conditional('1', 'pl', 'm1') },
    ],
    aspectPartner: { accepted: ['pójść'] },
  },
  {
    lexeme: { lemma: 'pójść', pos: 'verb', discriminator: 'pf' },
    requiredForms: [
      { form: 'pójdę', tags: nonPast('1', 'sg') },
      { form: 'pójdzie', tags: nonPast('3', 'sg') },
      { form: 'pójdą', tags: nonPast('3', 'pl') },
      { form: 'poszedł', tags: [past('sg')] },
      { form: 'poszła', tags: [past('sg')] },
      { form: 'poszli', tags: [past('pl')] },
      // Confirmed by the owner (2026-11-16) as a valid imperative of pójść.
      { form: 'pójdź', tags: [imperative2sg] },
    ],
    v2Forms: [
      { form: 'poszedłbym', tags: conditional('1', 'sg', 'm1') },
      { form: 'poszłyby', tags: conditional('3', 'pl', 'nonvir') },
    ],
    aspectPartner: { accepted: ['iść'] },
  },
  {
    lexeme: { lemma: 'mieć', pos: 'verb', discriminator: 'impf' },
    requiredForms: [
      { form: 'mam', tags: [present('1', 'sg')] },
      { form: 'ma', tags: [present('3', 'sg')] },
      { form: 'mają', tags: [present('3', 'pl')] },
      { form: 'miał', tags: [past('sg')] },
      { form: 'miała', tags: [past('sg')] },
      { form: 'mieli', tags: [past('pl')] },
      { form: 'miej', tags: [imperative2sg] },
    ],
    v2Forms: [
      { form: 'miałbym', tags: conditional('1', 'sg', 'm1') },
      { form: 'mielibyśmy', tags: conditional('1', 'pl', 'm1') },
    ],
    aspectPartner: { accepted: [null], note: 'Imperfective-only verb: no aspect partner.' },
  },
  {
    lexeme: { lemma: 'bać się', pos: 'verb', discriminator: 'impf' },
    requiredForms: [
      { form: 'boję się', tags: [present('1', 'sg')] },
      { form: 'boi się', tags: [present('3', 'sg')] },
      { form: 'boją się', tags: [present('3', 'pl')] },
      { form: 'bał się', tags: [past('sg')] },
      { form: 'bała się', tags: [past('sg')] },
      { form: 'bali się', tags: [past('pl')] },
      { form: 'bój się', tags: [imperative2sg] },
    ],
    v2Forms: [
      { form: 'bałbym się', tags: conditional('1', 'sg', 'm1') },
      { form: 'bałaby się', tags: conditional('3', 'sg', 'f') },
    ],
    aspectPartner: {
      accepted: [null],
      note: 'No aspect partner (owner 2026-11-18; pl.wiktionary "[dk.] brak"). przestraszyć się / wystraszyć się are semantically related, not strict aspect partners.',
    },
  },
  {
    lexeme: { lemma: 'dobry', pos: 'adj', discriminator: '' },
    requiredForms: [
      { form: 'dobry', tags: [{ case: 'nom', number: 'sg' }] },
      { form: 'dobra', tags: [{ case: 'nom', number: 'sg' }] },
      { form: 'dobre', tags: [{ case: 'nom', number: 'sg' }, { case: 'nom', number: 'pl' }] },
      { form: 'dobrego', tags: [{ case: 'gen', number: 'sg' }, { case: 'acc', number: 'sg' }] },
      { form: 'dobrej', tags: [{ case: 'gen', number: 'sg' }, { case: 'dat', number: 'sg' }, { case: 'loc', number: 'sg' }] },
      { form: 'dobrzy', tags: [{ case: 'nom', number: 'pl' }] },
      { form: 'dobrymi', tags: [{ case: 'inst', number: 'pl' }] },
    ],
    v2Forms: [
      { form: 'lepszy', tags: degree('com') },
      { form: 'najlepszy', tags: degree('sup') },
    ],
    note: 'Suppletive comparison (v2 only: v1 had no comparison forms).',
  },
  {
    lexeme: { lemma: 'zamek', pos: 'noun', discriminator: 'm3' },
    requiredForms: [
      { form: 'zamek', tags: [{ case: 'nom', number: 'sg' }, { case: 'acc', number: 'sg' }] },
      { form: 'zamku', tags: [{ case: 'gen', number: 'sg' }, { case: 'loc', number: 'sg' }, { case: 'voc', number: 'sg' }] },
      { form: 'zamki', tags: [{ case: 'nom', number: 'pl' }, { case: 'acc', number: 'pl' }] },
      { form: 'zamków', tags: [{ case: 'gen', number: 'pl' }] },
    ],
    minMeanings: 3,
    note: 'castle / lock / zipper: at least 3 distinct meanings.',
  },

  // --- Details v2 difficult cases (2026-11-17) ---------------------------
  {
    lexeme: { lemma: 'pies', pos: 'noun', discriminator: 'm2' },
    requiredForms: [
      { form: 'psa', tags: [cn('gen', 'sg', 'm2'), cn('acc', 'sg', 'm2')] },
      { form: 'psem', tags: [cn('inst', 'sg')] },
      { form: 'psie', tags: [cn('loc', 'sg'), cn('voc', 'sg')] },
      { form: 'psy', tags: [cn('nom', 'pl'), cn('acc', 'pl')] },
      { form: 'psów', tags: [cn('gen', 'pl')] },
    ],
    note: 'Animate (m2): accusative singular = genitive; mobile -e-.',
  },
  {
    lexeme: { lemma: 'brat', pos: 'noun', discriminator: 'm1' },
    requiredForms: [
      { form: 'brata', tags: [cn('gen', 'sg', 'm1'), cn('acc', 'sg', 'm1')] },
      { form: 'bracia', tags: [cn('nom', 'pl', 'm1')] },
      { form: 'braci', tags: [cn('gen', 'pl'), cn('acc', 'pl')] },
      { form: 'braćmi', tags: [cn('inst', 'pl')] },
    ],
    note: 'Personal (m1): irregular virile plural; accusative plural = genitive.',
  },
  {
    lexeme: { lemma: 'ręka', pos: 'noun', discriminator: 'f' },
    requiredForms: [
      { form: 'ręki', tags: [cn('gen', 'sg', 'f')] },
      { form: 'rękę', tags: [cn('acc', 'sg')] },
      { form: 'ręce', tags: [cn('dat', 'sg'), cn('loc', 'sg'), cn('nom', 'pl')] },
      { form: 'rąk', tags: [cn('gen', 'pl')] },
    ],
    note: 'Alternations (ę/ą, k/c). Instrumental plural rękami / rękoma is not scored (one canonical form per cell).',
  },
  {
    lexeme: { lemma: 'oko', pos: 'noun', discriminator: 'n' },
    requiredForms: [
      { form: 'oka', tags: [cn('gen', 'sg', 'n')] },
      { form: 'oczy', tags: [cn('nom', 'pl', 'n'), cn('acc', 'pl')] },
      { form: 'oczu', tags: [cn('gen', 'pl')] },
    ],
    note: 'Irregular plural (the eye sense). Instrumental plural oczami / oczyma is not scored.',
  },
  {
    lexeme: { lemma: 'drzwi', pos: 'noun', discriminator: 'pt' },
    requiredForms: [
      { form: 'drzwi', tags: [cn('nom', 'pl', 'nonvir'), cn('gen', 'pl'), cn('acc', 'pl')] },
      { form: 'drzwiom', tags: [cn('dat', 'pl', 'nonvir')] },
      { form: 'drzwiach', tags: [cn('loc', 'pl')] },
    ],
    absent: [{ number: 'sg' }],
    note: 'Plural-only, non-virile agreement: no singular forms; gender nonvir requires pluralAgreement = nonvir.',
  },
  {
    lexeme: { lemma: 'wysoki', pos: 'adj', discriminator: '' },
    requiredForms: [
      { form: 'wysokiego', tags: [cn('gen', 'sg'), cn('acc', 'sg', 'm1')] },
      { form: 'wysocy', tags: [cn('nom', 'pl', 'm1')] },
      { form: 'wysokie', tags: [cn('nom', 'pl', 'nonvir')] },
      { form: 'wysokich', tags: [cn('gen', 'pl'), cn('acc', 'pl', 'm1')] },
    ],
    v2Forms: [
      { form: 'wyższy', tags: degree('com') },
      { form: 'najwyższy', tags: degree('sup') },
    ],
    note: 'k/c alternation in the virile plural; irregular comparative.',
  },
  {
    lexeme: { lemma: 'tani', pos: 'adj', discriminator: '' },
    requiredForms: [
      { form: 'taniego', tags: [cn('gen', 'sg')] },
      { form: 'tania', tags: [cn('nom', 'sg', 'f')] },
      { form: 'tanie', tags: [cn('nom', 'sg', 'n'), cn('nom', 'pl', 'nonvir')] },
      { form: 'tanich', tags: [cn('gen', 'pl')] },
    ],
    v2Forms: [
      { form: 'tańszy', tags: degree('com') },
      { form: 'najtańszy', tags: degree('sup') },
    ],
    note: 'Soft stem.',
  },
  {
    lexeme: { lemma: 'zmęczony', pos: 'adj', discriminator: '' },
    requiredForms: [
      { form: 'zmęczonego', tags: [cn('gen', 'sg')] },
      { form: 'zmęczeni', tags: [cn('nom', 'pl', 'm1')] },
      { form: 'zmęczone', tags: [cn('nom', 'pl', 'nonvir')] },
    ],
    absent: [{ degree: 'com' }, { degree: 'sup' }],
    note: 'Participial adjective: analytic comparison only (bardziej zmęczony), so no synthetic com/sup word forms.',
  },
  {
    lexeme: { lemma: 'drewniany', pos: 'adj', discriminator: '' },
    requiredForms: [
      { form: 'drewnianego', tags: [cn('gen', 'sg')] },
      { form: 'drewniana', tags: [cn('nom', 'sg', 'f')] },
      { form: 'drewniane', tags: [cn('nom', 'pl', 'nonvir')] },
    ],
    absent: [{ degree: 'com' }, { degree: 'sup' }],
    note: 'Relational adjective: not gradable.',
  },
  {
    lexeme: { lemma: 'nieść', pos: 'verb', discriminator: 'impf' },
    requiredForms: [
      { form: 'niosę', tags: [present('1', 'sg')] },
      { form: 'niesie', tags: [present('3', 'sg')] },
      { form: 'niosą', tags: [present('3', 'pl')] },
      { form: 'niósł', tags: [past('sg')] },
      { form: 'niosła', tags: [past('sg')] },
      { form: 'nieśli', tags: [past('pl')] },
      { form: 'nieś', tags: [imperative2sg] },
    ],
    v2Forms: [
      { form: 'niósłbym', tags: conditional('1', 'sg', 'm1') },
      { form: 'niosłabym', tags: conditional('1', 'sg', 'f') },
      { form: 'nieślibyśmy', tags: conditional('1', 'pl', 'm1') },
    ],
    aspectPartner: { accepted: [null], note: 'No aspect partner (owner 2026-11-18; pl.wiktionary "[dk.] brak"). Prefixed perfectives (zanieść, przynieść, ...) are related verbs, not partners.' },
    note: 'Vowel alternations (ó/o, o/e); the conditional follows the 3rd-person base (niósłbym, not *niosłbym).',
  },
  {
    lexeme: { lemma: 'móc', pos: 'verb', discriminator: 'impf' },
    requiredForms: [
      { form: 'mogę', tags: [present('1', 'sg')] },
      { form: 'może', tags: [present('3', 'sg')] },
      { form: 'mogą', tags: [present('3', 'pl')] },
      { form: 'mógł', tags: [past('sg')] },
      { form: 'mogła', tags: [past('sg')] },
      { form: 'mogli', tags: [past('pl')] },
    ],
    v2Forms: [
      { form: 'mógłbym', tags: conditional('1', 'sg', 'm1') },
      { form: 'moglibyśmy', tags: conditional('1', 'pl', 'm1') },
    ],
    absent: [{ mood: 'imperative' }],
    aspectPartner: { accepted: [null], note: 'No aspect partner (owner 2026-11-18).' },
    note: 'Defective: no imperative in standard use (DRAFT: confirm in SGJP review).',
  },
  {
    lexeme: { lemma: 'być', pos: 'verb', discriminator: 'impf' },
    requiredForms: [
      { form: 'jestem', tags: [present('1', 'sg')] },
      { form: 'jest', tags: [present('3', 'sg')] },
      { form: 'są', tags: [present('3', 'pl')] },
      { form: 'był', tags: [past('sg')] },
      { form: 'była', tags: [past('sg')] },
      { form: 'byli', tags: [past('pl')] },
      { form: 'bądź', tags: [imperative2sg] },
    ],
    v2Forms: [
      { form: 'byłbym', tags: conditional('1', 'sg', 'm1') },
      { form: 'bylibyśmy', tags: conditional('1', 'pl', 'm1') },
    ],
    aspectPartner: { accepted: [null], note: 'No aspect partner.' },
    note: 'Suppletive present; the future (będę) is outside the paradigm (nonPast = present for imperfective verbs).',
  },
  {
    lexeme: { lemma: 'aresztować', pos: 'verb', discriminator: 'biasp' },
    requiredForms: [
      { form: 'aresztuję', tags: nonPast('1', 'sg') },
      { form: 'aresztuje', tags: nonPast('3', 'sg') },
      { form: 'aresztował', tags: [past('sg')] },
      { form: 'aresztowali', tags: [past('pl')] },
      { form: 'aresztuj', tags: [imperative2sg] },
    ],
    aspectPartner: { accepted: [null], note: 'No aspect partner (owner 2026-11-18); biaspectual classification is kept in the lexeme discriminator (biasp).' },
    note: 'Biaspectual: non-past forms are labeled present (D-41); either label is accepted here.',
  },
];

export function detailsExpectationFor(lexeme: ShortTranslationLexeme): DetailsExpectation | undefined {
  return detailsExpectations.find(entry =>
    entry.lexeme.lemma === lexeme.lemma && entry.lexeme.pos === lexeme.pos && entry.lexeme.discriminator === lexeme.discriminator);
}
