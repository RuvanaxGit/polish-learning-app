/**
 * The only source of the current time for domain and application code
 * (AGENTS.md: never `new Date()` / `Date.now()` there). Injected through the
 * composition root; tests use a fixed clock (tests/support/fixed-clock.ts).
 */
export interface Clock {
  /** The current instant. Each call returns a new Date the caller may keep or mutate. */
  now(): Date;
}

/** The real clock. Used only by the composition root. */
export const systemClock: Clock = {
  now: () => new Date(),
};
