/** Unlocked layout: sidebar (folders/projects/tags/trash), virtualized list, detail pane. */
import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  allTags,
  searchItems,
  type Folder,
  type Id,
  type Item,
  type ItemKind,
  type SortKey,
} from '@vault/core';
import { branding } from '../../../../branding.config.ts';
import { t } from '../i18n.ts';
import { streamChunks } from '../platform.ts';
import { useApp } from '../state.tsx';
import { Button, Icon, Input, Modal, cx, fmtDate, fmtSize } from '../ui.tsx';
import {
  ExportDialog,
  GeneratorDialog,
  ImportDialog,
  NewItemDialog,
  SettingsDialog,
  VerifyDialog,
} from './Dialogs.tsx';
import { ItemDetail } from './ItemDetail.tsx';
import { backupVault, Logo } from './Start.tsx';

type View =
  | { type: 'all' | 'favorites' | 'expiring' | 'trash' }
  | { type: 'folder'; id: Id }
  | { type: 'tag'; id: string }
  | { type: 'kind'; id: ItemKind }
  | { type: 'project'; id: string };

type DialogName =
  | 'credential'
  | 'note'
  | 'env'
  | 'settings'
  | 'export'
  | 'import'
  | 'verify'
  | 'generator'
  | 'folder'
  | null;

const KIND_ICON: Record<ItemKind, string> = {
  file: 'file',
  credential: 'key',
  note: 'note',
  env: 'env',
};
const DAY = 86_400_000;

/** Recursively collects files from a dropped directory entry. */
async function entryFiles(
  entry: FileSystemEntry,
  path: string[] = [],
): Promise<{ file: File; path: string[] }[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) =>
      (entry as FileSystemFileEntry).file(res, rej),
    );
    return [{ file, path }];
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const out: { file: File; path: string[] }[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) out.push(...(await entryFiles(e, [...path, entry.name])));
  }
  return out;
}

