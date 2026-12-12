/**
 * Pure, timezone-independent time utilities.
 *
 * Everything here works on absolute epoch milliseconds and Gregorian civil
 * dates computed with integer arithmetic. We deliberately never call the
 * local-time methods of `Date` (getFullYear, getHours, toString, ...), so the
 * browser's timezone cannot influence any result.
 *
 * The calendar math is Howard Hinnant's `days_from_civil` / `civil_from_days`
 * algorithms (public domain), extended with helper parsers for UTC input.
 */

export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

/** Floor division that behaves correctly for negative values. */
export function floorDiv(a, b) {
  return Math.floor(a / b);
}

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return MONTH_LENGTHS[month - 1];
}

/**
 * Days since 1970-01-01 for the given proleptic Gregorian civil date.
 * Month is 1..12, day is 1..31.
 */
export function daysFromCivil(year, month, day) {
  const y = year - (month <= 2 ? 1 : 0);
  const era = floorDiv(y, 400);
  const yoe = y - era * 400; // [0, 399]
  const doy = floorDiv(153 * (month + (month > 2 ? -3 : 9)) + 2, 5) + day - 1; // [0, 365]
  const doe = yoe * 365 + floorDiv(yoe, 4) - floorDiv(yoe, 100) + doy; // [0, 146096]
  return era * 146097 + doe - 719468;
}

/** Inverse of {@link daysFromCivil}; returns { year, month, day }. */
export function civilFromDays(z) {
  const shifted = z + 719468;
  const era = floorDiv(shifted, 146097);
  const doe = shifted - era * 146097; // [0, 146096]
  const yoe = floorDiv(
    doe - floorDiv(doe, 1460) + floorDiv(doe, 36524) - floorDiv(doe, 146096),
    365,
  ); // [0, 399]
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + floorDiv(yoe, 4) - floorDiv(yoe, 100)); // [0, 365]
  const mp = floorDiv(5 * doy + 2, 153); // [0, 11]
  const d = doy - floorDiv(153 * mp + 2, 5) + 1; // [1, 31]
  const m = mp + (mp < 10 ? 3 : -9); // [1, 12]
  return { year: y + (m <= 2 ? 1 : 0), month: m, day: d };
}

/** Epoch milliseconds for a civil date/time interpreted as UTC. */
export function epochMsFromParts(
  year,
  month,
  day,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
) {
  return (
    daysFromCivil(year, month, day) * MS_PER_DAY +
    hour * MS_PER_HOUR +
    minute * MS_PER_MINUTE +
    second * MS_PER_SECOND +
    millisecond
  );
}

function pad(value, width = 2) {
  return String(value).padStart(width, '0');
}

/** "YYYY-MM-DD" (years are zero padded to at least four digits). */
export function formatDate({ year, month, day }) {
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** "HH:MM:SS.sss" */
export function formatTimeOfDay({ hour, minute, second, millisecond }) {
  return `${pad(hour)}:${pad(minute)}:${pad(second)}.${pad(millisecond, 3)}`;
}

/** Split a non-negative duration within [0, 24h) into clock parts. */
export function splitTimeOfDay(msIntoDay) {
  let rest = msIntoDay;
  const hour = floorDiv(rest, MS_PER_HOUR);
  rest -= hour * MS_PER_HOUR;
  const minute = floorDiv(rest, MS_PER_MINUTE);
  rest -= minute * MS_PER_MINUTE;
  const second = floorDiv(rest, MS_PER_SECOND);
  rest -= second * MS_PER_SECOND;
  return { hour, minute, second, millisecond: rest };
}

/** Canonical UTC ISO-8601 rendering, e.g. "2024-02-29T11:59:59.999Z". */
export function formatUtcInstant(ms) {
  const days = floorDiv(ms, MS_PER_DAY);
  const rest = ms - days * MS_PER_DAY; // [0, MS_PER_DAY)
  const date = civilFromDays(days);
  return `${formatDate(date)}T${formatTimeOfDay(splitTimeOfDay(rest))}Z`;
}

const ISO_RE =
  /^([+-]?\d{4,6})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Parse a UTC instant from user input. Accepted forms:
 *   - a finite number (epoch milliseconds)
 *   - an integer string (epoch milliseconds)
 *   - "YYYY-MM-DD"
 *   - "YYYY-MM-DDTHH:MM[:SS[.fff]]"   (no zone => interpreted as UTC)
 *   - the same with a trailing "Z", "+HH:MM", "-HHMM", etc.
 *
 * When an explicit numeric offset is supplied the stated wall time is a local
 * wall time at that offset, so the UTC instant is `wall - offset`. This mirrors
 * the ISO-8601 convention and is independent of the host timezone.
 *
 * @returns {number} epoch milliseconds
 */
export function parseUtcInstant(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new Error('时刻必须是有限数字（epoch 毫秒）');
    }
    return Math.trunc(input);
  }
  if (typeof input === 'bigint') {
    return Number(input);
  }
  if (input instanceof Date) {
    const value = input.getTime();
    if (!Number.isFinite(value)) throw new Error('无效的 Date');
    return value;
  }

  const raw = String(input == null ? '' : input).trim();
  if (raw === '') throw new Error('时刻不能为空');

  if (/^[+-]?\d+$/.test(raw)) {
    return Number(raw);
  }

  const match = ISO_RE.exec(raw);
  if (!match) {
    throw new Error(`无法解析世界时时刻：“${raw}”`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] === undefined ? 0 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  const fraction = match[7] === undefined ? 0 : Number((match[7] + '000').slice(0, 3));

  if (month < 1 || month > 12) {
    throw new Error(`月份超出范围：“${raw}”`);
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    throw new Error(`日期超出范围：“${raw}”`);
  }
  if (hour > 23 || minute > 59 || second > 60) {
    throw new Error(`时间超出范围：“${raw}”`);
  }

  const wallMs = epochMsFromParts(year, month, day, hour, minute, second, fraction);

  const zone = match[8];
  if (!zone || zone.toUpperCase() === 'Z') {
    return wallMs;
  }

  const sign = zone[0] === '-' ? -1 : 1;
  const digits = zone.slice(1).replace(':', '');
  const offsetMinutes = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
  return wallMs - offsetMinutes * MS_PER_MINUTE;
}

/** True when the string carries an explicit zone designator. */
export function hasExplicitZone(input) {
  return typeof input === 'string' && /(Z|[+-]\d{2}:?\d{2})\s*$/i.test(input.trim());
}
