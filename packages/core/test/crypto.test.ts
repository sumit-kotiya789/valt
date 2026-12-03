import { describe, expect, it, beforeAll } from 'vitest';
import { getSodium, VaultError } from '../src/index.ts';
import {
  deriveKek,
  deriveSubKeys,
  formatRecoveryKey,
  newKdfParams,
  parseRecoveryKey,
  passwordBytes,
  unwrapKey,
  wrapKey,
} from '../src/keys.ts';
import { sodium } from '../src/sodium.ts';
import { decryptBlob, encryptBlob, collect } from '../src/blob.ts';
import { totp, hotp } from '../src/totp.ts';
import { TEST_KDF } from './helpers.ts';
import type { BlobRef } from '../src/model.ts';

beforeAll(getSodium);
const hex = (s: string) => sodium().from_hex(s.replace(/\s/g, ''));

describe('libsodium wiring', () => {
  it('XChaCha20-Poly1305 IETF matches draft-irtf-cfrg-xchacha A.3.1', () => {
    const pt = new TextEncoder().encode(
      "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
    );
    const ct = sodium().crypto_aead_xchacha20poly1305_ietf_encrypt(
      pt,
      hex('50515253c0c1c2c3c4c5c6c7'),
      null,
      hex('404142434445464748494a4b4c4d4e4f5051525354555657'),
      hex('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f'),
    );
    expect(sodium().to_hex(ct)).toBe(
      'bd6d179d3e83d43b9576579493c0e939572a1700252bfaccbed2902c21396cbb' +
        '731c7f1b0b4aa6440bf3a82f4eda7e39ae64c6708c54c216cb96b72e1213b452' +
        '2f8c9ba40db5d945b11b69b982c1bb9e3f3fac2bc369488f76b2383565d3fff9' +
        '21f9664c97637da9768812f615c68b13b52e' +
        'c0875924c1c7987947deafd8780acf49',
    );
  });
});

describe('key derivation', () => {
  const salt = new Uint8Array(16).fill(1);
  const kdf = { alg: 1, ...TEST_KDF, salt };

  it('is deterministic for fixed salt and params', async () => {
    const a = await deriveKek(passwordBytes('pässword-12345'), kdf, null);
    const b = await deriveKek(passwordBytes('pässword-12345'), kdf, null);
    expect(sodium().to_hex(a)).toBe(sodium().to_hex(b));
    // regression vector: changes here mean existing vaults would stop opening
    expect(sodium().to_hex(a)).toMatchSnapshot();
  });

  it('normalises Unicode (NFC vs NFD give the same key)', async () => {
    const a = await deriveKek(passwordBytes('café-password'), kdf, null);
    const b = await deriveKek(passwordBytes('café-password'), kdf, null);
    expect(sodium().to_hex(a)).toBe(sodium().to_hex(b));
  });

  it('salt, password and keyfile all change the key', async () => {
    const base = sodium().to_hex(await deriveKek(passwordBytes('password-123456'), kdf, null));
    const other = { ...kdf, salt: new Uint8Array(16).fill(2) };
    expect(
      sodium().to_hex(await deriveKek(passwordBytes('password-123456'), other, null)),
    ).not.toBe(base);
    expect(sodium().to_hex(await deriveKek(passwordBytes('password-123457'), kdf, null))).not.toBe(
      base,
    );
    const kf = new Uint8Array(32).fill(9);
    expect(sodium().to_hex(await deriveKek(passwordBytes('password-123456'), kdf, kf))).not.toBe(
      base,
    );
  });

  it('wipes the password buffer', async () => {
    const pw = passwordBytes('password-123456');
    await deriveKek(pw, kdf, null);
    expect(pw.every((b) => b === 0)).toBe(true);
  });

  it('subkeys are distinct and deterministic', () => {
    const vk = new Uint8Array(32).fill(5);
    const k1 = deriveSubKeys(vk);
    const k2 = deriveSubKeys(vk);
    expect(sodium().to_hex(k1.indexKey)).toBe(sodium().to_hex(k2.indexKey));
    const all = new Set([k1.indexKey, k1.blobKey, k1.metaKey].map((k) => sodium().to_hex(k)));
    expect(all.size).toBe(3);
  });
});

describe('wrap / unwrap', () => {
  it('round-trips and rejects wrong key or AD', () => {
    const key = sodium().randombytes_buf(32);
    const kek = sodium().randombytes_buf(32);
    const ad = new Uint8Array([1, 2, 3]);
    const w = wrapKey(key, kek, ad);
    expect(unwrapKey(w, kek, ad, 'WRONG_PASSWORD')).toEqual(key);
    expect(() => unwrapKey(w, sodium().randombytes_buf(32), ad, 'WRONG_PASSWORD')).toThrow(
      VaultError,
    );
    expect(() => unwrapKey(w, kek, new Uint8Array([1, 2, 4]), 'WRONG_PASSWORD')).toThrow(
      VaultError,
    );
  });

  it('never reuses nonces', () => {
    const kek = sodium().randombytes_buf(32);
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++)
      seen.add(sodium().to_hex(wrapKey(new Uint8Array(32), kek, new Uint8Array()).nonce));
    expect(seen.size).toBe(2000);
    const salts = new Set(
      Array.from({ length: 500 }, () => sodium().to_hex(newKdfParams(TEST_KDF).salt)),
    );
    expect(salts.size).toBe(500);
  });
});

