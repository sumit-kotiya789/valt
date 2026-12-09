/** Small shared UI primitives. */
import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import * as common from '@zxcvbn-ts/language-common';
import * as en from '@zxcvbn-ts/language-en';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { t } from './i18n.ts';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
export function Button({
  variant = 'secondary',
  className,
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...p}
      className={cx(
        'pressable ripple inline-flex min-h-12 items-center justify-center gap-1.5 rounded-2xl px-3.5 py-1.5 font-display text-[15px] font-medium disabled:cursor-not-allowed disabled:opacity-50 md:min-h-9 md:text-sm',
        // chunky cartoon buttons: a solid edge underneath that the press pushes into
        variant !== 'ghost' && 'enabled:active:translate-y-[3px] enabled:active:shadow-none',
        variant === 'primary' &&
          'bg-brand font-semibold text-white shadow-[0_4px_0_var(--brand-edge)] hover:bg-brand-hover',
        variant === 'secondary' &&
          'border-2 border-line bg-surface shadow-[0_3px_0_var(--edge)] hover:bg-raised',
        variant === 'danger' &&
          'bg-danger font-semibold text-white shadow-[0_4px_0_color-mix(in_oklab,var(--danger)_60%,#000)] hover:opacity-90',
        variant === 'ghost' && 'hover:bg-raised active:bg-raised',
        className,
      )}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id)}
      {hint && <div className="text-xs text-muted">{hint}</div>}
      {error && (
        <div role="alert" className="text-xs text-danger">
          {error}
        </div>
      )}
    </div>
  );
}

export const inputCls =
  'min-h-12 w-full rounded-2xl border-2 border-line bg-surface px-3 py-2 text-base outline-none focus:border-brand focus:ring-4 focus:ring-brand/20 md:min-h-9 md:text-sm';

export function Input(p: ComponentProps<'input'>) {
  return <input {...p} className={cx(inputCls, p.className)} />;
}

export function Checkbox({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-[var(--brand)]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

let zx: ZxcvbnFactory | null = null;
export function strength(pw: string): number {
  zx ??= new ZxcvbnFactory({
    dictionary: { ...common.dictionary, ...en.dictionary },
    graphs: common.adjacencyGraphs,
    translations: en.translations,
  });
  return pw ? zx.check(pw.slice(0, 100)).score : 0;
}

export function StrengthMeter({ password }: { password: string }) {
  const score = useMemo(() => strength(password), [password]);
  const labels = t('strengthLabels').split('|');
  const colors = ['bg-red-600', 'bg-orange-500', 'bg-yellow-500', 'bg-lime-600', 'bg-green-600'];
  return (
    <div aria-live="polite" className="flex items-center gap-2 text-xs">
      <div className="flex h-1.5 flex-1 gap-1" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className={cx('flex-1 rounded', password && i <= score ? colors[score] : 'bg-raised')}
          />
        ))}
      </div>
      <span>
        {t('strength')}: {password ? labels[score] : '—'}
      </span>
    </div>
  );
}

