import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { calendarDay, daysBetween, isRun, localDays, raceFields, raceLink } from '../web/server/races.ts';
import { Store } from '../web/server/store.ts';

const lease = 30_000;
const at = (time) => Date.parse(time);
const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const details = {
  name: 'Example Forest Run', date: '2026-05-10', terrain: 'trail', distanceM: 10_000, ascentM: null, goalSeconds: null,
  main: false, comment: '', url: '', referenceWorkoutId: null,
};

// The schema that version 1.18.1 creates, as stored in sqlite_master.
const version7 = `
  CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE workouts (
    id TEXT PRIMARY KEY,
    alias_of TEXT REFERENCES workouts(id),
    source TEXT NOT NULL CHECK (source IN ('suunto', 'fit')),
    source_key TEXT UNIQUE,
    started_at INTEGER NOT NULL,
    sport TEXT NOT NULL,
    distance_m REAL,
    active_seconds REAL,
    avg_hr REAL,
    modified_at INTEGER,
    cloud_json TEXT,
    upload_id TEXT,
    local_hash TEXT UNIQUE,
    fit_sha TEXT,
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'ready', 'failed')),
    error TEXT,
    result_json TEXT,
    artifact_id TEXT,
    analysis_version INTEGER NOT NULL DEFAULT 0,
    interpretation TEXT,
    interpreted_at INTEGER,
    interpreted_version INTEGER, device_model TEXT, device_retry_at INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE INDEX workouts_started ON workouts(started_at DESC, id) WHERE alias_of IS NULL;
  CREATE INDEX workouts_sport_started ON workouts(sport, started_at DESC, id) WHERE alias_of IS NULL;
  CREATE INDEX workouts_fit_sha ON workouts(fit_sha) WHERE alias_of IS NULL;
  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('sync', 'analyze', 'interpret')),
    workout_id TEXT REFERENCES workouts(id),
    status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'superseded')),
    cloud INTEGER NOT NULL CHECK (cloud IN (0, 1)),
    available_at INTEGER NOT NULL,
    priority INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    lease TEXT,
    lease_until INTEGER,
    analysis_version INTEGER,
    error TEXT, language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'pl')),
    provider TEXT NOT NULL DEFAULT 'openai' CHECK (provider IN ('openai', 'claude')),
    dismissed INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0, 1)),
    include_history INTEGER NOT NULL DEFAULT 0 CHECK (include_history IN (0, 1)),
    history_days INTEGER CHECK (history_days BETWEEN 1 AND 366)) STRICT;
  CREATE INDEX jobs_queued ON jobs(priority, id) WHERE status = 'queued';
  CREATE INDEX jobs_workout ON jobs(workout_id, kind, id DESC);
  CREATE TABLE sync_analysis_jobs (
    sync_id INTEGER NOT NULL REFERENCES jobs(id),
    analysis_id INTEGER NOT NULL REFERENCES jobs(id),
    is_new INTEGER NOT NULL CHECK (is_new IN (0, 1)),
    PRIMARY KEY (sync_id, analysis_id)) STRICT;
  CREATE UNIQUE INDEX jobs_one_active ON jobs(kind, coalesce(workout_id, ''), provider)
    WHERE status IN ('queued', 'running');
  CREATE TABLE interpretations (
    workout_id TEXT NOT NULL REFERENCES workouts(id),
    provider TEXT NOT NULL CHECK (provider IN ('openai', 'claude')),
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    analysis_version INTEGER NOT NULL,
    PRIMARY KEY (workout_id, provider)) STRICT;
  CREATE INDEX jobs_visible_errors ON jobs(id DESC) WHERE status = 'failed' AND dismissed = 0;
  CREATE INDEX workouts_device_backfill ON workouts(started_at DESC)
    WHERE alias_of IS NULL AND device_model IS NULL AND artifact_id IS NOT NULL;
  PRAGMA user_version = 7;
`;

