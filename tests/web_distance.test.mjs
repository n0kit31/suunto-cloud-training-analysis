import assert from 'node:assert/strict';
import test from 'node:test';
import { distanceTotals, periodStarts } from '../web/server/distance.ts';

const day = (value) => Date.parse(value + 'T00:00:00Z');
const dates = (starts) => starts.map((start) => new Date(start).toISOString().slice(0, 10));

test('distance periods default to twelve Monday weeks or calendar months ending today', () => {
  const weeks = dates(periodStarts('week', day('2026-12-23')));
  assert.equal(weeks.length, 13);
  assert.deepEqual([weeks[0], weeks[11], weeks[12]], ['2026-10-05', '2026-12-21', '2026-12-28']);
  const months = dates(periodStarts('month', day('2026-12-23')));
  assert.deepEqual([months[0], months[11], months[12]], ['2026-01-01', '2026-12-01', '2027-01-01']);
  assert.deepEqual(dates(periodStarts('week', day('2026-12-27'))).at(-2), '2026-12-21');
});

test('distance periods follow date filters and keep the most recent when the range is too long', () => {
  assert.deepEqual(dates(periodStarts('week', day('2026-12-23'), day('2026-11-04'), day('2026-11-15'))),
    ['2026-11-02', '2026-11-09', '2026-11-16']);
  assert.equal(dates(periodStarts('week', day('2026-12-23'), undefined, day('2026-03-01'))).length, 13);
  const long = dates(periodStarts('month', day('2026-12-23'), day('2000-01-01')));
  assert.deepEqual([long.length, long.at(-1)], [61, '2027-01-01']);
  assert.deepEqual(dates(periodStarts('week', day('2026-12-23'), day('2027-02-01'))), ['2026-12-21', '2026-12-28']);
});

test('distance totals keep empty periods, split sports and fold unnamed sports together', () => {
  const edges = [100, 200, 300, 400];
  const rows = [
    { startedAt: 100, sport: 'running', distanceM: 5000 },
    { startedAt: 199, sport: 'running', distanceM: 2500 },
    { startedAt: 199, sport: 'walking', distanceM: 1000 },
    { startedAt: 300, sport: 'rowing', distanceM: 700 },
    { startedAt: 399, sport: 'skating', distanceM: 300 },
    { startedAt: 99, sport: 'running', distanceM: 9 },
    { startedAt: 400, sport: 'running', distanceM: 9 },
  ];
  assert.deepEqual(distanceTotals(rows, edges, ['running', 'walking']), [
    { distanceM: { running: 7500, walking: 1000 }, count: { running: 2, walking: 1 } },
    { distanceM: {}, count: {} },
    { distanceM: { '': 1000 }, count: { '': 2 } },
  ]);
});
