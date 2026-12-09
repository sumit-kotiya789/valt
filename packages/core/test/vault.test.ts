import { beforeAll, describe, expect, it } from 'vitest';
import {
  CHUNK_SIZE,
  collect,
  getSodium,
  parseEnv,
  searchItems,
  serializeEnv,
  allTags,
  bareTitle,
  itemTags,
  Vault,
  VaultError,
  generateKeyfile,
  memorySource,
  type CredentialData,
} from '../src/index.ts';
import { newVault, pattern, PW, read, reopen, TEST_KDF, text } from './helpers.ts';

beforeAll(getSodium);

const cred = (password: string): CredentialData => ({
  kind: 'credential',
  username: 'me',
  password,
  url: 'https://example.com',
  notes: '',
  totp: '',
  fields: [],
});

describe('create / open / items', () => {
  it('round-trips files of many sizes through save + open', async () => {
    const { vault } = await newVault();
    const sizes = [0, 1, CHUNK_SIZE - 1, CHUNK_SIZE, CHUNK_SIZE + 1, 3 * CHUNK_SIZE + 5];
    const ids = [];
    for (const n of sizes)
      ids.push((await vault.addFile({ name: `f${n}.bin`, data: pattern(n, n) })).id);
    const v2 = await reopen(await vault.toBytes());
    for (const [i, n] of sizes.entries()) expect(await read(v2, ids[i]!)).toEqual(pattern(n, n));
  });

  it('streams async iterable input', async () => {
    const { vault } = await newVault();
    async function* gen() {
      for (let i = 0; i < 10; i++) yield pattern(10_000, i);
    }
    const it = await vault.addFile({ name: 's.bin', data: gen() });
    const out = await read(vault, it.id);
    expect(out.length).toBe(100_000);
    expect(out.subarray(10_000, 20_000)).toEqual(pattern(10_000, 1));
  });

  it('stores credentials, notes, env sets, folders; list via search', async () => {
    const { vault } = await newVault();
    const f = vault.createFolder('Work');
    vault.addItem({
      title: 'GitHub',
      data: cred('hunter2-hunter2'),
      folderId: f.id,
      tags: ['dev'],
    });
    vault.addItem({ title: 'Ideas', data: { kind: 'note', markdown: '# hi' } });
    vault.addItem({
      title: 'api',
      data: {
        kind: 'env',
        project: 'api',
        environment: 'prod',
        vars: [{ key: 'DB_URL', value: 'postgres://secret' }],
      },
    });
    const v2 = await reopen(await vault.toBytes());
    expect(searchItems(v2.index).map((i) => i.title)).toEqual(['api', 'GitHub', 'Ideas']);
    expect(searchItems(v2.index, { query: 'github' })).toHaveLength(1);
    expect(searchItems(v2.index, { query: 'db_url' })).toHaveLength(1);
    // values are not searchable unless asked
    expect(searchItems(v2.index, { query: 'postgres' })).toHaveLength(0);
    expect(searchItems(v2.index, { query: 'postgres', searchValues: true })).toHaveLength(1);
    expect(searchItems(v2.index, { query: 'hunter2' })).toHaveLength(0);
    expect(searchItems(v2.index, { tag: 'dev' })).toHaveLength(1);
    expect(searchItems(v2.index, { folderIds: v2.subtree(f.id) })).toHaveLength(1);
  });

  it('stores wallets; seed and private key are searchable only when asked', async () => {
    const { vault } = await newVault();
    const seed =
      'abandon ability able about above absent absorb abstract absurd abuse access accident';
    vault.addItem({
      title: 'Cold ETH',
      data: {
        kind: 'wallet',
        network: 'Ethereum',
        address: '0xAbC123',
        seed,
        privateKey: 'deadbeefcafe',
        notes: '',
      },
    });
    vault.addItem({
      title: 'Watch only',
      data: {
        kind: 'wallet',
        network: 'Bitcoin',
        address: 'bc1qxyz',
        seed: '',
        privateKey: '',
        notes: '',
      },
    });
    const v2 = await reopen(await vault.toBytes());
    expect(searchItems(v2.index, { kinds: ['wallet'] })).toHaveLength(2);
    expect(searchItems(v2.index, { query: 'ethereum' })).toHaveLength(1);
    expect(searchItems(v2.index, { query: '0xabc' })).toHaveLength(1);
    expect(searchItems(v2.index, { query: 'abandon' })).toHaveLength(0);
    expect(searchItems(v2.index, { query: 'deadbeef' })).toHaveLength(0);
    expect(searchItems(v2.index, { query: 'deadbeef', searchValues: true })).toHaveLength(1);
    const w = searchItems(v2.index, { query: 'cold' })[0]!;
    expect(w.data).toMatchObject({ kind: 'wallet', seed });
  });

  it('search tolerates an item kind from a newer app version', async () => {
    const { vault } = await newVault();
    const it = vault.addItem({ title: 'Future', data: { kind: 'note', markdown: '' } });
    (it.data as { kind: string }).kind = 'hologram';
    expect(searchItems(vault.index, { query: 'future' })).toHaveLength(1);
  });

  it('wrong password and missing/wrong keyfile fail cleanly', async () => {
    const { vault } = await newVault();
    const bytes = await vault.toBytes();
    await expect(reopen(bytes, 'wrong password!!')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });

    const kf = generateKeyfile();
    const { vault: k } = await Vault.create({
      name: 'k',
      password: PW,
      keyfile: kf,
      kdf: TEST_KDF,
    });
    const kb = await k.toBytes();
    await expect(Vault.open(memorySource(kb), { password: PW })).rejects.toMatchObject({
      code: 'KEYFILE_REQUIRED',
    });
    await expect(
      Vault.open(memorySource(kb), { password: PW, keyfile: generateKeyfile() }),
    ).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    const ok = await Vault.open(memorySource(kb), { password: PW, keyfile: kf });
    expect(ok.keyfileRequired).toBe(true);
  });

  it('rejects short master passwords unless explicitly allowed', async () => {
    await expect(
      Vault.create({ name: 'x', password: 'short', kdf: TEST_KDF }),
    ).rejects.toMatchObject({
      code: 'WEAK_PASSWORD',
    });
    const { vault } = await Vault.create({
      name: 'x',
      password: 'short',
      kdf: TEST_KDF,
      allowWeak: true,
    });
    expect(vault.locked).toBe(false);
  });

  it('errors never contain secrets', async () => {
    const { vault } = await newVault();
    const bytes = await vault.toBytes();
    const e = await reopen(bytes, 'my-secret-guess-123').catch((x: unknown) => x as VaultError);
    expect(String((e as VaultError).message)).not.toContain('my-secret-guess');
  });
});

