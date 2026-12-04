/** Start screen, first-run onboarding (create → recovery key → first backup), unlock. */
import { useEffect, useState } from 'react';
import {
  checkPassword,
  generateKeyfile,
  KDF_PRESETS,
  Vault,
  type KdfPreset,
  type WriteResult,
} from '@vault/core';
import { branding } from '../../../../branding.config.ts';
import { t } from '../i18n.ts';
import { workerKdf } from '../kdf.ts';
import { stamp, type VaultLocation } from '../platform.ts';
import { errorText, useApp } from '../state.tsx';
import {
  Button,
  Checkbox,
  Field,
  Icon,
  Input,
  SecretInput,
  Spinner,
  StrengthMeter,
  cx,
} from '../ui.tsx';
import { ImportDialog, VerifyDialog } from './Dialogs.tsx';

export const logoSrc = `data:image/svg+xml;utf8,${encodeURIComponent(branding.logoSvg)}`;

export function Logo({ size = 48 }: { size?: number }) {
  return <img src={logoSrc} width={size} height={size} alt="" />;
}

export function StartScreen() {
  const { platform, fail } = useApp();
  const [mode, setMode] = useState<'home' | 'create' | 'verify' | 'import'>('home');
  const [loc, setLoc] = useState<VaultLocation | null>(null);
  const [recents, setRecents] = useState<{ key: string; name: string }[]>([]);
  useEffect(() => {
    platform.recents().then(setRecents, () => setRecents([]));
  }, [platform, mode]);
  useEffect(() => platform.onOpenRequest?.(setLoc), [platform]);

  if (loc) return <Unlock loc={loc} onCancel={() => setLoc(null)} />;
  if (mode === 'create') return <CreateVault onCancel={() => setMode('home')} />;

  const pick = async (p: Promise<VaultLocation | null>) => {
    try {
      const l = await p;
      if (l) setLoc(l);
    } catch (e) {
      fail(e);
    }
  };

  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <Logo size={64} />
        <h1 className="text-2xl font-bold">{branding.appName}</h1>
        <p className="text-sm text-slate-500">{t('appTagline')}</p>
      </div>
      {platform.kind === 'web' && (
        <div role="note" className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
          {t('webWarning')}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Button variant="primary" className="h-11" onClick={() => pick(platform.pickVault())}>
          <Icon name="folder" /> {t('open')}
        </Button>
        <Button className="h-11" onClick={() => setMode('create')}>
          <Icon name="plus" /> {t('create')}
        </Button>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => setMode('verify')}>
            <Icon name="shield" /> {t('verifyBackup')}
          </Button>
          <Button className="flex-1" onClick={() => setMode('import')}>
            <Icon name="upload" /> {t('importExport')}
          </Button>
        </div>
      </div>
      {platform.kind !== 'web' && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-slate-500">{t('recent')}</h2>
          {recents.length === 0 && <p className="text-sm text-slate-500">{t('noRecent')}</p>}
          <ul className="flex flex-col gap-1">
            {recents.map((r) => (
              <li key={r.key} className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  className="flex-1 justify-start truncate"
                  title={r.key}
                  onClick={() => pick(platform.openRecent(r.key))}
                >
                  <Icon name="lock" /> {r.name}
                </Button>
                <Button
                  variant="ghost"
                  aria-label={t('forget')}
                  onClick={async () => {
                    await platform.forgetRecent(r.key);
                    setRecents(await platform.recents());
                  }}
                >
                  <Icon name="x" />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {mode === 'verify' && <VerifyDialog onClose={() => setMode('home')} />}
      {mode === 'import' && <ImportDialog onClose={() => setMode('home')} />}
    </main>
  );
}

// ------------------------------------------------------------------ password form

export function NewPasswordForm({
  submitLabel,
  onSubmit,
  allowOverride = true,
  busy,
}: {
  submitLabel: string;
  onSubmit: (pw: string, allowWeak: boolean) => void;
  allowOverride?: boolean;
  busy?: boolean;
}) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [weak, setWeak] = useState(false);
  const short = [...pw].length < 12;
  const err = pw2 && pw !== pw2 ? t('passwordsDiffer') : null;
  const ok = pw && pw === pw2 && (!short || (allowOverride && weak));
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) onSubmit(pw, short && weak);
      }}
    >
      <Field label={t('masterPassword')} hint={short && pw ? t('tooShort') : null}>
        {(id) => <SecretInput id={id} value={pw} onChange={setPw} autoFocus />}
      </Field>
      <StrengthMeter password={pw} />
      <Field label={t('confirmPassword')} error={err}>
        {(id) => <SecretInput id={id} value={pw2} onChange={setPw2} />}
      </Field>
      {short && pw && allowOverride && (
        <Checkbox checked={weak} onChange={setWeak}>
          <span className="text-danger">{t('allowWeak')}</span>
        </Checkbox>
      )}
      <Button type="submit" variant="primary" disabled={!ok || busy}>
        {busy ? <Spinner /> : submitLabel}
      </Button>
    </form>
  );
}

