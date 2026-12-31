import { execFile } from 'node:child_process';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startAuthChannel } from './auth-channel.ts';
import type { PasswordState, SuuntoSettings } from './auth-channel.ts';
import type { Analysis, CloudIndex } from './contracts.ts';
import { providers } from '../shared/providers.ts';
import {
  resetVault, setVaultPassword, unlockVault, VaultError, vaultKey, vaultState, WrongPasswordError,
} from '../../suunto_cloud/storage/vault.mjs';
import {
  checkConnection, InterpretationProviderError, interpretationConfigured, interpretWorkout, readAISettings, removeAIKey, saveAISettings,
} from './interpretation.ts';
import { assessRace, readRacePage } from './race-ai.ts';
import type { Connection } from './interpretation.ts';
import { artifactDirectory, isId, Store, uploadDirectory } from './store.ts';
import type { Job } from './store.ts';

const overlap = 2 * 24 * 60 * 60 * 1_000;
const leaseDuration = 18_000;
const cloudInterval = 6_500;
const checkedFor = 5 * 60_000;
const bridgeScript = fileURLToPath(new URL('../../suunto_cloud/web_bridge.mjs', import.meta.url));
const cloudErrors: Record<string, string> = {
  AUTH_REQUIRED: 'Connect Suunto and try synchronizing again.',
  RATE_LIMIT: 'Suunto has limited requests. Import will resume automatically.',
  NETWORK: 'Suunto is temporarily unreachable.',
  FIT_UNAVAILABLE: 'Suunto has no FIT file for this workout.',
  INVALID_FIT: 'This FIT file is unreadable or is not a supported single-session workout.',
  ANALYSIS_FAILED: 'The workout could not be analyzed.',
  SETTINGS_INVALID: 'Check the Suunto client ID, secret and subscription key.',
  KEYS_LOCKED: 'The saved keys are locked. Enter the password to unlock them.',
};

class JobError extends Error {
  code: string;
  retryAfterMs?: number;