export function Main() {
  const { session, rev, saving, mutate, save, lock, toast, fail, confirm, platform } = useApp();
  const vault = session!.vault;
  const [view, setView] = useState<View>({ type: 'all' });
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('title');
  const [desc, setDesc] = useState(false);
  const [selected, setSelected] = useState<Id | null>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [drawer, setDrawer] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dirInput = useRef<HTMLInputElement>(null);
  const idx = vault.index;
  const currentFolder = view.type === 'folder' ? view.id : null;

  const items = useMemo(() => {
    const base = {
      query,
      sort,
      desc,
      searchValues: idx.settings.searchValues,
      trash: view.type === 'trash',
      favorites: view.type === 'favorites',
      ...(view.type === 'expiring' ? { expiringDays: idx.settings.expiringSoonDays } : {}),
      ...(view.type === 'folder' ? { folderIds: vault.subtree(view.id) } : {}),
      ...(view.type === 'tag' ? { tag: view.id } : {}),
      ...(view.type === 'kind' ? { kinds: [view.id] } : {}),
      ...(view.type === 'project' ? { kinds: ['env' as const] } : {}),
    };
    const r = searchItems(idx, base);
    return view.type === 'project'
      ? r.filter((i) => i.data.kind === 'env' && i.data.project === view.id)
      : r;
    // rev: vault mutates in place; re-run on every change
  }, [idx, vault, query, sort, desc, view, rev]);

  const addFiles = useCallback(
    async (files: { file: File; path: string[] }[]) => {
      if (!files.length) return;
      setBusy(`${files.length} …`);
      try {
        await mutate(async (v) => {
          for (const { file, path } of files) {
            let parent = currentFolder;
            for (const name of path) {
              const hit = Object.values(v.index.folders).find(
                (f) => f.parentId === parent && f.name === name && !f.deletedAt,
              );
              parent = (hit ?? v.createFolder(name, parent)).id;
            }
            await v.addFile({
              name: file.name,
              mime: file.type,
              mtime: file.lastModified,
              data: streamChunks(file.stream()),
              folderId: parent,
            });
          }
        });
      } catch (e) {
        fail(e);
      } finally {
        setBusy(null);
      }
    },
    [currentFolder, fail, mutate],
  );

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const entries = [...e.dataTransfer.items]
      .map((i) => i.webkitGetAsEntry?.())
      .filter((x): x is FileSystemEntry => !!x);
    if (entries.length) {
      const all = (await Promise.all(entries.map((en) => entryFiles(en)))).flat();
      await addFiles(all);
    } else await addFiles([...e.dataTransfer.files].map((file) => ({ file, path: [] })));
  };

  const trashSelected = useCallback(async () => {
    if (!selected) return;
    const it = idx.items[selected];
    if (!it) return;
    if (it.deletedAt) {
      if (
        await confirm({
          title: t('deleteForever'),
          body: t('confirmPurge', { name: it.title }),
          danger: true,
        })
      ) {
        await mutate((v) => v.purgeItem(selected));
        setSelected(null);
      }
    } else if (
      await confirm({
        title: t('moveToTrash'),
        body: t('confirmDelete', { name: it.title }),
        danger: true,
      })
    ) {
      await mutate((v) => v.trashItem(selected));
      setSelected(null);
    }
  }, [confirm, idx, mutate, selected]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
      const k = e.key.toLowerCase();
      let act: (() => void) | null = null;
      if (mod && k === 'k') act = () => searchRef.current?.focus();
      else if (mod && k === 's') act = () => void save();
      else if (mod && k === 'l') act = () => void lock();
      else if (!typing && !dialog && k === 'n') act = () => setDialog('credential');
      else if (!typing && !dialog && e.key === 'Delete') act = () => void trashSelected();
      if (act) {
        e.preventDefault();
        act();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [dialog, lock, save, trashSelected]);

  const last = idx.backup.lastBackupAt;
  const days = last ? Math.floor((Date.now() - last) / DAY) : null;
  const backupStale = days === null || days > 7;

  const doBackup = async () => {
    try {
      if (await backupVault(platform, vault)) {
        await mutate(() => {});
        await save();
        toast(t('backupDone'), 'success');
      }
    } catch (e) {
      fail(e);
    }
  };

  const sidebar = (
    <Sidebar
      view={view}
      setView={(v) => {
        setView(v);
        setSelected(null);
        setDrawer(false);
      }}
      onNewFolder={() => setDialog('folder')}
      openDialog={setDialog}
    />
  );

  return (
    <div className="flex h-full flex-col">
      {/* top bar */}
      <header className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
        <Button
          variant="ghost"
          className="md:hidden"
          aria-label={t('mobileMenu')}
          onClick={() => setDrawer(true)}
        >
          <Icon name="menu" />
        </Button>
        <Logo size={24} />
        <span className="hidden font-semibold sm:inline">{idx.name}</span>
        <div className="relative mx-2 max-w-md flex-1">
          <Icon name="search" className="absolute top-2.5 left-2 text-slate-400" />
          <Input
            ref={searchRef}
            aria-label={t('search')}
            placeholder={t('searchHint')}
            className="pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <button
          type="button"
          onClick={doBackup}
          data-testid="backup-status"
          className={cx(
            'hidden rounded-full px-2 py-1 text-xs sm:block',
            backupStale ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok',
          )}
        >
          {days === null
            ? t('neverBackedUp')
            : days === 0
              ? t('lastBackupToday')
              : t('lastBackup', { n: days })}
        </button>
        {(vault.dirty > 0 || saving) && (
          <Button
            variant={session!.loc.inPlace ? 'ghost' : 'primary'}
            onClick={() => save()}
            data-testid="save"
          >
            {saving
              ? t('saving')
              : session!.loc.inPlace
                ? t('unsaved', { n: vault.dirty })
                : t('downloadVault')}
          </Button>
        )}
        <Button variant="ghost" aria-label={t('settings')} onClick={() => setDialog('settings')}>
          <Icon name="gear" />
        </Button>
        <Button
          variant="ghost"
          aria-label={t('lock')}
          data-testid="lock"
          onClick={() => void lock()}
        >
          <Icon name="lock" />
        </Button>
      </header>
      {backupStale && (
        <div
          role="alert"
          className="flex items-center gap-2 bg-warn/15 px-3 py-1.5 text-sm text-warn"
        >
          <Icon name="alert" /> {days === null ? t('backupNever') : t('backupWarning')}
          <Button variant="ghost" className="ml-auto text-warn underline" onClick={doBackup}>
            {t('backupNow')}
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 overflow-auto border-r border-slate-200 md:block dark:border-slate-800">
          {sidebar}
        </aside>
        {drawer && (
          <div className="fixed inset-0 z-30 flex md:hidden" onClick={() => setDrawer(false)}>
            <aside
              className="h-full w-72 overflow-auto bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-xl dark:bg-slate-900"
              onClick={(e) => e.stopPropagation()}
            >
              {sidebar}
            </aside>
            <div className="flex-1 bg-black/30" />
          </div>
        )}
        {/* list */}
        <section
          aria-label={t('items', { n: items.length })}
          className={cx(
            'relative flex min-w-0 flex-1 flex-col border-r border-slate-200 lg:max-w-md dark:border-slate-800',
            selected && 'hidden lg:flex',
          )}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <div className="flex items-center gap-1 border-b border-slate-200 px-2 py-1.5 dark:border-slate-800">
            {view.type !== 'trash' ? (
              <>
                <NewMenu
                  onPick={(k) => (k === 'file' ? fileInput.current?.click() : setDialog(k))}
                  onFolder={() => dirInput.current?.click()}
                />
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  hidden
                  data-testid="file-input"
                  onChange={(e) => (
                    void addFiles([...(e.target.files ?? [])].map((file) => ({ file, path: [] }))),
                    (e.target.value = '')
                  )}
                />
                <input
                  ref={dirInput}
                  type="file"
                  hidden
                  {...({ webkitdirectory: '' } as object)}
                  onChange={(e) => {
                    const fs = [...(e.target.files ?? [])].map((file) => ({
                      file,
                      path: file.webkitRelativePath.split('/').slice(0, -1),
                    }));
                    e.target.value = '';
                    void addFiles(fs);
                  }}
                />
              </>
            ) : (
              <Button
                variant="danger"
                disabled={!items.length}
                onClick={async () => {
                  if (
                    await confirm({
                      title: t('emptyTrashAll'),
                      body: t('confirmEmptyTrash'),
                      danger: true,
                    })
                  )
                    await mutate((v) => v.emptyTrash());
                }}
              >
                {t('emptyTrashAll')}
              </Button>
            )}
            <span className="ml-auto text-xs text-slate-500">
              {t('items', { n: items.length })}
            </span>
            <select
              aria-label={t('sortBy')}
              className="rounded border border-slate-300 bg-transparent px-1 py-1 text-xs dark:border-slate-700"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
            >
              {(['title', 'updated', 'created', 'size', 'expires', 'type'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`sort_${k}`)}
                </option>
              ))}
            </select>
            <Button variant="ghost" aria-label="direction" onClick={() => setDesc(!desc)}>
              {desc ? '↓' : '↑'}
            </Button>
          </div>
          {currentFolder && (
            <Breadcrumbs
              id={currentFolder}
              onPick={(id) => setView(id ? { type: 'folder', id } : { type: 'all' })}
            />
          )}
          {busy && (
            <div className="px-3 py-1 text-xs text-slate-500">
              {t('saving')} {busy}
            </div>
          )}
          <ItemList
            items={items}
            selected={selected}
            onSelect={setSelected}
            empty={
              view.type === 'trash' ? t('emptyTrash') : query ? t('emptySearch') : t('emptyVault')
            }
          />
          {dragOver && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center border-2 border-dashed border-brand bg-brand/10 text-sm font-medium">
              {t('dropHere')}
            </div>
          )}
        </section>
        {/* detail */}
        <section className={cx('min-w-0 flex-1 overflow-auto', !selected && 'hidden lg:block')}>
          {selected && idx.items[selected] ? (
            <ItemDetail
              key={selected}
              id={selected}
              onBack={() => setSelected(null)}
              onExport={() => setDialog('export')}
            />
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-sm text-slate-500">
              {t('selectSomething')}
            </div>
          )}
        </section>
      </div>
      {/* mobile bottom nav */}
      <nav
        className="flex border-t border-slate-200 md:hidden dark:border-slate-800"
        aria-label="bottom"
      >
        {(
          [
            ['all', 'file', t('mobileItems')],
            ['project', 'env', t('projects')],
            ['search', 'search', t('search')],
            ['settings', 'gear', t('settings')],
          ] as const
        ).map(([k, icon, label]) => (
          <button
            key={k}
            type="button"
            className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs"
            onClick={() => {
              setSelected(null);
              if (k === 'all') setView({ type: 'all' });
              if (k === 'project') setDrawer(true);
              if (k === 'search') searchRef.current?.focus();
              if (k === 'settings') setDialog('settings');
            }}
          >
            <Icon name={icon} className="size-5" />
            {label}
          </button>
        ))}
      </nav>
      {(dialog === 'credential' || dialog === 'note' || dialog === 'env') && (
        <NewItemDialog
          kind={dialog}
          folderId={currentFolder}
          onClose={() => setDialog(null)}
          onCreated={setSelected}
        />
      )}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
      {dialog === 'export' && (
        <ExportDialog onClose={() => setDialog(null)} folderId={currentFolder} itemId={selected} />
      )}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog === 'verify' && <VerifyDialog onClose={() => setDialog(null)} />}
      {dialog === 'generator' && <GeneratorDialog onClose={() => setDialog(null)} />}
      {dialog === 'folder' && (
        <FolderNameDialog parentId={currentFolder} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

function NewMenu({ onPick, onFolder }: { onPick: (k: ItemKind) => void; onFolder: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Button
        variant="primary"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        data-testid="new"
      >
        <Icon name="plus" /> {t('newItem')}
      </Button>
      {open && (
        <div
          role="menu"
          className="absolute top-10 left-0 z-20 w-48 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
          onClick={() => setOpen(false)}
        >
          {(['file', 'credential', 'note', 'env'] as const).map((k) => (
            <button
              key={k}
              role="menuitem"
              type="button"
              className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={() => onPick(k)}
            >
              <Icon name={KIND_ICON[k]} /> {k === 'file' ? t('addFiles') : t(`kind_${k}`)}
            </button>
          ))}
          <button
            role="menuitem"
            type="button"
            className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
            onClick={onFolder}
          >
            <Icon name="folder" /> {t('addFolder')}
          </button>
        </div>
      )}
    </div>
  );
}

function subtitle(it: Item): string {
  const d = it.data;
  switch (d.kind) {
    case 'file':
      return `${d.name} · ${fmtSize(d.size)}`;
    case 'credential':
      return d.username || d.url;
    case 'env':
      return `${d.project} · ${d.environment} · ${d.vars.length}`;
    case 'note':
      return d.markdown.split('\n')[0]?.slice(0, 80) ?? '';
  }
}

function ItemList({
  items,
  selected,
  onSelect,
  empty,
}: {
  items: Item[];
  selected: Id | null;
  onSelect: (id: Id) => void;
  empty: string;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => parent.current,
    estimateSize: () => 56,
    overscan: 10,
  });
  if (!items.length) return <div className="p-6 text-center text-sm text-slate-500">{empty}</div>;
  const now = Date.now();
  return (
    <div
      ref={parent}
      className="min-h-0 flex-1 overflow-auto"
      role="listbox"
      aria-label="items"
      data-testid="item-list"
    >
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((row) => {
          const it = items[row.index]!;
          const exp = it.expiresAt && it.expiresAt < now + 14 * DAY;
          return (
            <div
              key={it.id}
              role="option"
              aria-selected={selected === it.id}
              tabIndex={0}
              draggable
              onDragStart={(e) => e.dataTransfer.setData('text/x-vault-item', it.id)}
              onClick={() => onSelect(it.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onSelect(it.id);
                if (e.key === 'ArrowDown')
                  (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
                if (e.key === 'ArrowUp')
                  (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
              }}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: row.size,
                transform: `translateY(${row.start}px)`,
              }}
              className={cx(
                'flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 dark:border-slate-900',
                selected === it.id ? 'bg-brand/10' : 'hover:bg-slate-50 dark:hover:bg-slate-900',
              )}
            >
              <Icon name={KIND_ICON[it.data.kind]} className="size-5 text-slate-500" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 truncate text-sm font-medium">
                  {it.favorite && <Icon name="star" className="size-3 text-warn" />}
                  {it.title}
                  {exp && (
                    <span className="rounded bg-warn/15 px-1 text-[10px] text-warn">
                      {t('expiresAt')}
                    </span>
                  )}
                </div>
                <div className="truncate text-xs text-slate-500">{subtitle(it)}</div>
              </div>
              <div className="hidden text-[11px] text-slate-400 xl:block">
                {fmtDate(it.updatedAt).split(',')[0]}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Breadcrumbs({ id, onPick }: { id: Id; onPick: (id: Id | null) => void }) {
  const { session } = useApp();
  const path = session!.vault.folderPath(id);
  return (
    <nav
      aria-label="breadcrumbs"
      className="flex flex-wrap items-center gap-1 px-3 py-1 text-xs text-slate-500"
    >
      <button type="button" className="hover:underline" onClick={() => onPick(null)}>
        {t('all')}
      </button>
      {path.map((f) => (
        <span key={f.id} className="flex items-center gap-1">
          /
          <button type="button" className="hover:underline" onClick={() => onPick(f.id)}>
            {f.name}
          </button>
        </span>
      ))}
    </nav>
  );
}

function Sidebar({
  view,
  setView,
  onNewFolder,
  openDialog,
}: {
  view: View;
  setView: (v: View) => void;
  onNewFolder: () => void;
  openDialog: (d: DialogName) => void;
}) {
  const { session, rev, mutate, confirm } = useApp();
  const idx = session!.vault.index;
  const tags = useMemo(() => allTags(idx), [idx, rev]);
  const projects = useMemo(
    () =>
      [
        ...new Set(
          Object.values(idx.items)
            .filter((i) => !i.deletedAt && i.data.kind === 'env')
            .map((i) => (i.data.kind === 'env' ? i.data.project : '')),
        ),
      ].sort(),
    [idx, rev],
  );
  const roots = Object.values(idx.folders)
    .filter((f) => !f.parentId && !f.deletedAt)
    .sort((a, b) => a.name.localeCompare(b.name));
  const is = (v: View) =>
    view.type === v.type && ('id' in view ? 'id' in v && view.id === v.id : true);

  const drop = (folderId: Id | null) => ({
    onDragOver: (e: DragEvent) => {
      if (e.dataTransfer.types.some((x) => x.startsWith('text/x-vault'))) e.preventDefault();
    },
    onDrop: async (e: DragEvent) => {
      e.preventDefault();
      const item = e.dataTransfer.getData('text/x-vault-item');
      const folder = e.dataTransfer.getData('text/x-vault-folder');
      if (item) await mutate((v) => v.updateItem(item, { folderId }));
      if (folder && folder !== folderId)
        await mutate((v) => v.moveFolder(folder, folderId)).catch(() => {});
    },
  });

  const Row = ({
    v,
    icon,
    label,
    ...rest
  }: { v: View; icon: string; label: string } & Record<string, unknown>) => (
    <button
      type="button"
      onClick={() => setView(v)}
      aria-current={is(v) ? 'page' : undefined}
      className={cx(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm',
        is(v) ? 'bg-brand/10 font-medium text-brand' : 'hover:bg-slate-100 dark:hover:bg-slate-800',
      )}
      {...rest}
    >
      <Icon name={icon} /> <span className="truncate">{label}</span>
    </button>
  );

  const FolderNode = ({ f, depth }: { f: Folder; depth: number }) => {
    const kids = Object.values(idx.folders)
      .filter((c) => c.parentId === f.id && !c.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name));
    return (
      <li>
        <div
          draggable
          onDragStart={(e) => e.dataTransfer.setData('text/x-vault-folder', f.id)}
          {...drop(f.id)}
          style={{ paddingLeft: depth * 12 }}
          className="group flex items-center"
        >
          <Row v={{ type: 'folder', id: f.id }} icon="folder" label={f.name} />
          <FolderMenu
            f={f}
            onTrash={async () =>
              (await confirm({
                title: t('delete'),
                body: t('confirmDeleteFolder', { name: f.name }),
                danger: true,
              })) && (await mutate((v) => v.trashFolder(f.id)), setView({ type: 'all' }))
            }
          />
        </div>
        {kids.length > 0 && (
          <ul>
            {kids.map((k) => (
              <FolderNode key={k.id} f={k} depth={depth + 1} />
            ))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <nav className="flex flex-col gap-4 p-2" aria-label="sidebar">
      <div className="flex items-center gap-2 px-2 pt-2 md:hidden">
        <Logo size={24} /> <span className="font-semibold">{branding.appName}</span>
      </div>
      <div>
        <div {...drop(null)}>
          <Row v={{ type: 'all' }} icon="file" label={t('all')} />
        </div>
        <Row v={{ type: 'favorites' }} icon="star" label={t('favorites')} />
        <Row v={{ type: 'expiring' }} icon="clock" label={t('expiring')} />
      </div>
      <div>
        <h3 className="px-2 text-xs font-semibold text-slate-500 uppercase">{t('types')}</h3>
        {(['credential', 'env', 'note', 'file'] as const).map((k) => (
          <Row key={k} v={{ type: 'kind', id: k }} icon={KIND_ICON[k]} label={t(`kind_${k}`)} />
        ))}
      </div>
      {projects.length > 0 && (
        <div>
          <h3 className="px-2 text-xs font-semibold text-slate-500 uppercase">{t('projects')}</h3>
          {projects.map((p) => (
            <Row key={p} v={{ type: 'project', id: p }} icon="env" label={p} />
          ))}
        </div>
      )}
      <div>
        <div className="flex items-center justify-between px-2">
          <h3 className="text-xs font-semibold text-slate-500 uppercase">{t('folders')}</h3>
          <Button
            variant="ghost"
            aria-label={t('newFolder')}
            onClick={onNewFolder}
            className="min-h-6 px-1"
          >
            <Icon name="plus" />
          </Button>
        </div>
        <ul>
          {roots.map((f) => (
            <FolderNode key={f.id} f={f} depth={0} />
          ))}
        </ul>
      </div>
      {tags.length > 0 && (
        <div>
          <h3 className="px-2 text-xs font-semibold text-slate-500 uppercase">{t('tags')}</h3>
          {tags.map((tg) => (
            <Row key={tg} v={{ type: 'tag', id: tg }} icon="tag" label={tg} />
          ))}
        </div>
      )}
      <div>
        <Row v={{ type: 'trash' }} icon="trash" label={t('trash')} />
      </div>
      <div className="flex flex-col gap-1 border-t border-slate-200 pt-2 dark:border-slate-800">
        <Button variant="ghost" className="justify-start" onClick={() => openDialog('export')}>
          <Icon name="download" /> {t('exportTitle')}
        </Button>
        <Button variant="ghost" className="justify-start" onClick={() => openDialog('import')}>
          <Icon name="upload" /> {t('importTitle')}
        </Button>
        <Button variant="ghost" className="justify-start" onClick={() => openDialog('verify')}>
          <Icon name="shield" /> {t('verifyBackup')}
        </Button>
        <Button variant="ghost" className="justify-start" onClick={() => openDialog('generator')}>
          <Icon name="key" /> {t('generator')}
        </Button>
      </div>
    </nav>
  );
}

function FolderMenu({ f, onTrash }: { f: Folder; onTrash: () => void }) {
  const { mutate } = useApp();
  const [rename, setRename] = useState<string | null>(null);
  return (
    <>
      <Button
        variant="ghost"
        aria-label={`${t('rename')} ${f.name}`}
        className="min-h-6 px-1 opacity-0 group-hover:opacity-100 focus:opacity-100"
        onClick={() => setRename(f.name)}
      >
        ✎
      </Button>
      <Button
        variant="ghost"
        aria-label={`${t('delete')} ${f.name}`}
        className="min-h-6 px-1 opacity-0 group-hover:opacity-100 focus:opacity-100"
        onClick={onTrash}
      >
        <Icon name="trash" />
      </Button>
      {rename !== null && (
        <Modal title={t('rename')} onClose={() => setRename(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await mutate((v) => v.renameFolder(f.id, rename.trim() || f.name));
              setRename(null);
            }}
            className="flex gap-2"
          >
            <Input
              value={rename}
              onChange={(e) => setRename(e.target.value)}
              aria-label={t('folderName')}
            />
            <Button type="submit" variant="primary">
              {t('save')}
            </Button>
          </form>
        </Modal>
      )}
    </>
  );
}

function FolderNameDialog({ parentId, onClose }: { parentId: Id | null; onClose: () => void }) {
  const { mutate } = useApp();
  const [name, setName] = useState('');
  return (
    <Modal title={t('newFolder')} onClose={onClose}>
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim()) await mutate((v) => v.createFolder(name.trim(), parentId));
          onClose();
        }}
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t('folderName')}
          placeholder={t('folderName')}
        />
        <Button type="submit" variant="primary">
          {t('save')}
        </Button>
      </form>
    </Modal>
  );
}
