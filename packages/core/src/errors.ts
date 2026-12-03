/**
 * Stable error codes. Messages are fixed strings chosen here; callers must never
 * interpolate secrets, file contents, item names or paths into them.
 */
export type VaultErrorCode =
  | 'BAD_MAGIC'
  | 'UNSUPPORTED_VERSION'
  | 'TRUNCATED'
  | 'CORRUPT_HEADER'
  | 'CORRUPT_FOOTER'
  | 'CORRUPT_INDEX'
  | 'CORRUPT_BLOB'
  | 'TAMPERED'
  | 'WRONG_PASSWORD'
  | 'BAD_RECOVERY_KEY'
  | 'KEYFILE_REQUIRED'
  | 'NO_RECOVERY'
  | 'WEAK_PASSWORD'
  | 'LOCKED'
  | 'NOT_FOUND'
  | 'INVALID'
  | 'IO';

const MESSAGES: Record<VaultErrorCode, string> = {
  BAD_MAGIC: 'Not a vault file.',
  UNSUPPORTED_VERSION: 'This vault was made by a newer version of the app.',
  TRUNCATED: 'Vault file is truncated (incomplete copy?).',
  CORRUPT_HEADER: 'Vault header is corrupted.',
  CORRUPT_FOOTER: 'Vault footer is corrupted.',
  CORRUPT_INDEX: 'Vault index is corrupted or tampered.',
  CORRUPT_BLOB: 'A stored file is corrupted or tampered.',
  TAMPERED: 'Vault has been tampered with or corrupted.',
  WRONG_PASSWORD: 'Wrong password or keyfile (or the vault header was tampered with).',
  BAD_RECOVERY_KEY: 'Recovery key is not valid for this vault.',
  KEYFILE_REQUIRED: 'This vault requires a keyfile.',
  NO_RECOVERY: 'This vault has no recovery key.',
  WEAK_PASSWORD: 'Password does not meet the minimum requirements.',
  LOCKED: 'Vault is locked.',
  NOT_FOUND: 'Item not found.',
  INVALID: 'Invalid input.',
  IO: 'File read/write failed.',
};

export class VaultError extends Error {
  readonly code: VaultErrorCode;
  /** Non-secret diagnostic detail (offsets, chunk numbers, step names). */
  readonly detail: string | undefined;
  constructor(code: VaultErrorCode, detail?: string) {
    super(detail ? `${MESSAGES[code]} (${detail})` : MESSAGES[code]);
    this.name = 'VaultError';
    this.code = code;
    this.detail = detail;
  }
}

export function isVaultError(e: unknown, code?: VaultErrorCode): e is VaultError {
  return e instanceof VaultError && (code === undefined || e.code === code);
}
