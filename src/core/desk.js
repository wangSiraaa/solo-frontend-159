/**
 * Editorial submission desk.
 *
 * Responsibilities:
 *   - Resolve each note's night number at submission time, in either of two
 *     supported modes:
 *       * "lazy": convert the note's instant on the spot (no resident
 *         calendar; pays the civil-date arithmetic on every submission).
 *       * "table": consult a per-station, per-season precomputed calendar of
 *         noon boundaries (cheaper for dense bursts; one extra calendar is
 *         built each time a new season is first seen).
 *   - Enforce per-(station, night) editorial deadlines. Closing one station's
 *     night does NOT close the same night at any other station.
 *   - Keep accepted notes immutable: each record snapshots the station (id,
 *     name, offset) and the resolved night as they were at submission. Later
 *     changes to a station's offset or table cache never rewrite history.
 *
 * The desk is UI-agnostic. The browser page wires it to DOM controls.
 */

import {
  buildNightInfo,
  nightDayIndexForInstant,
  resolveNightOnTheFly,
} from './night.js';
import { MS_PER_DAY, civilFromDays } from './time.js';

export const RESOLVE_MODES = Object.freeze({ LAZY: 'lazy', TABLE: 'table' });

function submissionKey(stationId, nightDate) {
  return `${stationId} ${nightDate}`;
}

function freezeNight(info) {
  return Object.freeze({ ...info });
}

function freezeStation(station) {
  return Object.freeze({
    id: station.id,
    name: station.name,
    region: station.region,
    offsetMinutes: station.offsetMinutes,
    offsetLabel: station.offsetLabel,
  });
}

export class SubmissionDesk {
  /**
   * @param {{calendars?: import('./calendar-cache.js').CalendarCache}} [options]
   */
  constructor({ calendars = null } = {}) {
    this.calendars = calendars;
    /** @type {Array<SubmissionRecord>} accepted notes, in submission order */
    this.submissions = [];
    /** @type {Set<string>} closed (station, night) keys */
    this._closed = new Set();
    this._seq = 0;
    this._stats = { resolved: 0, rejected: 0, tableLookups: 0, lazyLookups: 0 };
  }

  /**
   * Resolve a night for a station, choosing lazy arithmetic or a precomputed
   * season table. Both paths share `buildNightInfo`, so the values are
   * identical; only the `source` field differs.
   *
   * @param {{id:string, offsetMinutes:number}} station
   * @param {number} instantMs
   * @param {'lazy'|'table'} mode
   */
  resolveNight(station, instantMs, mode = RESOLVE_MODES.LAZY) {
    if (mode !== RESOLVE_MODES.TABLE) {
      this._stats.lazyLookups += 1;
      return resolveNightOnTheFly(instantMs, station.offsetMinutes, station.id);
    }
    if (!this.calendars) {
      throw new Error('表模式需要日历缓存');
    }
    const dayIndex = nightDayIndexForInstant(instantMs, station.offsetMinutes);
    // The season (Gregorian year of the night date) is offset-independent.
    // Resolve it, preferring a live calendar range over a fresh conversion.
    const season = this.calendars.seasonForDayIndex(dayIndex) ?? civilFromDays(dayIndex).year;
    const calendar = this.calendars.get(station, season);
    const row = calendar.rowForDayIndex(dayIndex);
    this._stats.tableLookups += 1;
    if (!row) {
      // Should not happen (season derived from same dayIndex), but stay safe.
      return resolveNightOnTheFly(instantMs, station.offsetMinutes, station.id);
    }
    return buildNightInfo(
      instantMs,
      station.offsetMinutes,
      dayIndex,
      'table',
      station.id,
      row,
    );
  }

  /** True if this (station, night) is already closed. */
  isClosed(stationId, nightDate) {
    return this._closed.has(submissionKey(stationId, nightDate));
  }

  /** True if this (station, night) is open for submissions. */
  isOpen(stationId, nightDate) {
    return !this.isClosed(stationId, nightDate);
  }

