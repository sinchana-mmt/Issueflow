/**
 * Calendar maths in the organisation's timezone (AppSetting.timezone).
 *
 * Dates are stored as UTC instants. "Which day was this reported on" and
 * "show me issues reported on 5 Dec" must be answered in the organisation's
 * timezone, not UTC: an issue reported at 01:00 IST on 5 Dec is 19:30 UTC on
 * 4 Dec. These helpers convert between the two without any date library.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

type WallTime = { year: string; month: string; day: string; hour: string; minute: string; second: string };

function wallTime(date: Date, timeZone: string): WallTime {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(date).map((part) => [part.type, part.value]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
}

/** Milliseconds the timezone is ahead of UTC at this instant (IST: +19 800 000). */
export function zoneOffsetMs(date: Date, timeZone: string) {
  const wall = wallTime(date, timeZone);
  const asUtc = Date.UTC(Number(wall.year), Number(wall.month) - 1, Number(wall.day), Number(wall.hour), Number(wall.minute), Number(wall.second));
  return asUtc - (date.getTime() - date.getUTCMilliseconds());
}

/** The instant at which the wall clock in `timeZone` shows this date and time. */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // Two passes settle the offset across DST changes.
  let instant = guess - zoneOffsetMs(new Date(guess), timeZone);
  instant = guess - zoneOffsetMs(new Date(instant), timeZone);
  return new Date(instant);
}

function isoParts(isoDate: string) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return { year, month, day };
}

/** First instant of the calendar day `YYYY-MM-DD` in the timezone. */
export function dayStartInZone(isoDate: string, timeZone: string) {
  const { year, month, day } = isoParts(isoDate);
  return zonedTime(year, month, day, 0, 0, timeZone);
}

/** Last millisecond of the calendar day `YYYY-MM-DD` in the timezone. */
export function dayEndInZone(isoDate: string, timeZone: string) {
  const { year, month, day } = isoParts(isoDate);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return new Date(zonedTime(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0, timeZone).getTime() - 1);
}

function asDate(value: Date | string) {
  return value instanceof Date ? value : new Date(value);
}

/** `YYYY-MM-DD` as seen in the timezone. */
export function localDate(value: Date | string, timeZone: string) {
  const wall = wallTime(asDate(value), timeZone);
  return `${wall.year}-${wall.month}-${wall.day}`;
}

/** `YYYY-MM` as seen in the timezone, for monthly report buckets. */
export function localMonth(value: Date | string, timeZone: string) {
  return localDate(value, timeZone).slice(0, 7);
}

/** `YYYY-MM-DD HH:mm` as seen in the timezone. */
export function localDateTime(value: Date | string, timeZone: string) {
  const wall = wallTime(asDate(value), timeZone);
  return `${wall.year}-${wall.month}-${wall.day} ${wall.hour}:${wall.minute}`;
}

/** Value for an `<input type="datetime-local">`: `YYYY-MM-DDTHH:mm` in the timezone. */
export function dateTimeInputValue(value: Date | string, timeZone: string) {
  return localDateTime(value, timeZone).replace(" ", "T");
}

/**
 * Reads a date-time sent by a form. `YYYY-MM-DDTHH:mm` (no offset, from a
 * datetime-local input) is wall time in the timezone; a full ISO string with Z
 * or an offset is taken as is. Returns null if it cannot be read.
 */
export function parseDateTimeInZone(value: string, timeZone: string) {
  const local = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/);
  if (local) {
    const [year, month, day, hour, minute] = local.slice(1).map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const date = zonedTime(year, month, day, hour, minute, timeZone);
    return localDate(date, timeZone) === `${local[1]}-${local[2]}-${local[3]}` ? date : null;
  }
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function isValidTimeZone(timeZone: string) {
  try {
    formatter(timeZone).format(new Date());
    return true;
  } catch {
    return false;
  }
}
