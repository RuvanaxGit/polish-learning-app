import { z } from 'zod';
import { discriminators, grammaticalTagsSchema, partsOfSpeech } from './dictionary';
import { translationLanguageSchema } from './settings';

// HTTP contracts of the vocabulary endpoints (Phase 4 step 4.6; D-54, D-56).
// Request schemas are strict and bounded; response schemas are strict too, so
// a contract test fails if a handler starts leaking extra fields. The use
// cases repeat the length checks, so a request that bypasses these schemas
// still gets 400.

/** Limits in code points, as the vocabulary module and the database check them. */
export const VOCABULARY_TRANSLATION_MAX_LENGTH = 300;
export const VOCABULARY_NOTE_MAX_LENGTH = 1000;
export const VOCABULARY_SOURCE_QUERY_MAX_LENGTH = 300;
/** Transport limit of the list search; the module allows 100 code points after normalization. */
export const VOCABULARY_SEARCH_MAX_LENGTH = 300;
export const VOCABULARY_LIST_MAX_LIMIT = 100;
const MAX_OFFSET = 1_000_000;
const MAX_VERSION = 2_147_483_647;
const MAX_TEXT = 300;
const MAX_LEMMA = 100;
const MAX_FORM_READINGS = 16;
const MAX_HISTORY = 10_000;

export const itemKinds = ['lemma', 'form'] as const;
export const saveModes = ['lemma', 'form', 'both'] as const;
export const translationSources = ['generated', 'edited'] as const;
export const vocabularySorts = ['added', 'due', 'alphabetical'] as const;
export const archiveFilters = ['active', 'archived', 'all'] as const;
/** Card states by their stored number (0 New … 3 Relearning). */
export const cardStates = ['new', 'learning', 'review', 'relearning'] as const;
/** Review ratings (PRD US-08): 1 Again, 2 Hard, 3 Good, 4 Easy. */
export const ratingSchema = z.literal([1, 2, 3, 4]);
export const cardStateSchema = z.enum(cardStates);

const codePoints = (value: string) => [...value].length;
const text = (max: number) => z.string().max(max * 2).refine(value => codePoints(value) <= max, `At most ${max} characters`);
const versionSchema = z.int().min(1).max(MAX_VERSION);
const isoDate = z.iso.datetime();

/** Route parameter of `/api/vocabulary/:id`. */
export const vocabularyItemParamsSchema = z.object({ id: z.uuid() }).strict();

// ---------------------------------------------------------------------------
// Items, as every vocabulary endpoint returns them

export const cardSummarySchema = z.object({
  id: z.uuid(),
  state: cardStateSchema,
  dueAt: isoDate,
  reps: z.int().min(0),
  lapses: z.int().min(0),
  lastReviewAt: isoDate.nullable(),
  /** The card version a review answer must send as `expectedVersion` (D-55). */
  version: versionSchema,
  /** True while the item is archived (US-14). */
  suspended: z.boolean(),
}).strict();

export const vocabularyItemSchema = z.object({
  id: z.uuid(),
  kind: z.enum(itemKinds),
  lexemeId: z.uuid(),
  wordFormId: z.uuid().nullable(),
  frontText: z.string().min(1).max(MAX_LEMMA),
  lemma: z.string().min(1).max(MAX_LEMMA),
  pos: z.enum(partsOfSpeech),
  discriminator: z.enum(discriminators),
  /** Form items: every known reading of the spelling (AC-5); null for lemma items. */
  formTags: z.array(grammaticalTagsSchema.strict()).min(1).max(MAX_FORM_READINGS).nullable(),
  translation: z.string().min(1).max(MAX_TEXT * 2),
  translationLanguage: translationLanguageSchema,
  translationSource: z.enum(translationSources),
  note: z.string().nullable(),
  sourceQuery: z.string().nullable(),
  /** The item version edits and translation conversion send as `expectedVersion`. */
  version: versionSchema,
  archivedAt: isoDate.nullable(),
  createdAt: isoDate,
  updatedAt: isoDate,
  card: cardSummarySchema,
}).strict();

export type CardSummaryResponse = z.infer<typeof cardSummarySchema>;
export type VocabularyItemResponse = z.infer<typeof vocabularyItemSchema>;

// ---------------------------------------------------------------------------
// GET /api/vocabulary

/** Query string values; numbers arrive as text. */
export const listVocabularyQuerySchema = z.object({
  search: z.string().max(VOCABULARY_SEARCH_MAX_LENGTH).optional(),
  kind: z.enum(itemKinds).optional(),
  pos: z.enum(partsOfSpeech).optional(),
  language: translationLanguageSchema.optional(),
  archived: z.enum(archiveFilters).optional(),
  sort: z.enum(vocabularySorts).optional(),
  limit: z.coerce.number().int().min(1).max(VOCABULARY_LIST_MAX_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).max(MAX_OFFSET).optional(),
}).strict();

export type ListVocabularyQuery = z.infer<typeof listVocabularyQuerySchema>;

export const vocabularyListResponseSchema = z.object({
  items: z.array(vocabularyItemSchema).max(VOCABULARY_LIST_MAX_LIMIT),
  /** All matching items, for paging. */
  total: z.int().min(0),
}).strict();

