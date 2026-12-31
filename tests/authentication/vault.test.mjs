import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadCredentials, loadSavedCredentials, loadTokens, saveTokens } from '../../suunto_cloud/authentication/access.mjs';
import { withAuthenticationLock } from '../../suunto_cloud/storage/local.mjs';
import { checkConnection } from '../../suunto_cloud/web_bridge.mjs';
import { main } from '../../suunto_cloud/cli.mjs';

const locksInDocker = { skip: process.platform !== 'linux' ? 'The production file-lock integration runs in Docker.' : false };
const password = 'synthetic long password';
const credentials = { client_id: 'synthetic-client', client_secret: 'synthetic-secret', subscription_key: 'synthetic-subscription' };
const tokens = { client_id: 'synthetic-client', access_token: 'synthetic-access', refresh_token: 'synthetic-refresh',
  received_at_unix: Math.floor(Date.now() / 1000), expires_in: 86_400 };

/** Each load of the module stands for a freshly started process, which knows no key yet. */
let starts = 0;
const start = () => import(`../../suunto_cloud/storage/vault.mjs?start=${++starts}`);

async function directoryWithKeys(context) {
  const directory = await mkdtemp(join(tmpdir(), 'suunto-vault-test-'));
  const variables = { SUUNTO_CONFIG_PATH: join(directory, 'config.json'), SUUNTO_AUTH_DIR: directory,
    SUUNTO_CLIENT_SECRET: undefined, SUUNTO_SUBSCRIPTION_KEY: undefined, SUUNTO_PASSWORD: undefined };
  const previous = Object.fromEntries(Object.keys(variables).map(name => [name, process.env[name]]));
  const set = values => Object.entries(values).forEach(([name, value]) =>
    value === undefined ? delete process.env[name] : process.env[name] = value);
  set(variables);
  context.after(async () => { set(previous); await rm(directory, { recursive: true, force: true }); });
  const files = { 'config.json': { client_id: 'synthetic-client' }, 'credentials.json': credentials, 'tokens.json': tokens };
  for (const [name, value] of Object.entries(files)) await writeFile(join(directory, name), JSON.stringify(value), { mode: 0o600 });
  await writeFile(join(directory, 'openai-api-key'), 'synthetic-openai\n', { mode: 0o600 });
  const path = name => join(directory, name);
  const onDisk = async () => (await Promise.all((await readdir(directory)).map(name => readFile(path(name), 'utf8')))).join('\n');
  return { path, onDisk };
}

test('a password encrypts the saved keys in place, and only that password opens them after a restart', locksInDocker, async context => {
  const { path, onDisk } = await directoryWithKeys(context);
  const vault = await start();
  assert.equal(vault.vaultState(), 'none');
  assert.equal(vault.readSecret(path('openai-api-key')), 'synthetic-openai\n');
  await assert.rejects(vault.setVaultPassword('too short'), /at least 12/);
  assert.equal(vault.vaultState(), 'none');

  await vault.setVaultPassword(password);
  assert.equal(vault.vaultState(), 'unlocked');
  const stored = await onDisk();
  for (const secret of ['synthetic-secret', 'synthetic-subscription', 'synthetic-access', 'synthetic-refresh', 'synthetic-openai',
    password, vault.vaultKey()]) assert.ok(!stored.includes(secret), secret);
  for (const name of ['vault.json', 'credentials.json', 'tokens.json', 'openai-api-key']) {
    assert.equal((await stat(path(name))).mode & 0o777, 0o600);
  }
  assert.deepEqual(JSON.parse(vault.readSecret(path('tokens.json'))), tokens);

  const restarted = await start();
  assert.equal(restarted.vaultState(), 'locked');
  assert.equal(restarted.vaultKey(), null);
  assert.throws(() => restarted.readSecret(path('tokens.json')), restarted.VaultLockedError);
  assert.throws(() => restarted.writeSecret(path('tokens.json'), '{}'), restarted.VaultLockedError);
  await assert.rejects(restarted.unlockVault('synthetic wrong password'), restarted.WrongPasswordError);
  assert.equal(restarted.vaultState(), 'locked');
  await restarted.unlockVault(password);
  assert.equal(restarted.readSecret(path('openai-api-key')), 'synthetic-openai\n');
  assert.equal(await onDisk(), stored, 'Unlocking rewrites nothing');
});

