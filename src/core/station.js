/**
 * Station model.
 *
 * A station has a fixed local offset from UTC (no daylight saving). Offsets
 * may contain halves and quarters of an hour, e.g. "-00:30" and "+00:45".
 *
 * This module is intentionally dependency-free so the station index can render
 * without pulling in the night engine or the calendar math.
 */

/** Allowed fixed offsets from UTC, in signed minutes. */
export const MIN_OFFSET_MINUTES = -14 * 60;
export const MAX_OFFSET_MINUTES = 14 * 60;

const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Parse a station offset into signed integer minutes.
 * Accepts numbers (minutes) or strings such as "+05:45", "-0030",
 * "UTC-00:30", "Z".
 */
export function parseOffset(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw new RangeError('时差必须是整数分钟');
    return checkRange(value);
  }
  const raw = String(value == null ? '' : value).trim();
  if (raw === '') throw new RangeError('时差不能为空');
  if (/^(z|utc|gmt)$/i.test(raw)) return 0;

  const m = /^(?:UTC|GMT)?\s*([+-])?\s*(\d{1,2})(?::?(\d{2}))?$/i.exec(raw);
  if (!m) throw new RangeError(`无法解析时差：“${raw}”`);
  const sign = m[1] === '-' ? -1 : 1;
  const hours = Number(m[2]);
  const minutes = m[3] === undefined ? 0 : Number(m[3]);
  if (minutes > 59) throw new RangeError(`时差分钟超出范围：“${raw}”`);
  return checkRange(sign * (hours * 60 + minutes));
}

function checkRange(minutes) {
  if (minutes < MIN_OFFSET_MINUTES || minutes > MAX_OFFSET_MINUTES) {
    throw new RangeError(`时差超出 [-14:00, +14:00]：${minutes} 分钟`);
  }
  return minutes;
}

/** Render signed minutes as "UTC+05:45" / "UTC-00:30" / "UTC+00:00". */
export function formatOffset(minutes) {
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hh}:${mm}`;
}

/**
 * Create a validated, frozen station.
 * @param {{id: string, name: string, offset: number|string, region?: string}} spec
 */
export function createStation(spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError('台站定义必须是对象');
  const id = String(spec.id == null ? '' : spec.id).trim();
  if (!ID_RE.test(id)) throw new RangeError(`非法台站编号：“${id}”`);
  const name = String(spec.name == null ? '' : spec.name).trim();
  if (name.length === 0) throw new RangeError('台站名称不能为空');
  if (name.length > 80) throw new RangeError('台站名称过长');
  const offsetMinutes =
    spec.offsetMinutes != null ? checkRange(Number(spec.offsetMinutes)) : parseOffset(spec.offset);
  const region = spec.region == null ? '' : String(spec.region).trim().slice(0, 40);
  return Object.freeze({
    id,
    name,
    region,
    offsetMinutes,
    offsetLabel: formatOffset(offsetMinutes),
  });
}
