/**
 * Single rebranding point. Name, logo, colours and the app identifier all come from here.
 * Tauri's productName/identifier are synced from this file by
 * apps/desktop-mobile/scripts/sync-branding.mjs (run automatically before builds).
 */
export const branding = {
  appName: 'Vault',
  shortName: 'Vault',
  description: 'Offline encrypted vault for secrets and files',
  /** Reverse-DNS id for desktop/Android packages. Change before first release; changing later breaks upgrades. */
  identifier: 'dev.local.vault',
  /** Placeholder logo: any square SVG works. Keep it self-contained (no external refs). */
  /** Heera the sea turtle; the plate on his shell is a diamond with a keyhole. */
  logoSvg:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0e7490"/><path d="M15 41q-5 6-3 11q6-2 9-9zM41 42q7 4 8 10q-7-1-11-8z" fill="#86efac"/><circle cx="51" cy="32" r="7.5" fill="#86efac"/><circle cx="53.5" cy="30.5" r="1.6" fill="#0b2530"/><path d="M8 42C9 24 20 14 31 14S53 24 54 42Q31 48 8 42z" fill="#2dd4bf" stroke="#0b5e57" stroke-width="2.5"/><path d="M31 19l8 9-8 12-8-12z" fill="#a5f3fc" stroke="#0e7490" stroke-width="2"/><circle cx="31" cy="27" r="2.6" fill="#0e7490"/><path d="M29.8 28.6h2.4l.8 5h-4z" fill="#0e7490"/></svg>',
  colors: {
    primary: '#0e7490',
    primaryHover: '#155e75',
    danger: '#dc2626',
    warning: '#d97706',
    success: '#16a34a',
  },
} as const;

export type Branding = typeof branding;