test('the first password leaves no plain text behind, not even for a process that waits for the lock', locksInDocker, async context => {
  const { path } = await directoryWithKeys(context);
  const vault = await start();
  await vault.resetVault();
  assert.equal(vault.readSecret(path('openai-api-key')), 'synthetic-openai\n', 'Keys that are not encrypted need no reset');
  const [leftover, current] = [path('.interrupted.tmp'), path('.current.tmp')];
  for (const file of [leftover, current]) await writeFile(file, 'synthetic-access');
  await utimes(leftover, new Date(0), new Date(0));
  let plain;
  const waiting = async () => {
    while (plain === undefined) await withAuthenticationLock(async () => {
      if (existsSync(path('vault.json'))) plain = (await readFile(path('tokens.json'), 'utf8')).includes('synthetic-access');
    });
  };
  await Promise.all([vault.setVaultPassword(password), waiting()]);
  assert.equal(plain, false);
  assert.deepEqual([existsSync(leftover), existsSync(current)], [false, true]);
});

test('encrypted keys without vault.json count as not saved, so they can be entered again', locksInDocker, async context => {
  const { path } = await directoryWithKeys(context);
  await (await start()).setVaultPassword(password);
  await rm(path('vault.json'));
  const vault = await start();
  assert.throws(() => vault.readSecret(path('tokens.json')), error => !(error instanceof vault.VaultLockedError) && /could not be decrypted/.test(error.message));
  assert.deepEqual(await loadSavedCredentials('synthetic-client'), {});
  await vault.setVaultPassword('new synthetic password');
  assert.throws(() => vault.readSecret(path('credentials.json')), /could not be decrypted/);
  await vault.writeSecret(path('credentials.json'), JSON.stringify(credentials));
  assert.deepEqual(JSON.parse(vault.readSecret(path('credentials.json'))), credentials);
});

