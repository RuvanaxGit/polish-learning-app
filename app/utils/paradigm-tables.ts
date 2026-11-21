import { caseSlots } from '#shared/contracts/paradigm';
import type { AdjectiveParadigm, NounParadigm, ParadigmCell, VerbParadigm } from '#shared/contracts/paradigm';
import type { Discriminator } from '#shared/contracts/dictionary';
import { deriveConditional } from '#shared/dictionary/conditional';
import type { UiStrings } from '~/locales/en';

/** A cell: one or more groups of alternative forms, each with an optional (English) note. */
export type ParadigmTableCell = readonly Readonly<{ forms: ParadigmCell; note?: string }>[];
export type ParadigmTableRow = Readonly<{ key: string; label: string; cells: Readonly<Record<string, ParadigmTableCell | undefined>> }>;
export type ParadigmTableData = Readonly<{
  key: string;
  title: string;
  rowHeader: string;
  columns: readonly Readonly<{ key: string; label: string }>[];
  rows: readonly ParadigmTableRow[];
}>;
/** Single forms shown as a labelled line (infinitive, comparative, superlative). */
export type ParadigmLine = Readonly<{ key: string; label: string; forms: ParadigmCell }>;

const cell = (forms: ParadigmCell | undefined): ParadigmTableCell | undefined => (forms ? [{ forms }] : undefined);
const isEmpty = (forms: ParadigmCell | undefined) => forms === undefined || forms.length === 0;

/** Declension: case × number. A plural-only noun shows only the plural column. */
export function nounTables(t: UiStrings, paradigm: NounParadigm): ParadigmTableData[] {
  const p = t.details.paradigm;
  const columns = [{ key: 'sg', label: p.singular }, { key: 'pl', label: p.plural }]
    .filter(column => caseSlots.some(slot => !isEmpty(paradigm[column.key as 'sg' | 'pl'][slot])));
  return [{
    key: 'noun',
    title: t.details.forms,
    rowHeader: p.case,
    columns,
    rows: caseSlots.map(slot => ({ key: slot, label: t.grammar.case[slot], cells: { sg: cell(paradigm.sg[slot]), pl: cell(paradigm.pl[slot]) } })),
  }];
}

/** Positive declension: case × gender/number; the masculine accusative depends on animacy. */
export function adjectiveTables(t: UiStrings, paradigm: AdjectiveParadigm): ParadigmTableData[] {
  const p = t.details.paradigm;
  const rows = caseSlots.map((slot): ParadigmTableRow => ({
    key: slot,
    label: t.grammar.case[slot],
    cells: {
      sgM: slot === 'acc'
        ? [{ forms: paradigm.sgM.accAnim, note: p.accusativeAnimate }, { forms: paradigm.sgM.accInan, note: p.accusativeInanimate }]
        : cell(paradigm.sgM[slot]),
      sgF: cell(paradigm.sgF[slot]),
      sgN: cell(paradigm.sgN[slot]),
      plVir: cell(paradigm.plVir[slot]),
      plNonvir: cell(paradigm.plNonvir[slot]),
    },
  }));
  return [{
    key: 'adjective',
    title: t.details.forms,
    rowHeader: p.case,
    columns: [
      { key: 'sgM', label: p.masculineSg },
      { key: 'sgF', label: p.feminineSg },
      { key: 'sgN', label: p.neuterSg },
      { key: 'plVir', label: p.pluralVir },
      { key: 'plNonvir', label: p.pluralNonvir },
    ],
    rows,
  }];
}

export function adjectiveLines(t: UiStrings, paradigm: AdjectiveParadigm): ParadigmLine[] {
  return [
    { key: 'comparative', label: t.details.paradigm.comparative, forms: paradigm.comparative },
    { key: 'superlative', label: t.details.paradigm.superlative, forms: paradigm.superlative },
  ].filter(line => line.forms.length > 0);
}

const persons = ['1', '2', '3'] as const;

/** Present (or simple future for perfective verbs), past, conditional (derived, D-40), imperative. */
export function verbTables(t: UiStrings, paradigm: VerbParadigm, discriminator: Discriminator): ParadigmTableData[] {
  const p = t.details.paradigm;
  const numberColumns = [{ key: 'sg', label: p.singular }, { key: 'pl', label: p.plural }];
  const genderColumns = [
    { key: 'sgM', label: `${p.singular} · ${p.masculine}` },
    { key: 'sgF', label: `${p.singular} · ${p.feminine}` },
    { key: 'sgN', label: `${p.singular} · ${p.neuter}` },
    { key: 'plVir', label: `${p.plural} · ${p.virile}` },
    { key: 'plNonvir', label: `${p.plural} · ${p.nonvirile}` },
  ];
  type PastGrid = VerbParadigm['past'];
  // Neuter 1st/2nd person singular is not part of the paradigm (D-40).
  const genderRows = (grid: PastGrid): ParadigmTableRow[] => persons.map(person => ({
    key: person,
    label: p.persons[person],
    cells: {
      sgM: cell(grid[`sg${person}m`]),
      sgF: cell(grid[`sg${person}f`]),
      sgN: person === '3' ? cell(grid.sg3n) : undefined,
      plVir: cell(grid[`pl${person}vir`]),
      plNonvir: cell(grid[`pl${person}nonvir`]),
    },
  }));

  return [
    {
      key: 'nonPast',
      title: discriminator === 'pf' ? p.future : p.present,
      rowHeader: p.person,
      columns: numberColumns,
      rows: persons.map(person => ({ key: person, label: p.persons[person], cells: { sg: cell(paradigm.nonPast[`sg${person}`]), pl: cell(paradigm.nonPast[`pl${person}`]) } })),
    },
    { key: 'past', title: p.past, rowHeader: p.person, columns: genderColumns, rows: genderRows(paradigm.past) },
    { key: 'conditional', title: p.conditional, rowHeader: p.person, columns: genderColumns, rows: genderRows(deriveConditional(paradigm.past)) },
    {
      key: 'imperative',
      title: p.imperative,
      rowHeader: p.person,
      columns: numberColumns,
      rows: [
        { key: '1', label: p.persons[1], cells: { sg: undefined, pl: cell(paradigm.imperative.pl1) } },
        { key: '2', label: p.persons[2], cells: { sg: cell(paradigm.imperative.sg2), pl: cell(paradigm.imperative.pl2) } },
      ],
    },
  ];
}