export type VocabularyListResponse = z.infer<typeof vocabularyListResponseSchema>;

// ---------------------------------------------------------------------------
// POST /api/vocabulary

export const saveVocabularyRequestSchema = z.object({
  lexemeId: z.uuid(),
  /** The reading the user picked; required for `form` and `both`. */
  wordFormId: z.uuid().nullable().optional(),
  mode: z.enum(saveModes),
  /** The text the user confirmed; stored exactly as sent. */
  translation: text(VOCABULARY_TRANSLATION_MAX_LENGTH),
  /** The language the user saw; `409 translation_language_changed` if settings now differ. */
  translationLanguage: translationLanguageSchema,
  sourceQuery: text(VOCABULARY_SOURCE_QUERY_MAX_LENGTH).nullable().optional(),
}).strict();

export type SaveVocabularyRequest = z.input<typeof saveVocabularyRequestSchema>;

/**
 * Lemma item first, then the form item. `created: false` means the item
 * already existed and is returned unchanged (it may be archived). `201` when
 * any item was created, otherwise `200`.
 */
export const saveVocabularyResponseSchema = z.object({
  items: z.array(z.object({ item: vocabularyItemSchema, created: z.boolean() }).strict()).min(1).max(2),
}).strict();

export type SaveVocabularyResponse = z.infer<typeof saveVocabularyResponseSchema>;

// ---------------------------------------------------------------------------
// GET /api/vocabulary/:id

export const reviewHistoryEntrySchema = z.object({
  reviewedAt: isoDate,
  rating: ratingSchema,
  stateBefore: cardStateSchema,
  stateAfter: cardStateSchema,
  dueAfter: isoDate,
  durationMs: z.int().min(0).nullable(),
}).strict();

/** The item with its card and its reviews, newest first (US-11). */
export const vocabularyItemDetailResponseSchema = z.object({
  item: vocabularyItemSchema,
  reviews: z.array(reviewHistoryEntrySchema).max(MAX_HISTORY),
}).strict();

export type VocabularyItemDetailResponse = z.infer<typeof vocabularyItemDetailResponseSchema>;

// ---------------------------------------------------------------------------
// PATCH /api/vocabulary/:id

/**
 * Either `{ archived }` alone (archive or unarchive, US-14), or an edit with
 * `expectedVersion` and at least one of `translation` and `note` (null clears
 * the note). The response is the updated item.
 */
export const updateVocabularyItemRequestSchema = z.object({
  archived: z.boolean().optional(),
  expectedVersion: versionSchema.optional(),
  translation: text(VOCABULARY_TRANSLATION_MAX_LENGTH).optional(),
  note: text(VOCABULARY_NOTE_MAX_LENGTH).nullable().optional(),
}).strict().transform((body, ctx) => {
  const editing = body.expectedVersion !== undefined || body.translation !== undefined || body.note !== undefined;
  if (body.archived !== undefined) {
    if (editing) {
      ctx.addIssue({ code: 'custom', path: ['archived'], message: 'Send archived alone' });
      return z.NEVER;
    }
    return { action: 'archive', archived: body.archived } as const;
  }
  if (body.expectedVersion === undefined) {
    ctx.addIssue({ code: 'custom', path: ['expectedVersion'], message: 'Required' });
    return z.NEVER;
  }
  if (body.translation === undefined && body.note === undefined) {
    ctx.addIssue({ code: 'custom', path: [], message: 'Nothing to change' });
    return z.NEVER;
  }
  return {
    action: 'edit',
    expectedVersion: body.expectedVersion,
    ...(body.translation === undefined ? {} : { translation: body.translation }),
    ...(body.note === undefined ? {} : { note: body.note }),
  } as const;
});

export type UpdateVocabularyItemRequest = z.input<typeof updateVocabularyItemRequestSchema>;

// ---------------------------------------------------------------------------
// POST /api/vocabulary/:id/translation-preview and PUT /api/vocabulary/:id/translation

/** The preview takes no input: the language comes from settings (D-56). */
export const translationPreviewRequestSchema = z.object({}).strict();

export const translationProposalSchema = z.object({
  text: text(VOCABULARY_TRANSLATION_MAX_LENGTH),
  language: translationLanguageSchema,
  /** The dictionary row's revision; with lexeme and language it names one text. */
  revision: z.int().min(0).max(MAX_VERSION),
}).strict();

export const translationPreviewResponseSchema = z.object({
  itemId: z.uuid(),
  itemVersion: versionSchema,
  current: z.object({
    text: z.string().min(1),
    language: translationLanguageSchema,
    source: z.enum(translationSources),
  }).strict(),
  proposal: translationProposalSchema,
  /** The current text was edited by the user: confirming replaces it (US-07). */
  requiresOverwriteConfirmation: z.boolean(),
}).strict();

export type TranslationPreviewResponse = z.infer<typeof translationPreviewResponseSchema>;

/** The response is the updated item. */
export const confirmTranslationRequestSchema = z.object({
  expectedVersion: versionSchema,
  confirmOverwriteEdited: z.boolean(),
  proposal: translationProposalSchema,
}).strict();

export type ConfirmTranslationRequest = z.input<typeof confirmTranslationRequestSchema>;
