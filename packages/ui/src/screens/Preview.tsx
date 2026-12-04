/**
 * In-memory previews. Decrypted bytes never touch disk here. HTML from markdown/docx is
 * sanitised by DOMPurify into a DOM fragment (no dangerouslySetInnerHTML), remote
 * resources are stripped, and the CSP blocks anything that slips through.
 */
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { collect, parseCsv, parseEnv, type FileData, type Item } from '@vault/core';
import { t } from '../i18n.ts';
import { useApp } from '../state.tsx';
import { Button, Icon, Skeleton, Spinner, cx, fmtSize } from '../ui.tsx';
import { Secret } from './ItemDetail.tsx';

const MAX_AUTO = 30 * 1024 * 1024;

type Kind =
  'image' | 'pdf' | 'text' | 'json' | 'markdown' | 'env' | 'csv' | 'sheet' | 'docx' | 'log' | null;

export function previewKind(d: FileData): Kind {
  const n = d.name.toLowerCase();
  const ext = n.includes('.') ? n.slice(n.lastIndexOf('.') + 1) : '';
  if (n === '.env' || n.startsWith('.env.') || ext === 'env') return 'env';
  if (
    d.mime.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'].includes(ext)
  )
    return 'image';
  if (ext === 'pdf' || d.mime === 'application/pdf') return 'pdf';
  if (ext === 'json') return 'json';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'csv' || ext === 'tsv') return 'csv';
  if (['xls', 'xlsx', 'ods', 'xlsm'].includes(ext)) return 'sheet';
  if (ext === 'docx') return 'docx';
  if (ext === 'log') return 'log';
  if (
    d.mime.startsWith('text/') ||
    [
      'txt',
      'yml',
      'yaml',
      'toml',
      'ini',
      'xml',
      'sh',
      'ps1',
      'js',
      'ts',
      'py',
      'go',
      'rs',
      'java',
      'sql',
      'conf',
      'cfg',
      'pem',
      'key',
      'crt',
      'html',
      'css',
    ].includes(ext)
  )
    return 'text';
  return null;
}

let purifier: Promise<typeof import('dompurify').default> | null = null;
async function sanitize(html: string): Promise<DocumentFragment> {
  purifier ??= import('dompurify').then((m) => {
    const p = m.default;
    p.addHook('uponSanitizeAttribute', (_node, data) => {
      if (
        (data.attrName === 'src' || data.attrName === 'href' || data.attrName === 'srcset') &&
        !/^(data:|blob:|#)/i.test(data.attrValue)
      ) {
        if (data.attrName === 'href') data.attrValue = '#';
        else data.keepAttr = false;
      }
    });
    return p;
  });
  const p = await purifier;
  return (p.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: [
      'style',
      'form',
      'input',
      'button',
      'iframe',
      'object',
      'embed',
      'link',
      'meta',
      'base',
    ],
    ALLOW_DATA_ATTR: false,
  }) ?? document.createDocumentFragment()) as DocumentFragment;
}

function SafeHtml({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    void sanitize(html).then((frag) => live && ref.current?.replaceChildren(frag));
    return () => {
      live = false;
      ref.current?.replaceChildren();
    };
  }, [html]);
  return (
    <div
      ref={ref}
      className="prose-preview text-sm"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a')) e.preventDefault();
      }}
    />
  );
}

export function Markdown({ source }: { source: string }) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    let live = true;
    void import('marked').then(({ marked }) => {
      const out = marked.parse(source, { async: false, gfm: true }) as string;
      if (live) setHtml(out);
    });
    return () => {
      live = false;
    };
  }, [source]);
  return <SafeHtml html={html} />;
}

