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
  logoSvg:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#4f46e5"/><path d="M32 14l14 6v10c0 9-6 17-14 20-8-3-14-11-14-20V20z" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/><circle cx="32" cy="31" r="4" fill="#fff"/><path d="M32 35v7" stroke="#fff" stroke-width="4" stroke-linecap="round"/></svg>',
  colors: {
    primary: '#4f46e5',
    primaryHover: '#4338ca',
    danger: '#dc2626',
    warning: '#d97706',
    success: '#16a34a',
  },
} as const;

export type Branding = typeof branding;
