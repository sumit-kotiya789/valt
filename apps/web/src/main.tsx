import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { getSodium } from '@vault/core';
import { App, lockdownNetwork, quietConsole } from '@vault/ui';
import '@vault/ui/styles.css';
import { webPlatform } from './platform-web.ts';

await getSodium();
if (import.meta.env.PROD) {
  lockdownNetwork();
  quietConsole();
  if ('serviceWorker' in navigator && isSecureContext)
    navigator.serviceWorker.register('./sw.js').catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App platform={webPlatform} />
  </StrictMode>,
);
