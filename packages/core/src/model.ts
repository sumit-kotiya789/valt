/** Shape of the encrypted index (JSON inside the index AEAD). Bump INDEX_VERSION on breaking change. */
export const INDEX_VERSION = 1;

export type Id = string; // 32 hex chars (16 random bytes)

export interface BlobRef {
  id: Id;
  offset: number; // absolute file offset of the secretstream header
  length: number; // ciphertext bytes
  size: number; // plaintext bytes
  chunk: number; // plaintext chunk size
  key: string; // base64(nonce || AEAD(fileKey)) under blob_key
  hash: string; // hex BLAKE2b-256 of plaintext
  orphan?: boolean; // no longer referenced; dropped by compaction
}

export interface Folder {
  id: Id;
  name: string;
  parentId: Id | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface CustomField {
  name: string;
  value: string;
  hidden: boolean;
}

export interface FileData {
  kind: 'file';
  name: string;
  mime: string;
  size: number;
  mtime: number;
  blobId: Id;
}
export interface CredentialData {
  kind: 'credential';
  username: string;
  password: string;
  url: string;
  notes: string;
  totp: string;
  fields: CustomField[];
}
export interface NoteData {
  kind: 'note';
  markdown: string;
}
export interface EnvVar {
  key: string;
  value: string;
  comment?: string;
}
export interface EnvData {
  kind: 'env';
  project: string;
  environment: string;
  vars: EnvVar[];
}

/** A crypto wallet. Title is its label; seed and private key are optional (watch-only = address only). */
export interface WalletData {
  kind: 'wallet';
  network: string; // free text: Bitcoin, Ethereum, Solana...
  address: string; // public key / address
  seed: string; // recovery phrase, '' if not stored
  privateKey: string; // '' if not stored
  notes: string;
}

/** Anything else (VPS, database, bank account...): the user names the type and its fields. */
export interface CustomData {
  kind: 'custom';
  type: string; // user's own type name, e.g. "VPS"
  fields: CustomField[];
  notes: string;
}

export type ItemData = FileData | CredentialData | NoteData | EnvData | WalletData | CustomData;
export type ItemKind = ItemData['kind'];

export interface Version {
  at: number;
  title: string;
  data: ItemData;
  note?: string; // e.g. "merged from export 2026-12-03"
}

export interface Item {
  id: Id;
  title: string;
  folderId: Id | null;
  tags: string[];
  favorite: boolean;
  expiresAt?: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number; // set = in trash
  data: ItemData;
  history: Version[]; // previous versions, newest first
}

export interface Settings {
  maxVersions: number;
  trashDays: number;
  autoLockMinutes: number;
  lockOnBlur: boolean;
  clipboardSeconds: number;
  searchValues: boolean;
  expiringSoonDays: number;
}

export const DEFAULT_SETTINGS: Settings = {
  maxVersions: 20,
  trashDays: 30,
  autoLockMinutes: 5,
  lockOnBlur: false,
  clipboardSeconds: 30,
  searchValues: false,
  expiringSoonDays: 14,
};

export interface ExportManifest {
  sourceVaultId: string;
  exportedAt: number;
  itemCount: number;
  contentHash: string;
  formatVersion: number;
  scope: 'all' | 'selection';
}

export interface VaultIndex {
  v: number;
  name: string;
  createdAt: number;
  folders: Record<Id, Folder>;
  items: Record<Id, Item>;
  blobs: Record<Id, BlobRef>;
  settings: Settings;
  backup: { lastBackupAt?: number; lastVerifiedAt?: number };
  manifest?: ExportManifest;
}

export function emptyIndex(name: string, now: number): VaultIndex {
  return {
    v: INDEX_VERSION,
    name,
    createdAt: now,
    folders: {},
    items: {},
    blobs: {},
    settings: { ...DEFAULT_SETTINGS },
    backup: {},
  };
}
