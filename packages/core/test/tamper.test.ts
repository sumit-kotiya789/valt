import { beforeAll, describe, expect, it } from 'vitest';
import {
  CHUNK_SIZE,
  FOOTER_LEN,
  HEADER_LEN,
  getSodium,
  isVaultError,
  memorySource,
  verifyVault,
  Vault,
  type FileData,
} from '../src/index.ts';
import { sodium } from '../src/sodium.ts';
import { newVault, pattern, PW, read, reopen } from './helpers.ts';

beforeAll(getSodium);

async function sample() {
  const { vault } = await newVault();
  const a = await vault.addFile({ name: 'a.bin', data: pattern(3 * CHUNK_SIZE, 1) });
  const b = await vault.addFile({ name: 'b.bin', data: pattern(3 * CHUNK_SIZE, 2) });
  vault.addItem({ title: 'secret', data: { kind: 'note', markdown: 'top secret' } });
  const bytes = await vault.toBytes();
  const v = await reopen(bytes);
  const blobOf = (id: string) => v.index.blobs[(v.item(id).data as FileData).blobId]!;
  return { bytes, a: a.id, b: b.id, blobA: blobOf(a.id), blobB: blobOf(b.id) };
}

/** Re-computes the unkeyed header checksum, like an attacker who knows the format would. */
function fixHeaderChecksum(b: Uint8Array) {
  b.set(sodium().crypto_generichash(32, b.subarray(0, 208), null), 208);
}

async function openErr(bytes: Uint8Array) {
  try {
    await Vault.open(memorySource(bytes), { password: PW });
    return null;
  } catch (e) {
    expect(isVaultError(e)).toBe(true);
    return (e as { code: string }).code;
  }
}

describe('tamper detection', () => {
  it('header bytes: magic, version, kdf params, salt, wrapped keys, MAC', async () => {
    const { bytes } = await sample();
    const flip = (i: number) => {
      const b = bytes.slice();
      b[i]! ^= 0x40;
      return b;
    };
    expect(await openErr(flip(0))).toBe('BAD_MAGIC');
    expect(await openErr(flip(4))).toBe('UNSUPPORTED_VERSION');
    for (const i of [12, 16, 30, 45, 60, 70, 100, 140, 170, 220])
      expect(await openErr(flip(i))).toBe('CORRUPT_HEADER');
    expect(await openErr(flip(250))).toBe('TAMPERED'); // MAC bytes
  });

  it('header tamper with recomputed checksum is still caught (AEAD AD / keyed MAC)', async () => {
    const { bytes } = await sample();
    for (const [i, want] of [
      [30, 'WRONG_PASSWORD'], // salt
      [12, 'WRONG_PASSWORD'], // opslimit 1 -> 3
      [9, 'TAMPERED'], // recovery flag: masked out of the wrap AD, caught by header MAC
      [45, 'WRONG_PASSWORD'], // vault id is in master-wrap AD
      [170, 'TAMPERED'], // recovery wrap: covered only by header MAC
    ] as const) {
      const b = bytes.slice();
      b[i]! ^= 2;
      fixHeaderChecksum(b);
      expect(await openErr(b)).toBe(want);
    }
  });

  it('index and footer bytes', async () => {
    const { bytes } = await sample();
    const dv = new DataView(bytes.buffer, bytes.byteOffset);
    const footer = bytes.length - FOOTER_LEN;
    const indexOffset = Number(dv.getBigUint64(footer + 24, true));
    for (const i of [indexOffset, indexOffset + 30, footer - 1]) {
      const b = bytes.slice();
      b[i]! ^= 1;
      expect(await openErr(b)).toBe('CORRUPT_INDEX');
    }
    for (const i of [
      footer,
      footer + 10,
      footer + 26,
      footer + 50,
      footer + 80,
      bytes.length - 1,
    ]) {
      const b = bytes.slice();
      b[i]! ^= 1;
      expect(await openErr(b)).toMatch(/TRUNCATED|CORRUPT_FOOTER|TAMPERED/);
    }
  });

  it('truncation and appended garbage', async () => {
    const { bytes } = await sample();
    for (const n of [0, 3, 100, HEADER_LEN, HEADER_LEN + 10, bytes.length / 2, bytes.length - 1])
      expect(await openErr(bytes.slice(0, n))).toMatch(/TRUNCATED|BAD_MAGIC|CORRUPT_FOOTER/);
    const longer = new Uint8Array(bytes.length + 7);
    longer.set(bytes);
    expect(await openErr(longer)).toMatch(/TRUNCATED|CORRUPT_FOOTER/);
  });

  it('blob byte flip: reading fails, verify reports it, file checksum catches it', async () => {
    const { bytes, a, blobA } = await sample();
    const b = bytes.slice();
    b[blobA.offset + 24 + 100]! ^= 1;
    const v = await Vault.open(memorySource(b), { password: PW });
    await expect(read(v, a)).rejects.toMatchObject({ code: 'CORRUPT_BLOB' });
    const r = await verifyVault(memorySource(b), { password: PW }, { kdfFn: undefined });
    expect(r.ok).toBe(false);
    expect(r.steps.find((s) => !s.ok)!.step).toBe('file checksum');
  });

  it('blob tamper that bypasses the file checksum is caught by chunk AEAD', async () => {
    const { bytes, a, b: bid, blobA, blobB } = await sample();
    const v = await Vault.open(memorySource(bytes), { password: PW });
    // swap two equal-sized blobs inside the file
    const swapped = bytes.slice();
    swapped.set(bytes.subarray(blobB.offset, blobB.offset + blobB.length), blobA.offset);
    swapped.set(bytes.subarray(blobA.offset, blobA.offset + blobA.length), blobB.offset);
    const vs = await Vault.open(memorySource(swapped), { password: PW });
    await expect(read(vs, a)).rejects.toMatchObject({ code: 'CORRUPT_BLOB' });
    await expect(read(vs, bid)).rejects.toMatchObject({ code: 'CORRUPT_BLOB' });
    // reorder chunks 0 and 1 of blob A
    const c = CHUNK_SIZE + 17;
    const s0 = blobA.offset + 24;
    const re = bytes.slice();
    re.set(bytes.subarray(s0 + c, s0 + 2 * c), s0);
    re.set(bytes.subarray(s0, s0 + c), s0 + c);
    const vr = await Vault.open(memorySource(re), { password: PW });
    await expect(read(vr, a)).rejects.toMatchObject({ code: 'CORRUPT_BLOB' });
    // untouched vault still reads
    expect((await read(v, a)).length).toBe(3 * CHUNK_SIZE);
  });
});
