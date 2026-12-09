/** In-memory search over the decrypted index. Nothing here is ever persisted. */
import type { Id, Item, ItemData, ItemKind, VaultIndex } from './model.ts';

export type SortKey = 'title' | 'updated' | 'created' | 'size' | 'expires' | 'type';

export interface SearchOptions {
  query?: string;
  kinds?: ItemKind[];
  tag?: string;
  /** Restrict to this folder's subtree. */
  folderIds?: Set<Id>;
  favorites?: boolean;
  /** Only items expiring within N days (or already expired). */
  expiringDays?: number;
  trash?: boolean;
  /** Also match secret values (passwords, env values, hidden fields). Off by default. */
  searchValues?: boolean;
  sort?: SortKey;
  desc?: boolean;
  now?: number;
}

function words(d: ItemData, values: boolean): string[] {
  switch (d.kind) {
    case 'file':
      return [d.name, d.mime];
    case 'note':
      return [d.markdown];
    case 'credential':
      return [
        d.username,
        d.url,
        d.notes,
        ...d.fields.flatMap((f) => (f.hidden && !values ? [f.name] : [f.name, f.value])),
        ...(values ? [d.password] : []),
      ];
    case 'env':
      return [
        d.project,
        d.environment,
        ...d.vars.flatMap((v) => [v.key, v.comment ?? '', ...(values ? [v.value] : [])]),
      ];
    case 'wallet':
      return [d.network, d.address, d.notes, ...(values ? [d.seed, d.privateKey] : [])];
    case 'custom':
      return [
        d.type,
        d.notes,
        ...d.fields.flatMap((f) => (f.hidden && !values ? [f.name] : [f.name, f.value])),
      ];
    default:
      return []; // a kind from a newer app version: still listed, matched by title and tags
  }
}

/** `@Name` words in a title ("Hostinger @work"). Not emails: needs a space or start before. */
const MENTION = /(^|\s)@([\p{L}\p{N}_-]+)/gu;

/** An item's tags plus the `@mentions` in its title, without case duplicates. */
export function itemTags(it: Pick<Item, 'title' | 'tags'>): string[] {
  const seen = new Map<string, string>();
  for (const t of [...it.tags, ...[...it.title.matchAll(MENTION)].map((m) => m[2]!)])
    if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  return [...seen.values()];
}

/** The title without its `@mentions`, for display ("Hostinger @work" -> "Hostinger"). */
export function bareTitle(title: string): string {
  return title.replace(MENTION, '$1').replace(/\s+/g, ' ').trim() || title;
}

const cache = new WeakMap<Item, { at: number; values: boolean; text: string }>();
function haystack(it: Item, values: boolean): string {
  const c = cache.get(it);
  if (c && c.at === it.updatedAt && c.values === values) return c.text;
  const text = [it.title, ...it.tags, ...words(it.data, values)].join('\n').toLowerCase();
  cache.set(it, { at: it.updatedAt, values, text });
  return text;
}

export const itemSize = (it: Item) => (it.data.kind === 'file' ? it.data.size : 0);

export function searchItems(idx: VaultIndex, o: SearchOptions = {}): Item[] {
  const terms = (o.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const now = o.now ?? Date.now();
  const soon = o.expiringDays === undefined ? 0 : now + o.expiringDays * 86_400_000;
  const out = Object.values(idx.items).filter((it) => {
    if (!!o.trash !== (it.deletedAt !== undefined)) return false;
    if (o.kinds?.length && !o.kinds.includes(it.data.kind)) return false;
    if (o.tag && !itemTags(it).some((t) => t.toLowerCase() === o.tag!.toLowerCase())) return false;
    if (o.favorites && !it.favorite) return false;
    if (o.folderIds && !(it.folderId && o.folderIds.has(it.folderId))) return false;
    if (o.expiringDays !== undefined && !(it.expiresAt && it.expiresAt <= soon)) return false;
    if (!terms.length) return true;
    const h = haystack(it, !!o.searchValues);
    return terms.every((t) => h.includes(t));
  });
  const key: Record<SortKey, (i: Item) => string | number> = {
    title: (i) => i.title.toLowerCase(),
    updated: (i) => i.updatedAt,
    created: (i) => i.createdAt,
    size: itemSize,
    expires: (i) => i.expiresAt ?? Number.MAX_SAFE_INTEGER,
    type: (i) => i.data.kind,
  };
  const k = key[o.sort ?? 'title'];
  const dir = o.desc ? -1 : 1;
  return out.sort((a, b) => {
    const x = k(a);
    const y = k(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
}

export function allTags(idx: VaultIndex): string[] {
  const s = new Map<string, string>();
  for (const it of Object.values(idx.items))
    if (it.deletedAt === undefined)
      for (const t of itemTags(it)) if (!s.has(t.toLowerCase())) s.set(t.toLowerCase(), t);
  return [...s.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}
