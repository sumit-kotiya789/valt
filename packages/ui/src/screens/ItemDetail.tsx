/** Detail/editor for one item, plus version history and diff. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  collect,
  diffLines,
  parseEnv,
  parseTotp,
  serializeEnv,
  totp,
  type CredentialData,
  type EnvData,
  type Id,
  type Item,
  type ItemData,
  type ItemKind,
  type Version,
  type WalletData,
} from '@vault/core';
import { brandOf, BrandTile } from '../brands.tsx';
import { t } from '../i18n.ts';
import { streamChunks } from '../platform.ts';
import { useApp } from '../state.tsx';
import {
  Button,
  Checkbox,
  Field,
  Icon,
  Input,
  Modal,
  SecretInput,
  cx,
  fmtDate,
  fmtDay,
  fmtSize,
  haptic,
  inputCls,
} from '../ui.tsx';
import { GeneratorDialog, tidyWallet, WalletFields } from './Dialogs.tsx';
import { Markdown, Preview } from './Preview.tsx';

export const KIND_ICON: Record<ItemKind, string> = {
  file: 'file',
  credential: 'key',
  note: 'note',
  env: 'env',
  wallet: 'wallet',
};
/** Each item type has its own tint, used for its icon tile everywhere. */
export const KIND_TILE: Record<ItemKind, string> = {
  credential: 'bg-brand/15 text-brand-fg',
  env: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  note: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  file: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  wallet: 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
};

/** An item's tile: its brand's mark when one matches (logins, wallets), else its type icon. */
export function ItemTile({
  item,
  className,
  iconClass,
}: {
  item: Item;
  className: string;
  iconClass: string;
}) {
  const brand = brandOf(item.title, item.data);
  if (brand) return <BrandTile brand={brand} className={className} iconClass={iconClass} />;
  return (
    <span
      aria-hidden
      className={cx('grid shrink-0 place-items-center', className, KIND_TILE[item.data.kind])}
    >
      <Icon name={KIND_ICON[item.data.kind]} className={iconClass} />
    </span>
  );
}

/** Copy with clipboard auto-clear; the icon turns into a check for a moment. */
export function CopyButton({
  value,
  label,
  children,
}: {
  value: string;
  label: string;
  children?: ReactNode;
}) {
  const { copySecret, fail } = useApp();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const tm = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(tm);
  }, [done]);
  return (
    <Button
      variant={children ? 'secondary' : 'ghost'}
      aria-label={children ? undefined : `${t('copy')} ${label}`}
      className={children ? undefined : 'min-w-12 md:min-w-9'}
      onClick={() => copySecret(value).then(() => setDone(true), fail)}
    >
      {done ? (
        <Icon key="done" name="check" className="animate-pop text-ok" />
      ) : (
        <Icon key="copy" name="copy" />
      )}
      {children}
    </Button>
  );
}

/** Masked value: reveal for 10 s, copy with clipboard auto-clear. */
export function Secret({
  value,
  label,
  mono = true,
}: {
  value: string;
  label: string;
  mono?: boolean;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const tm = setTimeout(() => setShown(false), 10_000);
    return () => clearTimeout(tm);
  }, [shown]);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span
        className={cx('min-w-0 flex-1 truncate', mono && 'mono')}
        data-testid={`secret-${label}`}
      >
        {shown ? value : value ? '••••••••••••' : ''}
      </span>
      <Button
        variant="ghost"
        className="min-w-12 md:min-w-9"
        aria-label={`${shown ? t('hide') : t('reveal')} ${label}`}
        onClick={() => setShown(!shown)}
      >
        <Icon name={shown ? 'eyeOff' : 'eye'} />
      </Button>
      <CopyButton value={value} label={label} />
    </div>
  );
}

/** A grouped card of fields (label above value), Android settings style. */
function Card({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-16 flex-col justify-center px-4 py-2 hover:bg-raised/40 md:min-h-12">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="min-w-0 text-base md:text-sm">{children}</div>
    </div>
  );
}

