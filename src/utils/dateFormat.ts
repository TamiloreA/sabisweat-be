/**
 * Cached Intl.DateTimeFormat utilities.
 *
 * Creating a new `Intl.DateTimeFormat` allocates ~35-40 KB of native C++ ICU
 * memory outside V8's JavaScript heap. Allocating formatters inside hot loops
 * (challenge leaderboards, 60-second notification cron scans, club leaderboards)
 * causes rapid native RSS growth that V8 GC does not reclaim aggressively.
 *
 * Caching formatters per timezone in bounded Maps reduces thousands of native
 * ICU allocations to a handful of reused instances for the lifetime of the process.
 */

const MAX_CACHE_ENTRIES = 256;

const dateFormatCache = new Map<string, Intl.DateTimeFormat>();
const yearMonthFormatCache = new Map<string, Intl.DateTimeFormat>();
const dateTimePartsFormatCache = new Map<string, Intl.DateTimeFormat>();
const validTimeZoneCache = new Map<string, boolean>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

function getCachedDateFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateFormatCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    setBounded(dateFormatCache, timeZone, formatter);
  }
  return formatter;
}

function getCachedYearMonthFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = yearMonthFormatCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
    });
    setBounded(yearMonthFormatCache, timeZone, formatter);
  }
  return formatter;
}

function getCachedDateTimePartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dateTimePartsFormatCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    setBounded(dateTimePartsFormatCache, timeZone, formatter);
  }
  return formatter;
}

export function isValidIanaTimeZone(tz?: string | null): tz is string {
  if (!tz || typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed) return false;

  const cached = validTimeZoneCache.get(trimmed);
  if (cached !== undefined) {
    return cached;
  }

  try {
    getCachedDateFormatter(trimmed);
    setBounded(validTimeZoneCache, trimmed, true);
    return true;
  } catch {
    setBounded(validTimeZoneCache, trimmed, false);
    return false;
  }
}

/**
 * Formats a Date or ISO string as `YYYY-MM-DD` in the given IANA timezone.
 */
export function formatDateInTimeZone(
  dateInput: string | Date,
  timeZone: string = 'Africa/Lagos'
): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  try {
    return getCachedDateFormatter(timeZone).format(d);
  } catch {
    return d.toISOString().split('T')[0];
  }
}

/**
 * Formats a Date or ISO string as `YYYY-MM` in the given IANA timezone.
 */
export function formatYearMonthInTimeZone(
  dateInput: string | Date,
  timeZone: string = 'Africa/Lagos'
): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  try {
    return getCachedYearMonthFormatter(timeZone).format(d).slice(0, 7);
  } catch {
    return d.toISOString().slice(0, 7);
  }
}

export interface ZonedDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateStr: string;
}

/**
 * Extracts local year, month, day, hour, minute, and `YYYY-MM-DD` in the given IANA timezone.
 */
export function getDateTimePartsInTimeZone(
  date: Date = new Date(),
  timeZone: string = 'Africa/Lagos'
): ZonedDateTimeParts {
  try {
    const parts = getCachedDateTimePartsFormatter(timeZone).formatToParts(date);
    const getPart = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const year = Number(getPart('year'));
    const month = Number(getPart('month'));
    const day = Number(getPart('day'));
    const rawHour = Number(getPart('hour'));
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(getPart('minute'));
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { year, month, day, hour, minute, dateStr };
  } catch {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const hour = date.getUTCHours();
    const minute = date.getUTCMinutes();
    const dateStr = date.toISOString().slice(0, 10);
    return { year, month, day, hour, minute, dateStr };
  }
}
