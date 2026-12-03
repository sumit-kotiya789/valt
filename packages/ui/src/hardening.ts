/**
 * Defence in depth on top of CSP connect-src 'none': replace every network API in the
 * page's global scope with one that throws. Call once at startup in production builds.
 */
export function lockdownNetwork(): void {
  const deny = () => {
    throw new Error('network access is disabled');
  };
  const g = globalThis as unknown as Record<string, unknown>;
  // fetch rejects (like a real network failure) instead of throwing synchronously: callers
  // with a fallback, such as Tauri's IPC (custom protocol -> postMessage), keep working.
  if ('fetch' in g)
    Object.defineProperty(g, 'fetch', {
      value: () => Promise.reject(new TypeError('network access is disabled')),
      writable: false,
      configurable: false,
    });
  for (const k of [
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'WebTransport',
    'RTCPeerConnection',
  ])
    if (k in g) Object.defineProperty(g, k, { value: deny, writable: false, configurable: false });
  if (typeof navigator !== 'undefined' && 'sendBeacon' in navigator)
    Object.defineProperty(navigator, 'sendBeacon', { value: () => false, configurable: false });
}

/** Production console: errors only, and only codes/fixed strings ever reach it. */
export function quietConsole(): void {
  // eslint-disable-next-line no-console -- silencing, not logging
  for (const k of ['log', 'info', 'debug', 'warn', 'trace'] as const) console[k] = () => {};
}
