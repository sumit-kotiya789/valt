import { defineConfig } from '@playwright/test';

// Drives the real desktop build (WebView2 on Windows) over CDP. See e2e/desktop.spec.ts.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 1,
  reporter: 'list',
});
