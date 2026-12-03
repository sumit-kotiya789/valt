import { useEffect } from 'react';
import { branding } from '../../../branding.config.ts';
import type { Platform } from './platform.ts';
import { AppProvider, useApp } from './state.tsx';
import { Main } from './screens/Main.tsx';
import { StartScreen, Unlock } from './screens/Start.tsx';

function Router() {
  const { session, locked } = useApp();
  if (!session) return <StartScreen />;
  if (locked || session.vault.locked || session.vault.needsNewPassword) return <Unlock />;
  return <Main />;
}

export function App({ platform }: { platform: Platform }) {
  useEffect(() => {
    const s = document.documentElement.style;
    s.setProperty('--brand', branding.colors.primary);
    s.setProperty('--brand-hover', branding.colors.primaryHover);
    s.setProperty('--danger', branding.colors.danger);
    s.setProperty('--warn', branding.colors.warning);
    s.setProperty('--ok', branding.colors.success);
    document.title = branding.appName;
  }, []);
  return (
    <AppProvider platform={platform}>
      <Router />
    </AppProvider>
  );
}
