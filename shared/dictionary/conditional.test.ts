import { describe, expect, it } from 'vitest';
import { pastSlots } from '../contracts/paradigm';
import type { PastSlot, VerbParadigm } from '../contracts/paradigm';
import { deriveConditional } from './conditional';

// Hand-verified past tenses (13 cells, pastSlots order) and their attached
// conditionals. DRAFT pending native-speaker / SGJP review (plan Q-6).
// The 1st/2nd-person past forms are included on purpose: several of them
// differ from the 3rd-person base (niosłem vs niósł), and the conditional
// must follow the 3rd-person base (niósłbym, not *niosłbym).
type Row = readonly [string, string, string, string, string, string, string, string, string, string, string, string, string];

const MIEC_PAST: Row = ['miałem', 'miałam', 'miałeś', 'miałaś', 'miał', 'miała', 'miało', 'mieliśmy', 'miałyśmy', 'mieliście', 'miałyście', 'mieli', 'miały'];

const verbs: readonly Readonly<{ lemma: string; past: Row; conditional: Row }>[] = [
  {
    lemma: 'mieć',
    past: MIEC_PAST,
    conditional: ['miałbym', 'miałabym', 'miałbyś', 'miałabyś', 'miałby', 'miałaby', 'miałoby', 'mielibyśmy', 'miałybyśmy', 'mielibyście', 'miałybyście', 'mieliby', 'miałyby'],
  },
  {
    lemma: 'czytać',
    past: ['czytałem', 'czytałam', 'czytałeś', 'czytałaś', 'czytał', 'czytała', 'czytało', 'czytaliśmy', 'czytałyśmy', 'czytaliście', 'czytałyście', 'czytali', 'czytały'],
    conditional: ['czytałbym', 'czytałabym', 'czytałbyś', 'czytałabyś', 'czytałby', 'czytałaby', 'czytałoby', 'czytalibyśmy', 'czytałybyśmy', 'czytalibyście', 'czytałybyście', 'czytaliby', 'czytałyby'],
  },
  {
    lemma: 'nieść',
    past: ['niosłem', 'niosłam', 'niosłeś', 'niosłaś', 'niósł', 'niosła', 'niosło', 'nieśliśmy', 'niosłyśmy', 'nieśliście', 'niosłyście', 'nieśli', 'niosły'],
    conditional: ['niósłbym', 'niosłabym', 'niósłbyś', 'niosłabyś', 'niósłby', 'niosłaby', 'niosłoby', 'nieślibyśmy', 'niosłybyśmy', 'nieślibyście', 'niosłybyście', 'nieśliby', 'niosłyby'],
  },
  {
    lemma: 'iść',
    past: ['szedłem', 'szłam', 'szedłeś', 'szłaś', 'szedł', 'szła', 'szło', 'szliśmy', 'szłyśmy', 'szliście', 'szłyście', 'szli', 'szły'],
    conditional: ['szedłbym', 'szłabym', 'szedłbyś', 'szłabyś', 'szedłby', 'szłaby', 'szłoby', 'szlibyśmy', 'szłybyśmy', 'szlibyście', 'szłybyście', 'szliby', 'szłyby'],
  },
  {
    lemma: 'pójść',
    past: ['poszedłem', 'poszłam', 'poszedłeś', 'poszłaś', 'poszedł', 'poszła', 'poszło', 'poszliśmy', 'poszłyśmy', 'poszliście', 'poszłyście', 'poszli', 'poszły'],
    conditional: ['poszedłbym', 'poszłabym', 'poszedłbyś', 'poszłabyś', 'poszedłby', 'poszłaby', 'poszłoby', 'poszlibyśmy', 'poszłybyśmy', 'poszlibyście', 'poszłybyście', 'poszliby', 'poszłyby'],
  },
  {
    lemma: 'móc',
    past: ['mogłem', 'mogłam', 'mogłeś', 'mogłaś', 'mógł', 'mogła', 'mogło', 'mogliśmy', 'mogłyśmy', 'mogliście', 'mogłyście', 'mogli', 'mogły'],
    conditional: ['mógłbym', 'mogłabym', 'mógłbyś', 'mogłabyś', 'mógłby', 'mogłaby', 'mogłoby', 'moglibyśmy', 'mogłybyśmy', 'moglibyście', 'mogłybyście', 'mogliby', 'mogłyby'],
  },
  {
    lemma: 'być',
    past: ['byłem', 'byłam', 'byłeś', 'byłaś', 'był', 'była', 'było', 'byliśmy', 'byłyśmy', 'byliście', 'byłyście', 'byli', 'były'],
    conditional: ['byłbym', 'byłabym', 'byłbyś', 'byłabyś', 'byłby', 'byłaby', 'byłoby', 'bylibyśmy', 'byłybyśmy', 'bylibyście', 'byłybyście', 'byliby', 'byłyby'],
  },
  {
    // Reflexive: forms without "się" (the client appends it).
    lemma: 'bać się',
    past: ['bałem', 'bałam', 'bałeś', 'bałaś', 'bał', 'bała', 'bało', 'baliśmy', 'bałyśmy', 'baliście', 'bałyście', 'bali', 'bały'],
    conditional: ['bałbym', 'bałabym', 'bałbyś', 'bałabyś', 'bałby', 'bałaby', 'bałoby', 'balibyśmy', 'bałybyśmy', 'balibyście', 'bałybyście', 'baliby', 'bałyby'],
  },
];

function pastOf(row: Row): VerbParadigm['past'] {
  return Object.fromEntries(pastSlots.map((slot, index) => [slot, [row[index]]])) as Record<PastSlot, string[]>;
}

describe('deriveConditional', () => {
  for (const verb of verbs) {
    it(`derives every conditional cell of ${verb.lemma}`, () => {
      const conditional = deriveConditional(pastOf(verb.past));
      pastSlots.forEach((slot, index) => {
        expect(conditional[slot], `${verb.lemma} ${slot}`).toEqual([verb.conditional[index]]);
      });
    });
  }

  it('never doubles "by": the suffix is the whole conditional marker', () => {
    const conditional = deriveConditional(pastOf(MIEC_PAST));
    for (const slot of pastSlots) {
      for (const form of conditional[slot]) {
        expect(form).not.toMatch(/byby/u);
      }
    }
  });

  it('leaves a cell empty when its 3rd-person base is missing (defective or unknown)', () => {
    const past = pastOf(MIEC_PAST);
    const conditional = deriveConditional({ ...past, sg3n: [], pl3nonvir: [] });
    expect(conditional.sg3n).toEqual([]);
    expect(conditional.pl1nonvir).toEqual([]);
    expect(conditional.pl2nonvir).toEqual([]);
    expect(conditional.pl3nonvir).toEqual([]);
    expect(conditional.sg1m).toEqual(['miałbym']);
  });

  it('ignores 1st/2nd-person past cells entirely (the base is always 3rd person)', () => {
    const past = pastOf(MIEC_PAST);
    const conditional = deriveConditional({ ...past, sg1m: [], sg2f: ['wrong'], pl1vir: [] });
    expect(conditional.sg1m).toEqual(['miałbym']);
    expect(conditional.sg2f).toEqual(['miałabyś']);
    expect(conditional.pl1vir).toEqual(['mielibyśmy']);
  });

  it('derives one form per base variant, in order', () => {
    const past = pastOf(MIEC_PAST);
    expect(deriveConditional({ ...past, sg3m: ['a', 'b'] }).sg1m).toEqual(['abym', 'bbym']);
  });
});
