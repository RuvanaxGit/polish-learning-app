import { describe, expect, it } from 'vitest';
import { tagCategories } from '../../shared/contracts/dictionary';
import type { GrammaticalTags } from '../../shared/contracts/dictionary';
import { canonicalizeTags } from '../../shared/dictionary/canonical-tags';
import { goldenItems } from './golden/morphology';
import type { TagSpec } from './golden/morphology';

// Compatibility of the canonical tag convention (D-41) with the lookup golden
// set, checked before any lookup migration is proposed. Lookup production
// behavior is unchanged: this only asks whether canonicalizing a golden
// reading could contradict what the golden set expects.

const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };

function fits(spec: TagSpec, tags: GrammaticalTags): boolean {
  return tagCategories.every(category => spec[category] === undefined || spec[category] === tags[category]);
}

/** Every golden reading of a noun, adjective, or verb whose lexeme discriminator is known. */
function incompatibilities(): string[] {
  const problems: string[] = [];
  for (const item of goldenItems) {
    for (const reading of [...(item.required ?? []), ...(item.optional ?? [])]) {
      const pos = reading.pos[0];
      if (pos !== 'noun' && pos !== 'adj' && pos !== 'verb') {
        continue;
      }
      const discriminators = pos === 'adj' ? [''] as const : reading.discriminators ?? [];
      for (const discriminator of discriminators) {
        for (const entry of reading.tags ?? []) {
          const group: readonly TagSpec[] = Array.isArray(entry) ? entry : [entry as TagSpec];
          // The golden entry is satisfied if any of its alternative specs still fits after canonicalization.
          const ok = group.some(spec => fits(spec, canonicalizeTags(pos, discriminator, { ...none, ...spec })));
          if (!ok) {
            problems.push(`${item.id} ${reading.lemmas[0] ?? ''} ${discriminator}: ${JSON.stringify(group)}`);
          }
        }
      }
    }
  }
  return problems;
}

describe('canonical tags vs the lookup golden set', () => {
  it('never contradicts a golden tag expectation', () => {
    expect(incompatibilities()).toEqual([]);
  });
});
