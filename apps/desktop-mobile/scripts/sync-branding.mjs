// Copies names/identifier from branding.config.ts into tauri.conf.json and regenerates the
// app icons when the logo changes. Runs before every desktop/Android build.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { branding } from '../../../branding.config.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tauriDir = join(here, '..', 'src-tauri');
const confPath = join(tauriDir, 'tauri.conf.json');

const before = readFileSync(confPath, 'utf8');
const c = JSON.parse(before);
c.productName = branding.appName;
c.identifier = branding.identifier;
c.app.windows[0].title = branding.appName;
c.bundle.shortDescription = branding.description;
c.bundle.longDescription = branding.description;
c.bundle.fileAssociations[0].name = `${branding.appName} file`;
c.bundle.fileAssociations[0].description = `${branding.appName} file`;
// format like the rest of the repo so a build never dirties the tree by itself
const prettier = await import('prettier');
const after = await prettier.format(JSON.stringify(c, null, 2), {
  ...(await prettier.resolveConfig(confPath)),
  filepath: confPath,
});
if (after !== before) {
  writeFileSync(confPath, after);
  console.log('tauri.conf.json updated from branding.config.ts');
}

const iconsDir = join(tauriDir, 'icons');
const stampPath = join(iconsDir, '.logo-hash');
const hash = createHash('sha256').update(branding.logoSvg).digest('hex');
if (!existsSync(stampPath) || readFileSync(stampPath, 'utf8').trim() !== hash) {
  mkdirSync(iconsDir, { recursive: true });
  const svg = join(iconsDir, 'app-icon.svg');
  writeFileSync(svg, branding.logoSvg);
  const cli = join(
    dirname(createRequire(import.meta.url).resolve('@tauri-apps/cli/package.json')),
    'tauri.js',
  );
  execFileSync(process.execPath, [cli, 'icon', svg, '-o', iconsDir], {
    cwd: join(here, '..'),
    stdio: 'inherit',
  });
  writeFileSync(stampPath, hash + '\n');
  console.log('icons regenerated from branding.logoSvg');
}
