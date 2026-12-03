import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { branding } from '../../branding.config.ts';

// CSP for this shell lives in src-tauri/tauri.conf.json (Tauri injects it with nonces).
export default defineConfig({
  base: './',
  clearScreen: false,
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'vault-branding',
      transformIndexHtml: (html) => html.replace(/%APP_NAME%/g, branding.appName),
    },
  ],
  worker: { format: 'es' },
  server: { port: 1420, strictPort: true, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    sourcemap: false,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 4000,
  },
});
