import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Store } from '../web/server/store.ts';

const locksInDocker = { skip: process.platform !== 'linux' ? 'The production file-lock integration runs in Docker.' : false };
const script = fileURLToPath(new URL('../web/server/worker.ts', import.meta.url));
// Any question to a provider is answered here and leaves a mark in the output.
const offline = `data:text/javascript,${encodeURIComponent("globalThis.fetch = async () => { console.log('ASKED'); throw new TypeError('offline'); };")}`;

function library(t) {
  const directory = mkdtempSync(join(tmpdir(), 'suunto-worker-'));
  const store = new Store(directory);
  let worker;
  let output = '';
  t.after(() => {
    worker?.kill('SIGKILL');
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  writeFileSync(join(directory, 'openai-key'), 'synthetic-key\n', { mode: 0o600 });
  const until = async (condition) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (condition()) return;
      await pause(50);
    }
    assert.fail('The worker did not get there in time. ' + output);
  };
  const start = () => {
    worker = spawn(process.execPath, ['--import', offline, script], {
      env: {
        PATH: process.env.PATH, SUUNTO_WEB_DATA: directory, SUUNTO_PRIVATE_DIR: directory, SUUNTO_AUTH_DIR: directory,
        SUUNTO_CONFIG_PATH: join(directory, 'config.json'), OPENAI_API_KEY_FILE: join(directory, 'openai-key'),
      },
    });
    for (const stream of [worker.stdout, worker.stderr]) stream.on('data', (chunk) => { output += chunk; });
  };
  const stop = async () => {
    const ended = once(worker, 'exit');
    worker.kill('SIGTERM');
    await ended;
  };
  return { directory, store, start, stop, until, output: () => output };
}

test('a paid race request interrupted by a restart is not sent again', async (t) => {
  const { store, start, stop, until, output } = library(t);
  store.setInterpretationAvailable('openai', true);
  const { id: raceId } = store.saveRace({
    name: 'Example Forest Run', date: '2099-05-10', terrain: 'trail', distanceM: 10_000, ascentM: null, goalSeconds: null,
    main: false, comment: '', url: '', referenceWorkoutId: null,
  });
  store.requestAssessment(raceId);
  const { id: lookup } = store.requestRaceLookup('https://race.example/');
  // Both were running when their worker disappeared; the new one takes them over once the lease ends.
  assert.deepEqual([store.claim(Date.now(), 500), store.claim(Date.now(), 500)].map((job) => job.attempts), [1, 1]);
  start();
  await until(() => store.raceLookup(lookup).status === 'failed' && store.race(raceId).assessments.openai.status === 'failed');
  const interrupted = 'The previous request was interrupted. Try again.';
  assert.deepEqual([store.raceLookup(lookup).error, store.race(raceId).assessments.openai.error], [interrupted, interrupted]);
  assert.doesNotMatch(output(), /ASKED/);
  // The first attempt after that does ask, so the silence above is not an accident.
  const { id: again } = store.requestRaceLookup('https://race.example/');
  await until(() => store.raceLookup(again).status === 'failed' && /ASKED/.test(output()));
  await stop();
});

test('a stopped worker leaves the keys marked as locked', locksInDocker, async (t) => {
  const { directory, store, start, stop, until } = library(t);
  const socketPath = join(directory, 'worker-auth.sock');
  start();
  await until(() => existsSync(socketPath) && store.setting('keyProtection', null) === 'none');
  const outgoing = request({ socketPath, path: '/password', method: 'POST' });
  outgoing.end(JSON.stringify({ action: 'set', password: 'synthetic long password' }));
  const [response] = await once(outgoing, 'response');
  response.resume();
  assert.equal(response.statusCode, 200);
  assert.equal(store.setting('keyProtection', null), 'unlocked');
  await stop();
  assert.equal(store.setting('keyProtection', null), 'locked');
});
