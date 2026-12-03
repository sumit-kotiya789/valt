/**
 * Defence in depth on top of CSP connect-src 'none': replace every network API in the
 * page's global scope with one that throws. Call once at startup in production builds.
 */
export function lockdownNetwork(): void {
  const deny = () => {
    throw new Error('network access is disabled');
  };
  const g = globalThis as unknown as Record<string, unknown>;
  for (const k of [
    'fetch',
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
