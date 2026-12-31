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

async function verifyTrainingContext(store, directory) {
  const day = 86_400_000;
  const now = Date.parse('2026-11-28T12:00:00Z');
  const lease = 30_000;
  const sessions = [
    // Synthetic marathon, two comparable distances with different terrain, and preparation runs.
    [0, 1, 42_500, 13_175, 125, 280],
    [100, 1, 42_000, 13_440, 115, 260],
    [110, 1, 43_000, 15_480, 1000, 300],
    [0.25, 1, 8_000, 2_800, 60, null],
    [7, 1, 30_000, 10_200, 170, 180],
    [8, 1, 12_000, 4_000, 65, 80],
    [365, 1, 5_000, 1_400, 45, 50],
    [366, 1, 42_000, 14_000, 50, 850],
    [5, 22, 42_000, 14_000, 600, 900],
    [-1, 1, 42_000, 14_000, 50, 950],
    [0, 1, 11_000, 4_000, 50, 980],
  ];
  const records = sessions.map(([daysBefore, activityId, totalDistance, totalTime], index) => ({
    workoutKey: (index + 10).toString(16).padStart(24, '0'), activityId,
    startTime: now - daysBefore * day, totalDistance, totalTime, lastModified: now + index,
    recoveryTime: index === 0 ? 144_000 : index === 1 ? 108_000 : null,
    privateField: 'SYNTHETIC_PRIVATE_CLOUD_VALUE',
    extensions: index === 0 ? [{ type: 'SummaryExtension', finalEndurance: 40, minimumEndurance: 30,
      curEnduranceDistance: 20_000, lacticThHr: 160, pte: 3.4 }, { type: 'IntensityExtension', zones: { heartRate: {
        zone1: { lowerLimit: 0 }, zone2: { lowerLimit: 128 }, zone3: { lowerLimit: 146 }, zone4: { lowerLimit: 155 },
        zone5: { lowerLimit: 166 } } } }] : [],
  }));

  const watermark = store.setting('syncWatermark', 0);
  const sync = store.synchronize(now, 365);
  const job = store.claim(now, lease);
  assert.equal(job.id, sync.id);
  assert.equal(job.history_days, 365);
  assert.equal(store.status().historyDownloaded, false, 'A regular or unfinished sync is not the full history');
  const index = await listWorkouts({ sinceDays: job.history_days }, now, async () => ({ payload: records }));
  // The actual backfill uses a start date measured from now. Insert the older records too
  // to exercise the interpretation lookback measured from the selected workout.
  assert(!index.workouts.some(workout => workout.sourceKey === records[7].workoutKey));
  const olderIndex = await listWorkouts({ modifiedSince: now }, now, async () => ({ payload: records }));
  assert(store.finishSync(job, { ...index, workouts: olderIndex.workouts }, now + 1));
  assert.equal(store.setting('syncWatermark', 0), watermark);
  assert.equal(store.status().historyDownloaded, true);
  const workoutIds = new Map();
  for (;;) {
    const analysis = store.claim(now + 2, lease);
    if (!analysis) break;
    const row = store.workout(analysis.workout_id);
    const position = records.findIndex(record => record.workoutKey === row.source_key);
    const [, , , , ascentM, hrTss] = sessions[position];
    workoutIds.set(position, row.id);
    assert(store.finishAnalysis(analysis, {
      summary: { startedAt: row.started_at, sport: row.sport, distanceM: row.distance_m, activeSeconds: row.active_seconds, avgHr: 152 },
      fitSha256: row.source_key.padEnd(64, '0'), metrics: { ascentM, hrTss, privateField: 'SYNTHETIC_PRIVATE_METRIC' },
      laps: [{ index: 1, distanceM: 1000, privateField: 'SYNTHETIC_PRIVATE_LAP' }],
      observations: ['SYNTHETIC_PRIVATE_OBSERVATION'], chart: false,
    }, row.cloud_json, now + 3));
  }

  const id = workoutIds.get(0);
  const { metrics } = store.detail(id);
  assert.deepEqual([metrics.enduranceEndPercent, metrics.enduranceLowestPercent, metrics.enduranceDistanceM, metrics.thresholdHr, metrics.pte],
    [40, 30, 20_000, 160, 3.4]);
  assert.deepEqual(metrics.hrZones, [128, 146, 155, 166]);
  assert.equal(typeof metrics.ascentM, 'number');
  assert.equal(store.detail(workoutIds.get(1)).metrics.thresholdHr, undefined);
  store.setInterpretationAvailable('openai', true);
  store.requestInterpretation(id, now + 4, 'pl');
  const metricsOnly = store.claim(now + 4, lease);
  assert.equal(metricsOnly.include_history, 0);
  const withoutHistory = store.analysisInput(id, metricsOnly.analysis_version, Boolean(metricsOnly.include_history));
  assert.equal(withoutHistory.previousWorkouts, undefined);
  assert(store.finishInterpretation(metricsOnly, 'Synthetic previous result', now + 5));

  store.requestInterpretation(id, now + 6, 'pl', 'openai', true);
  const interpretation = store.claim(now + 6, lease);
  assert.equal(interpretation.include_history, 1);
  const input = store.analysisInput(id, interpretation.analysis_version, Boolean(interpretation.include_history));
  const anthropicKey = join(directory, 'synthetic-anthropic-key');
  writeFileSync(anthropicKey, 'SYNTHETIC_ANTHROPIC_SMOKE_KEY');
  process.env.ANTHROPIC_API_KEY_FILE = anthropicKey;
  let sent;
  globalThis.fetch = async (url, request) => {
    const body = JSON.parse(request.body);
    if (url.includes('openai')) {
      assert.equal(body.store, false);
      assert.match(body.instructions, /Polish/);
      sent = JSON.parse(body.input);
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Synthetic debrief' }] }] });
    }
    assert.match(body.system, /English/);
    sent = JSON.parse(body.messages[0].content);
    return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Synthetic debrief' }] });
  };

  await interpretWorkout(withoutHistory, undefined, 'pl');
  assert.equal(sent.trainingHistory, undefined);
  assert.equal(sent.metrics.workoutRecoverySeconds, undefined);
  const saved = await interpretWorkout(input, undefined, 'pl');
  const expected = sent;
  assert(!JSON.stringify(expected).match(/SYNTHETIC_PRIVATE|startedAt|workoutKey/));
  assert.deepEqual(expected.laps, [{ index: 1, distanceM: 1000 }]);
  assert.equal(expected.trainingHistory.workoutCount, 6);
  assert.equal(expected.trainingHistory.earliestWorkoutDaysBefore, 365);
  assert.deepEqual(expected.trainingHistory.allSameSport.hrTss, { count: 5, median: 180, lowerCount: 4, equalCount: 0 });
  assert.equal(expected.metrics.workoutRecoverySeconds, 144_000);
  assert.deepEqual(expected.trainingHistory.allSameSport.workoutRecoverySeconds,
    { count: 1, median: 108_000, lowerCount: 1, equalCount: 0 });
  assert.equal(expected.trainingHistory.similarSessions.count, 2);
  assert.equal(expected.trainingHistory.similarSessions.paceMinPerKmWithSimilarAscentPerKm.count, 1);
  assert.equal(expected.trainingHistory.previousFourWeeks.distanceM, 50_000);
  const { columns, rows } = expected.trainingHistory.preparationWeeks;
  assert.deepEqual(rows.slice(0, 3).map(week => ['count', 'hrTss'].map(name => week[columns.indexOf(name)])),
    [[2, 180], [1, 80], [0, null]]);
  assert(store.finishInterpretation(interpretation, saved, now + 7));
  assert.equal(store.detail(id).interpretations.openai.result.text, 'Synthetic debrief');
  await interpretWorkout(input, undefined, 'en', 'claude');
  assert.deepEqual(sent, expected);

  const onlyWorkout = store.workout(workoutIds.get(8));
  await interpretWorkout(store.analysisInput(onlyWorkout.id, onlyWorkout.analysis_version, true), undefined, 'pl');
  assert.equal(sent.trainingHistory.workoutCount, 0);
  assert.deepEqual(sent.trainingHistory.allSameSport.hrTss, { count: 0 });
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
  await verifyTrainingContext(store, directory);
} finally {
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