  /**
   * Submit a note. Returns `{ ok, record?, night?, error? }`.
   *
   * @param {{
   *   id?: string,
   *   station: {id:string, name?:string, offsetMinutes:number, offsetLabel?:string, region?:string},
   *   instantMs: number,
   *   title?: string,
   *   author?: string,
   *   submittedAtUtcMs?: number,
   *   mode?: 'lazy'|'table',
   * }} note
   */
  submit(note) {
    if (!note || !note.station) {
      return { ok: false, error: '缺少台站' };
    }
    if (!Number.isFinite(note.instantMs)) {
      return { ok: false, error: '时刻无效' };
    }
    const mode = note.mode === RESOLVE_MODES.TABLE ? RESOLVE_MODES.TABLE : RESOLVE_MODES.LAZY;
    let night;
    try {
      night = this.resolveNight(note.station, note.instantMs, mode);
    } catch (error) {
      return { ok: false, error: error.message };
    }

    if (this.isClosed(night.stationId, night.nightDate)) {
      this._stats.rejected += 1;
      return {
        ok: false,
        error: `该站该夜已截稿：${night.stationId} ${night.nightDate}`,
        night,
      };
    }

    this._seq += 1;
    this._stats.resolved += 1;
    const record = Object.freeze({
      seq: this._seq,
      id: note.id == null ? `note-${this._seq}` : String(note.id),
      title: note.title == null ? '' : String(note.title).slice(0, 200),
      author: note.author == null ? '' : String(note.author).slice(0, 80),
      submittedAtUtcMs: note.submittedAtUtcMs == null ? Date.now() : note.submittedAtUtcMs,
      station: freezeStation(note.station),
      night: freezeNight(night),
      // Convenience top-level copies for filtering/sorting.
      stationId: note.station.id,
      nightDate: night.nightDate,
      season: night.season,
      issue: `${night.stationId}/${night.nightDate}`,
      mode,
    });
    this.submissions.push(record);
    return { ok: true, record, night };
  }

  /**
   * Close the deadline for a single (station, night). Independent per station.
   * Existing accepted notes are untouched.
   * @returns {boolean} whether the key was newly closed
   */
  closeNight(stationId, nightDate) {
    const key = submissionKey(stationId, nightDate);
    if (this._closed.has(key)) return false;
    this._closed.add(key);
    return true;
  }

  /** Re-open a (station, night) deadline. */
  reopenNight(stationId, nightDate) {
    return this._closed.delete(submissionKey(stationId, nightDate));
  }

  /**
   * Close every date of `season` for one station. Dates already recorded as
   * submissions for that station/season are closed; explicitly closed keys of
   * that season are left as-is.
   * @returns {number} newly closed count
   */
  closeSeason(stationId, season) {
    let count = 0;
    for (const record of this.submissions) {
      if (record.stationId !== stationId || record.season !== season) continue;
      const key = submissionKey(stationId, record.nightDate);
      if (this._closed.has(key)) continue;
      this._closed.add(key);
      count += 1;
    }
    return count;
  }

  /** All accepted notes for a (station, night). */
  notesFor(stationId, nightDate) {
    return this.submissions.filter(
      (r) => r.stationId === stationId && r.nightDate === nightDate,
    );
  }

  /** All accepted notes for a station. */
  notesForStation(stationId) {
    return this.submissions.filter((r) => r.stationId === stationId);
  }

  /** All accepted notes whose night falls in a season. */
  notesForSeason(season) {
    return this.submissions.filter((r) => r.season === season);
  }

  /** Distinct issue labels ("station/night") in submission order. */
  issues() {
    const seen = new Set();
    const out = [];
    for (const r of this.submissions) {
      const key = submissionKey(r.stationId, r.nightDate);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        issue: r.issue,
        stationId: r.stationId,
        nightDate: r.nightDate,
        season: r.season,
      });
    }
    return out;
  }

  get closedKeys() {
    return Array.from(this._closed);
  }

  get stats() {
    return { ...this._stats, accepted: this.submissions.length, closed: this._closed.size };
  }

  /** Reset submissions and closures (used when swapping the station index). */
  reset() {
    this.submissions = [];
    this._closed.clear();
    this._seq = 0;
    this._stats = { resolved: 0, rejected: 0, tableLookups: 0, lazyLookups: 0 };
  }
}

/**
 * @typedef {Object} SubmissionRecord
 * @property {number} seq
 * @property {string} id
 * @property {string} title
 * @property {string} author
 * @property {number} submittedAtUtcMs
 * @property {Readonly<{id:string,name:string,region:string,offsetMinutes:number,offsetLabel:string}>} station
 * @property {Readonly<import('./night.js').NightInfo>} night
 * @property {string} stationId
 * @property {string} nightDate
 * @property {number} season
 * @property {string} issue
 * @property {'lazy'|'table'} mode
 */
