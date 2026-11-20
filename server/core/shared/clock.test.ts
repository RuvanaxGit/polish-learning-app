import { describe, expect, it } from 'vitest';
import { createFixedClock } from '../../../tests/support/fixed-clock';
import { systemClock } from './clock';

describe('systemClock', () => {
  it('returns the current time as a new Date on every call', () => {
    const before = Date.now();
    const first = systemClock.now();
    const second = systemClock.now();
    expect(first.getTime()).toBeGreaterThanOrEqual(before);
    expect(second.getTime()).toBeGreaterThanOrEqual(first.getTime());
    expect(second).not.toBe(first);
  });
});

describe('createFixedClock', () => {
  it('stays at the given instant until moved', () => {
    const clock = createFixedClock('2026-11-20T23:59:59.999Z');
    expect(clock.now().toISOString()).toBe('2026-11-20T23:59:59.999Z');
    expect(clock.now().toISOString()).toBe('2026-11-20T23:59:59.999Z');
  });

  it('moves with advance() and set(), across a UTC day boundary', () => {
    const clock = createFixedClock(new Date('2026-11-20T23:59:59.999Z'));
    clock.advance(1);
    expect(clock.now().toISOString()).toBe('2026-11-21T00:00:00.000Z');
    clock.advance(-2);
    expect(clock.now().toISOString()).toBe('2026-11-20T23:59:59.998Z');
    clock.set('2026-12-31T23:00:00Z');
    expect(clock.now().toISOString()).toBe('2026-12-31T23:00:00.000Z');
  });

  it('cannot be moved by mutating a returned Date', () => {
    const clock = createFixedClock('2026-11-20T12:00:00Z');
    clock.now().setUTCFullYear(1999);
    expect(clock.now().toISOString()).toBe('2026-11-20T12:00:00.000Z');
  });

  it('rejects invalid instants and steps', () => {
    expect(() => createFixedClock('not a date')).toThrow(RangeError);
    const clock = createFixedClock('2026-11-20T12:00:00Z');
    expect(() => clock.set(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => clock.advance(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
