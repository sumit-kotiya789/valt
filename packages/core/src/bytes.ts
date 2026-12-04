import { VaultError } from './errors.ts';
import { sodium } from './sodium.ts';

/** Random-access read view over a vault file (Node fd, Tauri command, browser File, memory). */
export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
  close?(): Promise<void>;
}

/** Sequential writer for a new vault file. */
export interface ByteSink {
  write(data: Uint8Array): Promise<void>;
  /** Flush to stable storage (fsync). No-op where the platform cannot. */
  sync?(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Holding area for ciphertext of blobs added since the last save. Only ciphertext ever
 * goes here, so a disk-backed implementation never writes plaintext. dispose() empties it
 * and frees its storage; it must stay usable afterwards (offsets start again at 0).
 */
export interface Staging {
  append(data: Uint8Array): Promise<number>;
  read(offset: number, length: number): Promise<Uint8Array>;
  dispose(): Promise<void>;
}

export function memorySource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.length,
    async read(offset, length) {
      if (offset < 0 || offset + length > bytes.length) throw new VaultError('TRUNCATED');
      return bytes.slice(offset, offset + length);
    },
  };
}

export class MemorySink implements ByteSink {
  private parts: Uint8Array[] = [];
  closed = false;
  async write(data: Uint8Array): Promise<void> {
    this.parts.push(data.slice());
  }
  async close(): Promise<void> {
    this.closed = true;
  }
  toBytes(): Uint8Array {
    return concat(this.parts);
  }
}

export class MemoryStaging implements Staging {
  private parts: Uint8Array[] = [];
  private starts: number[] = [];
  private size = 0;
  async append(data: Uint8Array): Promise<number> {
    const at = this.size;
    this.parts.push(data.slice());
    this.starts.push(at);
    this.size += data.length;
    return at;
  }
  async read(offset: number, length: number): Promise<Uint8Array> {
    if (offset + length > this.size) throw new VaultError('TRUNCATED', 'staging');
    const out = new Uint8Array(length);
    // ponytail: linear scan over parts; binary search if staging ever holds 100k+ parts
    let i = this.starts.findLastIndex((s) => s <= offset);
    let written = 0;
    while (written < length) {
      const part = this.parts[i]!;
      const from = offset + written - this.starts[i]!;
      const take = Math.min(part.length - from, length - written);
      out.set(part.subarray(from, from + take), written);
      written += take;
      i++;
    }
    return out;
  }
  async dispose(): Promise<void> {
    this.parts = [];
    this.starts = [];
    this.size = 0;
  }
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const utf8 = {
  encode: (s: string): Uint8Array => new TextEncoder().encode(s),
  decode: (b: Uint8Array): string => new TextDecoder('utf-8', { fatal: true }).decode(b),
};

export function toB64(b: Uint8Array): string {
  return sodium().to_base64(b, sodium().base64_variants.ORIGINAL);
}
export function fromB64(s: string): Uint8Array {
  return sodium().from_base64(s, sodium().base64_variants.ORIGINAL);
}
export function toHex(b: Uint8Array): string {
  return sodium().to_hex(b);
}

/** JSON with recursively sorted object keys, so equal content always hashes equally. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

/** Little-endian u64 that must stay within Number.MAX_SAFE_INTEGER (files < 8 PiB). */
export function getU64(dv: DataView, off: number): number {
  const v = dv.getBigUint64(off, true);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new VaultError('CORRUPT_FOOTER', 'u64 overflow');
  return Number(v);
}
export function setU64(dv: DataView, off: number, v: number): void {
  dv.setBigUint64(off, BigInt(v), true);
}

/** Read a whole ByteSource sequentially in bounded pieces. */
export async function* readRange(
  src: ByteSource,
  offset: number,
  length: number,
  piece = 1 << 20,
): AsyncGenerator<Uint8Array> {
  for (let done = 0; done < length;) {
    const n = Math.min(piece, length - done);
    yield await src.read(offset + done, n);
    done += n;
  }
}
