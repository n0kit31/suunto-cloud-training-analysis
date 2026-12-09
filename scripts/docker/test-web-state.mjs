// Run inside the smoke-test worker against a separate synthetic database.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listWorkouts } from './suunto_cloud/web_bridge.mjs';
import { Store } from './web/server/store.ts';
import { InterpretationProviderError, interpretWorkout } from './web/server/interpretation.ts';

async function verifyIncrementalSync(store) {
  const day = 86_400_000;
  const now = Date.parse('2025-03-11T12:00:00Z');
  const lease = 30_000;
  const [olderWalk, oldWalk, newWalk, newRide] = [11, 7, 1, 1].map((daysAgo, index) => {
    const startTime = now - daysAgo * day + index * 3_600_000;
    return {
      workoutKey: String(index + 1).repeat(24), activityId: index === 3 ? 2 : 0,
      startTime, stopTime: startTime + 60_000, lastModified: startTime + 60_000, totalDistance: 180,
    };
  });

  async function synchronize(time, scope, records) {
    const scheduled = store.synchronize(time);
    const job = store.claim(time, lease);
    assert.equal(job?.id, scheduled.id);
    const index = await listWorkouts(scope, time, async () => ({ payload: records }));
    assert(store.finishSync(job, index, time + 1));
    return job.id;
  }

  function finishAnalysis(time) {
    const job = store.claim(time, lease);
    assert.equal(job?.kind, 'analyze');
    const row = store.workout(job.workout_id);
    assert(store.finishAnalysis(job, {
      summary: { startedAt: row.started_at, sport: row.sport, distanceM: row.distance_m, activeSeconds: 60, avgHr: null },
      fitSha256: row.source_key.padEnd(64, '0'), metrics: {}, laps: [], observations: [], chart: false,
    }, row.cloud_json, time + 1));
    return row.id;
  }

  const initial = now - 2 * day;
  await synchronize(initial, { sinceDays: 30 }, [olderWalk, oldWalk]);
  const previous = [finishAnalysis(initial + 2), finishAnalysis(initial + 2)].map(id => store.detail(id));

  const modifiedSince = store.setting('syncWatermark', 0) - 2 * day;
  const updatedWalk = { ...oldWalk, lastModified: now - 1_000 };
  const updatedOlderWalk = { ...olderWalk, lastModified: now - 2_000, totalDistance: 190 };
  const syncId = await synchronize(now, { modifiedSince }, [newRide, newWalk, updatedWalk, updatedOlderWalk]);

  assert.equal(store.status().jobs.queued, 2, 'Only the two new Suunto activities should be queued');
  assert.deepEqual(previous.map(({ id }) => store.detail(id)), previous);
  finishAnalysis(now + 2);
  finishAnalysis(now + 2);
  assert.deepEqual(store.syncResult(syncId), {
    id: syncId, scheduledAt: now, status: 'done', error: null, added: 2, updated: 0, failed: 0,
  });
  assert.equal(store.claim(now + 2, lease), undefined);

  const older = previous.find(row => row.startedAt === olderWalk.startTime);
  assert.deepEqual(JSON.parse(store.workout(older.id).cloud_json), updatedOlderWalk);
  assert(store.retry(older.id, now + 3).queued);
  assert.equal(finishAnalysis(now + 3), older.id);
  assert.equal(store.detail(older.id).analysisVersion, older.analysisVersion + 1);
}

const directory = mkdtempSync(join(tmpdir(), 'suunto-smoke-'));
let store = new Store(directory);
try {
  const now = 1_700_000_000_000;
  const lease = 30_000;
  store.observeAuthorization('synthetic-original', now);
  const first = store.claim(now, lease);
  assert.equal(first.kind, 'sync');
  store.failed(first, { code: 'AUTH_REQUIRED', message: 'Synthetic authorization failure.' }, now + 1);
  store.close();
  store = new Store(directory);
  store.observeAuthorization('synthetic-original', now + 2);
  assert.equal(store.claim(now + 2, lease), undefined);
  assert.equal(store.status().authorized, false);
  assert.equal(store.status().lastSyncResult.status, 'failed');
  store.observeAuthorization('synthetic-updated', now + 3);
  const retry = store.claim(now + 3, lease);
  assert.equal(retry.kind, 'sync');
  assert.equal(store.status().lastSyncResult.id, first.id);
  assert(store.finishSync(retry, { workouts: [], highWatermark: now }, now + 4));
  store.observeAuthorization('synthetic-updated', now + 5);
  assert.equal(store.claim(now + 5, lease), undefined);
  assert.equal(store.status().lastSyncResult.status, 'done');
  assert.equal(store.status().lastSyncResult.id, retry.id);

  await verifyIncrementalSync(store);

  const key = join(directory, 'synthetic-openai-key');
  writeFileSync(key, 'SYNTHETIC_OPENAI_SMOKE_KEY');
  process.env.OPENAI_API_KEY_FILE = key;
  globalThis.fetch = async () => Response.json({ error: { message: 'Synthetic private upstream detail' } }, { status: 401 });
  await assert.rejects(interpretWorkout({ sport: 'running', metrics: {}, laps: [], observations: [] }),
    (error) => error instanceof InterpretationProviderError && /^OpenAI rejected the API key\./.test(error.message));
} finally {
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
