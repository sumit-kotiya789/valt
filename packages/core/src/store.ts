/**
 * Crash-safe persistence over a minimal filesystem interface (Node, Tauri, memory).
 *
 * save:  write NAME.tmp -> fsync -> reopen + verify -> rename NAME -> NAME.bak -> rename NAME.tmp -> NAME
 * open:  NAME, else NAME.tmp if NAME is missing and the tmp is complete, else NAME.bak
 *
 * At every instant at least one complete, verified generation exists on disk.
 */
import { toHex, type ByteSink, type ByteSource, type Staging } from './bytes.ts';
import { decodeHeader, HEADER_LEN } from './format.ts';
import { isVaultError, VaultError } from './errors.ts';
import type { KdfFn } from './keys.ts';
import { checkFileChecksum, readStructure, Vault, type Credentials } from './vault.ts';

export interface VaultFs {
  exists(path: string): Promise<boolean>;
  openRead(path: string): Promise<ByteSource>;
  /** Create or truncate. */
  openWrite(path: string): Promise<ByteSink>;
  /** Atomic replace of `to`. */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export const tmpPath = (p: string) => `${p}.tmp`;
export const bakPath = (p: string) => `${p}.bak`;

export interface OpenAttempt {
  path: string;
  error: string;
  code?: string;
}

export interface OpenedVault {
  vault: Vault;
  /** File actually loaded; differs from `path` when a fallback generation was used. */
  openedFrom: string;
  attempts: OpenAttempt[];
  /** Set when an interrupted save was finished from this tmp file during open. */
  recovered?: string;
}

/** Errors that mean "this copy is damaged", as opposed to wrong credentials. */
const DAMAGE = new Set([
  'TRUNCATED',
  'CORRUPT_HEADER',
  'CORRUPT_FOOTER',
  'CORRUPT_INDEX',
  'CORRUPT_BLOB',
  'TAMPERED',
  'BAD_MAGIC',
  'IO',
]);

async function candidates(fs: VaultFs, path: string): Promise<string[]> {
  const out: string[] = [];
  if (await fs.exists(path)) out.push(path);
  // A tmp exists only if a save stopped after writing it. If it is complete it is at least as
  // new as the live file (every save overwrites it), so it beats the .bak.
  if (await fs.exists(tmpPath(path))) out.push(tmpPath(path));
  if (await fs.exists(bakPath(path))) out.push(bakPath(path));
  return out;
}

/** Vault id from the plaintext header, without credentials (finds a biometric enrolment). */
export async function peekVaultId(fs: VaultFs, path: string): Promise<string> {
  const src = await fs.openRead(path);
  try {
    return toHex(decodeHeader(await src.read(0, HEADER_LEN)).vaultId);
  } finally {
    await src.close?.();
  }
}

/**
 * Opens `path`, falling back to the tmp/bak generation when the live file is missing or
 * damaged. Wrong credentials are rethrown immediately (no silent fallback). Every damaged
 * copy is reported in `attempts`.
 */
export async function openVaultFile(
  fs: VaultFs,
  path: string,
  creds: Credentials,
  opts: { staging?: Staging; kdfFn?: KdfFn; now?: number } = {},
): Promise<OpenedVault> {
  const attempts: OpenAttempt[] = [];
  const list = await candidates(fs, path);
  if (!list.length) throw new VaultError('NOT_FOUND', 'vault file');
  for (const p of list) {
    let src: ByteSource | null = null;
    try {
      src = await fs.openRead(p);
      if (p !== path) {
        // fallback copies must be complete: check the whole-file checksum up front
        const { footer } = await readStructure(src);
        await checkFileChecksum(src, footer);
      }
      const vault = await Vault.open(src, creds, opts);
      if (p === tmpPath(path))
        return await finishInterruptedSave(fs, path, vault, attempts, opts.now);
      return { vault, openedFrom: p, attempts };
    } catch (e) {
      await src?.close?.();
      if (!isVaultError(e) || !DAMAGE.has(e.code)) throw e;
      attempts.push({ path: p, error: e.message, code: e.code });
    }
  }
  throw new VaultError('TAMPERED', `no readable copy (${attempts.map((a) => a.code).join(', ')})`);
}

/**
 * The tmp opened and verified (whole-file checksum, MACs, credentials): complete the renames
 * the crashed save did not get to. A damaged live file is kept as NAME.corrupt-<time>.
 * Without this, the next save would truncate NAME.tmp while the session still reads from it.
 */
async function finishInterruptedSave(
  fs: VaultFs,
  path: string,
  vault: Vault,
  attempts: OpenAttempt[],
  now = Date.now(),
): Promise<OpenedVault> {
  const tmp = tmpPath(path);
  await vault.detachSource();
  if (await fs.exists(path)) await fs.rename(path, `${path}.corrupt-${now}`);
  await fs.rename(tmp, path);
  vault.attachSource(await fs.openRead(path));
  return { vault, openedFrom: path, attempts, recovered: tmp };
}

/** Thrown with the step name so crash tests can tell where a failure happened. */
export type SaveStep = 'write' | 'verify' | 'backup-rename' | 'commit-rename' | 'reopen';

/**
 * Crash-safe save of `vault` to `path`. If the session was loaded from a fallback copy,
 * the damaged live file is preserved as NAME.corrupt-<time> instead of becoming the .bak.
 */
export async function saveVaultFile(
  fs: VaultFs,
  path: string,
  vault: Vault,
  o: { compact?: boolean; openedFrom?: string; now?: number } = {},
): Promise<void> {
  const tmp = tmpPath(path);
  const sink = await fs.openWrite(tmp);
  let result;
  try {
    result = await vault.writeTo(sink, { compact: !!o.compact });
  } finally {
    await sink.close();
  }
  const check = await fs.openRead(tmp);
  try {
    await vault.verifyWritten(check, result);
  } catch (e) {
    await check.close?.();
    await fs.remove(tmp).catch(() => {});
    throw e;
  }
  await check.close?.();

  // Close our handle on the live file: some platforms refuse to rename open files.
  const detached = await vault.detachSource();
  try {
    if (await fs.exists(path)) {
      const keep =
        o.openedFrom && o.openedFrom !== path
          ? `${path}.corrupt-${o.now ?? Date.now()}`
          : bakPath(path);
      await fs.rename(path, keep);
    }
    await fs.rename(tmp, path);
  } catch (e) {
    // Re-attach whichever old generation still exists so the session keeps working.
    if (detached) {
      for (const p of [path, bakPath(path)]) {
        if (await fs.exists(p).catch(() => false)) {
          const s = await fs.openRead(p);
          if (s.size === detached.size) {
            vault.attachSource(s);
            break;
          }
          await s.close?.();
        }
      }
    }
    throw e;
  }
  await vault.commit(await fs.openRead(path), result);
}

/** Writes a standalone copy (backup/export target) and verifies it by reopening. */
export async function writeCopy(
  fs: VaultFs,
  path: string,
  vault: Vault,
  o: { compact?: boolean } = {},
): Promise<void> {
  const tmp = tmpPath(path);
  const sink = await fs.openWrite(tmp);
  let result;
  try {
    result = await vault.writeTo(sink, o);
  } finally {
    await sink.close();
  }
  const check = await fs.openRead(tmp);
  try {
    await vault.verifyWritten(check, result);
  } finally {
    await check.close?.();
  }
  await fs.rename(tmp, path);
}

// ---------------------------------------------------------------- memory fs

export type FaultHook = (op: string, path: string, nth: number) => void;

/** In-memory VaultFs for tests and the browser. `fault` may throw to simulate a crash. */
export class MemoryFs implements VaultFs {
  files = new Map<string, Uint8Array>();
  fault: FaultHook | null = null;
  private ops = 0;