function library(t, prepare) {
  const directory = mkdtempSync(join(tmpdir(), 'suunto-races-'));
  const open = () => {
    const db = new DatabaseSync(join(directory, 'library.sqlite'));
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  };
  if (prepare) {
    const db = open();
    prepare(db);
    db.close();
  }
  const opened = [];
  const connect = () => {
    const store = new Store(directory);
    opened.push(store);
    return store;
  };
  t.after(() => {
    for (const store of opened) store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { open, connect };
}

function races(t, timeZone = 'Europe/Warsaw') {
  const { open, connect } = library(t);
  const store = connect();
  const db = open();
  t.after(() => db.close());
  store.setSetting('timeZone', timeZone);
  store.setInterpretationAvailable('openai', true);
  store.setInterpretationAvailable('claude', true);
  let count = 0;
  const workout = (startedAt, distanceM, { sport = 'Running', alias = null, metrics = {}, status = 'ready', cloud = null } = {}) => {
    const workoutId = id(++count);
    db.prepare(`
      INSERT INTO workouts(id, alias_of, source, started_at, sport, distance_m, active_seconds, avg_hr, status, result_json,
        cloud_json, analysis_version) VALUES (?, ?, 'fit', ?, ?, ?, 3000, 150, ?, ?, ?, 1)
    `).run(workoutId, alias, at(startedAt), sport, distanceM, status,
      metrics && JSON.stringify({ metrics, laps: [], observations: [], chart: false }), cloud && JSON.stringify(cloud));
    return workoutId;
  };
  const race = (fields = {}) => store.saveRace({ ...details, ...fields }).id;
  const result = (raceId, now) => store.race(raceId, at(now)).result?.id ?? null;
  return { store, db, workout, race, result };
}

test('a version 7 library gains races and keeps its workouts, jobs and sync results', (t) => {
  const { open, connect } = library(t, (db) => {
    db.exec(version7);
    db.exec(`
      INSERT INTO workouts(id, source, source_key, started_at, sport, distance_m, status, analysis_version)
        VALUES ('${id(1)}', 'suunto', 'synthetic', 1000, 'Running', 5000, 'ready', 2);
      INSERT INTO jobs(id, kind, workout_id, status, cloud, available_at, priority, history_days, error) VALUES
        (1, 'sync', NULL, 'done', 1, 1000, 0, 365, NULL), (2, 'analyze', '${id(1)}', 'done', 1, 1000, 2, NULL, NULL),
        (3, 'interpret', '${id(1)}', 'failed', 0, 1000, 1, NULL, 'Synthetic failure'),
        (4, 'analyze', '${id(1)}', 'queued', 1, 1000, 2, NULL, NULL);
      INSERT INTO sync_analysis_jobs VALUES (1, 2, 1);
      INSERT INTO interpretations VALUES ('${id(1)}', 'claude', 'Synthetic text', 1000, 2);
    `);
  });
  const store = connect();
  const db = open();
  t.after(() => db.close());
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 8);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(store.syncResult(1), { id: 1, scheduledAt: 1000, status: 'done', error: null, added: 1, updated: 0, failed: 0 });
  assert.equal(store.status().historyDownloaded, true);
  assert.deepEqual(store.status().jobs, { queued: 1, running: 0, failed: 1 });
  assert.equal(store.detail(id(1)).interpretations.claude.result.text, 'Synthetic text');
  assert.equal(store.detail(id(1)).race, null);
  const [error] = store.jobErrors();
  assert.deepEqual([error.id, error.workoutId, error.raceId, error.raceName], [3, id(1), null, null]);
  assert.deepEqual(store.retry(id(1)), { id: 4, queued: false });
  assert(store.saveRace(details).id);
  assert.equal(connect().races().length, 1);
});

test('a library from a newer or unknown version is refused and left alone', (t) => {
  for (const version of [9, -1]) {
    const { open, connect } = library(t, (db) => db.exec(version7 + `PRAGMA user_version = ${version};`));
    assert.throws(connect, /Unsupported database schema/);
    const db = open();
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, version);
    assert.equal(db.prepare("SELECT count(*) AS count FROM sqlite_master WHERE name = 'races'").get().count, 0);
    db.close();
  }
});

