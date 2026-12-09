/** Detail/editor for one item, plus version history and diff. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  allTags,
  bareTitle,
  collect,
  diffLines,
  itemTags,
  parseEnv,
  parseTotp,
  serializeEnv,
  totp,
  type CredentialData,
  type CustomData,
  type CustomField,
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
import {
  CustomFields,
  FieldsEditor,
  GeneratorDialog,
  tidyCustom,
  tidyWallet,
  WalletFields,
} from './Dialogs.tsx';
import { Markdown, Preview } from './Preview.tsx';

export const KIND_ICON: Record<ItemKind, string> = {
  file: 'file',
  credential: 'key',
  note: 'note',
  env: 'env',
  wallet: 'wallet',
  custom: 'box',
};
/** Each item type has its own tint, used for its icon tile everywhere. */
export const KIND_TILE: Record<ItemKind, string> = {
  credential: 'bg-cyan-400/20 text-cyan-700 dark:text-cyan-300',
  env: 'bg-lime-400/20 text-lime-700 dark:text-lime-300',
  note: 'bg-violet-400/20 text-violet-700 dark:text-violet-300',
  file: 'bg-sky-400/20 text-sky-700 dark:text-sky-300',
  wallet: 'bg-amber-400/25 text-amber-700 dark:text-amber-300',
  custom: 'bg-pink-400/20 text-pink-700 dark:text-pink-300',
};

/** Stable hue per tag name, so "@Office" has the same colour everywhere. */
const hue = (s: string) =>
  [...s.toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/** Pill colours for a tag: a faint wash of its hue, text in that hue. */
export const tagStyle = (tg: string): CSSProperties => {
  const c = `hsl(${hue(tg)} 70% 55%)`;
  return {
    backgroundColor: `color-mix(in oklab, ${c} 16%, transparent)`,
    color: `color-mix(in oklab, ${c} 70%, var(--fg))`,
  };
};

/** Tags as removable pills. Type and press Enter (or a comma) to add one; the vault's other
 *  tags show below as one-tap suggestions. A leading @ or # is dropped. */
export function TagInput({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: string[];
  onChange: (tags: string[]) => void;
}) {
  const { session } = useApp();
  const [text, setText] = useState('');
  const has = (tg: string) => value.some((x) => x.toLowerCase() === tg.toLowerCase());
  const add = (raw: string) => {
    const tg = raw
      .trim()
      .replace(/^[@#]+/, '')
      .trim();
    setText('');
    if (tg && !has(tg)) onChange([...value, tg]);
  };
  const q = text
    .trim()
    .replace(/^[@#]+/, '')
    .toLowerCase();
  // existing tags are offered only once you start typing: a new item starts with none
  const ideas = q
    ? allTags(session!.vault.index)
        .filter((tg) => !has(tg) && tg.toLowerCase().includes(q))
        .slice(0, 8)
    : [];
  return (
    <div className="flex flex-col gap-2">
      <div
        className={cx(
          inputCls,
          'flex flex-wrap items-center gap-1.5 focus-within:border-brand focus-within:ring-4 focus-within:ring-brand/20',
        )}
      >
        {value.map((tg) => (
          <span
            key={tg}
            className="animate-pop flex items-center rounded-md py-0.5 pl-2 text-sm font-medium md:text-xs"
            style={tagStyle(tg)}
          >
            {tg}
            <button
              type="button"
              aria-label={`${t('delete')} ${tg}`}
              className="grid size-6 place-items-center opacity-70 hover:opacity-100 md:size-5"
              onClick={() => onChange(value.filter((x) => x !== tg))}
            >
              <Icon name="x" className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={text}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={value.length ? '' : t('addTag')}
          className="min-w-28 flex-1 bg-transparent outline-none"
          onChange={(e) =>
            /,/.test(e.target.value)
              ? add(e.target.value.replace(/,/g, ''))
              : setText(e.target.value)
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim()) {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)}
        />
      </div>
      {ideas.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {ideas.map((tg) => (
            <button
              key={tg}
              type="button"
              className="pressable rounded-md px-2 py-0.5 text-sm font-medium opacity-70 hover:opacity-100 md:text-xs"
              style={tagStyle(tg)}
              onClick={() => add(tg)}
            >
              + {tg}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** An item's tags and title `@mentions` as small coloured pills. */
export function TagChips({
  item,
  max = 9,
  className,
}: {
  item: Item;
  max?: number;
  className?: string;
}) {
  const tags = itemTags(item);
  if (!tags.length) return null;
  return (
    <span className={cx('flex min-w-0 shrink-0 items-center gap-1', className)}>
      {tags.slice(0, max).map((tg) => (
        <span
          key={tg}
          className="truncate rounded-full px-2 py-px font-display text-[11px] leading-4 font-medium"
          style={tagStyle(tg)}
        >
          {tg}
        </span>
      ))}
      {tags.length > max && <span className="text-[11px] text-muted">+{tags.length - max}</span>}
    </span>
  );
}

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

function FieldRows({ fields }: { fields: CustomField[] }) {
  return fields.map((f, i) => (
    <Row key={i} label={f.name}>
      {f.hidden ? (
        <Secret value={f.value} label={f.name} />
      ) : (
        <div className="flex items-center gap-1">
          <span className="min-w-0 flex-1 break-all whitespace-pre-wrap">{f.value}</span>
          {f.value && <CopyButton value={f.value} label={f.name} />}
        </div>
      )}
    </Row>
  ));
}

function CustomView({ d }: { d: CustomData }) {
  return (
    <div className="flex flex-col gap-4">
      {d.fields.length > 0 && (
        <Card>
          <FieldRows fields={d.fields} />
        </Card>
      )}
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
        <FieldRows fields={d.fields} />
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
    case 'custom':
      return [`type: ${d.type}`, ...d.fields.map((f) => `${f.name}: ${f.value}`), '', d.notes].join(
        '\n',
      );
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
  const [title, setTitle] = useState(bareTitle(item.title));
  const [tags, setTags] = useState(() => itemTags(item));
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
            : data.kind === 'custom'
              ? tidyCustom(data)
              : data;
      // An @word typed into the name becomes a tag.
      await mutate((v) =>
        v.updateItem(item.id, {
          title: bareTitle(title),
          tags: itemTags({ title, tags }),
          data: final,
        }),
      );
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
      <Field label={t('tags')}>
        {(id) => <TagInput id={id} value={tags} onChange={setTags} />}
      </Field>
      {data.kind === 'wallet' && <WalletFields d={data} onChange={upd} />}
      {data.kind === 'custom' && <CustomFields d={data} onChange={upd} />}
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
          <FieldsEditor fields={data.fields} onChange={(fields) => upd({ fields })} />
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
  const bare = bareTitle(item.title);
  return (
    <div className="grid gap-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label={t('tags')}>
          {(id) => (
            <TagInput
              id={id}
              value={itemTags(item)}
              onChange={(next) =>
                void mutate((v) =>
                  v.updateItem(item.id, {
                    tags: next,
                    ...(bare !== item.title && { title: bare }),
                  }),
                )
              }
            />
          )}
        </Field>
      </div>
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
            {bareTitle(item.title)}
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <span>
              {d.kind === 'custom' && d.type ? d.type : t(`kind_${d.kind}`)} ·{' '}
              {fmtDate(item.updatedAt)}
            </span>
            <TagChips item={item} />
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
            {d.kind === 'custom' && <CustomView d={d} />}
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
