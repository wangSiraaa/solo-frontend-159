import test from 'node:test';
import assert from 'node:assert/strict';

import {
  daysFromCivil,
  civilFromDays,
  formatDate,
} from '../src/core/time.js';
import { SeasonCalendar } from '../src/core/season-calendar.js';
import { nightNoonUtcMs } from '../src/core/night.js';

test('SeasonCalendar fast formatter matches canonical civil conversion every day of leap and common years', () => {
  for (const year of [2023, 2024, 1900, 2000, 2025]) {
    const cal = new SeasonCalendar('s', 45, year);
    for (let dayIndex = cal.startDayIndex; dayIndex <= cal.endDayIndex; dayIndex += 1) {
      const row = cal.rowForDayIndex(dayIndex);
      const expected = formatDate(civilFromDays(dayIndex));
      assert.equal(row.nightDate, expected, `year=${year} dayIndex=${dayIndex}`);
      assert.equal(row.season, year);
      assert.equal(row.noonUtcMs, nightNoonUtcMs(dayIndex, 45));
    }
  }
});

test('SeasonCalendar covers exactly the year and rejects out-of-range days', () => {
  const cal = new SeasonCalendar('s', -30, 2024);
  assert.equal(cal.count, 366); // leap year
  assert.equal(cal.startDayIndex, daysFromCivil(2024, 1, 1));
  assert.equal(cal.endDayIndex, daysFromCivil(2024, 12, 31));
  assert.equal(cal.rowForDayIndex(daysFromCivil(2023, 12, 31)), null);
  assert.equal(cal.rowForDayIndex(daysFromCivil(2025, 1, 1)), null);
  const cal2 = new SeasonCalendar('s', -30, 2023);
  assert.equal(cal2.count, 365);
});
