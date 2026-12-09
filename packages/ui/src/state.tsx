/**
 * App state: the open vault session, saving, auto-lock, clipboard hygiene, toasts, confirms.
 * The Vault object lives in a ref; React state only holds a revision counter, so decrypted
 * data is read from the vault on render and never duplicated into long-lived state.
 */
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { isVaultError, type Vault } from '@vault/core';
import { heera } from './heera.ts';
import { t, type Key } from './i18n.ts';
import type { Platform, VaultLocation } from './platform.ts';
import { Button, Icon, Input, Modal, cx, haptic, motionMs } from './ui.tsx';

export interface Session {
  vault: Vault;
  loc: VaultLocation;
  openedFrom?: string;
}

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
  /** Playing its exit animation. */
  out?: boolean;
  action?: ToastAction;
}

export interface ToastAction {
  label: string;
  run(): void;
}

interface ConfirmOpts {
  title: string;
  body: string;
  danger?: boolean;
  confirmText?: string;
  /** User must type this exact text to enable the confirm button. */
  typeToConfirm?: string;
}

export interface Prefs {
  theme: 'system' | 'light' | 'dark';
  autoSave: boolean;
  /** Ocean background and Heera swimming (off = still picture). */
  motion: boolean;
  /** Heera's speech bubbles (roasts, greetings). */
  talk: boolean;
  /** Heera may swim over panels (faded), not only open water. */
  roam: boolean;
  /** Jalraj's 3D house, or the simple list over the 2D ocean. */
  view: '3d' | 'simple';
}
const DEFAULT_PREFS: Prefs = {
  theme: 'dark',
  autoSave: true,
  motion: true,
  talk: true,
  roam: true,
  view: '3d',
};

interface Ctx {
  platform: Platform;
  session: Session | null;
  locked: boolean;
  rev: number;
  saving: boolean;
  prefs: Prefs;
  setPrefs(p: Partial<Prefs>): void;
  open(s: Session): void;
  close(): Promise<void>;
  /** keepClipboard: the app went to the background (the user may be pasting elsewhere);
   *  the clipboard timer still clears it. */
  lock(o?: { keepClipboard?: boolean }): Promise<void>;
  unlocked(): void;
  /** Run a change against the vault, re-render, and schedule an autosave. */
  mutate<T>(fn: (v: Vault) => T | Promise<T>): Promise<T>;
  save(o?: { compact?: boolean }): Promise<boolean>;
  toast(text: string, kind?: Toast['kind'], action?: ToastAction): void;
  fail(e: unknown): void;
  confirm(o: ConfirmOpts): Promise<boolean>;
  copySecret(value: string): Promise<void>;
}

const C = createContext<Ctx | null>(null);

/** A screen change, animated by <ViewTransition>. Hidden pages (Android backgrounding, where
 *  auto-lock fires) cannot run a view transition, so they switch at once. */
function screenChange(fn: () => void) {
  if (document.visibilityState === 'hidden') fn();
  else startTransition(fn);
}
export const useApp = () => {
  const c = useContext(C);
  if (!c) throw new Error('no provider');
  return c;
};

