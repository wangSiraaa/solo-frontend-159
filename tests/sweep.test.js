import test from 'node:test';
import assert from 'node:assert/strict';

import { epochMsFromParts } from '../src/core/time.js';
import { resolveNightOnTheFly } from '../src/core/night.js';
import { CalendarCache } from '../src/core/calendar-cache.js';
import { SubmissionDesk, RESOLVE_MODES } from '../src/core/desk.js';
import { DEFAULT_STATIONS } from '../src/core/stations.js';

/**
 * This mirrors the browser verifier's core sweep without needing a DOM: 300
 * instants × every built-in station, lazy vs table, plus boundary and New-Year
 * assertions. If the browser verifier ever drifts from this, one of them breaks.
 */
test('300-instant sweep across all stations: lazy == table, boundaries and New Year hold', () => {
  const start = epochMsFromParts(2024, 12, 1, 0, 0);
  const step = 6 * 3600 * 1000;
  const instants = Array.from({ length: 300 }, (_, i) => start + i * step);

  const calendars = new CalendarCache({ maxEntries: 8 });
  const desk = new SubmissionDesk({ calendars });

  let checked = 0;
  let diffs = 0;
  for (const station of DEFAULT_STATIONS) {
    for (const ms of instants) {
      const lazy = resolveNightOnTheFly(ms, station.offsetMinutes, station.id);
      const table = desk.resolveNight(station, ms, RESOLVE_MODES.TABLE);
      if (
        table.nightDate !== lazy.nightDate ||
        table.season !== lazy.season ||
        table.nightNoonUtcMs !== lazy.nightNoonUtcMs ||
        table.localDate !== lazy.localDate ||
        table.localTime !== lazy.localTime
      ) {
        diffs += 1;
      }
      checked += 1;
    }
    // Boundary: the opening noon belongs to the night; one ms earlier does not.
    const sample = resolveNightOnTheFly(
      instants[Math.floor(instants.length / 2)],
      station.offsetMinutes,
      station.id,
    );
    assert.equal(
      resolveNightOnTheFly(sample.nightNoonUtcMs, station.offsetMinutes).nightDate,
      sample.nightDate,
    );
    assert.ok(
      resolveNightOnTheFly(sample.nightNoonUtcMs - 1, station.offsetMinutes).nightDate <
        sample.nightDate,
    );
  }
  assert.equal(diffs, 0, 'lazy and table must agree');
  assert.equal(checked, 300 * DEFAULT_STATIONS.length);

  // New-Year grouping (UTC).
  const before = resolveNightOnTheFly(epochMsFromParts(2024, 12, 31, 23, 30), 0);
  const after = resolveNightOnTheFly(epochMsFromParts(2025, 1, 1, 0, 30), 0);
  assert.equal(before.nightDate, after.nightDate);
  assert.equal(before.season, 2024);
  assert.equal(after.season, 2024);
});