  constructor(code: string, message: string, retryAfterMs?: number) {
    super(message);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

function bridge<T>(args: string[], signal: AbortSignal, input?: string): Promise<T> {
  return new Promise((resolve, reject) => {
    // The key of the saved secrets goes through stdin: arguments and variables of a process are visible outside it.
    const key = vaultKey();
    const content = key === null ? input : `${key}\n${input ?? ''}`;
    const child = execFile(process.execPath, [bridgeScript, ...args], {
      encoding: 'utf8',
      timeout: 30 * 60 * 1_000,
      maxBuffer: 32 * 1024 * 1024,
      signal,
      env: { ...process.env, SUUNTO_REQUEST_INTERVAL_MS: String(cloudInterval), ...(key === null ? {} : { SUUNTO_VAULT_STDIN: '1' }) },
    }, (error, output) => {
      let result;
      try {
        result = JSON.parse(output);
      } catch {
        reject(new JobError('ANALYSIS_FAILED', 'The analyzer did not return a result.'));
        return;
      }
      if (error || result?.error) {
        const code = result?.error?.code;
        const safeCode = typeof code === 'string' && Object.hasOwn(cloudErrors, code) ? code : 'ANALYSIS_FAILED';
        const delay = result?.error?.retryAfterMs;
        const retryAfterMs = Number.isSafeInteger(delay) && delay > 0
          ? Math.min(delay, 7 * 24 * 60 * 60 * 1_000)
          : undefined;
        reject(new JobError(safeCode, cloudErrors[safeCode], retryAfterMs));
        return;
      }
      resolve(result as T);
    });
    if (content !== undefined && child.stdin) {
      child.stdin.on('error', reject);
      child.stdin.end(content);
    }
  });
}

async function synchronize(store: Store, job: Job, signal: AbortSignal) {
  const watermark = store.setting<number | null>('syncWatermark', null);
  const scope = job.history_days !== null || watermark === null ? ['--since-days', String(job.history_days ?? 30)] :
    ['--modified-since', String(Math.max(0, watermark - overlap))];
  // Sleep is optional analysis context; a failed refresh keeps the previous snapshot and must not block the sync.
  await bridge(['sleep'], signal).catch(() => {});
  const index = await bridge<CloudIndex>(['list', ...scope], signal);
  if (!Array.isArray(index.workouts) || !Number.isSafeInteger(index.highWatermark) || index.highWatermark < 0) {
    throw new JobError('ANALYSIS_FAILED', 'Suunto returned an invalid activity list.');
  }
  store.finishSync(job, index, Date.now());
}

async function analyze(store: Store, job: Job, signal: AbortSignal) {
  const row = store.workout(job.workout_id ?? '');
  const workspace = join(artifactDirectory, job.lease);
  if (!row || row.id !== job.workout_id) {
    throw new JobError('ANALYSIS_FAILED', 'This workout has been replaced by its matching Suunto activity.');
  }
  const args = ['analyze', '--workspace', workspace];
  await mkdir(workspace, { mode: 0o700 });
  let published = false;
  try {
    if (row.source === 'suunto' && row.cloud_json) {
      const cloudFile = join(workspace, 'metadata.json');
      await writeFile(cloudFile, row.cloud_json, { mode: 0o600, flag: 'wx' });
      args.push('--cloud', cloudFile);
    } else if (row.upload_id && isId(row.upload_id)) {
      args.push('--fit', join(uploadDirectory, row.upload_id + '.fit'));
    } else {
      throw new JobError('ANALYSIS_FAILED', 'The workout source is missing.');
    }
    const result = await bridge<Analysis>(args, signal);
    if (!Number.isSafeInteger(result.summary?.startedAt) || typeof result.summary.sport !== 'string' ||
        !/^[a-f0-9]{64}$/.test(result.fitSha256) || !Array.isArray(result.observations) ||
        !Array.isArray(result.laps) || typeof result.chart !== 'boolean') {
      throw new JobError('ANALYSIS_FAILED', 'The analyzer returned an invalid workout.');
    }
    if (!(await stat(join(workspace, 'source.fit'))).isFile() ||
        (result.chart && !(await stat(join(workspace, 'chart.html'))).isFile())) {
      throw new JobError('ANALYSIS_FAILED', 'The analysis is missing a stored artifact.');
    }
    await rm(join(workspace, 'metadata.json'), { force: true });
    published = store.finishAnalysis(job, result, row.cloud_json, Date.now());
    if (published && row.artifact_id && isId(row.artifact_id)) {
      await rm(join(artifactDirectory, row.artifact_id), { recursive: true, force: true }).catch(() => {});
    }
  } finally {
    if (!published) await rm(workspace, { recursive: true, force: true }).catch(() => {});
  }
}

async function readRace(store: Store, job: Job, link: string, signal: AbortSignal) {
  const page = await readRacePage(link, AbortSignal.any([signal, AbortSignal.timeout(90_000)]), job.provider);
  store.finishRaceLookup(job, page, Date.now());
}

async function assess(store: Store, job: Job, raceId: string, signal: AbortSignal) {
  const assessment = store.assessmentInput(raceId);
  if (!assessment) {
    throw new JobError('STALE', store.race(raceId) ? 'This race has already taken place.'
      : 'The race was changed or removed. Request a new assessment.');
  }
  const text = await assessRace(assessment.input, signal, job.language, job.provider);
  store.finishAssessment(job, text, assessment.revision, Date.now());
}

async function requestRace(store: Store, job: Job, signal: AbortSignal) {
  if (job.attempts > 1) {
    throw new JobError('INTERPRETATION_INTERRUPTED', 'The previous request was interrupted. Try again.');
  }
  try {
    if (job.link !== null) await readRace(store, job, job.link, signal);
    else await assess(store, job, job.race_id ?? '', signal);
  } catch (error) {
    if (error instanceof JobError) throw error;
    if (error instanceof InterpretationProviderError) throw new JobError('INTERPRETATION_PROVIDER', error.message);
    throw new JobError('INTERPRETATION_FAILED', job.link !== null
      ? 'The race page could not be read. Enter the details yourself.'
      : 'The assessment could not be generated. Try again later.');
  }
}

async function interpret(store: Store, job: Job, signal: AbortSignal) {
  if (job.race_id !== null || job.link !== null) return requestRace(store, job, signal);
  if (job.attempts > 1) {
    throw new JobError('INTERPRETATION_INTERRUPTED', 'The previous request was interrupted. Request a new interpretation.');
  }
  const input = store.analysisInput(job.workout_id ?? '', job.analysis_version, job.include_history === 1);
  if (!input) throw new JobError('STALE', 'The workout analysis changed. Request a new interpretation.');
  try {
    const text = await interpretWorkout(input, signal, job.language, job.provider);
    store.finishInterpretation(job, text, Date.now());
  } catch (error) {
    if (error instanceof InterpretationProviderError) throw new JobError('INTERPRETATION_PROVIDER', error.message);
    throw new JobError('INTERPRETATION_FAILED', 'Interpretation could not be generated. Try again later.');
  }
}

async function processJob(store: Store, job: Job, shutdown: AbortSignal) {
  const lifetime = new AbortController();
  const signal = AbortSignal.any([lifetime.signal, shutdown]);
  const clock = setInterval(() => {
    try {
      if (!store.extend(job, Date.now(), leaseDuration)) lifetime.abort();
    } catch {
      lifetime.abort();
    }
  }, 4_000);
  try {
    switch (job.kind) {
      case 'sync': await synchronize(store, job, signal); break;
      case 'analyze': await analyze(store, job, signal); break;
      case 'interpret': await interpret(store, job, signal); break;
    }
  } catch (error) {
    if (!signal.aborted) {
      const failure = error instanceof JobError ? error :
        new JobError('ANALYSIS_FAILED', 'The workout job could not finish.');
      store.failed(job, failure, Date.now());
    }
  } finally {
    clearInterval(clock);
  }
}

async function main() {
  process.umask(0o077);
  const shutdown = new AbortController();
  for (const event of ['SIGTERM', 'SIGINT'] as const) process.once(event, () => shutdown.abort());
  const store = new Store();
  let nextAuthCheck = 0;
  let nextCloudAt = 0;
  let cloudBusy = false;
  let suuntoCheck: { at: number; connection: Connection } | undefined;
  let runningCheck: Promise<Connection | undefined> | undefined;
  let attempts: Promise<unknown> = Promise.resolve();

  const publishProtection = (): PasswordState => {
    const keyProtection = vaultState();
    if (store.setting('keyProtection', null) !== keyProtection) store.setSetting('keyProtection', keyProtection);
    return { keyProtection };
  };
  const refuse = (code: string) => Object.assign(new Error('The saved keys are protected.'), { code });
  const requireKeys = (saving: boolean) => {
    const state = vaultState();
    if (state === 'locked') throw refuse('KEYS_LOCKED');
    if (state === 'none' && saving) throw refuse('PASSWORD_REQUIRED');
  };

  // Suunto limits requests, so a result is kept for a while and the check takes its turn with the cloud jobs.
  async function suuntoConnection(refresh: boolean) {
    if (!refresh && suuntoCheck && Date.now() - suuntoCheck.at < checkedFor) return suuntoCheck.connection;
    if (cloudBusy) return undefined;
    nextCloudAt = Math.max(nextCloudAt, Date.now() + cloudInterval);
    // Never stop a check halfway: it may be saving a new refresh token.
    runningCheck ??= bridge<{ connection?: Connection }>(['settings-check', ...(refresh ? ['--refresh'] : [])], shutdown.signal)
      .then(({ connection }) => {
        suuntoCheck = connection && connection !== 'unknown' ? { at: Date.now(), connection } : undefined;
        return connection;
      }, () => 'unknown' as const)
      .finally(() => { runningCheck = undefined; });
    return Promise.race([runningCheck, pause(6_000, 'unknown' as const, { ref: false })]);
  }

  const channel = await startAuthChannel(async (body) => {
    requireKeys(body !== undefined);
    const settings = await bridge<SuuntoSettings>([body === undefined ? 'settings-read' : 'settings-save'],
      AbortSignal.any([shutdown.signal, AbortSignal.timeout(4_500)]), body);
    if (body !== undefined) suuntoCheck = undefined;
    return { ...settings, connection: await suuntoConnection(body !== undefined && Boolean(JSON.parse(body).clientSecret)) };
  }, async (provider, action, update) => {
    requireKeys(action === 'save');
    const settings = action === 'read' ? readAISettings(provider)
      : action === 'remove' ? await removeAIKey(provider) : await saveAISettings(provider, update);
    if (action !== 'read') store.setInterpretationAvailable(provider, settings.configured);
    return settings.configured ? { ...settings, ...await checkConnection(provider) } : settings;
  }, (update) => {
    // One attempt at a time, and a pause after a wrong password, slow down guessing.
    const attempt = attempts.then(async () => {
      try {
        if (update === null) await resetVault();
        else if (update.action === 'unlock') await unlockVault(update.password);
        else await setVaultPassword(update.password, update.current);
      } catch (error) {
        if (error instanceof WrongPasswordError) {
          await pause(1_000);
          throw refuse('PASSWORD_WRONG');
        }
        throw error instanceof VaultError ? refuse('PASSWORD_INVALID') : error;
      }
      suuntoCheck = undefined;
      nextAuthCheck = 0;
      return publishProtection();
    });
    attempts = attempt.catch(() => {});
    return attempt;
  });
  try {
    await mkdir(artifactDirectory, { recursive: true, mode: 0o700 });
    while (!shutdown.signal.aborted) {
      const now = Date.now();
      const locked = vaultState() === 'locked';
      if (now >= nextAuthCheck) {
        nextAuthCheck = now + 15_000;
        publishProtection();
        for (const provider of providers) store.setInterpretationAvailable(provider, interpretationConfigured(provider));
        const auth = locked ? null : await bridge<{ revision: string | null; timeZone: string }>(
          ['auth-status'], shutdown.signal,
        ).catch(() => null);
        if (auth) {
          if (auth.timeZone !== store.setting('timeZone', null)) store.setSetting('timeZone', auth.timeZone);
          store.observeAuthorization(auth.revision, now);
        }
      }
      if (shutdown.signal.aborted) break;
      const job = store.claim(Date.now(), leaseDuration, nextCloudAt, locked);
      if (job) {
        cloudBusy = Boolean(job.cloud);
        await processJob(store, job, shutdown.signal);
        cloudBusy = false;
        if (job.cloud) nextCloudAt = Date.now() + cloudInterval;
      } else {
        const workout = store.nextDeviceBackfill(Date.now());
        if (workout) {
          const artifact = workout.artifact_id;
          const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(15_000)]);
          const device = isId(artifact) ? await bridge<{ deviceModel: string | null }>(
            ['device-model', '--fit', join(artifactDirectory, artifact, 'source.fit')], signal,
          ).catch(() => null) : { deviceModel: null };
          if (!shutdown.signal.aborted) {
            if (device) store.finishDeviceBackfill(workout.id, artifact, device.deviceModel);
            else store.deferDeviceBackfill(workout.id, artifact, Date.now() + 60_000);
          }
          continue;
        }
        await pause(500, undefined, { signal: shutdown.signal }).catch(() => {});
      }
    }
  } finally {
    channel.close();
    // The key in memory is gone with this process, also when no new one follows.
    if (vaultState() !== 'none') store.setSetting('keyProtection', 'locked');
    store.close();
  }
}

main().catch(() => {
  console.error('Could not start or maintain the Suunto worker.');
  process.exitCode = 1;
});