test('a changed password keeps the keys, needs the current one, and cannot be set twice as the first', locksInDocker, async context => {
  const { path } = await directoryWithKeys(context);
  const [vault, other] = [await start(), await start()];
  const results = await Promise.allSettled([vault.setVaultPassword(password), other.setVaultPassword('another synthetic password')]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  const [winner, current] = results[0].status === 'fulfilled' ? [vault, password] : [other, 'another synthetic password'];
  await assert.rejects(winner.setVaultPassword('new synthetic password'), winner.WrongPasswordError);
  await assert.rejects(winner.setVaultPassword('new synthetic password', 'synthetic wrong password'), winner.WrongPasswordError);
  await winner.setVaultPassword('new synthetic password', current);
  const restarted = await start();
  await assert.rejects(restarted.unlockVault(current), restarted.WrongPasswordError);
  await restarted.unlockVault('new synthetic password');
  assert.deepEqual(JSON.parse(restarted.readSecret(path('credentials.json'))), credentials);
});

test('unlocking finishes an interrupted encryption, and changed or swapped files are refused', locksInDocker, async context => {
  const { path } = await directoryWithKeys(context);
  const vault = await start();
  await vault.setVaultPassword(password);
  await writeFile(path('anthropic-api-key'), 'synthetic-claude\n', { mode: 0o600 });
  const restarted = await start();
  await restarted.unlockVault(password);
  assert.ok(!(await readFile(path('anthropic-api-key'), 'utf8')).includes('synthetic-claude'));
  assert.equal(restarted.readSecret(path('anthropic-api-key')), 'synthetic-claude\n');

  await writeFile(path('anthropic-api-key'), await readFile(path('openai-api-key')));
  assert.throws(() => restarted.readSecret(path('anthropic-api-key')), /could not be decrypted/);
  const sealed = JSON.parse(await readFile(path('openai-api-key'), 'utf8'));
  await writeFile(path('openai-api-key'), JSON.stringify({ ...sealed, tag: Buffer.from(sealed.tag, 'base64').subarray(0, 4).toString('base64') }));
  assert.throws(() => restarted.readSecret(path('openai-api-key')), /could not be decrypted/);
});

test('a reset removes the keys and never leaves an old process writing plain text', locksInDocker, async context => {
  const { path } = await directoryWithKeys(context);
  const vault = await start();
  await vault.setVaultPassword(password);
  const worker = await start();
  worker.useVaultKey(vault.vaultKey());
  await writeFile(path('tokens.json.old.tmp'), JSON.stringify(tokens));
  await utimes(path('tokens.json.old.tmp'), new Date(Date.now() - 61_000), new Date(Date.now() - 61_000));
  await vault.resetVault();
  assert.equal(existsSync(path('tokens.json.old.tmp')), false, 'A copy left by an interrupted write is removed');
  assert.equal(vault.vaultState(), 'none');
  for (const name of ['vault.json', 'credentials.json', 'tokens.json', 'openai-api-key']) {
    assert.equal(vault.readSecret(path(name)), undefined);
  }
  assert.throws(() => worker.writeSecret(path('tokens.json'), JSON.stringify(tokens)), worker.VaultLockedError);
});

test('sign-in, refresh, the connection check and the CLI work with encrypted keys', locksInDocker, async context => {
  const { onDisk } = await directoryWithKeys(context);
  await (await start()).setVaultPassword(password);
  const errors = context.mock.method(console, 'error', () => {});
  const output = context.mock.method(console, 'log', () => {});
  assert.equal(await main(['access']), 1);
  assert.match(errors.mock.calls.at(-1).arguments[0], /encrypted/);
  process.env.SUUNTO_PASSWORD = 'synthetic wrong password';
  assert.equal(await main(['access']), 1);
  assert.match(errors.mock.calls.at(-1).arguments[0], /password is incorrect/);
  process.env.SUUNTO_PASSWORD = password;
  assert.equal(await main(['access']), 0);
  assert.equal(process.env.SUUNTO_PASSWORD, undefined);
  assert.equal(JSON.parse(output.mock.calls.at(-1).arguments[0]).refresh_token_present, true);

  assert.equal((await loadCredentials()).client_secret, 'synthetic-secret');
  const answers = (refresh, workouts) => async (url, init) => {
    if (new URL(url).pathname === '/oauth/token') return refresh();
    assert.equal(new URL(url).searchParams.get('limit'), '1');
    assert.equal(init.headers['Ocp-Apim-Subscription-Key'], 'synthetic-subscription');
    return workouts();
  };
  const refreshed = () => Response.json({ access_token: 'synthetic-new-access', refresh_token: 'synthetic-new-refresh', expires_in: 3600 });
  const status = (code, body = '') => () => new Response(body, { status: code });
  const unexpected = () => { throw new Error('Unexpected refresh.'); };
  assert.equal(await checkConnection(false, answers(unexpected, () => Response.json({ payload: [] }))), 'ok');
  assert.equal(await checkConnection(true, answers(refreshed, () => Response.json({ payload: [] }))), 'ok');
  assert.equal((await loadTokens()).refresh_token, 'synthetic-new-refresh');
  assert.ok(!(await onDisk()).includes('synthetic-new'));
  assert.equal(await checkConnection(true, answers(status(401, '{"error":"invalid_client"}'), unexpected)), 'rejected');
  assert.equal(await checkConnection(false, answers(unexpected, status(401, 'invalid subscription key'))), 'rejected');
  assert.equal(await checkConnection(false, answers(unexpected, status(429))), 'unknown');
  assert.equal(await checkConnection(false, answers(unexpected, () => { throw new Error('offline'); })), 'unknown');
  assert.equal((await loadTokens()).refresh_token, 'synthetic-new-refresh', 'A failed check keeps the tokens');
  await saveTokens({ ...tokens, client_id: 'synthetic-client' });
});
