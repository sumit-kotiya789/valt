/**
 * Byte layout of the .vault container. docs/FORMAT.md is the normative description;
 * keep the two in sync.
 */
import { getU64, setU64, utf8, concat } from './bytes.ts';
import { VaultError } from './errors.ts';
import { sodium, constantTimeEqual } from './sodium.ts';

export const MAGIC = 'VLT1';
export const FOOTER_MAGIC = 'VLTF';
export const FORMAT_VERSION = 1;
export const HEADER_LEN = 272;
export const FOOTER_LEN = 104;
export const KDF_ARGON2ID13 = 1;
export const FLAG_KEYFILE = 1;
export const FLAG_RECOVERY = 2;

const OFF = {
  version: 4,
  headerLen: 6,
  kdfAlg: 8,
  flags: 9,
  ops: 12,
  mem: 16,
  salt: 24,
  vaultId: 40,
  createdAt: 56,
  masterNonce: 64,
  masterCt: 88,
  recNonce: 136,
  recCt: 160,
  checksum: 208,
  mac: 240,
} as const;

export const KDF_LIMITS = { minOps: 1, maxOps: 64, minMem: 8192, maxMem: 4 * 1024 ** 3 };

function startsWith(b: Uint8Array, ascii: string): boolean {
  for (let i = 0; i < ascii.length; i++) if (b[i] !== ascii.charCodeAt(i)) return false;
  return true;
}

export interface KdfParams {
  alg: number;
  opslimit: number;
  memlimit: number;
  salt: Uint8Array;
}

export interface Wrapped {
  nonce: Uint8Array; // 24
  ct: Uint8Array; // 48 (32-byte key + 16-byte tag)
}

export interface Header {
  version: number;
  kdf: KdfParams;
  keyfileRequired: boolean;
  vaultId: Uint8Array; // 16
  createdAt: number;
  master: Wrapped;
  recovery: Wrapped | null;
  /** bytes[0..240): everything the header MAC covers. Filled by encode/decode. */
  raw?: Uint8Array;
  mac?: Uint8Array;
}

/**
 * Associated data that binds the master-wrapped VK to KDF params, keyfile flag, salt and vault
 * id. The recovery flag is masked out so adding/removing a recovery key needs no password.
 */
export function masterWrapAd(h: Header): Uint8Array {
  const ad = headerPrefix(h);
  ad[OFF.flags] = ad[OFF.flags]! & FLAG_KEYFILE;
  return ad;
}

/** Recovery wrap does not depend on the KDF salt, so password changes need not touch it. */
export function recoveryWrapAd(vaultId: Uint8Array): Uint8Array {
  return concat([utf8.encode('VLT1-recovery'), vaultId]);
}

function headerPrefix(h: Header): Uint8Array {
  const b = new Uint8Array(OFF.masterNonce);
  const dv = new DataView(b.buffer);
  b.set(utf8.encode(MAGIC), 0);
  dv.setUint16(OFF.version, FORMAT_VERSION, true);
  dv.setUint16(OFF.headerLen, HEADER_LEN, true);
  b[OFF.kdfAlg] = h.kdf.alg;
  b[OFF.flags] = (h.keyfileRequired ? FLAG_KEYFILE : 0) | (h.recovery ? FLAG_RECOVERY : 0);
  dv.setUint32(OFF.ops, h.kdf.opslimit, true);
  setU64(dv, OFF.mem, h.kdf.memlimit);
  b.set(h.kdf.salt, OFF.salt);
  b.set(h.vaultId, OFF.vaultId);
  setU64(dv, OFF.createdAt, h.createdAt);
  return b;
}

/** Serialises everything except the MAC; returns the 240 bytes the MAC covers. */
export function encodeHeaderBody(h: Header): Uint8Array {
  const b = new Uint8Array(OFF.mac);
  b.set(headerPrefix(h), 0);
  b.set(h.master.nonce, OFF.masterNonce);
  b.set(h.master.ct, OFF.masterCt);
  if (h.recovery) {
    b.set(h.recovery.nonce, OFF.recNonce);
    b.set(h.recovery.ct, OFF.recCt);
  }
  b.set(sodium().crypto_generichash(32, b.subarray(0, OFF.checksum), null), OFF.checksum);
  return b;
}

export function headerMac(body: Uint8Array, metaKey: Uint8Array): Uint8Array {
  return sodium().crypto_auth(body, metaKey);
}

export function verifyHeaderMac(h: Header, metaKey: Uint8Array): void {
  if (!h.raw || !h.mac || !sodium().crypto_auth_verify(h.mac, h.raw, metaKey))
    throw new VaultError('TAMPERED', 'header MAC');
}

/**
 * Parses and checksum-validates a header. Pre-unlock this can only detect accidental
 * corruption (the checksum is unkeyed); the keyed MAC is checked after unlock.
 */
