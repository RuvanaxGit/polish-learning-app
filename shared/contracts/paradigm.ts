import { z } from 'zod';
import { grammaticalTagsSchema } from './dictionary';

// Compact grammatical paradigms (details v2, D-40). This is the validated shape
// stored in the details cache and returned to the client, which renders it as
// a table. Rows for `word_forms` are derived from it deterministically by
// `paradigmToWordForms` (shared/dictionary/paradigm.ts); the model never
// writes grammatical tags for these parts of speech.
//
// Scope and limitations:
// - One canonical form per cell for the MVP. A cell is an array (canonical
//   form first) so alternative forms (e.g. "rękami / rękoma") can be added
//   later without changing this shape.
// - Reflexive verbs: forms are stored WITHOUT "się"; the client appends it
//   for display. This keeps form keys equal to the forms users look up.
// - Adjective comparative and superlative are BASE FORMS ONLY (nominative
//   singular masculine, e.g. "lepszy", or an analytic phrase such as
//   "bardziej zmęczony"). Their full declensions are not part of the paradigm.
// - Verb conditional forms are not stored: they are derived from the past
//   tense (`deriveConditional`).
// - Participles, gerunds, and impersonal forms are not part of the paradigm
//   (PRD US-05 lists present/future, past by gender, imperative, aspect partner).
// - Sense-dependent variants are not represented (MVP limitation, DECISIONS
//   R-26): one canonical form per cell for the whole lexeme, e.g. zamek has
//   genitive "zamku" (castle) but "zamka" (lock). Adding variants later uses the
//   existing cell arrays, with a schema and prompt version change.

export const MAX_CELL_FORMS = 4;
export const MAX_PARADIGM_FORM_LENGTH = 100;
export const MAX_LIST_FORMS = 60;

const cellSchema = z.array(z.string().min(1).max(MAX_PARADIGM_FORM_LENGTH)).max(MAX_CELL_FORMS).readonly();
/** Forms of one paradigm cell, canonical form first; empty when the form does not exist or is unknown. */
export type ParadigmCell = readonly string[];

export const caseSlots = ['nom', 'gen', 'dat', 'acc', 'inst', 'loc', 'voc'] as const;
/** Masculine singular adjective cells: the accusative depends on animacy (m1/m2 vs m3). */
export const adjectiveMasculineSlots = ['nom', 'gen', 'dat', 'accAnim', 'accInan', 'inst', 'loc', 'voc'] as const;
export const nonPastSlots = ['sg1', 'sg2', 'sg3', 'pl1', 'pl2', 'pl3'] as const;
/**
 * Past tense by person, number, and gender. Neuter 1st/2nd person singular
 * (rare) is left out; masculine covers m1, m2, and m3; `vir` is the virile
 * (m1) plural and `nonvir` the non-virile plural.
 */
export const pastSlots = [
  'sg1m', 'sg1f', 'sg2m', 'sg2f', 'sg3m', 'sg3f', 'sg3n',
  'pl1vir', 'pl1nonvir', 'pl2vir', 'pl2nonvir', 'pl3vir', 'pl3nonvir',
] as const;
export const imperativeSlots = ['sg2', 'pl1', 'pl2'] as const;

export type CaseSlot = typeof caseSlots[number];
export type AdjectiveMasculineSlot = typeof adjectiveMasculineSlots[number];
export type NonPastSlot = typeof nonPastSlots[number];
export type PastSlot = typeof pastSlots[number];
export type ImperativeSlot = typeof imperativeSlots[number];

function cells<const K extends string>(keys: readonly K[]) {
  return z.object(Object.fromEntries(keys.map(key => [key, cellSchema])) as Record<K, typeof cellSchema>).strict();
}

/**
 * Plural agreement class of a plural-only (`pt`) noun. `pt` is a lexical
 * number restriction, not an agreement class: "drzwi" agrees as non-virile,
 * "państwo" (Mr and Mrs) as virile. Null for every other noun.
 */
export const pluralAgreements = ['vir', 'nonvir'] as const;
export type PluralAgreement = typeof pluralAgreements[number];

export const nounParadigmSchema = z.object({
  kind: z.literal('noun'),
  pluralAgreement: z.enum(pluralAgreements).nullable(),
  sg: cells(caseSlots),
  pl: cells(caseSlots),
}).strict();

export const adjectiveParadigmSchema = z.object({
  kind: z.literal('adjective'),
  sgM: cells(adjectiveMasculineSlots),
  sgF: cells(caseSlots),
  sgN: cells(caseSlots),
  plVir: cells(caseSlots),
  plNonvir: cells(caseSlots),
  /** Base form only (see the header comment); empty when the adjective is not gradable. */
  comparative: cellSchema,
  /** Base form only (see the header comment); empty when the adjective is not gradable. */
  superlative: cellSchema,
}).strict();

export const verbParadigmSchema = z.object({
  kind: z.literal('verb'),
  infinitive: cellSchema,
  /** Present tense (imperfective) or simple future (perfective). */
  nonPast: cells(nonPastSlots),
  past: cells(pastSlots),
  imperative: cells(imperativeSlots),
}).strict();

/** Parts of speech without a fixed table (pronouns, numerals, adverbs, ...): tagged forms. */
export const formListParadigmSchema = z.object({
  kind: z.literal('list'),
  forms: z.array(z.object({ form: z.string().min(1).max(MAX_PARADIGM_FORM_LENGTH), tags: grammaticalTagsSchema }).strict()).max(MAX_LIST_FORMS),
}).strict();

export const paradigmSchema = z.discriminatedUnion('kind', [nounParadigmSchema, adjectiveParadigmSchema, verbParadigmSchema, formListParadigmSchema]);

export type NounParadigm = z.infer<typeof nounParadigmSchema>;
export type AdjectiveParadigm = z.infer<typeof adjectiveParadigmSchema>;
export type VerbParadigm = z.infer<typeof verbParadigmSchema>;
export type FormListParadigm = z.infer<typeof formListParadigmSchema>;
export type Paradigm = z.infer<typeof paradigmSchema>;
export type ParadigmKind = Paradigm['kind'];
