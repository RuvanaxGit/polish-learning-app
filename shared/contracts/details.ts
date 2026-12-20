import { z } from 'zod';
import { registers } from './dictionary';
import { paradigmSchema } from './paradigm';

// Validated details entry (details v2, D-40): the value cached per lexeme +
// translation language and returned to the client. Content rules are enforced
// by the details prompt's refine step before anything is cached; this schema
// re-validates the stored JSON (AGENTS.md: data read from JSON columns).

export const DETAILS_MAX_MEANINGS = 5;
export const DETAILS_MIN_EXAMPLES = 2;
export const DETAILS_MAX_EXAMPLES = 5;

const text = (max: number) => z.string().min(1).max(max);

export const detailsExampleSchema = z.object({ pl: text(300), translation: text(300) }).strict();

export const detailsMeaningSchema = z.object({
  translation: text(300),
  /** PRD US-05: 2 to 5 usage examples per main meaning. */
  examples: z.array(detailsExampleSchema).min(DETAILS_MIN_EXAMPLES).max(DETAILS_MAX_EXAMPLES),
  explanation: text(200).nullable(),
  register: z.enum(registers).nullable(),
}).strict();

export const detailsSchema = z.object({
  /** Principal meanings, most common first. */
  meanings: z.array(detailsMeaningSchema).min(1).max(DETAILS_MAX_MEANINGS),
  paradigm: paradigmSchema,
  /** Verbs only: infinitive of the aspect partner, if any. */
  aspectPartner: text(100).nullable(),
  notes: text(500).nullable(),
}).strict();

export type DetailsExample = z.infer<typeof detailsExampleSchema>;
export type DetailsMeaning = z.infer<typeof detailsMeaningSchema>;
export type Details = z.infer<typeof detailsSchema>;