/** Tiny JSON tokenizer -> React spans (no HTML strings). */
function JsonView({ text }: { text: string }) {
  const pretty = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }, [text]);
  const parts: ReactNode[] = [];
  const re = /("(?:\\.|[^"\\])*"(\s*:)?)|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let last = 0;
  for (let m = re.exec(pretty); m; m = re.exec(pretty)) {
    parts.push(pretty.slice(last, m.index));
    const cls = m[2]
      ? 'text-sky-700 dark:text-sky-300'
      : m[1]
        ? 'text-emerald-700 dark:text-emerald-300'
        : m[3]
          ? 'text-purple-600'
          : 'text-orange-600';
    parts.push(
      <span key={m.index} className={cls}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  parts.push(pretty.slice(last));
  return <pre className="mono overflow-auto text-xs whitespace-pre-wrap">{parts}</pre>;
}

function LogView({ text }: { text: string }) {
  return (
    <pre className="mono overflow-auto text-xs">
      {text.split('\n').map((l, i) => (
        <div
          key={i}
          className={
            /\b(ERROR|FATAL|CRIT)/i.test(l) ? 'text-danger' : /\bWARN/i.test(l) ? 'text-warn' : ''
          }
        >
          {l}
        </div>
      ))}
    </pre>
  );
}

function Table({ rows }: { rows: string[][] }) {
  const ref = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => ref.current,
    estimateSize: () => 28,
    overscan: 20,
  });
  const cols = Math.min(100, Math.max(0, ...rows.slice(0, 200).map((r) => r.length)));
  return (
    <div
      ref={ref}
      className="max-h-[60vh] overflow-auto rounded border border-line"
      data-testid="table-preview"
    >
      <div style={{ height: v.getTotalSize(), position: 'relative', minWidth: cols * 140 }}>
        {v.getVirtualItems().map((r) => (
          <div
            key={r.key}
            className={cx('absolute flex text-xs', r.index === 0 && 'font-semibold')}
            style={{ top: 0, transform: `translateY(${r.start}px)`, height: r.size }}
          >
            {Array.from({ length: cols }, (_, c) => (
              <div
                key={c}
                className="w-[140px] shrink-0 truncate border-r border-b border-line px-2 py-1"
                title={rows[r.index]![c]}
              >
                {rows[r.index]![c]}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Sheet({ bytes }: { bytes: Uint8Array }) {
  const [wb, setWb] = useState<{ names: string[]; rows: (i: number) => string[][] } | null>(null);
  const [i, setI] = useState(0);
  const [err, setErr] = useState(false);
  useEffect(() => {
    void import('xlsx')
      .then((X) => {
        const book = X.read(bytes, {
          type: 'array',
          dense: true,
          cellFormula: false,
          cellHTML: false,
        });
        setWb({
          names: book.SheetNames,
          rows: (n) =>
            X.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[n]!]!, {
              header: 1,
              raw: false,
              defval: '',
            }),
        });
      })
      .catch(() => setErr(true));
  }, [bytes]);
  const rows = useMemo(() => wb?.rows(i) ?? [], [wb, i]);
  if (err) return <p className="text-sm text-danger">{t('previewFailed')}</p>;
  if (!wb) return <Spinner />;
  return (
    <div className="flex flex-col gap-2">
      {wb.names.length > 1 && (
        <div className="flex flex-wrap gap-1" role="tablist" aria-label={t('sheet')}>
          {wb.names.map((n, k) => (
            <Button
              key={n}
              role="tab"
              aria-selected={k === i}
              variant={k === i ? 'primary' : 'ghost'}
              onClick={() => setI(k)}
            >
              {n}
            </Button>
          ))}
        </div>
      )}
      <Table rows={rows} />
    </div>
  );
}

function Docx({ bytes }: { bytes: Uint8Array }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    void import('mammoth')
      .then((m) => m.default.convertToHtml({ arrayBuffer: bytes.slice().buffer }))
      .then((r) => setHtml(r.value))
      .catch(() => setHtml(''));
  }, [bytes]);
  if (html === null) return <Spinner />;
  if (!html) return <p className="text-sm text-danger">{t('previewFailed')}</p>;
  return <SafeHtml html={html} />;
}

function Pdf({ bytes }: { bytes: Uint8Array }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<import('pdfjs-dist').PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let task: { destroy(): Promise<void> } | null = null;
    let worker: Worker | null = null;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        worker = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), {
          type: 'module',
        });
        pdfjs.GlobalWorkerOptions.workerPort = worker;
        const loading = pdfjs.getDocument({
          data: bytes.slice(),
          useSystemFonts: true,
          disableAutoFetch: true,
          disableStream: true,
        });
        task = loading;
        setDoc(await loading.promise);
      } catch {
        setErr(true);
      }
    })();
    return () => {
      void task?.destroy();
      worker?.terminate();
    };
  }, [bytes]);
  useEffect(() => {
    if (!doc || !canvas.current) return;
    let task: { cancel(): void } | null = null;
    void doc.getPage(page).then((p) => {
      const c = canvas.current!;
      const width = c.parentElement?.clientWidth ?? 800;
      const vp = p.getViewport({ scale: 1 });
      const scale = Math.min(2, width / vp.width) * (window.devicePixelRatio || 1);
      const view = p.getViewport({ scale });
      c.width = view.width;
      c.height = view.height;
      c.style.width = `${view.width / (window.devicePixelRatio || 1)}px`;
      task = p.render({ canvasContext: c.getContext('2d')!, viewport: view, canvas: c } as never);
    });
    return () => task?.cancel();
  }, [doc, page]);
  if (err) return <p className="text-sm text-danger">{t('previewFailed')}</p>;
  if (!doc) return <Spinner />;
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex items-center gap-2 text-sm">
        <Button disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="previous page">
          ‹
        </Button>
        {t('page', { n: page, total: doc.numPages })}
        <Button
          disabled={page >= doc.numPages}
          onClick={() => setPage(page + 1)}
          aria-label="next page"
        >
          ›
        </Button>
      </div>
      <canvas ref={canvas} className="max-w-full shadow" data-testid="pdf-canvas" />
    </div>
  );
}

