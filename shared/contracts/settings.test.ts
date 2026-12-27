import { describe, expect, it } from 'vitest';
import { isNamedTimeZone, isOffsetTimeZone, isValidTimeZone, updateSettingsRequestSchema } from './settings';

describe('updateSettingsRequestSchema', () => {
  it.each([
    { translationLanguage: 'uk' },
    { uiLocale: 'en' },
    { dailyNewLimit: 0 },
    { dailyNewLimit: 200 },
    { desiredRetention: 0.7 },
    { desiredRetention: 0.97 },
    { desiredRetention: 0.85 },
    { timezone: 'Europe/Warsaw' },
    { timezone: 'UTC' },
    { translationLanguage: 'en', dailyNewLimit: 50 },
  ])('accepts %j', (body) => {
    expect(updateSettingsRequestSchema.safeParse(body).success).toBe(true);
  });

  it.each([
    {},
    { dailyNewLimit: 201 },
    { dailyNewLimit: -1 },
    { dailyNewLimit: 2.5 },
    { dailyNewLimit: '20' },
    { desiredRetention: 0.69 },
    { desiredRetention: 0.971 },
    { desiredRetention: 0.855 },
    { translationLanguage: 'pl' },
    { uiLocale: 'uk' },
    { timezone: '' },
    { timezone: 'Not/AZone' },
    { timezone: 'x'.repeat(65) },
    { timezone: null },
    { translationLanguage: 'en', extra: true },
  ])('rejects %j', (body) => {
    expect(updateSettingsRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('isValidTimeZone', () => {
  it('knows IANA zones and rejects others', () => {
    expect(isValidTimeZone('Europe/Kyiv')).toBe(true);
    expect(isValidTimeZone('America/Argentina/Buenos_Aires')).toBe(true);
    expect(isValidTimeZone('Europe/Atlantis')).toBe(false);
  });

  it('still resolves offsets, which values stored before D-60 may hold', () => {
    expect(isValidTimeZone('+02:00')).toBe(true);
    expect(isValidTimeZone('-05:30')).toBe(true);
  });
});

describe('time zone contract (D-60)', () => {
  it.each(['+02:00', '-05:30', '+0200', '+02', '-00:00', '+00:00'])('refuses to save the offset %s, with a message asking for a named zone', (timezone) => {
    const result = updateSettingsRequestSchema.safeParse({ timezone });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([expect.objectContaining({ path: ['timezone'], message: expect.stringContaining('named time zone') })]);
  });

  it.each(['Europe/Kiev', 'US/Eastern', 'europe/warsaw', 'Etc/GMT+2', 'GMT'])('accepts the old or alternative name %s', (timezone) => {
    expect(updateSettingsRequestSchema.safeParse({ timezone }).success).toBe(true);
  });

  it.each(['Mars/Olympus', ' Europe/Warsaw', 'Z', '+02:00:00'])('rejects %j', (timezone) => {
    expect(updateSettingsRequestSchema.safeParse({ timezone }).success).toBe(false);
  });

  it('reports only named zones from the browser', () => {
    expect(isNamedTimeZone('Europe/Warsaw')).toBe(true);
    expect(isNamedTimeZone('Europe/Kiev')).toBe(true);
    expect(isNamedTimeZone('+02:00')).toBe(false);
    expect(isNamedTimeZone('Not/AZone')).toBe(false);
    expect(isOffsetTimeZone('-05:30')).toBe(true);
    expect(isOffsetTimeZone('Etc/GMT-5')).toBe(false);
  });
});
