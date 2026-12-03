/**
 * "Restore test": checks a vault file end to end and reports every step instead of
 * stopping at the first exception.
 */
import type { ByteSource } from './bytes.ts';
import { isVaultError, VaultError } from './errors.ts';
import type { KdfFn } from './keys.ts';
import type { ExportManifest } from './model.ts';
import { checkFileChecksum, readStructure, Vault, type Credentials } from './vault.ts';

export interface VerifyStep {
  step: string;
  ok: boolean;
  detail?: string;
}

export interface VerifyReport {
  ok: boolean;
  steps: VerifyStep[];
  items: number;
  folders: number;
  blobs: number;
  bytes: number;
  orphanBytes: number;
  lastBackupAt?: number;
  manifest?: ExportManifest;
}

const msg = (e: unknown) => (isVaultError(e) ? e.message : 'unexpected error');

export async function verifyVault(
  src: ByteSource,
  creds: Credentials,
  o: { deep?: boolean; kdfFn?: KdfFn; onProgress?: (done: number, total: number) => void } = {},
): Promise<VerifyReport> {
  const r: VerifyReport = {
    ok: false,
    steps: [],
    items: 0,
    folders: 0,
    blobs: 0,
    bytes: 0,
    orphanBytes: 0,
  };
  const step = async (name: string, fn: () => Promise<string | void>): Promise<boolean> => {
    try {
      const detail = await fn();
      r.steps.push({ step: name, ok: true, ...(detail ? { detail } : {}) });
      return true;
    } catch (e) {
      r.steps.push({ step: name, ok: false, detail: msg(e) });
      return false;
    }
  };

  let footer: Awaited<ReturnType<typeof readStructure>>['footer'] | undefined;
  if (
    !(await step(
      'header + footer structure',
      async () => void ({ footer } = await readStructure(src)),
    ))
  )
    return r;
  if (!(await step('file checksum', () => checkFileChecksum(src, footer!)))) return r;
  let vault: Vault | undefined;
  if (
    !(await step('unlock + header MAC + footer MAC + index', async () => {
      vault = await Vault.open(src, creds, { kdfFn: o.kdfFn });
    }))
  )
    return r;
  const v = vault!;
  try {
    Object.assign(r, v.stats());
    r.lastBackupAt = v.index.backup.lastBackupAt;
    if (v.index.manifest) r.manifest = v.index.manifest;
    await step('item references', async () => {
      const missing = Object.values(v.index.items).filter(
        (i) =>
          (i.data.kind === 'file' && !v.index.blobs[i.data.blobId]) ||
          i.history.some((h) => h.data.kind === 'file' && !v.index.blobs[h.data.blobId]),
      ).length;
      if (missing) throw new VaultError('CORRUPT_INDEX', `${missing} items point at missing blobs`);
    });
    if (o.deep !== false) {
      const blobs = Object.values(v.index.blobs);
      let bad = 0;
      for (const [i, ref] of blobs.entries()) {
        try {
          for await (const _ of v.readBlob(ref.id));
        } catch {
          bad++;
          r.steps.push({
            step: `blob ${ref.id.slice(0, 8)}`,
            ok: false,
            detail: 'chunk authentication failed',
          });
        }
        o.onProgress?.(i + 1, blobs.length);
      }
      if (!bad) r.steps.push({ step: `all ${blobs.length} blobs decrypt`, ok: true });
    }
    r.ok = r.steps.every((s) => s.ok);
    return r;
  } finally {
    v.lock();
  }
}
