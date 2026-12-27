import type { GrammaticalTags } from '../../../../../shared/contracts/dictionary';
import type { TranslationLanguage } from '../../../../../shared/contracts/settings';
import type { LlmModule } from '../../llm/index';
import type { LexemeKey, ProjectedLookup } from '../domain/projection';

// Ports of the dictionary module. The module writes only its own tables
// (ARCHITECTURE section 4) and reaches the LLM only through the llm module.

/** The slice of the llm module the dictionary uses (lookup, short translation, details, report targets). */
export type DictionaryLlm = Pick<LlmModule, 'lookup' | 'shortTranslation' | 'details' | 'cacheEntryExists'>;

export type StoredLexeme = LexemeKey & Readonly<{ id: string; lemma: string }>;

export type StoredAnalysis = Readonly<{
  rank: number;
  lexeme: StoredLexeme;
  wordForm: Readonly<{ id: string; form: string; formKey: string; tags: GrammaticalTags }>;
  /** Active translation in the requested language, or null (absent or invalidated). */
  translation: string | null;
  /** Revision of the translation row (0 when absent): part of the short-translation cache key (R2-3). */
  translationRevision: number;
}>;

export type StoredLookup = Readonly<{
  id: string;
  formKey: string;
  isPolish: boolean;
  suggestion: string | null;
  analyses: readonly StoredAnalysis[];
}>;

/** The persisted analysis set of a form, or the revision to regenerate it with (0 when never analyzed). */
export type LookupRead
  = | Readonly<{ kind: 'active'; lookup: StoredLookup }>
    | Readonly<{ kind: 'missing'; revision: number }>;

export type ProjectionInput = Readonly<{
  projected: ProjectedLookup;
  provider: string;
  providerVersion: string;
  /** The morph revision the output was generated for. */
  revision: number;
  language: TranslationLanguage;
  llmCacheId: string;
}>;

/**
 * - adopted: this output became the form's analysis set (first writer, or the
 *   regeneration of a tombstone at the same revision);
 * - contributed: another output was adopted first; only missing translations
 *   of adopted lexemes were added (I2);
 * - stale: the form was invalidated again since the output was requested;
 *   nothing was written.
 */
export type ProjectionOutcome = 'adopted' | 'contributed' | 'stale';

export type TranslationWrite = Readonly<{
  lexemeId: string;
  language: TranslationLanguage;
  text: string;
  /** The revision the translation was generated for; replaces only a tombstone of this revision. */
  revision: number;
  sourceVersion: string;
  llmCacheId: string;
}>;

/** A word form with every stored reading of its spelling for the same lexeme (D-54, AC-5). */
export type StoredFormReadings = Readonly<{
  id: string;
  form: string;
  formKey: string;
  /** Ordered by tag key; the picked reading is one of them. */
  readings: readonly GrammaticalTags[];
}>;

/** A lexeme's short translation in one language; lexeme, language, and revision identify one text (D-56). */
export type StoredTranslation = Readonly<{ text: string | null; revision: number }>;

export interface DictionaryRepository {
  findLookup(formKey: string, provider: string, providerVersion: string, language: TranslationLanguage): Promise<LookupRead>;
  /** One transaction; see ProjectionOutcome. Never overwrites adopted analyses or stored translations. */
  projectLookup(input: ProjectionInput): Promise<ProjectionOutcome>;
  /** Inserts missing translations or replaces tombstones of the same revision (R2-3); returns how many rows were written. */
  saveTranslations(writes: readonly TranslationWrite[]): Promise<number>;
  findLexeme(id: string): Promise<StoredLexeme | null>;
  wordFormExists(id: string): Promise<boolean>;
  translationExists(lexemeId: string, language: TranslationLanguage): Promise<boolean>;
  /** The word form if it belongs to the lexeme, with all readings of its spelling; null otherwise. */
  findFormReadings(wordFormId: string, lexemeId: string): Promise<StoredFormReadings | null>;
  /** The short translation row: `text` is null when absent or invalidated; `revision` is 0 when absent (R2-3). */
  findTranslation(lexemeId: string, language: TranslationLanguage): Promise<StoredTranslation>;
  /** Operator invalidation (R2-3): tombstone + revision increment. Returns the new revision, or null if nothing active. */
  invalidateLookup(formKey: string, provider: string, providerVersion: string): Promise<number | null>;
  invalidateTranslation(lexemeId: string, language: TranslationLanguage): Promise<number | null>;
}

export const REPORT_TARGET_TYPES = ['lexeme', 'word_form', 'translation', 'details'] as const;
export type ReportTargetType = typeof REPORT_TARGET_TYPES[number];

export interface ReportRepository {
  /** Idempotent per user and target while open (partial unique index). */
  createOrFindOpen(report: Readonly<{ userId: string; targetType: ReportTargetType; targetId: string; reason: string | null }>): Promise<Readonly<{ id: string; created: boolean }>>;
}
