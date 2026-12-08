/**
 * A vault session. Holds the decoded header, the decrypted index, and keys while unlocked.
 * Files live in the source file (last save) or in staging (ciphertext added since then).
 * Nothing here touches the filesystem: callers hand in ByteSource / ByteSink / Staging.
 */
import { CHUNK_SIZE, decryptBlob, encryptBlob, type ByteInput } from './blob.ts';
import {
  concat,
  MemoryStaging,
  readRange,
  toHex,
  utf8,
  type ByteSink,
  type ByteSource,
  type Staging,
} from './bytes.ts';
import { VaultError } from './errors.ts';
import {
  decodeFooter,
  decodeHeader,
  encodeFooter,
  encodeHeaderBody,
  FOOTER_LEN,
  HEADER_LEN,
  headerMac,
  masterWrapAd,
  recoveryWrapAd,
  verifyFooterMac,
  verifyHeaderMac,
  type Footer,
  type Header,
  type KdfParams,
} from './format.ts';
import {
  deriveKek,
  deriveSubKeys,
  formatRecoveryKey,
  KDF_PRESETS,
  newKdfParams,
  parseRecoveryKey,
  passwordBytes,
  recoveryKek,
  unwrapKey,
  wipeSubKeys,
  wrapKey,
  type KdfFn,
  type SubKeys,
} from './keys.ts';
import {
  DEFAULT_SETTINGS,
  emptyIndex,
  INDEX_VERSION,
  type BlobRef,
  type Folder,
  type Id,
  type Item,
  type ItemData,
  type Settings,
  type VaultIndex,
  type Version,
} from './model.ts';
import { checkPassword } from './password.ts';
import { getSodium, randomBytes, sodium, wipe } from './sodium.ts';

export const newId = (): Id => toHex(randomBytes(16));

export interface Credentials {
  password?: string;
  keyfile?: Uint8Array | null;
  recoveryKey?: string;
  /** Raw vault key, e.g. released by Android Keystore after biometric auth. */
  vaultKey?: Uint8Array;
}

export interface CreateOptions {
  name: string;
  password: string;
  keyfile?: Uint8Array | null;
  kdf?: { opslimit: number; memlimit: number };
  kdfFn?: KdfFn;
  recovery?: boolean;
  /** Master password only: user explicitly accepted a short password. */
  allowWeak?: boolean;
  staging?: Staging;
  now?: number;
}

export interface WriteResult {
  blobs: Record<Id, BlobRef>;
  size: number;
  /** Blobs written from staging (new ciphertext) rather than copied from the old file. */
  fresh: Id[];
  /** The header as written (with raw bytes and MAC), and the session header it came from. */
  header: Header;
  from: Header;
  /** Value of `dirty` when the write started. */
  dirty: number;
}

/** Structural checks that need no key: header checksum, footer extents. */
export async function readStructure(
  src: ByteSource,
): Promise<{ header: Header; footer: Footer; footerBytes: Uint8Array }> {
  if (src.size < HEADER_LEN + FOOTER_LEN) {
    // still give BAD_MAGIC for non-vault files
    decodeHeader(await src.read(0, Math.min(src.size, HEADER_LEN)));
    throw new VaultError('TRUNCATED');
  }
  const header = decodeHeader(await src.read(0, HEADER_LEN));
  const footerBytes = await src.read(src.size - FOOTER_LEN, FOOTER_LEN);
  return { header, footer: decodeFooter(footerBytes, src.size), footerBytes };
}

/** BLAKE2b over the whole file except the footer; must equal footer.fileChecksum. */
export async function checkFileChecksum(src: ByteSource, footer: Footer): Promise<void> {
  const s = sodium();
  const st = s.crypto_generichash_init(null, 32);
  for await (const p of readRange(src, 0, src.size - FOOTER_LEN))
    s.crypto_generichash_update(st, p);
  if (!s.memcmp(s.crypto_generichash_final(st, 32), footer.fileChecksum))
    throw new VaultError('TAMPERED', 'file checksum');
}

function indexAd(vaultId: Uint8Array, hdrMac: Uint8Array): Uint8Array {
  return concat([utf8.encode('VLT1-index'), vaultId, hdrMac]);
}

