/**
 * Converts a "wall clock" date/time in a named IANA timezone to the real
 * UTC instant it represents - e.g. "9:00 AM on 2026-12-05 in
 * America/New_York" -> the correct UTC Date. Used by
 * bookingPagesService.ts to anchor a host's business-hours window to
 * their OWN timezone instead of a fixed UTC window (closing ROADMAP item
 * 15's host-side half; the visitor-facing half - rendering a given
 * instant back out in the visitor's zone - was already solved with the
 * `timeZone` option on `toLocaleString`, which doesn't need this inverse
 * operation).
 *
 * No new dependency - built on `Intl.DateTimeFormat`, the same primitive
 * already used for the visitor-timezone work, rather than adding
 * date-fns-tz/luxon/moment-timezone for one function.
 */

// Computed once, not per-call - Intl.supportedValuesOf is pure/stable.
// Shared by every feature that accepts a visitor- or host-supplied IANA
// zone name (visitor-side booking-page timezone, host-side business
// hours) so the same validation list is used everywhere.
const VALID_TIMEZONES = new Set(Intl.supportedValuesOf("timeZone"));

export function isValidTimeZone(timeZone: string): boolean {
  return VALID_TIMEZONES.has(timeZone);
}

function getOffsetMinutes(utcInstant: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(utcInstant);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  // Reading `timeZone`'s local wall-clock components back as if they
  // were UTC gives "what UTC timestamp has these same digits" - the
  // difference between that and the real instant IS the zone's offset
  // at that instant (positive = ahead of UTC, e.g. +330 for Kolkata).
  const localAsUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second),
  );
  return (localAsUtc - utcInstant.getTime()) / 60_000;
}

/**
 * `naive` = the same digits (year/month/day/hour/minute) interpreted as
 * UTC is a first guess; `offset1` corrects it to the target instant, but
 * right at a DST boundary the offset AT that corrected instant can
 * differ from the offset we started with - `offset2` catches that and
 * re-corrects from the original naive value using the offset that
 * actually applies at the destination, rather than iterating forever
 * (iterating until "no change" was tried first and is wrong here: each
 * full correction can overshoot into a different offset region and never
 * naturally converge to a fixed point - verified live after an earlier
 * version of this function produced answers hours off before this
 * two-step form was tested against known UTC offsets across standard
 * time, daylight time, and a non-whole-hour zone).
 */
export function wallTimeToUtc(year: number, month0: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const naive = Date.UTC(year, month0, day, hour, minute, 0);
  const offset1 = getOffsetMinutes(new Date(naive), timeZone);
  const candidate1 = naive - offset1 * 60_000;
  const offset2 = getOffsetMinutes(new Date(candidate1), timeZone);
  if (offset2 === offset1) return new Date(candidate1);
  return new Date(naive - offset2 * 60_000);
}

/** The IANA zone's calendar date (Y, M0, D) for a given UTC instant -
 * needed because "today" in the host's timezone may already be
 * tomorrow's date in UTC (or vice versa) near midnight. */
export function calendarDateInZone(utcInstant: Date, timeZone: string): { year: number; month0: number; day: number; weekday: number } {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const parts = dtf.formatToParts(utcInstant);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(map.year),
    month0: Number(map.month) - 1,
    day: Number(map.day),
    weekday: weekdayMap[map.weekday] ?? 0,
  };
}
