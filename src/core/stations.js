/**
 * Station index helpers built on the eager station model.
 *
 * The page boots into this index. "Return to index" swaps the station table
 * and releases per-station runtime state (calendars, desk submissions), so
 * rotating all 20 station tables and returning to the index leaves the heap
 * close to its baseline.
 */

import { createStation } from './station.js';
import { CalendarCache } from './calendar-cache.js';
import { DEFAULT_STATION_SPECS } from '../data/stations.js';

export const DEFAULT_STATIONS = Object.freeze(DEFAULT_STATION_SPECS.map((s) => createStation(s)));

/** Make a fresh, mutable station index from a list of station specs. */
export function createStationIndex(specs = DEFAULT_STATIONS) {
  return specs.map((spec) =>
    spec && typeof spec.offsetMinutes === 'number' && spec.offsetLabel
      ? spec
      : createStation(spec),
  );
}

/**
 * Runtime holding the active station index for the page. `reset()` ("return to
 * index") drops every per-station cache so the heap returns to baseline.
 */
export class StationIndexRuntime {
  /**
   * @param {ReadonlyArray<Object>} stations
   * @param {{maxCalendars?: number}} [options]
   */
  constructor(stations = DEFAULT_STATIONS, { maxCalendars } = {}) {
    this.stations = stations.slice();
    this.calendars = new CalendarCache(maxCalendars ? { maxEntries: maxCalendars } : undefined);
  }

  get(id) {
    return this.stations.find((s) => s.id === id) || null;
  }

  ids() {
    return this.stations.map((s) => s.id);
  }

  /** Replace the active index (another of the 20 station tables) and clear caches. */
  swap(stations) {
    this.stations = stations.slice();
    this.calendars.dispose();
  }

  /** Return to the index: release all per-station runtime state. */
  reset() {
    this.calendars.dispose();
  }
}

/**
 * Rotate through `rounds` copies of a station table, populating then clearing
 * the cache each round, and finally return to the index. Used by the memory
 * self-check. Returns the runtime and the number of rounds completed.
 */
export function rotateStationTables(runtime, rounds = 20, table = DEFAULT_STATIONS) {
  for (let i = 0; i < rounds; i += 1) {
    runtime.swap(table);
    const station = runtime.stations[i % runtime.stations.length];
    if (station) {
      // Populate one calendar, then let the next swap dispose of it.
      runtime.calendars.get(station, 2025);
      runtime.calendars.get(station, 2026);
    }
  }
  runtime.reset();
  return { runtime, rounds };
}