function Totp({ secret }: { secret: string }) {
  const [code, setCode] = useState<{ code: string; remaining: number } | null>(null);
  useEffect(() => {
    let live = true;
    const tick = async () => {
      try {
        const r = await totp(parseTotp(secret));
        if (live) setCode(r);
      } catch {
        if (live) setCode(null);
      }
    };
    void tick();
    const iv = setInterval(tick, 1000);
    return () => {
      live = false;
      clearInterval(iv);
    };
  }, [secret]);
  if (!code) return <span className="text-danger">—</span>;
  return (
    <div className="flex items-center gap-2">
      <span className="mono text-lg tracking-widest" data-testid="totp-code">
        {code.code.slice(0, 3)} {code.code.slice(3)}
      </span>
      <span className="text-xs text-muted tabular-nums">{code.remaining}s</span>
      <span className="flex-1" />
      <CopyButton value={code.code} label={t('totpCode')} />
    </div>
  );
}

function CredentialView({ d }: { d: CredentialData }) {
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <Row label={t('username')}>
          <div className="flex items-center gap-1">
            <span className="min-w-0 flex-1 truncate">{d.username}</span>
            {d.username && <CopyButton value={d.username} label={t('username')} />}
          </div>
        </Row>
        <Row label={t('password')}>
          <Secret value={d.password} label={t('password')} />
        </Row>
        {d.url && (
          <Row label={t('url')}>
            <span className="truncate">{d.url}</span>
          </Row>
        )}
        {d.totp && (
          <Row label={t('totpCode')}>
            <Totp secret={d.totp} />
          </Row>
        )}
        {d.fields.map((f, i) => (
          <Row key={i} label={f.name}>
            {f.hidden ? (
              <Secret value={f.value} label={f.name} />
            ) : (
              <span className="break-all">{f.value}</span>
            )}
          </Row>
        ))}
      </Card>
      {d.notes && (
        <Card>
          <Row label={t('notes')}>
            <div className="py-1 whitespace-pre-wrap">{d.notes}</div>
          </Row>
        </Card>
      )}
    </div>
  );
}

