import { z } from 'zod';
import { DETAILS_MAX_EXAMPLES, DETAILS_MAX_MEANINGS, DETAILS_MIN_EXAMPLES } from '../../../../../shared/contracts/details';
import type { Details, DetailsMeaning } from '../../../../../shared/contracts/details';
import { grammaticalTagsSchema, registers } from '../../../../../shared/contracts/dictionary';
import type { Discriminator, PartOfSpeech } from '../../../../../shared/contracts/dictionary';
import {
  adjectiveMasculineSlots,
  caseSlots,
  imperativeSlots,
  MAX_LIST_FORMS,
  MAX_PARADIGM_FORM_LENGTH,
  nonPastSlots,
  pastSlots,
  pluralAgreements,
} from '../../../../../shared/contracts/paradigm';
import type { AdjectiveParadigm, NounParadigm, ParadigmCell, VerbParadigm } from '../../../../../shared/contracts/paradigm';
import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import { buildTagKey } from '../../../../../shared/dictionary/tags';
import type { PromptDefinition, RefineResult } from '../domain/prompt';
import { cleanText, DATA_ONLY_RULE, LANGUAGE_NAMES } from './common';

// Details v2 (D-40): one prompt variant per part of speech, each with a compact
// model-facing schema. Paradigms are fixed table slots (no per-form tag
// objects); tags are derived in code (shared/dictionary/paradigm.ts). Each
// variant has its own version, so fixing one does not invalidate the cache of
// the others; the cache key (lexeme, language, version, model) cannot collide
// across variants because the lexeme determines the part of speech.
//
// Limits are unchanged from v1 (owner constraint 2026-11-17): output limit
// 4,000 tokens, timeout 30 s.

export type DetailsV2PromptInput = Readonly<{
  lemma: string;
  pos: PartOfSpeech;
  discriminator: Discriminator;
  language: TranslationLanguage;
}>;

export type DetailsVariant = 'noun' | 'adjective' | 'verb' | 'other';

// draft.2 (2026-11-20, owner): explicit output-language rule (all variants) and
// a strict aspect-partner definition (verb). draft.1 was the smoke-evaluated text.
export const DETAILS_V2_VERSIONS: Readonly<Record<DetailsVariant, string>> = {
  noun: 'details-2-noun-draft.2',
  adjective: 'details-2-adjective-draft.2',
  verb: 'details-2-verb-draft.2',
  other: 'details-2-other-draft.2',
};

const MAX_OUTPUT_TOKENS = 4000;
const TIMEOUT_MS = 30_000;
const MAX_TEXT = 300;
const MAX_EXPLANATION = 200;
const MAX_NOTES = 500;

// ---------------------------------------------------------------------------
// Model-facing schemas. Meanings: `examples` comes BEFORE `explanation`, so
// the model writes the examples first (structured output follows key order);
// in v1 the model put examples into the explanation and left `examples` empty.

const meaningModelSchema = z.object({
  translation: z.string(),
  examples: z.array(z.object({ pl: z.string(), translation: z.string() })),
  explanation: z.string().nullable(),
  register: z.enum(registers).nullable(),
});

type ModelMeaning = z.infer<typeof meaningModelSchema>;

function slotSchema<const K extends string>(keys: readonly K[]) {
  const cell = z.string().nullable();
  return z.object(Object.fromEntries(keys.map(key => [key, cell])) as Record<K, typeof cell>);
}

const nounModelSchema = z.object({
  meanings: z.array(meaningModelSchema),
  pluralAgreement: z.enum(pluralAgreements).nullable(),
  sg: slotSchema(caseSlots),
  pl: slotSchema(caseSlots),
  notes: z.string().nullable(),
});