test('race details are cleaned and checked', () => {
  const comment = 'First\r\nsecond\tline\u0000\u001b\n';
  assert.deepEqual(raceFields({ ...details, name: '  Example\n Run\u0007 ', comment }),
    { ...details, name: 'Example Run', comment: 'First\nsecond line' });
  for (const wrong of [{ name: ' \n\u0000 ' }, { name: 'a'.repeat(121) }, { comment: 'a'.repeat(1001) }, { date: '2026-02-29' },
    { date: '1999-12-31' }, { date: '2101-01-01' }, { date: '2026-5-1' }, { date: '2026-05-10T00:00' }]) {
    assert.equal(raceFields({ ...details, ...wrong }), null, JSON.stringify(wrong));
  }
  assert(raceFields({ ...details, name: ` ${'a'.repeat(120)} `, date: '2028-02-29' }));
  assert.equal(calendarDay('2100-02-29'), null);
  assert.equal(raceLink(' HTTPS://Race.example/a b '), 'https://race.example/a%20b');
  for (const wrong of ['', 'race.example', 'ftp://race.example/', 'http://localhost/', 'https://user:pass@race.example/',
    'https://race.example/' + 'ż'.repeat(200)]) assert.equal(raceLink(wrong), null, wrong);
});

test('only running sports count as runs', () => {
  for (const sport of ['Running', 'Trail running', 'Treadmill running', 'track_running', 'treadmill', 'Road-running']) assert(isRun(sport), sport);
  for (const sport of ['Swimrun', 'Cycling', 'Walking', 'Hiking', 'FIT', 'Obstacle racing', 'Orienteering']) assert(!isRun(sport), sport);
});

test('calendar days ignore clock changes, year ends and the server time zone', (t) => {
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
  assert.equal(daysBetween('2026-10-24', '2026-10-26'), 2);
  assert.equal(daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);
  assert.equal(localDays('America/New_York')(at('2027-01-01T03:00:00Z')), '2026-12-31');
  const { store, race } = races(t);
  const until = (raceId, now) => store.race(raceId, at(now)).daysUntil;
  const spring = race({ date: '2026-03-30' });
  // 23:30 on March 28 in Warsaw, then 00:30 on March 29, the day with 23 hours.
  assert.equal(until(spring, '2026-03-28T22:30:00Z'), 2);
  assert.equal(until(spring, '2026-03-28T23:30:00Z'), 1);
  const newYear = race({ date: '2027-01-01' });
  assert.equal(until(newYear, '2026-12-31T22:59:00Z'), 1);
  assert.equal(until(newYear, '2026-12-31T23:01:00Z'), 0);
  assert.equal(until(newYear, '2027-01-02T12:00:00Z'), -1);
  assert.deepEqual(store.races(at('2026-12-31T12:00:00Z')).map((item) => item.date), ['2026-03-30', '2027-01-01']);
});

test('the run of the race day with the closest distance becomes the result', (t) => {
  const { store, workout, race, result } = races(t);
  const now = '2026-05-20T12:00:00Z';
  const raceId = race();
  assert.equal(result(raceId, now), null);
  workout('2026-05-10T08:00:00Z', 10_000, { sport: 'Cycling' });
  workout('2026-05-10T09:00:00Z', 7_400);
  workout('2026-05-10T09:00:00Z', 12_600);
  workout('2026-05-08T21:30:00Z', 10_000);
  assert.equal(result(raceId, now), null);
  const dayBefore = workout('2026-05-09T18:00:00Z', 10_000);
  const dayAfter = workout('2026-05-11T08:00:00Z', 10_000);
  assert.equal(result(raceId, now), null, 'A run from a neighbouring day is training');
  workout('2026-05-10T10:00:00Z', 12_500);
  const best = workout('2026-05-10T06:00:00Z', 10_300, { sport: 'Trail running', metrics: { elapsedSeconds: 3600, ascentM: 210 } });
  assert.deepEqual({ ...store.race(raceId, at(now)).result },
    { id: best, startedAt: at('2026-05-10T06:00:00Z'), sport: 'Trail running', distanceM: 10_300, elapsedSeconds: 3600, ascentM: 210 });
  assert.deepEqual(store.detail(best).race, { id: raceId, name: details.name });
  assert.deepEqual([dayBefore, dayAfter].map((run) => store.detail(run).race), [null, null]);
});

test('a night start on the day before is linked by hand', (t) => {
  const { store, workout, race, result } = races(t);
  const raceId = race({ main: true });
  // 22:00 on May 9 in Warsaw.
  const night = workout('2026-05-09T20:00:00Z', 9_900);
  assert.equal(result(raceId, '2026-05-09T21:30:00Z'), null);
  assert.equal(result(raceId, '2026-05-10T22:30:00Z'), null);
  store.setRaceResult(raceId, 'manual', night);
  assert.equal(store.race(raceId, at('2026-05-11T12:00:00Z')).result.elapsedSeconds, 3000, 'Active time replaces missing elapsed time');
  const { races: around } = store.analysisInput(night, 1, false, at('2026-05-09T21:30:00Z'));
  assert.equal(around.thisRace.days, 0);
  assert.equal(around.next, null, 'The race itself is not still ahead');
  assert.equal(around.nextMain, null);
});

