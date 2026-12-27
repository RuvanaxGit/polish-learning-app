import { z } from 'zod';

export const translationLanguages = ['ru', 'en', 'uk'] as const;
export type TranslationLanguage = typeof translationLanguages[number];
export const uiLocales = ['en'] as const;
export const DEFAULT_TIMEZONE = 'Europe/Warsaw';

export const DAILY_NEW_LIMIT_MIN = 0;
export const DAILY_NEW_LIMIT_MAX = 200;
export const DESIRED_RETENTION_MIN = 0.7;
export const DESIRED_RETENTION_MAX = 0.97;

/**
 * True when the runtime resolves `value` as a time zone: a named IANA zone or a
 * fixed UTC offset such as `+02:00`. Values stored before D-60 passed this check.
 */
export function isValidTimeZone(value: string): boolean {
  try {
    // Throws RangeError for names the runtime's IANA database doesn't know.
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  }
  catch {
    return false;
  }
}

/** Offset identifiers are the only time zone identifiers that start with a sign. */
export function isOffsetTimeZone(value: string): boolean {
  return /^[+-]/.test(value);
}

/**
 * True for a named zone the runtime resolves (D-60). Offsets are rejected: they
 * have no DST rules, and PostgreSQL reads POSIX-style offsets with the opposite sign.
 */
export function isNamedTimeZone(value: string): boolean {
  return !isOffsetTimeZone(value) && isValidTimeZone(value);
}

const hasAtMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-9;

export const translationLanguageSchema = z.enum(translationLanguages);
export const uiLocaleSchema = z.enum(uiLocales);
/** New values only (D-60): a stored offset is still honoured, but saving one is refused. */
export const timezoneSchema = z.string().min(1).max(64)
  .refine(value => !isOffsetTimeZone(value), { message: 'Choose a named time zone such as Europe/Warsaw, not a UTC offset', abort: true })
  .refine(isValidTimeZone, 'Unknown time zone');
export const dailyNewLimitSchema = z.int().min(DAILY_NEW_LIMIT_MIN).max(DAILY_NEW_LIMIT_MAX);
export const desiredRetentionSchema = z.number()
  .min(DESIRED_RETENTION_MIN)
  .max(DESIRED_RETENTION_MAX)
  .refine(hasAtMostTwoDecimals, 'Use at most two decimal places');

export const settingsSchema = z.object({
  uiLocale: uiLocaleSchema,
  translationLanguage: translationLanguageSchema,
  /** Null until the browser has reported its time zone. */
  timezone: z.string().nullable(),
  /** The time zone used for local-day logic: `timezone` or the default. */
  effectiveTimezone: z.string(),
  dailyNewLimit: z.int(),
  desiredRetention: z.number(),
});

export type Settings = z.infer<typeof settingsSchema>;

export const updateSettingsRequestSchema = z.object({
  uiLocale: uiLocaleSchema.optional(),
  translationLanguage: translationLanguageSchema.optional(),
  timezone: timezoneSchema.optional(),
  dailyNewLimit: dailyNewLimitSchema.optional(),
  desiredRetention: desiredRetentionSchema.optional(),
}).strict().refine(body => Object.values(body).some(value => value !== undefined), 'At least one setting is required');

export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;
