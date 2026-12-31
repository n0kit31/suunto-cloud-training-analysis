import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { configuredAuthDirectory, isObject, privateWrite, withAuthenticationLock } from './local.mjs';

// Saved keys are encrypted with a random data key. vault.json holds that key encrypted with the owner's
// password, so a new password rewrites one file. The data key itself exists only in process memory.
const cipher = 'aes-256-gcm';
const vaultFile = 'vault.json';
const secretFiles = ['credentials.json', 'tokens.json', 'openai-api-key', 'anthropic-api-key'];
const cost = { N: 2 ** 16, r: 8, p: 2 };
export const minimumPassword = 12;
let dataKey = null;

export class VaultError extends Error {}
export class VaultLockedError extends VaultError {
  constructor() {
    super('The saved keys are locked. Enter the password to unlock them.');
  }
}
export class WrongPasswordError extends VaultError {
  constructor() {
    super('The password is incorrect.');
  }
}

const vaultPath = () => join(configuredAuthDirectory(), vaultFile);

function seal(key, name, text) {
  const iv = randomBytes(12);
  const box = createCipheriv(cipher, key, iv, { authTagLength: 16 });
  box.setAAD(Buffer.from(name));
  const data = Buffer.concat([box.update(text, 'utf8'), box.final()]);
  return { cipher, iv: iv.toString('base64'), tag: box.getAuthTag().toString('base64'), data: data.toString('base64') };
}

function unseal(key, name, sealed) {
  const box = createDecipheriv(cipher, key, Buffer.from(sealed.iv, 'base64'), { authTagLength: 16 });
  box.setAAD(Buffer.from(name));
  box.setAuthTag(Buffer.from(sealed.tag, 'base64'));
  return Buffer.concat([box.update(Buffer.from(sealed.data, 'base64')), box.final()]).toString('utf8');
}

function sealedContent(text) {
  try {
    const value = JSON.parse(text);
    return isObject(value) && value.cipher === cipher ? value : null;
  } catch {
    return null;
  }
}

function readText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

const unreadable = () => new VaultError('The saved keys could not be decrypted. Enter them again in the app settings.');

/** Files saved before a password was set are still plain text. */
export function readSecret(path) {
  const text = readText(path);
  const sealed = text === undefined ? null : sealedContent(text);
  if (!sealed) return text;
  if (!dataKey) throw vaultState() === 'none' ? unreadable() : new VaultLockedError();
  try {
    return unseal(dataKey, basename(path), sealed);
  } catch {
    throw unreadable();
  }
}

export function writeSecret(path, text) {
  const state = vaultState();
  // A key without vault.json means the password was reset meanwhile: never fall back to plain text then.
  if (state === 'locked' || (state === 'none' && dataKey)) throw new VaultLockedError();
  return privateWrite(path, state === 'none' ? text : JSON.stringify(seal(dataKey, basename(path), text)) + '\n');
}

export function vaultState() {
  return !existsSync(vaultPath()) ? 'none' : dataKey ? 'unlocked' : 'locked';
}

/** Hands the data key to a child process of the worker. */
export const vaultKey = () => vaultState() === 'unlocked' ? dataKey.toString('base64') : null;
export function useVaultKey(key) {
  dataKey = Buffer.from(key, 'base64');
}

const derive = (password, { salt, N, r, p }) => promisify(scrypt)(password.normalize('NFKC'),
  Buffer.from(salt, 'base64'), 32, { N, r, p, maxmem: 2 ** 27 });

async function unwrap(password) {
  const vault = JSON.parse(readFileSync(vaultPath(), 'utf8'));
  const key = await derive(password, vault.kdf);
  try {
    return Buffer.from(unseal(key, vaultFile, vault.key), 'base64');
  } catch {
    throw new WrongPasswordError();
  }
}

// A process stopped while saving leaves a temporary file, maybe with a key in plain text.
// The age spares files that are being written now without the lock.
async function removeLeftovers() {
  for (const name of await readdir(configuredAuthDirectory())) {
    if (!name.endsWith('.tmp')) continue;
    const path = join(configuredAuthDirectory(), name);
    const saved = await stat(path).catch(() => null);
    if (saved?.isFile() && Date.now() - saved.mtimeMs > 60_000) await rm(path, { force: true });
  }
}

// Needs the lock. Also finishes an encryption that was interrupted after vault.json had been written.
async function sealSavedKeys() {
  for (const name of secretFiles) {
    const path = join(configuredAuthDirectory(), name);
    const text = readText(path);
    if (text !== undefined && !sealedContent(text)) await writeSecret(path, text);
  }
  await removeLeftovers();
}

export async function unlockVault(password) {
  dataKey = await unwrap(password);
  await withAuthenticationLock(sealSavedKeys);
}

/** Sets the first password, or replaces it when the current one is right. */
export async function setVaultPassword(password, current) {
  if ([...password].length < minimumPassword) {
    throw new VaultError(`Use a password of at least ${minimumPassword} characters.`);
  }
  const first = vaultState() === 'none';
  const key = first ? randomBytes(32) : await unwrap(current ?? '');
  const kdf = { name: 'scrypt', salt: randomBytes(16).toString('base64'), ...cost };
  const sealed = seal(await derive(password, kdf), vaultFile, key.toString('base64'));
  await withAuthenticationLock(async () => {
    // A second first password would replace the only copy of the key that others already use.
    if (first && vaultState() !== 'none') throw new VaultError('A password is already set. Reload the page.');
    await privateWrite(vaultPath(), JSON.stringify({ version: 1, kdf, key: sealed }, null, 2) + '\n');
    dataKey = key;
    // Under the same lock: a process without the key must not refresh tokens that it could no longer save.
    await sealSavedKeys();
  });
}

/** For a forgotten password: nothing can decrypt the saved keys, so they are removed. */
export async function resetVault() {
  await withAuthenticationLock(async () => {
    if (vaultState() === 'none') return; // Keys that are not encrypted need no reset.
    for (const name of [...secretFiles, vaultFile]) await rm(join(configuredAuthDirectory(), name), { force: true });
    await removeLeftovers();
  });
  dataKey = null;
}