function ImageView({ bytes, mime }: { bytes: Uint8Array; mime: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime || 'image/*' }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [bytes, mime]);
  return url ? (
    <img
      src={url}
      alt=""
      className="max-h-[70vh] max-w-full rounded object-contain"
      data-testid="image-preview"
    />
  ) : null;
}

export function Preview({ item }: { item: Item }) {
  const { session, platform, confirm, fail } = useApp();
  const d = item.data as FileData;
  const kind = previewKind(d);
  const [force, setForce] = useState(false);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [err, setErr] = useState(false);
  const want = kind && (d.size <= MAX_AUTO || force);

  useEffect(() => {
    if (!want) return;
    let live = true;
    let got: Uint8Array | null = null;
    collect(session!.vault.readFile(item.id))
      .then((b) => {
        got = b;
        if (live) setBytes(b);
        else b.fill(0);
      })
      .catch(() => live && setErr(true));
    return () => {
      live = false;
      got?.fill(0); // wipe plaintext when the preview goes away
      setBytes(null);
    };
  }, [want, item.id, d.blobId, session]);

  const text = useMemo(
    () =>
      bytes && ['text', 'json', 'markdown', 'env', 'csv', 'log'].includes(kind ?? '')
        ? new TextDecoder().decode(bytes)
        : '',
    [bytes, kind],
  );

  let body: ReactNode;
  if (!kind) body = <p className="text-sm text-muted">{t('noPreview')}</p>;
  else if (!want)
    body = (
      <div className="flex items-center gap-2 text-sm">
        {t('previewTooBig', { size: fmtSize(d.size) })}
        <Button onClick={() => setForce(true)}>{t('previewAnyway')}</Button>
      </div>
    );
  else if (err) body = <p className="text-sm text-danger">{t('err_CORRUPT_BLOB')}</p>;
  else if (!bytes)
    body = (
      <div role="status" aria-label={t('preview')} className="flex flex-col gap-3">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  else if (kind === 'image') body = <ImageView bytes={bytes} mime={d.mime} />;
  else if (kind === 'pdf') body = <Pdf bytes={bytes} />;
  else if (kind === 'sheet') body = <Sheet bytes={bytes} />;
  else if (kind === 'docx') body = <Docx bytes={bytes} />;
  else if (kind === 'csv')
    body = <Table rows={parseCsv(d.name.endsWith('.tsv') ? text.replace(/\t/g, ',') : text)} />;
  else if (kind === 'json') body = <JsonView text={text} />;
  else if (kind === 'markdown') body = <Markdown source={text} />;
  else if (kind === 'log') body = <LogView text={text} />;
  else if (kind === 'env')
    body = (
      <table className="w-full text-sm" data-testid="env-table">
        <tbody>
          {parseEnv(text).map((v, i) => (
            <tr key={i} className="border-t border-line">
              <td className="mono py-1 pr-2">{v.key}</td>
              <td>
                <Secret value={v.value} label={v.key} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  else
    body = (
      <pre className="mono max-h-[70vh] overflow-auto text-xs whitespace-pre-wrap">{text}</pre>
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Icon name="file" />
        <span className="truncate font-medium">{d.name}</span>
        <span className="text-muted">
          {d.mime} · {fmtSize(d.size)}
        </span>
        <span className="ml-auto flex gap-2">
          <Button
            onClick={async () => {
              if (
                !(await confirm({
                  title: t('exportDecrypted'),
                  body: t('plaintextWarning'),
                  danger: true,
                }))
              )
                return;
              await platform
                .saveAs(d.name, async (sink) => {
                  for await (const p of session!.vault.readFile(item.id)) await sink.write(p);
                  await sink.close();
                })
                .catch(fail);
            }}
          >
            <Icon name="download" /> {t('exportDecrypted')}
          </Button>
          {platform.openExternally && (
            <Button
              onClick={async () => {
                if (
                  !(await confirm({
                    title: t('openExternally'),
                    body: t('externalWarning'),
                    danger: true,
                  }))
                )
                  return;
                await platform.openExternally!(d.name, session!.vault.readFile(item.id)).catch(
                  fail,
                );
              }}
            >
              {t('openExternally')}
            </Button>
          )}
        </span>
      </div>
      <div className="min-h-24">{body}</div>
    </div>
  );
}
