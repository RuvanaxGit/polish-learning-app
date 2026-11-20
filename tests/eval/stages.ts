import type { TranslationLanguage } from '../../shared/contracts/settings';
import type { ShortTranslationLexeme } from '../../server/core/modules/llm/index';
import type { DetailsGeneration, EvalConfig, StageName } from './config';
import { detailsExpectations } from './golden/details';
import { goldenItem, llmBoundItems } from './golden/morphology';
import type { GoldenItem } from './golden/morphology';

// Staged evaluation (owner condition 4): smoke (3 calls) → pilot (12 words)
// → full, each authorized separately (config.ts).

export type PlannedStep
  = | Readonly<{ type: 'lookup'; model: string; item: GoldenItem; language: TranslationLanguage; repetition: number }>
    | Readonly<{ type: 'split'; model: string; item: GoldenItem; language: TranslationLanguage }>
    | Readonly<{ type: 'translation'; model: string; subject: string; lexemes: readonly ShortTranslationLexeme[]; language: TranslationLanguage }>
    | Readonly<{ type: 'details'; model: string; lexeme: ShortTranslationLexeme; language: TranslationLanguage }>;

// Pilot dataset (owner-approved 2026-11-16): 29 words. All 8 ambiguous items are
// included so the ambiguity gate is meaningful (>= 7/8 at the 80% threshold).
export const PILOT_ITEM_IDS = [
  // regular and irregular nouns
  'noun-psa', 'noun-domu', 'noun-ludzi', 'noun-bracmi', 'noun-ksieza', 'noun-oczu', 'pt-drzwi',
  // verbs: past, conditional, imperative, future, participle, impersonal
  'verb-poszlam', 'verb-moglbym', 'verb-wez', 'verb-bede', 'verb-czytajac', 'verb-zrobiono',
  // adjectives and adverbs
  'adj-najlepszymi', 'adj-wiekszego', 'adv-lepiej',
  // ambiguous forms
  'amb-mam', 'amb-mamy', 'amb-piec', 'amb-bez', 'amb-lecz', 'amb-lata', 'amb-byla', 'amb-stali',
  // reflexive, multiple meanings, controls
  'refl-boje-sie', 'conv-bac-sie', 'conv-zamek', 'sugg-zolw', 'neg-hund',
] as const;

export const TRANSLATION_SUBSET_IDS = [
  'base-pies', 'base-kot', 'base-dom', 'base-kobieta', 'base-okno', 'base-dobry', 'base-robic', 'base-zrobic',
  'base-szybko', 'amb-mam', 'amb-piec', 'conv-zamek', 'pt-drzwi', 'refl-boje-sie', 'verb-ide',
] as const;

export const DETAILS_LEXEMES: readonly ShortTranslationLexeme[] = [
  { lemma: 'pies', pos: 'noun', discriminator: 'm2' },
  { lemma: 'zamek', pos: 'noun', discriminator: 'm3' },
  { lemma: 'iść', pos: 'verb', discriminator: 'impf' },
  { lemma: 'pójść', pos: 'verb', discriminator: 'pf' },
  { lemma: 'dobry', pos: 'adj', discriminator: '' },
  { lemma: 'mieć', pos: 'verb', discriminator: 'impf' },
  { lemma: 'drzwi', pos: 'noun', discriminator: 'pt' },
  { lemma: 'bać się', pos: 'verb', discriminator: 'impf' },
  { lemma: 'piec', pos: 'noun', discriminator: 'm3' },
  { lemma: 'dzień dobry', pos: 'phrase', discriminator: '' },
];

// Verbs test the details output limit; dobry has the largest declension; zamek has several meanings.
export const PILOT_DETAILS = ['iść', 'pójść', 'mieć', 'bać się', 'dobry', 'zamek'] as const;

/**
 * Lexemes of the details-only stage. v1 keeps the original 6 (reproducible);
 * v2 uses every golden details expectation, including the difficult cases
 * for the paradigm mapper (D-40).
 */
export function detailsStageLexemes(generation: DetailsGeneration, subset?: readonly string[]): readonly ShortTranslationLexeme[] {
  const all = generation === 'v1'
    ? DETAILS_LEXEMES.filter(lexeme => (PILOT_DETAILS as readonly string[]).includes(lexeme.lemma))
    : detailsExpectations.map(entry => entry.lexeme);
  if (subset === undefined) return all;
  // Subset in the order given; an unknown lemma is a configuration error, never silently skipped.
  return subset.map((lemma) => {
    const lexeme = all.find(candidate => candidate.lemma === lemma);
    if (!lexeme) throw new Error(`Lemma not in the ${generation} details set: ${lemma}`);
    return lexeme;
  });
}

