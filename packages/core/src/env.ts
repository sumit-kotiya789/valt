/** .env parsing/serialisation. Comments directly above a key are kept with that key. */
import type { EnvVar } from './model.ts';

const KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

export function parseEnv(text: string): EnvVar[] {
  const out: EnvVar[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let comment: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) {
      comment = [];
      continue;
    }
    if (line.startsWith('#')) {
      comment.push(line.slice(1).trim());
      continue;
    }
    const m = /^(?:export\s+)?([^=\s]+)\s*=\s*(.*)$/.exec(line);
    if (!m || !KEY.test(m[1]!)) {
      comment = [];
      continue;
    }
    let raw = m[2]!;
    let value: string;
    const q = raw[0];
    if (q === '"' || q === "'" || q === '`') {
      // quoted, possibly spanning lines
      let body = raw.slice(1);
      while (!closes(body, q) && i + 1 < lines.length) body += '\n' + lines[++i];
      const end = closingIndex(body, q);
      body = end >= 0 ? body.slice(0, end) : body;
      value = q === '"' ? unescape(body) : body;
    } else {
      const hash = raw.search(/\s#/);
      if (hash >= 0) raw = raw.slice(0, hash);
      value = raw.trim();
    }
    const v: EnvVar = { key: m[1]!, value };
    if (comment.length) v.comment = comment.join('\n');
    comment = [];
    out.push(v);
  }
  return out;
}

function closingIndex(s: string, q: string): number {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && q === '"') i++;
    else if (s[i] === q) return i;
  }
  return -1;
}
const closes = (s: string, q: string) => closingIndex(s, q) >= 0;

function unescape(s: string): string {
  return s.replace(/\\([nrt"\\$])/g, (_, c: string) =>
    c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c,
  );
}

function quote(v: string): string {
  if (v === '' || /^[A-Za-z0-9_./:@%+,=-]+$/.test(v)) return v;
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;
}

export function serializeEnv(vars: EnvVar[]): string {
  return (
    vars
      .map(
        (v) =>
          (v.comment
            ? v.comment
                .split('\n')
                .map((c) => `# ${c}\n`)
                .join('')
            : '') + `${v.key}=${quote(v.value)}`,
      )
      .join('\n') + '\n'
  );
}
