/**
 * Night-number engine.
 *
 * Rule (from the astronomy club's editorial handbook):
 *   The night number is the Gregorian calendar date of the most recent local
 *   noon. A night "turns over" at exactly 12:00:00.000 local station time,
 *   and the exact noon instant already belongs to the *new* night. Because a
 *   night therefore runs from local noon to the following local noon, the two
 *   notes written either side of New Year's midnight share one night number
 *   (and one observing season) instead of being split.
 *
 * All arithmetic is done on absolute epoch milliseconds plus a fixed station
 * UTC offset in minutes. The host/browser timezone is never consulted, so the
 * result is identical in every timezone.
 */

import {
  MS_PER_DAY,
  MS_PER_MINUTE,
  civilFromDays,
  floorDiv,
  formatDate,
  formatTimeOfDay,
  splitTimeOfDay,
} from './time.js';
import { MIN_OFFSET_MINUTES, MAX_OFFSET_MINUTES } from './station.js';

export const NOON_OFFSET_MS = MS_PER_DAY / 2;
export { MIN_OFFSET_MINUTES, MAX_OFFSET_MINUTES };

/**
 * The "night day index" is the epoch-day number of the just-passed local
 * noon's civil date. Pure O(1) arithmetic.
 */
export function nightDayIndexForInstant(instantMs, offsetMinutes) {
  const localMs = instantMs + offsetMinutes * MS_PER_MINUTE;
  return floorDiv(localMs - NOON_OFFSET_MS, MS_PER_DAY);
}

/** UTC epoch ms of the local noon that starts the night containing `dayIndex`. */
export function nightNoonUtcMs(dayIndex, offsetMinutes) {
  return dayIndex * MS_PER_DAY + NOON_OFFSET_MS - offsetMinutes * MS_PER_MINUTE;
}

/** The observing season of a night is the Gregorian year of its night date. */
export function seasonOfNightDayIndex(dayIndex) {
  return civilFromDays(dayIndex).year;
}

export function validateOffsetMinutes(offsetMinutes) {
  if (!Number.isInteger(offsetMinutes)) {
    throw new RangeError('台站时差必须是整数分钟');
  }
  if (offsetMinutes < MIN_OFFSET_MINUTES || offsetMinutes > MAX_OFFSET_MINUTES) {
    throw new RangeError(`台站时差超出 [-14:00, +14:00]：${offsetMinutes} 分钟`);
  }
  return offsetMinutes;
}

function localParts(localMs) {
  const day = floorDiv(localMs, MS_PER_DAY);
  return { date: civilFromDays(day), ...splitTimeOfDay(localMs - day * MS_PER_DAY) };
}

/**
 * Build the full resolution record from an already-known night day index.
 * Both the lazy and the table resolver funnel through here so their outputs
 * are byte-for-byte identical.
 *
 * @param {number} instantMs
 * @param {number} offsetMinutes
 * @param {number} dayIndex       epoch day of the just-passed local noon
 * @param {'lazy'|'table'} source
 * @param {string|null} stationId
 * @param {{nightDate: string, season: number, noonUtcMs: number}} [precomputed]
 *        Calendar values already looked up from a season table. When present
 *        the expensive civil-date conversion and string formatting are skipped,
 *        which is what makes the table path cheaper for dense submissions.
 * @returns {NightInfo}
 */
export function buildNightInfo(
  instantMs,
  offsetMinutes,
  dayIndex,
  source,
  stationId,
  precomputed,
) {
  let nightDate;
  let season;
  let noonMs;
  if (precomputed) {
    nightDate = precomputed.nightDate;
    season = precomputed.season;
    noonMs = precomputed.noonUtcMs;
  } else {
    const civil = civilFromDays(dayIndex);
    nightDate = formatDate(civil);
    season = civil.year;
    noonMs = nightNoonUtcMs(dayIndex, offsetMinutes);
  }
  const local = localParts(instantMs + offsetMinutes * MS_PER_MINUTE);

  return {
    stationId: stationId == null ? null : String(stationId),
    offsetMinutes,
    instantMs,
    nightDayIndex: dayIndex,
    nightDate,
    season,
    nightNoonUtcMs: noonMs,
    nextNightNoonUtcMs: noonMs + MS_PER_DAY,
    elapsedIntoNightMs: instantMs - noonMs,
    localDate: formatDate(local.date),
    localTime: formatTimeOfDay(local),
    source,
  };
}

/**
 * Resolve an instant for a station by direct arithmetic (no calendar table).
 *
 * @param {number} instantMs absolute UTC epoch milliseconds
 * @param {number} offsetMinutes fixed station offset from UTC, in minutes
 * @param {string} [stationId]
 * @returns {NightInfo}
 */
export function resolveNightOnTheFly(instantMs, offsetMinutes, stationId) {
  if (!Number.isFinite(instantMs)) {
    throw new TypeError('instantMs 必须是有限数字');
  }
  validateOffsetMinutes(offsetMinutes);
  const dayIndex = nightDayIndexForInstant(instantMs, offsetMinutes);
  return buildNightInfo(instantMs, offsetMinutes, dayIndex, 'lazy', stationId);
}

/**
 * @typedef {Object} NightInfo
 * @property {string|null} stationId
 * @property {number} offsetMinutes
 * @property {number} instantMs
 * @property {number} nightDayIndex
 * @property {string} nightDate        "YYYY-MM-DD"
 * @property {number} season           Gregorian year of the night date
 * @property {number} nightNoonUtcMs   UTC ms of the noon that opened the night
 * @property {number} nextNightNoonUtcMs
 * @property {number} elapsedIntoNightMs
 * @property {string} localDate
 * @property {string} localTime
 * @property {'lazy'|'table'} source
 */
