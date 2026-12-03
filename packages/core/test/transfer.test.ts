import { beforeAll, describe, expect, it } from 'vitest';
import {
  contentHash,
  exportVault,
  getSodium,
  importAsNewVault,
  memorySource,
  mergeInto,
  MemorySink,
  openExport,
  replaceContent,
  searchItems,
  Vault,
  type CredentialData,
} from '../src/index.ts';
import { newVault, pattern, PW, read, TEST_KDF, text } from './helpers.ts';

beforeAll(getSodium);
const EXP = 'export password 123';
const cred = (password: string): CredentialData => ({
  kind: 'credential',
  username: 'u',
  password,
  url: '',
  notes: '',
  totp: '',
  fields: [],
});

async function source() {
  const { vault } = await newVault('Source');
  const work = vault.createFolder('Work');
  const deep = vault.createFolder('Deep', work.id);
  const f = await vault.addFile({ name: 'doc.pdf', data: pattern(100_000), folderId: deep.id });
  await vault.replaceFile(f.id, { data: pattern(50_000, 9) }); // history with a second blob
  vault.addItem({ title: 'Mail', data: cred('mail-pass-1'), folderId: work.id });
  vault.addItem({ title: 'Home', data: { kind: 'note', markdown: 'home' } });
  const trashed = vault.addItem({ title: 'Old', data: { kind: 'note', markdown: 'x' } });
  vault.trashItem(trashed.id);
  return { vault, work, deep, fileId: f.id };
}

async function exportBytes(v: Vault, o: Parameters<typeof exportVault>[2]) {
  const sink = new MemorySink();
  const r = await exportVault(v, sink, { kdf: TEST_KDF, ...o });
  return { ...r, bytes: sink.toBytes() };
}

describe('export', () => {
  it('is re-keyed: new vault id, opens only with the export password, hash matches', async () => {
    const { vault } = await source();
    const { bytes, manifest, recoveryKey } = await exportBytes(vault, { password: EXP });
    expect(recoveryKey).toBeNull();
    await expect(Vault.open(memorySource(bytes), { password: PW })).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    const pre = await openExport(memorySource(bytes), { password: EXP });
    expect(pre.vault.vaultId).not.toBe(vault.vaultId);
    expect(pre.vault.hasRecovery).toBe(false);
    expect(pre.hashOk).toBe(true);
    expect(pre.items).toBe(3); // trash excluded
    expect(manifest).toMatchObject({
      sourceVaultId: vault.vaultId,
      itemCount: 3,
      formatVersion: 1,
      scope: 'all',
    });
    expect(manifest.contentHash).toBe(contentHash(vault));
    // no blob key material is shared with the source
    const srcKeys = new Set(Object.values(vault.index.blobs).map((b) => b.key));
    expect(Object.values(pre.vault.index.blobs).some((b) => srcKeys.has(b.key))).toBe(false);
    expect(vault.index.backup.lastBackupAt).toBe(manifest.exportedAt);
  });

  it('enforces the export password policy with no override', async () => {
    const { vault } = await source();
    await expect(exportBytes(vault, { password: 'short' })).rejects.toMatchObject({
      code: 'WEAK_PASSWORD',
    });
  });

  it('optional export recovery key works', async () => {
    const { vault } = await source();
    const { bytes, recoveryKey } = await exportBytes(vault, { password: EXP, withRecovery: true });
    await expect(
      Vault.open(memorySource(bytes), { recoveryKey: recoveryKey! }),
    ).resolves.toBeDefined();
  });

  it('selection export keeps folder chain and only selected items', async () => {
    const { vault, deep } = await source();
    const { bytes, manifest } = await exportBytes(vault, {
      password: EXP,
      scope: { folderIds: [deep.id] },
    });
    const pre = await openExport(memorySource(bytes), { password: EXP });
    expect(manifest.scope).toBe('selection');
    const items = searchItems(pre.vault.index);
    expect(items.map((i) => i.title)).toEqual(['doc.pdf']);
    expect(pre.vault.folderPath(items[0]!.folderId).map((f) => f.name)).toEqual(['Work', 'Deep']);
    expect(vault.index.backup.lastBackupAt).toBeUndefined();
  });

  it('wrong export password and tampered export are rejected', async () => {
    const { vault } = await source();
    const { bytes } = await exportBytes(vault, { password: EXP });
    await expect(
      openExport(memorySource(bytes), { password: 'not the export pw' }),
    ).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    const t = bytes.slice();
    t[1000]! ^= 1;
    await expect(openExport(memorySource(t), { password: EXP })).rejects.toMatchObject({
      code: 'TAMPERED',
    });
  });
});

