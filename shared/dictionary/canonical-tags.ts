import type { Discriminator, FormGender, GrammaticalTags, PartOfSpeech } from '../contracts/dictionary';

/**
 * The canonical tag convention for `word_forms` (D-41). Two sources must
 * produce the same `tag_key` for the same form, or the natural-key upserts
 * create duplicate rows. Applied by the details paradigm mapper; the lookup
 * migration is a separate, owner-approved change.
 *
 * Nouns: only case, number, and gender. Gender is the lexeme gender
 * (m1/m2/m3/f/n) in both numbers. A plural-only (`pt`) noun has no lexeme
 * gender: its forms carry `nonvir` only when the source says so; anything
 * else (virile pluralia tantum such as "państwo") becomes null rather than
 * a guessed value.
 *
 * Adjectives: case, number, gender, degree; a missing degree is `pos`.
 *
 * Verbs:
 * - infinitive: no other categories;
 * - finite forms: verbForm `finite`; the indicative carries `tense`;
 *   imperative and conditional never carry a tense; only past and
 *   conditional forms carry gender; a perfective non-past form is `future`;
 * - participles, gerund: case, number, gender (declined forms);
 *   adverbial participles and the impersonal form: verbForm only.
 *
 * Other parts of speech are returned unchanged.
 */
export function canonicalizeTags(pos: PartOfSpeech, discriminator: Discriminator, tags: GrammaticalTags): GrammaticalTags {
  const none: GrammaticalTags = { verbForm: null, case: null, number: null, gender: null, person: null, tense: null, mood: null, degree: null };

  if (pos === 'noun') {
    return { ...none, case: tags.case, number: tags.number, gender: nounFormGender(discriminator, tags.gender) };
  }

  if (pos === 'adj') {
    return { ...none, case: tags.case, number: tags.number, gender: tags.gender, degree: tags.degree ?? 'pos' };
  }

  if (pos === 'verb') {
    const verbForm = tags.verbForm ?? (tags.person !== null || tags.mood !== null || tags.tense !== null ? 'finite' : null);
    switch (verbForm) {
      case 'finite': {
        const mood = tags.mood ?? (tags.tense !== null ? 'indicative' : null);
        let tense = mood === 'indicative' ? tags.tense : null;
        if (tense === 'present' && discriminator === 'pf') {
          tense = 'future';
        }
        const gendered = mood === 'conditional' || (mood === 'indicative' && tense === 'past');
        return { ...none, verbForm, number: tags.number, person: tags.person, tense, mood, gender: gendered ? tags.gender : null };
      }
      case 'pact':
      case 'ppas':
      case 'ger':
        return { ...none, verbForm, case: tags.case, number: tags.number, gender: tags.gender };
      case 'infinitive':
      case 'pcon':
      case 'pant':
      case 'impersonal':
        return { ...none, verbForm };
      case null:
        return { ...none };
    }
  }

  return tags;
}

function nounFormGender(discriminator: Discriminator, given: FormGender | null): FormGender | null {
  switch (discriminator) {
    case 'm1':
    case 'm2':
    case 'm3':
    case 'f':
    case 'n':
      return discriminator;
    case 'pt':
      return given === 'nonvir' ? 'nonvir' : null;
    default:
      return given;
  }
}
