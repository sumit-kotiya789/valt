/**
 * End-to-end tests against the real Tauri desktop executable (Windows/WebView2), driven over
 * WebView2's remote debugging port:
 *  - security: IPC allowlist, ACL, CSP and navigation guards, checked from inside the web view;
 *  - files: a vault handed to the app on the command line (as a file association would) is
 *    unlocked, read, changed and saved through the Rust file commands, then checked by the CLI.
 *
 *   VAULT_DESKTOP_EXE=<path to vault-app.exe> pnpm --filter @vault/desktop-mobile test:e2e
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';

const exe = process.env.VAULT_DESKTOP_EXE ?? '';
const PORT = 9333;
const PW = 'desktop e2e password 123';
const root = fileURLToPath(new URL('../../../', import.meta.url));
let app: ChildProcess | undefined;
let browser: Browser | undefined;
let page: Page;

test.skip(process.platform !== 'win32' || !existsSync(exe), 'set VAULT_DESKTOP_EXE (Windows)');
test.describe.configure({ mode: 'serial' });

async function launch(args: string[] = []) {
  app = spawn(exe, args, {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    },
    stdio: ['ignore', 'ignore', 'inherit'], // a panic or WebView2 error shows in the CI log
  });
  browser = undefined;
  for (let i = 0; i < 60 && !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(async () => {
      await new Promise((r) => setTimeout(r, 500));
      return undefined;
    });
  }
  if (!browser)
    throw new Error(`app did not expose CDP (exit code ${app.exitCode ?? 'none, still running'})`);
  const ctx = browser.contexts()[0]!;
  page = ctx.pages()[0] ?? (await ctx.waitForEvent('page'));
}

async function quit() {
  await browser?.close().catch(() => {});
  const p = app;
  app = undefined;
  if (p && p.exitCode === null && p.signalCode === null) {
    const gone = new Promise((r) => p.once('exit', r));
    p.kill();
    await gone;
  }
}

const cli = (args: string[]) =>
  execFileSync(process.execPath, [join(root, 'packages/cli/src/main.ts'), ...args], {
    env: { ...process.env, VAULT_PASSWORD: PW },
    encoding: 'utf8',
  });

type Invoke = (cmd: string, args?: object) => Promise<unknown>;
const invoke = (cmd: string, args?: object) =>
  page.evaluate(
    async ([c, a]) => {
      const i = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
        .__TAURI_INTERNALS__.invoke;
      try {
        return { ok: true, v: await i(c as string, a as object) };
      } catch (e) {
        return { ok: false, v: String(e) };
      }
    },
    [cmd, args] as const,
  );

test.describe('security', () => {
  test.beforeAll(async () => {
    await launch();
    await expect(page.getByRole('button', { name: 'Create new vault' })).toBeVisible();
  });
  test.afterAll(quit);

  test('IPC works over the postMessage transport', async () => {
    expect(await invoke('recent_list')).toMatchObject({ ok: true });
  });

  test('files the user did not pick are refused', async () => {
    for (const [cmd, args] of [
      ['fs_open', { path: 'C:/Windows/win.ini', mode: 'r' }],
      ['fs_exists', { path: 'C:/Windows/win.ini' }],
      ['fs_open', { path: 'C:/Users/Public/x.vault', mode: 'w' }],
      ['fs_rename', { from: 'C:/a.vault', to: 'C:/b.vault' }],
      ['fs_remove', { path: 'C:/a.vault' }],
      ['recent_open', { path: 'C:/Windows/win.ini' }],
    ] as const) {
      const r = await invoke(cmd, args);
      expect(r.ok && r.v !== null, `${cmd} must be refused`).toBe(false);
    }
  });

  test('plugin JS APIs are not granted', async () => {
    for (const cmd of [
      'plugin:dialog|open',
      'plugin:opener|open_path',
      'plugin:opener|open_url',
      'plugin:fs|read_file',
      'plugin:shell|execute',
      'plugin:http|fetch',
    ]) {
      const r = await invoke(cmd, { path: 'C:/Windows/win.ini', url: 'https://example.com' });
      expect(r.ok, `${cmd} must be refused`).toBe(false);
    }
  });

  test('network is blocked and navigation is pinned to the app', async () => {
    const r = await page.evaluate(async () => {
      const out: string[] = [];
      try {
        await fetch('https://example.com');
        out.push('fetch ok');
      } catch {
        out.push('fetch blocked');
      }
      try {
        new WebSocket('wss://example.com');
        out.push('ws ok');
      } catch {
        out.push('ws blocked');
      }
      out.push(window.open('https://example.com') ? 'popup ok' : 'popup blocked');
      return out;
    });
    expect(r).toEqual(['fetch blocked', 'ws blocked', 'popup blocked']);
    const origin = new URL(page.url()).origin;
    await page.evaluate(() => (location.href = 'https://example.com/')).catch(() => {});
    await page.waitForTimeout(1500);
    expect(new URL(page.url()).origin).toBe(origin);
  });

  test('the served document carries the strict CSP', async () => {
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.request().resourceType() === 'document'),
      page.reload(),
    ]);
    const csp = (await res.allHeaders())['content-security-policy'] ?? '';
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('ipc:');
    await expect(page.getByRole('button', { name: 'Create new vault' })).toBeVisible();
  });
});

test.describe('files', () => {
  const dir = join(root, '.tmp-test', `desktop-e2e-${Date.now()}`);
  const file = join(dir, 'e2e.vault');

  test.beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'hello.txt'), 'hello from the cli');
    cli(['create', file, '--kdf', 'test']);
    cli(['add', file, join(dir, 'hello.txt')]);
    await launch([file]);
  });
  test.afterAll(async () => {
    await quit();
    rmSync(dir, { recursive: true, force: true });
  });

  test('open from argv, read, add, save crash-safely, verify with the CLI', async () => {
    // the OS-provided path goes straight to unlock
    await page.getByLabel('Master password').fill(PW);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByRole('option', { name: /hello\.txt/ }).click();
    await expect(page.getByText('hello from the cli')).toBeVisible();

    // add a file (ciphertext goes to the staging file in the app cache dir), then save
    await page.getByTestId('file-input').setInputFiles({
      name: 'second.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('second file via tauri'),
    });
    await page.getByRole('option', { name: /second\.txt/ }).click();
    await expect(page.getByText('second file via tauri')).toBeVisible();
    await page.keyboard.press('Control+s');
    // done = previous generation kept as .bak and no tmp left behind
    await expect
      .poll(() => existsSync(`${file}.bak`) && !existsSync(`${file}.tmp`), { timeout: 15_000 })
      .toBe(true);

    // another file after that save: the save disposed the staging file, so this needs a new one
    await page.getByTestId('file-input').setInputFiles({
      name: 'third.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('third file after a save'),
    });
    await page.getByRole('option', { name: /third\.txt/ }).click();
    await expect(page.getByText('third file after a save')).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect
      .poll(
        () => {
          try {
            return cli(['ls', file, '--json']).includes('third.txt');
          } catch {
            return false; // read between the two renames
          }
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    // lock + unlock re-reads the saved file with the session's header
    await page.getByTestId('lock').click();
    await page.getByLabel('Master password').fill(PW);
    await page.getByRole('button', { name: 'Unlock' }).click();
    await page.getByRole('option', { name: /third\.txt/ }).click();
    await expect(page.getByText('third file after a save')).toBeVisible();
    await page.getByTestId('lock').click();
    await expect(page.getByRole('button', { name: 'Unlock' })).toBeVisible();
    await quit();

    const titles = JSON.parse(cli(['ls', file, '--json'])).map((i: { title: string }) => i.title);
    expect(titles.sort()).toEqual(['hello.txt', 'second.txt', 'third.txt']);
    expect(cli(['verify', file, '--deep'])).toContain('PASS');
  });
});
