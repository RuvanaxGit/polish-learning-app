import { ConflictError } from './errors';

// Local days are computed here, in Node, with Temporal (D-59). PostgreSQL only
// ever compares timestamptz instants and never receives a zone name, so the two
// time zone databases cannot disagree (R-12). `now` always comes from the
// injected Clock; Temporal.Now is blocked by lint.

/** Thrown when a stored time zone no longer resolves. It is never replaced by a default (D-60). */
export function unsupportedTimeZoneError(): ConflictError {
  return new ConflictError('timezone_unsupported', 'Your time zone is not supported. Choose a time zone in Settings.');
}

/**
 * The first instant of the local calendar day that contains `now` in `timeZone`.
 * Handles DST: on a day whose midnight does not exist (the clocks skip from
 * 23:59:59.999 to 01:00) the day starts at the first instant that exists.
 *
 * `timeZone` is the stored value as is: a named IANA zone (including old names
 * such as Europe/Kiev) or a fixed offset stored before offsets were rejected
 * (D-60). Throws `timezone_unsupported` when the runtime cannot resolve it.
 */
export function localDayStart(now: Date, timeZone: string): Date {
  const time = now.getTime();
  if (Number.isNaN(time)) {
    throw new RangeError('Invalid instant');
  }
  let zoned: Temporal.ZonedDateTime;
  try {
    zoned = Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(timeZone);
  }
  catch (error) {
    if (error instanceof RangeError) {
      throw unsupportedTimeZoneError();
    }
    throw error;
  }
  return new Date(zoned.startOfDay().epochMilliseconds);
}

/**
 * Fails fast when the runtime has no native Temporal (D-59, AC-4: no polyfill
 * unless a real requirement appears). Called when the composition root is built.
 */
export function assertTemporalAvailable(): void {
  if (typeof globalThis.Temporal?.Instant?.fromEpochMilliseconds !== 'function') {
    throw new Error('This runtime has no native Temporal; Node.js 26 or newer is required');
  }
}
