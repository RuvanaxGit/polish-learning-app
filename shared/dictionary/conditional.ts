import type { ParadigmCell, PastSlot, VerbParadigm } from '../contracts/paradigm';

/** Conditional cells: the same person/number/gender grid as the past tense. */
export type ConditionalCells = Readonly<Record<PastSlot, ParadigmCell>>;

/**
 * Each conditional cell = the 3rd-person past form of the same gender and
 * number + a suffix that already contains "by". The base is always the
 * 3rd-person form, never the 1st/2nd-person past form, because some verbs
 * alternate there: niósł → niósłbym (1sg past: niosłem), szedł → szedłbym
 * (szedłem), mógł → mógłbym (mogłem).
 */
const RULES: Readonly<Record<PastSlot, Readonly<{ base: PastSlot; suffix: string }>>> = {
  sg1m: { base: 'sg3m', suffix: 'bym' },
  sg1f: { base: 'sg3f', suffix: 'bym' },
  sg2m: { base: 'sg3m', suffix: 'byś' },
  sg2f: { base: 'sg3f', suffix: 'byś' },
  sg3m: { base: 'sg3m', suffix: 'by' },
  sg3f: { base: 'sg3f', suffix: 'by' },
  sg3n: { base: 'sg3n', suffix: 'by' },
  pl1vir: { base: 'pl3vir', suffix: 'byśmy' },
  pl1nonvir: { base: 'pl3nonvir', suffix: 'byśmy' },
  pl2vir: { base: 'pl3vir', suffix: 'byście' },
  pl2nonvir: { base: 'pl3nonvir', suffix: 'byście' },
  pl3vir: { base: 'pl3vir', suffix: 'by' },
  pl3nonvir: { base: 'pl3nonvir', suffix: 'by' },
};

/**
 * Derives the attached conditional forms ("poszedłbym") from the past tense.
 * The detached clitic ("bym poszedł", "gdybym") is syntax, not a paradigm
 * form. A missing base gives an empty cell: nothing is guessed. Reflexive
 * forms are expected without "się" (bał → bałbym).
 */
export function deriveConditional(past: VerbParadigm['past']): ConditionalCells {
  const result = {} as Record<PastSlot, ParadigmCell>;
  for (const [slot, rule] of Object.entries(RULES) as [PastSlot, (typeof RULES)[PastSlot]][]) {
    result[slot] = past[rule.base].map(base => `${base}${rule.suffix}`);
  }
  return result;
}