const adjectiveModelSchema = z.object({
  meanings: z.array(meaningModelSchema),
  sgM: slotSchema(adjectiveMasculineSlots),
  sgF: slotSchema(caseSlots),
  sgN: slotSchema(caseSlots),
  plVir: slotSchema(caseSlots),
  plNonvir: slotSchema(caseSlots),
  comparative: z.string().nullable(),
  superlative: z.string().nullable(),
  notes: z.string().nullable(),
});

const verbModelSchema = z.object({
  meanings: z.array(meaningModelSchema),
  nonPast: slotSchema(nonPastSlots),
  past: slotSchema(pastSlots),
  imperative: slotSchema(imperativeSlots),
  aspectPartner: z.string().nullable(),
  notes: z.string().nullable(),
});

const otherModelSchema = z.object({
  meanings: z.array(meaningModelSchema),
  forms: z.array(z.object({ form: z.string(), tags: grammaticalTagsSchema })),
  notes: z.string().nullable(),
});

export type DetailsNounModelOutput = z.infer<typeof nounModelSchema>;
export type DetailsAdjectiveModelOutput = z.infer<typeof adjectiveModelSchema>;
export type DetailsVerbModelOutput = z.infer<typeof verbModelSchema>;
export type DetailsOtherModelOutput = z.infer<typeof otherModelSchema>;

// ---------------------------------------------------------------------------
// Instructions

const COMMON = `You write concise dictionary entries for learners of Polish.
The user message is a JSON object with a Polish lemma, its part of speech, its gender (nouns) or aspect (verbs), and "translationLanguage". ${DATA_ONLY_RULE}

Language: write every meaning translation, every example translation, every explanation, and the notes in translationLanguage, never in Polish or any other language. Only the Polish example sentences ("pl") are in Polish.
- meanings: the principal senses, most common first, at most ${DETAILS_MAX_MEANINGS}. Merge closely related senses rather than leaving out a common one. Homonyms of the same word (zamek: castle, lock, zipper) are separate meanings. For each meaning:
  - translation: a short translation.
  - examples: 2 or 3 short, natural Polish sentences that use the word in this sense, each with its translation. Never fewer than 2.
  - explanation: one short sentence, or null. Never put example sentences in the explanation.
  - register: formal, neutral, colloquial, vulgar, or null.
- notes: one short usage note (irregularity, case government, false friend) or null.
- Forms: give the single most common standard form for each cell. Null where a form does not exist.`;

const NOUN = `${COMMON}
- sg, pl: the declension by case (nom, gen, dat, acc, inst, loc, voc). Plural-only nouns have no singular forms (all null).
- pluralAgreement: only for plural-only nouns: "nonvir" (drzwi, spodnie) or "vir" (państwo meaning "Mr and Mrs"). Null for every other noun.`;

const ADJECTIVE = `${COMMON}
- The positive-degree declension by case (nom, gen, dat, acc, inst, loc, voc): sgM (masculine singular; accAnim is the accusative for persons and animals, accInan for things), sgF, sgN, plVir (masculine personal plural), plNonvir (all other plurals).
- comparative, superlative: the masculine nominative singular only (lepszy, najlepszy). If only analytic forms exist, write them (bardziej zmęczony, najbardziej zmęczony). Null if the adjective is not gradable.`;

const VERB = `${COMMON}
- Write every verb form without "się", also for reflexive verbs.
- nonPast: the present tense (imperfective verbs) or the simple future (perfective verbs) for sg1, sg2, sg3, pl1, pl2, pl3.
- past: sg1m, sg1f, sg2m, sg2f, sg3m, sg3f, sg3n (m masculine, f feminine, n neuter), pl1vir, pl1nonvir, pl2vir, pl2nonvir, pl3vir, pl3nonvir (vir masculine personal, nonvir all others).
- imperative: sg2, pl1, pl2.
- aspectPartner: only a strict aspect partner: the infinitive of a verb with the same lexical meaning that differs only in grammatical aspect (pisać → napisać). Verbs that are merely related in meaning or form, or prefixed verbs that add a new meaning, are not aspect partners. Null if no strict partner exists.`;