/** Password input with reveal toggle. Never autocompletes or spellchecks. */
export function SecretInput({
  value,
  onChange,
  id,
  autoFocus,
  placeholder,
  name,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  autoFocus?: boolean;
  placeholder?: string;
  name?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        name={name}
        type={show ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        className={cx(inputCls, 'mono pr-12')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button
        variant="ghost"
        aria-label={show ? t('hide') : t('reveal')}
        className="absolute top-1/2 right-1 min-h-10 min-w-10 -translate-y-1/2 text-muted md:min-h-7 md:min-w-7"
        onClick={() => setShow(!show)}
      >
        <Icon name={show ? 'eyeOff' : 'eye'} />
      </Button>
    </div>
  );
}

/**
 * Android back gesture / browser Back closes the top layer (sheet, detail, menu) instead of
 * leaving the app. Each open layer owns one history entry. Layers open and close in bursts (a
 * menu closes as the sheet it chose opens), and history.back() fixes its target when called,
 * so history is never moved per layer: once per burst it is brought to the layer count.
 */
const layers: (() => void)[] = [];
let depth = 0; // history entries we own above the page's own
let going: number | null = null; // depth a history.go() in flight returns to
let queued = false;
function syncHistory() {
  queued = false;
  if (going !== null) return; // resynced when it lands
  if (layers.length > depth)
    for (; depth < layers.length; depth++) history.pushState(history.state, '');
  else if (layers.length < depth) {
    going = layers.length;
    history.go(layers.length - depth);
  }
}
function scheduleSync() {
  if (queued) return;
  queued = true;
  queueMicrotask(syncHistory);
}
if (typeof window !== 'undefined')
  window.addEventListener('popstate', () => {
    if (going !== null) {
      depth = going;
      going = null;
    } else {
      // the user went Back: close the top layer
      depth = Math.max(0, depth - 1);
      layers.pop()?.();
    }
    scheduleSync();
  });
export function useBackLayer(active: boolean, close: () => void): () => boolean {
  const onBack = useEffectEvent(close);
  const mine = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!active) return;
    const entry = () => onBack();
    mine.current = entry;
    layers.push(entry);
    scheduleSync();
    return () => {
      const i = layers.indexOf(entry);
      if (i < 0) return; // closed by Back: already off the stack
      layers.splice(i, 1);
      scheduleSync();
    };
  }, [active]);
  /** Whether this layer is the top one (it alone should react to Escape). Stable. */
  return useCallback(() => layers.at(-1) === mine.current, []);
}

/**
 * Dialog. Phones: a bottom sheet (drag the handle down to close) or, with `page`, a
 * full-screen page that slides in from the right. Wider screens: a centred card.
 * Closing from inside (X, scrim, Escape, Back, drag) plays the exit animation first.
 */
export function Modal({
  title,
  onClose,
  children,
  wide,
  page,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  page?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const drag = useRef<{ y: number; dy: number; t: number } | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  const closed = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    setClosing(true);
    setTimeout(() => onCloseRef.current(), motionMs('base'));
  }, []);
  const isTop = useBackLayer(true, close);
  // Phones: a field inside keeps the soft keyboard up after the sheet is gone (and the next
  // Back only hides the keyboard). Blur it while it is still in the document.
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      const a = document.activeElement;
      if (a instanceof HTMLElement && el?.contains(a)) a.blur();
    };
  }, []);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    (el?.querySelector('input,textarea,select,button') as HTMLElement | null)?.focus();
    const key = (e: KeyboardEvent) => {
      if (!isTop()) return; // a sheet opened from this one handles its own keys
      if (e.key === 'Escape') close();
      if (e.key === 'Tab' && el) {
        const f = [
          ...el.querySelectorAll<HTMLElement>(
            'input,textarea,select,button,[href],[tabindex]:not([tabindex="-1"])',
          ),
        ].filter((x) => !x.hasAttribute('disabled'));
        if (!f.length) return;
        const first = f[0]!;
        const last = f[f.length - 1]!;
        const wrapTo = e.shiftKey
          ? document.activeElement === first
            ? last
            : null
          : document.activeElement === last
            ? first
            : null;
        if (wrapTo) {
          wrapTo.focus();
          e.preventDefault();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      prev?.focus();
    };
  }, [close, isTop]);

  // drag-to-dismiss (bottom sheet only): follows the finger, closes past 25% or on a flick
  const sheet = !page && matchMedia('(max-width: 639px)').matches;
  const onDown = (e: ReactPointerEvent) => {
    if (!sheet || e.button !== 0) return;
    drag.current = { y: e.clientY, dy: 0, t: e.timeStamp };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || !ref.current) return;
    d.dy = Math.max(0, e.clientY - d.y);
    ref.current.style.transition = 'none';
    ref.current.style.translate = `0 ${d.dy}px`;
  };
  const onUp = (e: ReactPointerEvent) => {
    const d = drag.current;
    drag.current = null;
    const el = ref.current;
    if (!d || !el) return;
    const flick = d.dy / Math.max(1, e.timeStamp - d.t) > 0.6;
    if (d.dy > el.offsetHeight / 4 || (flick && d.dy > 24)) return close();
    el.style.transition = 'translate var(--dur-base) var(--ease-spring)';
    el.style.translate = '';
  };

  return (
    <div
      className={cx(
        'fixed inset-0 z-40 flex justify-center',
        page ? 'sm:items-center sm:p-4' : 'items-end sm:items-center sm:p-4',
      )}
    >
      <div
        aria-hidden
        className={cx(
          'absolute inset-0 bg-black/50',
          closing ? 'animate-fade-out' : 'animate-fade-in',
        )}
        onClick={close}
      />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          'relative flex w-full flex-col bg-surface text-fg shadow-2xl sm:max-h-[90vh] sm:rounded-3xl sm:border sm:border-line',
          page
            ? 'h-full pt-[env(safe-area-inset-top)] sm:h-auto sm:pt-0'
            : 'max-h-[92vh] rounded-t-3xl pb-[env(safe-area-inset-bottom)] sm:pb-0',
          wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
          closing
            ? page
              ? 'max-sm:animate-page-out sm:animate-pop-out'
              : 'max-sm:animate-sheet-out sm:animate-pop-out'
            : page
              ? 'max-sm:animate-page-in sm:animate-pop-in'
              : 'max-sm:animate-sheet-in sm:animate-pop-in',
        )}
      >
        <div
          className={cx('shrink-0 touch-none', !page && 'max-sm:pt-2')}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {!page && (
            <div aria-hidden className="mx-auto h-1.5 w-10 rounded-full bg-line sm:hidden" />
          )}
          <div className="flex items-center gap-2 px-5 pt-3 pb-2 sm:pt-5">
            {page && (
              <Button
                variant="ghost"
                aria-label={t('close')}
                className="-ml-3 min-w-12 sm:hidden"
                onClick={close}
              >
                <Icon name="back" className="size-5" />
              </Button>
            )}
            <h2 className="min-w-0 flex-1 truncate text-xl font-semibold">{title}</h2>
            <Button
              variant="ghost"
              aria-label={t('close')}
              className={cx('-mr-2 min-w-12', page && 'max-sm:hidden')}
              onClick={close}
            >
              <Icon name="x" className="size-5" />
            </Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-5 pt-1 pb-5">
          {children}
        </div>
      </div>
    </div>
  );
}

