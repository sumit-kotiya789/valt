import _sodium from 'libsodium-wrappers-sumo';

export type Sodium = typeof _sodium;

let ready: Promise<Sodium> | null = null;

/** Resolves once libsodium's WASM is initialised. Every core entry point awaits this. */
export function getSodium(): Promise<Sodium> {
  ready ??= _sodium.ready.then(() => _sodium);
  return ready;
}

/** Synchronous accessor, valid only after getSodium() resolved once. */
export function sodium(): Sodium {
  return _sodium;
}

/** Overwrite a buffer with zeros (libsodium memzero). Safe on null/undefined. */
export function wipe(...bufs: (Uint8Array | null | undefined)[]): void {
  for (const b of bufs) if (b && b.length) _sodium.memzero(b);
}

export function randomBytes(n: number): Uint8Array {
  return _sodium.randombytes_buf(n);
}

/** Constant-time equality for equal-length buffers. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && _sodium.memcmp(a, b);
}
