import { describe, expect, it } from 'vitest';
import { deriveDiscriminator } from '../../shared/dictionary/lexeme-identity';
import { lookupPrompt } from '../../server/core/modules/llm/index';
import type { LookupOutput } from '../../server/core/modules/llm/index';
import { lookupFixtures } from '../../server/core/modules/llm/fixtures/lookup.fixtures';
import { goldenItem } from './golden/morphology';
import { scoreLookup } from './scoring';
import type { LookupOutcome } from './scoring';

// Regression for the lookup canonical-tag migration (D-41, lookup-1-draft.2):
// the recorded pilot outputs (raw model tags) and the same outputs after the
// current refine (canonical tags) must score identically against the lookup
// golden set. The full-pilot check (58 + 75 analyses, every metric unchanged)
// is recorded in DECISIONS D-41.

function outcome(output: LookupOutput): LookupOutcome {
  return {
    ok: true,
    isPolish: output.isPolish,
    suggestion: output.suggestion,
    analyses: output.analyses.map(analysis => ({
      lemma: analysis.lemma, pos: analysis.pos, discriminator: deriveDiscriminator(analysis) ?? '', tags: analysis.tags,
    })),
  };
}

describe('lookup canonical-tag migration: golden-set regression', () => {
  it.each(lookupFixtures.map(fixture => [fixture.id, fixture] as const))('%s scores the same before and after canonicalization', (id, fixture) => {
    const refined = lookupPrompt.refine(fixture.output, fixture.input);
    expect(refined.ok).toBe(true);
    if (!refined.ok) {
      return;
    }
    const before = scoreLookup(goldenItem(id), outcome(fixture.output));
    const after = scoreLookup(goldenItem(id), outcome(refined.value));
    expect(after).toEqual(before);
  });

  it('changes tag keys where the conventions differ, and only there', () => {
    const changed = lookupFixtures.flatMap((fixture) => {
      const refined = lookupPrompt.refine(fixture.output, fixture.input);
      if (!refined.ok) {
        return [];
      }
      return refined.value.analyses.flatMap((analysis, index) => {
        const raw = fixture.output.analyses[index];
        return raw && JSON.stringify(raw.tags) !== JSON.stringify(analysis.tags) ? [`${fixture.id}:${analysis.form}`] : [];
      });
    });
    expect(changed).toEqual(expect.arrayContaining(['noun-oczu:oczu', 'verb-moglbym:mógłbym']));
  });
});
