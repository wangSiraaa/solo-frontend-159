import test from 'node:test';
import assert from 'node:assert/strict';

import { epochMsFromParts } from '../src/core/time.js';
import { createStation, parseOffset, formatOffset } from '../src/core/station.js';
import { CalendarCache } from '../src/core/calendar-cache.js';
import { SubmissionDesk, RESOLVE_MODES } from '../src/core/desk.js';
import {
  DEFAULT_STATIONS,
  StationIndexRuntime,
  rotateStationTables,
} from '../src/core/stations.js';

const utc = (y, mo, d, h = 0, mi = 0, s = 0) => epochMsFromParts(y, mo, d, h, mi, s);
const st = (id, offset) => createStation({ id, name: `台-${id}`, offset });

test('offset parsing accepts halves and quarters, both signs', () => {
  assert.equal(parseOffset('-00:30'), -30);
  assert.equal(parseOffset('+00:45'), 45);
  assert.equal(parseOffset('+05:45'), 345);
  assert.equal(parseOffset('-0930'), -570);
  assert.equal(parseOffset('Z'), 0);
  assert.equal(parseOffset(90), 90);
  assert.equal(formatOffset(-30), 'UTC-00:30');
  assert.equal(formatOffset(345), 'UTC+05:45');
  assert.throws(() => parseOffset('+15:00'));
  assert.throws(() => parseOffset('+05:75'));
});

test('lazy and table modes agree for a 300-instant grid across all stations', () => {
  // 300 UTC instants spanning leap day, seasons, and odd offsets.
  const start = utc(2024, 2, 27, 0);
  const stepMs = 6 * 3600 * 1000; // every 6h -> 300 * 6h = 75 days
  const instants = Array.from({ length: 300 }, (_, i) => start + i * stepMs);

  const calendars = new CalendarCache({ maxEntries: 8 });
  const lazyDesk = new SubmissionDesk();
  const tableDesk = new SubmissionDesk({ calendars });

  for (const station of DEFAULT_STATIONS) {
    for (const instantMs of instants) {
      const lazy = lazyDesk.resolveNight(station, instantMs, RESOLVE_MODES.LAZY);
      const table = tableDesk.resolveNight(station, instantMs, RESOLVE_MODES.TABLE);
      assert.equal(table.nightDate, lazy.nightDate, `${station.id} ${instantMs}`);
      assert.equal(table.season, lazy.season);
      assert.equal(table.nightDayIndex, lazy.nightDayIndex);
      assert.equal(table.nightNoonUtcMs, lazy.nightNoonUtcMs);
      assert.equal(table.localDate, lazy.localDate);
      assert.equal(table.localTime, lazy.localTime);
      assert.equal(lazy.source, 'lazy');
      assert.equal(table.source, 'table');
    }
  }
  // The cache should have built at most maxEntries tables at any time.
  assert.ok(calendars.size <= 8);
  assert.ok(tableDesk.stats.tableLookups === DEFAULT_STATIONS.length * instants.length);
});

test('per-station closing is independent: same night at another station stays open', () => {
  const desk = new SubmissionDesk();
  const a = st('station-a', '+00:00');
  const b = st('station-b', '+00:00');
  const t = utc(2025, 3, 10, 20);

  const r1 = desk.submit({ station: a, instantMs: t, title: 'a1' });
  assert.equal(r1.ok, true);
  assert.equal(r1.record.nightDate, '2025-03-10');

  assert.equal(desk.closeNight('station-a', '2025-03-10'), true);
  assert.equal(desk.closeNight('station-a', '2025-03-10'), false); // idempotent

  // Same station/night rejected.
  const r2 = desk.submit({ station: a, instantMs: t, title: 'a2' });
  assert.equal(r2.ok, false);

  // Different station, same night still accepted.
  const r3 = desk.submit({ station: b, instantMs: t, title: 'b1' });
  assert.equal(r3.ok, true);
  assert.equal(r3.record.issue, 'station-b/2025-03-10');

  // A different night at the closed station is open.
  const r4 = desk.submit({ station: a, instantMs: t + 86_400_000, title: 'a-next' });
  assert.equal(r4.ok, true);
});

test('accepted notes keep their station snapshot even if the station offset later changes', () => {
  const desk = new SubmissionDesk();
  const original = st('moving', '+02:00');
  const t = utc(2024, 6, 1, 20);
  const res = desk.submit({ station: original, instantMs: t });
  assert.equal(res.ok, true);
  const recordedOffset = res.record.station.offsetMinutes;
  const recordedNight = res.record.nightDate;

  // Simulate the station table later changing the same station's offset.
  const changed = st('moving', '-04:00');
  // Editing history is impossible: the frozen record is unchanged.
  assert.equal(res.record.station.offsetMinutes, recordedOffset);
  assert.equal(res.record.nightDate, recordedNight);
  // And the new offset would produce a different nighttime only if it moved
  // the noon boundary — but history stays pinned.
  assert.equal(desk.submissions[0].station.offsetMinutes, 120);
  assert.ok(changed.offsetMinutes === -240);
});

test('records and their station/night snapshots are frozen', () => {
  const desk = new SubmissionDesk();
  const res = desk.submit({ station: DEFAULT_STATIONS[0], instantMs: utc(2024, 5, 1, 20) });
  assert.ok(Object.isFrozen(res.record));
  assert.ok(Object.isFrozen(res.record.night));
  assert.ok(Object.isFrozen(res.record.station));
  assert.throws(() => {
    'use strict';
    res.record.station.offsetMinutes = 0;
  });
});

test('season closing closes submitted nights of that season only', () => {
  const desk = new SubmissionDesk();
  const s = st('s', '+00:00');
  desk.submit({ station: s, instantMs: utc(2024, 12, 31, 23) }); // season 2024
  desk.submit({ station: s, instantMs: utc(2025, 1, 2, 13) }); // season 2025
  const closed = desk.closeSeason('s', 2024);
  assert.equal(closed, 1);
  assert.equal(desk.isClosed('s', '2024-12-31'), true);
  assert.equal(desk.isClosed('s', '2025-01-02'), false);
});

test('close deadlines do not touch already-accepted notes', () => {
  const desk = new SubmissionDesk();
  const s = st('s', '+00:00');
  const r = desk.submit({ station: s, instantMs: utc(2024, 7, 1, 20), title: 'kept' });
  desk.closeNight('s', r.record.nightDate);
  assert.equal(desk.submissions.length, 1);
  assert.equal(desk.notesFor('s', r.record.nightDate).length, 1);
  assert.equal(desk.submissions[0].title, 'kept');
});

test('new seasons add new calendars; the cache stays bounded', () => {
  const calendars = new CalendarCache({ maxEntries: 3 });
  const desk = new SubmissionDesk({ calendars });
  const s = st('s', '+00:00');
  for (const year of [2021, 2022, 2023, 2024, 2025]) {
    desk.submit({ station: s, instantMs: utc(year, 6, 1, 20), mode: RESOLVE_MODES.TABLE });
    assert.ok(calendars.size <= 3, `cache bounded after ${year}`);
  }
  assert.ok(calendars.evictions > 0);
});

test('StationIndexRuntime rotates 20 tables and returns to a small footprint', () => {
  const runtime = new StationIndexRuntime(DEFAULT_STATIONS, { maxCalendars: 6 });
  const { rounds } = rotateStationTables(runtime, 20, DEFAULT_STATIONS);
  assert.equal(rounds, 20);
  assert.equal(runtime.calendars.size, 0);
  // After reset the runtime's calendar cache must be empty (no resident tables).
  assert.equal(runtime.calendars.getApproxBytes(), 0);
});