function EnvView({ item, d }: { item: Item; d: EnvData }) {
  const { platform, confirm, fail } = useApp();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-raised px-3 py-1 text-xs font-medium">
          {t('project')}: {d.project}
        </span>
        <span className="rounded-full bg-raised px-3 py-1 text-xs font-medium">
          {t('environment')}: {d.environment}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={serializeEnv(d.vars)} label={t('copyAsEnv')}>
          {t('copyAsEnv')}
        </CopyButton>
        <Button
          onClick={async () => {
            if (
              !(await confirm({
                title: t('downloadEnv'),
                body: t('plaintextWarning'),
                danger: true,
              }))
            )
              return;
            await platform
              .saveAs(`${item.title.replace(/[^\w.-]+/g, '_')}.env`, async (s) => {
                await s.write(new TextEncoder().encode(serializeEnv(d.vars)));
                await s.close();
              })
              .catch(fail);
          }}
        >
          <Icon name="download" /> {t('downloadEnv')}
        </Button>
      </div>
      <div className="overflow-hidden rounded-2xl border border-line bg-surface">
        <table className="w-full text-sm" data-testid="env-table">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-4 py-2 font-medium">{t('key')}</th>
              <th className="py-2 pr-2 font-medium">{t('value')}</th>
            </tr>
          </thead>
          <tbody>
            {d.vars.map((v, i) => (
              <tr key={i} className="border-t border-line">
                <td className="mono px-4 py-1 align-middle break-all" title={v.comment}>
                  {v.key}
                </td>
                <td className="py-1 pr-2">
                  <Secret value={v.value} label={v.key} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Recovery phrase: masked; reveal shows numbered words for 10 s, rising in one by one. */
function SeedPhrase({ value }: { value: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const tm = setTimeout(() => setShown(false), 10_000);
    return () => clearTimeout(tm);
  }, [shown]);
  const words = value.trim().split(/\s+/).filter(Boolean);
  return (
    <div className="flex flex-col gap-2 py-1">
      <div className="flex items-center gap-1">
        <span className="mono min-w-0 flex-1 truncate">
          {shown ? t('words', { n: words.length }) : '••••••••••••'}
        </span>
        <Button
          variant="ghost"
          className="min-w-12 md:min-w-9"
          aria-label={`${shown ? t('hide') : t('reveal')} ${t('seedPhrase')}`}
          onClick={() => setShown(!shown)}
        >
          <Icon name={shown ? 'eyeOff' : 'eye'} />
        </Button>
        <CopyButton value={value} label={t('seedPhrase')} />
      </div>
      {shown && (
        <ol
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-4"
          data-testid="seed-words"
        >
          {words.map((w, i) => (
            <li
              key={i}
              style={{ '--i': Math.min(i, 12) } as CSSProperties}
              className="rise mono flex items-center gap-2 rounded-lg bg-raised px-2 py-1.5 text-sm"
            >
              <span className="w-5 text-right text-xs text-muted tabular-nums">{i + 1}</span>
              {w}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function WalletView({ d }: { d: WalletData }) {
  return (
    <div className="flex flex-col gap-4">
      <Card>
        {d.network && <Row label={t('network')}>{d.network}</Row>}
        <Row label={t('address')}>
          <div className="flex items-center gap-1">
            <span className="mono min-w-0 flex-1 break-all" data-testid="wallet-address">
              {d.address}
            </span>
            {d.address && <CopyButton value={d.address} label={t('address')} />}
          </div>
        </Row>
        {d.seed && (
          <Row label={t('seedPhrase')}>
            <SeedPhrase value={d.seed} />
          </Row>
        )}
        {d.privateKey && (
          <Row label={t('privateKey')}>
            <Secret value={d.privateKey} label={t('privateKey')} />
          </Row>
        )}
      </Card>
      {!d.seed && !d.privateKey && <p className="px-1 text-xs text-muted">{t('watchOnly')}</p>}
      {d.notes && (
        <Card>
          <Row label={t('notes')}>
            <div className="py-1 whitespace-pre-wrap">{d.notes}</div>
          </Row>
        </Card>
      )}
    </div>
  );
}

/** Text form of item data, for diffs. Secrets appear only because the user asked to compare. */
function asText(d: ItemData): string {
  switch (d.kind) {
    case 'note':
      return d.markdown;
    case 'env':
      return serializeEnv(d.vars);
    case 'credential':
      return [
        `username: ${d.username}`,
        `password: ${d.password}`,
        `url: ${d.url}`,
        `totp: ${d.totp}`,
        ...d.fields.map((f) => `${f.name}: ${f.value}`),
        '',
        d.notes,
      ].join('\n');
    case 'file':
      return `${d.name} (${fmtSize(d.size)})`;
    case 'wallet':
      return [
        `network: ${d.network}`,
        `address: ${d.address}`,
        `recovery phrase: ${d.seed}`,
        `private key: ${d.privateKey}`,
        '',
        d.notes,
      ].join('\n');
  }
}

function HistoryPanel({ item, onClose }: { item: Item; onClose: () => void }) {
  const { mutate, session, toast } = useApp();
  const [diff, setDiff] = useState<{ v: Version; lines: ReturnType<typeof diffLines> } | null>(
    null,
  );
  const textFile = (d: ItemData) =>
    d.kind === 'file' &&
    d.size < 1 << 20 &&
    /^text\/|json|xml|csv|env|yaml|markdown/.test(d.mime || '');
  const compare = async (v: Version) => {
    let a = asText(v.data);
    let b = asText(item.data);
    if (textFile(v.data) && textFile(item.data)) {
      const dec = new TextDecoder();
      a = dec.decode(await collect(session!.vault.readFile(item.id, v.at)));
      b = dec.decode(await collect(session!.vault.readFile(item.id)));
    }
    setDiff({ v, lines: diffLines(a, b) });
  };
  return (
    <Modal title={t('history')} onClose={onClose} wide>
      {!item.history.length && <p className="text-sm text-muted">{t('noHistory')}</p>}
      <ul className="flex flex-col gap-1">
        {item.history.map((v) => (
          <li
            key={v.at}
            className="flex flex-wrap items-center gap-2 border-b border-line py-2 text-sm"
          >
            <span>{fmtDate(v.at)}</span>
            <span className="text-muted">{v.title}</span>
            {v.note && <span className="text-xs text-muted">({v.note})</span>}
            <span className="ml-auto flex gap-1">
              <Button onClick={() => void compare(v)}>{t('diff')}</Button>
              <Button
                onClick={async () => {
                  await mutate((x) => x.restoreVersion(item.id, v.at));
                  toast(t('restoreVersion'), 'success');
                  onClose();
                }}
              >
                {t('restore')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {diff && (
        <pre
          className="mono mt-3 max-h-96 overflow-auto rounded bg-raised p-2 text-xs"
          data-testid="diff"
        >
          {diff.lines.map((l, i) => (
            <div
              key={i}
              className={
                l.type === 'add' ? 'bg-green-500/15' : l.type === 'del' ? 'bg-red-500/15' : ''
              }
            >
              {l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  '}
              {l.text}
            </div>
          ))}
        </pre>
      )}
    </Modal>
  );
}

function Editor({ item, onDone }: { item: Item; onDone: () => void }) {
  const { mutate, fail } = useApp();
  const [title, setTitle] = useState(item.title);
  const [data, setData] = useState<ItemData>(() => structuredClone(item.data));
  const [envText, setEnvText] = useState(
    item.data.kind === 'env' ? serializeEnv(item.data.vars) : '',
  );
  const [gen, setGen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => setEnvText(''), []);
  const upd = (p: Partial<ItemData>) => setData((d) => ({ ...d, ...p }) as ItemData);
  const submit = async () => {
    try {
      const final =
        data.kind === 'env'
          ? { ...data, vars: parseEnv(envText) }
          : data.kind === 'wallet'
            ? tidyWallet(data)
            : data;
      await mutate((v) => v.updateItem(item.id, { title, data: final }));
      onDone();
    } catch (e) {
      fail(e);
    }
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Field label={data.kind === 'wallet' ? t('walletLabel') : t('title')}>
        {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      {data.kind === 'wallet' && <WalletFields d={data} onChange={upd} />}
      {data.kind === 'credential' && (
        <>
          <Field label={t('username')}>
            {(id) => (
              <Input
                id={id}
                autoComplete="off"
                value={data.username}
                onChange={(e) => upd({ username: e.target.value })}
              />
            )}
          </Field>
          <Field label={t('password')}>
            {(id) => (
              <SecretInput id={id} value={data.password} onChange={(v) => upd({ password: v })} />
            )}
          </Field>
          <Button variant="ghost" className="self-start" onClick={() => setGen(true)}>
            {t('generator')}
          </Button>
          <Field label={t('url')}>
            {(id) => (
              <Input id={id} value={data.url} onChange={(e) => upd({ url: e.target.value })} />
            )}
          </Field>
          <Field label={t('totp')} hint="Base32 or otpauth://">
            {(id) => <SecretInput id={id} value={data.totp} onChange={(v) => upd({ totp: v })} />}
          </Field>
          <div className="flex flex-col gap-2">
            <div className="text-sm font-medium">{t('customFields')}</div>
            {data.fields.map((f, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 md:flex-nowrap">
                <Input
                  className="min-w-32 flex-1"
                  aria-label={t('fieldName')}
                  value={f.name}
                  onChange={(e) =>
                    upd({
                      fields: data.fields.map((x, j) =>
                        j === i ? { ...x, name: e.target.value } : x,
                      ),
                    })
                  }
                />
                <Input
                  className="min-w-32 flex-1"
                  aria-label={t('fieldValue')}
                  type={f.hidden ? 'password' : 'text'}
                  autoComplete="off"
                  value={f.value}
                  onChange={(e) =>
                    upd({
                      fields: data.fields.map((x, j) =>
                        j === i ? { ...x, value: e.target.value } : x,
                      ),
                    })
                  }
                />
                <Checkbox
                  checked={f.hidden}
                  onChange={(b) =>
                    upd({ fields: data.fields.map((x, j) => (j === i ? { ...x, hidden: b } : x)) })
                  }
                >
                  {t('hidden')}
                </Checkbox>
                <Button
                  variant="ghost"
                  aria-label={t('delete')}
                  onClick={() => upd({ fields: data.fields.filter((_, j) => j !== i) })}
                >
                  <Icon name="x" />
                </Button>
              </div>
            ))}
            <Button
              className="self-start"
              onClick={() =>
                upd({ fields: [...data.fields, { name: '', value: '', hidden: true }] })
              }
            >
              {t('addField')}
            </Button>
          </div>
          <Field label={t('notes')}>
            {(id) => (
              <textarea
                id={id}
                rows={4}
                className={inputCls}
                value={data.notes}
                onChange={(e) => upd({ notes: e.target.value })}
              />
            )}
          </Field>
        </>
      )}
      {data.kind === 'note' && (
        <Field label={t('markdown')}>
          {(id) => (
            <textarea
              id={id}
              rows={14}
              className={`${inputCls} mono`}
              value={data.markdown}
              onChange={(e) => upd({ markdown: e.target.value })}
            />
          )}
        </Field>
      )}
      {data.kind === 'env' && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('project')}>
              {(id) => (
                <Input
                  id={id}
                  value={data.project}
                  onChange={(e) => upd({ project: e.target.value })}
                />
              )}
            </Field>
            <Field label={t('environment')}>
              {(id) => (
                <Input
                  id={id}
                  value={data.environment}
                  onChange={(e) => upd({ environment: e.target.value })}
                />
              )}
            </Field>
          </div>
          <Field label=".env" hint={`${parseEnv(envText).length} ${t('key')}s`}>
            {(id) => (
              <textarea
                id={id}
                rows={12}
                spellCheck={false}
                autoComplete="off"
                className={`${inputCls} mono`}
                value={envText}
                onChange={(e) => setEnvText(e.target.value)}
              />
            )}
          </Field>
        </>
      )}
      {data.kind === 'file' && (
        <div>
          <Button onClick={() => fileRef.current?.click()}>
            <Icon name="upload" /> {t('replaceFile')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                await mutate((v) =>
                  v.replaceFile(item.id, {
                    name: f.name,
                    mime: f.type,
                    mtime: f.lastModified,
                    data: streamChunks(f.stream()),
                  }),
                );
                onDone();
              } catch (err) {
                fail(err);
              }
            }}
          />
        </div>
      )}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" className="max-md:flex-1">
          {t('save')}
        </Button>
        <Button onClick={onDone} className="max-md:flex-1">
          {t('cancel')}
        </Button>
      </div>
      {gen && data.kind === 'credential' && (
        <GeneratorDialog
          onClose={() => setGen(false)}
          onUse={(p) => (upd({ password: p }), setGen(false))}
        />
      )}
    </form>
  );
}

function MetaEditor({ item }: { item: Item }) {
  const { mutate, session } = useApp();
  const folders = Object.values(session!.vault.index.folders).filter((f) => !f.deletedAt);
  const path = (id: Id) =>
    session!.vault
      .folderPath(id)
      .map((f) => f.name)
      .join(' / ');
  const [tags, setTags] = useState(item.tags.join(', '));
  return (
    <div className="grid gap-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-3">
      <Field label={t('tagsLabel')}>
        {(id) => (
          <Input
            id={id}
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            onBlur={() => {
              const next = [
                ...new Set(
                  tags
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean),
                ),
              ];
              if (next.join() !== item.tags.join())
                void mutate((v) => v.updateItem(item.id, { tags: next }));
            }}
          />
        )}
      </Field>
      <Field label={t('expiresAt')}>
        {(id) => (
          <Input
            id={id}
            type="date"
            value={fmtDay(item.expiresAt)}
            onChange={(e) =>
              void mutate((v) =>
                v.updateItem(item.id, {
                  expiresAt: e.target.value ? Date.parse(e.target.value) : undefined,
                }),
              )
            }
          />
        )}
      </Field>
      <Field label={t('moveTo')}>
        {(id) => (
          <select
            id={id}
            className={inputCls}
            value={item.folderId ?? ''}
            onChange={(e) =>
              void mutate((v) => v.updateItem(item.id, { folderId: e.target.value || null }))
            }
          >
            <option value="">{t('root')}</option>
            {folders
              .map((f) => [f.id, path(f.id)] as const)
              .sort((a, b) => a[1].localeCompare(b[1]))
              .map(([fid, p]) => (
                <option key={fid} value={fid}>
                  {p}
                </option>
              ))}
          </select>
        )}
      </Field>
    </div>
  );
}

const stagger = (i: number) => ({ '--i': i }) as CSSProperties;

export function ItemDetail({
  id,
  onBack,
  onExport,
}: {
  id: Id;
  onBack: () => void;
  onExport: () => void;
}) {
  const { session, mutate, confirm } = useApp();
  const [edit, setEdit] = useState(false);
  const [hist, setHist] = useState(false);
  const item = session!.vault.index.items[id];
  if (!item) return null;
  const d = item.data;
  const trashed = item.deletedAt !== undefined;

  const iconBtn = 'min-w-12 md:min-w-9';
  return (
    <article className="flex flex-col gap-5 px-4 pb-8 md:pt-4" aria-label={item.title}>
      <header className="-mx-2 flex items-center gap-1 pt-1 md:mx-0 md:pt-0">
        <Button
          variant="ghost"
          className={cx(iconBtn, 'lg:hidden')}
          aria-label={t('back')}
          onClick={onBack}
        >
          <Icon name="back" className="size-5" />
        </Button>
        <span className="flex-1" />
        <Button
          variant="ghost"
          className={iconBtn}
          aria-pressed={item.favorite}
          aria-label={t('favorite')}
          onClick={() => {
            haptic('light');
            void mutate((v) => v.updateItem(id, { favorite: !item.favorite }));
          }}
        >
          <Icon
            key={String(item.favorite)}
            name="star"
            className={cx(
              'size-5 md:size-4',
              item.favorite && 'animate-pop fill-current text-warn',
            )}
          />
        </Button>
        {!trashed && (
          <>
            <Button
              aria-label={t('history')}
              variant="ghost"
              className={iconBtn}
              onClick={() => setHist(true)}
            >
              <Icon name="history" className="size-5 md:size-4" />
              <span className="text-xs text-muted">{item.history.length}</span>
            </Button>
            <Button
              variant="ghost"
              className={iconBtn}
              aria-label={t('exportTitle')}
              onClick={onExport}
            >
              <Icon name="download" className="size-5 md:size-4" />
            </Button>
            <Button
              variant="ghost"
              className={iconBtn}
              aria-label={t('moveToTrash')}
              onClick={async () => {
                if (
                  await confirm({
                    title: t('moveToTrash'),
                    body: t('confirmDelete', { name: item.title }),
                    danger: true,
                  })
                ) {
                  await mutate((v) => v.trashItem(id));
                  onBack();
                }
              }}
            >
              <Icon name="trash" className="size-5 md:size-4" />
            </Button>
          </>
        )}
      </header>
      <div className="rise flex items-center gap-4">
        <ItemTile
          item={item}
          className="size-14 rounded-2xl transition-[scale,rotate] hover:scale-105 hover:rotate-3"
          iconClass="size-7"
        />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-2xl font-bold tracking-tight" data-testid="item-title">
            {item.title}
          </h2>
          <p className="text-sm text-muted">
            {t(`kind_${d.kind}`)} · {fmtDate(item.updatedAt)}
          </p>
        </div>
      </div>
      {!trashed && !edit && (
        <Button variant="secondary" className="self-start" onClick={() => setEdit(true)}>
          {t('edit')}
        </Button>
      )}
      {trashed && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => mutate((v) => v.restoreItem(id))}>
            <Icon name="restore" /> {t('restore')}
          </Button>
          <Button
            variant="danger"
            onClick={async () => {
              if (
                await confirm({
                  title: t('deleteForever'),
                  body: t('confirmPurge', { name: item.title }),
                  danger: true,
                })
              ) {
                await mutate((v) => v.purgeItem(id));
                onBack();
              }
            }}
          >
            {t('deleteForever')}
          </Button>
        </div>
      )}
      <div key={String(edit)} className="rise" style={stagger(1)}>
        {edit ? (
          <Editor item={item} onDone={() => setEdit(false)} />
        ) : (
          <>
            {d.kind === 'credential' && <CredentialView d={d} />}
            {d.kind === 'env' && <EnvView item={item} d={d} />}
            {d.kind === 'note' && <Markdown source={d.markdown} />}
            {d.kind === 'file' && <Preview item={item} />}
            {d.kind === 'wallet' && <WalletView d={d} />}
          </>
        )}
      </div>
      {!trashed && !edit && (
        <div className="rise" style={stagger(2)}>
          <MetaEditor key={item.updatedAt} item={item} />
        </div>
      )}
      <dl
        style={stagger(3)}
        className="rise grid grid-cols-2 gap-x-4 gap-y-1 px-1 text-xs text-muted sm:grid-cols-4"
      >
        <dt>{t('created')}</dt>
        <dd>{fmtDate(item.createdAt)}</dd>
        <dt>{t('updated')}</dt>
        <dd>{fmtDate(item.updatedAt)}</dd>
        <dt>{t('type')}</dt>
        <dd>{t(`kind_${d.kind}`)}</dd>
        {d.kind === 'file' && (
          <>
            <dt>{t('size')}</dt>
            <dd>{fmtSize(d.size)}</dd>
          </>
        )}
      </dl>
      {hist && <HistoryPanel item={item} onClose={() => setHist(false)} />}
    </article>
  );
}