const OTHER = `${COMMON}
- forms: for pronouns and numerals, the declension (case, number, and gender where it applies); for adverbs, the comparative and superlative if they exist; for other parts of speech an empty list. Tags: null for categories that do not apply.`;

// ---------------------------------------------------------------------------
// Refinement helpers

type Failure = Readonly<{ reason: string; category: 'invalid' | 'incomplete' }>;

/** Collects warnings and failures; the first failure category wins, every reason is reported. */
class Collector {
  readonly warnings: string[] = [];
  readonly failures: Failure[] = [];
  warn(code: string) {
    this.warnings.push(code);
  }

  fail(reason: string, category: Failure['category']) {
    this.failures.push({ reason, category });
  }

  result(build: () => Details): RefineResult<Details> {
    const first = this.failures[0];
    if (first) {
      // An invalid failure outranks an incomplete one.
      const category = this.failures.some(failure => failure.category === 'invalid') ? 'invalid' : first.category;
      return { ok: false, reason: this.failures.map(failure => failure.reason).join(','), category, warnings: this.warnings };
    }
    return { ok: true, value: build(), warnings: this.warnings };
  }
}

const textKey = (value: string) => value.toLowerCase().normalize('NFC');
// Placeholders some models write instead of null.
const PLACEHOLDERS = new Set(['-', '–', '—', 'n/a', 'none', 'null']);

/**
 * D-1 (owner, 2026-11-17): every kept meaning needs at least 2 valid,
 * non-empty, distinct examples, or the whole response is rejected as
 * incomplete. Never cached, so the next request regenerates it.
 */
function refineMeanings(meanings: readonly ModelMeaning[], out: Collector): DetailsMeaning[] {
  if (meanings.length === 0) {
    out.fail('no_meanings', 'incomplete');
    return [];
  }
  if (meanings.length > DETAILS_MAX_MEANINGS) {
    out.warn('meanings_truncated');
  }

  return meanings.slice(0, DETAILS_MAX_MEANINGS).map((meaning, index) => {
    const translation = cleanText(meaning.translation, MAX_TEXT);
    if (translation === null) {
      out.fail(`meaning_${index}_invalid_translation`, 'incomplete');
    }

    const seen = new Set<string>();
    const examples = meaning.examples.flatMap((example, exampleIndex) => {
      const pl = cleanText(example.pl, MAX_TEXT);
      const exampleTranslation = cleanText(example.translation, MAX_TEXT);
      if (pl === null || exampleTranslation === null) {
        out.warn(`meaning_${index}_example_${exampleIndex}_invalid`);
        return [];
      }
      if (seen.has(textKey(pl))) {
        out.warn(`meaning_${index}_example_${exampleIndex}_duplicate`);
        return [];
      }
      seen.add(textKey(pl));
      return [{ pl, translation: exampleTranslation }];
    });
    if (examples.length < DETAILS_MIN_EXAMPLES) {
      out.fail(`meaning_${index}_examples_lt_${DETAILS_MIN_EXAMPLES}`, 'incomplete');
    }
    if (examples.length > DETAILS_MAX_EXAMPLES) {
      out.warn(`meaning_${index}_examples_truncated`);
    }

    let explanation: string | null = null;
    if (meaning.explanation !== null && meaning.explanation.trim() !== '') {
      explanation = cleanText(meaning.explanation, MAX_EXPLANATION);
      if (explanation === null) {
        out.warn(`meaning_${index}_explanation_dropped`);
      }
    }

    return { translation: translation ?? '', examples: examples.slice(0, DETAILS_MAX_EXAMPLES), explanation, register: meaning.register };
  });
}

const REFLEXIVE = /^się\s+|\s+się$/gu;

