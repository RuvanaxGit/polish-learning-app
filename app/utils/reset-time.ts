/**
 * A quota reset instant (UTC, from the API) in the user's time zone (PRD
 * US-12), e.g. "Sun 1:00 AM". Falls back to the browser's zone if the stored
 * one is unknown to this browser.
 */
export function formatResetTime(iso: string, timeZone: string | undefined): string {
  const date = new Date(iso);
  const options: Intl.DateTimeFormatOptions = { weekday: 'short', hour: 'numeric', minute: '2-digit' };
  try {
    return new Intl.DateTimeFormat('en', { ...options, timeZone }).format(date);
  }
  catch {
    return new Intl.DateTimeFormat('en', options).format(date);
  }
}
