// Adds Subresource Integrity (sha384) to every local <script src> and <link href> in index.html.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'dist';
const file = join(dir, 'index.html');
let html = readFileSync(file, 'utf8');
html = html.replace(
  /<(script|link)\b([^>]*?)\s(src|href)="(\.\/[^"]+\.(?:js|css|mjs))"([^>]*)>/g,
  (m, tag, pre, attr, url, post) => {
    if (/integrity=/.test(m)) return m;
    const hash = createHash('sha384')
      .update(readFileSync(join(dir, url)))
      .digest('base64');
    const cors = /crossorigin/.test(m) ? '' : ' crossorigin="anonymous"';
    return `<${tag}${pre} ${attr}="${url}" integrity="sha384-${hash}"${cors}${post}>`;
  },
);
writeFileSync(file, html);
console.log('SRI added to', file);
