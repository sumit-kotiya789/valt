/**
 * Browser shell. Chromium: File System Access API (atomic createWritable commit).
 * Elsewhere: <input type=file> + download-on-save. Nothing is stored in browser storage.
 * Add ?nofsa to the URL to force the fallback (used by the E2E tests).
 */
import {
  MemorySink,
  MemoryStaging,
  memorySource,
  Vault,
  type ByteSink,
  type ByteSource,
} from '@vault/core';
import { blobSource, type PickedFile, type Platform, type VaultLocation } from '@vault/ui';

interface FsHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(d: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  queryPermission?(o: { mode: 'readwrite' }): Promise<string>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<string>;
}
type Picker = (o: object) => Promise<FsHandle | FsHandle[]>;
const w = window as unknown as { showOpenFilePicker?: Picker; showSaveFilePicker?: Picker };
const fsa =
  !new URLSearchParams(location.search).has('nofsa') &&
  !!w.showOpenFilePicker &&
  !!w.showSaveFilePicker;
const VAULT_TYPES = [{ description: 'Vault', accept: { 'application/octet-stream': ['.vault'] } }];

async function ensureWrite(h: FsHandle) {
  if ((await h.queryPermission?.({ mode: 'readwrite' })) === 'granted') return;
  if ((await h.requestPermission?.({ mode: 'readwrite' })) !== 'granted')
    throw new Error('permission denied');
}

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: 'application/octet-stream' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function pickInput(accept?: string[]): Promise<File | null> {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    if (accept?.length) i.accept = accept.map((a) => `.${a}`).join(',');
    i.onchange = () => resolve(i.files?.[0] ?? null);
    i.addEventListener('cancel', () => resolve(null));
    i.click();
  });
}

/**
 * Serialise in memory, verify, then hand the bytes to `commit`. Memory cost = vault size;
 * the web build is meant for small/medium vaults (desktop streams to disk instead).
 */
async function writeVerified(
  vault: Vault,
  compact: boolean,
): Promise<{ bytes: Uint8Array; result: Awaited<ReturnType<Vault['writeTo']>> }> {
  const sink = new MemorySink();
  const result = await vault.writeTo(sink, { compact });
  const bytes = sink.toBytes();
  await vault.verifyWritten(memorySource(bytes), result);
  return { bytes, result };
}

function handleLocation(h: FsHandle): VaultLocation {
  return {
    name: h.name,
    key: h.name,
    inPlace: true,
    staging: async () => new MemoryStaging(),
    async open(creds, kdfFn) {
      const vault = await Vault.open(blobSource(await h.getFile()), creds, { kdfFn });
      return { vault, openedFrom: h.name, attempts: [] };
    },
    async save(vault, o) {
      await ensureWrite(h);
      const { bytes, result } = await writeVerified(vault, !!o.compact);
      const out = await h.createWritable(); // writes a swap file; close() commits atomically
      try {
        await out.write(bytes);
        await out.close();
      } catch (e) {
        await out.abort().catch(() => {});
        throw e;
      }
      const written = blobSource(await h.getFile());
      await vault.verifyWritten(written, result);
      await vault.commit(written, result);
    },
  };
}

function downloadLocation(name: string, file: File | null): VaultLocation {
  return {
    name,
    key: name,
    inPlace: false,
    staging: async () => new MemoryStaging(),
    async open(creds, kdfFn) {
      if (!file) throw new Error('no file');
      const vault = await Vault.open(blobSource(file), creds, { kdfFn });
      return { vault, openedFrom: name, attempts: [] };
    },
    async save(vault, o) {
      const { bytes, result } = await writeVerified(vault, !!o.compact);
      download(name, bytes);
      await vault.commit(memorySource(bytes), result);
    },
  };
}

export const webPlatform: Platform = {
  kind: 'web',
  async pickVault() {
    if (fsa) {
      try {
        const [h] = (await w.showOpenFilePicker!({
          types: VAULT_TYPES,
          multiple: false,
        })) as FsHandle[];
        return h ? handleLocation(h) : null;
      } catch {
        return null; // user cancelled
      }
    }
    const f = await pickInput(['vault']);
    return f ? downloadLocation(f.name, f) : null;
  },
  async createLocation(name) {
    if (fsa) {
      try {
        return handleLocation(
          (await w.showSaveFilePicker!({ suggestedName: name, types: VAULT_TYPES })) as FsHandle,
        );
      } catch {
        return null;
      }
    }
    return downloadLocation(name, null);
  },
  recents: async () => [],
  openRecent: async () => null,
  forgetRecent: async () => {},
  async pickFile(accept) {
    const f = await pickInput(accept);
    return f ? ({ name: f.name, source: blobSource(f) } satisfies PickedFile) : null;
  },
  async saveAs(name, write, verify) {
    if (fsa) {
      let h: FsHandle;
      try {
        h = (await w.showSaveFilePicker!({ suggestedName: name })) as FsHandle;
      } catch {
        return null;
      }
      const out = await h.createWritable();
      let closed = false;
      const sink: ByteSink = {
        write: (d) => out.write(d),
        close: async () => {
          if (closed) return;
          closed = true;
          await out.close();
        },
      };
      try {
        await write(sink);
        await sink.close();
      } catch (e) {
        if (!closed) await out.abort().catch(() => {});
        throw e;
      }
      if (verify) await verify(blobSource(await h.getFile()));
      return h.name;
    }
    const sink = new MemorySink();
    await write(sink);
    const bytes = sink.toBytes();
    if (verify) await verify(memorySource(bytes) as ByteSource);
    download(name, bytes);
    return name;
  },
  onBackground: () => () => {},
};