function parseIndex(json: Uint8Array): VaultIndex {
  let idx: VaultIndex;
  try {
    idx = JSON.parse(utf8.decode(json)) as VaultIndex;
  } catch {
    throw new VaultError('CORRUPT_INDEX', 'json');
  }
  if (typeof idx !== 'object' || idx === null) throw new VaultError('CORRUPT_INDEX', 'shape');
  if (idx.v > INDEX_VERSION) throw new VaultError('UNSUPPORTED_VERSION', `index v${idx.v}`);
  for (const k of ['folders', 'items', 'blobs'] as const)
    if (typeof idx[k] !== 'object' || idx[k] === null) throw new VaultError('CORRUPT_INDEX', k);
  idx.settings = { ...DEFAULT_SETTINGS, ...idx.settings };
  idx.backup ??= {};
  return idx;
}

export class Vault {
  private header: Header;
  private source: ByteSource | null;
  private staging: Staging;
  /** blob ids whose ciphertext lives in staging (offset = staging offset). */
  private staged = new Set<Id>();
  private vk: Uint8Array | null = null;
  private keys: SubKeys | null = null;
  private idx: VaultIndex | null = null;
  /** Index encrypted under a one-off key while locked with unsaved changes. */
  private snapshot: { nonce: Uint8Array; ct: Uint8Array } | null = null;
  private kdfFn: KdfFn | undefined;
  private busy = false;
  /** putBlob calls still appending to staging. */
  private putting = 0;
  /** Number of unsaved changes. */
  dirty = 0;
  /** Set after recovery-key unlock: caller must set a new master password before saving. */
  needsNewPassword = false;

  private constructor(header: Header, source: ByteSource | null, staging: Staging, kdfFn?: KdfFn) {
    this.header = header;
    this.source = source;
    this.staging = staging;
    this.kdfFn = kdfFn;
  }

  // ---------------------------------------------------------------- lifecycle

  static async create(o: CreateOptions): Promise<{ vault: Vault; recoveryKey: string | null }> {
    await getSodium();
    if (!o.allowWeak) checkPassword(o.password);
    const now = o.now ?? Date.now();
    const vk = randomBytes(32);
    const header: Header = {
      version: 1,
      kdf: newKdfParams(o.kdf ?? KDF_PRESETS.standard),
      keyfileRequired: !!o.keyfile,
      vaultId: randomBytes(16),
      createdAt: now,
      master: { nonce: new Uint8Array(24), ct: new Uint8Array(48) },
      recovery: null,
    };
    const kek = await deriveKek(passwordBytes(o.password), header.kdf, o.keyfile ?? null, o.kdfFn);
    header.master = wrapKey(vk, kek, masterWrapAd(header));
    wipe(kek);
    const vault = new Vault(header, null, o.staging ?? new MemoryStaging(), o.kdfFn);
    vault.setKey(vk);
    vault.idx = emptyIndex(o.name, now);
    vault.dirty = 1;
    const recoveryKey = o.recovery === false ? null : vault.regenerateRecoveryKey();
    return { vault, recoveryKey };
  }

  /** Reads and checks the header/footer; returns a locked session. */
  static async load(src: ByteSource, opts: { staging?: Staging; kdfFn?: KdfFn } = {}) {
    await getSodium();
    const { header } = await readStructure(src);
    return new Vault(header, src, opts.staging ?? new MemoryStaging(), opts.kdfFn);
  }

  static async open(
    src: ByteSource,
    creds: Credentials,
    opts: { staging?: Staging; kdfFn?: KdfFn } = {},
  ): Promise<Vault> {
    const v = await Vault.load(src, opts);
    await v.unlock(creds);
    return v;
  }

  /**
   * Opens another copy of this same vault (say, carried over from another device) with the key
   * unlocked here, so no password is asked. The copy's MACs are still checked. Throws
   * INVALID 'different vault' when it is not a copy of this vault.
   */
  async openCopy(src: ByteSource, opts: { staging?: Staging } = {}): Promise<Vault> {
    if (!this.vk) throw new VaultError('LOCKED');
    const v = await Vault.load(src, opts);
    const a = v.header.vaultId;
    const b = this.header.vaultId;
    if (a.length !== b.length || a.some((x, i) => x !== b[i]))
      throw new VaultError('INVALID', 'different vault');
    await v.unlock({ vaultKey: this.vk });
    return v;
  }