describe('recovery key', () => {
  it('formats as 14 Base32 groups and parses back, tolerating case and spaces', () => {
    const rk = sodium().randombytes_buf(32);
    const s = formatRecoveryKey(rk);
    expect(s).toMatch(/^([A-Z2-7]{4}-){13}[A-Z2-7]{3,4}$/);
    expect(parseRecoveryKey(s.toLowerCase().replace(/-/g, ' '))).toEqual(rk);
  });
  it('detects typos via checksum', () => {
    const s = formatRecoveryKey(sodium().randombytes_buf(32));
    const typo = (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    expect(() => parseRecoveryKey(typo)).toThrow(VaultError);
  });
});

describe('blob stream', () => {
  async function enc(data: Uint8Array, chunk = 16) {
    const key = sodium().randombytes_buf(32);
    const parts: Uint8Array[] = [];
    const meta = await encryptBlob(data, key, async (c) => void parts.push(c), chunk);
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    const starts: number[] = [];
    for (const p of parts) {
      starts.push(o);
      bytes.set(p, o);
      o += p.length;
    }
    const ref: BlobRef = { ...meta, offset: 0 };
    return { key, ref, bytes, starts, parts };
  }
  const dec = (bytes: Uint8Array, ref: BlobRef, key: Uint8Array) =>
    collect(
      decryptBlob(
        async (o, l) => {
          if (o + l > bytes.length) throw new VaultError('TRUNCATED');
          return bytes.slice(o, o + l);
        },
        ref,
        key,
      ),
    );

  it('round-trips sizes around chunk boundaries', async () => {
    for (const n of [0, 1, 15, 16, 17, 48, 49]) {
      const data = Uint8Array.from({ length: n }, (_, i) => i);
      const { key, ref, bytes } = await enc(data);
      expect(await dec(bytes, ref, key)).toEqual(data);
    }
  });

  it('detects reordered chunks', async () => {
    const { key, ref, parts } = await enc(new Uint8Array(48).fill(1));
    // parts[0] = stream header, parts[1..3] = chunks of equal length
    const swapped = [parts[0]!, parts[2]!, parts[1]!, parts[3]!];
    const b = new Uint8Array(swapped.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of swapped) {
      b.set(p, o);
      o += p.length;
    }
    await expect(dec(b, ref, key)).rejects.toThrow(/chunk/);
  });

  it('detects truncation (dropped final chunk) and size lies', async () => {
    const { key, ref, bytes } = await enc(new Uint8Array(48).fill(1));
    await expect(
      dec(bytes, { ...ref, size: 32, length: ref.length - 16 - 17 }, key),
    ).rejects.toThrow(VaultError);
    await expect(dec(bytes.slice(0, bytes.length - 5), ref, key)).rejects.toThrow(VaultError);
  });

  it('detects blobs swapped between files (keys and AD differ)', async () => {
    const a = await enc(new Uint8Array(20).fill(1));
    const b = await enc(new Uint8Array(20).fill(2));
    await expect(dec(b.bytes, a.ref, a.key)).rejects.toThrow(VaultError);
    // even with the right key, a different blob id breaks chunk AD
    await expect(dec(a.bytes, { ...a.ref, id: b.ref.id, key: a.ref.key }, a.key)).rejects.toThrow(
      VaultError,
    );
  });

  it('detects a flipped ciphertext bit', async () => {
    const { key, ref, bytes } = await enc(new Uint8Array(40).fill(3));
    bytes[30]! ^= 1;
    await expect(dec(bytes, ref, key)).rejects.toThrow(/chunk/);
  });
});

describe('TOTP (RFC 6238 Appendix B)', () => {
  const ascii = (s: string) => new TextEncoder().encode(s);
  const seeds = {
    'SHA-1': ascii('12345678901234567890'),
    'SHA-256': ascii('12345678901234567890123456789012'),
    'SHA-512': ascii('1234567890123456789012345678901234567890123456789012345678901234'),
  } as const;
  const vectors: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  it.each(vectors)('t=%i', async (t, s1, s256, s512) => {
    for (const [alg, want] of [
      ['SHA-1', s1],
      ['SHA-256', s256],
      ['SHA-512', s512],
    ] as const) {
      const r = await totp({ secret: seeds[alg], digits: 8, period: 30, algorithm: alg }, t * 1000);
      expect(r.code).toBe(want);
    }
  });
  it('RFC 4226 HOTP counter 0..1', async () => {
    const p = { secret: seeds['SHA-1'], digits: 6, period: 30, algorithm: 'SHA-1' as const };
    expect(await hotp(p, 0)).toBe('755224');
    expect(await hotp(p, 1)).toBe('287082');
  });
});
