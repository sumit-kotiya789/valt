// Manual Android smoke test against a running emulator/device with the DEBUG APK installed
// (WebView debugging is on only in debug builds). Drives the web view over CDP and the
// system file picker (DocumentsUI) with uiautomator, then pulls the vault and verifies it
// with the CLI.
//
//   adb install -r app-universal-debug.apk
//   node apps/desktop-mobile/e2e/android-smoke.mjs
//
// Needs: adb on PATH or ADB=path, Playwright (devDependency of this package).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _android } from '@playwright/test';

const ADB = process.env.ADB ?? 'adb';
const PKG = 'dev.local.vault';
const PW = 'android smoke password 123';
const NAME = `smoke${Date.now() % 100000}`;
const root = fileURLToPath(new URL('../../../', import.meta.url));
const adb = (...a) => execFileSync(ADB, a, { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`ok - ${msg}`);
};

/** Tap the first on-screen element whose text/desc matches `re` (system UI, not the web view). */
async function tapNative(re, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml');
    const xml = adb('shell', 'cat', '/sdcard/ui.xml');
    for (const m of xml.matchAll(/<node [^>]*>/g)) {
      const n = m[0];
      const label = /text="([^"]*)"/.exec(n)?.[1] || /content-desc="([^"]*)"/.exec(n)?.[1] || '';
      const b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n);
      if (b && re.test(label) && /clickable="true"|enabled="true"/.test(n)) {
        const [x, y] = [(+b[1] + +b[3]) >> 1, (+b[2] + +b[4]) >> 1];
        adb('shell', 'input', 'tap', String(x), String(y));
        return label;
      }
    }
    await sleep(1000);
  }
  throw new Error(`native element ${re} not found`);
}

/** A fill leaves the soft keyboard up, and Playwright taps a panned viewport off target. */
async function hideKeyboard(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForFunction(
    () => innerHeight - visualViewport.height < 2 && visualViewport.offsetTop === 0,
  );
}

async function connect() {
  const [device] = await _android.devices();
  if (!device) throw new Error('no adb device');
  const webview = await device.webView({ pkg: PKG }, { timeout: 60_000 });
  const page = await webview.page();
  return { browser: device, page };
}

const invoke = (page, cmd, args) =>
  page.evaluate(
    async ([c, a]) => {
      try {
        return { ok: true, v: await window.__TAURI_INTERNALS__.invoke(c, a) };
      } catch (e) {
        return { ok: false, v: String(e) };
      }
    },
    [cmd, args],
  );

adb('shell', 'am', 'force-stop', PKG);
adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`);
await sleep(8000);
let { browser, page } = await connect();
await page.getByRole('button', { name: 'Create new vault' }).waitFor({ timeout: 60_000 });
ok(true, 'app starts and renders the start screen');

ok(/\bSECURE\b/.test(adb('shell', 'dumpsys', 'window', 'windows')), 'FLAG_SECURE on the window');
ok((await invoke(page, 'recent_list')).ok, 'IPC works (postMessage transport)');
for (const [cmd, args] of [
  ['fs_open', { path: '/data/data/dev.local.vault/shared_prefs/x.xml', mode: 'r' }],
  [
    'fs_open',
    { path: 'content://com.android.externalstorage.documents/document/primary%3Ax', mode: 'r' },
  ],
  ['fs_exists', { path: '/sdcard/Download' }],
  ['plugin:vaultnative|openFd', { uri: 'content://x', mode: 'r' }],
  ['plugin:vaultnative|bioLoad', { id: 'x' }],
]) {
  const r = await invoke(page, cmd, args);
  ok(!r.ok, `${cmd} refused for unpicked target`);
}
const net = await page.evaluate(async () => {
  try {
    await fetch('https://example.com');
    return 'fetch ok';
  } catch {
    return 'fetch blocked';
  }
});
ok(net === 'fetch blocked', 'fetch blocked in the web view');

// ---- create a vault through SAF
await page.getByRole('button', { name: 'Create new vault' }).click();
await page.getByLabel('Vault name').fill(NAME);
await page.getByLabel('Master password', { exact: true }).fill(PW);
await page.getByLabel('Confirm password').fill(PW);
await hideKeyboard(page);
await page.getByRole('button', { name: 'Next' }).click();
console.log('  picker:', await tapNative(/^(SAVE|Save)$/));
await page.getByTestId('recovery-key').waitFor({ timeout: 60_000 });
ok(true, 'vault created through ACTION_CREATE_DOCUMENT');
await page.getByText('I have stored the recovery key').click();
await page.getByRole('button', { name: 'Next' }).click();
await page.getByRole('button', { name: 'Create backup' }).click();
console.log('  picker:', await tapNative(/^(SAVE|Save)$/));
await page.getByText('Your vault is empty').or(page.getByTestId('item-list')).waitFor();
ok(true, 'first backup written through SAF and verified');

// ---- add an item, save (copy-into-document + read-back compare), lock/unlock
await page.getByTestId('new').click();
await page.getByRole('menuitem', { name: 'Env set' }).click();
const d = page.getByRole('dialog', { name: 'New env set' });
await d.getByLabel('Project').fill('mobile');
await d.getByLabel('Environment').fill('prod');
await d.getByLabel('Paste .env contents').fill('TOKEN=from-android\n');
await hideKeyboard(page);
await d.getByRole('button', { name: 'Save', exact: true }).click();
await page.getByTestId('env-table').waitFor();
await sleep(4000); // autosave
// phones show the item full screen; Android Back returns to the list (and must not leave the app)
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK');
await page.getByTestId('lock').click();
ok(true, 'Back closes the item instead of leaving the app');
await page.getByLabel('Master password').fill(PW);
await hideKeyboard(page);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.getByTestId('env-table').or(page.getByTestId('item-list')).waitFor();
ok(true, 'lock/unlock with saved changes');

// ---- reopen from recents after an app restart (persisted SAF grant)
await browser.close().catch(() => {});
adb('shell', 'am', 'force-stop', PKG);
adb('shell', 'am', 'start', '-n', `${PKG}/.MainActivity`);
await sleep(8000);
({ browser, page } = await connect());
await page
  .getByRole('button', { name: new RegExp(NAME) })
  .first()
  .click({ timeout: 60_000 });
await page.getByLabel('Master password').fill(PW);
await hideKeyboard(page);
await page.getByRole('button', { name: 'Unlock', exact: true }).click();
await page.getByText('mobile').filter({ visible: true }).first().waitFor({ timeout: 60_000 });
ok(true, 'recent vault reopens after restart (persisted grant)');
await browser.close().catch(() => {});

// ---- pull the document and verify it with the CLI
const dir = mkdtempSync(join(tmpdir(), 'vault-android-'));
try {
  const local = join(dir, `${NAME}.vault`);
  adb('pull', `/sdcard/Download/${NAME}.vault`, local);
  const out = execFileSync(
    process.execPath,
    [join(root, 'packages/cli/src/main.ts'), 'verify', local, '--deep'],
    { env: { ...process.env, VAULT_PASSWORD: PW }, encoding: 'utf8' },
  );
  ok(out.includes('PASS'), 'pulled vault passes CLI verify --deep');
  const ls = execFileSync(
    process.execPath,
    [join(root, 'packages/cli/src/main.ts'), 'ls', local, '--json'],
    { env: { ...process.env, VAULT_PASSWORD: PW }, encoding: 'utf8' },
  );
  ok(ls.includes('mobile'), 'saved env set is in the file');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log('android smoke: all passed');
