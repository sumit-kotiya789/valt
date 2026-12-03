/**
 * Export = a brand-new vault file: fresh VK, salt and per-file keys, protected only by the
 * export password. Import re-encrypts everything under the destination vault's keys.
 */
import {
  canonicalJson,
  toHex,
  utf8,
  type ByteSink,
  type ByteSource,
  type Staging,
} from './bytes.ts';
import { FORMAT_VERSION } from './format.ts';
import type { KdfFn } from './keys.ts';
import type { ExportManifest, Folder, Id, Item, ItemData } from './model.ts';
import { checkPassword } from './password.ts';
import { sodium } from './sodium.ts';
import { checkFileChecksum, newId, readStructure, Vault } from './vault.ts';

/** Order-independent hash of live (non-trashed) content; blob ids replaced by plaintext hashes. */
export function contentHash(v: Vault): string {
  const { items, folders, blobs } = v.index;
  const norm = (d: ItemData) =>
    d.kind === 'file' ? { ...d, blobId: blobs[d.blobId]?.hash ?? 'missing' } : d;
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  const live = Object.values(items)
    .filter((i) => i.deletedAt === undefined)
    .sort(byId)
    .map((i) => ({
      id: i.id,
      title: i.title,
      folderId: i.folderId,
      tags: i.tags,
      favorite: i.favorite,
      expiresAt: i.expiresAt,
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
      data: norm(i.data),
      history: i.history.map((h) => ({ ...h, data: norm(h.data) })),
    }));
  const fs = Object.values(folders)
    .filter((f) => f.deletedAt === undefined)
    .sort(byId)
    .map((f) => ({ id: f.id, name: f.name, parentId: f.parentId }));
  return toHex(
    sodium().crypto_generichash(32, utf8.encode(canonicalJson({ items: live, folders: fs })), null),
  );
}

/** Re-encrypts a file blob from `src` into `dst`, deduplicating within one transfer. */
async function moveBlob(src: Vault, dst: Vault, id: Id, map: Map<Id, Id>): Promise<Id> {
  let out = map.get(id);
  if (!out) {
    out = (await dst.putBlob(src.readBlob(id))).id;
    map.set(id, out);
  }
  return out;
}

async function remapData(src: Vault, dst: Vault, d: ItemData, map: Map<Id, Id>): Promise<ItemData> {
  return d.kind === 'file' ? { ...d, blobId: await moveBlob(src, dst, d.blobId, map) } : d;
}

async function copyItem(src: Vault, dst: Vault, it: Item, map: Map<Id, Id>): Promise<Item> {
  const copy: Item = structuredClone(it);
  copy.data = await remapData(src, dst, it.data, map);
  copy.history = [];
  for (const h of it.history)
    copy.history.push({ ...structuredClone(h), data: await remapData(src, dst, h.data, map) });
  return copy;
}

export interface Scope {
  folderIds?: Id[];
  itemIds?: Id[];
}

function selectItems(v: Vault, scope?: Scope): Item[] {
  const live = Object.values(v.index.items).filter((i) => i.deletedAt === undefined);
  if (!scope || (!scope.folderIds?.length && !scope.itemIds?.length)) return live;
  const folders = new Set<Id>();
  for (const f of scope.folderIds ?? []) for (const id of v.subtree(f)) folders.add(id);
  const ids = new Set(scope.itemIds ?? []);
  return live.filter((i) => ids.has(i.id) || (i.folderId !== null && folders.has(i.folderId)));
}

/** Folders needed to hold `items` (plus explicitly selected subtrees), with ancestors. */
function selectFolders(v: Vault, items: Item[], scope?: Scope): Folder[] {
  const need = new Set<Id>();
  const addChain = (id: Id | null) => {
    for (let p = id; p && !need.has(p); p = v.index.folders[p]?.parentId ?? null) need.add(p);
  };
  const all = !scope || (!scope.folderIds?.length && !scope.itemIds?.length);
  if (all)
    Object.values(v.index.folders)
      .filter((f) => f.deletedAt === undefined)
      .forEach((f) => need.add(f.id));
  for (const i of items) addChain(i.folderId);
  for (const f of scope?.folderIds ?? []) for (const id of v.subtree(f)) addChain(id);
  return [...need].map((id) => v.index.folders[id]!).filter((f) => f && f.deletedAt === undefined);
}

export interface ExportOptions {
  password: string;
  keyfile?: Uint8Array | null;
  scope?: Scope;
  /** Off by default: an export normally has no recovery key. */
  withRecovery?: boolean;
  kdf?: { opslimit: number; memlimit: number };
  kdfFn?: KdfFn;
  staging?: Staging;
  now?: number;
}