describe('safety layer', () => {
  it('keeps versions, caps them, restores', async () => {
    const { vault } = await newVault();
    vault.setSettings({ maxVersions: 3 });
    const it = vault.addItem({ title: 'c', data: cred('v0-password!') });
    for (let i = 1; i <= 5; i++) vault.updateItem(it.id, { data: cred(`v${i}-password!`) });
    expect(it.history.map((h) => (h.data as CredentialData).password)).toEqual([
      'v4-password!',
      'v3-password!',
      'v2-password!',
    ]);
    vault.restoreVersion(it.id, it.history[2]!.at);
    expect((it.data as CredentialData).password).toBe('v2-password!');
    expect((it.history[0]!.data as CredentialData).password).toBe('v5-password!');
  });

  it('file versions keep old content readable', async () => {
    const { vault } = await newVault();
    const it = await vault.addFile({ name: 'a.txt', data: text('one') });
    await vault.replaceFile(it.id, { data: text('two') });
    const v2 = await reopen(await vault.toBytes());
    expect(new TextDecoder().decode(await read(v2, it.id))).toBe('two');
    const old = v2.item(it.id).history[0]!;
    expect(new TextDecoder().decode(await collect(v2.readFile(it.id, old.at)))).toBe('one');
  });

  it('trash, restore, purge, retention, compaction', async () => {
    const { vault: v0 } = await newVault();
    const a = await v0.addFile({ name: 'big', data: pattern(200_000) });
    const b = v0.addItem({ title: 'n', data: { kind: 'note', markdown: 'x' } });
    const vault = await reopen(await v0.toBytes()); // blob now lives in the saved file
    vault.trashItem(a.id, Date.now() - 31 * 86_400_000);
    vault.trashItem(b.id);
    expect(searchItems(vault.index)).toHaveLength(0);
    expect(searchItems(vault.index, { trash: true })).toHaveLength(2);
    vault.restoreItem(b.id);
    expect(searchItems(vault.index)).toHaveLength(1);
    expect(vault.purgeExpiredTrash()).toBe(1);
    // purged blob stays in the file (orphaned) until compaction
    const before = (await vault.toBytes()).length;
    expect(before).toBeGreaterThan(200_000);
    expect(vault.stats().orphanBytes).toBeGreaterThan(200_000);
    const compacted = await vault.toBytes({ compact: true });
    expect(compacted.length).toBeLessThan(before - 190_000);
    const v2 = await reopen(compacted);
    expect(Object.keys(v2.index.blobs)).toHaveLength(0);
  });

  it('trashing a folder trashes its subtree; restoring brings it back', async () => {
    const { vault } = await newVault();
    const top = vault.createFolder('top');
    const sub = vault.createFolder('sub', top.id);
    const it = vault.addItem({
      title: 'n',
      folderId: sub.id,
      data: { kind: 'note', markdown: '' },
    });
    vault.trashFolder(top.id);
    expect(it.deletedAt).toBeDefined();
    vault.restoreFolder(top.id);
    expect(it.deletedAt).toBeUndefined();
    expect(() => vault.moveFolder(top.id, sub.id)).toThrow(/cycle/);
  });

  it('lock wipes keys but keeps unsaved changes encrypted; unlock restores', async () => {
    const { vault } = await newVault();
    const it = vault.addItem({ title: 'pending', data: { kind: 'note', markdown: 'unsaved' } });
    vault.lock();
    expect(vault.locked).toBe(true);
    expect(() => vault.index).toThrow(VaultError);
    await expect(vault.unlock({ password: 'nope nope nope' })).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    await vault.unlock({ password: PW });
    expect(vault.item(it.id).title).toBe('pending');
  });

  it('password change re-wraps only the VK; old password stops working', async () => {
    const { vault } = await newVault();
    const f = await vault.addFile({ name: 'x', data: text('payload') });
    const v1 = await reopen(await vault.toBytes());
    await v1.changePassword('a brand new password');
    const bytes = await v1.toBytes();
    await expect(reopen(bytes)).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    const v2 = await reopen(bytes, 'a brand new password');
    expect(new TextDecoder().decode(await read(v2, f.id))).toBe('payload');
    expect(v2.vaultId).toBe(vault.vaultId);
  });

  it('KDF upgrade requires the current password and stores new params', async () => {
    const { vault } = await newVault();
    await expect(
      vault.upgradeKdf('wrong password here', { opslimit: 2, memlimit: 16 << 20 }),
    ).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    await vault.upgradeKdf(PW, { opslimit: 2, memlimit: 16 << 20 });
    const v2 = await reopen(await vault.toBytes());
    expect(v2.kdf.opslimit).toBe(2);
    expect(v2.kdf.memlimit).toBe(16 << 20);
  });

  it('recovery key: unlock, forced new password, old RK invalid after regeneration', async () => {
    const { vault, recoveryKey } = await newVault();
    vault.addItem({ title: 'keep me', data: { kind: 'note', markdown: '!' } });
    const bytes = await vault.toBytes();
    const r = await Vault.open(memorySource(bytes), { recoveryKey: recoveryKey! });
    expect(r.needsNewPassword).toBe(true);
    await expect(r.toBytes()).rejects.toThrow(/new password/);
    await r.changePassword('recovered password!');
    const after = await r.toBytes();
    const v3 = await reopen(after, 'recovered password!');
    expect(searchItems(v3.index)[0]!.title).toBe('keep me');
    // recovery key still valid after password change
    await expect(
      Vault.open(memorySource(after), { recoveryKey: recoveryKey! }),
    ).resolves.toBeDefined();
    const fresh = v3.regenerateRecoveryKey();
    const after2 = await v3.toBytes();
    await expect(
      Vault.open(memorySource(after2), { recoveryKey: recoveryKey! }),
    ).rejects.toMatchObject({
      code: 'BAD_RECOVERY_KEY',
    });
    await expect(Vault.open(memorySource(after2), { recoveryKey: fresh })).resolves.toBeDefined();
  });

  it('opens with the raw vault key (biometric path)', async () => {
    const { vault } = await newVault();
    const vk = vault.exportVaultKey();
    const v2 = await Vault.open(memorySource(await vault.toBytes()), { vaultKey: vk });
    expect(v2.locked).toBe(false);
  });
});