test('one run is the automatic result of one race', (t) => {
  const { store, workout, race, result } = races(t);
  const now = '2026-05-20T12:00:00Z';
  const saturday = race({ date: '2026-05-09' });
  const sunday = race({ date: '2026-05-10' });
  const longer = race({ date: '2026-05-10', distanceM: 12_000 });
  const run = workout('2026-05-10T08:00:00Z', 10_200);
  assert.deepEqual([saturday, sunday, longer].map((raceId) => result(raceId, now)), [null, run, null]);
  const second = workout('2026-05-10T15:00:00Z', 11_900);
  assert.deepEqual([saturday, sunday, longer].map((raceId) => result(raceId, now)), [null, run, second]);
  store.setRaceResult(saturday, 'manual', run);
  assert.deepEqual([saturday, sunday, longer].map((raceId) => result(raceId, now)), [run, null, second]);
});

test('a chosen or refused result replaces the automatic one, and aliases lead to the kept workout', (t) => {
  const { store, workout, race, result, db } = races(t);
  const now = '2026-05-20T12:00:00Z';
  const raceId = race();
  const automatic = workout('2026-05-10T08:00:00Z', 10_000);
  const chosen = workout('2026-04-01T08:00:00Z', 3_000);
  const kept = workout('2026-04-01T08:00:00Z', 3_000);
  assert.deepEqual(store.setRaceResult(raceId, 'manual', chosen), { id: raceId });
  assert.equal(result(raceId, now), chosen);
  store.saveRace({ ...details, referenceWorkoutId: chosen }, raceId);
  db.prepare('UPDATE workouts SET alias_of = ? WHERE id = ?').run(kept, chosen);
  const linked = store.race(raceId, at(now));
  assert.deepEqual([linked.resultMode, linked.result.id, linked.reference.id, linked.referenceWorkoutId], ['manual', kept, kept, kept]);
  store.saveRace({ ...details, date: '2026-05-11' }, raceId);
  assert.deepEqual([store.race(raceId, at(now)).resultMode, result(raceId, now)], ['auto', null], 'A new date starts over');
  store.saveRace(details, raceId);
  store.setRaceResult(raceId, 'none', chosen);
  assert.equal(result(raceId, now), null);
  store.setRaceResult(raceId, 'auto', null);
  assert.equal(result(raceId, now), automatic);
  db.prepare('UPDATE workouts SET alias_of = ? WHERE id = ?').run(kept, automatic);
  assert.equal(result(raceId, now), null, 'A merged copy is not a result of its own');
  const ride = workout('2026-05-10T08:00:00Z', 10_000, { sport: 'Cycling' });
  for (const wrong of [null, 'unknown', id(999), ride]) {
    assert.deepEqual(store.setRaceResult(raceId, 'manual', wrong), { error: 'run' });
  }
  assert.deepEqual(store.setRaceResult(id(999), 'auto', null), { error: 'missing' });
  assert.deepEqual(store.saveRace({ ...details, referenceWorkoutId: ride }), { error: 'run' });
  assert.deepEqual(store.saveRace(details, id(999)), { error: 'missing' });
});

test('runs are offered by date and by distance', (t) => {
  const { store, workout } = races(t);
  const before = workout('2026-05-08T22:30:00Z', 5_000);
  const after = workout('2026-05-11T21:30:00Z', 10_000);
  workout('2026-05-08T21:30:00Z', 10_000);
  workout('2026-05-11T22:30:00Z', 20_000);
  workout('2026-05-10T10:00:00Z', 10_000, { sport: 'Walking' });
  assert.deepEqual(store.runsNear('2026-05-10').map((run) => run.id), [after, before]);
  assert.deepEqual(store.similarRuns(12_500).map((run) => run.distanceM), [10_000, 10_000]);
  for (let index = 0; index < 110; index++) workout('2026-01-01T10:00:00Z', 30_000);
  assert.equal(store.similarRuns(30_000).length, 110, 'An edition from years ago can still be chosen');
});