// ------------------------------------------------------------------ recovery key view

export function RecoveryKeyView({ rk, vaultName }: { rk: string; vaultName: string }) {
  const { platform, copySecret, fail } = useApp();
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">{t('recoveryIntro')}</p>
      <div className="print-area rounded-lg border-2 border-dashed border-slate-400 p-4">
        <div className="mb-2 text-xs text-slate-500">
          {branding.appName} — {vaultName} — {t('recoveryKey')} —{' '}
          {new Date().toISOString().slice(0, 10)}
        </div>
        <div
          data-testid="recovery-key"
          className="mono text-center text-lg font-semibold tracking-wider break-all select-all"
        >
          {rk}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => window.print()}>{t('print')}</Button>
        <Button
          onClick={() =>
            platform
              .saveAs(`${vaultName}-recovery-key.txt`, async (s) => {
                await s.write(
                  new TextEncoder().encode(
                    `${branding.appName} recovery key for "${vaultName}"\nCreated ${new Date().toISOString()}\n\n${rk}\n\nKeep this offline. Anyone with this key and your vault file can open it.\n`,
                  ),
                );
                await s.close();
              })
              .catch(fail)
          }
        >
          {t('saveAsText')}
        </Button>
        <Button onClick={() => copySecret(rk)}>{t('copy')}</Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ backup helper

/** Writes a verified copy of `vault` via the platform's save dialog. */
export async function backupVault(
  platform: ReturnType<typeof useApp>['platform'],
  vault: Vault,
): Promise<string | null> {
  let result: WriteResult | undefined;
  const prev = vault.index.backup.lastBackupAt;
  vault.markBackup();
  const name = await platform
    .saveAs(
      `vault-${stamp()}.vault`,
      async (sink) => {
        result = await vault.writeTo(sink);
        await sink.close();
      },
      (src) => vault.verifyWritten(src, result!),
    )
    .catch((e: unknown) => {
      vault.index.backup.lastBackupAt = prev;
      throw e;
    });
  if (!name) vault.index.backup.lastBackupAt = prev;
  return name;
}

// ------------------------------------------------------------------ create

