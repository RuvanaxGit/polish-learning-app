// Public API of the dictionary module (ARCHITECTURE.md section 4).
//
// Phase 3 step 3.6: lookup, details, and reports over the shared dictionary
// tables. The module receives the translation language from its caller (the
// API handler reads the user's settings); it does not depend on identity.
import type { Database } from '../../db/client';
import type { DictionaryLlm } from './application/ports';
import { getDetails } from './application/get-details';
import { getSaveSource } from './application/get-save-source';
import { getOrFetchTranslation, getTranslation } from './application/get-translation';
import { invalidateAnalysis, invalidateTranslation } from './application/invalidate';
import { lookupWord } from './application/lookup-word';
import { reportContent } from './application/report-content';
import { createDrizzleDictionaryRepository } from './infrastructure/drizzle-dictionary-repository';
import { createDrizzleReportRepository } from './infrastructure/drizzle-report-repository';

export type { GetDetailsInput, GetDetailsResult } from './application/get-details';
export type { GetSaveSourceInput, SaveSource } from './application/get-save-source';
export type { ActiveTranslation, TranslationInput } from './application/get-translation';
export type { LookupWordInput, LookupWordResult, TranslationsUnavailable } from './application/lookup-word';
export { LLM_MORPH_PROVIDER } from './application/lookup-word';
export type { ReportContentInput } from './application/report-content';
export { MAX_REPORT_REASON_LENGTH } from './application/report-content';
export type { DictionaryLlm, ReportTargetType, StoredFormReadings, StoredLexeme, StoredTranslation } from './application/ports';
export { REPORT_TARGET_TYPES } from './application/ports';

export type DictionaryModule = ReturnType<typeof createDictionaryModule>;

export function createDictionaryModule(deps: Readonly<{ db: Database; llm: DictionaryLlm }>) {
  const repository = createDrizzleDictionaryRepository(deps.db);
  const reports = createDrizzleReportRepository(deps.db);
  return {
    lookupWord: lookupWord({ repository, llm: deps.llm }),
    getDetails: getDetails({ repository, llm: deps.llm }),
    reportContent: reportContent({ repository, reports, llm: deps.llm }),
    /** Read-only snapshot data for a vocabulary save (D-54); never calls the LLM. */
    getSaveSource: getSaveSource({ repository }),
    /** The stored translation, read only, for conversion confirm (D-56). */
    getTranslation: getTranslation({ repository }),
    /** The active translation, or one short_translation call through the gateway (conversion preview, D-56). */
    getOrFetchTranslation: getOrFetchTranslation({ repository, llm: deps.llm }),
    /** Operator use only (plan R2-3); not exposed through the API. */
    invalidateAnalysis: invalidateAnalysis({ repository }),
    invalidateTranslation: invalidateTranslation({ repository }),
  };
}