/** Android-style on/off row. Only opacity and transform animate. */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label
      className={cx(
        'flex min-h-14 items-center gap-4 py-2',
        disabled ? 'opacity-50' : 'cursor-pointer',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-base md:text-sm">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative h-7 w-12 shrink-0 rounded-full border border-line bg-raised"
      >
        <span
          aria-hidden
          className={cx(
            'absolute -inset-px rounded-full bg-brand transition-opacity duration-(--dur-base)',
            checked ? 'opacity-100' : 'opacity-0',
          )}
        />
        <span
          aria-hidden
          className={cx(
            'absolute top-0.5 left-0.5 size-5.5 rounded-full bg-white shadow transition-[translate] duration-(--dur-base) ease-(--ease-spring)',
            checked && 'translate-x-5',
          )}
        />
      </button>
    </label>
  );
}

/** Loading placeholder with a shimmer sweep (static when animations are off). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx('shimmer rounded-xl bg-raised', className)} />;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-muted">
      <span className="size-4 animate-spin rounded-full border-2 border-line border-t-[var(--brand)]" />
      {label}
    </div>
  );
}

const paths: Record<string, string> = {
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zm10 3a3 3 0 100-6 3 3 0 000 6z',
  eyeOff:
    'M3 3l18 18M10.6 5.1A10 10 0 0112 5c6.5 0 10 7 10 7a17 17 0 01-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 005.4-1.6M9.9 9.9a3 3 0 004.2 4.2',
  x: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h10v10H9zM5 15H4V4h11v1',
  lock: 'M6 11h12v9H6zM8 11V7a4 4 0 018 0v4',
  folder: 'M3 6h6l2 2h10v10H3z',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  key: 'M15 7a4 4 0 11-3.9 5H3v3h3v2h3v-2h2.1A4 4 0 0115 7z',
  note: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  env: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5',
  wallet: 'M4 7h15a1 1 0 011 1v11H4zM4 7V6a2 2 0 012-2h10v3M15 12h5v3h-5a1.5 1.5 0 010-3z',
  sync: 'M4 12a8 8 0 0114-5.3L20 9M20 4v5h-5M20 12a8 8 0 01-14 5.3L4 15M4 20v-5h5',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  clock: 'M12 7v5l3 3M12 21a9 9 0 110-18 9 9 0 010 18z',
  search: 'M11 18a7 7 0 110-14 7 7 0 010 14zM21 21l-5-5',
  plus: 'M12 5v14M5 12h14',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  shield: 'M12 3l8 3v6c0 5-3.5 8.5-8 9.5C7.5 20.5 4 17 4 12V6z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  back: 'M15 6l-6 6 6 6',
  chevron: 'M9 6l6 6-6 6',
  fingerprint:
    'M12 11v3c0 2.6-.5 4.9-1.5 7M8.6 8.5A4 4 0 0116 11v3c0 1.6-.2 3.1-.6 4.5M8 11v3c0 1.6-.3 3.1-.9 4.4M5.2 15.6c.2-1.1.3-2.4.3-3.6a6.5 6.5 0 0111.9-3.6M18.4 11.4c.1.3.1.7.1 1 0 2-.2 3.9-.6 5.6M4 8.3A9 9 0 0120.3 8M14.3 21c.3-.9.6-1.9.8-2.9',
  history: 'M3 12a9 9 0 103-6.7M3 4v4h4M12 8v4l3 2',
  tag: 'M3 12V3h9l9 9-9 9z',
  check: 'M5 12l5 5 9-10',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  sort: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4',
  more: 'M12 5h.01M12 12h.01M12 19h.01',
  restore: 'M3 12a9 9 0 103-6.7M3 4v4h4',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11',
  sun: 'M12 16a4 4 0 100-8 4 4 0 000 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
  monitor: 'M3 5h18v11H3zM8 20h8M12 16v4',
  tools: 'M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z',
  box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  alert:
    'M12 9v4M12 17h.01M10.3 3.9L2 18a2 2 0 001.7 3h16.6a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
};

export function Icon({
  name,
  className,
}: {
  name: keyof typeof paths | string;
  className?: string;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className={cx('size-4 shrink-0', className)}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name] ?? paths.file} />
    </svg>
  );
}

/** Press ripple on any `.ripple` element: a circle grows from the pointer (see styles.css).
 *  One document listener; returns its remover. */
