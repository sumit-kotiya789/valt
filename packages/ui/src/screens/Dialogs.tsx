/** Modal flows: verify backup, export, import, settings, new items, generator, other-manager import. */
import { useState, type CSSProperties, type ReactNode } from 'react';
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
  planSync,
  applySync,
  Vault,
  VaultError,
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
  type SyncChoice,
  type SyncPlan,
  type VerifyReport,
  bareTitle,
  itemTags,
  type CustomData,
  type CustomField,
  type WalletData,
} from '@vault/core';
import { branding } from '../../../../branding.config.ts';
import { heera } from '../heera.ts';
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
  Switch,
  cx,
  fmtDate,
  fmtSize,
  inputCls,
} from '../ui.tsx';
import { CopyButton, TagInput } from './ItemDetail.tsx';
import { backupVault, NewPasswordForm, RecoveryKeyView, useThrottle } from './Start.tsx';

/** A radio option as a tappable card. */
const radioCard =
  'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-line px-3 has-checked:border-brand has-checked:bg-brand/10 [&>input]:size-4 [&>input]:accent-[var(--brand)]';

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
        <p className="text-sm text-muted">{t('verifyIntro')}</p>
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
          <p className="text-sm text-muted">{t('exportIntro')}</p>
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="mb-1 font-medium">{t('scope')}</legend>
            {(
              [
                ['all', t('scopeAll'), true],
                ['folder', t('scopeFolder'), !!folderId],
                ['item', t('scopeItem'), !!itemId],
              ] as const
            ).map(([v, label, enabled]) => (
              <label key={v} className={cx(radioCard, enabled ? '' : 'opacity-40')}>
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
            <div role="status" className="rounded-lg bg-raised p-3 text-sm">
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
            <fieldset className="flex flex-col gap-2 text-sm">
              <legend className="mb-1 font-medium">{t('importMode')}</legend>
              {(['merge', 'replace', 'new'] as const).map((m) => (
                <label
                  key={m}
                  className={cx(radioCard, m !== 'new' && !canMerge ? 'opacity-40' : '')}
                >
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
              <fieldset className="flex flex-col gap-2 text-sm">
                <legend className="mb-1 font-medium">{t('conflict')}</legend>
                {(
                  [
                    ['keep-both', t('keepBoth')],
                    ['keep-newer', t('keepNewer')],
                    ['skip', t('skip')],
                  ] as const
                ).map(([p, label]) => (
                  <label key={p} className={radioCard}>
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

/** A titled group of rows (Android settings style). */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 px-1 text-xs font-semibold tracking-wide text-brand-fg uppercase">
        {title}
      </h3>
      <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-canvas [&>*]:px-4">
        {children}
      </div>
    </section>
  );
}

/** A row that opens something (a sheet or an action). */
function NavRow({
  icon,
  label,
  hint,
  onClick,
  disabled,
}: {
  icon: string;
  label: string;
  hint?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-14 w-full items-center gap-4 py-2 text-left active:bg-raised disabled:opacity-50 md:hover:bg-raised"
    >
      <Icon name={icon} className="size-5 text-muted" />
      <span className="min-w-0 flex-1">
        <span className="block text-base md:text-sm">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      <Icon name="chevron" className="text-muted" />
    </button>
  );
}

/** System / Dark / Light with a sliding highlight. */
function ThemePicker() {
  const { prefs, setPrefs } = useApp();
  const opts = [
    ['system', 'monitor', t('themeSystem')],
    ['dark', 'moon', t('themeDark')],
    ['light', 'sun', t('themeLight')],
  ] as const;
  const at = Math.max(
    0,
    opts.findIndex(([v]) => v === prefs.theme),
  );
  return (
    <div className="py-3">
      <div className="mb-2 text-base md:text-sm">{t('theme')}</div>
      <div
        role="radiogroup"
        aria-label={t('theme')}
        className="relative grid grid-cols-3 rounded-2xl bg-raised p-1"
      >
        <span
          aria-hidden
          className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-xl bg-surface shadow transition-transform duration-(--dur-slow) ease-(--ease-spring)"
          style={{ transform: `translateX(${at * 100}%)` }}
        />
        {opts.map(([v, icon, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={prefs.theme === v}
            onClick={() => setPrefs({ theme: v })}
            className={cx(
              'relative flex min-h-11 items-center justify-center gap-2 text-sm font-medium',
              prefs.theme === v ? 'text-fg' : 'text-muted',
            )}
          >
            <Icon name={icon} />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

type SettingsSheet =
  'password' | 'kdf' | 'recovery' | 'export' | 'import' | 'sync' | 'verify' | 'generator' | null;

/** Full-screen page on phones (slides in from the right), a large card elsewhere. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { platform, session, mutate, save, prefs, setPrefs, toast, fail } = useApp();
  const [sheet, setSheet] = useState<SettingsSheet>(null);
  const [busy, setBusy] = useState(false);
  const [bio, setBio] = useState<boolean | null>(null);
  const [lang, setLang] = useState('en');
  if (!session) return null;
  const v = session.vault;
  const s = v.index.settings;
  const set = (p: Partial<Settings>) => mutate((x) => x.setSettings(p));
  const num = (k: keyof Settings, label: string, min: number, max: number) => (
    <label className="flex min-h-14 items-center gap-4 py-2">
      <span className="min-w-0 flex-1 text-base md:text-sm">{label}</span>
      <span className="w-24 shrink-0">
        <Input
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          className="text-right"
          value={String(s[k])}
          onChange={(e) =>
            set({ [k]: Math.min(max, Math.max(min, Number(e.target.value) || min)) })
          }
        />
      </span>
    </label>
  );
  if (bio === null && platform.biometric) {
    void platform.biometric.enabled(v.vaultId).then(setBio, () => setBio(false));
  }
  const last = v.index.backup.lastBackupAt;
  const days = last ? Math.floor((Date.now() - last) / 86_400_000) : null;
  const close = () => setSheet(null);

  return (
    <Modal title={t('settingsTitle')} onClose={onClose} page wide>
      <div className="flex flex-col gap-6 pt-2">
        <Group title={t('groupGeneral')}>
          <ThemePicker />
          <Switch
            checked={prefs.view === '3d'}
            onChange={(b) => setPrefs({ view: b ? '3d' : 'simple' })}
            label={t('world3d')}
            hint={t('world3dHint')}
          />
          <Switch
            checked={prefs.motion}
            onChange={(b) => setPrefs({ motion: b })}
            label={t('oceanMotion')}
            hint={t('oceanMotionHint')}
          />
          <Switch
            checked={prefs.talk}
            onChange={(b) => setPrefs({ talk: b })}
            label={t('heeraTalk')}
            hint={t('heeraTalkHint')}
          />
          <Switch
            checked={prefs.roam}
            onChange={(b) => setPrefs({ roam: b })}
            label={t('heeraRoam')}
            hint={t('heeraRoamHint')}
          />
          <label className="flex min-h-14 items-center gap-4 py-2">
            <span className="min-w-0 flex-1 text-base md:text-sm">{t('language')}</span>
            <span className="w-28 shrink-0">
              <select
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
            </span>
          </label>
          <Switch
            checked={prefs.autoSave}
            onChange={(b) => setPrefs({ autoSave: b })}
            label={t('autoSave')}
          />
          <Switch
            checked={s.searchValues}
            onChange={(b) => set({ searchValues: b })}
            label={t('searchValues')}
          />
          <p className="hidden py-3 text-xs text-muted md:block">{t('shortcuts')}</p>
        </Group>

        <Group title={t('groupSecurity')}>
          {platform.biometric && bio !== null && (
            <Switch
              checked={bio}
              label={t('enableBiometric')}
              hint={t('biometricHelp')}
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
            />
          )}
          {num('autoLockMinutes', t('autoLock'), 0, 240)}
          {num('clipboardSeconds', t('clipboardSeconds'), 5, 600)}
          {platform.kind !== 'android' && (
            <Switch
              checked={s.lockOnBlur}
              onChange={(b) => set({ lockOnBlur: b })}
              label={t('lockOnBlur')}
            />
          )}
          <NavRow icon="key" label={t('changePassword')} onClick={() => setSheet('password')} />
          <NavRow
            icon="shield"
            label={t('upgradeKdf')}
            hint={t('upgradeKdfHint')}
            onClick={() => setSheet('kdf')}
          />
          <NavRow icon="restore" label={t('regenRecovery')} onClick={() => setSheet('recovery')} />
        </Group>

        <Group title={t('groupData')}>
          <NavRow
            icon="upload"
            label={t('backupNow')}
            hint={
              days === null
                ? t('neverBackedUp')
                : days === 0
                  ? t('lastBackupToday')
                  : t('lastBackup', { n: days })
            }
            onClick={async () => {
              try {
                if (await backupVault(platform, v)) {
                  await mutate(() => {});
                  await save();
                  toast(t('backupDone'), 'success');
                }
              } catch (e) {
                fail(e);
              }
            }}
          />
          <NavRow icon="shield" label={t('verifyBackup')} onClick={() => setSheet('verify')} />
          <NavRow icon="download" label={t('exportTitle')} onClick={() => setSheet('export')} />
          <NavRow icon="upload" label={t('importTitle')} onClick={() => setSheet('import')} />
          <NavRow icon="sync" label={t('syncTitle')} onClick={() => setSheet('sync')} />
          <NavRow
            icon="upload"
            label={t('importOther')}
            hint={t('importOtherHelp')}
            onClick={() => void importOther()}
          />
          <NavRow icon="key" label={t('generator')} onClick={() => setSheet('generator')} />
          {num('maxVersions', t('maxVersions'), 1, 500)}
          {num('trashDays', t('trashDays'), 1, 3650)}
          <NavRow
            icon="tools"
            label={t('compact')}
            hint={t('compactHelp', { size: fmtSize(v.stats().orphanBytes) })}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              if (await save({ compact: true })) toast(t('compacted'), 'success');
              setBusy(false);
            }}
          />
          {platform.browserStore && <BrowserStoreToggle />}
        </Group>
        <p className="pb-2 text-center text-xs text-muted">
          {branding.appName} · {v.index.name}
        </p>
      </div>
      {sheet === 'password' && <ChangePasswordSheet onClose={close} />}
      {sheet === 'kdf' && <KdfSheet onClose={close} />}
      {sheet === 'recovery' && <RecoverySheet onClose={close} />}
      {sheet === 'export' && <ExportDialog onClose={close} />}
      {sheet === 'import' && <ImportDialog onClose={close} />}
      {sheet === 'sync' && <SyncDialog onClose={close} />}
      {sheet === 'verify' && <VerifyDialog onClose={close} />}
      {sheet === 'generator' && <GeneratorDialog onClose={close} />}
    </Modal>
  );

  async function importOther() {
    try {
      const f = await platform.pickFile(['json', 'csv']);
      if (!f) return;
      const bytes = await f.source.read(0, f.source.size);
      const text = new TextDecoder().decode(bytes);
      bytes.fill(0);
      const entries = f.name.toLowerCase().endsWith('.json')
        ? importBitwarden(text)
        : importCsv(text);
      await mutate((x) => {
        for (const e of entries) {
          let parent: Id | null = null;
          for (const name of e.folder) {
            const hit = Object.values(x.index.folders).find(
              (y) => y.parentId === parent && y.name === name && !y.deletedAt,
            );
            parent = (hit ?? x.createFolder(name, parent)).id;
          }
          x.addItem({ title: e.title, folderId: parent, favorite: e.favorite, data: e.data });
        }
      });
      toast(t('importedN', { n: entries.length }), 'success');
    } catch (e) {
      fail(e);
    }
  }
}

/** The current password, asked again before any change to how the vault is unlocked. */
function useCurrentPassword() {
  const { session, toast } = useApp();
  const [pw, setPw] = useState('');
  const field = (
    <Field label={t('currentPassword')}>
      {(id) => <SecretInput id={id} value={pw} onChange={setPw} />}
    </Field>
  );
  const check = async () => {
    if (await session!.vault.checkCredentials({ password: pw })) return true;
    toast(t('err_WRONG_PASSWORD'), 'error');
    return false;
  };
  return { pw, field, check, clear: () => setPw('') };
}

function ChangePasswordSheet({ onClose }: { onClose: () => void }) {
  const { session, mutate, save, toast, fail } = useApp();
  const cur = useCurrentPassword();
  const [busy, setBusy] = useState(false);
  const v = session!.vault;
  return (
    <Modal title={t('changePassword')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {v.keyfileRequired && (
          <p role="note" className="text-sm text-warn">
            {t('keyfileDropped')}
          </p>
        )}
        {cur.field}
        <NewPasswordForm
          submitLabel={t('changePassword')}
          busy={busy}
          onSubmit={async (pw, weak) => {
            setBusy(true);
            try {
              if (!(await cur.check())) return;
              await mutate((x) => x.changePassword(pw, { allowWeak: weak, keyfile: null }));
              await save();
              toast(t('passwordChanged'), 'success');
              cur.clear();
              onClose();
            } catch (e) {
              fail(e);
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>
    </Modal>
  );
}

function KdfSheet({ onClose }: { onClose: () => void }) {
  const { mutate, save, toast, fail } = useApp();
  const cur = useCurrentPassword();
  const [kdf, setKdf] = useState<KdfPreset>('strong');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={t('upgradeKdf')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">{t('upgradeKdfHint')}</p>
        {cur.field}
        <Field label={t('kdfLevel')}>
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
          variant="primary"
          className={cx(busy && 'shimmer')}
          disabled={!cur.pw || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await mutate((x) => x.upgradeKdf(cur.pw, KDF_PRESETS[kdf]));
              await save();
              toast(t('upgradeKdfDone'), 'success');
              cur.clear();
              onClose();
            } catch (e) {
              fail(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? t('unlocking') : t('upgradeKdf')}
        </Button>
      </div>
    </Modal>
  );
}

function RecoverySheet({ onClose }: { onClose: () => void }) {
  const { session, mutate, save, confirm } = useApp();
  const cur = useCurrentPassword();
  const [rk, setRk] = useState<string | null>(null);
  const v = session!.vault;
  return (
    <Modal title={t('regenRecovery')} onClose={onClose}>
      {rk ? (
        <div className="flex flex-col gap-3">
          <RecoveryKeyView rk={rk} vaultName={v.index.name} />
          <Button variant="primary" onClick={onClose}>
            {t('done')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted">{t('regenRecoveryWarn')}</p>
          {cur.field}
          <Button
            variant="primary"
            disabled={!cur.pw}
            onClick={async () => {
              if (!(await cur.check())) return;
              if (
                !(await confirm({
                  title: t('regenRecovery'),
                  body: t('regenRecoveryWarn'),
                  danger: true,
                }))
              )
                return;
              cur.clear();
              setRk(await mutate((x) => x.regenerateRecoveryKey()));
              await save();
            }}
          >
            {t('regenRecovery')}
          </Button>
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
    <Switch
      checked={!!on}
      onChange={async (b) => {
        await platform.browserStore!.setEnabled(b);
        setOn(b);
      }}
      label={t('persistBrowser')}
      hint={<span className="font-semibold text-danger">{t('persistBrowserWarn')}</span>}
    />
  );
}

// ------------------------------------------------------------------ new item

// ------------------------------------------------------------------ sync

/** Brings in another copy of this vault (from another device). One-sided edits apply by
 *  themselves; items changed on both sides wait for the user's choice. */
export function SyncDialog({ onClose }: { onClose: () => void }) {
  const { platform, session, mutate, save, toast, fail } = useApp();
  const [file, setFile] = useState<PickedFile | null>(null);
  const [needPw, setNeedPw] = useState(false);
  const [pw, setPw] = useState('');
  const [kf, setKf] = useState<Uint8Array | null>(null);
  const [other, setOther] = useState<Vault | null>(null);
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [choices, setChoices] = useState<Record<Id, SyncChoice>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const th = useThrottle(`sync:${file?.name ?? ''}`);

  const close = () => {
    void other?.close();
    onClose();
  };
  const opened = (v: Vault) => {
    setOther(v);
    setPlan(planSync(session!.vault, v));
  };
  const pick = async () => {
    const f = await platform.pickFile(['vault']);
    if (!f) return;
    setFile(f);
    setErr(null);
    setNeedPw(false);
    setBusy(true);
    try {
      opened(await session!.vault.openCopy(f.source));
    } catch (e) {
      // not a copy of this vault (made from an export): its own password opens it
      if (e instanceof VaultError && e.code === 'INVALID') setNeedPw(true);
      else setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const unlockOther = async () => {
    if (!file || th.wait) return;
    setBusy(true);
    setErr(null);
    try {
      opened(await Vault.open(file.source, { password: pw, keyfile: kf }, { kdfFn: workerKdf }));
      th.ok();
    } catch (e) {
      th.failed();
      setErr(errorText(e));
    } finally {
      setPw('');
      setBusy(false);
    }
  };
  const apply = async () => {
    if (!other || !plan || !session) return;
    setBusy(true);
    try {
      const r = await mutate((v) => applySync(v, other, plan, choices));
      if (session.loc.inPlace) await save();
      toast(t('synced', { ...r }), 'success');
      heera.celebrate('Sync ho gaya! 🌊');
      setDone(true);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const changes = plan
    ? plan.add.length + plan.update.length + plan.meta.length + plan.conflicts.length
    : 0;
  return (
    <Modal title={t('syncTitle')} onClose={close}>
      <div className="flex flex-col gap-3">
        {done ? (
          <>
            <p className="text-sm">{t('syncBack')}</p>
            {/* the way back: hand the merged file to Quick Share / Bluetooth / Nearby sharing */}
            {session!.loc.share && (
              <Button
                onClick={async () => {
                  if (session!.vault.dirty && !(await save())) return;
                  await session!.loc.share!().catch(fail);
                }}
              >
                <Icon name={platform.kind === 'android' ? 'upload' : 'folder'} />{' '}
                {t(platform.kind === 'android' ? 'shareVault' : 'showVaultFile')}
              </Button>
            )}
            <Button variant="primary" onClick={close}>
              {t('done')}
            </Button>
          </>
        ) : !plan ? (
          <>
            <p className="text-sm text-muted">{t('syncIntro')}</p>
            <div className="flex items-center gap-2">
              <Button variant={needPw ? 'secondary' : 'primary'} disabled={busy} onClick={pick}>
                <Icon name="sync" /> {t('pickCopy')}
              </Button>
              <span className="truncate text-sm">{file?.name}</span>
            </div>
            {needPw && (
              <>
                <Field label={t('otherPassword')} hint={t('otherPasswordHint')}>
                  {(id) => <SecretInput id={id} value={pw} onChange={setPw} autoFocus />}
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
                <Button
                  variant="primary"
                  disabled={!pw || busy || th.wait > 0}
                  onClick={unlockOther}
                >
                  {busy ? <Spinner label={t('unlocking')} /> : t('unlock')}
                </Button>
              </>
            )}
            {busy && !needPw && <Spinner label={t('unlocking')} />}
            {err && (
              <div role="alert" className="text-sm text-danger">
                {err}
              </div>
            )}
            {th.wait > 0 && (
              <div className="text-sm text-warn">{t('waitBeforeRetry', { s: th.wait })}</div>
            )}
          </>
        ) : (
          <>
            <div
              role="status"
              data-testid="sync-summary"
              className="rounded-lg bg-raised p-3 text-sm"
            >
              {changes
                ? t('syncSummary', {
                    add: plan.add.length,
                    update: plan.update.length + plan.meta.length,
                    conflicts: plan.conflicts.length,
                  })
                : t('upToDate')}
            </div>
            {plan.conflicts.length > 0 && (
              <fieldset className="flex flex-col gap-2 text-sm">
                <legend className="mb-1 font-medium">{t('syncConflicts')}</legend>
                {plan.conflicts.map(({ mine, theirs }, i) => (
                  <div
                    key={mine.id}
                    style={{ '--i': i } as CSSProperties}
                    className="rise flex flex-col gap-2 rounded-xl border border-line p-3"
                  >
                    <div className="font-medium">
                      {mine.title}
                      {theirs.title !== mine.title && ` / ${theirs.title}`}
                    </div>
                    <div className="text-xs text-muted">
                      {t('editedBoth', {
                        mine: fmtDate(mine.updatedAt),
                        theirs: fmtDate(theirs.updatedAt),
                      })}
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-3">
                      {(['mine', 'theirs', 'both'] as const).map((c) => (
                        <label key={c} className={radioCard}>
                          <input
                            type="radio"
                            name={`sync-${mine.id}`}
                            checked={choices[mine.id] === c}
                            onChange={() => setChoices((x) => ({ ...x, [mine.id]: c }))}
                          />{' '}
                          {t(
                            c === 'mine'
                              ? 'keepMine'
                              : c === 'theirs'
                                ? 'keepTheirs'
                                : 'keepBothCopies',
                          )}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </fieldset>
            )}
            {changes ? (
              <Button
                variant="primary"
                disabled={busy || plan.conflicts.some((c) => !choices[c.mine.id])}
                onClick={apply}
              >
                {busy ? <Spinner label={t('syncing')} /> : t('syncApply')}
              </Button>
            ) : (
              <Button onClick={close}>{t('done')}</Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export const emptyWallet = (): WalletData => ({
  kind: 'wallet',
  network: '',
  address: '',
  seed: '',
  privateKey: '',
  notes: '',
});

/** One space between recovery words, whatever was pasted (newlines, numbering gaps). */
export const tidyWallet = (w: WalletData): WalletData => ({
  ...w,
  seed: w.seed.trim().split(/\s+/).filter(Boolean).join(' '),
});

/** Wallet form: the public part in plain inputs, the secrets masked. Used by new and edit. */
export function WalletFields({
  d,
  onChange,
}: {
  d: WalletData;
  onChange: (p: Partial<WalletData>) => void;
}) {
  return (
    <>
      <Field label={t('network')}>
        {(id) => (
          <Input
            id={id}
            list="wallet-networks"
            placeholder="Ethereum"
            value={d.network}
            onChange={(e) => onChange({ network: e.target.value })}
          />
        )}
      </Field>
      <datalist id="wallet-networks">
        {[
          'Bitcoin',
          'Ethereum',
          'Solana',
          'Polygon',
          'BNB Chain',
          'Tron',
          'Cardano',
          'Litecoin',
        ].map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Field label={t('address')}>
        {(id) => (
          <Input
            id={id}
            autoComplete="off"
            spellCheck={false}
            className="mono"
            value={d.address}
            onChange={(e) => onChange({ address: e.target.value.trim() })}
          />
        )}
      </Field>
      <Field label={t('seedPhrase')} hint={t('walletHint')}>
        {(id) => <SecretInput id={id} value={d.seed} onChange={(v) => onChange({ seed: v })} />}
      </Field>
      <Field label={t('privateKey')}>
        {(id) => (
          <SecretInput id={id} value={d.privateKey} onChange={(v) => onChange({ privateKey: v })} />
        )}
      </Field>
      <Field label={t('notes')}>
        {(id) => (
          <textarea
            id={id}
            rows={3}
            className={inputCls}
            value={d.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
          />
        )}
      </Field>
    </>
  );
}

/** Name / value / hidden rows. Values are textareas so multi-line secrets (SSH keys) survive
 *  a paste; hidden ones are drawn as dots. Used by logins and custom items. */
export function FieldsEditor({
  fields,
  onChange,
}: {
  fields: CustomField[];
  onChange: (f: CustomField[]) => void;
}) {
  const set = (i: number, p: Partial<CustomField>) =>
    onChange(fields.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm font-medium">{t('customFields')}</div>
      {fields.map((f, i) => (
        // phones: a small card (name and x, value, hidden); wide screens: one row
        <div
          key={i}
          className="grid grid-cols-[1fr_auto] items-start gap-2 rounded-xl border border-line p-2 md:flex md:border-0 md:p-0"
        >
          <Input
            className="md:min-w-32 md:flex-1"
            aria-label={t('fieldName')}
            value={f.name}
            onChange={(e) => set(i, { name: e.target.value })}
          />
          <textarea
            rows={1}
            aria-label={t('fieldValue')}
            autoComplete="off"
            spellCheck={false}
            className={cx(
              inputCls,
              'mono col-span-2 max-h-48 resize-none field-sizing-content md:min-w-32 md:flex-1',
              f.hidden && '[-webkit-text-security:disc]',
            )}
            value={f.value}
            onChange={(e) => set(i, { value: e.target.value })}
          />
          <span className="col-span-2 md:order-1 md:self-center">
            <Checkbox checked={f.hidden} onChange={(b) => set(i, { hidden: b })}>
              {t('hidden')}
            </Checkbox>
          </span>
          <Button
            variant="ghost"
            aria-label={t('delete')}
            className="col-start-2 row-start-1 md:order-2"
            onClick={() => onChange(fields.filter((_, j) => j !== i))}
          >
            <Icon name="x" />
          </Button>
        </div>
      ))}
      <Button
        className="self-start"
        onClick={() => onChange([...fields, { name: '', value: '', hidden: false }])}
      >
        <Icon name="plus" /> {t('addField')}
      </Button>
    </div>
  );
}

/** Starting fields per type name. Picking one only fills an untouched form. */
const TEMPLATES: Record<string, [name: string, hidden?: true][]> = {
  'VPS / Server': [
    ['Host / IP'],
    ['Port'],
    ['Username'],
    ['Password', true],
    ['SSH private key', true],
    ['Panel URL'],
  ],
  Database: [['Host'], ['Port'], ['Database'], ['Username'], ['Password', true]],
  'API key': [['Service URL'], ['Key ID'], ['Secret', true]],
  'Bank account': [
    ['Bank'],
    ['Account number'],
    ['IFSC'],
    ['Customer ID'],
    ['Net banking password', true],
  ],
  'Wi-Fi': [['Network name'], ['Password', true]],
  'Software licence': [['Product'], ['Licensed to'], ['Licence key', true]],
};

export const emptyCustom = (): CustomData => ({
  kind: 'custom',
  type: 'VPS / Server',
  fields: TEMPLATES['VPS / Server']!.map(([name, hidden]) => ({
    name,
    value: '',
    hidden: !!hidden,
  })),
  notes: '',
});

/** Drops template rows left without a value. */
export const tidyCustom = (c: CustomData): CustomData => ({
  ...c,
  type: c.type.trim(),
  fields: c.fields.filter((f) => f.value.trim()),
});

/** Custom item form: a free type name (with templates), its fields, notes. New and edit. */
export function CustomFields({
  d,
  onChange,
}: {
  d: CustomData;
  onChange: (p: Partial<CustomData>) => void;
}) {
  return (
    <>
      <Field label={t('customType')} hint={t('customTypeHint')}>
        {(id) => (
          <Input
            id={id}
            list="custom-types"
            value={d.type}
            onChange={(e) => {
              const type = e.target.value;
              const tpl = TEMPLATES[type];
              const untouched = d.fields.every((f) => !f.value);
              onChange(
                tpl && untouched
                  ? { type, fields: tpl.map(([name, h]) => ({ name, value: '', hidden: !!h })) }
                  : { type },
              );
            }}
          />
        )}
      </Field>
      <datalist id="custom-types">
        {Object.keys(TEMPLATES).map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <FieldsEditor fields={d.fields} onChange={(fields) => onChange({ fields })} />
      <Field label={t('notes')}>
        {(id) => (
          <textarea
            id={id}
            rows={3}
            className={inputCls}
            value={d.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
          />
        )}
      </Field>
    </>
  );
}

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
  const [wallet, setWallet] = useState(emptyWallet);
  const [custom, setCustom] = useState(emptyCustom);
  const [tags, setTags] = useState<string[]>([]);
  const [gen, setGen] = useState(false);

  const create = async () => {
    try {
      const it = await mutate((v: Vault) =>
        v.addItem({
          // An @word typed into the name becomes a tag.
          title:
            bareTitle(title) || (kind === 'env' ? `${project || 'project'} ${env}` : 'Untitled'),
          tags: itemTags({ title, tags }),
          folderId,
          data:
            kind === 'credential'
              ? { kind, username, password, url, notes: '', totp: '', fields: [] }
              : kind === 'note'
                ? { kind, markdown: md }
                : kind === 'wallet'
                  ? tidyWallet(wallet)
                  : kind === 'custom'
                    ? tidyCustom(custom)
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
      setWallet(emptyWallet());
      setCustom(emptyCustom());
      onCreated(it.id);
      onClose();
    } catch (e) {
      fail(e);
    }
  };

  return (
    <Modal
      title={
        kind === 'credential'
          ? t('newCredential')
          : kind === 'note'
            ? t('newNote')
            : kind === 'wallet'
              ? t('newWallet')
              : kind === 'custom'
                ? t('newCustom')
                : t('newEnv')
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
          <Field label={kind === 'wallet' ? t('walletLabel') : t('title')}>
            {(id) => (
              <Input
                id={id}
                placeholder={kind === 'custom' ? 'Hostinger VPS' : undefined}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            )}
          </Field>
        )}
        {kind === 'custom' && (
          <CustomFields d={custom} onChange={(p) => setCustom((c) => ({ ...c, ...p }))} />
        )}
        {kind === 'wallet' && (
          <WalletFields d={wallet} onChange={(p) => setWallet((w) => ({ ...w, ...p }))} />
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
        <Field label={t('tags')}>
          {(id) => <TagInput id={id} value={tags} onChange={setTags} />}
        </Field>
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
          className="mono rounded-2xl bg-raised p-4 text-lg break-all"
        >
          {pw}
        </output>
        <Field label={`${t('length')}: ${o.length}`}>
          {(id) => (
            <input
              id={id}
              type="range"
              className="h-8 w-full accent-[var(--brand)]"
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
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setPw(generatePassword(o))}>{t('generate')}</Button>
          <CopyButton value={pw} label={t('copy')}>
            {t('copy')}
          </CopyButton>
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
