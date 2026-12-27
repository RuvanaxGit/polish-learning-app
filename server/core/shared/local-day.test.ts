import { describe, expect, it } from 'vitest';
import { ConflictError } from './errors';
import { assertTemporalAvailable, localDayStart } from './local-day';

const at = (iso: string) => new Date(iso);
const start = (iso: string, zone: string) => localDayStart(at(iso), zone).toISOString();

describe('localDayStart (D-59)', () => {
  it('switches days at local midnight, to the millisecond', () => {
    // Warsaw is UTC+1 in winter.
    expect(start('2026-12-21T22:59:59.999Z', 'Europe/Warsaw')).toBe('2026-12-20T23:00:00.000Z');
    expect(start('2026-12-21T23:00:00.000Z', 'Europe/Warsaw')).toBe('2026-12-21T23:00:00.000Z');
    expect(start('2026-12-21T23:00:00.001Z', 'Europe/Warsaw')).toBe('2026-12-21T23:00:00.000Z');
    expect(start('2026-12-21T23:59:59.999Z', 'UTC')).toBe('2026-12-21T00:00:00.000Z');
    expect(start('2026-12-22T00:00:00.000Z', 'UTC')).toBe('2026-12-22T00:00:00.000Z');
  });

  it('handles the spring DST change: a 23-hour day', () => {
    // 2026-03-29: Warsaw moves from UTC+1 to UTC+2 at 02:00 local.
    expect(start('2026-03-29T00:30:00.000Z', 'Europe/Warsaw')).toBe('2026-03-28T23:00:00.000Z');
    expect(start('2026-03-29T21:59:59.999Z', 'Europe/Warsaw')).toBe('2026-03-28T23:00:00.000Z');
    expect(start('2026-03-29T22:00:00.000Z', 'Europe/Warsaw')).toBe('2026-03-29T22:00:00.000Z');
  });

  it('handles the autumn DST change: a 25-hour day', () => {
    // 2026-10-25: Warsaw moves from UTC+2 to UTC+1 at 03:00 local; 02:00–03:00 happens twice.
    expect(start('2026-10-25T00:30:00.000Z', 'Europe/Warsaw')).toBe('2026-10-24T22:00:00.000Z');
    expect(start('2026-10-25T01:30:00.000Z', 'Europe/Warsaw')).toBe('2026-10-24T22:00:00.000Z');
    expect(start('2026-10-25T22:59:59.999Z', 'Europe/Warsaw')).toBe('2026-10-24T22:00:00.000Z');
    expect(start('2026-10-25T23:00:00.000Z', 'Europe/Warsaw')).toBe('2026-10-25T23:00:00.000Z');
  });

  it.each([
    // Zone, a time on the day whose midnight is skipped, the first instant of that day (01:00 local).
    ['America/Santiago', '2026-09-06T12:00:00.000Z', '2026-09-06T04:00:00.000Z'],
    ['America/Havana', '2026-03-08T12:00:00.000Z', '2026-03-08T05:00:00.000Z'],
    ['Asia/Beirut', '2026-03-29T12:00:00.000Z', '2026-03-28T22:00:00.000Z'],
  ])('starts a day whose midnight does not exist at the first instant that does (%s)', (zone, now, expected) => {
    expect(start(now, zone)).toBe(expected);
    const local = Temporal.Instant.from(expected).toZonedDateTimeISO(zone);
    expect(local.toPlainTime().toString()).toBe('01:00:00');
    // The instant before belongs to the previous day.
    expect(localDayStart(new Date(Date.parse(expected) - 1), zone).getTime()).toBeLessThan(Date.parse(expected));
  });

  it('follows a change of zone immediately', () => {
    const now = '2026-12-21T16:00:00.000Z';
    expect(start(now, 'Europe/Warsaw')).toBe('2026-12-20T23:00:00.000Z');
    expect(start(now, 'Asia/Tokyo')).toBe('2026-12-21T15:00:00.000Z');
    expect(start(now, 'America/Los_Angeles')).toBe('2026-12-21T08:00:00.000Z');
  });

  it.each([
    ['Europe/Kiev', 'Europe/Kyiv'],
    ['US/Eastern', 'America/New_York'],
    ['europe/warsaw', 'Europe/Warsaw'],
    ['Asia/Calcutta', 'Asia/Kolkata'],
  ])('treats the old or alternative name %s like %s', (alias, canonical) => {
    for (const now of ['2026-03-08T07:30:00.000Z', '2026-07-01T03:59:59.999Z', '2026-12-21T22:00:00.000Z']) {
      expect(start(now, alias)).toBe(start(now, canonical));
    }
  });

  it.each([
    ['+02:00', '2026-12-21T21:59:59.999Z', '2026-12-20T22:00:00.000Z'],
    ['+02:00', '2026-12-21T22:00:00.000Z', '2026-12-21T22:00:00.000Z'],
    ['+0200', '2026-12-21T21:59:59.999Z', '2026-12-20T22:00:00.000Z'],
    ['+02', '2026-12-21T21:59:59.999Z', '2026-12-20T22:00:00.000Z'],
    ['-05:30', '2026-12-21T05:29:59.999Z', '2026-12-20T05:30:00.000Z'],
    ['-05:30', '2026-12-21T05:30:00.000Z', '2026-12-21T05:30:00.000Z'],
    // A fixed offset never observes DST: still +02:00 in a Warsaw winter.
    ['+02:00', '2026-01-15T12:00:00.000Z', '2026-01-14T22:00:00.000Z'],
  ])('honours the stored offset %s exactly (D-60)', (offset, now, expected) => {
    expect(start(now, offset)).toBe(expected);
  });

  it.each(['Mars/Olympus', 'Europe/Atlantis', '', ' Europe/Warsaw', 'Z', '+02:00:00'])('refuses the unresolvable zone %j instead of replacing it', (zone) => {
    let thrown: unknown;
    try {
      localDayStart(at('2026-12-21T12:00:00.000Z'), zone);
    }
    catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConflictError);
    expect(thrown).toMatchObject({ code: 'timezone_unsupported' });
  });

  it('refuses an invalid instant', () => {
    expect(() => localDayStart(new Date(Number.NaN), 'Europe/Warsaw')).toThrow(RangeError);
  });

  it('never returns a start later than now, nor a full day or more before it', () => {
    const zones = ['Europe/Warsaw', 'America/Santiago', 'Australia/Lord_Howe', 'Pacific/Chatham', 'Asia/Kathmandu', '-05:30'];
    for (const zone of zones) {
      for (let t = Date.parse('2026-01-01T00:00:00Z'); t < Date.parse('2027-01-01T00:00:00Z'); t += 97 * 60_000) {
        const dayStart = localDayStart(new Date(t), zone).getTime();
        expect(dayStart).toBeLessThanOrEqual(t);
        // Days are at most 25 hours long, so now is less than 25 hours after the start.
        expect(t - dayStart).toBeLessThan(25 * 3_600_000);
        // The start of the day containing the start is the start itself.
        expect(localDayStart(new Date(dayStart), zone).getTime()).toBe(dayStart);
      }
    }
  });
});

describe('assertTemporalAvailable', () => {
  it('passes on this runtime', () => {
    expect(() => assertTemporalAvailable()).not.toThrow();
  });
});