test('a run without its analysis is timed with pauses from the Suunto record', (t) => {
  const { store, db, workout, race } = races(t);
  const raceId = race();
  const startTime = at('2026-05-10T08:00:00Z');
  const run = workout('2026-05-10T08:00:00Z', 10_000, { metrics: null, status: 'queued', cloud: { startTime, stopTime: startTime + 3_300_500 } });
  const elapsed = () => store.race(raceId, at('2026-05-10T12:00:00Z')).result.elapsedSeconds;
  assert.equal(elapsed(), 3300.5);
  db.prepare("UPDATE workouts SET result_json = '{\"metrics\":{\"elapsedSeconds\":3301}}' WHERE id = ?").run(run);
  assert.equal(elapsed(), 3301);
});

test('a race with its run linked is over the same day', (t) => {
  const { store, workout, race } = races(t);
  const morning = at('2026-05-10T07:00:00Z');
  const [raceId, later] = [race(), race({ name: 'Later', date: '2026-06-01' })];
  const training = workout('2026-05-09T08:00:00Z', 5_000, { sport: 'Trail running' });
  const ahead = () => store.analysisInput(training, 1, false, morning).races.next.name;
  assert.equal(ahead(), details.name);
  assert(store.assessmentInput(raceId, morning));
  assert(store.requestAssessment(raceId, morning).queued);
  workout('2026-05-10T05:00:00Z', 10_100);
  assert.equal(ahead(), 'Later');
  assert.equal(store.assessmentInput(raceId, morning), null);
  assert.deepEqual(store.requestAssessment(raceId, morning), { error: 'past' });
  assert(store.requestAssessment(later, morning).queued);
});

test('a reference merged into another record leaves the assessment current', (t) => {
  const { store, db, workout, race } = races(t);
  const now = at('2026-05-01T12:00:00Z');
  const [reference, kept] = [workout('2026-04-01T08:00:00Z', 10_000), workout('2026-04-01T08:00:00Z', 10_000)];
  const raceId = race({ referenceWorkoutId: reference });
  const revision = () => store.assessmentInput(raceId, now).revision;
  const before = revision();
  db.prepare('UPDATE workouts SET alias_of = ? WHERE id = ?').run(kept, reference);
  store.saveRace({ ...details, referenceWorkoutId: kept }, raceId);
  assert.equal(revision(), before);
  store.saveRace({ ...details, referenceWorkoutId: workout('2026-03-01T08:00:00Z', 10_000) }, raceId);
  assert.equal(revision(), before + 1);
  store.saveRace(details, raceId);
  assert.equal(revision(), before + 2);
});

test('while the keys are locked only the analysis of a local file runs', (t) => {
  const { store, db, workout } = races(t);
  const now = 1000;
  const [cloud, local] = [workout('2026-04-01T08:00:00Z', 10_000), workout('2026-04-02T08:00:00Z', 10_000)];
  store.requestInterpretation(cloud, now);
  store.requestRaceLookup('https://race.example/', now);
  store.synchronize(now);
  const analyze = db.prepare("INSERT INTO jobs(kind, workout_id, status, cloud, available_at, priority) VALUES ('analyze', ?, 'queued', ?, 0, 9)");
  analyze.run(cloud, 1);
  assert.equal(store.claim(now, lease, 0, true), undefined);
  analyze.run(local, 0);
  assert.equal(store.claim(now, lease, 0, true).workout_id, local);
  assert.equal(store.claim(now, lease, 0, true), undefined);
  assert.equal([1, 2, 3, 4].filter(() => store.claim(now, lease)).length, 4, 'The others wait for the password');
});

test('an interpretation gets the workouts of all sports from the 14 days before it', (t) => {
  const { store, workout } = races(t);
  workout('2026-05-05T09:00:00Z', 10_000);
  workout('2026-05-06T11:00:00Z', 30_000, { sport: 'Cycling' });
  const run = workout('2026-05-20T10:00:00Z', 8_000);
  workout('2026-05-19T10:00:00Z', 12_000, { sport: 'Running' });
  workout('2026-05-21T10:00:00Z', 5_000, { sport: 'Walking' });
  const { recentWorkouts } = store.analysisInput(run, 1, true);
  assert.deepEqual(recentWorkouts.map(({ sport, distanceM }) => [sport, distanceM]), [['Running', 12_000], ['Cycling', 30_000]]);
  assert.equal(store.analysisInput(run, 1).recentWorkouts, undefined);
  assert.equal(store.analysisInput(run, 1).previousWorkouts, undefined);
  // 23:30 UTC on May 21 is already May 22 in Warsaw.
  assert.deepEqual(['2026-05-20T11:00:00Z', '2026-05-21T23:30:00Z'].map((time) => store.analysisInput(run, 1, true, at(time)).daysAgo), [0, 2]);
});