  private hit(op: string, path: string) {
    this.fault?.(op, path, this.ops++);
  }
  async exists(p: string) {
    return this.files.has(p);
  }
  async openRead(p: string): Promise<ByteSource> {
    this.hit('openRead', p);
    const b = this.files.get(p);
    if (!b) throw new VaultError('IO', 'missing');
    return {
      size: b.length,
      read: async (off, len) => {
        if (off + len > b.length) throw new VaultError('TRUNCATED');
        return b.slice(off, off + len);
      },
      close: async () => {},
    };
  }
  async openWrite(p: string): Promise<ByteSink> {
    this.hit('openWrite', p);
    const parts: Uint8Array[] = [];
    this.files.set(p, new Uint8Array(0));
    const flush = () => {
      const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
      let o = 0;
      for (const x of parts) {
        out.set(x, o);
        o += x.length;
      }
      this.files.set(p, out);
    };
    return {
      write: async (d) => {
        this.hit('write', p);
        parts.push(d.slice());
        flush(); // partial file is visible, like a real crash mid-write
      },
      sync: async () => this.hit('sync', p),
      close: async () => this.hit('close', p),
    };
  }
  async rename(a: string, b: string) {
    this.hit('rename', `${a}->${b}`);
    const d = this.files.get(a);
    if (!d) throw new VaultError('IO', 'rename source missing');
    this.files.set(b, d);
    this.files.delete(a);
  }
  async remove(p: string) {
    this.files.delete(p);
  }
}
