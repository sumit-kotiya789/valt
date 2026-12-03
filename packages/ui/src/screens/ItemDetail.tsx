/** Detail/editor for one item, plus version history and diff. */
import { useEffect, useRef, useState } from 'react';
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
  type Version,
} from '@vault/core';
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
  inputCls,
} from '../ui.tsx';
import { GeneratorDialog } from './Dialogs.tsx';
import { Markdown, Preview } from './Preview.tsx';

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
  const { copySecret } = useApp();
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
        aria-label={`${shown ? t('hide') : t('reveal')} ${label}`}
        onClick={() => setShown(!shown)}
      >
        <Icon name={shown ? 'eyeOff' : 'eye'} />
      </Button>
      <Button
        variant="ghost"
        aria-label={`${t('copy')} ${label}`}
        onClick={() => copySecret(value)}
      >
        <Icon name="copy" />
      </Button>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] items-center gap-2 border-b border-slate-100 py-2 text-sm dark:border-slate-800">
      <div className="text-slate-500">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Totp({ secret }: { secret: string }) {
  const [code, setCode] = useState<{ code: string; remaining: number } | null>(null);
  const { copySecret } = useApp();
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
      <span className="text-xs text-slate-500">{code.remaining}s</span>
      <Button
        variant="ghost"
        aria-label={`${t('copy')} ${t('totpCode')}`}
        onClick={() => copySecret(code.code)}
      >
        <Icon name="copy" />
      </Button>
    </div>
  );
}

function CredentialView({ d }: { d: CredentialData }) {
  const { copySecret } = useApp();
  return (
    <div>
      <Row label={t('username')}>
        <div className="flex items-center gap-1">
          <span className="truncate">{d.username}</span>
          {d.username && (
            <Button
              variant="ghost"
              aria-label={`${t('copy')} ${t('username')}`}
              onClick={() => copySecret(d.username)}
            >
              <Icon name="copy" />
            </Button>
          )}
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
      {d.notes && (
        <div className="py-3 text-sm whitespace-pre-wrap">
          <div className="mb-1 text-slate-500">{t('notes')}</div>
          {d.notes}
        </div>
      )}
    </div>
  );
}

function EnvView({ item, d }: { item: Item; d: EnvData }) {
  const { copySecret, platform, confirm, fail } = useApp();
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-2">
        <span className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">
          {t('project')}: {d.project}
        </span>
        <span className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">
          {t('environment')}: {d.environment}
        </span>
        <Button className="ml-auto" onClick={() => copySecret(serializeEnv(d.vars))}>
          <Icon name="copy" /> {t('copyAsEnv')}
        </Button>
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
      <table className="w-full text-sm" data-testid="env-table">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-1 font-normal">{t('key')}</th>
            <th className="py-1 font-normal">{t('value')}</th>
          </tr>
        </thead>
        <tbody>
          {d.vars.map((v, i) => (
            <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
              <td className="mono py-1 pr-2 align-top break-all" title={v.comment}>
                {v.key}
              </td>
              <td className="py-1">
                <Secret value={v.value} label={v.key} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
      {!item.history.length && <p className="text-sm text-slate-500">{t('noHistory')}</p>}
      <ul className="flex flex-col gap-1">
        {item.history.map((v) => (
          <li
            key={v.at}
            className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-1 text-sm dark:border-slate-800"
          >
            <span>{fmtDate(v.at)}</span>
            <span className="text-slate-500">{v.title}</span>
            {v.note && <span className="text-xs text-slate-400">({v.note})</span>}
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
          className="mono mt-3 max-h-96 overflow-auto rounded bg-slate-50 p-2 text-xs dark:bg-slate-900"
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
      const final = data.kind === 'env' ? { ...data, vars: parseEnv(envText) } : data;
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
      <Field label={t('title')}>
        {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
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
              <div key={i} className="flex items-center gap-2">
                <Input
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
        <Button type="submit" variant="primary">
          {t('save')}
        </Button>
        <Button onClick={onDone}>{t('cancel')}</Button>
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
    <div className="grid gap-3 border-t border-slate-200 pt-3 sm:grid-cols-3 dark:border-slate-800">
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

  return (
    <article className="flex flex-col gap-4 p-4" aria-label={item.title}>
      <header className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" className="lg:hidden" aria-label={t('back')} onClick={onBack}>
          <Icon name="back" />
        </Button>
        <h2 className="min-w-0 flex-1 truncate text-xl font-semibold" data-testid="item-title">
          {item.title}
        </h2>
        <Button
          variant="ghost"
          aria-pressed={item.favorite}
          aria-label={t('favorite')}
          onClick={() => mutate((v) => v.updateItem(id, { favorite: !item.favorite }))}
        >
          <Icon name="star" className={item.favorite ? 'fill-current text-warn' : ''} />
        </Button>
        {!trashed && (
          <>
            <Button onClick={() => setEdit(!edit)}>{t('edit')}</Button>
            <Button aria-label={t('history')} onClick={() => setHist(true)}>
              <Icon name="history" /> {item.history.length}
            </Button>
            <Button variant="ghost" aria-label={t('exportTitle')} onClick={onExport}>
              <Icon name="download" />
            </Button>
            <Button
              variant="ghost"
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
              <Icon name="trash" />
            </Button>
          </>
        )}
        {trashed && (
          <>
            <Button onClick={() => mutate((v) => v.restoreItem(id))}>{t('restore')}</Button>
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
          </>
        )}
      </header>
      {edit ? (
        <Editor item={item} onDone={() => setEdit(false)} />
      ) : (
        <>
          {d.kind === 'credential' && <CredentialView d={d} />}
          {d.kind === 'env' && <EnvView item={item} d={d} />}
          {d.kind === 'note' && <Markdown source={d.markdown} />}
          {d.kind === 'file' && <Preview item={item} />}
        </>
      )}
      {!trashed && !edit && <MetaEditor key={item.updatedAt} item={item} />}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-500 sm:grid-cols-4">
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