/**
 * Model order per item for a fair comparison: identical inputs, and the order
 * alternates item by item so neither model always runs first (warm caches,
 * time-of-day latency drift).
 */
export function interleavedModels(models: readonly string[], itemIndex: number): readonly string[] {
  if (models.length === 0) return [];
  const shift = itemIndex % models.length;
  return [...models.slice(shift), ...models.slice(0, shift)];
}

/** The product-convention lexeme of each required reading (first lemma, first POS). */
export function preferredLexemes(item: GoldenItem): ShortTranslationLexeme[] {
  return (item.required ?? []).flatMap((reading) => {
    const lemma = reading.lemmas[0];
    const pos = reading.pos[0];
    if (lemma === undefined || pos === undefined) return [];
    return [{ lemma, pos, discriminator: reading.discriminators?.[0] ?? '' }];
  });
}

export function describeLexeme(lexeme: ShortTranslationLexeme): string {
  return [lexeme.lemma, lexeme.pos, lexeme.discriminator].filter(part => part !== '').join(' ');
}

function first(models: readonly string[], kind: string): string {
  const model = models[0];
  if (model === undefined) throw new Error(`No ${kind} model configured`);
  return model;
}

export function planStage(
  stage: StageName,
  config: Pick<EvalConfig, 'fastModels' | 'detailModels'> & Readonly<{ detailsGeneration?: DetailsGeneration; detailsLexemes?: readonly string[] }>,
): readonly PlannedStep[] {
  const fast = first(config.fastModels, 'fast');
  const detail = first(config.detailModels, 'detail');

  if (stage === 'smoke') {
    const pies: ShortTranslationLexeme = { lemma: 'pies', pos: 'noun', discriminator: 'm2' };
    return [
      { type: 'lookup', model: fast, item: goldenItem('noun-psa'), language: 'ru', repetition: 1 },
      { type: 'translation', model: fast, subject: describeLexeme(pies), lexemes: [pies], language: 'uk' },
      { type: 'details', model: detail, lexeme: pies, language: 'ru' },
    ];
  }

  if (stage === 'details') {
    const generation = config.detailsGeneration ?? 'v2';
    const lexemes = detailsStageLexemes(generation, config.detailsLexemes);
    if (generation === 'v1') {
      // Details-only rerun as run on 2026-11-17: the 6 pilot details on each detail model, no lookups.
      return config.detailModels.flatMap(model => lexemes.map(lexeme => ({ type: 'details', model, lexeme, language: 'ru' }) as const));
    }
    // v2: models alternate per lexeme (fair latency comparison, as in the lookup pilot).
    return lexemes.flatMap((lexeme, index) => interleavedModels(config.detailModels, index)
      .map(model => ({ type: 'details', model, lexeme, language: 'ru' }) as const));
  }

  if (stage === 'pilot') {
    const items = PILOT_ITEM_IDS.map(goldenItem);
    const details = DETAILS_LEXEMES.filter(lexeme => (PILOT_DETAILS as readonly string[]).includes(lexeme.lemma));
    return [
      ...items.flatMap((item, index) => interleavedModels(config.fastModels, index)
        .map(model => ({ type: 'lookup', model, item, language: 'ru', repetition: 1 }) as const)),
      ...config.detailModels.flatMap(model => details.map(lexeme => ({ type: 'details', model, lexeme, language: 'ru' }) as const)),
    ];
  }

  // Full: two repetitions per fast model (stability), the split variant,
  // uk/en translations, and details on every detail model.
  const translationItems = TRANSLATION_SUBSET_IDS.map(goldenItem);
  return [
    ...[1, 2].flatMap(repetition => config.fastModels.flatMap(model =>
      llmBoundItems.map(item => ({ type: 'lookup', model, item, language: 'ru', repetition }) as const))),
    ...llmBoundItems.map(item => ({ type: 'split', model: fast, item, language: 'ru' }) as const),
    ...(['uk', 'en'] as const).flatMap(language => translationItems.map((item) => {
      const lexemes = preferredLexemes(item);
      return { type: 'translation', model: fast, subject: item.id, lexemes, language } as const;
    })),
    ...config.detailModels.flatMap(model => DETAILS_LEXEMES.map(lexeme => ({ type: 'details', model, lexeme, language: 'ru' }) as const)),
  ];
}
