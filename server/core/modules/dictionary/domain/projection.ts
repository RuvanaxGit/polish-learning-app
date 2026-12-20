import type { Discriminator, GrammaticalTags, PartOfSpeech } from '../../../../../shared/contracts/dictionary';
import { canonicalizeTags } from '../../../../../shared/dictionary/canonical-tags';
import { deriveDiscriminator } from '../../../../../shared/dictionary/lexeme-identity';
import { buildTagKey } from '../../../../../shared/dictionary/tags';
import type { LookupOutput } from '../../llm/index';
import { normalize } from '../../../shared/text';

/** A lexeme's identity (ARCHITECTURE 7.3): the natural key shared by every source. */
export type LexemeKey = Readonly<{ lemmaKey: string; pos: PartOfSpeech; discriminator: Discriminator }>;

export function lexemeKeyString(key: LexemeKey): string {
  return `${key.lemmaKey}|${key.pos}|${key.discriminator}`;
}

/** Sort order for natural keys: writes in this order cannot deadlock each other (plan 5.3). */
export function compareLexemeKeys(a: LexemeKey, b: LexemeKey): number {
  const left = lexemeKeyString(a);
  const right = lexemeKeyString(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export type ProjectedAnalysis = Readonly<{
  rank: number;
  lexeme: LexemeKey & Readonly<{ lemma: string }>;
  form: Readonly<{ form: string; formKey: string; tags: GrammaticalTags; tagKey: string }>;
  /** The lookup's short translation of the lemma in the request language. */
  translation: string;
}>;

export type ProjectedLookup = Readonly<{
  formKey: string;
  isPolish: boolean;
  suggestion: string | null;
  analyses: readonly ProjectedAnalysis[];
}>;

/** Ranks fit morph_lookup_results (0..15). */
const MAX_RESULTS = 16;

/**
 * Maps a validated lookup output to rows (plan 4.2, 5.3). Discriminators are
 * derived by code, tags are canonical (D-41, idempotent after lookup refine),
 * and readings that are the same word form (lexeme, form key, tag key) are
 * merged, so no duplicate logical word forms are written.
 */
export function projectLookupOutput(formKey: string, output: LookupOutput): ProjectedLookup {
  const seen = new Set<string>();
  const analyses: ProjectedAnalysis[] = [];
  for (const analysis of output.isPolish ? output.analyses : []) {
    const discriminator = deriveDiscriminator(analysis);
    if (discriminator === null) {
      continue;
    }
    const lemma = normalize(analysis.lemma);
    const tags = canonicalizeTags(analysis.pos, discriminator, analysis.tags);
    const tagKey = buildTagKey(tags);
    const lexeme = { lemma: lemma.display, lemmaKey: lemma.key, pos: analysis.pos, discriminator };
    const identity = `${lexemeKeyString(lexeme)}|${tagKey}`;
    if (seen.has(identity) || analyses.length >= MAX_RESULTS) {
      continue;
    }
    seen.add(identity);
    analyses.push({
      rank: analyses.length,
      lexeme,
      form: { form: normalize(analysis.form).display, formKey, tags, tagKey },
      translation: analysis.shortTranslation,
    });
  }
  return { formKey, isPolish: output.isPolish, suggestion: output.suggestion, analyses };
}
