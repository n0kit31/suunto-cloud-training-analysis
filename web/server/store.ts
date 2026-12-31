import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { VaultState } from '../../suunto_cloud/storage/vault.mjs';
import type { Language } from '../shared/language.ts';
import type { Provider } from '../shared/providers.ts';
import { isRaceOver } from '../shared/races.ts';
import type { Race, RaceDetail, RaceFields, RaceLookup, RacePage, RaceRun, ResultMode, Terrain } from '../shared/races.ts';
import type { Analysis, CloudIndex, Fields, PreparationWorkout, RaceAssessmentInput } from './contracts.ts';
import {
  daysBetween, distanceTolerance, isRun, localDays, matchResults, raceContext, workoutRaces,
} from './races.ts';
import { dayMilliseconds, distinctWorkouts, earlierWorkouts, recentDays, trainingHistoryDays } from './training-context.ts';
import type { PreviousWorkout } from './training-context.ts';

export const dataDirectory = resolve(process.env.SUUNTO_WEB_DATA || '/data');
export const uploadDirectory = join(dataDirectory, 'uploads');
export const artifactDirectory = join(dataDirectory, 'artifacts');
const referencePreparationDays = 84;
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function isId(value: string) {
  return idPattern.test(value);
}

type Kind = 'sync' | 'analyze' | 'interpret';
type JobState = 'queued' | 'running' | 'done' | 'failed' | 'superseded';

export interface Job {
  id: number;
  kind: Kind;
  workout_id: string | null;
  race_id: string | null;
  link: string | null;
  status: JobState;
  cloud: number;
  attempts: number;
  lease: string;
  analysis_version: number | null;
  language: Language;
  provider: Provider;
  include_history: number;
  history_days: number | null;
}

export interface WorkoutRow {
  id: string;
  alias_of: string | null;
  source: 'suunto' | 'fit';
  source_key: string | null;
  started_at: number;
  sport: string;
  distance_m: number | null;
  active_seconds: number | null;
  avg_hr: number | null;
  modified_at: number | null;
  cloud_json: string | null;
  upload_id: string | null;
  fit_sha: string | null;
  status: 'queued' | 'running' | 'ready' | 'failed';
  error: string | null;
  result_json: string | null;
  artifact_id: string | null;
  device_model: string | null;
  analysis_version: number;
}

type RaceRow = {
  id: string;
  name: string;
  date: string;
  terrain: Terrain;
  distance_m: number;
  ascent_m: number | null;
  goal_seconds: number | null;
  main: number;
  comment: string;
  url: string;
  reference_workout_id: string | null;
  result_mode: ResultMode;
  result_workout_id: string | null;
  revision: number;
};

// Suunto keeps these estimates in the workout record, not in the FIT, so stored workouts need no new analysis.
function watchEstimates(cloudJson: string | null): Fields {
  const cloud = cloudJson ? JSON.parse(cloudJson) as { extensions?: Fields[] } : null;
  const extension = (type: string) => cloud?.extensions?.find((extension) => extension.type === type);
  const summary = extension('SummaryExtension');
  const zones = (extension('IntensityExtension')?.zones as { heartRate?: Record<string, { lowerLimit?: unknown }> } | null)?.heartRate;
  return {
    ...(summary && {
      enduranceEndPercent: summary.finalEndurance,
      enduranceLowestPercent: summary.minimumEndurance,
      enduranceDistanceM: summary.curEnduranceDistance,
      thresholdHr: summary.lacticThHr,
      pte: summary.pte,
    }),
    // Where the user's Suunto heart-rate zones 2 to 5 start; the route is colored by them.
    ...(zones && { hrZones: ['zone2', 'zone3', 'zone4', 'zone5'].map((zone) => zones[zone]?.lowerLimit) }),
  };
}

export function workoutSummary(row: WorkoutRow) {
  return {
    id: row.id, startedAt: row.started_at, sport: row.sport, distanceM: row.distance_m,
    activeSeconds: row.active_seconds, avgHr: row.avg_hr, source: row.source, status: row.status,
    error: row.error,
  };
}

const schema = `
  CREATE TABLE IF NOT EXISTS settings (
    name TEXT PRIMARY KEY, value TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS workouts (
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
    interpreted_version INTEGER
  ) STRICT;
  CREATE INDEX IF NOT EXISTS workouts_started
    ON workouts(started_at DESC, id) WHERE alias_of IS NULL;
  CREATE INDEX IF NOT EXISTS workouts_sport_started
    ON workouts(sport, started_at DESC, id) WHERE alias_of IS NULL;
  CREATE INDEX IF NOT EXISTS workouts_fit_sha
    ON workouts(fit_sha) WHERE alias_of IS NULL;
  CREATE TABLE IF NOT EXISTS jobs (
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
    error TEXT
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS jobs_one_active
    ON jobs(kind, coalesce(workout_id, '')) WHERE status IN ('queued', 'running');
  CREATE INDEX IF NOT EXISTS jobs_queued
    ON jobs(priority, id) WHERE status = 'queued';
  CREATE INDEX IF NOT EXISTS jobs_workout
    ON jobs(workout_id, kind, id DESC);
`;

const syncJobsSchema = `
  CREATE TABLE sync_analysis_jobs (
    sync_id INTEGER NOT NULL REFERENCES jobs(id),
    analysis_id INTEGER NOT NULL REFERENCES jobs(id),
    is_new INTEGER NOT NULL CHECK (is_new IN (0, 1)),
    PRIMARY KEY (sync_id, analysis_id)
  ) STRICT;
`;

