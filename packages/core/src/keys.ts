/** Key hierarchy: password (+keyfile) -> KEK -> wraps VK; VK -> subkeys; RK -> wraps VK. */
import { concat, utf8 } from './bytes.ts';
import { VaultError } from './errors.ts';
import { KDF_ARGON2ID13, type KdfParams, type Wrapped } from './format.ts';
import { sodium, randomBytes, wipe } from './sodium.ts';

export const KEY_BYTES = 32;
const MiB = 1024 * 1024;

/**
 * Presets. "standard" keeps libsodium MODERATE's 256 MiB memory but uses 2 passes so unlock
 * lands near 1 s on a desktop WASM runtime (MODERATE's 3 passes measured ~1.5 s).
 */
export const KDF_PRESETS = {
  standard: { opslimit: 2, memlimit: 256 * MiB },
  strong: { opslimit: 3, memlimit: 512 * MiB },
  maximum: { opslimit: 4, memlimit: 1024 * MiB },
} as const;
export type KdfPreset = keyof typeof KDF_PRESETS;

/** Argon2id implementation hook: the UI swaps in a Web Worker version. */
export type KdfFn = (
  password: Uint8Array,
  salt: Uint8Array,
  opslimit: number,
  memlimit: number,
) => Promise<Uint8Array>;

export const argon2idLocal: KdfFn = async (password, salt, opslimit, memlimit) =>
  sodium().crypto_pwhash(
    KEY_BYTES,
    password,
    salt,
    opslimit,
    memlimit,
    sodium().crypto_pwhash_ALG_ARGON2ID13,
  );

export function newKdfParams(p: { opslimit: number; memlimit: number }): KdfParams {
  return { alg: KDF_ARGON2ID13, ...p, salt: randomBytes(sodium().crypto_pwhash_SALTBYTES) };
}

/** UTF-8 of the NFC-normalised password, so the same password works on every OS keyboard. */
export function passwordBytes(pw: string): Uint8Array {
  return utf8.encode(pw.normalize('NFC'));
}

/**
 * KEK = Argon2id(password, salt); with a keyfile, KEK = BLAKE2b-256(key=BLAKE2b(keyfile), msg=argon).
 * Wipes the password bytes and intermediate output.
 */
export async function deriveKek(
  password: Uint8Array,
  kdf: KdfParams,
  keyfile: Uint8Array | null,
  kdfFn: KdfFn = argon2idLocal,
): Promise<Uint8Array> {
  if (kdf.alg !== KDF_ARGON2ID13) throw new VaultError('UNSUPPORTED_VERSION', 'kdf');
  const raw = await kdfFn(password, kdf.salt, kdf.opslimit, kdf.memlimit);
  wipe(password);
  if (!keyfile) return raw;
  const kfKey = sodium().crypto_generichash(32, keyfile, null);
  const kek = sodium().crypto_generichash(32, raw, kfKey);
  wipe(raw, kfKey);
  return kek;
}

export function wrapKey(key: Uint8Array, kek: Uint8Array, ad: Uint8Array): Wrapped {
  const nonce = randomBytes(24);
  const ct = sodium().crypto_aead_xchacha20poly1305_ietf_encrypt(key, ad, null, nonce, kek);
  return { nonce, ct };
}

export function unwrapKey(
  w: Wrapped,
  kek: Uint8Array,
  ad: Uint8Array,
  code: 'WRONG_PASSWORD' | 'BAD_RECOVERY_KEY' | 'CORRUPT_BLOB' | 'CORRUPT_INDEX',
): Uint8Array {
  try {
    return sodium().crypto_aead_xchacha20poly1305_ietf_decrypt(null, w.ct, ad, w.nonce, kek);
  } catch {
    throw new VaultError(code);
  }
}

export interface SubKeys {
  indexKey: Uint8Array;
  blobKey: Uint8Array;
  metaKey: Uint8Array;
}

const SUBKEY_CTX = 'VaultKey'; // crypto_kdf context: exactly 8 bytes
export function deriveSubKeys(vk: Uint8Array): SubKeys {
  const d = (id: number) => sodium().crypto_kdf_derive_from_key(KEY_BYTES, id, SUBKEY_CTX, vk);
  return { indexKey: d(1), blobKey: d(2), metaKey: d(3) };
}

export function wipeSubKeys(k: SubKeys | null): void {
  if (k) wipe(k.indexKey, k.blobKey, k.metaKey);
}

// ---- Recovery key -------------------------------------------------------------------

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(bytes: Uint8Array): string {
  let bits = 0;
  let val = 0;
  let out = '';
  for (const byte of bytes) {
    val = (val << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}

function unbase32(s: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let val = 0;
  for (const c of s) {
    const i = B32.indexOf(c);
    if (i < 0) throw new VaultError('BAD_RECOVERY_KEY');
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** 32 random bytes + 2-byte BLAKE2b checksum, Base32, groups of 4: 14 groups. */
export function formatRecoveryKey(rk: Uint8Array): string {
  const sum = sodium().crypto_generichash(16, rk, null).subarray(0, 2);
  return base32(concat([rk, sum]))
    .match(/.{1,4}/g)!
    .join('-');
}

export function parseRecoveryKey(text: string): Uint8Array {
  const clean = text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/0/g, 'O')
    .replace(/1/g, 'I')
    .replace(/8/g, 'B');
  const bytes = unbase32(clean);
  if (bytes.length !== 34) throw new VaultError('BAD_RECOVERY_KEY');
  const rk = bytes.slice(0, 32);
  const sum = sodium().crypto_generichash(16, rk, null).subarray(0, 2);
  if (sum[0] !== bytes[32] || sum[1] !== bytes[33]) throw new VaultError('BAD_RECOVERY_KEY');
  return rk;
}

export function recoveryKek(rk: Uint8Array): Uint8Array {
  return sodium().crypto_kdf_derive_from_key(KEY_BYTES, 1, 'Recovery', rk);
}

export function generateKeyfile(): Uint8Array {
  return randomBytes(32);
}