/** Non-secret UI preferences. Stored outside the vault so they apply before unlock. */
const PREFS_KEY = 'vault.prefs';
function loadPrefs(): Prefs {
  try {
    // eslint-disable-next-line no-restricted-globals -- theme/autosave only, never secrets
    const raw = localStorage.getItem(PREFS_KEY);
    return { ...DEFAULT_PREFS, ...JSON.parse(raw ?? '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function errorText(e: unknown): string {
  if (isVaultError(e)) {
    const k = `err_${e.code}` as Key;
    return t(k) === k ? t('err_generic') : t(k);
  }
  return t('err_generic');
}

export function AppProvider({ platform, children }: { platform: Platform; children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [locked, setLocked] = useState(true);
  const [rev, setRev] = useState(0);
  const [saving, setSaving] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const [confirmState, setConfirm] = useState<
    (ConfirmOpts & { resolve: (b: boolean) => void }) | null
  >(null);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const saveChain = useRef<Promise<boolean>>(Promise.resolve(true));
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clip = useRef<{ value: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const bump = useCallback(() => setRev((r) => r + 1), []);

  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.map((x) => (x.id === id ? { ...x, out: true } : x)));
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), motionMs('base'));
  }, []);
  const toast = useCallback(
    (text: string, kind: Toast['kind'] = 'info', action?: ToastAction) => {
      const id = Date.now() + Math.random();
      setToasts((ts) => [...ts, { id, text, kind, action }]);
      setTimeout(() => dismiss(id), kind === 'error' || action ? 8000 : 4000);
    },
    [dismiss],
  );
  const fail = useCallback((e: unknown) => toast(errorText(e), 'error'), [toast]);

  const setPrefs = useCallback((p: Partial<Prefs>) => {
    setPrefsState((cur) => {
      const next = { ...cur, ...p };
      // eslint-disable-next-line no-restricted-globals -- non-secret prefs
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && mq.matches);
      const root = document.documentElement;
      root.classList.toggle('dark', dark);
      // Android: bar icons follow the app theme; the web view may miss "Remove animations"
      platform
        .systemUi?.(!dark)
        .then((on) => root.classList.toggle('no-motion', !on))
        .catch(() => {});
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [prefs.theme, platform]);

  const save = useCallback(
    (o: { compact?: boolean } = {}) => {
      saveChain.current = saveChain.current.then(async () => {
        const s = sessionRef.current;
        if (!s || s.vault.locked) return false;
        setSaving(true);
        try {
          await s.loc.save(s.vault, { compact: !!o.compact, openedFrom: s.openedFrom });
          s.openedFrom = undefined;
          return true;
        } catch (e) {
          console.error('save failed', isVaultError(e) ? e.code : 'unknown');
          toast(t('saveFailed'), 'error');
          return false;
        } finally {
          setSaving(false);
          bump();
        }
      });
      return saveChain.current;
    },
    [bump, toast],
  );

  const scheduleSave = useCallback(() => {
    const s = sessionRef.current;
    if (!s?.loc.inPlace || !prefsRef.current.autoSave) return;
    if (autoTimer.current) clearTimeout(autoTimer.current);
    autoTimer.current = setTimeout(() => void save(), 1200);
  }, [save]);

  const mutate = useCallback(
    async <T,>(fn: (v: Vault) => T | Promise<T>): Promise<T> => {
      const s = sessionRef.current;
      if (!s) throw new Error('no vault');
      try {
        return await fn(s.vault);
      } finally {
        bump();
        scheduleSave();
      }
    },
    [bump, scheduleSave],
  );

  const clearClipboard = useCallback(
    async (force = false) => {
      const c = clip.current;
      if (!c) return;
      clearTimeout(c.timer);
      clip.current = null;
      if (platform.clipboard) return platform.clipboard.clear().catch(() => {});
      try {
        const now = await navigator.clipboard.readText().catch(() => null);
        // only wipe if it still holds our value; if we cannot read, wipe to be safe
        if (force || now === null || now === c.value) await navigator.clipboard.writeText('');
      } catch {
        /* clipboard unavailable */
      }
    },
    [platform],
  );

  const copySecret = useCallback(
    async (value: string) => {
      const s = sessionRef.current;
      const secs = s && !s.vault.locked ? s.vault.index.settings.clipboardSeconds : 30;
      await clearClipboard();
      if (platform.clipboard) await platform.clipboard.copy(value, secs * 1000);
      else await navigator.clipboard.writeText(value);
      haptic('light');
      heera.flash('happy', 700);
      heera.say('✓', 900);
      clip.current = { value, timer: setTimeout(() => void clearClipboard(), secs * 1000) };
      toast(t('copied', { s: secs }), 'success');
    },
    [clearClipboard, platform, toast],
  );

  const lock = useCallback(
    async (o: { keepClipboard?: boolean } = {}) => {
      const s = sessionRef.current;
      if (!s || s.vault.locked) return;
      if (autoTimer.current) clearTimeout(autoTimer.current);
      if (s.vault.dirty && s.loc.inPlace && prefsRef.current.autoSave) await save();
      await saveChain.current;
      s.vault.lock(); // unsaved changes stay encrypted in memory
      if (!o.keepClipboard) await clearClipboard();
      await platform.wipeTemps?.().catch(() => {});
      screenChange(() => {
        setLocked(true);
        bump();
      });
    },
    [bump, clearClipboard, platform, save],
  );

  const close = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    if (!s.vault.locked && s.vault.dirty && s.loc.inPlace) await save();
    await saveChain.current;
    await clearClipboard();
    await platform.wipeTemps?.().catch(() => {});
    await s.vault.close();
    screenChange(() => {
      setSession(null);
      setLocked(true);
    });
  }, [clearClipboard, platform, save]);

  // ---------------------------------------------------------------- pickers
  // A system picker we open (file chooser, Save as, keyfile) puts the app in the background or
  // takes its focus. That is not the user leaving: auto-lock waits until the app is back, or the
  // vault would lock under the picker and the chosen file would be lost. Back after more than
  // 2 minutes still locks.
  const trip = useRef<{ since: number; done: boolean } | null>(null);
  const expectAway = useCallback(() => {
    trip.current = { since: Date.now(), done: false };
  }, []);
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'file') expectAway();
    };
    document.addEventListener('click', click, true);
    return () => document.removeEventListener('click', click, true);
  }, [expectAway]);
  const guarded = useMemo<Platform>(() => {
    const g =
      <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
      async (...a: A) => {
        expectAway();
        try {
          return await f(...a);
        } finally {
          if (trip.current) trip.current.done = true;
        }
      };
    return {
      ...platform,
      pickVault: g(platform.pickVault.bind(platform)),
      createLocation: g(platform.createLocation.bind(platform)),
      pickFile: g(platform.pickFile.bind(platform)),
      saveAs: g(platform.saveAs.bind(platform)),
    };
  }, [platform, expectAway]);

  // ---------------------------------------------------------------- auto-lock
  useEffect(() => {
    if (!session || locked) return;
    const settings = session.vault.index.settings;
    let last = Date.now();
    let tick = Date.now();
    const activity = () => (last = Date.now());
    const evs = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, activity, { passive: true }));
    const iv = setInterval(() => {
      const now = Date.now();
      // a long gap between ticks means the machine slept or the app was frozen
      if (now - tick > 30_000) void lock();
      tick = now;
      if (settings.autoLockMinutes > 0 && now - last > settings.autoLockMinutes * 60_000)
        void lock();
    }, 5000);
    // leaving the app (to paste a copied secret elsewhere) keeps the clipboard: its timer clears it
    const away = { keepClipboard: true };
    const inPicker = () => !!trip.current && !trip.current.done;
    const back = () => {
      const t = trip.current;
      if (!t) return;
      trip.current = null;
      tick = Date.now(); // a timer gap while the picker was up is not sleep
      if (Date.now() - t.since > 120_000) void lock(away);
    };
    const blur = () => settings.lockOnBlur && !inPicker() && void lock(away);
    const vis = () => {
      if (document.visibilityState === 'visible') return back();
      if (!inPicker() && (platform.kind === 'android' || settings.lockOnBlur)) void lock(away);
    };
    window.addEventListener('blur', blur);
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', vis);
    const off = platform.onBackground(() => !inPicker() && void lock(away));
    return () => {
      evs.forEach((e) => window.removeEventListener(e, activity));
      clearInterval(iv);
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', vis);
      off();
    };
  }, [session, locked, lock, platform, rev]);

  // warn before closing the tab/window with unsaved, unsavable changes
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (sessionRef.current?.vault.dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);

  const confirm = useCallback(
    (o: ConfirmOpts) => new Promise<boolean>((resolve) => setConfirm({ ...o, resolve })),
    [],
  );

  const value = useMemo<Ctx>(
    () => ({
      platform: guarded,
      session,
      locked,
      rev,
      saving,
      prefs,
      setPrefs,
      // screen changes run in a transition so <ViewTransition> animates them
      open: (s) =>
        screenChange(() => {
          setSession(s);
          setLocked(s.vault.locked);
        }),
      close,
      lock,
      unlocked: () =>
        screenChange(() => {
          setLocked(false);
          bump();
        }),
      mutate,
      save,
      toast,
      fail,
      confirm,
      copySecret,
    }),
    [
      guarded,
      session,
      locked,
      rev,
      saving,
      prefs,
      setPrefs,
      close,
      lock,
      bump,
      mutate,
      save,
      toast,
      fail,
      confirm,
      copySecret,
    ],
  );

  return (
    <C.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+9.5rem)] z-50 flex flex-col items-center gap-2 px-4 md:bottom-6"
      >
        {toasts.map((x) => (
          <div
            key={x.id}
            role={x.kind === 'error' ? 'alert' : 'status'}
            className={cx(
              'pointer-events-auto flex w-full max-w-sm items-center gap-2 rounded-2xl border border-line bg-surface py-1.5 pr-1.5 pl-4 text-sm text-fg shadow-2xl shadow-black/30',
              x.out ? 'animate-toast-out' : 'animate-toast-in',
            )}
          >
            <button
              type="button"
              onClick={() => dismiss(x.id)}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left"
            >
              <span
                className={cx(
                  'grid size-7 shrink-0 place-items-center rounded-full text-white',
                  x.kind === 'error' ? 'bg-danger' : x.kind === 'success' ? 'bg-ok' : 'bg-brand',
                )}
              >
                <Icon
                  name={x.kind === 'error' ? 'alert' : x.kind === 'success' ? 'check' : 'shield'}
                  className="size-4"
                />
              </span>
              <span className="min-w-0 flex-1">{x.text}</span>
            </button>
            {x.action && (
              <button
                type="button"
                className="pressable min-h-11 rounded-xl px-3 font-semibold text-brand-fg hover:bg-raised"
                onClick={() => {
                  x.action!.run();
                  dismiss(x.id);
                }}
              >
                {x.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
      {confirmState && (
        <ConfirmDialog o={confirmState} done={(b) => (confirmState.resolve(b), setConfirm(null))} />
      )}
    </C.Provider>
  );
}

function ConfirmDialog({ o, done }: { o: ConfirmOpts; done: (b: boolean) => void }) {
  const [typed, setTyped] = useState('');
  const ok = !o.typeToConfirm || typed === o.typeToConfirm;
  return (
    <Modal title={o.title} onClose={() => done(false)}>
      <p className="mb-4 text-sm whitespace-pre-line">{o.body}</p>
      {o.typeToConfirm && (
        <div className="mb-4">
          <label className="mb-1 block text-sm">{t('typeName', { name: o.typeToConfirm })}</label>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </div>
      )}
      <div className="flex justify-end gap-2">
        <Button onClick={() => done(false)}>{t('cancel')}</Button>
        <Button variant={o.danger ? 'danger' : 'primary'} disabled={!ok} onClick={() => done(true)}>
          {o.confirmText ?? t('confirmContinue')}
        </Button>
      </div>
    </Modal>
  );
}
