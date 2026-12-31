export type VaultState = 'none' | 'locked' | 'unlocked';
export class VaultError extends Error {}
export class VaultLockedError extends VaultError {}
export class WrongPasswordError extends VaultError {}
export const minimumPassword: number;
export function readSecret(path: string): string | undefined;
export function writeSecret(path: string, text: string): Promise<string>;
export function vaultState(): VaultState;
export function vaultKey(): string | null;
export function unlockVault(password: string): Promise<void>;
export function setVaultPassword(password: string, current?: string): Promise<void>;
export function resetVault(): Promise<void>;
