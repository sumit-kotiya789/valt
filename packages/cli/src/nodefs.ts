/** Node implementations of the core's storage interfaces. */
import { open, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { ByteSink, ByteSource, Staging, VaultFs } from '@vault/core';

async function readAt(fh: FileHandle, offset: number, length: number): Promise<Uint8Array> {
  const buf = new Uint8Array(length);
  let got = 0;
  while (got < length) {
    const { bytesRead } = await fh.read(buf, got, length - got, offset + got);
    if (!bytesRead) throw Object.assign(new Error('short read'), { code: 'TRUNCATED' });
    got += bytesRead;
  }
  return buf;
}

export async function fileSource(path: string): Promise<ByteSource> {
  const fh = await open(path, 'r');
  const { size } = await fh.stat();
  return { size, read: (o, l) => readAt(fh, o, l), close: () => fh.close() };
}

export async function fileSink(path: string): Promise<ByteSink> {
  const fh = await open(path, 'w');
  let closed = false;
  return {
    write: async (d) => void (await fh.write(d)),
    sync: () => fh.sync(),
    close: async () => {
      if (!closed) {
        closed = true;
        await fh.close();
      }
    },
  };
}

/** fsync the directory so renames are durable (POSIX; not supported on Windows). */
async function syncDir(path: string) {
  try {
    const d = await open(dirname(path), 'r');
    await d.sync().finally(() => d.close());
  } catch {
    /* best effort */
  }
}

export const nodeFs: VaultFs = {
  exists: (p) =>
    stat(p).then(
      () => true,
      () => false,
    ),
  openRead: fileSource,
  openWrite: fileSink,
  rename: async (a, b) => {
    await rename(a, b);
    await syncDir(b);
  },
  remove: (p) => rm(p, { force: true }),
};

/** Ciphertext-only scratch file next to the vault, so huge files never sit in RAM. */
export async function fileStaging(nearPath: string): Promise<Staging> {
  const path = join(dirname(nearPath), `.vault-staging-${randomBytes(6).toString('hex')}`);
  const fh = await open(path, 'w+');
  let size = 0;
  return {
    async append(d) {
      const at = size;
      await fh.write(d, 0, d.length, at);
      size += d.length;
      return at;
    },
    read: (o, l) => readAt(fh, o, l),
    async dispose() {
      await fh.close().catch(() => {});
      await rm(path, { force: true });
    },
  };
}
