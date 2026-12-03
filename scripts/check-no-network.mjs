// Fails if any built JS contains network APIs outside the documented allowlist.
// Allowlisted: the service worker (app-shell cache) and vendor code paths that we never call
// with URLs (pdf.js network loader, emscripten loader in libsodium). Those paths are unreachable
// at runtime anyway: CSP connect-src 'none' + lockdownNetwork() replace the APIs with throwers.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.argv[2] ?? 'apps/web/dist';
const PATTERNS = [
  /\bfetch\s*\(/g,
  /\bXMLHttpRequest\b/g,
  /\bWebSocket\b/g,
  /\bsendBeacon\b/g,
  /\bEventSource\b/g,
];
// file-name prefix -> why it may mention network APIs
const ALLOW = {
  'sw.js': 'service worker app-shell cache',
  'pdf.worker': 'pdf.js worker (network loader unused: documents are passed as bytes)',
  'pdf-': 'pdf.js (PDFFetchStream/XHR loader unused: documents are passed as bytes)',
  'pdf.': 'pdf.js',
  'kdf-worker': 'libsodium emscripten loader (WASM is embedded, never fetched)',
  'index-': null, // app chunk: only the hardening module may name these APIs (checked below)
};

const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(m?js|html)$/.test(f)) files.push(p);
  }
})(root);

let bad = 0;
for (const f of files) {
  const name = relative(root, f).split(/[\\/]/).pop();
  const src = readFileSync(f, 'utf8');
  const hits = PATTERNS.flatMap((re) =>
    [...src.matchAll(re)].map((m) => ({ api: m[0], at: m.index })),
  );
  if (!hits.length) continue;
  const rule = Object.keys(ALLOW).find((k) => name.startsWith(k));
  if (rule && ALLOW[rule]) {
    console.log(`allowed  ${name}: ${hits.length} mention(s) — ${ALLOW[rule]}`);
    continue;
  }
  // Remaining hits must be (a) string keys in lockdownNetwork's deny list, or (b) the
  // libsodium/emscripten loader, identified by its surrounding code.
  const unexplained = hits.filter(({ at }) => {
    const ctx = src.slice(Math.max(0, at - 600), at + 600);
    // our own lockdownNetwork(): names the APIs only to replace them
    if (/network access is disabled|defineProperty\(navigator,\s*["'`]sendBeacon/.test(ctx))
      return false;
    // emscripten (libsodium) synchronous binary loader; WASM is embedded so it never runs
    if (
      /wasmBinary|instantiateStreaming|locateFile|readBinary|ENVIRONMENT_IS|responseType\s*=\s*[`'"]arraybuffer[`'"]/i.test(
        ctx,
      )
    )
      return false;
    return true;
  });
  if (unexplained.length) {
    bad += unexplained.length;
    for (const u of unexplained)
      console.error(
        `FORBIDDEN ${name}@${u.at}: ${u.api}  …${src.slice(Math.max(0, u.at - 80), u.at + 60).replace(/\s+/g, ' ')}…`,
      );
  } else
    console.log(`allowed  ${name}: ${hits.length} mention(s) — lockdown list / emscripten loader`);
}
if (!files.length) {
  console.error(`no build output in ${root}`);
  process.exit(1);
}
if (bad) {
  console.error(
    `\n${bad} unexplained network API reference(s). Remove them or document an allowlist entry.`,
  );
  process.exit(1);
}
console.log(`no-network check passed (${files.length} files)`);
