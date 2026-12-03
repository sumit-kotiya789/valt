import { beforeAll, describe, expect, it } from 'vitest';
import {
  bakPath,
  getSodium,
  MemoryFs,
  openVaultFile,
  saveVaultFile,
  searchItems,
  tmpPath,
  Vault,
  writeCopy,
} from '../src/index.ts';
import { pattern, PW, TEST_KDF } from './helpers.ts';

beforeAll(getSodium);
const P = '/v/my.vault';

async function setup() {
  const fs = new MemoryFs();
  const { vault } = await Vault.create({ name: 'S', password: PW, kdf: TEST_KDF });
  await vault.addFile({ name: 'one', data: pattern(150_000) });
  await saveVaultFile(fs, P, vault);
  return { fs, vault };
}

const titles = (v: Vault) =>
  searchItems(v.index)
    .map((i) => i.title)
    .sort();

describe('crash-safe save', () => {
  it('first save creates the file; second keeps .bak; no tmp left', async () => {
    const { fs, vault } = await setup();
    expect([...fs.files.keys()]).toEqual([P]);
    vault.addItem({ title: 'two', data: { kind: 'note', markdown: '' } });
    await saveVaultFile(fs, P, vault);
    expect([...fs.files.keys()].sort()).toEqual([P, bakPath(P)].sort());
    expect(vault.dirty).toBe(0);
    // session keeps reading blobs from the new file
    const one = searchItems(vault.index).find((i) => i.title === 'one')!;
    let n = 0;
    for await (const p of vault.readFile(one.id)) n += p.length;
    expect(n).toBe(150_000);
  });

  it('a crash at ANY step leaves an openable vault with old or new content', async () => {
    const { fs: base } = await setup();
    const snapshot = new Map(base.files);
    let crashes = 0;
    for (let step = 0; step < 200; step++) {
      const fs = new MemoryFs();
      fs.files = new Map(snapshot);
      const { vault } = await openVaultFile(fs, P, { password: PW });
      vault.addItem({ title: 'two', data: { kind: 'note', markdown: '' } });
      await vault.addFile({ name: 'three', data: pattern(70_000, 3) });
      fs.fault = (_op, _path, nth) => {
        if (nth === step) throw new Error(`simulated crash at op ${nth}`);
      };
      let finished = false;
      try {
        await saveVaultFile(fs, P, vault);
        finished = true;
      } catch {
        crashes++;
      }
      fs.fault = null;
      const r = await openVaultFile(fs, P, { password: PW });
      const t = titles(r.vault);
      expect([['one'], ['one', 'three', 'two']]).toContainEqual(t);
      if (finished) {
        expect(t).toEqual(['one', 'three', 'two']);
        expect(crashes).toBeGreaterThan(5); // every earlier step was exercised
        return;
      }
    }
    throw new Error('save never completed');
  });

  it('falls back to .bak when the live file is corrupted, and reports why', async () => {
    const { fs, vault } = await setup();
    vault.addItem({ title: 'two', data: { kind: 'note', markdown: '' } });
    await saveVaultFile(fs, P, vault);
    const live = fs.files.get(P)!;
    live[live.length - 200]! ^= 1; // inside the index
    const r = await openVaultFile(fs, P, { password: PW });
    expect(r.openedFrom).toBe(bakPath(P));
    expect(r.attempts[0]).toMatchObject({ path: P, code: 'CORRUPT_INDEX' });
    expect(titles(r.vault)).toEqual(['one']);
    // saving from the fallback preserves the damaged file instead of clobbering .bak
    await saveVaultFile(fs, P, r.vault, { openedFrom: r.openedFrom, now: 42 });
    expect(fs.files.has(`${P}.corrupt-42`)).toBe(true);
    expect(fs.files.has(bakPath(P))).toBe(true);
  });

  it('uses a complete tmp if the live file vanished between renames', async () => {
    const { fs, vault } = await setup();
    vault.addItem({ title: 'two', data: { kind: 'note', markdown: '' } });
    fs.fault = (op, path) => {
      if (op === 'rename' && path.startsWith(tmpPath(P))) throw new Error('power cut');
    };
    await expect(saveVaultFile(fs, P, vault)).rejects.toThrow('power cut');
    fs.fault = null;
    expect(fs.files.has(P)).toBe(false);
    const r = await openVaultFile(fs, P, { password: PW });
    expect(r.openedFrom).toBe(tmpPath(P));
    expect(titles(r.vault)).toEqual(['one', 'two']);
  });

  it('wrong password is not mistaken for damage', async () => {
    const { fs } = await setup();
    await expect(openVaultFile(fs, P, { password: 'not the password' })).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
  });

  it('writeCopy writes a verified standalone backup', async () => {
    const { fs, vault } = await setup();
    await writeCopy(fs, '/v/backup.vault', vault);
    const r = await openVaultFile(fs, '/v/backup.vault', { password: PW });
    expect(titles(r.vault)).toEqual(['one']);
  });
});
