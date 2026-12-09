/**
 * Tauri shell (desktop; Android shares it). Files are reached only through the narrow
 * commands in src-tauri/src/files.rs: the Rust side grants a path when the user picks it in a
 * native dialog, and refuses everything else. Saves use the core's crash-safe protocol
 * (tmp -> fsync -> verify -> .bak -> rename) via fsLocation.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  concat,
  fromB64,
  toB64,
  VaultError,
  type ByteSink,
  type ByteSource,
  type Staging,
  type VaultFs,
} from '@vault/core';
import { fsLocation, t, type Platform, type VaultLocation } from '@vault/ui';

interface Picked {
  path: string;
  name: string;
}
interface Opened {
  id: number;
  size: number;
}

/** Batch small writes: every IPC round trip has a fixed cost. */
const FLUSH_BYTES = 4 << 20;

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    // Rust errors are fixed strings ("io: NotFound", "path not allowed"), never data
    throw new VaultError('IO', typeof e === 'string' ? e : cmd);
  }
}

const readAt = async (id: number, offset: number, len: number) =>
  len === 0 ? new Uint8Array(0) : fromB64(await call<string>('fs_read', { id, offset, len }));

const writeAt = (id: number, offset: number, d: Uint8Array) =>
  call('fs_write', { id, offset, data: toB64(d) });

async function openRead(path: string): Promise<ByteSource> {
  const { id, size } = await call<Opened>('fs_open', { path, mode: 'r' });
  return { size, read: (o, l) => readAt(id, o, l), close: () => call('fs_close', { id }) };
}

/** Buffered sink. close() flushes and fsyncs, so a closed file is durable. */
async function openWrite(path: string): Promise<ByteSink> {
  const { id } = await call<Opened>('fs_open', { path, mode: 'w' });
  let offset = 0;
  let parts: Uint8Array[] = [];
  let pending = 0;
  let closed = false;
  const flush = async () => {
    if (!pending) return;
    const buf = concat(parts);
    parts = [];
    pending = 0;
    const at = offset;
    offset += buf.length;
    await writeAt(id, at, buf);
  };
  return {
    async write(d) {
      parts.push(d.slice()); // caller may reuse or wipe its buffer once we return
      pending += d.length;
      if (pending >= FLUSH_BYTES) await flush();
    },
    async sync() {
      await flush();
      await call('fs_sync', { id });
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await flush();
        await call('fs_sync', { id });
      } finally {
        await call('fs_close', { id });
      }
    },
  };
}

const tauriFs: VaultFs = {
  exists: (path) => call<boolean>('fs_exists', { path }),
  openRead,
  openWrite,
  rename: (from, to) => call('fs_rename', { from, to }),
  remove: (path) => call('fs_remove', { path }),
};

/**
 * Ciphertext scratch file in the app cache dir (wiped at startup and exit). Created on first
 * use; dispose() deletes it and the next append starts a new one.
 */
async function staging(): Promise<Staging> {
  let file: Promise<{ path: string; id: number }> | null = null;
  let size = 0;
  const open = () =>
    (file ??= (async () => {
      const path = await call<string>('staging_create');
      const { id } = await call<Opened>('fs_open', { path, mode: 'rw' });
      return { path, id };
    })().catch((e: unknown) => {
      file = null;
      throw e;
    }));
  return {
    async append(d) {
      const { id } = await open();
      const at = size;
      size += d.length;
      await writeAt(id, at, d);
      return at;
    },
    async read(o, l) {
      if (!file) throw new VaultError('TRUNCATED', 'staging');
      return readAt((await file).id, o, l);
    },
    async dispose() {
      const f = file;
      file = null;
      size = 0;
      if (!f) return;
      const { path, id } = await f;
      await call('fs_close', { id }).catch(() => {});
      await call('fs_remove', { path }).catch(() => {});
    },
  };
}

const isAndroid = /Android/i.test(navigator.userAgent);

function location(p: Picked): VaultLocation {
  const loc = fsLocation(tauriFs, p.path, p.name, staging);
  // A SAF document has no visible siblings: safety copies go through "Save as" instead.
  if (isAndroid) delete loc.writeBeside;
  loc.share = () => call('vault_share', { path: p.path, title: t('shareVault') });
  return loc;
}

