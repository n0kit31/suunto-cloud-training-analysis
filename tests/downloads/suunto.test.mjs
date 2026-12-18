import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseWorkout, dateCutoff, fetchFit, fetchSleep, paginatedWorkouts } from '../../suunto_cloud/downloads/cloud.mjs';
import { listWorkouts, refreshSleep } from '../../suunto_cloud/web_bridge.mjs';

test('pagination retains activities that share a boundary millisecond', async () => {
  const row = (id, lastModified) => ({ workoutKey: String(id), lastModified });
  const first = Array.from({ length: 50 }, (_, index) => row(index, index < 49 ? 11 : 10));
  const tiedPage = Array.from({ length: 50 }, (_, index) => row(49 + index, 10));
  const last = [...tiedPage, row(99, 9)];
  const queries = [];
  const result = await paginatedWorkouts(query => {
    queries.push(query);
    return { payload: [first, tiedPage, last][queries.length - 1] };
  });
  assert.deepEqual(queries, [{}, { until: 11, limit: 50 }, { until: 11, limit: 100 }]);
  assert.equal(result.metadata.workoutcount, '100');
  assert.deepEqual(result.payload.slice(-2), [row(98, 10), row(99, 9)]);
});

test('fetching a redirected FIT omits both Suunto headers on the signed download', async () => {
  const credentials = ['synthetic-token', 'synthetic-subscription'];
  const signed = 'https://example.blob.core.windows.net/test/activity.fit';
  const fit = Buffer.from('00000000.FIT');
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url: String(url), headers: new Headers(options.headers) });
    return calls.length === 1 ? new Response(null, { status: 302, headers: { location: signed } }) : new Response(fit);
  };
  assert.deepEqual(await fetchFit('1'.repeat(24), ...credentials, fetch), fit);
  assert.equal(calls[0].headers.get('authorization'), 'Bearer synthetic-token');
  assert.equal(calls[0].headers.get('ocp-apim-subscription-key'), 'synthetic-subscription');
  assert.equal(calls[1].url, signed);
  assert.equal(calls[1].headers.get('authorization'), null);
  assert.equal(calls[1].headers.get('ocp-apim-subscription-key'), null);
});

test('pagination rejects an upstream that ignores its cursor', async () => {
  const page = Array.from({ length: 50 }, (_, index) => ({ workoutKey: String(index), lastModified: 100 - index }));
  await assert.rejects(paginatedWorkouts(async () => ({ payload: page })), /ignored the pagination cursor/);
});

test('first sync selects by local calendar day and later sync selects by modification time', async t => {
  const previous = process.env.SUUNTO_TIMEZONE;
  process.env.SUUNTO_TIMEZONE = 'Europe/Warsaw';
  t.after(() => {
    if (previous === undefined) delete process.env.SUUNTO_TIMEZONE;
    else process.env.SUUNTO_TIMEZONE = previous;
  });
  const day = '2026-11-16';
  const cutoff = dateCutoff(day, 'Europe/Warsaw');
  assert.equal(cutoff, Date.parse('2026-11-15T23:00:00Z'));
  const now = Date.parse('2026-11-16T22:00:00Z');
  const recordings = [
    { workoutKey: '1'.repeat(24), startTime: cutoff - 1, lastModified: now - 1 },
    { workoutKey: '2'.repeat(24), startTime: cutoff, lastModified: now - 2 },
    { workoutKey: '3'.repeat(24), startTime: cutoff + 1, lastModified: now - 3 },
  ].map(record => ({ ...record, stopTime: record.startTime + 60000, extensionTypes: ['LOCATIONSTREAM'] }));
  const page = async () => recordings;
  const first = await listWorkouts({ sinceDays: 1 }, now, page);
  const later = await listWorkouts({ modifiedSince: now - 2 }, now, page);
  assert.equal(first.timeZone, 'Europe/Warsaw');
  assert.deepEqual(first.workouts.map(row => row.sourceKey), [recordings[1].workoutKey, recordings[2].workoutKey]);
  assert.deepEqual(later.workouts.map(row => row.sourceKey), [recordings[0].workoutKey, recordings[1].workoutKey]);
  assert.equal(first.highWatermark, now - 1);
  assert.throws(() => chooseWorkout(recordings, day, null, 'Europe/Warsaw'), /Multiple workouts/);
  assert.equal(chooseWorkout(recordings, day, recordings[1].workoutKey).workoutKey, recordings[1].workoutKey);
});

test('FIT download rejects an unrelated redirect and a non-FIT response', async () => {
  const credentials = ['1'.repeat(24), 'synthetic-token', 'synthetic-subscription'];
  let requests = 0;
  await assert.rejects(fetchFit(...credentials, async () => {
    requests++;
    return new Response(null, { status: 302, headers: { location: 'https://example.invalid/private.fit' } });
  }), /Unsupported FIT download redirect/);
  assert.equal(requests, 1);
  await assert.rejects(fetchFit(...credentials, async () => Response.json({ message: 'synthetic' })), /not return a binary FIT/);
});

test('sleep refresh fetches 247 samples since the last stored night and keeps older nights', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'suunto-sleep-'));
  const previous = process.env.SUUNTO_PRIVATE_DIR;
  process.env.SUUNTO_PRIVATE_DIR = directory;
  t.after(async () => {
    if (previous === undefined) delete process.env.SUUNTO_PRIVATE_DIR;
    else process.env.SUUNTO_PRIVATE_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  });
  const day = 86400000;
  const now = Date.parse('2026-12-18T12:00:00Z');
  const night = end => ({ timestamp: new Date(end - 8 * 3600000).toISOString(),
    entryData: { BedtimeEnd: new Date(end).toISOString(), AvgHRV: 50 } });
  const old = night(now - 10 * day), recent = night(now - 4 * day);
  const windows = [];
  const load = async (from, to) => { windows.push([from, to]); return windows.length === 1 ? [old, recent] : [night(now)]; };

  await refreshSleep(now, load);
  assert.deepEqual(windows[0], [now - 67 * day, now]);
  await refreshSleep(now, load);
  assert.deepEqual(windows[1], [now - 6 * day, now]);
  const saved = JSON.parse(await readFile(join(directory, 'sleep.json'), 'utf8'));
  assert.equal(saved.source, 'suunto_247_api');
  assert.deepEqual(saved.data, [old, night(now)]);
});

test('sleep download sends the time range in milliseconds with both Suunto headers', async () => {
  let requested;
  const samples = await fetchSleep('token', 'key', 1, 2, async (url, options) => {
    requested = [String(url), options.headers];
    return Response.json([{ timestamp: 'x', entryData: {} }]);
  });
  assert.equal(requested[0], 'https://cloudapi.suunto.com/247samples/sleep?from=1&to=2');
  assert.equal(requested[1].Authorization, 'Bearer token');
  assert.equal(requested[1]['Ocp-Apim-Subscription-Key'], 'key');
  assert.equal(samples.length, 1);
  await assert.rejects(fetchSleep('token', 'key', 1, 2, async () => Response.json({ error: 'x' })), TypeError);
});
