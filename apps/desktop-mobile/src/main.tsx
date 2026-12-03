import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getSodium } from '@vault/core';
import { App, lockdownNetwork, quietConsole } from '@vault/ui';
import '@vault/ui/styles.css';
import { tauriPlatform } from './platform-tauri.ts';

await getSodium();
if (import.meta.env.PROD) {
  // Tauri IPC then uses postMessage (its fetch-based transport is refused: CSP connect-src 'none')
  lockdownNetwork();
  quietConsole();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App platform={tauriPlatform} />
  </StrictMode>,
);