describe('env parse/serialize', () => {
  it('round-trips tricky values', () => {
    const vars = [
      { key: 'PLAIN', value: 'abc123' },
      { key: 'SPACES', value: 'hello world' },
      { key: 'QUOTES', value: `it's "quoted"` },
      { key: 'MULTI', value: 'line1\nline2' },
      { key: 'HASH', value: 'a#b # c' },
      { key: 'EMPTY', value: '' },
      { key: 'BACKSLASH', value: 'C:\\path\\x' },
      { key: 'URL', value: 'postgres://u:p@h:5432/db?ssl=true' },
      { key: 'WITH_COMMENT', value: 'x', comment: 'explains x' },
    ];
    expect(parseEnv(serializeEnv(vars))).toEqual(vars);
  });
  it('parses common .env syntax', () => {
    const src = `# db\nexport DB=postgres # inline\nSINGLE='raw \\n'\nDOUBLE="a\\nb"\nML="one\ntwo"\n\nbad line\n`;
    expect(parseEnv(src)).toEqual([
      { key: 'DB', value: 'postgres', comment: 'db' },
      { key: 'SINGLE', value: 'raw \\n' },
      { key: 'DOUBLE', value: 'a\nb' },
      { key: 'ML', value: 'one\ntwo' },
    ]);
  });
});

