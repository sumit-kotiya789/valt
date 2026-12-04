/** Start screen, first-run onboarding (create → recovery key → first backup), unlock. */
import {
  startTransition,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  ViewTransition,
  type CSSProperties,
  type ReactNode,
} from 'react';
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
  haptic,
  inputCls,
  settle,
  useBackLayer,
} from '../ui.tsx';
import { ImportDialog, VerifyDialog } from './Dialogs.tsx';

export const logoSrc = `data:image/svg+xml;utf8,${encodeURIComponent(branding.logoSvg)}`;

export function Logo({ size = 48 }: { size?: number }) {
  return <img src={logoSrc} width={size} height={size} alt="" />;
}

/** Stagger position for the `rise` entrance. */
const at = (i: number) => ({ '--i': i }) as CSSProperties;

/** One screen of a flow: entering and leaving animate when changed inside a transition. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="screen-in" exit="screen-out" default="none">
      {children}
    </ViewTransition>
  );
}

/** Logo on a soft brand glow (a static gradient, cheaper than a blur filter). */
function BrandMark() {
  return (
    <div className="relative">
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-10 rounded-full bg-[radial-gradient(closest-side,var(--brand),transparent)] opacity-50"
      />
      <div className="relative">
        <Logo size={80} />
      </div>
    </div>
  );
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
  // Android Back: from Unlock or the first create step back to the start screen
  const home = () =>
    startTransition(() => {
      setLoc(null);
      setMode('home');
    });
  useBackLayer(!!loc, home);

  if (loc)
    return (
      <Screen key="unlock">
        <Unlock loc={loc} onCancel={() => startTransition(() => setLoc(null))} />
      </Screen>
    );
  if (mode === 'create')
    return (
      <Screen key="create">
        <CreateVault onCancel={() => startTransition(() => setMode('home'))} />
      </Screen>
    );

  const pick = async (p: Promise<VaultLocation | null>) => {
    try {
      const l = await p;
      if (l) startTransition(() => setLoc(l));
    } catch (e) {
      fail(e);
    }
  };
  const showRecents = platform.kind !== 'web' && recents.length > 0;

  return (
    <Screen key="home">
      <main className="aurora mx-auto flex min-h-full w-full max-w-md flex-col px-6 py-10">
        <div className="my-auto flex flex-col gap-8">
          <header className="rise flex flex-col items-center gap-5 text-center">
            <BrandMark />
            <div>
              <h1 className="text-3xl font-bold tracking-tight">{branding.appName}</h1>
              <p className="mt-1 text-sm text-muted">{t('appTagline')}</p>
            </div>
          </header>
          {platform.kind === 'web' && (
            <div
              role="note"
              className="rise rounded-2xl border border-warn/40 bg-warn/10 p-3 text-sm"
              style={at(1)}
            >
              {t('webWarning')}
            </div>
          )}
          {showRecents && (
            <section>
              <h2
                className="rise mb-2 px-1 text-xs font-semibold tracking-wider text-muted uppercase"
                style={at(1)}
              >
                {t('recent')}
              </h2>
              <ul className="flex flex-col gap-2">
                {recents.map((r, i) => (
                  <li
                    key={r.key}
                    className="rise flex items-center rounded-2xl border border-line bg-surface"
                    style={at(i + 2)}
                  >
                    <button
                      type="button"
                      title={r.key}
                      className="pressable flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-2xl px-4 text-left"
                      onClick={() => pick(platform.openRecent(r.key))}
                    >
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-fg">
                        <Icon name="lock" className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{r.name}</span>
                        <span className="block text-xs text-muted">{t('tapToUnlock')}</span>
                      </span>
                      <Icon name="chevron" className="size-5 text-muted" />
                    </button>
                    <button
                      type="button"
                      aria-label={t('forget')}
                      className="pressable grid size-12 shrink-0 place-items-center rounded-2xl text-muted"
                      onClick={async () => {
                        await platform.forgetRecent(r.key);
                        setRecents(await platform.recents());
                      }}
                    >
                      <Icon name="x" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div
            className="rise flex flex-col gap-3"
            style={at(showRecents ? recents.length + 2 : 1)}
          >
            <Button
              variant="primary"
              className="h-12 text-base"
              onClick={() => pick(platform.pickVault())}
            >
              <Icon name="folder" className="size-5" /> {t('open')}
            </Button>
            <Button
              className="h-12 text-base"
              onClick={() => startTransition(() => setMode('create'))}
            >
              <Icon name="plus" className="size-5" /> {t('create')}
            </Button>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                className="flex-1 text-xs text-muted"
                onClick={() => setMode('verify')}
              >
                <Icon name="shield" /> {t('verifyBackup')}
              </Button>
              <Button
                variant="ghost"
                className="flex-1 text-xs text-muted"
                onClick={() => setMode('import')}
              >
                <Icon name="upload" /> {t('importExport')}
              </Button>
            </div>
          </div>
        </div>
        {mode === 'verify' && <VerifyDialog onClose={() => setMode('home')} />}
        {mode === 'import' && <ImportDialog onClose={() => setMode('home')} />}
      </main>
    </Screen>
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
      <div className="print-area rounded-lg border-2 border-dashed border-line p-4">
        <div className="mb-2 text-xs text-muted">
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
  // only before the vault exists: later steps show the recovery key, which must not be skipped
  useBackLayer(step === 1, onCancel);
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
    <main className="aurora mx-auto flex min-h-full w-full max-w-lg flex-col justify-center gap-5 px-6 py-8">
      <ol className="flex gap-2 text-xs" aria-label="progress">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={step === i + 1 ? 'step' : undefined}
            className={cx(
              'flex-1 rounded-full px-2 py-1.5 text-center font-medium',
              step === i + 1
                ? 'bg-brand text-white shadow-[0_8px_24px_-10px_var(--brand)]'
                : step > i + 1
                  ? 'bg-brand/15 text-brand-fg'
                  : 'bg-raised text-muted',
            )}
          >
            {i + 1}. {s}
          </li>
        ))}
      </ol>
      <div key={step} className="rise flex flex-col gap-5">
        {step === 1 && (
          <>
            <Field label={t('vaultName')}>
              {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
            </Field>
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
            <Checkbox checked={useKf} onChange={setUseKf}>
              {t('useKeyfile')}
              <div className="text-xs text-muted">{t('keyfileHelp')}</div>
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
      </div>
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

/** Padlock mark. `open` swings the shackle up and tints the badge green. */
function LockMark({ open }: { open: boolean }) {
  return (
    <div
      className={cx(
        'relative grid size-20 place-items-center rounded-3xl bg-brand text-white shadow-[0_20px_50px_-15px_var(--brand)] transition-[scale] duration-(--dur-slow) ease-spring',
        open && 'scale-110',
      )}
    >
      <span
        aria-hidden
        className={cx(
          'absolute inset-0 rounded-3xl bg-ok transition-opacity duration-(--dur-base)',
          open ? 'opacity-100' : 'opacity-0',
        )}
      />
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="relative size-10"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M8 11V7a4 4 0 018 0v4"
          style={{
            transformBox: 'view-box',
            transformOrigin: '8px 11px',
            transform: open ? 'translateY(-2px) rotate(-35deg)' : 'none',
            transition: 'transform var(--dur-slow) var(--ease-spring)',
          }}
        />
        <rect x="5" y="11" width="14" height="10" rx="2.5" />
        <path d="M12 15v2" />
      </svg>
    </div>
  );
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
  const [shake, setShake] = useState(false);
  const [opened, setOpened] = useState(false);
  const [bio, setBio] = useState(false);
  useBackLayer(mode === 'recovery', () => setMode('password'));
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
    // let the padlock open before the vault slides in
    setOpened(true);
    haptic('success');
    await settle('slow');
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
      setShake(true);
      haptic('warning');
    } finally {
      setBusy(false);
    }
  };

  const bioUnlock = async () => {
    const vk = await platform.biometric!.load(vaultId!).catch(() => null);
    if (vk) await attempt({ vaultKey: vk });
    // cancelled, or the enrolment vanished (biometrics changed): hide the button in that case
    else setBio(await platform.biometric!.enabled(vaultId!).catch(() => false));
    vk?.fill(0);
  };

  // Prompt for the fingerprint once per unlock screen, when the app is in front. A cancel
  // leaves the password form (and the button) without prompting again.
  const prompted = useRef(false);
  const autoPrompt = useEffectEvent(() => {
    if (prompted.current || document.visibilityState !== 'visible' || mode !== 'password') return;
    prompted.current = true;
    void bioUnlock();
  });
  useEffect(() => {
    if (!bio) return;
    autoPrompt();
    document.addEventListener('visibilitychange', autoPrompt);
    return () => document.removeEventListener('visibilitychange', autoPrompt);
  }, [bio]);

  const current = session && !loc ? session : null;
  const status = (
    <>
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
    </>
  );
  return (
    <main className="aurora mx-auto flex min-h-full w-full max-w-sm flex-col px-6 py-6">
      {onCancel && (
        <Button
          variant="ghost"
          aria-label={t('back')}
          className="-ml-2 self-start"
          onClick={onCancel}
        >
          <Icon name="back" className="size-5" />
        </Button>
      )}
      <div className="my-auto flex flex-col gap-8 py-6">
        <header className="rise flex flex-col items-center gap-5 text-center">
          <LockMark open={opened} />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
            {mode === 'password' && <p className="mt-1 text-sm text-muted">{t('unlockHint')}</p>}
          </div>
        </header>
        <div key={mode} className="rise" style={at(1)}>
          <div
            className={cx(shake && 'animate-shake')}
            onAnimationEnd={(e) => e.target === e.currentTarget && setShake(false)}
          >
            {mode === 'password' && (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void attempt({ password: pw });
                }}
              >
                <Field label={t('masterPassword')}>
                  {/* no autofocus when the fingerprint prompt opens: the keyboard would cover it */}
                  {(id) => <SecretInput id={id} value={pw} onChange={setPw} autoFocus={!bio} />}
                </Field>
                {needKf && (
                  <div className="flex items-center gap-2 text-sm">
                    <Button
                      onClick={async () => {
                        const f = await platform.pickFile();
                        if (f)
                          setKeyfile({
                            name: f.name,
                            bytes: await f.source.read(0, f.source.size),
                          });
                      }}
                    >
                      {t('chooseKeyfile')}
                    </Button>
                    <span className="truncate">{keyfile?.name}</span>
                  </div>
                )}
                {status}
                <Button
                  type="submit"
                  variant="primary"
                  className={cx('h-12 text-base', busy && 'shimmer')}
                  disabled={busy || !pw || th.wait > 0}
                >
                  {busy ? <Spinner label={t('unlocking')} /> : t('unlock')}
                </Button>
                <Button variant="ghost" className="text-muted" onClick={() => setMode('recovery')}>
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
                      className={cx(inputCls, 'mono')}
                      rows={3}
                      autoComplete="off"
                      spellCheck={false}
                      value={rk}
                      onChange={(e) => setRk(e.target.value)}
                    />
                  )}
                </Field>
                {status}
                <Button
                  type="submit"
                  variant="primary"
                  className={cx('h-12 text-base', busy && 'shimmer')}
                  disabled={busy || !rk || th.wait > 0}
                >
                  {busy ? <Spinner /> : t('unlock')}
                </Button>
                <Button variant="ghost" onClick={() => setMode('password')}>
                  {t('back')}
                </Button>
              </form>
            )}
            {mode === 'newpw' && (
              <div className="flex flex-col gap-3">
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
                {status}
              </div>
            )}
          </div>
        </div>
        {bio && mode === 'password' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void bioUnlock()}
            className="pressable rise mx-auto flex flex-col items-center gap-2 text-sm text-muted disabled:opacity-50"
            style={at(2)}
          >
            <span className="grid size-16 place-items-center rounded-full border border-line bg-surface text-brand-fg shadow-[0_10px_40px_-12px_var(--brand)]">
              <Icon name="fingerprint" className="size-8" />
            </span>
            {t('biometricUnlock')}
          </button>
        )}
      </div>
      {current && (
        <Button variant="ghost" className="text-muted" onClick={() => void app.close()}>
          {t('close')}
        </Button>
      )}
    </main>
  );
}