test('earlier workouts count once, and recent ones are dated by calendar days', (t) => {
  const { store, workout } = races(t);
  const trail = { sport: 'Trail running' };
  // 9:00 in Warsaw. The night run before it started 10 hours earlier, at 23:00 on the day before.
  const run = workout('2026-05-20T07:00:00Z', 10_000);
  workout('2026-05-20T06:57:00Z', 10_000);
  workout('2026-05-20T03:00:00Z', 4_000);
  workout('2026-05-19T21:00:00Z', 5_000);
  workout('2026-05-18T07:00:00Z', 7_000);
  workout('2026-05-18T07:02:00Z', 7_100, { metrics: { ascentM: 50 } });
  workout('2026-05-18T07:01:00Z', 7_000, trail);
  workout('2026-03-01T07:00:00Z', 9_000);
  const { recentWorkouts, previousWorkouts } = store.analysisInput(run, 1, true);
  assert.deepEqual(recentWorkouts.map(({ daysBefore, distanceM }) => [daysBefore, distanceM]), [[0, 4_000], [1, 5_000], [2, 7_100]]);
  assert.deepEqual(previousWorkouts.map(({ sport, distanceM }) => [sport, distanceM]),
    [['Running', 4_000], ['Running', 5_000], ['Running', 7_100], ['Running', 9_000]]);
});

test('an interpretation gets the races still ahead today and never their date or link', (t) => {
  const { store, workout, race } = races(t);
  const run = workout('2026-03-01T10:00:00Z', 8_000);
  assert.deepEqual(store.analysisInput(run, 1).races, { thisRace: null, next: null, nextMain: null });
  race({ name: 'Past', date: '2026-02-01', main: true });
  race({ name: 'Same day', date: '2026-03-01', distanceM: 40_000, main: true });
  race({ name: 'Later main', date: '2026-06-01', main: true });
  race({ name: 'Near', date: '2026-03-31', url: 'https://race.example/', comment: 'Hills', goalSeconds: 3000, ascentM: 50 });
  race({ name: 'Near main', date: '2026-05-01', main: true });
  const on = (workoutId, time) => store.analysisInput(workoutId, 1, true, at(time)).races;
  const around = on(run, '2026-03-04T12:00:00Z');
  assert.equal(around.thisRace, null);
  assert.deepEqual(around.next, {
    name: 'Near', comment: 'Hills', terrain: 'trail', distanceM: 10_000, ascentM: 50, goalSeconds: 3000, main: false, days: 27,
  });
  assert.deepEqual([around.nextMain.name, around.nextMain.days], ['Near main', 58]);
  const april = workout('2026-04-30T23:00:00Z', 8_000);
  assert.equal(on(april, '2026-05-02T12:00:00Z').next.name, 'Later main', 'It is already May 1 in Warsaw');
  assert.equal(on(april, '2026-05-02T12:00:00Z').nextMain, null, 'The next race is the main one');
  const march = workout('2026-03-20T10:00:00Z', 8_000);
  assert.deepEqual([on(march, '2026-03-31T12:00:00Z').next.name, on(march, '2026-03-31T12:00:00Z').next.days], ['Near', 0]);
  assert.equal(on(march, '2026-04-01T12:00:00Z').next.name, 'Near main', 'A race that is over is not ahead');
  assert.equal(on(march, '2026-04-17T12:00:00Z').next.name, 'Near main');
  assert.equal(on(march, '2026-04-18T12:00:00Z').next, null, 'An older workout says nothing about the races ahead');
});

