import { collect, getSodium, memorySource, Vault, type ByteSource } from '../src/index.ts';

/** Tiny Argon2id cost so tests run fast. Real vaults default to KDF_PRESETS.standard. */
export const TEST_KDF = { opslimit: 1, memlimit: 8 * 1024 * 1024 };
export const PW = 'correct horse battery staple';

export async function newVault(name = 'Test') {
  await getSodium();
  return Vault.create({ name, password: PW, kdf: TEST_KDF });
}

export async function saved(v: Vault): Promise<Uint8Array> {
  return v.toBytes();
}

export async function reopen(bytes: Uint8Array, password = PW): Promise<Vault> {
  return Vault.open(memorySource(bytes), { password });
}

export function src(bytes: Uint8Array): ByteSource {
  return memorySource(bytes);
}

export const text = (s: string) => new TextEncoder().encode(s);
export const read = async (v: Vault, id: string) => collect(v.readFile(id));

export function pattern(n: number, seed = 7): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 255;
  return b;
}
