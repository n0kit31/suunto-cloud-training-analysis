import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { playbackPosition, playbackTime, routePosition, routeSamples, zoneLimits, zoneRuns } from '../web/client/src/route-position.ts';

const { previewRoute } = createRequire(import.meta.url)('../suunto_cloud/fit/preview_route.cjs');

test('the route keeps the heart rate of each point', () => {
  const at = second => new Date(Date.parse('2021-09-08T01:46:40Z') + second * 1000).toISOString();
  const decoded = {
    events: [{ event: 'timer', event_type: 'start', timestamp: at(0) }, { event: 'timer', event_type: 'stop', timestamp: at(14) }],
    // The reading at 2 s has no position; the points at 3 s and 13 s have no reading of their own.
    records: [[0], [1, 120], [2, 130, false], [3], [13], [14, 150]].map(([second, heart_rate, located = true]) => ({
      timestamp: at(second), heart_rate, ...(located && { position_lat: 50 + second / 1000, position_long: 20 }),
    })),
  };
  assert.deepEqual(previewRoute(decoded, true)[0].map(point => point.slice(2)), [[0, null], [1, 120], [3, 130], [13, null], [14, 150]]);
  assert.deepEqual(previewRoute(decoded)[0].map(point => point[2]), [null, 120, 130, null, 150]);
});

test('a route is cut into heart-rate zones that share their end points', () => {
  const limits = zoneLimits([128, 146, 155, 166]);
  const line = [100, 127, 128, 150, null, 170, 166].map((rate, index) => [index, rate]);
  assert.deepEqual(zoneRuns(line, limits, point => point[1]).map(({ zone, points }) => [zone, points.map(([index]) => index)]),
    [[0, [0, 1]], [1, [1, 2]], [2, [2, 3]], [-1, [3, 4]], [4, [4, 5, 6]]]);
  assert.deepEqual(zoneRuns(line, null, point => point[1]).map(({ zone, points }) => [zone, points.length]), [[-1, 7]]);
  for (const invalid of [undefined, [128, 146, 155], [128, 120, 155, 166], [128, 146, null, 166], [0, 146, 155, 166]]) {
    assert.equal(zoneLimits(invalid), null);
  }
});

test('playback follows active time and bridges gaps only within a segment', () => {
  const samples = routeSamples([[[50, 20, 0], [51, 20, 40]], [[60, 30, 60], [61, 30, 100]]]);
  const at = (share, from = null) => playbackPosition(samples, playbackTime(samples, from, share));
  assert.deepEqual([0, 0.2, 0.8, 1].map(share => at(share)), [[50, 20], [50.5, 20], [60.5, 30], [61, 30]]);
  assert.equal(at(0.5), null);
  assert.equal(routePosition(samples, 20), null);
  // A paused playback resumes where it stopped, ends at the finish and starts over from there.
  assert.deepEqual([[40, 0.25], [80, 0.5], [100, 0], [-5, 0]].map(([from, share]) => playbackTime(samples, from, share)), [65, 100, 0, 0]);
});