test('requests about races, pages, workouts and synchronization stay apart', (t) => {
  const { store, workout, race } = races(t);
  const now = at('2026-05-01T12:00:00Z');
  const [first, second] = [race(), race()];
  const run = workout('2026-04-01T10:00:00Z', 8_000);
  const link = 'https://race.example/';
  const requests = [
    () => store.requestAssessment(first, now), () => store.requestAssessment(second, now),
    () => store.requestAssessment(first, now, 'pl', 'claude'), () => store.requestInterpretation(run, now),
    () => store.requestRaceLookup(link, now), () => store.requestRaceLookup(link + 'other', now), () => store.synchronize(now),
  ];
  const jobs = requests.map((request) => request());
  assert(jobs.every((job) => job.queued));
  assert.equal(new Set(jobs.map((job) => job.id)).size, jobs.length);
  assert.deepEqual(requests.map((request) => request()), jobs.map((job) => ({ id: job.id, queued: false })));
  for (;;) {
    const job = store.claim(now, lease);
    if (!job) break;
    store.failed(job, { code: 'SYNTHETIC', message: 'Synthetic failure' }, now);
  }
  assert.deepEqual(store.jobErrors().map((job) => [job.id, job.raceId, job.raceName, job.workoutId]), [
    [jobs[6].id, null, null, null], [jobs[3].id, null, null, run],
    [jobs[2].id, first, details.name, null], [jobs[1].id, second, details.name, null], [jobs[0].id, first, details.name, null],
  ]);
  assert.equal(store.status().jobs.failed, 5, 'Failed page lookups are shown in the form only');
  assert.deepEqual(store.raceLookup(jobs[4].id), { status: 'failed', error: 'Synthetic failure', page: null });
  assert.equal(store.raceLookup(jobs[0].id), undefined);
  assert.equal(store.syncResult(jobs[0].id), undefined);
  assert(store.requestAssessment(first, now).queued);
  assert.deepEqual(store.jobErrors().map((job) => job.id), [jobs[6].id, jobs[3].id, jobs[2].id, jobs[1].id], 'Only the repeated request is replaced');
  assert(store.requestRaceLookup(link, now).queued);
  assert.equal(store.raceLookup(jobs[4].id).status, 'failed');
  assert.equal(store.status().historyDownloaded, false);
  assert.equal(store.status().lastSyncResult.id, jobs[6].id);
  assert.equal(store.race(first, now).assessments.claude.error, 'Synthetic failure');
  assert.equal(store.race(first, now).assessments.openai.status, 'queued');
});

test('a page lookup keeps what was read', (t) => {
  const { store } = races(t);
  const { id: jobId } = store.requestRaceLookup('https://race.example/', 1000, 'claude');
  assert.deepEqual(store.raceLookup(jobId), { status: 'queued', error: null, page: null });
  const job = store.claim(1000, lease);
  assert.deepEqual([job.link, job.race_id, job.workout_id, job.provider], ['https://race.example/', null, null, 'claude']);
  const page = { event: 'Example Run', date: null, courses: [{ name: '10 km', distanceM: 10_000, ascentM: null, terrain: 'road' }] };
  assert(store.finishRaceLookup(job, page, 1001));
  assert.deepEqual(store.raceLookup(jobId), { status: 'done', error: null, page });
});

test('an assessment gets the preparation of all sports and of the reference run', (t) => {
  const { store, workout, race } = races(t);
  const now = at('2026-05-01T12:00:00Z');
  const reference = workout('2025-03-10T09:00:00Z', 9_800, { metrics: { elapsedSeconds: 3100, ascentM: 90 } });
  workout('2025-03-09T09:00:00Z', 5_000);
  workout('2025-12-15T09:00:00Z', 0, { sport: 'Gym', metrics: { hrTss: 20 } });
  workout('2025-12-01T09:00:00Z', 5_000, { status: 'failed' });
  workout('2026-04-30T12:00:00Z', 40_000, { sport: 'Cycling', metrics: { ascentM: 300, hrTss: 60 } });
  workout('2024-12-16T08:00:00Z', 5_000);
  const raceId = race({ url: 'https://race.example/', referenceWorkoutId: reference });
  const { input } = store.assessmentInput(raceId, now);
  assert.deepEqual(input.race, {
    name: details.name, comment: '', terrain: 'trail', distanceM: 10_000, ascentM: null, goalSeconds: null, main: false, days: 9,
  });
  assert.deepEqual(input.workouts.map((item) => item.sport), ['Cycling', 'Gym']);
  assert.deepEqual({ ...input.workouts[0] },
    { daysBefore: 1, sport: 'Cycling', distanceM: 40_000, activeSeconds: 3000, ascentM: 300, avgHr: 150, hrTss: 60, workoutRecoverySeconds: null });
  const { workouts, ...run } = input.reference;
  assert.deepEqual(run, { daysAgo: 417, distanceM: 9_800, elapsedSeconds: 3100, ascentM: 90, avgHr: 150 });
  assert.deepEqual(workouts.map((item) => item.daysBefore), [1]);
  assert.equal(store.assessmentInput(race(), now).input.reference, null);
});

