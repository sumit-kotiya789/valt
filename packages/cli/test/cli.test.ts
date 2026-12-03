import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const TMP = fileURLToPath(new URL('../../../.tmp-test/', import.meta.url));
const run = promisify(execFile);
const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));
let dir: string;
const env = {
  ...process.env,
  VAULT_PASSWORD: 'cli test password',
  VAULT_EXPORT_PASSWORD: 'export pass phrase',
  VAULT_NEW_PASSWORD: 'new device password',
};
const vault = (args: string[], extra: Record<string, string> = {}) =>
  run(process.execPath, [MAIN, ...args], { cwd: dir, env: { ...env, ...extra } });

beforeAll(async () => {
  await mkdir(TMP, { recursive: true });
  dir = await mkdtemp(join(TMP, 'cli-'));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe('vault CLI', () => {
  it('create, add, ls, get, export, import (new + merge), verify', async () => {
    await vault(['create', 'a.vault', '--kdf', 'test']);
    await writeFile(join(dir, 'notes.md'), '# secret plans');
    await writeFile(join(dir, '.env'), 'TOKEN=abc\n');
    await vault(['add', 'a.vault', 'notes.md', '--folder', 'docs']);
    await vault(['add-env', 'a.vault', '.env', '--project', 'api', '--env', 'prod']);
    const ls = JSON.parse((await vault(['ls', 'a.vault', '--json'])).stdout) as { title: string }[];
    expect(ls.map((i) => i.title).sort()).toEqual(['api prod', 'notes.md']);
    await vault(['get', 'a.vault', 'notes.md', '-o', 'out.md']);
    expect(await readFile(join(dir, 'out.md'), 'utf8')).toBe('# secret plans');
    expect((await vault(['verify', 'a.vault', '--deep'])).stdout).toContain('OK: 2 items');

    await vault(['export', 'a.vault', 'e.vault']);
    await expect(
      vault(['import', 'x.vault', 'e.vault'], { VAULT_EXPORT_PASSWORD: 'wrong wrong wrong' }),
    ).rejects.toThrow(/Wrong password/);
    await vault(['import', 'b.vault', 'e.vault', '--mode', 'new', '--kdf', 'test']);
    const lsb = JSON.parse(
      (await vault(['ls', 'b.vault', '--json'], { VAULT_PASSWORD: env.VAULT_NEW_PASSWORD })).stdout,
    );
    expect(lsb).toHaveLength(2);
    // the export is not openable with the source master password
    await expect(vault(['ls', 'e.vault'])).rejects.toThrow(/Wrong password/);
    const merged = (await vault(['import', 'a.vault', 'e.vault', '--mode', 'merge'])).stdout;
    expect(merged).toContain('"identical":2');
  });

  it('secrets never appear in output or errors', async () => {
    const r = await vault(['ls', 'a.vault', '--json']);
    expect(r.stdout + r.stderr).not.toContain(env.VAULT_PASSWORD);
    const bad = await vault(['ls', 'a.vault'], { VAULT_PASSWORD: 'guess-guess-guess' }).catch(
      (e: { stderr: string }) => e,
    );
    expect((bad as { stderr: string }).stderr).not.toContain('guess-guess-guess');
  });

  it('verify exits non-zero on a damaged file', async () => {
    const b = await readFile(join(dir, 'a.vault'));
    b[400]! ^= 1;
    await writeFile(join(dir, 'bad.vault'), b);
    await expect(vault(['verify', 'bad.vault', '--deep'])).rejects.toMatchObject({ code: 2 });
  });
});
