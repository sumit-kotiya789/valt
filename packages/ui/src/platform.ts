/**
 * What the shared UI needs from its shell (Tauri desktop, Tauri Android, browser).
 * Shells implement this once; screens never touch platform APIs directly.
 */
import {
  MemoryStaging,
  openVaultFile,
  peekVaultId,
  saveVaultFile,
  writeCopy,
  type ByteSink,
  type ByteSource,
  type Credentials,
  type KdfFn,
  type OpenedVault,
  type Staging,
  type Vault,
  type VaultFs,
} from '@vault/core';

/** A place a vault lives: knows how to open and crash-safely save it. */
export interface VaultLocation {
  /** Display name (file name). */
  name: string;
  /** Stable key for the recent list. */
  key: string;
  open(creds: Credentials, kdfFn: KdfFn): Promise<OpenedVault>;
  /** Vault id from the plaintext header, before unlock (finds a biometric enrolment). */
  peekId?(): Promise<string>;
  save(vault: Vault, o: { compact?: boolean; openedFrom?: string }): Promise<void>;
  /** False when saving means "download a new copy" (web fallback). */
  inPlace: boolean;
  staging(): Promise<Staging>;
  /** Writes a verified copy next to the vault (NAME + suffix). Absent where siblings are impossible. */
  writeBeside?(suffix: string, vault: Vault): Promise<string>;
  /** Hand the vault file to the OS to carry it to another device: Android share sheet,
   *  desktop file manager with the file selected. Absent on the web. */
  share?(): Promise<void>;
}

export interface PickedFile {
  name: string;
  source: ByteSource;
}

export interface Platform {
  kind: 'desktop' | 'android' | 'web';
  pickVault(): Promise<VaultLocation | null>;
  createLocation(suggestedName: string): Promise<VaultLocation | null>;
  recents(): Promise<{ key: string; name: string }[]>;
  openRecent(key: string): Promise<VaultLocation | null>;
  forgetRecent(key: string): Promise<void>;
  /** Pick any file to read (export file, backup to verify, keyfile). */
  pickFile(accept?: string[]): Promise<PickedFile | null>;
  /**
   * Let the user choose a destination and stream bytes into it. `verify` (if given) gets a
   * fresh reader on the written bytes before the file is finalised. Returns the saved name.
   */
  saveAs(
    suggestedName: string,
    write: (sink: ByteSink) => Promise<void>,
    verify?: (src: ByteSource) => Promise<void>,
  ): Promise<string | null>;
  /** Decrypt into a temp file and open with the OS default app (desktop only). */
  openExternally?(name: string, data: AsyncIterable<Uint8Array>): Promise<void>;
  /** Best-effort overwrite + delete of temp files from openExternally. */
  wipeTemps?(): Promise<void>;
  /** The OS asked us to open a vault (file association, "Open with"). Returns unsubscribe. */
  onOpenRequest?(cb: (loc: VaultLocation) => void): () => void;
  /** Called when the OS backgrounds/minimises/sleeps the app. Returns unsubscribe. */
  onBackground(cb: () => void): () => void;
  /** Android: bar icons for the in-app theme. Resolves false when OS animations are off. */
  systemUi?(light: boolean): Promise<boolean>;
  /**
   * Android: copy a secret natively (kept out of the clipboard preview) and clear it after
   * `clearAfterMs` even while the app is frozen in the background, where JS timers stop.
   * `clear` wipes it now if the clipboard still holds it.
   */
  clipboard?: { copy(text: string, clearAfterMs: number): Promise<void>; clear(): Promise<void> };
  biometric?: {
    available(): Promise<boolean>;
    enabled(vaultId: string): Promise<boolean>;
    store(vaultId: string, key: Uint8Array): Promise<void>;
    load(vaultId: string): Promise<Uint8Array | null>;
    remove(vaultId: string): Promise<void>;
  };
  /** Web only: optional encrypted copy in IndexedDB. */
  browserStore?: {
    enabled(): Promise<boolean>;
    setEnabled(on: boolean): Promise<void>;
  };
}

/** VaultLocation over any VaultFs path (desktop, Node-like). */
export function fsLocation(
  fs: VaultFs,
  path: string,
  name: string,
  staging: () => Promise<Staging> = async () => new MemoryStaging(),
): VaultLocation {
  return {
    name,
    key: path,
    inPlace: true,
    open: async (creds, kdfFn) =>
      openVaultFile(fs, path, creds, { kdfFn, staging: await staging() }),
    peekId: () => peekVaultId(fs, path),
    save: (vault, o) => saveVaultFile(fs, path, vault, o),
    staging,
    writeBeside: async (suffix, vault) => {
      await writeCopy(fs, path + suffix, vault);
      return path + suffix;
    },
  };
}

/** Adapts a browser File/Blob into a ByteSource. */
export function blobSource(b: Blob): ByteSource {
  return {
    size: b.size,
    read: async (o, l) => new Uint8Array(await b.slice(o, o + l).arrayBuffer()),
  };
}

/** ReadableStream -> async iterable without relying on Symbol.asyncIterator support. */
export async function* streamChunks(s: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const r = s.getReader();
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) return;
      yield value;
    }
  } finally {
    r.releaseLock();
  }
}

export const stamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};
