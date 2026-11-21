import { tagCategories } from '#shared/contracts/dictionary';
import type { GrammaticalTags } from '#shared/contracts/dictionary';
import type { LexemeSummary } from '#shared/contracts/dictionary-api';
import type { UiStrings } from '~/locales/en';

/**
 * Readable labels of a form's tags in the fixed category order. Implied
 * values (finite verb, indicative mood, positive degree) have empty labels
 * and are left out.
 */
export function tagLabels(t: UiStrings, tags: GrammaticalTags): string[] {
  const labels: string[] = [];
  for (const category of tagCategories) {
    const value = tags[category];
    if (value === null) {
      continue;
    }
    const label = (t.grammar[category] as Readonly<Record<string, string>>)[value] ?? '';
    if (label !== '') {
      labels.push(label);
    }
  }
  return labels;
}

/** "noun · masculine animate", "verb · imperfective", "adverb". */
export function lexemeLabel(t: UiStrings, lexeme: Pick<LexemeSummary, 'pos' | 'discriminator'>): string {
  const discriminator = t.grammar.discriminator[lexeme.discriminator];
  return discriminator === '' ? t.grammar.pos[lexeme.pos] : `${t.grammar.pos[lexeme.pos]} · ${discriminator}`;
}

/** Reflexive verbs keep "się" in the lemma; their paradigm forms are stored without it (paradigm contract). */
export function isReflexiveLemma(lemma: string): boolean {
  return /^się\s|\ssię$/u.test(lemma);
}