const racesSchema = `
  CREATE TABLE races (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (name <> ''),
    date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    terrain TEXT NOT NULL CHECK (terrain IN ('road', 'trail', 'mountain')),
    distance_m REAL NOT NULL CHECK (distance_m > 0),
    ascent_m INTEGER CHECK (ascent_m >= 0),
    goal_seconds INTEGER CHECK (goal_seconds > 0),
    main INTEGER NOT NULL CHECK (main IN (0, 1)),
    comment TEXT NOT NULL,
    url TEXT NOT NULL,
    reference_workout_id TEXT REFERENCES workouts(id),
    result_mode TEXT NOT NULL DEFAULT 'auto' CHECK (result_mode IN ('auto', 'manual', 'none')),
    result_workout_id TEXT REFERENCES workouts(id),
    revision INTEGER NOT NULL DEFAULT 1,
    CHECK ((result_mode = 'manual') = (result_workout_id IS NOT NULL))
  ) STRICT;
  CREATE INDEX races_date ON races(date, id);
  CREATE TABLE race_assessments (
    race_id TEXT NOT NULL REFERENCES races(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider IN ('openai', 'claude')),
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (race_id, provider)
  ) STRICT;
  ALTER TABLE jobs ADD COLUMN race_id TEXT REFERENCES races(id) ON DELETE CASCADE;
  ALTER TABLE jobs ADD COLUMN link TEXT;
  ALTER TABLE jobs ADD COLUMN result TEXT;
  DROP INDEX jobs_one_active;
  CREATE UNIQUE INDEX jobs_one_active
    ON jobs(kind, coalesce(workout_id, ''), coalesce(race_id, ''), coalesce(link, ''), provider)
    WHERE status IN ('queued', 'running');
  CREATE INDEX jobs_race ON jobs(race_id, id DESC) WHERE race_id IS NOT NULL;
`;

const runColumns = `id, started_at AS startedAt, sport, distance_m AS distanceM,
  coalesce(json_extract(result_json, '$.metrics.elapsedSeconds'),
    (json_extract(cloud_json, '$.stopTime') - json_extract(cloud_json, '$.startTime')) / 1000.0, active_seconds) AS elapsedSeconds,
  json_extract(result_json, '$.metrics.ascentM') AS ascentM`;

export class Store {
  private db: DatabaseSync;