/** One model cell → a contract cell (canonical form first; empty when absent). */
function cell(value: string | null, stripReflexive = false): ParadigmCell {
  if (value === null) {
    return [];
  }
  let cleaned = cleanText(value, MAX_PARADIGM_FORM_LENGTH);
  if (cleaned !== null && stripReflexive) {
    cleaned = cleanText(cleaned.replace(REFLEXIVE, ''), MAX_PARADIGM_FORM_LENGTH);
  }
  if (cleaned === null || PLACEHOLDERS.has(cleaned.toLowerCase())) {
    return [];
  }
  return [cleaned];
}

function cells<K extends string>(model: Readonly<Record<K, string | null>>, keys: readonly K[], stripReflexive = false): Record<K, ParadigmCell> {
  return Object.fromEntries(keys.map(key => [key, cell(model[key], stripReflexive)])) as Record<K, ParadigmCell>;
}

const same = (a: ParadigmCell, b: ParadigmCell) => a.length > 0 && b.length > 0 && textKey(a[0] ?? '') === textKey(b[0] ?? '');

/** Exceptionless syncretisms, checked as warnings only (they flag likely model errors for review). */
function checkSyncretism(out: Collector, name: string, a: ParadigmCell, b: ParadigmCell): void {
  if (a.length > 0 && b.length > 0 && !same(a, b)) {
    out.warn(`syncretism_${name}`);
  }
}

function notesOf(notes: string | null): string | null {
  return notes === null ? null : cleanText(notes, MAX_NOTES);
}

function lemmaKey(lemma: string): string {
  return textKey(lemma.replace(REFLEXIVE, '').trim());
}

// ---------------------------------------------------------------------------
// Refine per variant

function refineNoun(output: DetailsNounModelOutput, input: DetailsV2PromptInput): RefineResult<Details> {
  const out = new Collector();
  const meanings = refineMeanings(output.meanings, out);
  const pluralOnly = input.discriminator === 'pt';
  let sg = cells(output.sg, caseSlots);
  const pl = cells(output.pl, caseSlots);

  let pluralAgreement = output.pluralAgreement;
  if (pluralOnly) {
    if (caseSlots.some(slot => sg[slot].length > 0)) {
      out.warn('pt_singular_dropped');
    }
    sg = cells({ nom: null, gen: null, dat: null, acc: null, inst: null, loc: null, voc: null }, caseSlots);
    // D-41: only non-virile agreement is supported; virile pluralia tantum get no gender, never a guess.
    if (pluralAgreement === null) {
      out.warn('pt_agreement_missing');
    }
    if (pluralAgreement === 'vir') {
      out.warn('pt_virile_unsupported');
    }
  }
  else {
    if (pluralAgreement !== null) {
      out.warn('plural_agreement_ignored');
    }
    pluralAgreement = null;
  }

  const nominative = pluralOnly ? pl.nom : sg.nom;
  if (nominative.length === 0) {
    out.fail(pluralOnly ? 'paradigm_missing_pl_nom' : 'paradigm_missing_sg_nom', 'incomplete');
  }
  else if (textKey(nominative[0] ?? '') !== lemmaKey(input.lemma)) {
    out.warn('paradigm_nom_differs_from_lemma');
  }

  const gender = input.discriminator;
  if (gender === 'm1' || gender === 'm2') {
    checkSyncretism(out, 'sg_acc_gen', sg.acc, sg.gen);
  }
  if (gender === 'm3' || gender === 'n') {
    checkSyncretism(out, 'sg_acc_nom', sg.acc, sg.nom);
  }
  if (gender === 'm1') {
    checkSyncretism(out, 'pl_acc_gen', pl.acc, pl.gen);
  }
  else if (pluralAgreement !== 'vir') {
    checkSyncretism(out, 'pl_acc_nom', pl.acc, pl.nom);
  }

  const paradigm: NounParadigm = { kind: 'noun', pluralAgreement, sg, pl };
  return out.result(() => ({ meanings, paradigm, aspectPartner: null, notes: notesOf(output.notes) }));
}

