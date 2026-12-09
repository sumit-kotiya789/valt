import { useEffect } from 'react';
import { branding } from '../../../branding.config.ts';
import type { Platform } from './platform.ts';
import { AppProvider, useApp } from './state.tsx';
import { Main } from './screens/Main.tsx';
import { Ocean } from './screens/Ocean.tsx';
import { Screen, StartScreen, Unlock } from './screens/Start.tsx';
import { installRipple } from './ui.tsx';
import { hasWebGL } from './world/bus.ts';
import { World } from './world/World.tsx';

function Router() {
  const { session, locked } = useApp();
  // Each screen is a <Screen> (a keyed ViewTransition): the old one exits, the new one enters.
  // StartScreen wraps its own sub-screens, so these are never nested.
  if (!session) return <StartScreen />;
  if (locked || session.vault.locked || session.vault.needsNewPassword)
    return (
      <Screen key="unlock">
        <Unlock />
      </Screen>
    );
  return (
    <Screen key="main">
      <Main />
    </Screen>
  );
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
    return installRipple();
  }, []);
  return (
    <AppProvider platform={platform}>
      <Backdrop />
      <Router />
    </AppProvider>
  );
}

/** Jalraj's 3D world when it is on and the device can draw it; the 2D ocean otherwise. */
function Backdrop() {
  const { prefs } = useApp();
  return prefs.view === '3d' && hasWebGL() ? <World /> : <Ocean />;
}
