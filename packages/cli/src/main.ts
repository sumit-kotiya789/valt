#!/usr/bin/env node
/**
 * vault CLI — exercises the core from a terminal.
 * Secrets come from env vars (VAULT_PASSWORD, VAULT_NEW_PASSWORD, VAULT_EXPORT_PASSWORD,
 * VAULT_RECOVERY_KEY) or a hidden prompt. They are never accepted as CLI arguments
 * (shell history / process lists would leak them).
 */
import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  getSodium,
  isVaultError,
  KDF_PRESETS,
  openVaultFile,
  saveVaultFile,
  writeCopy,
  verifyVault,
  exportVault,
  openExport,
  importAsNewVault,
  mergeInto,
  replaceContent,
  parseEnv,
  serializeEnv,
  searchItems,
  readStructure,
  generateKeyfile,
  Vault,
  type ConflictPolicy,
  type Item,
} from '@vault/core';
import { fileSink, fileSource, fileStaging, nodeFs } from './nodefs.ts';

const KDFS: Record<string, { opslimit: number; memlimit: number }> = {
  ...KDF_PRESETS,
  test: { opslimit: 1, memlimit: 8 * 1024 * 1024 }, // tests only
};

async function prompt(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error(`${label}: set it via environment variable (stdin is not a TTY)`);
  }
  process.stdout.write(`${label}: `);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  let s = '';
  return new Promise((resolve, reject) => {
    const on = (b: Buffer) => {
      for (const ch of b.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          process.stdin.off('data', on);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write('\n');
          return resolve(s);
        }
        if (ch === '\u0003') return reject(new Error('cancelled'));
        if (ch === '\u007f') s = s.slice(0, -1);
        else s += ch;
      }
    };
    process.stdin.on('data', on);
  });
}

const secret = async (env: string, label: string) => process.env[env] ?? (await prompt(label));

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: 'string' },
    keyfile: { type: 'string' },
    'new-keyfile': { type: 'string' },
    kdf: { type: 'string', default: 'standard' },
    folder: { type: 'string' },
    project: { type: 'string' },
    env: { type: 'string' },
    out: { type: 'string', short: 'o' },
    query: { type: 'string', short: 'q' },
    trash: { type: 'boolean' },
    purge: { type: 'boolean' },
    deep: { type: 'boolean' },
    mode: { type: 'string' },
    conflict: { type: 'string', default: 'keep-both' },
    'with-recovery': { type: 'boolean' },
    'allow-weak': { type: 'boolean' },
    json: { type: 'boolean' },
  },
});
const [cmd, file, ...rest] = positionals;

const keyfile = async (p = o.keyfile) => (p ? new Uint8Array(await readFile(p)) : null);

async function openVault(path = file!) {
  const r = await openVaultFile(
    nodeFs,
    path,
    { password: await secret('VAULT_PASSWORD', 'Master password'), keyfile: await keyfile() },
    { staging: await fileStaging(path) },
  );
  for (const a of r.attempts) console.error(`warning: ${a.path}: ${a.error}`);
  if (r.recovered) console.error(`warning: finished an interrupted save from ${r.recovered}`);
  else if (r.openedFrom !== path) console.error(`warning: opened fallback copy ${r.openedFrom}`);
  const purged = r.vault.purgeExpiredTrash();
  if (purged) console.error(`${purged} item(s) older than the trash retention were purged`);
  return r;
}

function findItem(v: Vault, ref: string): Item {
  const hit =
    v.index.items[ref] ??
    Object.values(v.index.items).find((i) => i.id.startsWith(ref) || i.title === ref);
  if (!hit) throw new Error('no such item');
  return hit;
}

async function folderByPath(v: Vault, path?: string): Promise<string | null> {
  if (!path) return null;
  let parent: string | null = null;
  for (const name of path.split('/').filter(Boolean)) {
    const f = Object.values(v.index.folders).find(
      (x) => x.parentId === parent && x.name === name && !x.deletedAt,
    );
    parent = (f ?? v.createFolder(name, parent)).id;
  }
  return parent;
}

