/**
 * App state: the open vault session, saving, auto-lock, clipboard hygiene, toasts, confirms.
 * The Vault object lives in a ref; React state only holds a revision counter, so decrypted
 * data is read from the vault on render and never duplicated into long-lived state.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { isVaultError, type Vault } from '@vault/core';
import { t, type Key } from './i18n.ts';
import type { Platform, VaultLocation } from './platform.ts';
import { Button, Input, Modal } from './ui.tsx';

export interface Session {
  vault: Vault;
  loc: VaultLocation;
  openedFrom?: string;
}

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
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
}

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
  lock(): Promise<void>;
  unlocked(): void;
  /** Run a change against the vault, re-render, and schedule an autosave. */
  mutate<T>(fn: (v: Vault) => T | Promise<T>): Promise<T>;
  save(o?: { compact?: boolean }): Promise<boolean>;
  toast(text: string, kind?: Toast['kind']): void;
  fail(e: unknown): void;
  confirm(o: ConfirmOpts): Promise<boolean>;
  copySecret(value: string): Promise<void>;
}

const C = createContext<Ctx | null>(null);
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
    return { theme: 'system', autoSave: true, ...JSON.parse(raw ?? '{}') };
  } catch {
    return { theme: 'system', autoSave: true };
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

  const toast = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((ts) => [...ts, { id, text, kind }]);
    setTimeout(
      () => setToasts((ts) => ts.filter((x) => x.id !== id)),
      kind === 'error' ? 8000 : 4000,
    );
  }, []);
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
    const dark =
      prefs.theme === 'dark' ||
      (prefs.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
  }, [prefs.theme]);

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

  const clearClipboard = useCallback(async (force = false) => {
    const c = clip.current;
    if (!c) return;
    clearTimeout(c.timer);
    clip.current = null;
    try {
      const now = await navigator.clipboard.readText().catch(() => null);
      // only wipe if it still holds our value; if we cannot read, wipe to be safe
      if (force || now === null || now === c.value) await navigator.clipboard.writeText('');
    } catch {
      /* clipboard unavailable */
    }
  }, []);

  const copySecret = useCallback(
    async (value: string) => {
      const s = sessionRef.current;
      const secs = s && !s.vault.locked ? s.vault.index.settings.clipboardSeconds : 30;
      await clearClipboard();
      await navigator.clipboard.writeText(value);
      clip.current = { value, timer: setTimeout(() => void clearClipboard(), secs * 1000) };
      toast(t('copied', { s: secs }), 'success');
    },
    [clearClipboard, toast],
  );

  const lock = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || s.vault.locked) return;
    if (autoTimer.current) clearTimeout(autoTimer.current);
    if (s.vault.dirty && s.loc.inPlace && prefsRef.current.autoSave) await save();
    await saveChain.current;
    s.vault.lock(); // unsaved changes stay encrypted in memory
    await clearClipboard();
    await platform.wipeTemps?.().catch(() => {});
    setLocked(true);
    bump();
  }, [bump, clearClipboard, platform, save]);

  const close = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    if (!s.vault.locked && s.vault.dirty && s.loc.inPlace) await save();
    await saveChain.current;
    await clearClipboard();
    await platform.wipeTemps?.().catch(() => {});
    await s.vault.close();
    setSession(null);
    setLocked(true);
  }, [clearClipboard, platform, save]);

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
    const blur = () => settings.lockOnBlur && void lock();
    const vis = () => {
      if (
        document.visibilityState === 'hidden' &&
        (platform.kind === 'android' || settings.lockOnBlur)
      )
        void lock();
    };
    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', vis);
    const off = platform.onBackground(() => void lock());
    return () => {
      evs.forEach((e) => window.removeEventListener(e, activity));
      clearInterval(iv);
      window.removeEventListener('blur', blur);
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
      platform,
      session,
      locked,
      rev,
      saving,
      prefs,
      setPrefs,
      open: (s) => {
        setSession(s);
        setLocked(s.vault.locked);
      },
      close,
      lock,
      unlocked: () => {
        setLocked(false);
        bump();
      },
      mutate,
      save,
      toast,
      fail,
      confirm,
      copySecret,
    }),
    [
      platform,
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
        className="pointer-events-none fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 flex-col gap-2 sm:bottom-4"
      >
        {toasts.map((x) => (
          <div
            key={x.id}
            role={x.kind === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto rounded-lg px-4 py-2 text-sm text-white shadow-lg ${
              x.kind === 'error' ? 'bg-danger' : x.kind === 'success' ? 'bg-ok' : 'bg-slate-800'
            }`}
          >
            {x.text}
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
