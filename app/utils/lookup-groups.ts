import type { GrammaticalTags } from '#shared/contracts/dictionary';
import type { LexemeSummary, LookupAnalysis } from '#shared/contracts/dictionary-api';

export type LookupReading = Readonly<{ wordFormId: string; form: string; tags: GrammaticalTags; isLemma: boolean }>;

export type LookupGroup = Readonly<{
  lexeme: LexemeSummary;
  translation: LookupAnalysis['translation'];
  readings: readonly LookupReading[];
}>;

/**
 * One card per lexeme, in rank order of its best analysis, listing every
 * reading of the searched form ("psa": genitive and accusative of "pies").
 * All analyses stay visible (US-04); only repeated lexeme data is merged.
 */
export function groupAnalyses(analyses: readonly LookupAnalysis[]): LookupGroup[] {
  const groups = new Map<string, { lexeme: LexemeSummary; translation: LookupAnalysis['translation']; readings: LookupReading[] }>();
  for (const analysis of [...analyses].sort((a, b) => a.rank - b.rank)) {
    const reading = { wordFormId: analysis.wordFormId, form: analysis.form, tags: analysis.tags, isLemma: analysis.isLemma };
    const group = groups.get(analysis.lexeme.id);
    if (group) {
      group.readings.push(reading);
      group.translation ??= analysis.translation;
    }
    else {
      groups.set(analysis.lexeme.id, { lexeme: analysis.lexeme, translation: analysis.translation, readings: [reading] });
    }
  }
  return [...groups.values()];
}