async function* walk(p: string): AsyncGenerator<string> {
  if ((await stat(p)).isDirectory()) for (const e of await readdir(p)) yield* walk(join(p, e));
  else yield p;
}

const fmtSize = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1 << 20
      ? `${(n / 1024).toFixed(1)} KiB`
      : `${(n / (1 << 20)).toFixed(1)} MiB`;
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);

async function main() {
  await getSodium();
  switch (cmd) {
    case 'create': {
      let kf: Uint8Array | null = null;
      if (o['new-keyfile']) {
        kf = generateKeyfile();
        await writeFile(o['new-keyfile'], kf, { flag: 'wx' });
      }
      const password = await secret('VAULT_PASSWORD', 'New master password');
      const { vault, recoveryKey } = await Vault.create({
        name: o.name ?? basename(file!, '.vault'),
        password,
        keyfile: kf,
        kdf: KDFS[o.kdf!] ?? KDF_PRESETS.standard,
        allowWeak: !!o['allow-weak'],
        staging: await fileStaging(file!),
      });
      if (await nodeFs.exists(file!)) throw new Error('file exists');
      await saveVaultFile(nodeFs, file!, vault);
      console.log('Created', file);
      console.log('\nRECOVERY KEY (shown once — print it or write it down, store it offline):\n');
      console.log('  ' + recoveryKey + '\n');
      await vault.close();
      return;
    }
    case 'info': {
      const src = await fileSource(file!);
      const { header } = await readStructure(src);
      await src.close?.();
      console.log(
        JSON.stringify(
          {
            size: src.size,
            kdf: { opslimit: header.kdf.opslimit, memlimitMiB: header.kdf.memlimit >> 20 },
            keyfileRequired: header.keyfileRequired,
            hasRecovery: !!header.recovery,
            createdAt: new Date(header.createdAt).toISOString(),
          },
          null,
          2,
        ),
      );
      return;
    }
    case 'ls': {
      const { vault } = await openVault();
      const items = searchItems(vault.index, { query: o.query ?? '', trash: !!o.trash });
      if (o.json)
        console.log(
          JSON.stringify(items.map((i) => ({ id: i.id, title: i.title, kind: i.data.kind }))),
        );
      else
        for (const i of items) {
          const path = vault
            .folderPath(i.folderId)
            .map((f) => f.name)
            .join('/');
          console.log(
            `${i.id.slice(0, 8)}  ${i.data.kind.padEnd(10)} ${(path ? path + '/' : '') + i.title}${i.data.kind === 'file' ? '  ' + fmtSize(i.data.size) : ''}`,
          );
        }
      await vault.close();
      return;
    }
    case 'add': {
      const { vault, openedFrom } = await openVault();
      const folderId = await folderByPath(vault, o.folder);
      let n = 0;
      for (const p of rest)
        for await (const f of walk(p)) {
          const st = await stat(f);
          await vault.addFile({
            name: basename(f),
            mtime: st.mtimeMs,
            data: createReadStream(f, { highWaterMark: 1 << 20 }) as AsyncIterable<Uint8Array>,
            folderId,
          });
          n++;
        }
      await saveVaultFile(nodeFs, file!, vault, { openedFrom });
      console.log(`added ${n} file(s)`);
      await vault.close();
      return;
    }
    case 'add-env': {
      const { vault, openedFrom } = await openVault();
      const vars = parseEnv(await readFile(rest[0]!, 'utf8'));
      const project = o.project ?? 'default';
      const environment = o.env ?? 'dev';
      vault.addItem({
        title: `${project} ${environment}`,
        folderId: await folderByPath(vault, o.folder),
        data: { kind: 'env', project, environment, vars },
      });
      await saveVaultFile(nodeFs, file!, vault, { openedFrom });
      console.log(`added ${vars.length} variables`);
      await vault.close();
      return;
    }
    case 'get': {
      const { vault } = await openVault();
      const it = findItem(vault, rest[0]!);
      if (it.data.kind === 'file') {
        if (!o.out) throw new Error('--out required for files (writes a decrypted copy)');
        const sink = await fileSink(o.out);
        for await (const p of vault.readFile(it.id)) await sink.write(p);
        await sink.close();
        console.log(`wrote decrypted copy to ${o.out}`);
      } else if (it.data.kind === 'env') process.stdout.write(serializeEnv(it.data.vars));
      else console.log(JSON.stringify(it.data, null, 2));
      await vault.close();
      return;
    }
    case 'rm':
    case 'restore': {
      const { vault, openedFrom } = await openVault();
      const it = findItem(vault, rest[0]!);
      if (cmd === 'restore') vault.restoreItem(it.id);
      else if (o.purge) vault.purgeItem(it.id);
      else vault.trashItem(it.id);
      await saveVaultFile(nodeFs, file!, vault, { openedFrom });
      console.log(cmd === 'restore' ? 'restored' : o.purge ? 'purged' : 'moved to trash');
      await vault.close();
      return;
    }
    case 'passwd':
    case 'recover': {
      let r;
      if (cmd === 'recover') {
        const src = await fileSource(file!);
        r = {
          vault: await Vault.open(src, {
            recoveryKey: await secret('VAULT_RECOVERY_KEY', 'Recovery key'),
          }),
          openedFrom: file!,
        };
      } else r = await openVault();
      await r.vault.changePassword(await secret('VAULT_NEW_PASSWORD', 'New master password'), {
        keyfile: await keyfile(o['new-keyfile']),
        allowWeak: !!o['allow-weak'],
      });
      await saveVaultFile(nodeFs, file!, r.vault, { openedFrom: r.openedFrom });
      console.log('master password changed');
      await r.vault.close();
      return;
    }
    case 'compact': {
      const { vault, openedFrom } = await openVault();
      const before = vault.stats().orphanBytes;
      await saveVaultFile(nodeFs, file!, vault, { compact: true, openedFrom });
      console.log(`reclaimed ${fmtSize(before)}`);
      await vault.close();
      return;
    }
    case 'backup': {
      const { vault, openedFrom } = await openVault();
      const out = join(rest[0] ?? '.', `vault-${stamp()}.vault`);
      vault.markBackup();
      await writeCopy(nodeFs, out, vault);
      await saveVaultFile(nodeFs, file!, vault, { openedFrom });
      console.log(`backup written and verified: ${out}`);
      await vault.close();
      return;
    }
    case 'verify': {
      const src = await fileSource(file!);
      const r = await verifyVault(
        src,
        { password: await secret('VAULT_PASSWORD', 'Password'), keyfile: await keyfile() },
        { deep: !!o.deep },
      );
      await src.close?.();
      for (const s of r.steps)
        console.log(`${s.ok ? 'PASS' : 'FAIL'}  ${s.step}${s.detail ? ` — ${s.detail}` : ''}`);
      console.log(
        `${r.ok ? 'OK' : 'FAILED'}: ${r.items} items, ${r.folders} folders, ${r.blobs} blobs, ${fmtSize(r.bytes)}`,
      );
      process.exitCode = r.ok ? 0 : 2;
      return;
    }
    case 'export': {
      const { vault } = await openVault();
      const out = rest[0] ?? `export-${stamp()}.vault`;
      const scope = o.folder ? { folderIds: [(await folderByPath(vault, o.folder))!] } : undefined;
      const password = await secret('VAULT_EXPORT_PASSWORD', 'Export password');
      const sink = await fileSink(out + '.tmp');
      const { manifest, recoveryKey } = await exportVault(vault, sink, {
        password,
        scope,
        withRecovery: !!o['with-recovery'],
        staging: await fileStaging(out),
      });
      // reopen with the export password: proves the file decrypts and matches the manifest
      const check = await openExport(await fileSource(out + '.tmp'), { password });
      await check.vault.close();
      if (!check.hashOk) throw new Error('export verification failed');
      await nodeFs.rename(out + '.tmp', out);
      if (!scope && vault.dirty) await saveVaultFile(nodeFs, file!, vault); // records backup time
      console.log(
        `exported ${manifest.itemCount} items to ${out} (hash ${manifest.contentHash.slice(0, 16)})`,
      );
      if (recoveryKey) console.log(`export recovery key: ${recoveryKey}`);
      await vault.close();
      return;
    }
    case 'import': {
      const exportPath = rest[0]!;
      const pre = await openExport(await fileSource(exportPath), {
        password: await secret('VAULT_EXPORT_PASSWORD', 'Export password'),
      });
      if (!pre.hashOk) throw new Error('export content hash mismatch — file damaged or tampered');
      console.log(
        `export: ${pre.items} items, ${pre.folders} folders, ${fmtSize(pre.totalSize)}, exported ${pre.manifest ? new Date(pre.manifest.exportedAt).toISOString() : 'unknown'}`,
      );
      const mode = o.mode ?? 'new';
      if (mode === 'new') {
        if (await nodeFs.exists(file!))
          throw new Error('target exists; use --mode merge or replace');
        const { vault, recoveryKey } = await importAsNewVault(pre.vault, {
          password: await secret('VAULT_NEW_PASSWORD', 'New master password'),
          kdf: KDFS[o.kdf!] ?? KDF_PRESETS.standard,
          staging: await fileStaging(file!),
        });
        await saveVaultFile(nodeFs, file!, vault);
        console.log(`created ${file}\nRECOVERY KEY: ${recoveryKey}`);
        await vault.close();
      } else {
        const { vault, openedFrom } = await openVault();
        if (mode === 'replace') {
          if (rest[1] !== vault.index.name)
            throw new Error(
              `type the vault name to confirm: import ... --mode replace "${vault.index.name}"`,
            );
          const bak = `${file}.pre-replace-${stamp()}.vault`;
          await writeCopy(nodeFs, bak, vault);
          console.log(`safety copy: ${bak}`);
          await replaceContent(vault, pre.vault);
        } else {
          const r = await mergeInto(vault, pre.vault, o.conflict as ConflictPolicy);
          console.log(JSON.stringify(r));
        }
        await saveVaultFile(nodeFs, file!, vault, { openedFrom });
        await vault.close();
      }
      await pre.vault.close();
      return;
    }
    default:
      console.log(`usage: vault <command> <file.vault> [args]
  create <f> [--name N] [--kdf standard|strong|maximum] [--new-keyfile path]
  info <f>                     header facts (no password)
  ls <f> [-q query] [--trash] [--json]
  add <f> <file|dir>... [--folder a/b]
  add-env <f> <.env> --project P --env dev|staging|prod
  get <f> <id|title> [-o out]  (files need -o: writes a DECRYPTED copy)
  rm <f> <id> [--purge] | restore <f> <id>
  passwd <f> | recover <f>     change password / reset via recovery key
  backup <f> [dir]             verified copy vault-YYYYMMDD-HHMM.vault
  verify <f> [--deep]          integrity report (exit 2 on failure)
  compact <f>                  drop purged blobs
  export <f> [out] [--folder a/b] [--with-recovery]
  import <f> <export> --mode new|merge|replace [--conflict keep-both|keep-newer|skip]
Secrets: VAULT_PASSWORD, VAULT_NEW_PASSWORD, VAULT_EXPORT_PASSWORD, VAULT_RECOVERY_KEY or prompt.
Keyfile: --keyfile path`);
  }
}

main().catch((e: unknown) => {
  console.error(
    `error: ${isVaultError(e) ? e.message : e instanceof Error ? e.message : 'failed'}`,
  );
  process.exitCode = 1;
});