describe('title @mentions and custom items', () => {
  it('reads @Name in a title as a tag, never an email', () => {
    expect(itemTags({ title: 'Hostinger @work @office', tags: ['Office', 'dev'] })).toEqual([
      'Office',
      'dev',
      'work',
    ]);
    expect(itemTags({ title: 'admin@gmail.com', tags: [] })).toEqual([]);
    expect(bareTitle('ConnectHub - Admin @Office')).toBe('ConnectHub - Admin');
    expect(bareTitle('@Office')).toBe('@Office');
  });

  it('filters and lists mentions like tags; searches custom fields, secrets only on request', async () => {
    const { vault } = await newVault();
    vault.addItem({
      title: 'Hostinger VPS @Office',
      data: {
        kind: 'custom',
        type: 'VPS / Server',
        fields: [
          { name: 'Host / IP', value: '203.0.113.7', hidden: false },
          { name: 'Password', value: 'r00tpass', hidden: true },
        ],
        notes: '',
      },
    });
    vault.addItem({ title: 'Mail @office', data: { kind: 'note', markdown: '' } });
    const v2 = await reopen(await vault.toBytes());
    expect(allTags(v2.index)).toEqual(['Office']);
    expect(searchItems(v2.index, { tag: 'OFFICE' })).toHaveLength(2);
    expect(searchItems(v2.index, { kinds: ['custom'] })).toHaveLength(1);
    expect(searchItems(v2.index, { query: '203.0.113' })).toHaveLength(1);
    expect(searchItems(v2.index, { query: 'vps' })).toHaveLength(1);
    expect(searchItems(v2.index, { query: 'r00t' })).toHaveLength(0);
    expect(searchItems(v2.index, { query: 'r00t', searchValues: true })).toHaveLength(1);
  });
});