export function decodeHeader(b: Uint8Array): Header {
  if (b.length < 8) throw new VaultError('TRUNCATED', 'header');
  if (!startsWith(b, MAGIC)) throw new VaultError('BAD_MAGIC');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const version = dv.getUint16(OFF.version, true);
  if (version !== FORMAT_VERSION) throw new VaultError('UNSUPPORTED_VERSION', `v${version}`);
  if (dv.getUint16(OFF.headerLen, true) !== HEADER_LEN)
    throw new VaultError('CORRUPT_HEADER', 'length');
  if (b.length < HEADER_LEN) throw new VaultError('TRUNCATED', 'header');
  const sum = sodium().crypto_generichash(32, b.subarray(0, OFF.checksum), null);
  if (!constantTimeEqual(sum, b.subarray(OFF.checksum, OFF.mac)))
    throw new VaultError('CORRUPT_HEADER', 'checksum');
  const flags = b[OFF.flags]!;
  const alg = b[OFF.kdfAlg]!;
  if (alg !== KDF_ARGON2ID13) throw new VaultError('UNSUPPORTED_VERSION', 'kdf');
  if (flags & ~(FLAG_KEYFILE | FLAG_RECOVERY)) throw new VaultError('UNSUPPORTED_VERSION', 'flags');
  const ops = dv.getUint32(OFF.ops, true);
  const mem = getU64(dv, OFF.mem);
  // Bounds stop a crafted header from requesting absurd work/memory at unlock time.
  if (
    ops < KDF_LIMITS.minOps ||
    ops > KDF_LIMITS.maxOps ||
    mem < KDF_LIMITS.minMem ||
    mem > KDF_LIMITS.maxMem
  )
    throw new VaultError('CORRUPT_HEADER', 'kdf params out of range');
  return {
    version,
    kdf: {
      alg,
      opslimit: ops,
      memlimit: mem,
      salt: b.slice(OFF.salt, OFF.salt + 16),
    },
    keyfileRequired: (flags & FLAG_KEYFILE) !== 0,
    vaultId: b.slice(OFF.vaultId, OFF.vaultId + 16),
    createdAt: getU64(dv, OFF.createdAt),
    master: {
      nonce: b.slice(OFF.masterNonce, OFF.masterNonce + 24),
      ct: b.slice(OFF.masterCt, OFF.masterCt + 48),
    },
    recovery:
      flags & FLAG_RECOVERY
        ? {
            nonce: b.slice(OFF.recNonce, OFF.recNonce + 24),
            ct: b.slice(OFF.recCt, OFF.recCt + 48),
          }
        : null,
    raw: b.slice(0, OFF.mac),
    mac: b.slice(OFF.mac, HEADER_LEN),
  };
}

export interface Footer {
  blobOffset: number;
  blobLength: number;
  indexOffset: number;
  indexLength: number;
  fileChecksum: Uint8Array;
  mac?: Uint8Array;
}

export function encodeFooter(f: Footer, metaKey: Uint8Array, hdrMac: Uint8Array): Uint8Array {
  const b = new Uint8Array(FOOTER_LEN);
  const dv = new DataView(b.buffer);
  b.set(utf8.encode(FOOTER_MAGIC), 0);
  dv.setUint16(4, 1, true);
  dv.setUint16(6, FOOTER_LEN, true);
  setU64(dv, 8, f.blobOffset);
  setU64(dv, 16, f.blobLength);
  setU64(dv, 24, f.indexOffset);
  setU64(dv, 32, f.indexLength);
  b.set(f.fileChecksum, 40);
  b.set(sodium().crypto_auth(concat([b.subarray(0, 72), hdrMac]), metaKey), 72);
  return b;
}

export function decodeFooter(b: Uint8Array, fileSize: number): Footer {
  if (b.length !== FOOTER_LEN || !startsWith(b, FOOTER_MAGIC))
    throw new VaultError('TRUNCATED', 'footer missing');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint16(4, true) !== 1 || dv.getUint16(6, true) !== FOOTER_LEN)
    throw new VaultError('CORRUPT_FOOTER', 'version');
  const f: Footer = {
    blobOffset: getU64(dv, 8),
    blobLength: getU64(dv, 16),
    indexOffset: getU64(dv, 24),
    indexLength: getU64(dv, 32),
    fileChecksum: b.slice(40, 72),
    mac: b.slice(72, 104),
  };
  const end = fileSize - FOOTER_LEN;
  if (
    f.blobOffset !== HEADER_LEN ||
    f.blobOffset + f.blobLength !== f.indexOffset ||
    f.indexOffset + f.indexLength !== end ||
    f.indexLength < 24 + 16
  )
    throw new VaultError('CORRUPT_FOOTER', 'extents');
  return f;
}

export function verifyFooterMac(
  footerBytes: Uint8Array,
  metaKey: Uint8Array,
  hdrMac: Uint8Array,
): void {
  const ok = sodium().crypto_auth_verify(
    footerBytes.subarray(72, 104),
    concat([footerBytes.subarray(0, 72), hdrMac]),
    metaKey,
  );
  if (!ok) throw new VaultError('TAMPERED', 'footer MAC');
}
