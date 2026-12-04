import { beforeAll, describe, expect, it } from 'vitest';
import {
  bakPath,
  getSodium,
  MemoryFs,
  openVaultFile,
  peekVaultId,
  saveVaultFile,
  searchItems,
  tmpPath,
  Vault,
  verifyVault,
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
  it('peekVaultId reads the id without credentials', async () => {
    const { fs, vault } = await setup();
    expect(await peekVaultId(fs, P)).toBe(vault.vaultId);
  });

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
    // open finished the interrupted save: tmp became the live file
    expect(r.recovered).toBe(tmpPath(P));
    expect(r.openedFrom).toBe(P);
    expect(fs.files.has(tmpPath(P))).toBe(false);
    expect(titles(r.vault)).toEqual(['one', 'two']);
    await saveVaultFile(fs, P, r.vault, { openedFrom: r.openedFrom });
    expect(titles((await openVaultFile(fs, P, { password: PW })).vault)).toEqual(['one', 'two']);
  });

  it('prefers a complete tmp over .bak when the live file is damaged', async () => {
    const { fs, vault } = await setup();
    vault.addItem({ title: 'two', data: { kind: 'note', markdown: '' } });
    await saveVaultFile(fs, P, vault); // live = one,two ; bak = one
    vault.addItem({ title: 'three', data: { kind: 'note', markdown: '' } });
    fs.fault = (op) => {
      if (op === 'rename') throw new Error('power cut');
    };
    await expect(saveVaultFile(fs, P, vault)).rejects.toThrow('power cut');
    fs.fault = null;
    const live = fs.files.get(P)!;
    live[live.length - 200]! ^= 1;
    const r = await openVaultFile(fs, P, { password: PW }, { now: 7 });
    expect(r.recovered).toBe(tmpPath(P));
    expect(r.attempts[0]).toMatchObject({ path: P, code: 'CORRUPT_INDEX' });
    expect(titles(r.vault)).toEqual(['one', 'three', 'two']);
    expect([...fs.files.keys()].sort()).toEqual([P, bakPath(P), `${P}.corrupt-7`].sort());
    expect(fs.files.has(tmpPath(P))).toBe(false);
  });

  it('a truncated tmp is skipped in favour of .bak', async () => {
    const { fs, vault } = await setup();
    vault.addItem({ title: 'two', data: { kind: 'note', markdown: '' } });
    await saveVaultFile(fs, P, vault);
    fs.files.set(tmpPath(P), fs.files.get(P)!.slice(0, 5000));
    fs.files.delete(P);
    const r = await openVaultFile(fs, P, { password: PW });
    expect(r.openedFrom).toBe(bakPath(P));
    expect(r.attempts[0]?.path).toBe(tmpPath(P));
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

describe('session after a save', () => {
  const text = async (v: Vault, title: string) => {
    const it = searchItems(v.index).find((i) => i.title === title)!;
    let n = 0;
    for await (const p of v.readFile(it.id)) n += p.length;
    return n;
  };

  it('a new vault unlocks again after save + lock (header MAC adopted)', async () => {
    const { vault } = await setup();
    vault.lock();
    await vault.unlock({ password: PW });
    expect(titles(vault)).toEqual(['one']);
  });

  it('unlocks with the new password after a saved password change + lock', async () => {
    const { fs, vault } = await setup();
    const pw2 = 'another long password 456';
    await vault.changePassword(pw2, { allowWeak: true });
    await saveVaultFile(fs, P, vault);
    vault.lock();
    await expect(vault.unlock({ password: PW })).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    await vault.unlock({ password: pw2 });
    expect(titles(vault)).toEqual(['one']);
  });

  it('edits made during a save are written consistently and kept for the next save', async () => {
    const { fs, vault } = await setup();
    vault.addItem({ title: 'two', data: { kind: 'note', markdown: '' } });
    let during: Promise<unknown> | null = null;
    let late: Promise<unknown> | null = null;
    fs.fault = (op) => {
      // mid-write: the file being written must not pick this up half-done
      if (op === 'write' && !during) {
        vault.addItem({ title: 'during-write', data: { kind: 'note', markdown: '' } });
        during = vault.addFile({ name: 'file-during-write', data: pattern(90_000, 5) });
      }
      // after the write, before commit
      if (op === 'rename' && !late)
        late = vault.addFile({ name: 'file-before-commit', data: pattern(80_000, 9) });
    };
    await saveVaultFile(fs, P, vault);
    fs.fault = null;
    await during;
    await late;
    expect(vault.dirty).toBeGreaterThan(0);
    const written = await fs.openRead(P);
    expect((await verifyVault(written, { password: PW }, { deep: true })).ok).toBe(true);
    expect(await text(vault, 'file-during-write')).toBe(90_000);
    expect(await text(vault, 'file-before-commit')).toBe(80_000);
    expect(await text(vault, 'one')).toBe(150_000);

    await saveVaultFile(fs, P, vault);
    expect(vault.dirty).toBe(0);
    const r = await openVaultFile(fs, P, { password: PW });
    expect(titles(r.vault)).toEqual([
      'during-write',
      'file-before-commit',
      'file-during-write',
      'one',
      'two',
    ]);
    expect(await text(r.vault, 'file-before-commit')).toBe(80_000);
    expect((await verifyVault(await fs.openRead(P), { password: PW }, { deep: true })).ok).toBe(
      true,
    );
  });
});
