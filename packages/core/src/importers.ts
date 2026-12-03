/** Import from other managers: Bitwarden unencrypted JSON, KeePass(XC) CSV, generic CSV. */
import { VaultError } from './errors.ts';
import type { CredentialData, NoteData } from './model.ts';

export interface ImportedEntry {
  title: string;
  folder: string[];
  favorite: boolean;
  data: CredentialData | NoteData;
}

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // strip UTF-8 BOM
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(f);
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
      f = '';
    } else f += c;
  }
  row.push(f);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

const ALIASES: Record<keyof Omit<CredentialData, 'kind' | 'fields'> | 'title' | 'group', string[]> =
  {
    title: ['title', 'name', 'account', 'entry'],
    username: ['username', 'user name', 'login name', 'login_username', 'user', 'email'],
    password: ['password', 'login_password'],
    url: ['url', 'web site', 'website', 'login_uri', 'uri'],
    notes: ['notes', 'comments', 'note', 'extra'],
    totp: ['totp', 'login_totp', 'otp'],
    group: ['group', 'folder', 'grouping'],
  };

export function importCsv(text: string): ImportedEntry[] {
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  const h = head.map((x) => x.trim().toLowerCase());
  const col = (k: keyof typeof ALIASES) => h.findIndex((x) => ALIASES[k].includes(x));
  const idx = Object.fromEntries(
    Object.keys(ALIASES).map((k) => [k, col(k as keyof typeof ALIASES)]),
  );
  if (idx.password! < 0 && idx.title! < 0)
    throw new VaultError('INVALID', 'unrecognised CSV header');
  const get = (r: string[], k: string) => (idx[k]! >= 0 ? (r[idx[k]!] ?? '') : '');
  return rows.map((r) => ({
    title: get(r, 'title') || get(r, 'url') || 'Untitled',
    folder: get(r, 'group')
      .split('/')
      .map((x) => x.trim())
      .filter((x) => x && x !== 'Root'),
    favorite: false,
    data: {
      kind: 'credential',
      username: get(r, 'username'),
      password: get(r, 'password'),
      url: get(r, 'url'),
      notes: get(r, 'notes'),
      totp: get(r, 'totp'),
      fields: [],
    },
  }));
}

interface BwItem {
  type: number;
  name?: string;
  notes?: string | null;
  folderId?: string | null;
  favorite?: boolean;
  login?: { username?: string; password?: string; totp?: string; uris?: { uri?: string }[] };
  fields?: { name?: string; value?: string; type?: number }[];
}

export function importBitwarden(json: string): ImportedEntry[] {
  let d: { encrypted?: boolean; folders?: { id: string; name: string }[]; items?: BwItem[] };
  try {
    d = JSON.parse(json);
  } catch {
    throw new VaultError('INVALID', 'not JSON');
  }
  if (d.encrypted) throw new VaultError('INVALID', 'encrypted Bitwarden exports are not supported');
  const folders = new Map((d.folders ?? []).map((f) => [f.id, f.name]));
  return (d.items ?? [])
    .filter((i) => i.type === 1 || i.type === 2)
    .map((i) => {
      const folder = i.folderId ? (folders.get(i.folderId) ?? '').split('/').filter(Boolean) : [];
      const base = { title: i.name || 'Untitled', folder, favorite: !!i.favorite };
      if (i.type === 2)
        return { ...base, data: { kind: 'note', markdown: i.notes ?? '' } as NoteData };
      return {
        ...base,
        data: {
          kind: 'credential',
          username: i.login?.username ?? '',
          password: i.login?.password ?? '',
          url: i.login?.uris?.[0]?.uri ?? '',
          notes: i.notes ?? '',
          totp: i.login?.totp ?? '',
          fields: (i.fields ?? []).map((f) => ({
            name: f.name ?? '',
            value: f.value ?? '',
            hidden: f.type === 1,
          })),
        } as CredentialData,
      };
    });
}
