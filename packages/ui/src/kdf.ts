/**
 * Argon2id in a Web Worker so the UI thread never blocks while unlocking.
 * The password buffer is transferred (moved), and the worker wipes its copies.
 */
import type { KdfFn } from '@vault/core';

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (k: Uint8Array) => void; reject: (e: Error) => void }>();

function get(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./kdf-worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; key?: Uint8Array; error?: string }>) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (!p) return;
      if (e.data.key) p.resolve(e.data.key);
      else p.reject(new Error(e.data.error ?? 'kdf failed'));
    };
  }
  return worker;
}

export const workerKdf: KdfFn = (password, salt, opslimit, memlimit) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    const pw = password.slice();
    password.fill(0);
    get().postMessage({ id, password: pw, salt, opslimit, memlimit }, [pw.buffer]);
  });
