import type { Discriminator, FormGender, GrammaticalCase, GrammaticalTags, PartOfSpeech } from '../contracts/dictionary';
import { caseSlots, imperativeSlots, nonPastSlots, pastSlots } from '../contracts/paradigm';
import type { AdjectiveParadigm, NounParadigm, Paradigm, ParadigmCell, PastSlot, VerbParadigm } from '../contracts/paradigm';
import { canonicalizeTags } from './canonical-tags';
import { deriveConditional } from './conditional';
import { buildTagKey } from './tags';

export type TaggedForm = Readonly<{ form: string; tags: GrammaticalTags }>;
export type ParadigmLexeme = Readonly<{ pos: PartOfSpeech; discriminator: Discriminator }>;

const NO_TAGS: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };
const MASCULINE: readonly FormGender[] = ['m1', 'm2', 'm3'];

/** Past and conditional slot → person, number, and the form genders it covers. */
const PAST_SLOT_TAGS: Readonly<Record<PastSlot, Readonly<{ person: '1' | '2' | '3'; number: 'sg' | 'pl'; genders: readonly FormGender[] }>>> = {
  sg1m: { person: '1', number: 'sg', genders: MASCULINE },
  sg1f: { person: '1', number: 'sg', genders: ['f'] },
  sg2m: { person: '2', number: 'sg', genders: MASCULINE },
  sg2f: { person: '2', number: 'sg', genders: ['f'] },
  sg3m: { person: '3', number: 'sg', genders: MASCULINE },
  sg3f: { person: '3', number: 'sg', genders: ['f'] },
  sg3n: { person: '3', number: 'sg', genders: ['n'] },
  pl1vir: { person: '1', number: 'pl', genders: ['m1'] },
  pl1nonvir: { person: '1', number: 'pl', genders: ['nonvir'] },
  pl2vir: { person: '2', number: 'pl', genders: ['m1'] },
  pl2nonvir: { person: '2', number: 'pl', genders: ['nonvir'] },
  pl3vir: { person: '3', number: 'pl', genders: ['m1'] },
  pl3nonvir: { person: '3', number: 'pl', genders: ['nonvir'] },
};

const personNumber = (slot: string) => ({ person: slot.slice(2, 3) as '1' | '2' | '3', number: slot.slice(0, 2) as 'sg' | 'pl' });

/** Synthetic forms only: analytic comparisons ("bardziej zmęczony") are display text, not word forms. */
const isSingleWord = (form: string) => !/\s/u.test(form);

/**
 * Expands a paradigm into tagged word forms in the canonical tag convention
 * (D-41), for `word_forms` and evaluation scoring. Syncretic cells expand to
 * every gender they cover (masculine singular → m1, m2, m3); the accusative
 * of masculine adjectives follows animacy. Verb conditionals are derived from
 * the past tense. Duplicates (same form and tags) are removed.
 */
export function paradigmToWordForms(lexeme: ParadigmLexeme, paradigm: Paradigm): TaggedForm[] {
  const raw = expand(lexeme, paradigm);
  const seen = new Set<string>();
  const result: TaggedForm[] = [];
  for (const entry of raw) {
    const tags = canonicalizeTags(lexeme.pos, lexeme.discriminator, entry.tags);
    const identity = `${formKey(entry.form)}|${buildTagKey(tags)}`;
    if (seen.has(identity)) {
      continue;
    }
    seen.add(identity);
    result.push({ form: entry.form, tags });
  }
  return result;
}

function formKey(form: string): string {
  return form.normalize('NFC').trim().toLowerCase().normalize('NFC');
}

function each(cell: ParadigmCell, tags: Partial<GrammaticalTags>): TaggedForm[] {
  return cell.map(form => ({ form, tags: { ...NO_TAGS, ...tags } }));
}

function expand(lexeme: ParadigmLexeme, paradigm: Paradigm): TaggedForm[] {
  switch (paradigm.kind) {
    case 'noun':
      return expandNoun(lexeme, paradigm);
    case 'adjective':
      return expandAdjective(paradigm);
    case 'verb':
      return expandVerb(lexeme, paradigm);
    case 'list':
      return paradigm.forms.map(entry => ({ form: entry.form, tags: entry.tags }));
  }
}

function expandNoun(lexeme: ParadigmLexeme, paradigm: NounParadigm): TaggedForm[] {
  // canonicalizeTags replaces this with the lexeme gender for m1..n nouns. For
  // pt nouns, only a non-virile agreement yields a gender; otherwise null.
  const gender: FormGender | null = lexeme.discriminator === 'pt' && paradigm.pluralAgreement === 'nonvir' ? 'nonvir' : null;
  return (['sg', 'pl'] as const).flatMap(number =>
    caseSlots.flatMap(grammaticalCase => each(paradigm[number][grammaticalCase], { case: grammaticalCase, number, gender })));
}

function expandAdjective(paradigm: AdjectiveParadigm): TaggedForm[] {
  const forms: TaggedForm[] = [];
  const add = (cell: ParadigmCell, grammaticalCase: GrammaticalCase, number: 'sg' | 'pl', genders: readonly FormGender[]) => {
    for (const gender of genders) {
      forms.push(...each(cell, { case: grammaticalCase, number, gender, degree: 'pos' }));
    }
  };
  for (const slot of ['nom', 'gen', 'dat', 'inst', 'loc', 'voc'] as const) {
    add(paradigm.sgM[slot], slot, 'sg', MASCULINE);
  }
  add(paradigm.sgM.accAnim, 'acc', 'sg', ['m1', 'm2']);
  add(paradigm.sgM.accInan, 'acc', 'sg', ['m3']);
  for (const slot of caseSlots) {
    add(paradigm.sgF[slot], slot, 'sg', ['f']);
    add(paradigm.sgN[slot], slot, 'sg', ['n']);
    add(paradigm.plVir[slot], slot, 'pl', ['m1']);
    add(paradigm.plNonvir[slot], slot, 'pl', ['nonvir']);
  }
  for (const [cell, degree] of [[paradigm.comparative, 'com'], [paradigm.superlative, 'sup']] as const) {
    for (const gender of MASCULINE) {
      forms.push(...each(cell.filter(isSingleWord), { case: 'nom', number: 'sg', gender, degree }));
    }
  }
  return forms;
}

function expandVerb(lexeme: ParadigmLexeme, paradigm: VerbParadigm): TaggedForm[] {
  const nonPastTense = lexeme.discriminator === 'pf' ? 'future' : 'present';
  const forms: TaggedForm[] = [...each(paradigm.infinitive, { verbForm: 'infinitive' })];
  for (const slot of nonPastSlots) {
    forms.push(...each(paradigm.nonPast[slot], { verbForm: 'finite', ...personNumber(slot), tense: nonPastTense, mood: 'indicative' }));
  }
  const conditional = deriveConditional(paradigm.past);
  for (const slot of pastSlots) {
    const { person, number, genders } = PAST_SLOT_TAGS[slot];
    for (const gender of genders) {
      forms.push(...each(paradigm.past[slot], { verbForm: 'finite', person, number, gender, tense: 'past', mood: 'indicative' }));
      forms.push(...each(conditional[slot], { verbForm: 'finite', person, number, gender, mood: 'conditional' }));
    }
  }
  for (const slot of imperativeSlots) {
    forms.push(...each(paradigm.imperative[slot], { verbForm: 'finite', ...personNumber(slot), mood: 'imperative' }));
  }
  return forms;
}
