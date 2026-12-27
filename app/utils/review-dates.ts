import type { CardSummaryResponse } from '#shared/contracts/vocabulary';
import type { UiStrings } from '~/locales/en';

// Dates of saved items and cards, shown in the user's time zone (falls back to
// the browser's zone if the stored one is unknown here, as formatResetTime does).

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

function formatter(options: Intl.DateTimeFormatOptions, timeZone: string | undefined): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en', { ...options, timeZone });
  }
  catch {
    return new Intl.DateTimeFormat('en', options);
  }
}

/** Days since the epoch of the local calendar date of `date` in the zone. */
function localDayNumber(date: Date, timeZone: string | undefined): number {
  const parts = formatter({ year: 'numeric', month: 'numeric', day: 'numeric' }, timeZone).formatToParts(date);
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value);
  return Math.round(Date.UTC(part('year'), part('month') - 1, part('day')) / DAY_MS);
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * When a card is due, relative to `now`: "Due now", "In 10 minutes",
 * "In 3 hours", "Tomorrow", "In 5 days", or the date beyond a month.
 * Returns null for a time already reached, so callers can show their own text.
 */
export function formatDueIn(iso: string, now: Date, timeZone: string | undefined): string | null {
  const due = new Date(iso);
  const diff = due.getTime() - now.getTime();
  if (diff <= 0) {
    return null;
  }
  const days = localDayNumber(due, timeZone) - localDayNumber(now, timeZone);
  if (days === 0) {
    return capitalize(diff < HOUR_MS
      ? relative.format(Math.max(1, Math.round(diff / 60_000)), 'minute')
      : relative.format(Math.round(diff / HOUR_MS), 'hour'));
  }
  if (days <= 31) {
    return capitalize(relative.format(days, 'day'));
  }
  return formatDate(iso, timeZone);
}

/** The "next review" text of a saved item's card. New cards wait for the daily new-card limit, so they have no date. */
export function cardDueLabel(t: UiStrings, card: Pick<CardSummaryResponse, 'state' | 'dueAt' | 'suspended'>, now: Date, timeZone: string | undefined): string {
  if (card.suspended) {
    return t.vocabulary.due.paused;
  }
  if (card.state === 'new') {
    return t.vocabulary.due.notStarted;
  }
  return formatDueIn(card.dueAt, now, timeZone) ?? t.vocabulary.due.now;
}

/**
 * When something happened, relative to `now`: "5 minutes ago", "3 hours ago",
 * "Yesterday", "4 days ago", or the date from a week on.
 */
export function formatAgo(iso: string, now: Date, timeZone: string | undefined): string {
  const date = new Date(iso);
  // The server's clock can be slightly ahead of the browser's.
  const diff = Math.max(0, now.getTime() - date.getTime());
  const days = localDayNumber(now, timeZone) - localDayNumber(date, timeZone);
  if (days <= 0) {
    return capitalize(diff < HOUR_MS
      ? relative.format(-Math.max(1, Math.floor(diff / 60_000)), 'minute')
      : relative.format(-Math.floor(diff / HOUR_MS), 'hour'));
  }
  return days < 7 ? capitalize(relative.format(-days, 'day')) : formatDate(iso, timeZone);
}

/** "Tuesday, 18 June". Put together here, so the server and every browser give the same text. */
export function formatToday(now: Date, timeZone: string | undefined): string {
  const parts = formatter({ weekday: 'long', day: 'numeric', month: 'long' }, timeZone).formatToParts(now);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('weekday')}, ${part('day')} ${part('month')}`;
}

/** "Dec 24, 2026". */
export function formatDate(iso: string, timeZone: string | undefined): string {
  return formatter({ dateStyle: 'medium' }, timeZone).format(new Date(iso));
}

/** "Dec 24, 2026, 3:45 PM". */
export function formatDateTime(iso: string, timeZone: string | undefined): string {
  return formatter({ dateStyle: 'medium', timeStyle: 'short' }, timeZone).format(new Date(iso));
}

/**
 * A rating button's interval, "10m", "1h", "4d", "3mo", "1.5y" (PRD US-08):
 * the preview's due time minus the queue's server time, never the client clock.
 */
export function formatInterval(t: UiStrings, dueAt: string, serverNow: string): string {
  const diff = Math.max(0, Date.parse(dueAt) - Date.parse(serverNow));
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) {
    return t.review.interval.minutes(Math.max(1, minutes));
  }
  const hours = Math.round(diff / HOUR_MS);
  if (hours < 24) {
    return t.review.interval.hours(hours);
  }
  const days = Math.round(diff / DAY_MS);
  if (days < 30) {
    return t.review.interval.days(days);
  }
  const months = Math.round(days / 30);
  if (months < 12) {
    return t.review.interval.months(months);
  }
  return t.review.interval.years(Math.round(days / 36.5) / 10);
}