/** Android Keystore-sealed vault key (see android/VaultPlugin.kt). */
const biometric: Platform['biometric'] = {
  available: () => call<boolean>('bio_available'),
  enabled: (id) => call<boolean>('bio_enabled', { id }),
  async store(id, key) {
    await call('bio_store', {
      id,
      key: toB64(key),
      title: t('enableBiometric'),
      cancel: t('cancel'),
    });
  },
  async load(id) {
    const r = await call<{ data?: string | null; invalidated?: boolean }>('bio_load', {
      id,
      title: t('biometricUnlock'),
      cancel: t('usePassword'),
    });
    return r.data ? fromB64(r.data) : null;
  },
  remove: (id) => call('bio_remove', { id }),
};

export const tauriPlatform: Platform = {
  kind: isAndroid ? 'android' : 'desktop',
  async pickVault() {
    const p = await call<Picked | null>('pick_vault');
    return p && location(p);
  },
  async createLocation(name) {
    const p = await call<Picked | null>('pick_create', { name });
    return p && location(p);
  },
  async recents() {
    return (await call<Picked[]>('recent_list')).map((r) => ({ key: r.path, name: r.name }));
  },
  async openRecent(key) {
    const p = await call<Picked | null>('recent_open', { path: key });
    return p && location(p);
  },
  forgetRecent: (key) => call('recent_forget', { path: key }),
  async pickFile(accept) {
    const p = await call<Picked | null>('pick_file', { accept: accept ?? [] });
    return p && { name: p.name, source: await openRead(p.path) };
  },
  async saveAs(name, write, verify) {
    const p = await call<Picked | null>('pick_save', { name });
    if (!p) return null;
    // same discipline as vault saves: write beside, fsync, verify, then atomic rename
    const tmp = `${p.path}.tmp`;
    const sink = await openWrite(tmp);
    try {
      await write(sink);
      await sink.close();
      if (verify) {
        const src = await openRead(tmp);
        try {
          await verify(src);
        } finally {
          await src.close?.();
        }
      }
      await call('fs_rename', { from: tmp, to: p.path });
    } catch (e) {
      await sink.close().catch(() => {});
      await call('fs_remove', { path: tmp }).catch(() => {});
      throw e;
    }
    return p.name;
  },
  openExternally: isAndroid
    ? undefined
    : async (name, data) => {
        const { id } = await call<Opened>('ext_create', { name });
        let offset = 0;
        for await (const chunk of data) {
          await writeAt(id, offset, chunk);
          offset += chunk.length;
        }
        await call('ext_launch', { id });
      },
  wipeTemps: () => call('ext_wipe'),
  biometric: isAndroid ? biometric : undefined,
  systemUi: isAndroid ? (light) => call<boolean>('system_ui', { light }) : undefined,
  clipboard: isAndroid
    ? {
        copy: (text, clearAfterMs) =>
          call('clip_copy', {
            text,
            clearAfterMs,
            note: t('copied', { s: Math.round(clearAfterMs / 1000) }),
            channel: t('clipboardChannel'),
          }),
        clear: () => call('clip_clear'),
      }
    : undefined,
  onBackground(cb) {
    if (isAndroid) return () => {}; // visibilitychange covers Android
    const w = getCurrentWindow();
    let off: (() => void) | undefined;
    let dead = false;
    void w
      .onResized(async () => {
        if (await w.isMinimized().catch(() => false)) cb();
      })
      .then((u) => (dead ? u() : (off = u)));
    return () => {
      dead = true;
      off?.();
    };
  },
  onOpenRequest(cb) {
    const take = async () => {
      const p = await call<Picked | null>('take_open_request').catch(() => null);
      if (p) cb(location(p));
    };
    void take();
    let off: (() => void) | undefined;
    let dead = false;
    void listen('open-request', () => void take()).then((u) => (dead ? u() : (off = u)));
    return () => {
      dead = true;
      off?.();
    };
  },
};
