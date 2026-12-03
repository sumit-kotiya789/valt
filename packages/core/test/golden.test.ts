import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  collect,
  getSodium,
  memorySource,
  searchItems,
  Vault,
  verifyVault,
  type CredentialData,
  type EnvData,
} from '../src/index.ts';
import { GOLDEN } from './golden.data.ts';

const load = (f: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));

describe('golden v1 fixture (backward compatibility)', () => {
  it('opens and reads every item type', async () => {
    await getSodium();
    const v = await Vault.open(memorySource(load('golden-v1.vault')), {
      password: GOLDEN.password,
    });
    expect(v.index.name).toBe(GOLDEN.name);
    expect(v.createdAt).toBe(GOLDEN.createdAt);
    const items = searchItems(v.index);
    const file = items.find((i) => i.data.kind === 'file')!;
    expect(new TextDecoder().decode(await collect(v.readFile(file.id)))).toBe(GOLDEN.fileText);
    expect((items.find((i) => i.data.kind === 'env')!.data as EnvData).vars).toEqual(GOLDEN.env);
    const cred = items.find((i) => i.data.kind === 'credential')!;
    expect((cred.data as CredentialData).password).toBe(GOLDEN.password2);
    expect((cred.history[0]!.data as CredentialData).password).toBe('old-password-1');
    expect(v.folderPath(file.folderId).map((f) => f.name)).toEqual(['Projects']);
  });

  it('opens with its recovery key and passes deep verify', async () => {
    const rk = readFileSync(
      new URL('./fixtures/golden-v1.recovery.txt', import.meta.url),
      'utf8',
    ).trim();
    await expect(
      Vault.open(memorySource(load('golden-v1.vault')), { recoveryKey: rk }),
    ).resolves.toBeDefined();
    const r = await verifyVault(memorySource(load('golden-v1.vault')), {
      password: GOLDEN.password,
    });
    expect(r.ok).toBe(true);
  });

  /**
   * Migration harness: when FORMAT_VERSION 2 exists, add golden-v2 and assert that
   * opening v1 then saving produces a file the v2 reader accepts with identical content.
   */
  it('v1 survives a save round-trip unchanged in content', async () => {
    const v = await Vault.open(memorySource(load('golden-v1.vault')), {
      password: GOLDEN.password,
    });
    const again = await Vault.open(memorySource(await v.toBytes()), { password: GOLDEN.password });
    expect(JSON.stringify(searchItems(again.index))).toBe(JSON.stringify(searchItems(v.index)));
  });
});