function CreateVault({ onCancel }: { onCancel: () => void }) {
  const { platform, open, unlocked, fail, toast } = useApp();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('My Vault');
  const [useKf, setUseKf] = useState(false);
  const [kdf, setKdf] = useState<KdfPreset>('standard');
  const [busy, setBusy] = useState(false);
  const [rk, setRk] = useState('');
  const [saved, setSaved] = useState(false);
  const [state, setState] = useState<{ vault: Vault; loc: VaultLocation } | null>(null);

  const create = async (pw: string, allowWeak: boolean) => {
    setBusy(true);
    try {
      const loc = await platform.createLocation(`${name.trim() || 'vault'}.vault`);
      if (!loc) return;
      let keyfile: Uint8Array | null = null;
      if (useKf) {
        keyfile = generateKeyfile();
        const kf = keyfile;
        const ok = await platform.saveAs(`${name}.keyfile`, async (s) => {
          await s.write(kf);
          await s.close();
        });
        if (!ok) return;
      }
      const { vault, recoveryKey } = await Vault.create({
        name: name.trim() || 'Vault',
        password: pw,
        keyfile,
        kdf: KDF_PRESETS[kdf],
        kdfFn: workerKdf,
        allowWeak,
        staging: await loc.staging(),
      });
      keyfile?.fill(0);
      await loc.save(vault, {});
      setRk(recoveryKey!);
      setState({ vault, loc });
      setStep(2);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const steps = [t('stepPassword'), t('stepRecovery'), t('stepBackup')];
  return (
    <main className="mx-auto flex min-h-full max-w-lg flex-col justify-center gap-5 p-6">
      <ol className="flex gap-2 text-xs" aria-label="progress">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={step === i + 1 ? 'step' : undefined}
            className={cx(
              'flex-1 rounded-full px-2 py-1 text-center',
              step === i + 1 ? 'bg-brand text-white' : 'bg-slate-100 dark:bg-slate-800',
            )}
          >
            {i + 1}. {s}
          </li>
        ))}
      </ol>
      {step === 1 && (
        <>
          <Field label={t('vaultName')}>
            {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label={t('kdfLevel')}>
            {(id) => (
              <select
                id={id}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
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
          <Checkbox checked={useKf} onChange={setUseKf}>
            {t('useKeyfile')}
            <div className="text-xs text-slate-500">{t('keyfileHelp')}</div>
          </Checkbox>
          <NewPasswordForm
            submitLabel={busy ? t('creating') : t('next')}
            onSubmit={create}
            busy={busy}
          />
          <Button variant="ghost" onClick={onCancel}>
            {t('back')}
          </Button>
        </>
      )}
      {step === 2 && state && (
        <>
          <RecoveryKeyView rk={rk} vaultName={state.vault.index.name} />
          <Checkbox checked={saved} onChange={setSaved}>
            {t('savedIt')}
          </Checkbox>
          <Button
            variant="primary"
            disabled={!saved}
            onClick={() => {
              setRk('');
              setStep(3);
            }}
          >
            {t('next')}
          </Button>
        </>
      )}
      {step === 3 && state && (
        <>
          <p className="text-sm">{t('backupIntro')}</p>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const n = await backupVault(platform, state.vault);
                if (!n) return;
                await state.loc.save(state.vault, {});
                toast(t('backupDone'), 'success');
                open({ vault: state.vault, loc: state.loc });
                unlocked();
              } catch (e) {
                fail(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Spinner /> : t('backupNow')}
          </Button>
        </>
      )}
    </main>
  );
}

// ------------------------------------------------------------------ unlock

const failures = new Map<string, { n: number; until: number }>();

/** Exponential delay after repeated failures. Cosmetic: offline attackers are bounded by Argon2id only. */
export function useThrottle(key: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(iv);
  }, []);
  const f = failures.get(key);
  const wait = f && f.until > now ? Math.ceil((f.until - now) / 1000) : 0;
  return {
    wait,
    failed() {
      const n = (failures.get(key)?.n ?? 0) + 1;
      failures.set(key, {
        n,
        until: Date.now() + (n >= 3 ? Math.min(2 ** (n - 3), 60) * 1000 : 0),
      });
      setNow(Date.now());
    },
    ok: () => failures.delete(key),
  };
}

