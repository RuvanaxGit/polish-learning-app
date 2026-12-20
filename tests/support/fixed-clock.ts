import type { Clock } from '../../server/core/shared/clock';

export type FixedClock = Clock & Readonly<{
  /** Moves the clock to an instant. */
  set(instant: Date | string): void;
  /** Moves the clock forward (or back, with a negative value) by `ms` milliseconds. */
  advance(ms: number): void;
}>;

function toTime(instant: Date | string): number {
  const time = (typeof instant === 'string' ? new Date(instant) : instant).getTime();
  if (Number.isNaN(time)) {
    throw new RangeError('Invalid instant for the fixed clock');
  }
  return time;
}

/**
 * A deterministic Clock for tests. Time only moves through `set` or `advance`.
 * `now()` returns a fresh copy, so callers can't move the clock by mutating it.
 * Use ISO strings with an explicit offset (e.g. "2026-11-20T23:59:59.999Z").
 */
export function createFixedClock(initial: Date | string): FixedClock {
  let time = toTime(initial);
  return {
    now: () => new Date(time),
    set: (instant) => {
      time = toTime(instant);
    },
    advance: (ms) => {
      if (!Number.isFinite(ms)) {
        throw new RangeError('advance() needs a finite number of milliseconds');
      }
      time += ms;
    },
  };
}