  constructor(directory = dataDirectory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(directory, 'library.sqlite'), { timeout: 3_000 });
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.db.function('is_run', { deterministic: true }, (sport) => Number(isRun(String(sport))));
    this.transaction(() => {
      const { user_version: version } = this.db.prepare('PRAGMA user_version').get()!;
      if (version === 0) {
        this.db.exec(schema);
      }
      if (version === 0 || version === 1) {
        this.db.exec(syncJobsSchema);
      }
      if (version === 0 || version === 1 || version === 2) {
        this.db.exec(`
          ALTER TABLE jobs ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'pl'));
        `);
      }
      if (typeof version === 'number' && version >= 0 && version < 4) {
        this.db.exec(`
          ALTER TABLE jobs ADD COLUMN provider TEXT NOT NULL DEFAULT 'openai' CHECK (provider IN ('openai', 'claude'));
          DROP INDEX jobs_one_active;
          CREATE UNIQUE INDEX jobs_one_active ON jobs(kind, coalesce(workout_id, ''), provider)
            WHERE status IN ('queued', 'running');
          CREATE TABLE interpretations (
            workout_id TEXT NOT NULL REFERENCES workouts(id),
            provider TEXT NOT NULL CHECK (provider IN ('openai', 'claude')),
            text TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            analysis_version INTEGER NOT NULL,
            PRIMARY KEY (workout_id, provider)
          ) STRICT;
          INSERT INTO interpretations(workout_id, provider, text, created_at, analysis_version)
            SELECT id, 'openai', interpretation, coalesce(interpreted_at, started_at), coalesce(interpreted_version, 0)
            FROM workouts WHERE interpretation IS NOT NULL AND interpretation <> '';
        `);
      }
      if (typeof version === 'number' && version >= 0 && version < 5) {
        this.db.exec(`
          ALTER TABLE jobs ADD COLUMN dismissed INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0, 1));
          CREATE INDEX jobs_visible_errors ON jobs(id DESC) WHERE status = 'failed' AND dismissed = 0;
          ALTER TABLE workouts ADD COLUMN device_model TEXT;
          CREATE INDEX workouts_device_backfill ON workouts(started_at DESC)
            WHERE alias_of IS NULL AND device_model IS NULL AND artifact_id IS NOT NULL;
          PRAGMA user_version = 5;
        `);
      }
      if (typeof version === 'number' && version >= 0 && version < 6) {
        this.db.exec(`
          ALTER TABLE workouts ADD COLUMN device_retry_at INTEGER NOT NULL DEFAULT 0;
          UPDATE workouts SET device_model = NULL WHERE device_model = '';
          PRAGMA user_version = 6;
        `);
      }
      if (typeof version === 'number' && version >= 0 && version < 7) {
        this.db.exec(`
          ALTER TABLE jobs ADD COLUMN include_history INTEGER NOT NULL DEFAULT 0 CHECK (include_history IN (0, 1));
          ALTER TABLE jobs ADD COLUMN history_days INTEGER CHECK (history_days BETWEEN 1 AND 366);
          PRAGMA user_version = 7;
        `);
      }
      if (typeof version === 'number' && version >= 0 && version < 8) {
        this.db.exec(racesSchema + 'PRAGMA user_version = 8;');
      } else if (version !== 8) {
        throw new Error('Unsupported database schema.');
      }
    });
  }

  close() {
    this.db.close();
  }

  private transaction<T>(operation: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  setting<T>(name: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE name = ?').get(name);
    return row ? JSON.parse(row.value as string) as T : fallback;
  }

  setSetting(name: string, value: unknown) {
    this.db.prepare(`
      INSERT INTO settings(name, value) VALUES (?, ?)
      ON CONFLICT(name) DO UPDATE SET value = excluded.value
    `).run(name, JSON.stringify(value));
  }

  status() {
    const jobs = { queued: 0, running: 0, failed: 0 };
    const counts = this.db.prepare(`
      SELECT status, count(*) AS count FROM jobs
      WHERE status IN ('queued', 'running', 'failed') AND dismissed = 0 GROUP BY status
    `).all() as { status: keyof typeof jobs; count: number }[];
    for (const row of counts) jobs[row.status] = row.count;
    const pending = this.db.prepare(`
      SELECT
        count(*) FILTER (WHERE kind = 'sync') AS scans,
        count(*) FILTER (WHERE kind = 'analyze' AND cloud = 1) AS cloud,
        count(*) FILTER (WHERE kind = 'analyze' AND cloud = 0) AS local
      FROM jobs WHERE status IN ('queued', 'running')
    `).get() as { scans: number; cloud: number; local: number };
    const authorized = this.setting<boolean | null>('authorized', null);
    const blockedUntil = this.setting('cloudBlockedUntil', 0);
    const keyProtection = this.setting<VaultState | null>('keyProtection', null);
    const syncPhase = pending.scans + pending.cloud === 0 ? 'idle'
      : keyProtection === 'locked' ? 'locked'
      : authorized === false && pending.scans === 0 ? 'authorization'
      : blockedUntil > Date.now() ? 'rate-limit'
      : pending.scans > 0 ? 'listing' : 'analyzing';
    return {
      lastSyncedAt: this.setting<number | null>('lastSyncedAt', null),
      lastSyncResult: this.lastSyncResult(),
      historyDownloaded: this.historyDownloaded(),
      authorized,
      keyProtection,
      interpretationAvailable: this.interpretationAvailable('openai'),
      interpretationAvailability: {
        openai: this.interpretationAvailable('openai'), claude: this.interpretationAvailable('claude'),
      },
      timeZone: this.setting<string | null>('timeZone', null),
      error: this.setting<string | null>('syncError', null),
      jobs,
      trainingWork: {
        syncPhase,
        localPending: pending.local,
        retryAt: syncPhase === 'rate-limit' ? blockedUntil : null,
      },
    };
  }

  jobErrors() {
    return this.db.prepare(`
      SELECT jobs.id, jobs.kind, jobs.provider, jobs.error, jobs.available_at AS scheduledAt,
        coalesce(workouts.alias_of, workouts.id) AS workoutId, workouts.sport,
        races.id AS raceId, races.name AS raceName
      FROM jobs LEFT JOIN workouts ON workouts.id = jobs.workout_id LEFT JOIN races ON races.id = jobs.race_id
      WHERE jobs.status = 'failed' AND jobs.dismissed = 0 ORDER BY jobs.id DESC
    `).all();
  }

  dismissJobErrors(id?: number) {
    if (id === undefined) {
      this.db.prepare("UPDATE jobs SET dismissed = 1 WHERE status = 'failed' AND dismissed = 0").run();
      return;
    }
    this.db.prepare("UPDATE jobs SET dismissed = 1 WHERE id = ? AND status = 'failed' AND dismissed = 0").run(id);
  }

  list(filters: { limit: number; offset: number; sport?: string; from?: number; to?: number }) {
    const conditions = ['alias_of IS NULL'];
    const args: (string | number)[] = [];
    for (const [clause, value] of [
      ['sport = ?', filters.sport],
      ['started_at >= ?', filters.from],
      ['started_at < ?', filters.to],
    ] as const) {
      if (value !== undefined) {
        conditions.push(clause);
        args.push(value);
      }
    }
    const where = conditions.join(' AND ');
    const rows = this.db.prepare(`
      SELECT id, started_at, sport, distance_m, active_seconds, avg_hr, source, status, error
      FROM workouts WHERE ${where} ORDER BY started_at DESC, id LIMIT ? OFFSET ?
    `).all(...args, filters.limit, filters.offset) as unknown as WorkoutRow[];
    const total = this.db.prepare(`SELECT count(*) AS total FROM workouts WHERE ${where}`)
      .get(...args)!.total as number;
    const sports = this.db.prepare(`
      SELECT DISTINCT sport FROM workouts WHERE alias_of IS NULL ORDER BY sport
    `).all().map((row) => row.sport as string);
    return { workouts: rows.map(workoutSummary), total, sports };
  }

  distanceSports() {
    // shortcut: series order follows all-time distance, so colours can shift when two sports swap rank; store an order if that bothers.
    return this.db.prepare(`
      SELECT sport FROM workouts WHERE alias_of IS NULL AND distance_m > 0
      GROUP BY sport ORDER BY sum(distance_m) DESC, sport
    `).all().map((row) => row.sport as string);
  }

  distances(from: number, to: number) {
    return this.db.prepare(`
      SELECT started_at AS startedAt, sport, distance_m AS distanceM FROM workouts
      WHERE alias_of IS NULL AND distance_m > 0 AND started_at >= ? AND started_at < ?
    `).all(from, to) as unknown as { startedAt: number; sport: string; distanceM: number }[];
  }

  workout(id: string): WorkoutRow | undefined {
    if (!isId(id)) return undefined;
    return this.db.prepare(`
      SELECT * FROM workouts WHERE id = (SELECT coalesce(alias_of, id) FROM workouts WHERE id = ?)
    `).get(id) as WorkoutRow | undefined;
  }

  detail(id: string) {
    const row = this.workout(id);
    if (!row) return undefined;
    const analysis = row.result_json ? JSON.parse(row.result_json) as Analysis : null;
    const interpretations = { openai: this.interpretation(row, 'openai'), claude: this.interpretation(row, 'claude') };
    const race = this.races().find((race) => race.result?.id === row.id);
    return {
      ...workoutSummary(row),
      metrics: { ...analysis?.metrics, ...watchEstimates(row.cloud_json) },
      laps: analysis?.laps ?? [],
      observations: analysis?.observations ?? [],
      chart: Boolean(analysis?.chart && row.artifact_id),
      analysisVersion: row.analysis_version,
      deviceModel: row.device_model || null,
      race: race ? { id: race.id, name: race.name } : null,
      interpretations,
      interpretation: interpretations.openai.result,
      interpretationStatus: interpretations.openai.status,
      interpretationError: interpretations.openai.error,
    };
  }

  nextDeviceBackfill(now: number) {
    return this.db.prepare(`
      SELECT id, artifact_id FROM workouts
      WHERE alias_of IS NULL AND device_model IS NULL AND artifact_id IS NOT NULL AND device_retry_at <= ?
      ORDER BY started_at DESC LIMIT 1
    `).get(now) as { id: string; artifact_id: string } | undefined;
  }

  finishDeviceBackfill(id: string, artifact: string, model: string | null) {
    this.db.prepare(`
      UPDATE workouts SET device_model = ? WHERE id = ? AND artifact_id = ? AND device_model IS NULL
    `).run(model ?? '', id, artifact);
  }

  deferDeviceBackfill(id: string, artifact: string, retryAt: number) {
    this.db.prepare(`
      UPDATE workouts SET device_retry_at = ? WHERE id = ? AND artifact_id = ? AND device_model IS NULL
    `).run(retryAt, id, artifact);
  }

  private interpretation(workout: WorkoutRow, provider: Provider) {
    const saved = this.db.prepare(`
      SELECT text, created_at, analysis_version FROM interpretations WHERE workout_id = ? AND provider = ?
    `).get(workout.id, provider);
    return {
      result: saved ? { text: saved.text, createdAt: saved.created_at, stale: saved.analysis_version !== workout.analysis_version } : null,
      ...this.lastRequest('workout_id', workout.id, provider),
    };
  }

  private lastRequest(subject: 'workout_id' | 'race_id', id: string, provider: Provider) {
    const job = this.db.prepare(`
      SELECT status, error FROM jobs
      WHERE kind = 'interpret' AND ${subject} = ? AND provider = ? AND dismissed = 0 ORDER BY id DESC LIMIT 1
    `).get(id, provider) as { status: JobState; error: string | null } | undefined;
    return { status: job?.status === 'done' ? 'ready' : job?.status, error: job?.error };
  }

  private localDays() {
    return localDays(this.setting<string | undefined>('timeZone', undefined));
  }

  private raceRun(id: string | null) {
    return (this.db.prepare(`
      SELECT ${runColumns} FROM workouts WHERE id = (SELECT coalesce(alias_of, id) FROM workouts WHERE id = ?)
    `).get(id) ?? null) as RaceRun | null;
  }

  /** Runs from the day before to the day after, newest first. */
  runsNear(date: string, day = this.localDays()) {
    const start = Date.parse(date);
    const runs = this.db.prepare(`
      SELECT ${runColumns} FROM workouts
      WHERE alias_of IS NULL AND started_at >= ? AND started_at < ? AND is_run(sport)
      ORDER BY started_at DESC, id
    `).all(start - 2 * dayMilliseconds, start + 3 * dayMilliseconds) as unknown as RaceRun[];
    return runs.filter((run) => Math.abs(daysBetween(date, day(run.startedAt))) <= 1);
  }

  similarRuns(distanceM: number) {
    return this.db.prepare(`
      SELECT ${runColumns} FROM workouts WHERE alias_of IS NULL AND distance_m BETWEEN ? AND ? AND is_run(sport)
      ORDER BY started_at DESC, id
    `).all(distanceM * (1 - distanceTolerance), distanceM * (1 + distanceTolerance)) as unknown as RaceRun[];
  }

  races(now = Date.now()): Race[] {
    const day = this.localDays();
    const today = day(now);
    const rows = this.db.prepare('SELECT * FROM races ORDER BY date, id').all() as unknown as RaceRow[];
    const chosen = new Map(rows.map((row) => [row.id, this.raceRun(row.result_workout_id)]));
    const taken = new Set([...chosen.values()].map((run) => run?.id));
    const automatic = matchResults(rows.filter((row) => row.result_mode === 'auto' && row.date <= today)
      .flatMap((row) => this.runsNear(row.date, day).filter((run) => day(run.startedAt) === row.date).map((run) => ({
        raceId: row.id, run, distance: Math.abs((run.distanceM ?? 0) - row.distance_m),
      })).filter(({ run, distance }) => !taken.has(run.id) && distance <= row.distance_m * distanceTolerance)));
    return rows.map((row) => {
      const reference = this.raceRun(row.reference_workout_id);
      return {
        id: row.id, name: row.name, date: row.date, terrain: row.terrain, distanceM: row.distance_m,
        ascentM: row.ascent_m, goalSeconds: row.goal_seconds, main: row.main === 1, comment: row.comment, url: row.url,
        referenceWorkoutId: reference?.id ?? null, daysUntil: daysBetween(today, row.date), resultMode: row.result_mode,
        result: chosen.get(row.id) ?? automatic.get(row.id) ?? null, reference,
      };
    });
  }

  race(id: string, now = Date.now()): RaceDetail | undefined {
    const race = this.races(now).find((race) => race.id === id);
    return race && { ...race, assessments: { openai: this.assessment(id, 'openai'), claude: this.assessment(id, 'claude') } };
  }

  private assessment(raceId: string, provider: Provider) {
    const saved = this.db.prepare(`
      SELECT text, created_at AS createdAt, saved.revision <> races.revision AS stale
      FROM race_assessments AS saved JOIN races ON races.id = race_id WHERE race_id = ? AND provider = ?
    `).get(raceId, provider) as { text: string; createdAt: number; stale: number } | undefined;
    return { result: saved ? { ...saved, stale: saved.stale === 1 } : null, ...this.lastRequest('race_id', raceId, provider) };
  }

  /** Creates a race, or replaces the details of the one with this id. */
  saveRace(fields: RaceFields, id?: string) {
    return this.transaction(() => {
      const reference = this.raceRun(fields.referenceWorkoutId);
      if (fields.referenceWorkoutId !== null && !(reference && isRun(reference.sport))) return { error: 'run' } as const;
      const values = [fields.name, fields.date, fields.terrain, fields.distanceM, fields.ascentM, fields.goalSeconds,
        Number(fields.main), fields.comment, fields.url, reference?.id ?? null];
      if (id === undefined) {
        const created = randomUUID();
        this.db.prepare(`
          INSERT INTO races(name, date, terrain, distance_m, ascent_m, goal_seconds, main, comment, url,
            reference_workout_id, id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(...values, created);
        return { id: created };
      }
      // A result chosen for another day belongs to that day.
      this.db.prepare("UPDATE races SET result_mode = 'auto', result_workout_id = NULL WHERE id = ? AND date <> ?").run(id, fields.date);
      // The reference is compared by the workout it leads to: merging two records of a run is no change of the race.
      const { changes } = this.db.prepare(`
        UPDATE races SET name = ?1, date = ?2, terrain = ?3, distance_m = ?4, ascent_m = ?5, goal_seconds = ?6, main = ?7,
          comment = ?8, url = ?9, reference_workout_id = ?10, revision = revision + (
            (name, date, terrain, distance_m, ascent_m, goal_seconds, main, comment, url,
              (SELECT coalesce(alias_of, id) FROM workouts WHERE id = reference_workout_id))
              IS NOT (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)) WHERE id = ?11
      `).run(...values, id);
      return changes ? { id } : { error: 'missing' } as const;
    });
  }

  deleteRace(id: string) {
    return this.db.prepare('DELETE FROM races WHERE id = ?').run(id).changes === 1;
  }

  setRaceResult(id: string, mode: ResultMode, workoutId: string | null) {
    return this.transaction(() => {
      const run = mode === 'manual' ? this.raceRun(workoutId) : null;
      if (mode === 'manual' && !(run && isRun(run.sport))) return { error: 'run' } as const;
      const { changes } = this.db.prepare('UPDATE races SET result_mode = ?, result_workout_id = ? WHERE id = ?')
        .run(mode, run?.id ?? null, id);
      return changes ? { id } : { error: 'missing' } as const;
    });
  }

  private enqueue(kind: Kind, workoutId: string | null, now: number, cloud: boolean, version?: number,
    language: Language = 'en', provider: Provider = 'openai', options: {
      includeHistory?: boolean; historyDays?: number; raceId?: string; link?: string;
    } = {}) {
    const subject = [kind, workoutId, options.raceId ?? null, options.link ?? null, provider];
    const existing = this.db.prepare(`
      SELECT id FROM jobs WHERE kind = ? AND workout_id IS ? AND race_id IS ? AND link IS ? AND provider = ?
        AND status IN ('queued', 'running')
    `).get(...subject);
    if (existing) return { id: Number(existing.id), queued: false };
    this.db.prepare(`
      UPDATE jobs SET status = 'superseded' WHERE kind = ? AND workout_id IS ? AND race_id IS ? AND link IS ?
        AND provider = ? AND status = 'failed'
    `).run(...subject);
    const priority = kind === 'sync' ? 0 : kind === 'interpret' ? 1 : 2;
    const result = this.db.prepare(`
      INSERT INTO jobs(kind, workout_id, race_id, link, provider, status, cloud, available_at, priority,
        analysis_version, language, include_history, history_days)
      VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)
    `).run(...subject, Number(cloud), now, priority, version ?? null, language,
      Number(options.includeHistory ?? false), options.historyDays ?? null);
    return { id: Number(result.lastInsertRowid), queued: true };
  }

  synchronize(now = Date.now(), historyDays?: number) {
    return this.transaction(() => {
      const job = this.enqueue('sync', null, now, true, undefined, 'en', 'openai', { historyDays });
      if (job.queued) {
        this.setSetting('syncError', null);
        this.setSetting('syncErrorCode', null);
      }
      return job;
    });
  }

  syncResult(id: number) {
    const result = this.db.prepare(`
      SELECT sync.status, sync.error, sync.available_at AS scheduledAt,
        count(*) FILTER (WHERE analysis.status IN ('queued', 'running')) AS pending,
        count(*) FILTER (WHERE analysis.status = 'done' AND item.is_new = 1) AS added,
        count(*) FILTER (WHERE analysis.status = 'done' AND item.is_new = 0) AS updated,
        count(*) FILTER (WHERE analysis.status IN ('failed', 'superseded')) AS failed
      FROM jobs AS sync
      LEFT JOIN sync_analysis_jobs AS item ON item.sync_id = sync.id
      LEFT JOIN jobs AS analysis ON analysis.id = item.analysis_id
      WHERE sync.id = ? AND sync.kind = 'sync'
      GROUP BY sync.id
    `).get(id) as { status: JobState; error: string | null; scheduledAt: number; pending: number; added: number;
      updated: number; failed: number } | undefined;
    if (!result) return undefined;
    const { status, error, pending, added, updated, failed } = result;
    return {
      id, scheduledAt: result.scheduledAt,
      status: status === 'superseded' ? 'failed' : status === 'done' && pending > 0 ? 'running' : status,
      error, added, updated, failed,
    };
  }

  // Regular syncs keep a finished backfill complete, so it is needed only once.
  private historyDownloaded() {
    return this.db.prepare(`
      SELECT 1 FROM jobs WHERE workout_id IS NULL AND kind = 'sync' AND status = 'done' AND history_days >= ? LIMIT 1
    `).get(trainingHistoryDays) !== undefined;
  }

  private lastSyncResult() {
    const row = this.db.prepare(`
      SELECT sync.id FROM jobs AS sync WHERE sync.workout_id IS NULL AND sync.kind = 'sync'
        AND (sync.status IN ('failed', 'superseded') OR (sync.status = 'done' AND NOT EXISTS (
          SELECT 1 FROM sync_analysis_jobs AS item JOIN jobs AS analysis ON analysis.id = item.analysis_id
          WHERE item.sync_id = sync.id AND analysis.status IN ('queued', 'running')
        )))
      ORDER BY sync.id DESC LIMIT 1
    `).get() as { id: number } | undefined;
    return row ? this.syncResult(row.id) : null;
  }

  observeAuthorization(revision: string | null, now: number) {
    return this.transaction(() => {
      const previous = this.setting<string | null>('authorizationRevision', null);
      const rejected = this.setting<string | null>('syncErrorCode', null) === 'AUTH_REQUIRED';
      const changed = revision !== null && revision !== previous;
      const authorized = revision !== null && (!rejected || changed);
      if (changed) this.setSetting('authorizationRevision', revision);
      if (this.setting<boolean | null>('authorized', null) !== authorized) this.setSetting('authorized', authorized);
      if (authorized && rejected) {
        this.setSetting('syncError', null);
        this.setSetting('syncErrorCode', null);
      }
      if (authorized && this.setting<number | null>('lastSyncedAt', null) === null
          && this.setting<string | null>('bootstrapRevision', null) !== revision) {
        this.enqueue('sync', null, now, true);
        this.setSetting('bootstrapRevision', revision);
      }
    });
  }

  importFit(uploadId: string, hash: string, now = Date.now()) {
    return this.transaction(() => {
      const existing = this.db.prepare(`
        SELECT coalesce(alias_of, id) AS id FROM workouts WHERE local_hash = ?
      `).get(hash) ?? this.db.prepare(`
        SELECT id FROM workouts WHERE fit_sha = ? AND source = 'suunto' AND alias_of IS NULL
        ORDER BY started_at DESC LIMIT 1
      `).get(hash);
      if (existing) return { id: String(existing.id), queued: false };
      const id = randomUUID();
      this.db.prepare(`
        INSERT INTO workouts(id, source, started_at, sport, upload_id, local_hash, status)
        VALUES (?, 'fit', ?, 'FIT', ?, ?, 'queued')
      `).run(id, now, uploadId, hash);
      this.enqueue('analyze', id, now, false);
      return { id, queued: true };
    });
  }

  retry(id: string, now = Date.now()) {
    return this.transaction(() => {
      const row = this.workout(id);
      if (!row) return undefined;
      const job = this.enqueue('analyze', row.id, now, row.source === 'suunto');
      if (job.queued) {
        this.db.prepare("UPDATE workouts SET status = 'queued', error = NULL WHERE id = ?").run(row.id);
      }
      return job;
    });
  }

  private interpretationAvailable(provider: Provider) {
    return this.setting(provider === 'openai' ? 'interpretationAvailable' : 'claudeAvailable', false);
  }

  setInterpretationAvailable(provider: Provider, available: boolean) {
    this.setSetting(provider === 'openai' ? 'interpretationAvailable' : 'claudeAvailable', available);
  }

  requestInterpretation(id: string, now = Date.now(), language: Language = 'en', provider: Provider = 'openai',
    includeHistory = false) {
    return this.transaction(() => {
      const row = this.workout(id);
      if (!row) return { error: 'missing' } as const;
      if (!row.result_json) return { error: 'needs-analysis' } as const;
      if (!this.interpretationAvailable(provider)) return { error: 'unavailable' } as const;
      return this.enqueue('interpret', row.id, now, false, row.analysis_version, language, provider, { includeHistory });
    });
  }

  requestAssessment(raceId: string, now = Date.now(), language: Language = 'en', provider: Provider = 'openai') {
    return this.transaction(() => {
      const race = this.races(now).find((race) => race.id === raceId);
      if (!race) return { error: 'missing' } as const;
      if (isRaceOver(race)) return { error: 'past' } as const;
      if (!this.interpretationAvailable(provider)) return { error: 'unavailable' } as const;
      return this.enqueue('interpret', null, now, false, undefined, language, provider, { raceId });
    });
  }

  requestRaceLookup(link: string, now = Date.now(), provider: Provider = 'openai') {
    return this.transaction(() => {
      if (!this.interpretationAvailable(provider)) return { error: 'unavailable' } as const;
      return this.enqueue('interpret', null, now, false, undefined, 'en', provider, { link });
    });
  }

  raceLookup(id: number): RaceLookup | undefined {
    const job = this.db.prepare('SELECT status, error, result FROM jobs WHERE id = ? AND link IS NOT NULL')
      .get(id) as { status: JobState; error: string | null; result: string | null } | undefined;
    return job && {
      status: job.status === 'superseded' ? 'failed' : job.status, error: job.error,
      page: job.result ? JSON.parse(job.result) as RacePage : null,
    };
  }

  /** While the saved keys are locked, jobs for Suunto and the AI providers keep waiting. */
  claim(now: number, leaseDuration: number, nextCloudAt = 0, locked = false): Job | undefined {
    return this.transaction(() => {
      const blockedUntil = Math.max(nextCloudAt, this.setting('cloudBlockedUntil', 0));
      const canAnalyzeCloud = this.setting<boolean | null>('authorized', null) !== false;
      const next = this.db.prepare(`
        SELECT id FROM jobs
        WHERE ((status = 'queued' AND available_at <= ?) OR (status = 'running' AND lease_until <= ?))
          AND (cloud = 0 OR (? >= ? AND (? OR kind = 'sync')))
          AND (? = 0 OR (cloud = 0 AND kind <> 'interpret'))
        ORDER BY priority, id LIMIT 1
      `).get(now, now, now, blockedUntil, Number(canAnalyzeCloud), Number(locked));
      if (!next) return undefined;
      const row = this.db.prepare(`
        UPDATE jobs SET status = 'running', lease = ?, lease_until = ?, attempts = attempts + 1
        WHERE id = ? RETURNING *
      `).get(randomUUID(), now + leaseDuration, next.id) as unknown as Job;
      if (row.kind === 'analyze') {
        this.db.prepare("UPDATE workouts SET status = 'running', error = NULL WHERE id = ?")
          .run(row.workout_id);
      }
      return row;
    });
  }

  extend(job: Job, now: number, leaseDuration: number) {
    return this.db.prepare(`
      UPDATE jobs SET lease_until = ? WHERE id = ? AND lease = ? AND status = 'running' AND lease_until > ?
    `).run(now + leaseDuration, job.id, job.lease, now).changes === 1;
  }

  private owns(job: Job, now: number) {
    return Boolean(this.db.prepare(`
      SELECT 1 FROM jobs WHERE id = ? AND lease = ? AND status = 'running' AND lease_until > ?
    `).get(job.id, job.lease, now));
  }

  private finish(job: Job) {
    this.db.prepare("UPDATE jobs SET status = 'done', lease = NULL, lease_until = NULL, error = NULL WHERE id = ?")
      .run(job.id);
  }

  finishSync(job: Job, index: CloudIndex, now: number) {
    return this.transaction(() => {
      if (!this.owns(job, now)) return false;
      const linkAnalysis = this.db.prepare(`
        INSERT OR IGNORE INTO sync_analysis_jobs(sync_id, analysis_id, is_new) VALUES (?, ?, ?)
      `);
      const findWorkout = this.db.prepare(`
        SELECT id, cloud_json, modified_at, analysis_version FROM workouts WHERE source_key = ?
      `);
      const saveCloudMetadata = this.db.prepare(`
        UPDATE workouts SET modified_at = ?, cloud_json = ? WHERE id = ?
      `);
      for (const workout of index.workouts.toSorted((a, b) => b.startedAt - a.startedAt)) {
        const existing = findWorkout.get(workout.sourceKey) as
          Pick<WorkoutRow, 'id' | 'cloud_json' | 'modified_at' | 'analysis_version'> | undefined;
        if (existing && existing.modified_at !== null && workout.modifiedAt !== null &&
            existing.modified_at >= workout.modifiedAt) continue;
        const cloudJson = JSON.stringify(workout.cloud);
        if (existing?.cloud_json === cloudJson) continue;
        if (existing && existing.analysis_version > 0) {
          // Keep the latest Suunto metadata available for a manual reanalysis.
          saveCloudMetadata.run(workout.modifiedAt, cloudJson, existing.id);
          continue;
        }
        const id = existing?.id ?? randomUUID();
        this.db.prepare(`
          INSERT INTO workouts(id, source, source_key, started_at, sport, distance_m, active_seconds, avg_hr,
                               modified_at, cloud_json, status)
          VALUES (?, 'suunto', ?, ?, ?, ?, ?, ?, ?, ?, 'queued')
          ON CONFLICT(id) DO UPDATE SET started_at = excluded.started_at, sport = excluded.sport,
            distance_m = excluded.distance_m, active_seconds = excluded.active_seconds, avg_hr = excluded.avg_hr,
            modified_at = excluded.modified_at, cloud_json = excluded.cloud_json, status = 'queued', error = NULL
        `).run(id, workout.sourceKey, workout.startedAt, workout.sport, workout.distanceM, workout.activeSeconds,
          workout.avgHr, workout.modifiedAt, cloudJson);
        const analysis = this.enqueue('analyze', id, now, true);
        linkAnalysis.run(job.id, analysis.id, Number(!existing));
      }
      const watermark = this.setting<number | null>('syncWatermark', null);
      if (job.history_days === null || watermark === null) {
        this.setSetting('syncWatermark', Math.max(watermark ?? 0, index.highWatermark));
      }
      if (index.timeZone) this.setSetting('timeZone', index.timeZone);
      this.setSetting('authorized', true);
      this.setSetting('lastSyncedAt', now);
      this.setSetting('syncError', null);
      this.setSetting('syncErrorCode', null);
      this.finish(job);
      return true;
    });
  }

  finishAnalysis(job: Job, result: Analysis, cloudJson: string | null, now: number) {
    return this.transaction(() => {
      if (!this.owns(job, now)) return false;
      const row = this.workout(job.workout_id ?? '');
      if (!row || row.id !== job.workout_id) {
        this.finish(job);
        return false;
      }
      if (cloudJson !== row.cloud_json) {
        this.defer(job, null, now);
        return false;
      }
      const { startedAt, sport, distanceM, activeSeconds, avgHr } = result.summary;
      const { metrics, laps, observations, chart } = result;
      this.db.prepare(`
        UPDATE workouts SET started_at = ?, sport = ?, distance_m = ?, active_seconds = ?, avg_hr = ?,
          fit_sha = ?, status = 'ready', error = NULL, result_json = ?, artifact_id = ?, device_model = ?,
          analysis_version = analysis_version + 1 WHERE id = ?
      `).run(startedAt, sport, distanceM, activeSeconds, avgHr, result.fitSha256,
        JSON.stringify({ metrics, laps, observations, chart }), job.lease, result.deviceModel ?? '', row.id);
      const other = row.source === 'suunto' ? this.db.prepare(`
        SELECT id FROM workouts WHERE local_hash = ? AND alias_of IS NULL
      `).get(result.fitSha256) : this.db.prepare(`
        SELECT id FROM workouts WHERE source = 'suunto' AND fit_sha = ? AND alias_of IS NULL
        ORDER BY started_at DESC LIMIT 1
      `).get(result.fitSha256);
      if (other) {
        const cloudId = row.source === 'suunto' ? row.id : other.id;
        const localId = row.source === 'suunto' ? other.id : row.id;
        this.db.prepare('UPDATE workouts SET alias_of = ? WHERE id = ?').run(cloudId, localId);
        this.db.prepare(`
          UPDATE jobs SET status = 'superseded' WHERE workout_id = ? AND status IN ('queued', 'failed')
        `).run(localId);
        this.db.prepare(`
          INSERT OR IGNORE INTO interpretations(workout_id, provider, text, created_at, analysis_version)
            SELECT ?, provider, text, created_at, 0 FROM interpretations WHERE workout_id = ?
        `).run(cloudId, localId);
      }
      if (row.source === 'suunto' && this.setting<string | null>('syncErrorCode', null) === 'RATE_LIMIT') {
        this.setSetting('syncError', null);
        this.setSetting('syncErrorCode', null);
      }
      this.finish(job);
      return true;
    });
  }

  finishInterpretation(job: Job, text: string, now: number) {
    return this.transaction(() => {
      if (!this.owns(job, now)) return false;
      const result = this.db.prepare(`
        INSERT INTO interpretations(workout_id, provider, text, created_at, analysis_version)
          SELECT id, ?, ?, ?, analysis_version FROM workouts
          WHERE id = ? AND alias_of IS NULL AND analysis_version = ?
        ON CONFLICT(workout_id, provider) DO UPDATE SET text = excluded.text,
          created_at = excluded.created_at, analysis_version = excluded.analysis_version
      `).run(job.provider, text, now, job.workout_id, job.analysis_version);
      if (result.changes === 1) {
        this.finish(job);
        return true;
      }
      this.markFailure(job, 'The workout analysis changed. Request a new interpretation.');
      return false;
    });
  }

  analysisInput(id: string, version: number | null, includeHistory = false, now = Date.now()) {
    const row = this.workout(id);
    if (!row?.result_json || row.id !== id || row.analysis_version !== version) return null;
    const { metrics, laps, observations } = JSON.parse(row.result_json) as {
      metrics: Fields; laps: Fields[]; observations: string[];
    };
    const day = this.localDays();
    const earlier = includeHistory ? earlierWorkouts(this.preparation(row.started_at, trainingHistoryDays)) : undefined;
    const workoutRecoverySeconds = includeHistory && row.cloud_json ? JSON.parse(row.cloud_json).recoveryTime : undefined;
    return {
      sport: row.sport,
      metrics: { ...metrics, distanceM: row.distance_m, activeSeconds: row.active_seconds, avgHr: row.avg_hr, workoutRecoverySeconds },
      laps, observations,
      previousWorkouts: earlier && distinctWorkouts(earlier.filter((item) => item.sport === row.sport)),
      // Calendar days from here on; telling records of one effort apart needs the exact times.
      recentWorkouts: earlier && distinctWorkouts(earlier.filter((item) => item.daysBefore <= recentDays)).map((item) => ({
        ...item, daysBefore: daysBetween(day(Math.round(row.started_at - item.daysBefore * dayMilliseconds)), day(row.started_at)),
      })),
      daysAgo: daysBetween(day(row.started_at), day(now)),
      races: workoutRaces(this.races(now), row.id, day(row.started_at), day(now)),
    };
  }

  assessmentInput(raceId: string, now = Date.now()): { input: RaceAssessmentInput; revision: number } | null {
    return this.transaction(() => {
      const race = this.races(now).find((race) => race.id === raceId);
      if (!race || isRaceOver(race)) return null;
      const { revision } = this.db.prepare('SELECT revision FROM races WHERE id = ?').get(raceId) as { revision: number };
      const day = this.localDays();
      const { reference } = race;
      return {
        revision,
        input: {
          race: raceContext(race, race.daysUntil),
          workouts: this.preparation(now, trainingHistoryDays),
          reference: reference && {
            daysAgo: daysBetween(day(reference.startedAt), day(now)), distanceM: reference.distanceM,
            elapsedSeconds: reference.elapsedSeconds, ascentM: reference.ascentM,
            avgHr: this.workout(reference.id)?.avg_hr ?? null,
            workouts: this.preparation(reference.startedAt, referencePreparationDays),
          },
        },
      };
    });
  }

  private preparation(before: number, days: number) {
    return this.db.prepare(`
      SELECT CAST(? - started_at AS REAL) / ? AS daysBefore, sport, distance_m AS distanceM,
        active_seconds AS activeSeconds, json_extract(result_json, '$.metrics.ascentM') AS ascentM, avg_hr AS avgHr,
        json_extract(result_json, '$.metrics.hrTss') AS hrTss, json_extract(cloud_json, '$.recoveryTime') AS workoutRecoverySeconds
      FROM workouts WHERE alias_of IS NULL AND status = 'ready' AND started_at >= ? AND started_at < ?
      ORDER BY started_at DESC, id
    `).all(before, dayMilliseconds, before - days * dayMilliseconds, before) as unknown as (PreparationWorkout & PreviousWorkout)[];
  }

  finishAssessment(job: Job, text: string, revision: number, now: number) {
    return this.transaction(() => {
      if (!this.owns(job, now)) return false;
      const { changes } = this.db.prepare(`
        INSERT INTO race_assessments(race_id, provider, text, created_at, revision)
          SELECT id, ?, ?, ?, revision FROM races WHERE id = ? AND revision = ?
        ON CONFLICT(race_id, provider) DO UPDATE SET
          text = excluded.text, created_at = excluded.created_at, revision = excluded.revision
      `).run(job.provider, text, now, job.race_id, revision);
      if (changes === 1) {
        this.finish(job);
        return true;
      }
      this.markFailure(job, 'The race was changed or removed. Request a new assessment.');
      return false;
    });
  }

  finishRaceLookup(job: Job, page: RacePage, now: number) {
    return this.transaction(() => {
      if (!this.owns(job, now)) return false;
      this.db.prepare('UPDATE jobs SET result = ? WHERE id = ?').run(JSON.stringify(page), job.id);
      this.finish(job);
      return true;
    });
  }

  private markFailure(job: Job, message: string) {
    // The race form shows a failed page lookup itself, so it never joins the list of job errors.
    this.db.prepare(`
      UPDATE jobs SET status = 'failed', lease = NULL, lease_until = NULL, error = ?, dismissed = ? WHERE id = ?
    `).run(message, Number(job.link !== null), job.id);
    if (job.kind === 'analyze') {
      this.db.prepare("UPDATE workouts SET status = 'failed', error = ? WHERE id = ?").run(message, job.workout_id);
    }
  }

  failed(job: Job, failure: { message: string; code: string; retryAfterMs?: number }, now: number) {
    return this.transaction(() => {
      if (!this.owns(job, now)) return;
      const { message, code, retryAfterMs } = failure;
      if (job.cloud && code === 'AUTH_REQUIRED') this.setSetting('authorized', false);
      if (job.kind === 'sync' || (job.cloud && ['AUTH_REQUIRED', 'RATE_LIMIT'].includes(code))) {
        this.setSetting('syncError', message);
        this.setSetting('syncErrorCode', code);
      }
      if (job.cloud && code === 'RATE_LIMIT') {
        const until = now + Math.max(retryAfterMs ?? 60_000, 6_500);
        this.setSetting('cloudBlockedUntil', Math.max(this.setting('cloudBlockedUntil', 0), until));
        this.defer(job, message, until);
        return;
      }
      // The password was set or reset while the job was running.
      if (job.cloud && code === 'KEYS_LOCKED') {
        this.defer(job, message, now);
        return;
      }
      if (job.cloud && code === 'NETWORK' && job.attempts < 4) {
        this.defer(job, message, now + 15_000 * 2 ** job.attempts);
        return;
      }
      if (job.kind === 'analyze' && job.cloud && code === 'AUTH_REQUIRED') {
        this.defer(job, message, now);
        return;
      }
      this.markFailure(job, message);
    });
  }

  private defer(job: Job, message: string | null, until: number) {
    this.db.prepare(`
      UPDATE jobs SET status = 'queued', lease = NULL, lease_until = NULL, error = ?, available_at = ?
      WHERE id = ?
    `).run(message, until, job.id);
    if (job.kind === 'analyze') {
      this.db.prepare("UPDATE workouts SET status = 'queued', error = ? WHERE id = ?").run(message, job.workout_id);
    }
  }
}