/**
 * Writes a re-keyed export of `src` into `sink`. The export password is always held to the
 * minimum policy (no override). Nothing derived from the source's keys enters the export.
 */
export async function exportVault(
  src: Vault,
  sink: ByteSink,
  o: ExportOptions,
): Promise<{ manifest: ExportManifest; recoveryKey: string | null }> {
  checkPassword(o.password);
  const now = o.now ?? Date.now();
  const { vault: dst, recoveryKey } = await Vault.create({
    name: src.index.name,
    password: o.password,
    keyfile: o.keyfile ?? null,
    recovery: !!o.withRecovery,
    kdf: o.kdf ?? src.kdf,
    kdfFn: o.kdfFn,
    staging: o.staging,
    now,
  });
  try {
    const items = selectItems(src, o.scope);
    const map = new Map<Id, Id>();
    for (const f of selectFolders(src, items, o.scope))
      dst.index.folders[f.id] = structuredClone(f);
    // parents outside the export become roots
    for (const f of Object.values(dst.index.folders))
      if (f.parentId && !dst.index.folders[f.parentId]) f.parentId = null;
    for (const it of items) {
      const c = await copyItem(src, dst, it, map);
      if (c.folderId && !dst.index.folders[c.folderId]) c.folderId = null;
      dst.index.items[c.id] = c;
    }
    dst.index.settings = { ...src.index.settings };
    const scoped = !!(o.scope?.folderIds?.length || o.scope?.itemIds?.length);
    const manifest: ExportManifest = {
      sourceVaultId: src.vaultId,
      exportedAt: now,
      itemCount: items.length,
      contentHash: contentHash(dst),
      formatVersion: FORMAT_VERSION,
      scope: scoped ? 'selection' : 'all',
    };
    dst.index.manifest = manifest;
    await dst.writeTo(sink);
    await sink.close();
    if (!scoped) src.markBackup(now);
    return { manifest, recoveryKey };
  } finally {
    await dst.close();
  }
}

export interface ImportPreview {
  vault: Vault;
  items: number;
  folders: number;
  totalSize: number;
  manifest: ExportManifest | null;
  /** Manifest hash equals the recomputed content hash. */
  hashOk: boolean;
}

/** Opens an export with its password, checks the whole-file checksum and the content hash. */
export async function openExport(
  src: ByteSource,
  creds: { password: string; keyfile?: Uint8Array | null },
  o: { kdfFn?: KdfFn } = {},
): Promise<ImportPreview> {
  const { footer } = await readStructure(src);
  await checkFileChecksum(src, footer);
  const vault = await Vault.open(src, creds, { kdfFn: o.kdfFn });
  const s = vault.stats();
  const manifest = vault.index.manifest ?? null;
  return {
    vault,
    items: Object.values(vault.index.items).filter((i) => i.deletedAt === undefined).length,
    folders: s.folders,
    totalSize: s.bytes,
    manifest,
    hashOk: !manifest || manifest.contentHash === contentHash(vault),
  };
}

/** "Create new vault from this": every item copied with ids, re-encrypted under a new VK. */
export async function importAsNewVault(
  exp: Vault,
  o: {
    password: string;
    keyfile?: Uint8Array | null;
    name?: string;
    kdf?: { opslimit: number; memlimit: number };
    kdfFn?: KdfFn;
    staging?: Staging;
    allowWeak?: boolean;
  },
): Promise<{ vault: Vault; recoveryKey: string | null }> {
  const { vault, recoveryKey } = await Vault.create({
    name: o.name ?? exp.index.name,
    password: o.password,
    keyfile: o.keyfile ?? null,
    kdf: o.kdf,
    kdfFn: o.kdfFn,
    staging: o.staging,
    allowWeak: o.allowWeak,
  });
  const map = new Map<Id, Id>();
  for (const f of Object.values(exp.index.folders))
    if (f.deletedAt === undefined) vault.index.folders[f.id] = structuredClone(f);
  for (const it of Object.values(exp.index.items))
    if (it.deletedAt === undefined) vault.index.items[it.id] = await copyItem(exp, vault, it, map);
  vault.index.settings = { ...exp.index.settings };
  vault.dirty++;
  return { vault, recoveryKey };
}

export type ConflictPolicy = 'keep-both' | 'keep-newer' | 'skip';

export interface MergeReport {
  added: number;
  updated: number;
  keptBoth: number;
  skipped: number;
  identical: number;
  foldersCreated: number;
}