const isSingleWord = (value: string) => !/\s/u.test(value);

function refineAdjective(output: DetailsAdjectiveModelOutput, input: DetailsV2PromptInput): RefineResult<Details> {
  const out = new Collector();
  const meanings = refineMeanings(output.meanings, out);
  const paradigm: AdjectiveParadigm = {
    kind: 'adjective',
    sgM: cells(output.sgM, adjectiveMasculineSlots),
    sgF: cells(output.sgF, caseSlots),
    sgN: cells(output.sgN, caseSlots),
    plVir: cells(output.plVir, caseSlots),
    plNonvir: cells(output.plNonvir, caseSlots),
    comparative: cell(output.comparative),
    superlative: cell(output.superlative),
  };

  if (paradigm.sgM.nom.length === 0) {
    out.fail('paradigm_missing_sgM_nom', 'incomplete');
  }
  else if (textKey(paradigm.sgM.nom[0] ?? '') !== lemmaKey(input.lemma)) {
    out.warn('paradigm_nom_differs_from_lemma');
  }

  checkSyncretism(out, 'sgM_accAnim_gen', paradigm.sgM.accAnim, paradigm.sgM.gen);
  checkSyncretism(out, 'sgM_accInan_nom', paradigm.sgM.accInan, paradigm.sgM.nom);
  checkSyncretism(out, 'sgN_acc_nom', paradigm.sgN.acc, paradigm.sgN.nom);
  checkSyncretism(out, 'plVir_acc_gen', paradigm.plVir.acc, paradigm.plVir.gen);
  checkSyncretism(out, 'plNonvir_acc_nom', paradigm.plNonvir.acc, paradigm.plNonvir.nom);

  // A synthetic superlative is always "naj" + the comparative (lepszy → najlepszy).
  const [comparative] = paradigm.comparative;
  const [superlative] = paradigm.superlative;
  if (comparative !== undefined && superlative !== undefined && isSingleWord(comparative) && isSingleWord(superlative)
    && textKey(superlative) !== `naj${textKey(comparative)}`) {
    out.fail('superlative_mismatch', 'invalid');
  }
  if ((comparative === undefined) !== (superlative === undefined)) {
    out.warn('comparison_incomplete');
  }

  return out.result(() => ({ meanings, paradigm, aspectPartner: null, notes: notesOf(output.notes) }));
}

function refineVerb(output: DetailsVerbModelOutput, input: DetailsV2PromptInput): RefineResult<Details> {
  const out = new Collector();
  const meanings = refineMeanings(output.meanings, out);
  const paradigm: VerbParadigm = {
    kind: 'verb',
    // The infinitive is the lemma itself (without "się"): not asked from the model.
    infinitive: cell(input.lemma, true),
    nonPast: cells(output.nonPast, nonPastSlots, true),
    past: cells(output.past, pastSlots, true),
    imperative: cells(output.imperative, imperativeSlots, true),
  };
  if (nonPastSlots.every(slot => paradigm.nonPast[slot].length === 0)) {
    out.fail('paradigm_missing_nonPast', 'incomplete');
  }
  if (pastSlots.every(slot => paradigm.past[slot].length === 0)) {
    out.fail('paradigm_missing_past', 'incomplete');
  }

  let aspectPartner = output.aspectPartner === null ? null : cleanText(output.aspectPartner, 100);
  if (aspectPartner !== null && textKey(aspectPartner) === textKey(input.lemma)) {
    out.warn('aspect_partner_is_lemma');
    aspectPartner = null;
  }

  return out.result(() => ({ meanings, paradigm, aspectPartner, notes: notesOf(output.notes) }));
}