  /** Derives VK from credentials against the in-memory header. Returns a fresh copy. */
  private async recoverVk(c: Credentials): Promise<{ vk: Uint8Array; viaRecovery: boolean }> {
    const h = this.header;
    if (c.vaultKey) return { vk: c.vaultKey.slice(), viaRecovery: false };
    if (c.recoveryKey !== undefined) {
      if (!h.recovery) throw new VaultError('NO_RECOVERY');
      const rk = parseRecoveryKey(c.recoveryKey);
      const kek = recoveryKek(rk);
      wipe(rk);
      try {
        return {
          vk: unwrapKey(h.recovery, kek, recoveryWrapAd(h.vaultId), 'BAD_RECOVERY_KEY'),
          viaRecovery: true,
        };
      } finally {
        wipe(kek);
      }
    }
    if (h.keyfileRequired && !c.keyfile) throw new VaultError('KEYFILE_REQUIRED');
    const kek = await deriveKek(
      passwordBytes(c.password ?? ''),
      h.kdf,
      h.keyfileRequired ? c.keyfile! : null,
      this.kdfFn,
    );
    try {
      return {
        vk: unwrapKey(h.master, kek, masterWrapAd(h), 'WRONG_PASSWORD'),
        viaRecovery: false,
      };
    } finally {
      wipe(kek);
    }
  }

  async unlock(c: Credentials): Promise<void> {
    await getSodium();
    if (this.vk) return;
    const { vk, viaRecovery } = await this.recoverVk(c);
    const keys = deriveSubKeys(vk);
    try {
      if (this.snapshot) {
        this.idx = parseIndex(this.openSnapshot(keys));
      } else {
        if (!this.source) throw new VaultError('INVALID', 'no source');
        this.idx = await Vault.readIndex(this.source, this.header, keys);
      }
    } catch (e) {
      wipe(vk);
      wipeSubKeys(keys);
      throw e;
    }
    this.vk = vk;
    this.keys = keys;
    this.snapshot = null;
    if (viaRecovery) this.needsNewPassword = true;
  }

