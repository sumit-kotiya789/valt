/**
 * Generates test/fixtures/golden-v1.vault. Run once per format version and COMMIT the output;
 * never regenerate v1 — golden.test.ts guarantees future code still opens it.
 *   node packages/core/test/make-golden.ts
 */
import { writeFileSync } from 'node:fs';
import { getSodium, Vault, type CredentialData } from '../src/index.ts';
import { GOLDEN } from './golden.data.ts';

await getSodium();
const { vault, recoveryKey } = await Vault.create({
  name: GOLDEN.name,
  password: GOLDEN.password,
  kdf: { opslimit: 1, memlimit: 8 * 1024 * 1024 },
  now: GOLDEN.createdAt,
});
const f = vault.createFolder('Projects', null, GOLDEN.createdAt);
await vault.addFile({
  name: 'hello.txt',
  mime: 'text/plain',
  mtime: GOLDEN.createdAt,
  data: new TextEncoder().encode(GOLDEN.fileText),
  folderId: f.id,
});
vault.addItem({
  title: 'api prod',
  folderId: f.id,
  now: GOLDEN.createdAt,
  data: { kind: 'env', project: 'api', environment: 'prod', vars: GOLDEN.env },
});
const c = vault.addItem({
  title: 'Mail',
  now: GOLDEN.createdAt,
  data: {
    kind: 'credential',
    username: 'me',
    password: 'old-password-1',
    url: '',
    notes: '',
    totp: '',
    fields: [],
  },
});
vault.updateItem(
  c.id,
  { data: { ...(c.data as CredentialData), password: GOLDEN.password2 } },
  { now: GOLDEN.createdAt + 1000 },
);
writeFileSync(new URL('./fixtures/golden-v1.vault', import.meta.url), await vault.toBytes());
writeFileSync(new URL('./fixtures/golden-v1.recovery.txt', import.meta.url), recoveryKey + '\n');
console.error('written');
