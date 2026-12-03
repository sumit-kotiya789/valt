/**
 * File contents are stored as crypto_secretstream_xchacha20poly1305 streams under a random
 * per-blob key. Every chunk carries AD = blobId || u64le(chunkIndex), the last chunk carries
 * TAG_FINAL, so chunks cannot be reordered, dropped, truncated, or moved to another blob.
 */
import { concat, fromB64, toB64, toHex, utf8 } from './bytes.ts';
import { VaultError } from './errors.ts';
import { wrapKey, unwrapKey } from './keys.ts';
import type { BlobRef } from './model.ts';
import { randomBytes, sodium, wipe } from './sodium.ts';

export const CHUNK_SIZE = 64 * 1024;
const HEADER = 24; // secretstream header
const ABYTES = 17; // secretstream per-chunk overhead

export type ByteInput = Uint8Array | AsyncIterable<Uint8Array> | Iterable<Uint8Array>;

export function chunkCount(size: number, chunk: number): number {
  return Math.max(1, Math.ceil(size / chunk));
}

export function cipherLength(size: number, chunk = CHUNK_SIZE): number {
  return HEADER + size + chunkCount(size, chunk) * ABYTES;
}

function chunkAd(blobId: Uint8Array, i: number): Uint8Array {
  const ad = new Uint8Array(24);
  ad.set(blobId, 0);
  new DataView(ad.buffer).setBigUint64(16, BigInt(i), true);
  return ad;
}

function keyAd(blobId: Uint8Array): Uint8Array {
  return concat([utf8.encode('VLT1-blobkey'), blobId]);
}

/** Re-cuts an arbitrary byte stream into exact `size`-byte pieces; the last may be short or empty. */
async function* rechunk(input: ByteInput, size: number): AsyncGenerator<Uint8Array> {
  if (input instanceof Uint8Array) {
    for (let o = 0; o < input.length; o += size) yield input.subarray(o, o + size);
    return;
  }
  let buf = new Uint8Array(size);
  let fill = 0;
  for await (const part of input as AsyncIterable<Uint8Array>) {
    let p = 0;
    while (p < part.length) {
      const take = Math.min(size - fill, part.length - p);
      buf.set(part.subarray(p, p + take), fill);
      fill += take;
      p += take;
      if (fill === size) {
        yield buf;
        buf = new Uint8Array(size);
        fill = 0;
      }
    }
  }
  if (fill) yield buf.subarray(0, fill);
}

/**
 * Encrypts `input`, handing ciphertext pieces to `emit` in order. Memory use is one chunk.
 * Returns the BlobRef (offset is filled in by the caller once placement is known).
 */
export async function encryptBlob(
  input: ByteInput,
  blobKey: Uint8Array,
  emit: (ct: Uint8Array) => Promise<void>,
  chunk = CHUNK_SIZE,
): Promise<Omit<BlobRef, 'offset'>> {
  const s = sodium();
  const idBytes = randomBytes(16);
  const fileKey = s.crypto_secretstream_xchacha20poly1305_keygen();
  const { state, header } = s.crypto_secretstream_xchacha20poly1305_init_push(fileKey);
  await emit(header);
  const hash = s.crypto_generichash_init(null, 32);
  let length = HEADER;
  let size = 0;
  let index = 0;
  let pending: Uint8Array | null = null;
  const push = async (plain: Uint8Array, final: boolean) => {
    const tag = final
      ? s.crypto_secretstream_xchacha20poly1305_TAG_FINAL
      : s.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
    const ct = s.crypto_secretstream_xchacha20poly1305_push(
      state,
      plain,
      chunkAd(idBytes, index++),
      tag,
    );
    s.crypto_generichash_update(hash, plain);
    size += plain.length;
    length += ct.length;
    wipe(plain);
    await emit(ct);
  };
  for await (const piece of rechunk(input, chunk)) {
    // copy: rechunk may hand out views into caller-owned memory we must not wipe
    if (pending) await push(pending, false);
    pending = piece.slice();
  }
  await push(pending ?? new Uint8Array(0), true);
  const w = wrapKey(fileKey, blobKey, keyAd(idBytes));
  wipe(fileKey);
  return {
    id: toHex(idBytes),
    length,
    size,
    chunk,
    key: toB64(concat([w.nonce, w.ct])),
    hash: toHex(s.crypto_generichash_final(hash, 32)),
  };
}

/**
 * Decrypts a blob chunk by chunk. Throws CORRUPT_BLOB on any authentication failure,
 * reordering, truncation, trailing data, or size/hash mismatch.
 */
export async function* decryptBlob(
  read: (offset: number, length: number) => Promise<Uint8Array>,
  ref: BlobRef,
  blobKey: Uint8Array,
): AsyncGenerator<Uint8Array> {
  const s = sodium();
  const idBytes = s.from_hex(ref.id);
  const wrapped = fromB64(ref.key);
  if (wrapped.length !== 24 + 48) throw new VaultError('CORRUPT_INDEX', 'blob key');
  const fileKey = unwrapKey(
    { nonce: wrapped.subarray(0, 24), ct: wrapped.subarray(24) },
    blobKey,
    keyAd(idBytes),
    'CORRUPT_BLOB',
  );
  if (ref.length !== cipherLength(ref.size, ref.chunk))
    throw new VaultError('CORRUPT_BLOB', 'length mismatch');
  let state: number;
  try {
    state = s.crypto_secretstream_xchacha20poly1305_init_pull(
      await read(ref.offset, HEADER),
      fileKey,
    ) as unknown as number;
  } finally {
    wipe(fileKey);
  }
  const n = chunkCount(ref.size, ref.chunk);
  const hash = s.crypto_generichash_init(null, 32);
  let pos = ref.offset + HEADER;
  for (let i = 0; i < n; i++) {
    const plainLen = i < n - 1 ? ref.chunk : ref.size - (n - 1) * ref.chunk;
    const ct = await read(pos, plainLen + ABYTES);
    pos += ct.length;
    const r = s.crypto_secretstream_xchacha20poly1305_pull(
      state as never,
      ct,
      chunkAd(idBytes, i),
    ) as { message: Uint8Array; tag: number } | false;
    const wantTag =
      i === n - 1
        ? s.crypto_secretstream_xchacha20poly1305_TAG_FINAL
        : s.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
    if (!r || r.tag !== wantTag || r.message.length !== plainLen)
      throw new VaultError('CORRUPT_BLOB', `chunk ${i}`);
    s.crypto_generichash_update(hash, r.message);
    yield r.message;
  }
  if (toHex(s.crypto_generichash_final(hash, 32)) !== ref.hash)
    throw new VaultError('CORRUPT_BLOB', 'content hash');
}

export async function collect(gen: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const p of gen) parts.push(p);
  return concat(parts);
}