describe('import', () => {
  it('as new vault: identical content hash, history and files intact', async () => {
    const { vault, fileId } = await source();
    const { bytes, manifest } = await exportBytes(vault, { password: EXP });
    const pre = await openExport(memorySource(bytes), { password: EXP });
    const { vault: nv } = await importAsNewVault(pre.vault, {
      password: 'new device pass',
      kdf: TEST_KDF,
    });
    const reopened = await Vault.open(memorySource(await nv.toBytes()), {
      password: 'new device pass',
    });
    expect(contentHash(reopened)).toBe(manifest.contentHash);
    expect(await read(reopened, fileId)).toEqual(pattern(50_000, 9));
    const old = reopened.item(fileId).history[0]!;
    expect(
      await (async () => {
        const p: Uint8Array[] = [];
        for await (const c of reopened.readFile(fileId, old.at)) p.push(c);
        return p.reduce((n, c) => n + c.length, 0);
      })(),
    ).toBe(100_000);
  });

  it('merge: identical skipped, new added, conflicts keep-both by default', async () => {
    const { vault } = await source();
    const { bytes } = await exportBytes(vault, { password: EXP });
    const pre = await openExport(memorySource(bytes), { password: EXP });
    // destination: different vault with a same-titled credential in the same folder path
    const { vault: dst } = await Vault.create({ name: 'Dst', password: PW, kdf: TEST_KDF });
    const w = dst.createFolder('Work');
    dst.addItem({ title: 'Mail', data: cred('different'), folderId: w.id });
    const r = await mergeInto(dst, pre.vault);
    expect(r).toMatchObject({ added: 2, keptBoth: 1, foldersCreated: 1 });
    const titles = searchItems(dst.index).map((i) => i.title);
    expect(titles.filter((t) => t.startsWith('Mail'))).toHaveLength(2);
    // merging again changes nothing
    const again = await mergeInto(dst, pre.vault);
    expect(again.added + again.updated).toBe(0);
  });

  it('merge keep-newer records old state as a version; skip leaves it', async () => {
    const { vault } = await source();
    const mail = searchItems(vault.index).find((i) => i.title === 'Mail')!;
    const dstBytes = await vault.toBytes();
    vault.updateItem(mail.id, { data: cred('mail-pass-2') });
    const { bytes } = await exportBytes(vault, { password: EXP });
    const pre = await openExport(memorySource(bytes), { password: EXP });

    const skip = await Vault.open(memorySource(dstBytes), { password: PW });
    expect((await mergeInto(skip, pre.vault, 'skip')).skipped).toBe(1);
    expect((skip.item(mail.id).data as CredentialData).password).toBe('mail-pass-1');

    const newer = await Vault.open(memorySource(dstBytes), { password: PW });
    expect((await mergeInto(newer, pre.vault, 'keep-newer')).updated).toBe(1);
    const it = newer.item(mail.id);
    expect((it.data as CredentialData).password).toBe('mail-pass-2');
    expect((it.history[0]!.data as CredentialData).password).toBe('mail-pass-1');
    expect(it.history[0]!.note).toContain('merged from import');
  });

  it('replace swaps content, keeps destination keys; old blobs become orphans', async () => {
    const { vault } = await source();
    const { bytes } = await exportBytes(vault, {
      password: EXP,
      scope: { itemIds: [searchItems(vault.index).find((i) => i.title === 'Home')!.id] },
    });
    const pre = await openExport(memorySource(bytes), { password: EXP });
    const { vault: dst } = await Vault.create({ name: 'Dst', password: PW, kdf: TEST_KDF });
    await dst.addFile({ name: 'gone', data: text('bye') });
    await replaceContent(dst, pre.vault);
    const re = await Vault.open(memorySource(await dst.toBytes({ compact: true })), {
      password: PW,
    });
    expect(searchItems(re.index).map((i) => i.title)).toEqual(['Home']);
    expect(Object.keys(re.index.blobs)).toHaveLength(0);
  });
});