function refineOther(output: DetailsOtherModelOutput): RefineResult<Details> {
  const out = new Collector();
  const meanings = refineMeanings(output.meanings, out);
  const seen = new Set<string>();
  const forms = output.forms.flatMap((entry) => {
    const form = cleanText(entry.form, MAX_PARADIGM_FORM_LENGTH);
    if (form === null) {
      return [];
    }
    const identity = `${textKey(form)}|${buildTagKey(entry.tags)}`;
    if (seen.has(identity)) {
      return [];
    }
    seen.add(identity);
    return [{ form, tags: entry.tags }];
  });
  if (forms.length > MAX_LIST_FORMS) {
    out.warn('forms_truncated');
  }
  return out.result(() => ({ meanings, paradigm: { kind: 'list', forms: forms.slice(0, MAX_LIST_FORMS) }, aspectPartner: null, notes: notesOf(output.notes) }));
}

// ---------------------------------------------------------------------------
// Prompt definitions

function toModelInput(input: DetailsV2PromptInput): string {
  return JSON.stringify({
    lemma: input.lemma,
    pos: input.pos,
    gender: input.pos === 'noun' ? input.discriminator : null,
    aspect: input.pos === 'verb' ? input.discriminator : null,
    translationLanguage: LANGUAGE_NAMES[input.language],
  });
}

const base = { feature: 'details', modelTier: 'detail', quotaBucket: 'details', maxOutputTokens: MAX_OUTPUT_TOKENS, timeoutMs: TIMEOUT_MS, toModelInput } as const;

export const detailsNounPrompt: PromptDefinition<DetailsV2PromptInput, DetailsNounModelOutput, Details> = {
  ...base,
  version: DETAILS_V2_VERSIONS.noun,
  schemaName: 'polish_details_noun',
  instructions: NOUN,
  schema: nounModelSchema,
  refine: refineNoun,
};

export const detailsAdjectivePrompt: PromptDefinition<DetailsV2PromptInput, DetailsAdjectiveModelOutput, Details> = {
  ...base,
  version: DETAILS_V2_VERSIONS.adjective,
  schemaName: 'polish_details_adjective',
  instructions: ADJECTIVE,
  schema: adjectiveModelSchema,
  refine: refineAdjective,
};

export const detailsVerbPrompt: PromptDefinition<DetailsV2PromptInput, DetailsVerbModelOutput, Details> = {
  ...base,
  version: DETAILS_V2_VERSIONS.verb,
  schemaName: 'polish_details_verb',
  instructions: VERB,
  schema: verbModelSchema,
  refine: refineVerb,
};

export const detailsOtherPrompt: PromptDefinition<DetailsV2PromptInput, DetailsOtherModelOutput, Details> = {
  ...base,
  version: DETAILS_V2_VERSIONS.other,
  schemaName: 'polish_details_other',
  instructions: OTHER,
  schema: otherModelSchema,
  refine: (output: DetailsOtherModelOutput) => refineOther(output),
};

/** A details v2 prompt with its model-facing type erased; callers only see the validated `Details`. */
export type DetailsV2Prompt = PromptDefinition<DetailsV2PromptInput, unknown, Details>;

export function detailsVariantFor(pos: PartOfSpeech): DetailsVariant {
  switch (pos) {
    case 'noun':
      return 'noun';
    case 'adj':
      return 'adjective';
    case 'verb':
      return 'verb';
    default:
      return 'other';
  }
}

const PROMPTS: Readonly<Record<DetailsVariant, DetailsV2Prompt>> = {
  noun: detailsNounPrompt as DetailsV2Prompt,
  adjective: detailsAdjectivePrompt as DetailsV2Prompt,
  verb: detailsVerbPrompt as DetailsV2Prompt,
  other: detailsOtherPrompt as DetailsV2Prompt,
};

/** Selects the details v2 prompt for a lexeme's part of speech. */
export function detailsPromptFor(pos: PartOfSpeech): DetailsV2Prompt {
  return PROMPTS[detailsVariantFor(pos)];
}

export const detailsV2Prompts: readonly DetailsV2Prompt[] = Object.values(PROMPTS);
