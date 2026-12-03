/**
 * 200 MB+ export/import round trip with disk-backed staging. Asserts the JS heap +
 * ArrayBuffer (incl. WASM) footprint stays far below the file size, i.e. everything streams.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  contentHash,
  exportVault,
  getSodium,
  importAsNewVault,
  openExport,
  openVaultFile,
  saveVaultFile,
  Vault,
} from '@vault/core';
import { fileSink, fileSource, fileStaging, nodeFs } from '../src/nodefs.ts';

const TMP = fileURLToPath(new URL('../../../.tmp-test/', import.meta.url));
const SIZE = 210 * 1024 * 1024;
const KDF = { opslimit: 1, memlimit: 8 * 1024 * 1024 };
let dir: string;

beforeAll(async () => {
  await getSodium();
  await mkdir(TMP, { recursive: true });
  dir = await mkdtemp(join(TMP, 'large-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

async function* bigData() {
  const piece = new Uint8Array(1 << 20);
  for (let i = 0; i < SIZE / piece.length; i++) {
    piece.fill(i & 255);
    yield piece;
  }
}

describe('large vault streaming', () => {
  it('export + import of a 210 MB file stays memory-bounded and hash-identical', async () => {
    const mem = () => {
      const m = process.memoryUsage();
      return m.heapUsed + m.arrayBuffers;
    };
    const base = mem();
    let peak = base;
    const timer = setInterval(() => (peak = Math.max(peak, mem())), 20);
    try {
      const p = join(dir, 'big.vault');
      const { vault } = await Vault.create({
        name: 'big',
        password: 'large test password',
        kdf: KDF,
        staging: await fileStaging(p),
      });
      await vault.addFile({ name: 'big.bin', data: bigData() });
      await saveVaultFile(nodeFs, p, vault);
      await vault.close();

      const { vault: v } = await openVaultFile(
        nodeFs,
        p,
        { password: 'large test password' },
        { staging: await fileStaging(p) },
      );
      const ep = join(dir, 'export.vault');
      const { manifest } = await exportVault(v, await fileSink(ep), {
        password: 'export password!',
        staging: await fileStaging(ep),
      });

      const pre = await openExport(await fileSource(ep), { password: 'export password!' });
      expect(pre.hashOk).toBe(true);
      expect(pre.totalSize).toBe(SIZE);
      const np = join(dir, 'imported.vault');
      const { vault: imported } = await importAsNewVault(pre.vault, {
        password: 'imported password',
        kdf: KDF,
        staging: await fileStaging(np),
      });
      await saveVaultFile(nodeFs, np, imported);
      expect(contentHash(imported)).toBe(manifest.contentHash);
      expect(contentHash(v)).toBe(manifest.contentHash);
      await Promise.all([v.close(), pre.vault.close(), imported.close()]);
    } finally {
      clearInterval(timer);
    }
    const grewMiB = (peak - base) / 2 ** 20;
    expect(grewMiB).toBeLessThan(100);
  });
});