function sameContent(a: Item, b: Item, av: Vault, bv: Vault): boolean {
  const norm = (v: Vault, d: ItemData) =>
    d.kind === 'file' ? { ...d, blobId: v.index.blobs[d.blobId]?.hash } : d;
  return a.title === b.title && canonicalJson(norm(av, a.data)) === canonicalJson(norm(bv, b.data));
}

/**
 * Adds export content to `dst`. Folders are matched by path. A conflict is the same item id,
 * or same kind + title in the same folder. Never overwrites silently: "keep-newer" records the
 * replaced state as a history version.
 */
export async function mergeInto(
  dst: Vault,
  exp: Vault,
  policy: ConflictPolicy = 'keep-both',
  now = Date.now(),
): Promise<MergeReport> {
  const r: MergeReport = {
    added: 0,
    updated: 0,
    keptBoth: 0,
    skipped: 0,
    identical: 0,
    foldersCreated: 0,
  };
  const map = new Map<Id, Id>();
  const folderMap = new Map<Id, Id>();
  const pathKey = (v: Vault, id: Id | null) => JSON.stringify(v.folderPath(id).map((f) => f.name));
  const dstByPath = new Map<string, Id>();
  for (const f of Object.values(dst.index.folders))
    if (f.deletedAt === undefined) dstByPath.set(pathKey(dst, f.id), f.id);
  const mapFolder = (id: Id | null): Id | null => {
    if (!id) return null;
    const hit = folderMap.get(id);
    if (hit) return hit;
    const f = exp.index.folders[id];
    if (!f || f.deletedAt !== undefined) return null;
    const key = pathKey(exp, id);
    let out = dstByPath.get(key);
    if (!out) {
      out = dst.createFolder(f.name, mapFolder(f.parentId), now).id;
      dstByPath.set(key, out);
      r.foldersCreated++;
    }
    folderMap.set(id, out);
    return out;
  };
  for (const f of Object.values(exp.index.folders)) mapFolder(f.id);

  const date = new Date(now).toISOString().slice(0, 10);
  for (const it of Object.values(exp.index.items)) {
    if (it.deletedAt !== undefined) continue;
    const folderId = mapFolder(it.folderId);
    const live = Object.values(dst.index.items).filter((d) => d.deletedAt === undefined);
    const existing =
      live.find((d) => d.id === it.id) ??
      live.find(
        (d) => d.folderId === folderId && d.title === it.title && d.data.kind === it.data.kind,
      );
    if (existing && sameContent(existing, it, dst, exp)) {
      r.identical++;
      continue;
    }
    if (existing && policy === 'skip') {
      r.skipped++;
      continue;
    }
    if (existing && policy === 'keep-newer') {
      if (it.updatedAt <= existing.updatedAt) {
        r.skipped++;
        continue;
      }
      dst.updateItem(
        existing.id,
        {
          title: it.title,
          data: await remapData(exp, dst, it.data, map),
          tags: [...new Set([...existing.tags, ...it.tags])],
        },
        { note: `merged from import ${date}`, now },
      );
      r.updated++;
      continue;
    }
    const copy = await copyItem(exp, dst, it, map);
    copy.folderId = folderId;
    if (existing || dst.index.items[copy.id]) copy.id = newId();
    if (existing) {
      copy.title = `${it.title} (imported ${date})`;
      r.keptBoth++;
    } else r.added++;
    dst.index.items[copy.id] = copy;
    dst.dirty++;
  }
  return r;
}

/**
 * Replaces all content of `dst` with the export's content (dst keeps its own keys and
 * password). Callers must write a backup copy of `dst` first (see replaceVaultFile in the
 * UI/CLI). Old blobs become orphans until compaction.
 */
export async function replaceContent(dst: Vault, exp: Vault): Promise<MergeReport> {
  const idx = dst.index;
  for (const id of Object.keys(idx.items)) delete idx.items[id];
  for (const id of Object.keys(idx.folders)) delete idx.folders[id];
  const map = new Map<Id, Id>();
  for (const f of Object.values(exp.index.folders))
    if (f.deletedAt === undefined) idx.folders[f.id] = structuredClone(f);
  let added = 0;
  for (const it of Object.values(exp.index.items))
    if (it.deletedAt === undefined) {
      idx.items[it.id] = await copyItem(exp, dst, it, map);
      added++;
    }
  const kept = new Set(map.values());
  for (const b of Object.values(idx.blobs)) if (!kept.has(b.id)) b.orphan = true;
  dst.dirty++;
  return { added, updated: 0, keptBoth: 0, skipped: 0, identical: 0, foldersCreated: 0 };
}
