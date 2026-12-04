/** Modal flows: verify backup, export, import, settings, new items, generator, other-manager import. */
import { useState } from 'react';
import {
  DEFAULT_GENERATOR,
  exportVault,
  generateKeyfile,
  generatePassword,
  importAsNewVault,
  importBitwarden,
  importCsv,
  KDF_PRESETS,
  mergeInto,
  openExport,
  parseEnv,
  replaceContent,
  verifyVault,
  type ConflictPolicy,
  type GeneratorOptions,
  type Id,
  type ImportPreview,
  type ItemKind,
  type KdfPreset,
  type Settings,
  type Vault,
  type VerifyReport,
} from '@vault/core';
import { languages, setLanguage, t } from '../i18n.ts';
import { workerKdf } from '../kdf.ts';
import { stamp, type PickedFile } from '../platform.ts';
import { errorText, useApp } from '../state.tsx';
import {
  Button,
  Checkbox,
  Field,
  Icon,
  Input,
  Modal,
  SecretInput,
  Spinner,
  fmtSize,
  inputCls,
} from '../ui.tsx';
import { NewPasswordForm, RecoveryKeyView, useThrottle } from './Start.tsx';

// ------------------------------------------------------------------ verify

export function VerifyDialog({ onClose }: { onClose: () => void }) {
  const { platform } = useApp();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [pw, setPw] = useState('');
  const [kf, setKf] = useState<Uint8Array | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [report, setReport] = useState<VerifyReport | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const run = async () => {
    if (!file) return;
    setErr(null);
    setReport(null);
    setProgress([0, 0]);
    try {
      setReport(
        await verifyVault(
          file.source,
          { password: pw, keyfile: kf },
          { deep: true, kdfFn: workerKdf, onProgress: (d, n) => setProgress([d, n]) },
        ),
      );
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setProgress(null);
      setPw('');
    }
  };

  return (
    <Modal title={t('verifyTitle')} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-slate-500">{t('verifyIntro')}</p>
        <div className="flex items-center gap-2">
          <Button onClick={async () => setFile(await platform.pickFile(['vault']))}>
            {t('pickBackup')}
          </Button>
          <span className="truncate text-sm">{file?.name}</span>
        </div>
        <Field label={t('password')}>
          {(id) => <SecretInput id={id} value={pw} onChange={setPw} />}
        </Field>
        <Button
          variant="ghost"
          className="self-start"
          onClick={async () => {
            const f = await platform.pickFile();
            if (f) setKf(await f.source.read(0, f.source.size));
          }}
        >
          {t('chooseKeyfile')} {kf ? '✓' : ''}
        </Button>
        <Button variant="primary" disabled={!file || !pw || !!progress} onClick={run}>
          {progress ? (
            <Spinner label={t('verifying', { done: progress[0], total: progress[1] })} />
          ) : (
            t('verifyTitle')
          )}
        </Button>
        {err && (
          <div role="alert" className="text-sm text-danger">
            {err}
          </div>
        )}
        {report && (
          <div role="status" data-testid="verify-report">
            <p className={`mb-2 font-semibold ${report.ok ? 'text-ok' : 'text-danger'}`}>
              {report.ok
                ? t('verifyPass', {
                    items: report.items,
                    folders: report.folders,
                    size: fmtSize(report.bytes),
                  })
                : t('verifyFail')}
            </p>
            <ul className="text-sm">
              {report.steps.map((s, i) => (
                <li key={i} className="flex gap-2">
                  <span className={s.ok ? 'text-ok' : 'text-danger'}>{s.ok ? 'PASS' : 'FAIL'}</span>
                  <span>
                    {s.step}
                    {s.detail ? ` — ${s.detail}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ export

export function ExportDialog({
  onClose,
  folderId,
  itemId,
}: {
  onClose: () => void;
  folderId?: Id | null;
  itemId?: Id | null;
}) {
  const { platform, session, mutate, save, toast, fail } = useApp();
  const [scope, setScope] = useState<'all' | 'folder' | 'item'>('all');
  const [useKf, setUseKf] = useState(false);
  const [withRk, setWithRk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rk, setRk] = useState<string | null>(null);
  if (!session) return null;
  const vault = session.vault;

  const run = async (password: string) => {
    setBusy(true);
    try {
      let keyfile: Uint8Array | null = null;
      if (useKf) {
        keyfile = generateKeyfile();
        const kf = keyfile;
        if (
          !(await platform.saveAs(
            `export-${stamp()}.keyfile`,
            async (s) => (await s.write(kf), await s.close()),
          ))
        )
          return;
      }
      let recovery: string | null = null;
      const name = await platform.saveAs(
        `export-${stamp()}.vault`,
        async (sink) => {
          const r = await exportVault(vault, sink, {
            password,
            keyfile,
            withRecovery: withRk,
            kdfFn: workerKdf,
            staging: await session.loc.staging(),
            scope:
              scope === 'folder' && folderId
                ? { folderIds: [folderId] }
                : scope === 'item' && itemId
                  ? { itemIds: [itemId] }
                  : undefined,
          });
          recovery = r.recoveryKey;
        },
        async (src) => {
          const pre = await openExport(src, { password, keyfile }, { kdfFn: workerKdf });
          await pre.vault.close();
          if (!pre.hashOk) throw new Error('export verification failed');
        },
      );
      keyfile?.fill(0);
      if (!name) return;
      toast(t('exported', { name }), 'success');
      if (scope === 'all') {
        await mutate(() => {});
        if (session.loc.inPlace) await save();
      }
      if (recovery) setRk(recovery);
      else onClose();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('exportTitle')} onClose={onClose}>
      {rk ? (
        <div className="flex flex-col gap-3">
          <RecoveryKeyView rk={rk} vaultName={`${vault.index.name} export`} />
          <Button variant="primary" onClick={onClose}>
            {t('done')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-slate-500">{t('exportIntro')}</p>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 font-medium">{t('scope')}</legend>
            {(
              [
                ['all', t('scopeAll'), true],
                ['folder', t('scopeFolder'), !!folderId],
                ['item', t('scopeItem'), !!itemId],
              ] as const
            ).map(([v, label, enabled]) => (
              <label key={v} className={enabled ? '' : 'opacity-40'}>
                <input
                  type="radio"
                  name="scope"
                  disabled={!enabled}
                  checked={scope === v}
                  onChange={() => setScope(v)}
                />{' '}
                {label}
              </label>
            ))}
          </fieldset>
          <Checkbox checked={useKf} onChange={setUseKf}>
            {t('exportKeyfile')}
          </Checkbox>
          <Checkbox checked={withRk} onChange={setWithRk}>
            {t('exportRecovery')}
          </Checkbox>
          <h3 className="text-sm font-medium">{t('exportPassword')}</h3>
          <NewPasswordForm
            submitLabel={busy ? t('exporting') : t('exportTitle')}
            allowOverride={false}
            busy={busy}
            onSubmit={(pw) => run(pw)}
          />
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ import

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { platform, session, locked, open, unlocked, mutate, save, toast, fail, confirm } =
    useApp();
  const canMerge = !!session && !locked;
  const [file, setFile] = useState<PickedFile | null>(null);
  const [pw, setPw] = useState('');
  const [kf, setKf] = useState<Uint8Array | null>(null);
  const [pre, setPre] = useState<ImportPreview | null>(null);
  const [mode, setMode] = useState<'new' | 'merge' | 'replace'>(canMerge ? 'merge' : 'new');
  const [policy, setPolicy] = useState<ConflictPolicy>('keep-both');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rk, setRk] = useState<string | null>(null);
  const th = useThrottle(`import:${file?.name ?? ''}`);

  const close = () => {
    void pre?.vault.close();
    onClose();
  };

  const unlockExport = async () => {
    if (!file || th.wait) return;
    setBusy(true);
    setErr(null);
    try {
      setPre(await openExport(file.source, { password: pw, keyfile: kf }, { kdfFn: workerKdf }));
      th.ok();
    } catch (e) {
      th.failed();
      setErr(errorText(e));
    } finally {
      setPw('');
      setBusy(false);
    }
  };

  const runMerge = async () => {
    if (!pre || !session) return;
    setBusy(true);
    try {
      if (mode === 'replace') {
        const ok = await confirm({
          title: t('modeReplace'),
          body: t('replaceBackup'),
          danger: true,
          typeToConfirm: session.vault.index.name,
        });
        if (!ok) return;
        const suffix = `.pre-replace-${stamp()}.vault`;
        if (session.loc.writeBeside) await session.loc.writeBeside(suffix, session.vault);
        else if (
          !(await platform.saveAs(
            `${session.vault.index.name}${suffix}`,
            async (s) => void (await session.vault.writeTo(s), await s.close()),
          ))
        )
          return;
      }
      const r = await mutate((v) =>
        mode === 'replace' ? replaceContent(v, pre.vault) : mergeInto(v, pre.vault, policy),
      );
      if (session.loc.inPlace) await save();
      toast(t('imported', { ...r }), 'success');
      close();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const runNew = async (password: string, allowWeak: boolean) => {
    if (!pre) return;
    setBusy(true);
    try {
      const loc = await platform.createLocation(`${pre.vault.index.name}.vault`);
      if (!loc) return;
      if (session) await session.vault.close();
      const { vault, recoveryKey } = await importAsNewVault(pre.vault, {
        password,
        allowWeak,
        kdf: KDF_PRESETS.standard,
        kdfFn: workerKdf,
        staging: await loc.staging(),
      });
      await loc.save(vault, {});
      open({ vault, loc });
      setRk(recoveryKey);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  if (rk)
    return (
      <Modal title={t('importTitle')} onClose={() => (unlocked(), close())}>
        <RecoveryKeyView rk={rk} vaultName={pre?.vault.index.name ?? ''} />
        <Button variant="primary" className="mt-3 w-full" onClick={() => (unlocked(), close())}>
          {t('done')}
        </Button>
      </Modal>
    );

  return (
    <Modal title={t('importTitle')} onClose={close}>
      <div className="flex flex-col gap-3">
        {!pre && (
          <>
            <div className="flex items-center gap-2">
              <Button onClick={async () => setFile(await platform.pickFile(['vault']))}>
                {t('pickExport')}
              </Button>
              <span className="truncate text-sm">{file?.name}</span>
            </div>
            <Field label={t('exportPassword')}>
              {(id) => <SecretInput id={id} value={pw} onChange={setPw} />}
            </Field>
            <Button
              variant="ghost"
              className="self-start"
              onClick={async () => {
                const f = await platform.pickFile();
                if (f) setKf(await f.source.read(0, f.source.size));
              }}
            >
              {t('chooseKeyfile')} {kf ? '✓' : ''}
            </Button>
            {err && (
              <div role="alert" className="text-sm text-danger">
                {err}
              </div>
            )}
            {th.wait > 0 && (
              <div className="text-sm text-warn">{t('waitBeforeRetry', { s: th.wait })}</div>
            )}
            <Button
              variant="primary"
              disabled={!file || !pw || busy || th.wait > 0}
              onClick={unlockExport}
            >
              {busy ? <Spinner label={t('unlocking')} /> : t('unlock')}
            </Button>
          </>
        )}
        {pre && (
          <>
            <div role="status" className="rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">
              <div data-testid="import-summary">
                {t('importSummary', {
                  items: pre.items,
                  folders: pre.folders,
                  size: fmtSize(pre.totalSize),
                  date: pre.manifest ? new Date(pre.manifest.exportedAt).toLocaleString() : '?',
                })}
              </div>
              <div className={pre.hashOk ? 'text-ok' : 'font-semibold text-danger'}>
                {pre.hashOk ? t('hashOk') : t('hashBad')}
              </div>
            </div>
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1 font-medium">{t('importMode')}</legend>
              {(['merge', 'replace', 'new'] as const).map((m) => (
                <label key={m} className={m !== 'new' && !canMerge ? 'opacity-40' : ''}>
                  <input
                    type="radio"
                    name="mode"
                    disabled={m !== 'new' && !canMerge}
                    checked={mode === m}
                    onChange={() => setMode(m)}
                  />{' '}
                  {t(m === 'new' ? 'modeNew' : m === 'merge' ? 'modeMerge' : 'modeReplace')}
                </label>
              ))}
            </fieldset>
            {mode === 'merge' && (
              <fieldset className="flex flex-col gap-1 text-sm">
                <legend className="mb-1 font-medium">{t('conflict')}</legend>
                {(
                  [
                    ['keep-both', t('keepBoth')],
                    ['keep-newer', t('keepNewer')],
                    ['skip', t('skip')],
                  ] as const
                ).map(([p, label]) => (
                  <label key={p}>
                    <input
                      type="radio"
                      name="policy"
                      checked={policy === p}
                      onChange={() => setPolicy(p)}
                    />{' '}
                    {label}
                  </label>
                ))}
              </fieldset>
            )}
            {mode === 'new' ? (
              <NewPasswordForm
                submitLabel={busy ? t('importing') : t('modeNew')}
                busy={busy}
                onSubmit={runNew}
              />
            ) : (
              <Button
                variant={mode === 'replace' ? 'danger' : 'primary'}
                disabled={busy || !pre.hashOk}
                onClick={runMerge}
              >
                {busy ? (
                  <Spinner label={t('importing')} />
                ) : (
                  t(mode === 'merge' ? 'modeMerge' : 'modeReplace')
                )}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ settings

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { platform, session, mutate, save, prefs, setPrefs, toast, fail, confirm } = useApp();
  const [section, setSection] = useState<'general' | 'security' | 'data'>('general');
  const [curPw, setCurPw] = useState('');
  const [rk, setRk] = useState<string | null>(null);
  const [kdf, setKdf] = useState<KdfPreset>('strong');
  const [busy, setBusy] = useState(false);
  const [bio, setBio] = useState<boolean | null>(null);
  const [lang, setLang] = useState('en');
  if (!session) return null;
  const v = session.vault;
  const s = v.index.settings;
  const set = (p: Partial<Settings>) => mutate((x) => x.setSettings(p));
  const num = (k: keyof Settings, label: string, min: number, max: number) => (
    <Field label={label}>
      {(id) => (
        <Input
          id={id}
          type="number"
          min={min}
          max={max}
          value={String(s[k])}
          onChange={(e) =>
            set({ [k]: Math.min(max, Math.max(min, Number(e.target.value) || min)) })
          }
        />
      )}
    </Field>
  );
  const checkCurrent = async () => {
    if (await v.checkCredentials({ password: curPw })) return true;
    toast(t('err_WRONG_PASSWORD'), 'error');
    return false;
  };
  if (bio === null && platform.biometric) {
    void platform.biometric.enabled(v.vaultId).then(setBio, () => setBio(false));
  }

  return (
    <Modal title={t('settingsTitle')} onClose={onClose} wide>
      <div className="mb-4 flex gap-1" role="tablist">
        {(['general', 'security', 'data'] as const).map((x) => (
          <Button
            key={x}
            role="tab"
            aria-selected={section === x}
            variant={section === x ? 'primary' : 'ghost'}
            onClick={() => setSection(x)}
          >
            {x === 'general' ? t('settingsTitle') : x === 'security' ? t('password') : t('compact')}
          </Button>
        ))}
      </div>
      {section === 'general' && (
        <div className="grid gap-3 sm:grid-cols-2">
          {num('autoLockMinutes', t('autoLock'), 0, 240)}
          {num('clipboardSeconds', t('clipboardSeconds'), 5, 600)}
          {num('maxVersions', t('maxVersions'), 1, 500)}
          {num('trashDays', t('trashDays'), 1, 3650)}
          <Checkbox checked={s.lockOnBlur} onChange={(b) => set({ lockOnBlur: b })}>
            {t('lockOnBlur')}
          </Checkbox>
          <Checkbox checked={s.searchValues} onChange={(b) => set({ searchValues: b })}>
            {t('searchValues')}
          </Checkbox>
          <Checkbox checked={prefs.autoSave} onChange={(b) => setPrefs({ autoSave: b })}>
            {t('autoSave')}
          </Checkbox>
          <Field label={t('theme')}>
            {(id) => (
              <select
                id={id}
                className={inputCls}
                value={prefs.theme}
                onChange={(e) => setPrefs({ theme: e.target.value as 'system' })}
              >
                <option value="system">{t('themeSystem')}</option>
                <option value="light">{t('themeLight')}</option>
                <option value="dark">{t('themeDark')}</option>
              </select>
            )}
          </Field>
          <Field label={t('language')}>
            {(id) => (
              <select
                id={id}
                className={inputCls}
                value={lang}
                onChange={(e) => (
                  setLanguage(e.target.value),
                  setLang(e.target.value),
                  void mutate(() => {})
                )}
              >
                {languages.map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            )}
          </Field>
          <p className="text-xs text-slate-500 sm:col-span-2">{t('shortcuts')}</p>
        </div>
      )}
      {section === 'security' && (
        <div className="flex flex-col gap-4">
          {rk ? (
            <>
              <RecoveryKeyView rk={rk} vaultName={v.index.name} />
              <Button variant="primary" onClick={() => setRk(null)}>
                {t('done')}
              </Button>
            </>
          ) : (
            <>
              <Field label={t('currentPassword')}>
                {(id) => <SecretInput id={id} value={curPw} onChange={setCurPw} />}
              </Field>
              <details className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                <summary className="cursor-pointer font-medium">{t('changePassword')}</summary>
                <div className="mt-3">
                  {v.keyfileRequired && (
                    <p role="note" className="mb-2 text-sm text-warn">
                      {t('keyfileDropped')}
                    </p>
                  )}
                  <NewPasswordForm
                    submitLabel={t('changePassword')}
                    busy={busy}
                    onSubmit={async (pw, weak) => {
                      setBusy(true);
                      try {
                        if (!(await checkCurrent())) return;
                        await mutate((x) =>
                          x.changePassword(pw, { allowWeak: weak, keyfile: null }),
                        );
                        await save();
                        toast(t('passwordChanged'), 'success');
                        setCurPw('');
                      } catch (e) {
                        fail(e);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  />
                </div>
              </details>
              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('upgradeKdf')}>
                  {(id) => (
                    <select
                      id={id}
                      className={inputCls}
                      value={kdf}
                      onChange={(e) => setKdf(e.target.value as KdfPreset)}
                    >
                      {(Object.keys(KDF_PRESETS) as KdfPreset[]).map((k) => (
                        <option key={k} value={k}>
                          {t(`kdf_${k}`)}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Button
                  disabled={!curPw || busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await mutate((x) => x.upgradeKdf(curPw, KDF_PRESETS[kdf]));
                      await save();
                      toast(t('upgradeKdfDone'), 'success');
                    } catch (e) {
                      fail(e);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t('upgradeKdf')}
                </Button>
              </div>
              <Button
                disabled={!curPw}
                onClick={async () => {
                  if (!(await checkCurrent())) return;
                  if (
                    !(await confirm({
                      title: t('regenRecovery'),
                      body: t('regenRecoveryWarn'),
                      danger: true,
                    }))
                  )
                    return;
                  setRk(await mutate((x) => x.regenerateRecoveryKey()));
                  await save();
                }}
              >
                {t('regenRecovery')}
              </Button>
              {platform.biometric && bio !== null && (
                <Checkbox
                  checked={bio}
                  onChange={async (on) => {
                    try {
                      if (on) {
                        const k = v.exportVaultKey();
                        await platform.biometric!.store(v.vaultId, k);
                        k.fill(0);
                      } else await platform.biometric!.remove(v.vaultId);
                      setBio(on);
                    } catch (e) {
                      fail(e);
                    }
                  }}
                >
                  {t('enableBiometric')}
                  <div className="text-xs text-slate-500">{t('biometricHelp')}</div>
                </Checkbox>
              )}
            </>
          )}
        </div>
      )}
      {section === 'data' && (
        <div className="flex flex-col gap-4">
          <div>
            <p className="mb-2 text-sm">
              {t('compactHelp', { size: fmtSize(v.stats().orphanBytes) })}
            </p>
            <Button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                if (await save({ compact: true })) toast(t('compacted'), 'success');
                setBusy(false);
              }}
            >
              {t('compact')}
            </Button>
          </div>
          <ImportOther />
          {platform.browserStore && <BrowserStoreToggle />}
        </div>
      )}
    </Modal>
  );
}

function BrowserStoreToggle() {
  const { platform } = useApp();
  const [on, setOn] = useState<boolean | null>(null);
  if (on === null) void platform.browserStore!.enabled().then(setOn);
  return (
    <Checkbox
      checked={!!on}
      onChange={async (b) => {
        await platform.browserStore!.setEnabled(b);
        setOn(b);
      }}
    >
      {t('persistBrowser')}
      <div className="text-xs font-semibold text-danger">{t('persistBrowserWarn')}</div>
    </Checkbox>
  );
}

function ImportOther() {
  const { platform, mutate, toast, fail } = useApp();
  return (
    <div>
      <h3 className="font-medium">{t('importOther')}</h3>
      <p className="mb-2 text-xs text-slate-500">{t('importOtherHelp')}</p>
      <Button
        onClick={async () => {
          try {
            const f = await platform.pickFile(['json', 'csv']);
            if (!f) return;
            const bytes = await f.source.read(0, f.source.size);
            const text = new TextDecoder().decode(bytes);
            bytes.fill(0);
            const entries = f.name.toLowerCase().endsWith('.json')
              ? importBitwarden(text)
              : importCsv(text);
            await mutate((v) => {
              for (const e of entries) {
                let parent: Id | null = null;
                for (const name of e.folder) {
                  const hit = Object.values(v.index.folders).find(
                    (x) => x.parentId === parent && x.name === name && !x.deletedAt,
                  );
                  parent = (hit ?? v.createFolder(name, parent)).id;
                }
                v.addItem({ title: e.title, folderId: parent, favorite: e.favorite, data: e.data });
              }
            });
            toast(t('importedN', { n: entries.length }), 'success');
          } catch (e) {
            fail(e);
          }
        }}
      >
        <Icon name="upload" /> {t('importOther')}
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ new item

export function NewItemDialog({
  kind,
  folderId,
  onClose,
  onCreated,
}: {
  kind: Exclude<ItemKind, 'file'>;
  folderId: Id | null;
  onClose: () => void;
  onCreated: (id: Id) => void;
}) {
  const { platform, mutate, fail } = useApp();
  const [title, setTitle] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [md, setMd] = useState('');
  const [project, setProject] = useState('');
  const [env, setEnv] = useState('dev');
  const [envText, setEnvText] = useState('');
  const [gen, setGen] = useState(false);

  const create = async () => {
    try {
      const it = await mutate((v: Vault) =>
        v.addItem({
          title: title || (kind === 'env' ? `${project || 'project'} ${env}` : 'Untitled'),
          folderId,
          data:
            kind === 'credential'
              ? { kind, username, password, url, notes: '', totp: '', fields: [] }
              : kind === 'note'
                ? { kind, markdown: md }
                : {
                    kind,
                    project: project || 'project',
                    environment: env,
                    vars: parseEnv(envText),
                  },
        }),
      );
      setPassword('');
      setEnvText('');
      onCreated(it.id);
      onClose();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <Modal
      title={
        kind === 'credential' ? t('newCredential') : kind === 'note' ? t('newNote') : t('newEnv')
      }
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        {kind !== 'env' && (
          <Field label={t('title')}>
            {(id) => <Input id={id} value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
        )}
        {kind === 'credential' && (
          <>
            <Field label={t('username')}>
              {(id) => (
                <Input
                  id={id}
                  autoComplete="off"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              )}
            </Field>
            <Field label={t('password')}>
              {(id) => <SecretInput id={id} value={password} onChange={setPassword} />}
            </Field>
            <Button variant="ghost" className="self-start" onClick={() => setGen(true)}>
              {t('generator')}
            </Button>
            <Field label={t('url')}>
              {(id) => <Input id={id} value={url} onChange={(e) => setUrl(e.target.value)} />}
            </Field>
          </>
        )}
        {kind === 'note' && (
          <Field label={t('markdown')}>
            {(id) => (
              <textarea
                id={id}
                rows={10}
                className={`${inputCls} mono`}
                value={md}
                onChange={(e) => setMd(e.target.value)}
              />
            )}
          </Field>
        )}
        {kind === 'env' && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('project')}>
                {(id) => (
                  <Input id={id} value={project} onChange={(e) => setProject(e.target.value)} />
                )}
              </Field>
              <Field label={t('environment')}>
                {(id) => (
                  <Input id={id} list="envs" value={env} onChange={(e) => setEnv(e.target.value)} />
                )}
              </Field>
              <datalist id="envs">
                <option value="dev" />
                <option value="staging" />
                <option value="prod" />
              </datalist>
            </div>
            <Field label={t('pasteEnv')} hint={`${parseEnv(envText).length} ${t('key')}s`}>
              {(id) => (
                <textarea
                  id={id}
                  rows={8}
                  spellCheck={false}
                  autoComplete="off"
                  className={`${inputCls} mono`}
                  placeholder="KEY=value"
                  value={envText}
                  onChange={(e) => setEnvText(e.target.value)}
                />
              )}
            </Field>
            <Button
              className="self-start"
              onClick={async () => {
                const f = await platform.pickFile();
                if (f) setEnvText(new TextDecoder().decode(await f.source.read(0, f.source.size)));
              }}
            >
              {t('importEnvFile')}
            </Button>
          </>
        )}
        <Button type="submit" variant="primary">
          {t('save')}
        </Button>
      </form>
      {gen && (
        <GeneratorDialog
          onClose={() => setGen(false)}
          onUse={(p) => (setPassword(p), setGen(false))}
        />
      )}
    </Modal>
  );
}

export function GeneratorDialog({
  onClose,
  onUse,
}: {
  onClose: () => void;
  onUse?: (pw: string) => void;
}) {
  const { copySecret } = useApp();
  const [o, setO] = useState<GeneratorOptions>(DEFAULT_GENERATOR);
  const [pw, setPw] = useState(() => generatePassword(DEFAULT_GENERATOR));
  const upd = (p: Partial<GeneratorOptions>) => {
    const n = { ...o, ...p };
    if (!n.lower && !n.upper && !n.digits && !n.symbols) return;
    setO(n);
    setPw(generatePassword(n));
  };
  return (
    <Modal title={t('generator')} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <output
          data-testid="generated"
          className="mono rounded-lg bg-slate-100 p-3 break-all dark:bg-slate-800"
        >
          {pw}
        </output>
        <Field label={`${t('length')}: ${o.length}`}>
          {(id) => (
            <input
              id={id}
              type="range"
              min={8}
              max={128}
              value={o.length}
              onChange={(e) => upd({ length: Number(e.target.value) })}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-2">
          {(['lower', 'upper', 'digits', 'symbols', 'avoidAmbiguous'] as const).map((k) => (
            <Checkbox key={k} checked={o[k]} onChange={(b) => upd({ [k]: b })}>
              {t(k)}
            </Checkbox>
          ))}
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setPw(generatePassword(o))}>{t('generate')}</Button>
          <Button onClick={() => copySecret(pw)}>{t('copy')}</Button>
          {onUse && (
            <Button variant="primary" onClick={() => onUse(pw)}>
              {t('use')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