export function installRipple(): () => void {
  const down = (e: PointerEvent) => {
    const el = (e.target as Element | null)?.closest<HTMLElement>('.ripple');
    if (!el || (el as HTMLButtonElement).disabled) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--rx', `${e.clientX - r.left}px`);
    el.style.setProperty('--ry', `${e.clientY - r.top}px`);
    el.style.setProperty('--rs', `${Math.hypot(r.width, r.height) * 2}px`);
    el.classList.remove('rippling');
    void el.offsetWidth; // restart the animation on a quick second press
    el.classList.add('rippling');
  };
  const end = (e: AnimationEvent) => {
    if (e.animationName === 'ripple') (e.target as Element).classList.remove('rippling');
  };
  document.addEventListener('pointerdown', down);
  document.addEventListener('animationend', end);
  return () => {
    document.removeEventListener('pointerdown', down);
    document.removeEventListener('animationend', end);
  };
}

/** Vibration patterns (ms). Android needs the VIBRATE permission; elsewhere a no-op. */
const HAPTIC = { light: 12, warning: [40, 60, 40, 60, 40], success: [16, 70, 28] };
export function haptic(kind: keyof typeof HAPTIC) {
  try {
    navigator.vibrate?.(HAPTIC[kind]);
  } catch {
    /* no vibrator */
  }
}

/** A motion token in ms (0 when animations are off), to wait for an animation to finish. */
export function motionMs(token: 'fast' | 'base' | 'slow'): number {
  return (
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--dur-${token}`)) || 0
  );
}
export const settle = (token: 'fast' | 'base' | 'slow') =>
  new Promise<void>((r) => setTimeout(r, motionMs(token)));

export function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1 << 20) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1 << 30) return `${(n / (1 << 20)).toFixed(1)} MB`;
  return `${(n / (1 << 30)).toFixed(2)} GB`;
}

export const fmtDate = (ms?: number) => (ms ? new Date(ms).toLocaleString() : '—');
export const fmtDay = (ms?: number) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