  /** Verifies header MAC + footer MAC and decrypts the index of `src`. */
  static async readIndex(src: ByteSource, header: Header, keys: SubKeys): Promise<VaultIndex> {
    const { footer, footerBytes } = await readStructure(src);
    verifyHeaderMac(header, keys.metaKey);
    verifyFooterMac(footerBytes, keys.metaKey, header.mac!);
    const blob = await src.read(footer.indexOffset, footer.indexLength);
    let json: Uint8Array;
    try {
      json = sodium().crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        blob.subarray(24),
        indexAd(header.vaultId, header.mac!),
        blob.subarray(0, 24),
        keys.indexKey,
      );
    } catch {
      throw new VaultError('CORRUPT_INDEX', 'authentication');
    }
    try {
      const idx = parseIndex(json);
      for (const b of Object.values(idx.blobs))
        if (b.offset < footer.blobOffset || b.offset + b.length > footer.indexOffset)
          throw new VaultError('CORRUPT_INDEX', 'blob extent');
      return idx;
    } finally {
      wipe(json);
    }
  }

  private setKey(vk: Uint8Array) {
    this.vk = vk;
    this.keys = deriveSubKeys(vk);
  }

  private openSnapshot(keys: SubKeys): Uint8Array {
    try {
      return sodium().crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        this.snapshot!.ct,
        utf8.encode('VLT1-snapshot'),
        this.snapshot!.nonce,
        keys.indexKey,
      );
    } catch {
      throw new VaultError('WRONG_PASSWORD');
    }
  }

  /**
   * Wipes keys and drops the plaintext index. Unsaved changes survive in memory as an
   * index snapshot encrypted under index_key, so unlocking again restores them.
   */
  lock(): void {
    if (!this.vk) return;
    if (this.dirty && this.idx) {
      const json = utf8.encode(JSON.stringify(this.idx));
      const nonce = randomBytes(24);
      this.snapshot = {
        nonce,
        ct: sodium().crypto_aead_xchacha20poly1305_ietf_encrypt(
          json,
          utf8.encode('VLT1-snapshot'),
          null,
          nonce,
          this.keys!.indexKey,
        ),
      };
      wipe(json);
    }
    wipe(this.vk);
    wipeSubKeys(this.keys);
    this.vk = null;
    this.keys = null;
    this.idx = null;
  }

  /** Lock and release file handles and staging. Unsaved changes are discarded. */
  async close(): Promise<void> {
    this.lock();
    this.snapshot = null;
    await this.source?.close?.();
    this.source = null;
    await this.staging.dispose();
    this.staged.clear();
  }

  get locked(): boolean {
    return this.vk === null;
  }
  get index(): VaultIndex {
    if (!this.idx) throw new VaultError('LOCKED');
    return this.idx;
  }
  get vaultId(): string {
    return toHex(this.header.vaultId);
  }
  get kdf(): KdfParams {
    return { ...this.header.kdf };
  }
  get keyfileRequired(): boolean {
    return this.header.keyfileRequired;
  }
  get hasRecovery(): boolean {
    return this.header.recovery !== null;
  }
  get createdAt(): number {
    return this.header.createdAt;
  }
  get hasSource(): boolean {
    return this.source !== null;
  }

  private k(): SubKeys {
    if (!this.keys) throw new VaultError('LOCKED');
    return this.keys;
  }

  /** Copy of VK for platform keystores (biometric unlock). Caller must wipe it. */
  exportVaultKey(): Uint8Array {
    if (!this.vk) throw new VaultError('LOCKED');
    return this.vk.slice();
  }

  // ---------------------------------------------------------------- keys & passwords

  async changePassword(
    password: string,
    o: {
      keyfile?: Uint8Array | null;
      kdf?: { opslimit: number; memlimit: number };
      allowWeak?: boolean;
    } = {},
  ): Promise<void> {
    if (!this.vk) throw new VaultError('LOCKED');
    if (!o.allowWeak) checkPassword(password);
    const h: Header = {
      ...this.header,
      kdf: newKdfParams(o.kdf ?? this.header.kdf),
      keyfileRequired: !!o.keyfile,
    };
    const kek = await deriveKek(passwordBytes(password), h.kdf, o.keyfile ?? null, this.kdfFn);
    h.master = wrapKey(this.vk, kek, masterWrapAd(h));
    wipe(kek);
    this.header = h;
    this.needsNewPassword = false;
    this.dirty++;
  }

  /** True if the credentials open this vault's header (re-derives; costs one KDF run). */
  async checkCredentials(c: Credentials): Promise<boolean> {
    try {
      const { vk } = await this.recoverVk(c);
      const same = !!this.vk && sodium().memcmp(vk, this.vk);
      wipe(vk);
      return same;
    } catch {
      return false;
    }
  }

  /** Confirms the current password, then re-wraps VK with stronger Argon2id params. */
  async upgradeKdf(
    password: string,
    kdf: { opslimit: number; memlimit: number },
    keyfile: Uint8Array | null = null,
  ): Promise<void> {
    const { vk } = await this.recoverVk({ password, keyfile });
    wipe(vk);
    await this.changePassword(password, { keyfile, kdf, allowWeak: true });
  }

  /** Creates a new recovery key (old one stops working). Returns its display string once. */
  regenerateRecoveryKey(): string {
    if (!this.vk) throw new VaultError('LOCKED');
    const rk = randomBytes(32);
    const kek = recoveryKek(rk);
    this.header = {
      ...this.header,
      recovery: wrapKey(this.vk, kek, recoveryWrapAd(this.header.vaultId)),
    };
    const text = formatRecoveryKey(rk);
    wipe(rk, kek);
    this.dirty++;
    return text;
  }

  removeRecoveryKey(): void {
    this.header = { ...this.header, recovery: null };
    this.dirty++;
  }

  // ---------------------------------------------------------------- blobs

  private reader(id: Id): (off: number, len: number) => Promise<Uint8Array> {
    if (this.staged.has(id)) return (o, l) => this.staging.read(o, l);
    const src = this.source;
    if (!src) throw new VaultError('NOT_FOUND', 'blob source');
    return (o, l) => src.read(o, l);
  }

  /** Encrypts content into staging and registers the blob. */
  async putBlob(data: ByteInput): Promise<BlobRef> {
    const keys = this.k();
    let first = -1;
    this.putting++;
    try {
      const meta = await encryptBlob(data, keys.blobKey, async (ct) => {
        const at = await this.staging.append(ct);
        if (first < 0) first = at;
      });
      const ref: BlobRef = { ...meta, offset: first };
      this.index.blobs[ref.id] = ref;
      this.staged.add(ref.id);
      return ref;
    } finally {
      this.putting--;
    }
  }

  readBlob(id: Id): AsyncGenerator<Uint8Array> {
    const ref = this.index.blobs[id];
    if (!ref) throw new VaultError('NOT_FOUND', 'blob');
    return decryptBlob(this.reader(id), ref, this.k().blobKey);
  }

  /** Plaintext of a file item (current version, or the history entry at `versionAt`). */
  readFile(itemId: Id, versionAt?: number): AsyncGenerator<Uint8Array> {
    const it = this.item(itemId);
    const data =
      versionAt === undefined ? it.data : it.history.find((v) => v.at === versionAt)?.data;
    if (!data || data.kind !== 'file') throw new VaultError('NOT_FOUND', 'file');
    return this.readBlob(data.blobId);
  }

  /** Marks blobs no item version references as orphaned (dropped on compaction). */
  /** Flags blobs no item or version uses any more (dropped by compaction). */
  refreshOrphans(): void {
    const used = new Set<Id>();
    for (const it of Object.values(this.index.items)) {
      if (it.data.kind === 'file') used.add(it.data.blobId);
      for (const v of it.history) if (v.data.kind === 'file') used.add(v.data.blobId);
    }
    for (const b of Object.values(this.index.blobs)) {
      if (used.has(b.id)) delete b.orphan;
      else b.orphan = true;
    }
  }

  // ---------------------------------------------------------------- items

  item(id: Id): Item {
    const it = this.index.items[id];
    if (!it) throw new VaultError('NOT_FOUND');
    return it;
  }

  addItem(o: {
    title: string;
    data: ItemData;
    folderId?: Id | null;
    tags?: string[];
    favorite?: boolean;
    expiresAt?: number;
    now?: number;
  }): Item {
    const now = o.now ?? Date.now();
    const it: Item = {
      id: newId(),
      title: o.title,
      folderId: o.folderId ?? null,
      tags: o.tags ?? [],
      favorite: o.favorite ?? false,
      createdAt: now,
      updatedAt: now,
      data: o.data,
      history: [],
    };
    if (o.expiresAt !== undefined) it.expiresAt = o.expiresAt;
    this.index.items[it.id] = it;
    this.dirty++;
    return it;
  }

  async addFile(o: {
    name: string;
    mime?: string;
    mtime?: number;
    data: ByteInput;
    title?: string;
    folderId?: Id | null;
    tags?: string[];
  }): Promise<Item> {
    const ref = await this.putBlob(o.data);
    return this.addItem({
      title: o.title ?? o.name,
      folderId: o.folderId ?? null,
      tags: o.tags ?? [],
      data: {
        kind: 'file',
        name: o.name,
        mime: o.mime || 'application/octet-stream',
        size: ref.size,
        mtime: o.mtime ?? Date.now(),
        blobId: ref.id,
      },
    });
  }

  /** Edits an item. Title/data changes push the previous state into history. */
  updateItem(
    id: Id,
    patch: Partial<Pick<Item, 'title' | 'folderId' | 'tags' | 'favorite' | 'expiresAt'>> & {
      data?: ItemData;
    },
    o: { note?: string; now?: number } = {},
  ): Item {
    const it = this.item(id);
    const now = o.now ?? Date.now();
    const contentChanged =
      (patch.data !== undefined && JSON.stringify(patch.data) !== JSON.stringify(it.data)) ||
      (patch.title !== undefined && patch.title !== it.title);
    if (contentChanged) {
      it.history.unshift({
        at: it.updatedAt,
        title: it.title,
        data: it.data,
        ...(o.note ? { note: o.note } : {}),
      });
      this.trimHistory(it);
    }
    if ('expiresAt' in patch && patch.expiresAt === undefined) delete it.expiresAt;
    const { data, ...rest } = patch;
    Object.assign(it, rest);
    if (data) it.data = data;
    it.updatedAt = Math.max(now, it.updatedAt + 1);
    this.dirty++;
    return it;
  }

  async replaceFile(
    id: Id,
    o: { data: ByteInput; name?: string; mime?: string; mtime?: number },
  ): Promise<Item> {
    const it = this.item(id);
    if (it.data.kind !== 'file') throw new VaultError('INVALID', 'not a file');
    const ref = await this.putBlob(o.data);
    return this.updateItem(id, {
      data: {
        ...it.data,
        name: o.name ?? it.data.name,
        mime: o.mime ?? it.data.mime,
        mtime: o.mtime ?? Date.now(),
        size: ref.size,
        blobId: ref.id,
      },
    });
  }

  /** Restores a history entry; the current state becomes a new history entry. */
  restoreVersion(id: Id, at: number): Item {
    const it = this.item(id);
    const v = it.history.find((h) => h.at === at);
    if (!v) throw new VaultError('NOT_FOUND', 'version');
    return this.updateItem(id, { data: v.data, title: v.title }, { note: 'restored' });
  }

  /** Records a version that was never current here (the other side of a sync conflict). */
  addVersion(id: Id, v: Version, now = Date.now()): void {
    const it = this.item(id);
    it.history.unshift(v);
    this.trimHistory(it);
    it.updatedAt = Math.max(now, it.updatedAt + 1);
    this.dirty++;
  }

  private trimHistory(it: Item): void {
    const max = Math.max(1, this.index.settings.maxVersions);
    if (it.history.length > max) {
      it.history.length = max;
      this.refreshOrphans();
    }
  }

  trashItem(id: Id, now = Date.now()): void {
    this.item(id).deletedAt = now;
    this.dirty++;
  }

  restoreItem(id: Id): void {
    const it = this.item(id);
    delete it.deletedAt;
    for (let f = it.folderId; f; f = this.index.folders[f]?.parentId ?? null)
      delete this.index.folders[f]?.deletedAt;
    this.dirty++;
  }

  /** Permanent delete. Blob bytes stay in the file until compaction. */
  purgeItem(id: Id): void {
    this.item(id);
    delete this.index.items[id];
    this.refreshOrphans();
    this.dirty++;
  }

  emptyTrash(): number {
    const ids = Object.values(this.index.items)
      .filter((i) => i.deletedAt !== undefined)
      .map((i) => i.id);
    for (const id of ids) delete this.index.items[id];
    for (const f of Object.values(this.index.folders))
      if (f.deletedAt !== undefined) delete this.index.folders[f.id];
    this.refreshOrphans();
    if (ids.length) this.dirty++;
    return ids.length;
  }

  /** Purges trash entries older than settings.trashDays. */
  purgeExpiredTrash(now = Date.now()): number {
    const cutoff = now - this.index.settings.trashDays * 86_400_000;
    let n = 0;
    for (const it of Object.values(this.index.items))
      if (it.deletedAt !== undefined && it.deletedAt < cutoff) {
        delete this.index.items[it.id];
        n++;
      }
    for (const f of Object.values(this.index.folders))
      if (f.deletedAt !== undefined && f.deletedAt < cutoff) delete this.index.folders[f.id];
    if (n) {
      this.refreshOrphans();
      this.dirty++;
    }
    return n;
  }

  // ---------------------------------------------------------------- folders

  createFolder(name: string, parentId: Id | null = null, now = Date.now()): Folder {
    if (parentId && !this.index.folders[parentId]) throw new VaultError('NOT_FOUND', 'folder');
    const f: Folder = { id: newId(), name, parentId, createdAt: now, updatedAt: now };
    this.index.folders[f.id] = f;
    this.dirty++;
    return f;
  }

  private folder(id: Id): Folder {
    const f = this.index.folders[id];
    if (!f) throw new VaultError('NOT_FOUND', 'folder');
    return f;
  }

  renameFolder(id: Id, name: string): void {
    const f = this.folder(id);
    f.name = name;
    f.updatedAt = Date.now();
    this.dirty++;
  }

  moveFolder(id: Id, parentId: Id | null): void {
    const f = this.folder(id);
    for (let p = parentId; p; p = this.folder(p).parentId)
      if (p === id) throw new VaultError('INVALID', 'folder cycle');
    f.parentId = parentId;
    f.updatedAt = Date.now();
    this.dirty++;
  }

  /** All folder ids under `id`, including itself. */
  subtree(id: Id): Set<Id> {
    const out = new Set<Id>([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const f of Object.values(this.index.folders))
        if (f.parentId && out.has(f.parentId) && !out.has(f.id)) {
          out.add(f.id);
          grew = true;
        }
    }
    return out;
  }

  trashFolder(id: Id, now = Date.now()): void {
    const ids = this.subtree(id);
    for (const fid of ids) this.folder(fid).deletedAt ??= now;
    for (const it of Object.values(this.index.items))
      if (it.folderId && ids.has(it.folderId)) it.deletedAt ??= now;
    this.dirty++;
  }

  restoreFolder(id: Id): void {
    const ids = this.subtree(id);
    const at = this.folder(id).deletedAt;
    for (const fid of ids) delete this.folder(fid).deletedAt;
    for (let p = this.folder(id).parentId; p; p = this.folder(p).parentId)
      delete this.folder(p).deletedAt;
    for (const it of Object.values(this.index.items))
      if (it.folderId && ids.has(it.folderId) && it.deletedAt === at) delete it.deletedAt;
    this.dirty++;
  }

  folderPath(id: Id | null): Folder[] {
    const out: Folder[] = [];
    for (let p = id; p; p = this.index.folders[p]?.parentId ?? null) {
      const f = this.index.folders[p];
      if (!f) break;
      out.unshift(f);
    }
    return out;
  }

  setSettings(patch: Partial<Settings>): void {
    Object.assign(this.index.settings, patch);
    this.dirty++;
  }

  markBackup(now = Date.now()): void {
    this.index.backup.lastBackupAt = now;
    this.dirty++;
  }

  // ---------------------------------------------------------------- persistence

  /**
   * Streams a complete vault file into `sink`. Does not change session state: call
   * commit() once the file is safely in place. Orphaned blobs are kept unless `compact`.
   * Writes the state as it was when called: edits made while it awaits IO are not mixed in
   * (they stay unsaved and are kept by commit()).
   */
  async writeTo(sink: ByteSink, o: { compact?: boolean } = {}): Promise<WriteResult> {
    if (this.needsNewPassword) throw new VaultError('INVALID', 'set a new password first');
    if (this.busy) throw new VaultError('INVALID', 'save already running');
    this.busy = true;
    try {
      const s = sodium();
      const keys = this.k();
      const from = this.header;
      const dirty = this.dirty;
      const index = JSON.parse(JSON.stringify(this.index)) as VaultIndex;
      const staged = new Set(this.staged);
      const source = this.source;
      const hash = s.crypto_generichash_init(null, 32);
      let pos = 0;
      const out = async (b: Uint8Array) => {
        s.crypto_generichash_update(hash, b);
        await sink.write(b);
        pos += b.length;
      };
      const body = encodeHeaderBody(from);
      const mac = headerMac(body, keys.metaKey);
      await out(body);
      await out(mac);

      const blobs: Record<Id, BlobRef> = {};
      const fresh: Id[] = [];
      const ordered = Object.values(index.blobs).sort((a, b) => a.id.localeCompare(b.id));
      for (const ref of ordered) {
        if (ref.orphan && (o.compact || staged.has(ref.id))) continue;
        blobs[ref.id] = { ...ref, offset: pos };
        if (staged.has(ref.id)) fresh.push(ref.id);
        if (!staged.has(ref.id) && !source) throw new VaultError('NOT_FOUND', 'blob source');
        const read = staged.has(ref.id)
          ? (off: number, len: number) => this.staging.read(off, len)
          : (off: number, len: number) => source!.read(off, len);
        for (let done = 0; done < ref.length;) {
          const n = Math.min(1 << 20, ref.length - done);
          await out(await read(ref.offset + done, n));
          done += n;
        }
      }
      const blobLength = pos - HEADER_LEN;

      const json = utf8.encode(JSON.stringify({ ...index, blobs }));
      const nonce = randomBytes(24);
      const ct = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
        json,
        indexAd(from.vaultId, mac),
        null,
        nonce,
        keys.indexKey,
      );
      wipe(json);
      const indexOffset = pos;
      await out(nonce);
      await out(ct);
      const footer = encodeFooter(
        {
          blobOffset: HEADER_LEN,
          blobLength,
          indexOffset,
          indexLength: pos - indexOffset,
          fileChecksum: s.crypto_generichash_final(hash, 32),
        },
        keys.metaKey,
        mac,
      );
      await sink.write(footer);
      await sink.sync?.();
      return {
        blobs,
        size: pos + FOOTER_LEN,
        fresh,
        header: { ...from, raw: body, mac },
        from,
        dirty,
      };
    } finally {
      this.busy = false;
    }
  }

  /**
   * Re-opens a just-written file: size, structure, whole-file checksum (proves the bytes on
   * disk are the bytes written), header/footer MACs, index decryption, and full decryption
   * of blobs that are new since the last save. Copied blobs are byte-identical ciphertext
   * covered by the checksum; `verify --deep` decrypts everything.
   */
  async verifyWritten(src: ByteSource, expect: WriteResult): Promise<void> {
    if (src.size !== expect.size) throw new VaultError('IO', 'size mismatch after write');
    const { header, footer } = await readStructure(src);
    await checkFileChecksum(src, footer);
    const idx = await Vault.readIndex(src, header, this.k());
    for (const id of expect.fresh) {
      const ref = idx.blobs[id];
      if (!ref) throw new VaultError('CORRUPT_INDEX', 'missing blob');
      for await (const _ of decryptBlob((o, l) => src.read(o, l), ref, this.k().blobKey));
    }
  }

  /**
   * Switches the session to the newly written file. Edits made during the save (new blobs
   * still in staging, header changes, the dirty count) are kept for the next save.
   */
  async commit(newSource: ByteSource, r: WriteResult): Promise<void> {
    const old = this.source;
    this.source = newSource;
    // unlock after lock re-reads the file, so it needs the header as written (raw + MAC)
    if (this.header === r.from) this.header = r.header;
    const blobs: Record<Id, BlobRef> = {};
    for (const [id, ref] of Object.entries(this.index.blobs)) {
      const w = r.blobs[id];
      if (w) blobs[id] = { ...ref, offset: w.offset };
      else if (this.staged.has(id) && !ref.orphan) blobs[id] = ref; // added during the save
      // else: an orphan dropped by compaction or a staged orphan; nothing references it
    }
    this.index.blobs = blobs;
    for (const id of this.staged) if (!blobs[id] || r.blobs[id]) this.staged.delete(id);
    if (!this.staged.size && !this.putting) await this.staging.dispose();
    if (old && old !== newSource) await old.close?.();
    this.dirty = Math.max(0, this.dirty - r.dirty);
  }

  /** Releases the source handle (before renames on platforms that lock open files). */
  async detachSource(): Promise<ByteSource | null> {
    const s = this.source;
    await s?.close?.();
    this.source = null;
    return s;
  }
  attachSource(src: ByteSource): void {
    this.source = src;
  }

  /** In-memory full file (tests, small vaults, browser download). */
  async toBytes(o: { compact?: boolean } = {}): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    await this.writeTo(
      { write: async (b) => void parts.push(b.slice()), close: async () => {} },
      o,
    );
    return concat(parts);
  }

  /** Blob extents for diagnostics. */
  stats(): { items: number; folders: number; blobs: number; bytes: number; orphanBytes: number } {
    const blobs = Object.values(this.index.blobs);
    return {
      items: Object.keys(this.index.items).length,
      folders: Object.keys(this.index.folders).length,
      blobs: blobs.length,
      bytes: blobs.reduce((n, b) => n + b.size, 0),
      orphanBytes: blobs.filter((b) => b.orphan).reduce((n, b) => n + b.length, 0),
    };
  }
}

export { CHUNK_SIZE };