export function Unlock({ loc, onCancel }: { loc?: VaultLocation; onCancel?: () => void }) {
  const app = useApp();
  const { platform, session, open, unlocked, toast, mutate } = app;
  const key = loc?.key ?? session?.loc.key ?? '';
  const name = loc?.name ?? session?.loc.name ?? '';
  const th = useThrottle(key);
  const [pw, setPw] = useState('');
  const [keyfile, setKeyfile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [needKf, setNeedKf] = useState(session?.vault.keyfileRequired ?? false);
  const [mode, setMode] = useState<'password' | 'recovery' | 'newpw'>('password');
  const [rk, setRk] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [bio, setBio] = useState(false);
  // Fresh open (e.g. after Android killed the app): no session yet, so read the id from the header.
  const [peeked, setPeeked] = useState<string>();
  const vaultId = loc ? peeked : session?.vault.vaultId;

  useEffect(() => {
    if (loc?.peekId && platform.biometric) loc.peekId().then(setPeeked, () => {});
  }, [loc, platform]);

  useEffect(() => {
    if (vaultId && platform.biometric)
      platform.biometric.enabled(vaultId).then(setBio, () => setBio(false));
  }, [platform, vaultId]);

  const finish = async (s: {
    vault: Vault;
    openedFrom?: string;
    attempts?: { path: string; error: string }[];
    recovered?: string;
  }) => {
    th.ok();
    setPw('');
    if (s.recovered) toast(t('recoveredSave'), 'error');
    else if (s.attempts?.length && s.openedFrom)
      toast(
        t('openedFallback', {
          file: s.openedFrom.split(/[\\/]/).pop() ?? '',
          why: s.attempts.map((a) => a.error).join('; '),
        }),
        'error',
      );
    if (s.vault.needsNewPassword) {
      if (loc) open({ vault: s.vault, loc, openedFrom: s.openedFrom });
      setMode('newpw');
      return;
    }
    if (loc) open({ vault: s.vault, loc, openedFrom: s.openedFrom });
    unlocked();
    if (s.vault.purgeExpiredTrash()) await mutate(() => {});
  };

  const attempt = async (creds: {
    password?: string;
    recoveryKey?: string;
    vaultKey?: Uint8Array;
  }) => {
    if (th.wait) return;
    setBusy(true);
    setErr(null);
    try {
      const full = { ...creds, keyfile: keyfile?.bytes ?? null };
      if (session && !loc) {
        await session.vault.unlock(full);
        await finish({ vault: session.vault });
      } else if (loc) {
        const r = await loc.open(full, workerKdf);
        await finish(r);
      }
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'KEYFILE_REQUIRED') setNeedKf(true);
      else th.failed();
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const current = session && !loc ? session : null;
  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center gap-4 p-6">
      <div className="flex flex-col items-center gap-2">
        <Logo />
        <h1 className="text-xl font-semibold">{name}</h1>
      </div>
      {mode === 'password' && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt({ password: pw });
          }}
        >
          <Field label={t('masterPassword')}>
            {(id) => <SecretInput id={id} value={pw} onChange={setPw} autoFocus />}
          </Field>
          {needKf && (
            <div className="flex items-center gap-2 text-sm">
              <Button
                onClick={async () => {
                  const f = await platform.pickFile();
                  if (f) setKeyfile({ name: f.name, bytes: await f.source.read(0, f.source.size) });
                }}
              >
                {t('chooseKeyfile')}
              </Button>
              <span className="truncate">{keyfile?.name}</span>
            </div>
          )}
          {err && (
            <div role="alert" className="text-sm text-danger">
              {err}
            </div>
          )}
          {th.wait > 0 && (
            <div role="status" className="text-sm text-warn">
              {t('waitBeforeRetry', { s: th.wait })}
            </div>
          )}
          <Button type="submit" variant="primary" disabled={busy || !pw || th.wait > 0}>
            {busy ? <Spinner label={t('unlocking')} /> : t('unlock')}
          </Button>
          {bio && (
            <Button
              onClick={async () => {
                const vk = await platform.biometric!.load(vaultId!).catch(() => null);
                if (vk) await attempt({ vaultKey: vk });
                // enrolment can vanish (biometrics changed): hide the button then
                else setBio(await platform.biometric!.enabled(vaultId!).catch(() => false));
                vk?.fill(0);
              }}
            >
              {t('biometricUnlock')}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setMode('recovery')}>
            {t('useRecovery')}
          </Button>
        </form>
      )}
      {mode === 'recovery' && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt({ recoveryKey: rk });
          }}
        >
          <Field label={t('recoveryKey')}>
            {(id) => (
              <textarea
                id={id}
                className="mono rounded-lg border border-slate-300 p-2 text-sm dark:border-slate-700 dark:bg-slate-900"
                rows={3}
                autoComplete="off"
                spellCheck={false}
                value={rk}
                onChange={(e) => setRk(e.target.value)}
              />
            )}
          </Field>
          {err && (
            <div role="alert" className="text-sm text-danger">
              {err}
            </div>
          )}
          <Button type="submit" variant="primary" disabled={busy || !rk || th.wait > 0}>
            {busy ? <Spinner /> : t('unlock')}
          </Button>
          <Button variant="ghost" onClick={() => setMode('password')}>
            {t('back')}
          </Button>
        </form>
      )}
      {mode === 'newpw' && (
        <>
          <h2 className="font-semibold">{t('newPasswordRequired')}</h2>
          <NewPasswordForm
            submitLabel={t('save')}
            busy={busy}
            onSubmit={async (p, weak) => {
              setBusy(true);
              try {
                const v = (current ?? app.session)?.vault;
                if (!v) return;
                if (!weak) checkPassword(p);
                await v.changePassword(p, { allowWeak: weak });
                await mutate(() => {});
                await app.save();
                toast(t('passwordChanged'), 'success');
                unlocked();
              } catch (e) {
                setErr(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          />
        </>
      )}
      {onCancel && (
        <Button variant="ghost" onClick={onCancel}>
          {t('back')}
        </Button>
      )}
      {current && (
        <Button variant="ghost" onClick={() => void app.close()}>
          {t('close')}
        </Button>
      )}
    </main>
  );
}
