/**
 * Per-station, per-season calendar of noon boundaries.
 *
 * A "season" is the Gregorian year of the night date. For one station we
 * precompute, for every night day of that season, the formatted night date,
 * its season, and the UTC instant of the opening local noon. Dense submission
 * bursts then resolve a night with a single array index instead of redoing the
 * civil-date conversion and string formatting for every note.
 *
 * Table contents are computed through the very same helpers as the lazy path
 * (see `resolveNightOnTheFly`), so the two modes can never disagree.
 */

import { MS_PER_DAY, daysFromCivil } from './time.js';
import { NOON_OFFSET_MS, validateOffsetMinutes } from './night.js';

const DAYS_BEFORE_MONTH = [0, 0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

function monthFromDayOfYear(dayOfYear, leap) {
  for (let month = 12; month >= 1; month -= 1) {
    const start = DAYS_BEFORE_MONTH[month] + (leap && month > 2 ? 1 : 0);
    if (dayOfYear > start) return month;
  }
  return 1;
}

export class SeasonCalendar {
  /**
   * @param {string} stationId
   * @param {number} offsetMinutes
   * @param {number} season Gregorian year of the night dates
   */
  constructor(stationId, offsetMinutes, season) {
    validateOffsetMinutes(offsetMinutes);
    this.stationId = String(stationId);
    this.offsetMinutes = offsetMinutes;
    this.season = season;
    this.startDayIndex = daysFromCivil(season, 1, 1);
    this.endDayIndex = daysFromCivil(season, 12, 31);
    this.count = this.endDayIndex - this.startDayIndex + 1;

    // Precomputed payload, indexed by (dayIndex - startDayIndex).
    this.nightDates = new Array(this.count);
    this.noonUtcMs = new Float64Array(this.count);

    const noonOffsetUtc = NOON_OFFSET_MS - offsetMinutes * 60000;
    for (let i = 0; i < this.count; i += 1) {
      const dayIndex = this.startDayIndex + i;
      // Local noon at (dayIndex, 12:00) expressed in UTC is dayIndex*DAY + NOON - offset.
      this.noonUtcMs[i] = dayIndex * MS_PER_DAY + noonOffsetUtc;
      this.nightDates[i] = this._format(dayIndex);
    }
  }

  _format(dayIndex) {
    // Fast date formatter for a day known to lie inside `this.season`.
    const dayOfYear = dayIndex - this.startDayIndex; // 0-based
    const leap = (this.season % 4 === 0 && this.season % 100 !== 0) || this.season % 400 === 0;
    const month = monthFromDayOfYear(dayOfYear + 1, leap);
    const monthStart = DAYS_BEFORE_MONTH[month] + (leap && month > 2 ? 1 : 0);
    const day = dayOfYear + 1 - monthStart;
    return `${this.season}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /**
   * Look up the precomputed calendar row for a night day index.
   * @returns {{nightDate:string, season:number, noonUtcMs:number}|null}
   */
  rowForDayIndex(dayIndex) {
    if (dayIndex < this.startDayIndex || dayIndex > this.endDayIndex) return null;
    const i = dayIndex - this.startDayIndex;
    return {
      nightDate: this.nightDates[i],
      season: this.season,
      noonUtcMs: this.noonUtcMs[i],
    };
  }

  /** Approximate retained size in bytes, used by the memory verifier. */
  get approxBytes() {
    return this.nightDates.reduce((sum, s) => sum + 2 * s.length + 16, 0) + this.noonUtcMs.byteLength;
  }
}