test('an assessment is refused after the race day and without a model', (t) => {
  const { store, race } = races(t);
  const raceId = race();
  assert(store.requestAssessment(raceId, at('2026-05-10T21:59:00Z')).queued);
  assert.deepEqual(store.requestAssessment(raceId, at('2026-05-10T22:01:00Z')), { error: 'past' });
  assert.equal(store.assessmentInput(raceId, at('2026-05-10T22:01:00Z')), null);
  assert.deepEqual(store.requestAssessment(id(999)), { error: 'missing' });
  store.setInterpretationAvailable('claude', false);
  assert.deepEqual(store.requestAssessment(raceId, at('2026-05-01T12:00:00Z'), 'en', 'claude'), { error: 'unavailable' });
  assert.deepEqual(store.requestRaceLookup('https://race.example/', 1000, 'claude'), { error: 'unavailable' });
});

test('an assessment of a race edited meanwhile is not saved', (t) => {
  const { store, race } = races(t);
  const now = at('2026-05-01T12:00:00Z');
  const raceId = race();
  const start = () => {
    store.requestAssessment(raceId, now);
    return store.claim(now, lease);
  };
  let job = start();
  let { revision } = store.assessmentInput(raceId, now);
  assert(store.finishAssessment(job, 'First text', revision, now + 1));
  const saved = store.race(raceId, now).assessments.openai;
  assert.deepEqual([saved.result.text, saved.result.createdAt, saved.status, saved.error], ['First text', now + 1, 'ready', null]);
  store.saveRace(details, raceId);
  assert.equal(store.race(raceId, now).assessments.openai.result.stale, false, 'Saving without a change keeps it current');
  job = start();
  ({ revision } = store.assessmentInput(raceId, now));
  store.saveRace({ ...details, distanceM: 21_097.5 }, raceId);
  assert.equal(store.finishAssessment(job, 'Stale text', revision, now + 2), false);
  const { openai } = store.race(raceId, now).assessments;
  assert.deepEqual([openai.result.text, openai.result.stale, openai.status, openai.error],
    ['First text', true, 'failed', 'The race was changed or removed. Request a new assessment.']);
  assert.equal(store.jobErrors()[0].raceId, raceId);
  job = start();
  ({ revision } = store.assessmentInput(raceId, now));
  store.setRaceResult(raceId, 'none', null);
  assert(store.finishAssessment(job, 'Second text', revision, now + 3), 'The result link does not change the assessed race');
  const { result } = store.race(raceId, now).assessments.openai;
  assert.deepEqual([result.text, result.stale], ['Second text', false]);
});

test('deleting a race removes its assessments and stops its running request', (t) => {
  const { store, db, race } = races(t);
  const now = at('2026-05-01T12:00:00Z');
  const [raceId, other] = [race(), race()];
  store.requestAssessment(raceId, now);
  const finished = store.claim(now, lease);
  store.finishAssessment(finished, 'Synthetic text', store.assessmentInput(raceId, now).revision, now);
  store.requestAssessment(raceId, now);
  store.requestAssessment(other, now);
  const job = store.claim(now, lease);
  assert.equal(job.race_id, raceId);
  const { revision } = store.assessmentInput(raceId, now);
  assert.equal(store.deleteRace(raceId), true);
  assert.equal(store.deleteRace(raceId), false);
  assert.equal(store.extend(job, now, lease), false, 'The worker aborts a request that lost its job');
  assert.equal(store.finishAssessment(job, 'Late text', revision, now + 1), false);
  store.failed(job, { code: 'SYNTHETIC', message: 'Synthetic failure' }, now + 1);
  assert.deepEqual(store.jobErrors(), []);
  assert.equal(db.prepare('SELECT count(*) AS count FROM race_assessments').get().count, 0);
  assert.deepEqual(db.prepare('SELECT race_id FROM jobs').all().map((row) => row.race_id), [other]);
  assert.equal(store.claim(now, lease).race_id, other);
});
