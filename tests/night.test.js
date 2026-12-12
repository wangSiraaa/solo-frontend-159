import test from 'node:test';
import assert from 'node:assert/strict';

import {
  daysFromCivil,
  civilFromDays,
  epochMsFromParts,
  formatUtcInstant,
  isLeapYear,
  parseUtcInstant,
} from '../src/core/time.js';
import {
  resolveNightOnTheFly,
  nightNoonUtcMs,
} from '../src/core/night.js';

const utc = (y, mo, d, h = 0, mi = 0, s = 0, ms = 0) =>
  epochMsFromParts(y, mo, d, h, mi, s, ms);

test('calendar round-trips across leap centuries and negative years', () => {
  for (const [y, m, d] of [
    [1970, 1, 1],
    [2000, 2, 29],
    [1900, 3, 1],
    [2024, 2, 29],
    [2023, 12, 31],
    [2100, 2, 28],
    [1600, 2, 29],
    [1, 1, 1],
    [-1, 12, 31],
  ]) {
    const z = daysFromCivil(y, m, d);
    const back = civilFromDays(z);
    assert.deepEqual(back, { year: y, month: m, day: d }, `${y}-${m}-${d}`);
  }
});

test('leap year rule', () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(2023), false);
});

test('UTC formatting is independent of anything but the instant', () => {
  assert.equal(formatUtcInstant(utc(2024, 2, 29, 11, 59, 59, 999)), '2024-02-29T11:59:59.999Z');
  assert.equal(formatUtcInstant(utc(2025, 1, 1, 0, 0, 0, 0)), '2025-01-01T00:00:00.000Z');
});

test('parseUtcInstant accepts epoch ms, integers, ISO and explicit zones', () => {
  assert.equal(parseUtcInstant(1699999999999), 1699999999999);
  assert.equal(parseUtcInstant('1699999999999'), 1699999999999);
  assert.equal(parseUtcInstant('2024-02-29T12:00:00Z'), utc(2024, 2, 29, 12));
  assert.equal(parseUtcInstant('2024-02-29 12:00'), utc(2024, 2, 29, 12));
  // Explicit +05:45 means the wall time is local at +05:45.
  assert.equal(parseUtcInstant('2024-02-29T17:45:00+05:45'), utc(2024, 2, 29, 12));
  assert.equal(parseUtcInstant('2024-02-29T23:30:00-00:30'), utc(2024, 3, 1, 0, 0));
});

test('exact local noon belongs to the new night; one ms earlier is the old night', () => {
  const noon = utc(2024, 6, 15, 12);
  assert.equal(resolveNightOnTheFly(noon, 0).nightDate, '2024-06-15');
  assert.equal(resolveNightOnTheFly(noon - 1, 0).nightDate, '2024-06-14');
  assert.equal(resolveNightOnTheFly(noon, 0).elapsedIntoNightMs, 0);
});

test('a night runs noon-to-noon, so both sides of New Year midnight share a night', () => {
  // UTC station: 2024-12-31 23:30 and 2025-01-01 00:30 are both before the
  // noon of 2025-01-01, hence both belong to the night dated 2024-12-31.
  const before = resolveNightOnTheFly(utc(2024, 12, 31, 23, 30), 0);
  const after = resolveNightOnTheFly(utc(2025, 1, 1, 0, 30), 0);
  assert.equal(before.nightDate, '2024-12-31');
  assert.equal(after.nightDate, '2024-12-31');
  assert.equal(before.season, 2024);
  assert.equal(after.season, 2024);
});

test('the New Year afternoon opens the new season on 2025-01-01', () => {
  const info = resolveNightOnTheFly(utc(2025, 1, 1, 12), 0);
  assert.equal(info.nightDate, '2025-01-01');
  assert.equal(info.season, 2025);
});

test('leap-day Feb end resolves around the 29th correctly for several offsets', () => {
  // 2024-02-29 23:00 UTC at +00:45 is 2024-02-29 23:45 local; just-passed noon = 29th.
  assert.equal(resolveNightOnTheFly(utc(2024, 2, 29, 23), 45).nightDate, '2024-02-29');
  // 2024-03-01 00:10 UTC at -00:30 is 2024-02-29 23:40 local; still the 29th's night.
  assert.equal(resolveNightOnTheFly(utc(2024, 3, 1, 0, 10), -30).nightDate, '2024-02-29');
  // 2024-03-01 12:00 local (UTC) opens 2024-03-01.
  assert.equal(resolveNightOnTheFly(utc(2024, 3, 1, 12), 0).nightDate, '2024-03-01');
});

test('half-hour and three-quarter-hour offsets shift the night boundary', () => {
  // Instant 2024-03-01T00:10Z. At +05:45 local = 05:55 -> just-passed noon is
  // 2024-02-29 local. At -00:30 local = 2024-02-29 23:40 -> also 2024-02-29.
  const t = utc(2024, 3, 1, 0, 10);
  assert.equal(resolveNightOnTheFly(t, 5 * 60 + 45).nightDate, '2024-02-29');
  assert.equal(resolveNightOnTheFly(t, -30).nightDate, '2024-02-29');
  // At +10:00 local = 10:10 -> still before noon -> 2024-02-29.
  assert.equal(resolveNightOnTheFly(t, 600).nightDate, '2024-02-29');
  // At +12:45 local = 12:55 -> noon passed -> 2024-03-01.
  assert.equal(resolveNightOnTheFly(t, 765).nightDate, '2024-03-01');
});

test('the same instant at different stations yields separately checkable dates', () => {
  const t = utc(2024, 6, 30, 23, 30);
  const a = resolveNightOnTheFly(t, 0, 'test');
  const b = resolveNightOnTheFly(t, 765, 'chatham'); // +12:45 -> 2024-07-01 12:15 local
  assert.equal(a.nightDate, '2024-06-30');
  assert.equal(b.nightDate, '2024-07-01');
  assert.equal(a.stationId, 'test');
  assert.equal(b.stationId, 'chatham');
});

test('night noon is the opening instant of the night', () => {
  const t = utc(2024, 12, 31, 23, 30);
  const info = resolveNightOnTheFly(t, 60);
  assert.equal(info.nightNoonUtcMs, nightNoonUtcMs(info.nightDayIndex, 60));
  assert.equal(info.nextNightNoonUtcMs - info.nightNoonUtcMs, 86_400_000);
  assert.ok(info.instantMs >= info.nightNoonUtcMs);
  assert.ok(info.instantMs < info.nextNightNoonUtcMs);
});
