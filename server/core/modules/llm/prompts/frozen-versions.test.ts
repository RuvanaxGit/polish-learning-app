import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { PromptDefinition } from '../domain/prompt';
import { detailsPrompt } from './details.v1';
import { detailsV2Prompts } from './details.v2';
import { lookupAnalysisOnlyPrompt } from './lookup-analysis-only.v1';
import { lookupPrompt } from './lookup.v1';
import { shortTranslationPrompt } from './short-translation.v1';

// Frozen prompt versions (step 3.2, 2026-11-20). The version is part of the
// cache key (ARCHITECTURE 9.6): changing a prompt's instructions, schema,
// limits, or routing without a new version would serve stale cache entries.
// This test fails on any such change until the version is bumped and a new
// hash is recorded below.
//
// Hashed: version, feature, model tier, quota bucket, schema name,
// instructions, the JSON schema of the model-facing Zod schema, output limit,
// and timeout. NOT hashed: `refine` behavior. That is locked by the prompt
// unit tests and the recorded fixtures (fixtures/fixtures.test.ts), and a
// refine change also needs a version bump (see domain/prompt.ts).
//
// Live-tested: lookup-1-draft.1 (refine changed in draft.2: canonical tags,
// D-41), short-translation-1-draft.1, details-1-draft.1, details-2-*-draft.1.
// details-2-*-draft.2 (output-language and strict aspect-partner rules) is the
// accepted baseline but has NOT been run live (D-42).
// The JSON schema comes from Zod (exact version pinned); a Zod upgrade that
// changes its output also fails here and needs a deliberate review.
const FROZEN: Readonly<Record<string, string>> = {
  'lookup-1-draft.2': '04d14102408a0c3dbe17826a645b5b6fd7602cc64b49880b1494c3fded7457ea',
  'lookup-analysis-only-1-draft.2': 'aa96fd65821431983a802d0566107fde1906580a51712cb423f2077189ba44b4',
  'short-translation-1-draft.1': '6f6050c39c712b3d737a60e833ac30e47de2fbf59d6a255da682baeb0d2468cc',
  'details-1-draft.1': '304be5979e949f1fec61707adf1c4c6e4b813c5b513a68f82925b8af27c4fb94',
  'details-2-noun-draft.2': '30d5fd2d4af94d886b727c9b8c2fa29b906e301f74ff8fa4c368fb67bc695a71',
  'details-2-adjective-draft.2': 'ff8973e01850a55125c25986fd1ad0998e42a1e5cf94f779462c9f8d82a156a0',
  'details-2-verb-draft.2': '447057972d448520d8bf053babe21984b7cadc9c92ca105aca2d2ce042f975a8',
  'details-2-other-draft.2': 'a7610261139473d2001c7ce8aacd6691ff873e160c08a2a97228061bd0139c6d',
};

type AnyPrompt = PromptDefinition<never, unknown, unknown>;

const prompts: readonly AnyPrompt[] = [
  lookupPrompt, lookupAnalysisOnlyPrompt, shortTranslationPrompt, detailsPrompt, ...detailsV2Prompts,
] as readonly AnyPrompt[];

function promptFingerprint(prompt: AnyPrompt): string {
  const material = {
    version: prompt.version,
    feature: prompt.feature,
    modelTier: prompt.modelTier,
    quotaBucket: prompt.quotaBucket,
    schemaName: prompt.schemaName,
    instructions: prompt.instructions,
    schema: z.toJSONSchema(prompt.schema),
    maxOutputTokens: prompt.maxOutputTokens,
    timeoutMs: prompt.timeoutMs,
  };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}

describe('frozen prompt versions', () => {
  it('every prompt version is unique', () => {
    expect(new Set(prompts.map(prompt => prompt.version)).size).toBe(prompts.length);
  });

  it('every prompt matches the fingerprint recorded for its version (bump the version on any change)', () => {
    const actual = Object.fromEntries(prompts.map(prompt => [prompt.version, promptFingerprint(prompt)]));
    expect(actual).toEqual(FROZEN);
  });
});
