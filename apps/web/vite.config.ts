import { createHash } from 'node:crypto';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';
import { branding } from '../../branding.config.ts';

/** Strict CSP. Injected only into production HTML so the dev server's HMR socket still works. */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function pwa(): Plugin {
  return {
    name: 'vault-pwa',
    apply: 'build',
    transformIndexHtml: (html) =>
      html
        .replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
        .replace(/%APP_NAME%/g, branding.appName),
    generateBundle(_, bundle) {
      this.emitFile({ type: 'asset', fileName: 'icon.svg', source: branding.logoSvg });
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: JSON.stringify({
          name: branding.appName,
          short_name: branding.shortName,
          description: branding.description,
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#ffffff',
          theme_color: branding.colors.primary,
          icons: [
            { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
          ],
        }),
      });
      // Service worker: caches exactly the app shell produced by this build, nothing else.
      const files = [
        './',
        './index.html',
        './icon.svg',
        './manifest.webmanifest',
        ...Object.keys(bundle).map((f) => `./${f}`),
      ];
      const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `/* app-shell cache only — never caches or sends user data */
const CACHE = 'vault-shell-${version}';
const SHELL = ${JSON.stringify(files)};
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((r) => r || (e.request.mode === 'navigate' ? caches.match('./index.html') : fetch(e.request))));
});
`,
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), pwa()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: false,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 4000,
  },
  preview: {
    // CSP comes from the <meta> tag (a header here would also bind sw.js and block its shell caching)
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  },
});
