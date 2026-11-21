import { z } from 'zod';
import { detailsSchema } from './details';
import { discriminators, grammaticalTagsSchema, partsOfSpeech } from './dictionary';
import { translationLanguageSchema } from './settings';

// HTTP contracts of the dictionary endpoints (Phase 3 step 3.7, plan 8.1).
// Request schemas are strict and bounded; response schemas are strict too, so
// a contract test fails if a handler starts leaking extra fields.

/**
 * Transport limit of a search query. The real limit, 100 code points after
 * normalization (PRD US-03), is enforced by the dictionary module, so both
 * violations answer 400 `validation_failed` with the issue path `q`.
 */
export const LOOKUP_QUERY_MAX_LENGTH = 300;
/** The PRD US-03 limit after normalization, in code points (enforced by the dictionary module; checked early by the client). */
export const LOOKUP_QUERY_MAX_CODE_POINTS = 100;
export const REPORT_TARGET_ID_MAX_LENGTH = 80;
/** In code points, like the dictionary module's check (which runs after trimming). */
export const REPORT_REASON_MAX_LENGTH = 500;

const MAX_ANALYSES = 16;
const MAX_TEXT = 300;
const MAX_LEMMA = 100;

const codePoints = (value: string) => [...value].length;

// ---------------------------------------------------------------------------
// POST /api/dictionary/lookup

export const lookupRequestSchema = z.object({
  q: z.string().max(LOOKUP_QUERY_MAX_LENGTH),
}).strict();

export type LookupRequest = z.infer<typeof lookupRequestSchema>;

export const lexemeSummarySchema = z.object({
  id: z.uuid(),
  lemma: z.string().min(1).max(MAX_LEMMA),
  pos: z.enum(partsOfSpeech),
  discriminator: z.enum(discriminators),
}).strict();

export const lookupAnalysisSchema = z.object({
  rank: z.int().min(0).max(MAX_ANALYSES - 1),
  wordFormId: z.uuid(),
  form: z.string().min(1).max(MAX_LEMMA),
  tags: grammaticalTagsSchema.strict(),
  /** The searched form is the dictionary form of the lexeme. */
  isLemma: z.boolean(),
  lexeme: lexemeSummarySchema,
  /** Null when no translation exists in the language yet (see `translationsUnavailable`). */
  translation: z.object({ text: z.string().min(1).max(MAX_TEXT), language: translationLanguageSchema }).strict().nullable(),
}).strict();

export const translationsUnavailableCodes = ['quota_exceeded', 'llm_unavailable', 'llm_failed'] as const;

export const translationsUnavailableSchema = z.object({
  code: z.enum(translationsUnavailableCodes),
  /** Only with `quota_exceeded`: start of the next UTC quota day. */
  resetsAt: z.iso.datetime().optional(),
}).strict();

/**
 * - `ok`: at least one analysis.
 * - `no_result`: no analysis. `isPolish: false` for input that is not Polish
 *   (decided by the model, or locally for input without Latin letters) and
 *   for a model refusal; `suggestion` may still offer a correction ("did you
 *   mean ...?"), which the client runs as a new search.
 * Analyses can come back with `translation: null` and a non-null
 * `translationsUnavailable` when the translations could not be fetched in this
 * request (quota, kill switch or budget, provider failure): partial success.
 */
export const lookupResponseSchema = z.object({
  status: z.enum(['ok', 'no_result']),
  query: z.object({
    /** The `q` that was sent. */
    input: z.string().max(LOOKUP_QUERY_MAX_LENGTH),
    /** NFC, trimmed, whitespace collapsed; casing kept. */
    normalized: z.string().max(LOOKUP_QUERY_MAX_LENGTH),
  }).strict(),
  isPolish: z.boolean(),
  suggestion: z.string().min(1).max(MAX_LEMMA).nullable(),
  translationLanguage: translationLanguageSchema,
  source: z.literal('ai'),
  analyses: z.array(lookupAnalysisSchema).max(MAX_ANALYSES),
  translationsUnavailable: translationsUnavailableSchema.nullable(),
}).strict();

export type LexemeSummary = z.infer<typeof lexemeSummarySchema>;
export type LookupAnalysis = z.infer<typeof lookupAnalysisSchema>;
export type TranslationsUnavailable = z.infer<typeof translationsUnavailableSchema>;
export type LookupResponse = z.infer<typeof lookupResponseSchema>;

// ---------------------------------------------------------------------------
// POST /api/dictionary/details

export const detailsRequestSchema = z.object({
  lexemeId: z.uuid(),
}).strict();

export type DetailsRequest = z.infer<typeof detailsRequestSchema>;

const detailsCommon = {
  lexeme: lexemeSummarySchema,
  /** The user's translation language at request time (US-05). */
  language: translationLanguageSchema,
  source: z.literal('ai'),
  /** Report target id of this entry (`targetType: 'details'`). */
  detailsId: z.uuid(),
};

/**
 * - `ok`: the details v2 entry (D-40), unchanged from the validated cache value.
 * - `no_details`: the model declined to describe this lexeme; the answer is
 *   cached, so retrying gives the same result. It can still be reported.
 */
export const detailsResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), ...detailsCommon, details: detailsSchema }).strict(),
  z.object({ status: z.literal('no_details'), ...detailsCommon }).strict(),
]);

export type DetailsResponse = z.infer<typeof detailsResponseSchema>;

// ---------------------------------------------------------------------------
// POST /api/dictionary/reports

export const reportTargetTypes = ['lexeme', 'word_form', 'translation', 'details'] as const;
export type ReportTargetType = typeof reportTargetTypes[number];

/**
 * `targetId` format by type (checked by the dictionary module, 400 when
 * malformed, 404 when the target does not exist): a lexeme or word form uuid;
 * `<lexemeId>:<language>` for a translation; `detailsId` for details.
 */
export const reportRequestSchema = z.object({
  targetType: z.enum(reportTargetTypes),
  targetId: z.string().min(1).max(REPORT_TARGET_ID_MAX_LENGTH),
  reason: z.string()
    .refine(value => codePoints(value) <= REPORT_REASON_MAX_LENGTH, `At most ${REPORT_REASON_MAX_LENGTH} characters`)
    .nullable()
    .optional(),
}).strict();

export type ReportRequest = z.infer<typeof reportRequestSchema>;

/** 201 for a new report, 200 when the caller already has an open report on the target. */
export const reportResponseSchema = z.object({
  id: z.uuid(),
}).strict();

export type ReportResponse = z.infer<typeof reportResponseSchema>;
