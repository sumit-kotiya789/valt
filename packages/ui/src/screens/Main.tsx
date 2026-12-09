/**
 * Unlocked layout. Wide screens: sidebar, list, detail side by side. Phones: a large title that
 * collapses into the top bar, filter chips, swipe actions on rows, a + button, a side menu
 * (also from the left edge), a bottom tab bar, and the detail sliding in from the right.
 */
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  ViewTransition,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  allTags,
  bareTitle,
  itemTags,
  searchItems,
  type Folder,
  type Id,
  type Item,
  type ItemKind,
  type SortKey,
  type Vault,
} from '@vault/core';
import { branding } from '../../../../branding.config.ts';
import { heera } from '../heera.ts';
import { t } from '../i18n.ts';
import { streamChunks } from '../platform.ts';
import { useApp } from '../state.tsx';
import { has3DRoom, hasWebGL, worldBus, type HallPick, type RoomItem } from '../world/bus.ts';
import { Button, Icon, Input, Modal, cx, fmtDate, fmtSize, haptic, useBackLayer } from '../ui.tsx';
import {
  ExportDialog,
  GeneratorDialog,
  ImportDialog,
  SyncDialog,
  NewItemDialog,
  SettingsDialog,
  VerifyDialog,
} from './Dialogs.tsx';
import { ItemDetail, ItemTile, KIND_ICON, KIND_TILE, TagChips, tagStyle } from './ItemDetail.tsx';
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
  | 'wallet'
  | 'custom'
  | 'settings'
  | 'export'
  | 'import'
  | 'sync'
  | 'verify'
  | 'generator'
  | 'folder'
  | null;

const DAY = 86_400_000;
/** Touches starting this close to the left edge open the side menu, not a row swipe. */
const EDGE = 24;
/** How far a swiped row slides to show its action. */
const REVEAL = 88;
const SORTS = ['title', 'updated', 'created', 'size', 'expires', 'type'] as const;
const CHIPS: View[] = [
  { type: 'all' },
  { type: 'favorites' },
  { type: 'kind', id: 'credential' },
  { type: 'kind', id: 'env' },
  { type: 'kind', id: 'wallet' },
  { type: 'kind', id: 'custom' },
  { type: 'kind', id: 'note' },
  { type: 'kind', id: 'file' },
  { type: 'expiring' },
];
const viewKey = (v: View) => ('id' in v ? `${v.type}:${v.id}` : v.type);
const narrow = () => matchMedia('(max-width: 1023px)').matches;

function viewTitle(v: View, vault: Vault): string {
  switch (v.type) {
    case 'all':
      return t('all');
    case 'favorites':
      return t('favorites');
    case 'expiring':
      return t('expiring');
    case 'trash':
      return t('trash');
    case 'folder':
      return vault.index.folders[v.id]?.name ?? t('folders');
    case 'tag':
      return `#${v.id}`;
    case 'kind':
      return t(`chip_${v.id}`);
    case 'project':
      return v.id;
  }
}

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
  const { session, rev, saving, mutate, save, lock, toast, fail, confirm, platform, prefs } =
    useApp();
  const vault = session!.vault;
  const [view, setViewState] = useState<View>({ type: 'all' });
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('title');
  const [desc, setDesc] = useState(false);
  const [selected, setSelected] = useState<Id | null>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [drawer, setDrawer] = useState(false);
  const [sortSheet, setSortSheet] = useState(false);
  const [searching, setSearching] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const phoneSearch = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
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

  // Phones: the detail slides over the list (a view transition). Wide screens switch at once,
  // so clicking through items is never held up by an animation.
  const select = useCallback((id: Id | null) => {
    if (narrow()) startTransition(() => setSelected(id));
    else setSelected(id);
  }, []);
  useBackLayer(selected !== null, () => select(null));

  const setView = (v: View) => {
    setViewState(v);
    setSelected(null);
    setDrawer(false);
    scroller.current?.scrollTo({ top: 0 });
  };

  // 3D: Jalraj's hall is home. A door opens its 3D room (or the list, for views without one yet); a creature
  // opens its tag's list; "Ghar" goes back. In a room, clicking an item opens its detail beside it.
  const world3d = prefs.view === '3d' && hasWebGL();
  const [mode, setMode] = useState<'hall' | 'room' | 'list'>('hall');
  const inWorld = world3d && mode !== 'list';
  const roomItems = useMemo<RoomItem[]>(
    () =>
      items.map((it) => ({
        id: it.id,
        title: it.title,
        sub: subtitle(it),
        tags: it.tags,
        created: it.createdAt,
      })),
    [items],
  );
  useEffect(() => {
    if (!world3d) return;
    worldBus.set({
      place: mode === 'list' ? 'away' : mode,
      room: mode === 'room' ? (view as HallPick) : null,
      items: mode === 'room' ? roomItems : [],
    });
    // the page lets clicks through to the 3D world; only its own bars, panels and dialogs catch them
    document.documentElement.classList.toggle('in-hall', mode !== 'list');
    return () => document.documentElement.classList.remove('in-hall');
  }, [world3d, mode, view, roomItems]);
  useEffect(
    () =>
      worldBus.onPick((p) => {
        setView(p);
        setMode(has3DRoom(p) ? 'room' : 'list');
      }),
    // setView only touches state setters and a ref
    [],
  );
  useEffect(() => worldBus.onOpen((id) => select(id)), [select]);
  useBackLayer(world3d && mode !== 'hall' && selected === null, () => setMode('hall'));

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

  /** Swipe left: to trash at once (it is recoverable), with Undo in the toast. */
  const trashWithUndo = async (id: Id) => {
    const it = idx.items[id];
    if (!it) return;
    try {
      await mutate((v) => v.trashItem(id));
      haptic('light');
      toast(t('movedToTrash', { name: it.title }), 'info', {
        label: t('undo'),
        run: () => void mutate((v) => v.restoreItem(id)).catch(fail),
      });
    } catch (e) {
      fail(e);
    }
  };
  const toggleFavorite = (id: Id) => {
    const it = idx.items[id];
    if (!it) return;
    haptic('light');
    void mutate((v) => v.updateItem(id, { favorite: !it.favorite })).catch(fail);
  };
  const emptyTrash = async () => {
    if (await confirm({ title: t('emptyTrashAll'), body: t('confirmEmptyTrash'), danger: true }))
      await mutate((v) => v.emptyTrash());
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
      const k = e.key.toLowerCase();
      let act: (() => void) | null = null;
      if (mod && k === 'k') act = () => searchRef.current?.focus();
      else if (mod && k === 's') act = () => void save();
      else if (mod && k === 'l') act = () => lockFx(innerWidth / 2, innerHeight / 2);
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
  const backupText =
    days === null
      ? t('neverBackedUp')
      : days === 0
        ? t('lastBackupToday')
        : t('lastBackup', { n: days });

  /** Lock with a show: the glass breaks from (x, y) and Heera ducks into his shell. */
  const lockFx = (x: number, y: number) => {
    heera.shatter(x, y);
    heera.flash('hide', 2600);
    heera.say('Tijori band. Bye Malik! 👋', 2600);
    void lock();
  };

  const doBackup = async () => {
    try {
      if (await backupVault(platform, vault)) {
        await mutate(() => {});
        await save();
        toast(t('backupDone'), 'success');
        heera.celebrate('Backup ho gaya! 💎');
      }
    } catch (e) {
      fail(e);
    }
  };

  const title = viewTitle(view, vault);
  const tab =
    dialog === 'settings' ? 3 : searching || query ? 2 : view.type === 'favorites' ? 1 : 0;
  const swipe = view.type !== 'trash' && matchMedia('(pointer: coarse)').matches;

  const sidebar = (
    <Sidebar
      view={view}
      setView={setView}
      onNewFolder={() => setDialog('folder')}
      openDialog={(d) => (setDrawer(false), setDialog(d))}
    />
  );

  const phoneHeader = (
    <div className="px-4 pt-1 pb-3 md:hidden">
      <div className="flex items-center gap-1">
        <h1 className="min-w-0 flex-1 truncate text-3xl font-bold tracking-tight">{title}</h1>
        {view.type === 'trash' && (
          <Button variant="danger" disabled={!items.length} onClick={emptyTrash}>
            {t('emptyTrashAll')}
          </Button>
        )}
        <Button
          variant="ghost"
          aria-label={t('sortBy')}
          className="-mr-2 min-w-12"
          onClick={() => setSortSheet(true)}
        >
          <Icon name="sort" className="size-5" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        {t('items', { n: items.length })}
        {backupStale && (
          <button
            type="button"
            onClick={doBackup}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-full bg-warn/15 px-3 text-xs font-semibold text-warn"
          >
            <Icon name="alert" className="size-3.5" /> {backupText} · {t('backupNow')}
          </button>
        )}
      </div>
      <label className="relative mt-3 block">
        <span className="sr-only">{t('search')}</span>
        <Icon
          name="search"
          className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted"
        />
        <input
          ref={phoneSearch}
          enterKeyHint="search"
          autoComplete="off"
          placeholder={t('searchHint')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setSearching(true)}
          onBlur={() => setSearching(false)}
          className="h-12 w-full rounded-2xl border border-line bg-raised pr-12 pl-12 text-base outline-none placeholder:text-muted focus:border-brand focus:ring-4 focus:ring-brand/20"
        />
        {query && (
          <button
            type="button"
            aria-label={t('clearSearch')}
            className="absolute top-1/2 right-1 grid size-10 -translate-y-1/2 place-items-center rounded-full text-muted"
            onClick={() => setQuery('')}
          >
            <Icon name="x" />
          </button>
        )}
      </label>
      <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
        {CHIPS.map((c) => {
          const on = viewKey(c) === viewKey(view);
          return (
            <button
              key={viewKey(c)}
              type="button"
              aria-pressed={on}
              onClick={() => setView(c)}
              className={cx(
                'pressable ripple h-9 shrink-0 rounded-full px-4 text-sm font-medium',
                on ? 'bg-brand text-white' : 'border border-line bg-surface text-muted',
              )}
            >
              {c.type === 'all' ? t('chipAll') : viewTitle(c, vault)}
            </button>
          );
        })}
      </div>
      {currentFolder && (
        <Breadcrumbs
          id={currentFolder}
          onPick={(id) => setView(id ? { type: 'folder', id } : { type: 'all' })}
        />
      )}
    </div>
  );

  const empty =
    view.type === 'trash' ? (
      <Empty icon="trash" text={t('emptyTrash')} />
    ) : query ? (
      <Empty icon="search" text={t('emptySearch')} />
    ) : (
      <Empty icon="shield" text={t('emptyVault')}>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={() => setDialog('credential')}>
            <Icon name="key" /> {t('newCredential')}
          </Button>
          <Button onClick={() => fileInput.current?.click()}>
            <Icon name="upload" /> {t('addFiles')}
          </Button>
        </div>
      </Empty>
    );

  return (
    <div className="with-list-timeline flex h-full flex-col">
      {inWorld && mode === 'hall' ? (
        <HallBar
          onAll={() => {
            setView({ type: 'all' });
            setMode('list');
          }}
          onSettings={() => setDialog('settings')}
          onLock={() => void lock()}
        />
      ) : inWorld ? (
        <RoomView
          title={`${title} · ${items.length}`}
          selected={selected && idx.items[selected] ? selected : null}
          onHome={() => setMode('hall')}
          onList={() => setMode('list')}
          onNew={() =>
            setDialog(view.type === 'kind' && view.id !== 'file' ? view.id : 'credential')
          }
          onClose={() => select(null)}
          onExport={() => setDialog('export')}
          onLock={() => void lock()}
        />
      ) : (
        <>
          {/* top bar (phones: menu, a title that appears once the large one scrolls away, lock) */}
          <header
            className={cx(
              'flex items-center gap-1 bg-canvas/85 px-1.5 py-1 md:gap-2 md:border-b md:border-line md:px-3 md:py-2',
              selected && 'max-md:hidden',
            )}
          >
            <Button
              variant="ghost"
              className="min-w-12 md:hidden"
              aria-label={t('mobileMenu')}
              onClick={() => setDrawer(true)}
            >
              <Icon name="menu" className="size-5" />
            </Button>
            <span className="hidden md:inline-flex">
              <Logo size={24} />
            </span>
            <span className="hidden font-display text-lg font-semibold md:inline">{idx.name}</span>
            <span
              aria-hidden
              className="collapse-title min-w-0 flex-1 truncate font-semibold md:hidden"
            >
              {title}
            </span>
            <div className="relative mx-2 hidden max-w-md flex-1 md:block">
              <Icon name="search" className="absolute top-2.5 left-2.5 text-muted" />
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
                'pressable hidden rounded-full px-2.5 py-1 text-xs font-medium md:block',
                backupStale ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok',
              )}
            >
              {backupText}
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
            <Button
              variant="ghost"
              className="group/gear max-md:hidden"
              aria-label={t('settings')}
              onClick={() => setDialog('settings')}
            >
              <Icon
                name="gear"
                className="transition-[rotate] duration-(--dur-slow) group-hover/gear:rotate-90"
              />
            </Button>
            <Button
              variant="ghost"
              className="min-w-12"
              aria-label={t('lock')}
              data-testid="lock"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                lockFx(r.left + r.width / 2, r.top + r.height / 2);
              }}
            >
              <Icon name="lock" className="size-5 md:size-4" />
            </Button>
          </header>
          {backupStale && (
            <div
              role="alert"
              className="hidden items-center gap-2 bg-warn/15 px-3 py-1.5 text-sm text-warn md:flex"
            >
              <Icon name="alert" /> {days === null ? t('backupNever') : t('backupWarning')}
              <Button variant="ghost" className="ml-auto text-warn underline" onClick={doBackup}>
                {t('backupNow')}
              </Button>
            </div>
          )}
          <div className="flex min-h-0 flex-1">
            <aside className="hidden w-60 shrink-0 overflow-auto border-r border-line bg-canvas/85 md:block">
              {sidebar}
            </aside>
            <Drawer open={drawer} onOpen={() => setDrawer(true)} onClose={() => setDrawer(false)}>
              {sidebar}
            </Drawer>
            {/* list */}
            <section
              aria-label={t('items', { n: items.length })}
              className={cx(
                'relative flex min-w-0 flex-1 flex-col bg-canvas/85 md:border-r md:border-line lg:max-w-md',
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
              <div className="flex items-center gap-1 md:border-b md:border-line md:px-2 md:py-1.5">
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
                        void addFiles(
                          [...(e.target.files ?? [])].map((file) => ({ file, path: [] })),
                        ),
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
                    className="max-md:hidden"
                    disabled={!items.length}
                    onClick={emptyTrash}
                  >
                    {t('emptyTrashAll')}
                  </Button>
                )}
                <span className="ml-auto hidden text-xs text-muted md:inline">
                  {t('items', { n: items.length })}
                </span>
                <select
                  aria-label={t('sortBy')}
                  className="hidden rounded-lg border border-line bg-surface px-1 py-1 text-xs md:block"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortKey)}
                >
                  {SORTS.map((k) => (
                    <option key={k} value={k}>
                      {t(`sort_${k}`)}
                    </option>
                  ))}
                </select>
                <Button
                  variant="ghost"
                  className="max-md:hidden"
                  aria-label="direction"
                  onClick={() => setDesc(!desc)}
                >
                  {desc ? '↓' : '↑'}
                </Button>
              </div>
              {currentFolder && (
                <div className="hidden md:block">
                  <Breadcrumbs
                    id={currentFolder}
                    onPick={(id) => setView(id ? { type: 'folder', id } : { type: 'all' })}
                  />
                </div>
              )}
              {busy && (
                <div className="px-3 py-1 text-xs text-muted">
                  {t('saving')} {busy}
                </div>
              )}
              <ItemList
                key={viewKey(view)}
                scroller={scroller}
                items={items}
                selected={selected}
                onSelect={select}
                header={phoneHeader}
                empty={empty}
                swipe={swipe}
                onTrash={trashWithUndo}
                onFavorite={toggleFavorite}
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
                <ViewTransition key={selected} enter="detail-in" exit="detail-out" default="none">
                  <div className="min-h-full bg-canvas">
                    <ItemDetail
                      id={selected}
                      onBack={() => select(null)}
                      onExport={() => setDialog('export')}
                    />
                  </div>
                </ViewTransition>
              ) : (
                <Dashboard
                  onView={setView}
                  onSelect={select}
                  onNew={() => setDialog('credential')}
                  onBackup={doBackup}
                  onSync={() => setDialog('sync')}
                />
              )}
            </section>
          </div>
          {/* phone tab bar with a sliding pill */}
          <nav
            aria-label="bottom"
            className={cx(
              'relative grid grid-cols-4 border-t border-line bg-surface md:hidden',
              selected && 'hidden',
            )}
          >
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-0 w-1/4 transition-transform duration-(--dur-slow) ease-(--ease-spring)"
              style={{ transform: `translateX(${tab * 100}%)` }}
            >
              <span className="absolute inset-x-4 inset-y-2 rounded-2xl bg-brand/15" />
            </span>
            {(
              [
                ['items', 'grid', t('mobileItems')],
                ['favorites', 'star', t('favorites')],
                ['search', 'search', t('search')],
                ['settings', 'gear', t('settings')],
              ] as const
            ).map(([k, icon, label], i) => (
              <button
                key={k}
                type="button"
                aria-current={tab === i ? 'page' : undefined}
                className={cx(
                  'relative flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-medium',
                  tab === i ? 'text-brand-fg' : 'text-muted',
                )}
                onClick={() => {
                  if (k === 'items') {
                    setQuery('');
                    setView({ type: 'all' });
                  }
                  if (k === 'favorites') setView({ type: 'favorites' });
                  if (k === 'search') {
                    scroller.current?.scrollTo({ top: 0 });
                    phoneSearch.current?.focus();
                  }
                  if (k === 'settings') setDialog('settings');
                }}
              >
                <Icon
                  name={icon}
                  className={cx('size-6', tab === i && icon === 'star' && 'fill-current')}
                />
                {label}
              </button>
            ))}
          </nav>
          {world3d && (
            <button type="button" className="hall-home pressable" onClick={() => setMode('hall')}>
              <Icon name="chevron" className="size-5 rotate-180" />
              {t('hallHome')}
            </button>
          )}
        </>
      )}
      {sortSheet && (
        <Modal title={t('sortBy')} onClose={() => setSortSheet(false)}>
          <div role="radiogroup" aria-label={t('sortBy')} className="-mx-2 flex flex-col">
            {SORTS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={sort === k}
                className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-left text-base active:bg-raised"
                onClick={() => setSort(k)}
              >
                <span className="flex-1">{t(`sort_${k}`)}</span>
                {sort === k && <Icon name="check" className="animate-pop size-5 text-brand-fg" />}
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-raised p-1">
            {([false, true] as const).map((d) => (
              <button
                key={String(d)}
                type="button"
                aria-pressed={desc === d}
                onClick={() => setDesc(d)}
                className={cx(
                  'pressable min-h-11 rounded-xl text-sm font-medium',
                  desc === d ? 'bg-surface text-fg shadow' : 'text-muted',
                )}
              >
                {d ? t('sortDesc') : t('sortAsc')}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {(dialog === 'credential' ||
        dialog === 'note' ||
        dialog === 'env' ||
        dialog === 'wallet' ||
        dialog === 'custom') && (
        <NewItemDialog
          kind={dialog}
          folderId={currentFolder}
          onClose={() => setDialog(null)}
          onCreated={select}
        />
      )}
      {dialog === 'settings' && <SettingsDialog onClose={() => setDialog(null)} />}
      {dialog === 'export' && (
        <ExportDialog onClose={() => setDialog(null)} folderId={currentFolder} itemId={selected} />
      )}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog === 'sync' && <SyncDialog onClose={() => setDialog(null)} />}
      {dialog === 'verify' && <VerifyDialog onClose={() => setDialog(null)} />}
      {dialog === 'generator' && <GeneratorDialog onClose={() => setDialog(null)} />}
      {dialog === 'folder' && (
        <FolderNameDialog parentId={currentFolder} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

/** Phones: a floating + that opens upward over a scrim. Wide screens: a "New" dropdown. */
function NewMenu({ onPick, onFolder }: { onPick: (k: ItemKind) => void; onFolder: () => void }) {
  const [open, setOpen] = useState(false);
  useBackLayer(open, () => setOpen(false));
  const entries = [
    ...(['credential', 'wallet', 'custom', 'env', 'note', 'file'] as const).map(
      (k) =>
        [
          k === 'file' ? t('addFiles') : t(`kind_${k}`),
          KIND_ICON[k],
          KIND_TILE[k],
          () => onPick(k),
        ] as const,
    ),
    [t('addFolder'), 'folder', 'bg-raised text-muted', onFolder] as const,
  ];
  return (
    <div className="max-md:fixed max-md:right-4 max-md:bottom-[calc(env(safe-area-inset-bottom)+5rem)] max-md:z-30 md:relative">
      {open && (
        <div
          aria-hidden
          className="animate-fade-in fixed inset-0 bg-black/40 md:bg-transparent"
          onClick={() => setOpen(false)}
        />
      )}
      <Button
        variant="primary"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('newItem')}
        onClick={() => setOpen(!open)}
        data-testid="new"
        className="relative max-md:size-14 max-md:rounded-2xl max-md:p-0 max-md:shadow-[0_14px_34px_-10px_var(--brand)]"
      >
        <Icon
          name="plus"
          className={cx(
            'transition-[rotate] duration-(--dur-base) ease-(--ease-spring) max-md:size-6',
            open && 'max-md:rotate-45',
          )}
        />
        <span className="max-md:hidden">{t('newItem')}</span>
      </Button>
      {open && (
        <div
          role="menu"
          className="animate-pop-in absolute z-20 flex w-56 origin-bottom-right flex-col gap-0.5 rounded-2xl border border-line bg-surface p-1.5 shadow-2xl max-md:right-0 max-md:bottom-16 md:top-11 md:left-0 md:origin-top-left"
          onClick={() => setOpen(false)}
        >
          {entries.map(([label, icon, tile, run], i) => (
            <button
              key={label}
              role="menuitem"
              type="button"
              style={{ '--i': i } as CSSProperties}
              className="rise ripple group flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left text-sm font-medium hover:bg-raised active:bg-raised md:min-h-9"
              onClick={run}
            >
              <span
                className={cx(
                  'grid size-8 place-items-center rounded-lg transition-[scale,rotate] group-hover:scale-110 group-hover:-rotate-6 md:size-7',
                  tile,
                )}
                aria-hidden
              >
                <Icon name={icon} />
              </span>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Phones: side menu that slides in from the left; opens from the left edge too. */
function Drawer({
  open,
  onOpen,
  onClose,
  children,
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  useBackLayer(open, onClose);
  // A touch that starts within EDGE px of the left edge and moves right opens it. (With Android
  // gesture navigation the very edge belongs to the system Back gesture.)
  useEffect(() => {
    if (open) return;
    let s: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && e.clientX < EDGE && innerWidth < 768)
        s = { x: e.clientX, y: e.clientY };
    };
    const move = (e: PointerEvent) => {
      if (!s) return;
      const dx = e.clientX - s.x;
      if (Math.abs(e.clientY - s.y) > Math.abs(dx)) s = null;
      else if (dx > 40) {
        s = null;
        onOpen();
      }
    };
    const end = () => (s = null);
    addEventListener('pointerdown', down);
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
    return () => {
      removeEventListener('pointerdown', down);
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
    };
  }, [open, onOpen]);
  const swipe = useRef<number | null>(null);
  return (
    <div className={cx('fixed inset-0 z-30 md:hidden', !open && 'pointer-events-none')}>
      <div
        aria-hidden
        className={cx(
          'absolute inset-0 bg-black/50 transition-opacity duration-(--dur-base)',
          open ? 'opacity-100' : 'opacity-0',
        )}
        onClick={onClose}
      />
      <aside
        inert={!open}
        className={cx(
          'absolute inset-y-0 left-0 w-[min(20rem,85vw)] touch-pan-y overflow-auto rounded-r-3xl border-r border-line bg-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-2xl transition-[translate,visibility] duration-(--dur-slow) ease-(--ease-out)',
          open ? 'visible translate-x-0' : 'invisible -translate-x-full',
        )}
        onPointerDown={(e) => (swipe.current = e.clientX)}
        onPointerMove={(e) => {
          if (swipe.current !== null && e.clientX - swipe.current < -60) {
            swipe.current = null;
            onClose();
          }
        }}
        onPointerUp={() => (swipe.current = null)}
      >
        {children}
      </aside>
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
    case 'custom': {
      const first = d.fields.find((f) => !f.hidden && f.value)?.value.split('\n')[0];
      return [d.type, first].filter(Boolean).join(' · ');
    }
    case 'wallet': {
      const a =
        d.address.length > 18 ? `${d.address.slice(0, 8)}…${d.address.slice(-6)}` : d.address;
      return [d.network, a].filter(Boolean).join(' · ');
    }
    default:
      return '';
  }
}

/** Soft, static illustration: a tilted tile with an icon over a brand glow. */
function EmptyArt({ icon }: { icon: string }) {
  return (
    <div aria-hidden className="relative grid size-32 place-items-center">
      <div className="absolute inset-0 rounded-full bg-[radial-gradient(closest-side,var(--brand),transparent)] opacity-30" />
      <div className="absolute top-4 right-2 size-10 rotate-12 rounded-2xl border border-line bg-raised" />
      <div className="absolute bottom-5 left-2 size-7 -rotate-12 rounded-xl border border-line bg-raised" />
      <div className="relative grid size-20 -rotate-6 place-items-center rounded-3xl border border-line bg-surface shadow-2xl">
        <Icon name={icon} className="size-9 text-brand-fg" />
      </div>
    </div>
  );
}

function Empty({ icon, text, children }: { icon: string; text: string; children?: ReactNode }) {
  return (
    <div className="rise flex flex-col items-center px-8 pt-8 pb-6 text-center">
      <EmptyArt icon={icon} />
      <p className="mt-4 max-w-xs text-sm text-muted">{text}</p>
      {children}
    </div>
  );
}

function ItemList({
  scroller,
  items,
  selected,
  onSelect,
  header,
  empty,
  swipe,
  onTrash,
  onFavorite,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  items: Item[];
  selected: Id | null;
  onSelect: (id: Id) => void;
  header: ReactNode;
  empty: ReactNode;
  swipe: boolean;
  onTrash: (id: Id) => void;
  onFavorite: (id: Id) => void;
}) {
  const head = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [openRow, setOpenRow] = useState<{ id: Id; side: Side } | null>(null);
  // rows of a freshly shown list rise in one after another; rows scrolled into view later do not
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    const tm = setTimeout(() => setFresh(false), 800);
    return () => clearTimeout(tm);
  }, []);
  useEffect(() => {
    const el = head.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setMargin(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const rowH = matchMedia('(min-width: 768px)').matches ? 56 : 72;
  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowH,
    overscan: 8,
    scrollMargin: margin,
  });
  const now = Date.now();
  return (
    <div
      ref={scroller}
      className="list-scroll relative min-h-0 flex-1 touch-pan-y overflow-auto overscroll-contain"
      onScroll={() => openRow && setOpenRow(null)}
    >
      <div ref={head}>{header}</div>
      {!items.length ? (
        empty
      ) : (
        <div
          role="listbox"
          aria-label="items"
          data-testid="item-list"
          className="relative"
          style={{ height: v.getTotalSize() }}
        >
          {v.getVirtualItems().map((row) => {
            const it = items[row.index]!;
            return (
              <Row
                key={it.id}
                it={it}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: row.size,
                  transform: `translateY(${row.start - margin}px)`,
                }}
                rise={fresh ? Math.min(row.index, 12) : null}
                expiring={!!it.expiresAt && it.expiresAt < now + 14 * DAY}
                selected={selected === it.id}
                onSelect={onSelect}
                swipe={swipe}
                open={openRow?.id === it.id ? openRow.side : null}
                setOpen={(side) => setOpenRow(side ? { id: it.id, side } : null)}
                onTrash={onTrash}
                onFavorite={onFavorite}
              />
            );
          })}
        </div>
      )}
      {/* room to scroll the last row clear of the + button */}
      <div className="h-24 md:hidden" />
    </div>
  );
}

type Side = 'fav' | 'trash';

/**
 * One row. Touch: swipe right shows Favorite, swipe left shows Trash. Past the threshold the
 * button is revealed (never acted on directly); a tap on it acts.
 */
function Row({
  it,
  style,
  rise,
  expiring,
  selected,
  onSelect,
  swipe,
  open,
  setOpen,
  onTrash,
  onFavorite,
}: {
  it: Item;
  style: CSSProperties;
  rise: number | null;
  expiring: boolean;
  selected: boolean;
  onSelect: (id: Id) => void;
  swipe: boolean;
  open: Side | null;
  setOpen: (s: Side | null) => void;
  onTrash: (id: Id) => void;
  onFavorite: (id: Id) => void;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const g = useRef<{ x: number; y: number; on: boolean; past: boolean } | null>(null);
  const swiped = useRef(false);
  const base = open === 'fav' ? REVEAL : open === 'trash' ? -REVEAL : 0;
  const place = (x: number, animate: boolean) => {
    const el = inner.current;
    if (!el) return;
    el.style.transition = animate ? 'transform var(--dur-base) var(--ease-spring)' : 'none';
    el.style.transform = x ? `translateX(${x}px)` : '';
  };
  useEffect(() => place(base, true), [base]);

  const down = (e: ReactPointerEvent) => {
    swiped.current = false;
    if (swipe && e.pointerType === 'touch' && e.clientX >= EDGE)
      g.current = { x: e.clientX, y: e.clientY, on: false, past: false };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = g.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (g.current = null);
      if (Math.abs(dx) < 10) return;
      s.on = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    let x = base + dx;
    // rubber band past the button width
    if (Math.abs(x) > REVEAL) x = Math.sign(x) * (REVEAL + (Math.abs(x) - REVEAL) * 0.3);
    const past = Math.abs(x) > REVEAL * 0.6;
    if (past !== s.past) {
      s.past = past;
      if (past) haptic('light');
    }
    place(x, false);
  };
  const up = (e: ReactPointerEvent) => {
    const s = g.current;
    g.current = null;
    if (!s?.on) return;
    swiped.current = true;
    const x = base + e.clientX - s.x;
    const next: Side | null = x > REVEAL * 0.6 ? 'fav' : x < -REVEAL * 0.6 ? 'trash' : null;
    if (next === open) place(base, true);
    else setOpen(next);
  };
  const cancel = () => {
    if (g.current?.on) place(base, true);
    g.current = null;
  };

  return (
    <div style={style} className="overflow-hidden">
      <div
        className={cx('relative h-full', rise !== null && 'rise')}
        style={rise !== null ? ({ '--i': rise } as CSSProperties) : undefined}
      >
        {swipe && (
          <div className="absolute inset-x-0 inset-y-px flex" aria-hidden={!open}>
            <button
              type="button"
              tabIndex={open === 'fav' ? 0 : -1}
              aria-label={t('favorite')}
              className="flex flex-1 items-center bg-warn pl-7 text-white"
              onClick={() => (setOpen(null), onFavorite(it.id))}
            >
              <Icon name="star" className={cx('size-6', !it.favorite && 'fill-current')} />
            </button>
            <button
              type="button"
              tabIndex={open === 'trash' ? 0 : -1}
              aria-label={t('moveToTrash')}
              className="flex flex-1 items-center justify-end bg-danger pr-7 text-white"
              onClick={() => (setOpen(null), onTrash(it.id))}
            >
              <Icon name="trash" className="size-6" />
            </button>
          </div>
        )}
        <div
          ref={inner}
          role="option"
          aria-selected={selected}
          tabIndex={0}
          draggable={!swipe}
          onDragStart={(e) => e.dataTransfer.setData('text/x-vault-item', it.id)}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={cancel}
          onClick={() => {
            if (swiped.current) return void (swiped.current = false);
            if (open) return setOpen(null);
            onSelect(it.id);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSelect(it.id);
            const slot = e.currentTarget.parentElement?.parentElement;
            const to =
              e.key === 'ArrowDown'
                ? slot?.nextElementSibling
                : e.key === 'ArrowUp'
                  ? slot?.previousElementSibling
                  : null;
            to?.querySelector<HTMLElement>('[role=option]')?.focus();
          }}
          className={cx(
            'group ripple relative flex h-full cursor-pointer items-center gap-3 px-4 select-none active:bg-raised md:mx-2 md:my-[3px] md:h-[calc(100%-6px)] md:rounded-2xl md:border-2 md:px-3',
            selected
              ? 'bg-[color-mix(in_oklab,var(--brand)_14%,var(--canvas))] md:border-brand/50 md:shadow-[0_3px_0_var(--edge)]'
              : 'bg-canvas hover:bg-raised md:border-transparent md:bg-transparent md:hover:bg-raised',
          )}
        >
          <ItemTile
            item={it}
            className="size-11 rounded-2xl transition-[scale,rotate] group-hover:scale-105 group-hover:-rotate-3 group-active:scale-90 md:size-9 md:rounded-xl"
            iconClass="size-5 md:size-4"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-base font-medium md:text-sm">
              <span className="truncate font-display">{bareTitle(it.title)}</span>
              <TagChips item={it} max={2} className="max-w-[45%]" />
              {it.favorite && (
                <Icon name="star" className="size-3.5 shrink-0 fill-current text-warn" />
              )}
              {expiring && (
                <span className="shrink-0 rounded-full bg-warn/15 px-1.5 text-[10px] font-semibold text-warn">
                  {t('expiresAt')}
                </span>
              )}
            </div>
            <div className="truncate text-sm text-muted md:text-xs">{subtitle(it)}</div>
          </div>
          <div className="hidden text-[11px] text-muted xl:block">
            {fmtDate(it.updatedAt).split(',')[0]}
          </div>
          <Icon name="chevron" className="text-muted/60 lg:hidden" />
        </div>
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
      className="flex flex-wrap items-center gap-1 py-2 text-sm text-muted md:px-3 md:py-1 md:text-xs"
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
  const { session, rev, mutate, confirm, save, fail, platform } = useApp();
  const idx = session!.vault.index;
  const tags = useMemo(() => allTags(idx), [idx, rev]);
  const tagCount = useMemo(() => tagCounts(Object.values(idx.items)), [idx, rev]);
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
    count,
    ...rest
  }: { v: View; icon: string; label: string; count?: number } & Record<string, unknown>) => (
    <button
      type="button"
      onClick={() => setView(v)}
      aria-current={is(v) ? 'page' : undefined}
      className={cx(
        'ripple group/row flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left font-display text-base md:min-h-8 md:gap-2 md:rounded-xl md:px-2 md:text-sm',
        is(v)
          ? 'bg-brand/15 font-semibold text-brand-fg ring-2 ring-brand/40 ring-inset'
          : 'hover:bg-raised active:bg-raised',
      )}
      {...rest}
    >
      <Icon
        name={icon}
        className="size-5 transition-[translate,scale] group-hover/row:translate-x-0.5 group-hover/row:scale-110 md:size-4"
      />{' '}
      <span className="truncate">{label}</span>
      {count !== undefined && (
        <span className="ml-auto text-xs text-muted tabular-nums">{count}</span>
      )}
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
    <nav className="flex flex-col gap-4 p-3 md:p-2" aria-label="sidebar">
      <div className="flex items-center gap-3 px-2 pt-3 pb-1 md:hidden">
        <Logo size={36} />
        <div className="min-w-0">
          <div className="font-semibold">{branding.appName}</div>
          <div className="truncate text-sm text-muted">{idx.name}</div>
        </div>
      </div>
      <div>
        <div {...drop(null)}>
          <Row v={{ type: 'all' }} icon="file" label={t('all')} />
        </div>
        <Row v={{ type: 'favorites' }} icon="star" label={t('favorites')} />
        <Row v={{ type: 'expiring' }} icon="clock" label={t('expiring')} />
      </div>
      <div>
        <h3 className="mb-1 px-3 font-display text-[13px] font-semibold text-muted md:px-2">
          {t('types')}
        </h3>
        {(['credential', 'wallet', 'custom', 'env', 'note', 'file'] as const).map((k) => (
          <Row key={k} v={{ type: 'kind', id: k }} icon={KIND_ICON[k]} label={t(`kind_${k}`)} />
        ))}
      </div>
      {projects.length > 0 && (
        <div>
          <h3 className="mb-1 px-3 font-display text-[13px] font-semibold text-muted md:px-2">
            {t('projects')}
          </h3>
          {projects.map((p) => (
            <Row key={p} v={{ type: 'project', id: p }} icon="env" label={p} />
          ))}
        </div>
      )}
      <div>
        <div className="flex items-center justify-between pl-3 md:px-2">
          <h3 className="font-display text-[13px] font-semibold text-muted">{t('folders')}</h3>
          <Button
            variant="ghost"
            aria-label={t('newFolder')}
            onClick={onNewFolder}
            className="min-w-12 px-1 md:min-h-6 md:min-w-0"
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
          <h3 className="mb-1 px-3 font-display text-[13px] font-semibold text-muted md:px-2">
            {t('tags')}
          </h3>
          {tags.map((tg) => (
            <Row
              key={tg}
              v={{ type: 'tag', id: tg }}
              icon="tag"
              label={tg}
              count={tagCount.get(tg.toLowerCase())}
            />
          ))}
        </div>
      )}
      <div>
        <Row v={{ type: 'trash' }} icon="trash" label={t('trash')} />
      </div>
      <details className="group/tools border-t border-line pt-2">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-2xl px-3 font-display text-[13px] font-semibold text-muted select-none hover:bg-raised md:min-h-8 md:px-2 [&::-webkit-details-marker]:hidden">
          <Icon name="tools" />
          {t('tools')}
          <Icon name="chevron" className="ml-auto transition-[rotate] group-open/tools:rotate-90" />
        </summary>
        <div className="flex flex-col gap-1 pt-1">
          {session!.loc.share && (
            <Button
              variant="ghost"
              className="justify-start gap-3 md:gap-1.5"
              onClick={async () => {
                // save first, so the copy that leaves is the current one
                if (session!.vault.dirty && !(await save())) return;
                await session!.loc.share!().catch(fail);
              }}
            >
              <Icon name={platform.kind === 'android' ? 'upload' : 'folder'} />{' '}
              {t(platform.kind === 'android' ? 'shareVault' : 'showVaultFile')}
            </Button>
          )}
          <Button
            variant="ghost"
            className="justify-start gap-3 md:gap-1.5"
            onClick={() => openDialog('export')}
          >
            <Icon name="download" /> {t('exportTitle')}
          </Button>
          <Button
            variant="ghost"
            className="justify-start gap-3 md:gap-1.5"
            onClick={() => openDialog('import')}
          >
            <Icon name="upload" /> {t('importTitle')}
          </Button>
          <Button
            variant="ghost"
            className="justify-start gap-3 md:gap-1.5"
            onClick={() => openDialog('sync')}
          >
            <Icon name="sync" /> {t('syncTitle')}
          </Button>
          <Button
            variant="ghost"
            className="justify-start gap-3 md:gap-1.5"
            onClick={() => openDialog('verify')}
          >
            <Icon name="shield" /> {t('verifyBackup')}
          </Button>
          <Button
            variant="ghost"
            className="justify-start gap-3 md:gap-1.5"
            onClick={() => openDialog('generator')}
          >
            <Icon name="key" /> {t('generator')}
          </Button>
        </div>
      </details>
    </nav>
  );
}

/** Items per tag (title @mentions included), keyed lower-case. Trash not counted. */
function tagCounts(items: Item[]) {
  const m = new Map<string, number>();
  for (const it of items)
    if (it.deletedAt === undefined)
      for (const tg of itemTags(it)) m.set(tg.toLowerCase(), (m.get(tg.toLowerCase()) ?? 0) + 1);
  return m;
}

/** Home on wide screens, where the detail pane would sit empty: open water for Heera on top,
 *  and cards to jump to a type, a recent item or a tag. */
function Dashboard({
  onView,
  onSelect,
  onNew,
  onBackup,
  onSync,
}: {
  onView: (v: View) => void;
  onSelect: (id: Id) => void;
  onNew: () => void;
  onBackup: () => void;
  onSync: () => void;
}) {
  const { session, rev } = useApp();
  const idx = session!.vault.index;
  const { live, recent, kinds, tags } = useMemo(() => {
    const live = Object.values(idx.items).filter((i) => i.deletedAt === undefined);
    const count = tagCounts(live);
    return {
      live,
      recent: [...live].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5),
      kinds: (['credential', 'wallet', 'custom', 'env', 'note', 'file'] as const)
        .map((k) => [k, live.filter((i) => i.data.kind === k).length] as const)
        .filter(([, n]) => n > 0),
      tags: allTags(idx).map((tg) => [tg, count.get(tg.toLowerCase()) ?? 0] as const),
    };
  }, [idx, rev]);
  const card = 'rise sticker bg-surface/90 p-4';
  const head = 'mb-3 text-base font-semibold';
  return (
    <div data-sea className="flex min-h-full flex-col gap-4 p-6">
      <div data-sea data-heera-home className="flex min-h-56 flex-1 items-end justify-end">
        <div className="rise flex flex-col items-end gap-3 text-right">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight">{t('dashHello')}</h2>
            <p className="text-sm text-muted">{t('dashCount', { n: live.length })}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="primary" onClick={onNew}>
              <Icon name="plus" /> {t('newItem')}
            </Button>
            <Button onClick={onBackup}>
              <Icon name="shield" /> {t('backupNow')}
            </Button>
            <Button onClick={onSync}>
              <Icon name="sync" /> {t('syncTitle')}
            </Button>
          </div>
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <section className={card} style={{ '--i': 1 } as CSSProperties}>
          <h3 className={head}>{t('dashTypes')}</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {kinds.map(([k, n]) => (
              <button
                key={k}
                type="button"
                onClick={() => onView({ type: 'kind', id: k })}
                className={cx(
                  'pressable ripple flex flex-col items-start gap-1.5 rounded-2xl p-3 text-left hover:-translate-y-0.5',
                  KIND_TILE[k],
                )}
              >
                <span className="grid size-9 place-items-center rounded-full bg-surface/70">
                  <Icon name={KIND_ICON[k]} />
                </span>
                <span className="font-display text-3xl leading-none font-semibold tabular-nums">
                  {n}
                </span>
                <span className="truncate font-display text-xs font-medium opacity-85">
                  {t(`chip_${k}`)}
                </span>
              </button>
            ))}
          </div>
        </section>
        <section className={card} style={{ '--i': 2 } as CSSProperties}>
          <h3 className={head}>{t('dashRecent')}</h3>
          <ul className="flex flex-col gap-0.5">
            {recent.map((it) => (
              <li key={it.id}>
                <button
                  type="button"
                  onClick={() => onSelect(it.id)}
                  className="pressable ripple flex w-full items-center gap-3 rounded-2xl p-1.5 text-left hover:bg-raised"
                >
                  <ItemTile item={it} className="size-9 rounded-xl" iconClass="size-4" />
                  <span className="min-w-0 flex-1 truncate font-display text-[15px] font-medium">
                    {bareTitle(it.title)}
                  </span>
                  <span className="text-[11px] text-muted">
                    {fmtDate(it.updatedAt).split(',')[0]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        {tags.length > 0 && (
          <section className={cx(card, 'xl:col-span-2')} style={{ '--i': 3 } as CSSProperties}>
            <h3 className={head}>{t('tags')}</h3>
            <div className="flex flex-wrap gap-2">
              {tags.map(([tg, n]) => (
                <button
                  key={tg}
                  type="button"
                  onClick={() => onView({ type: 'tag', id: tg })}
                  className="pressable rounded-full px-3 py-1 font-display text-sm font-medium hover:-translate-y-0.5"
                  style={tagStyle(tg)}
                >
                  {tg} <span className="opacity-70 tabular-nums">{n}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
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
        className="min-w-11 px-1 opacity-0 group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100 md:min-h-6 md:min-w-0"
        onClick={() => setRename(f.name)}
      >
        ✎
      </Button>
      <Button
        variant="ghost"
        aria-label={`${t('delete')} ${f.name}`}
        className="min-w-11 px-1 opacity-0 group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100 md:min-h-6 md:min-w-0"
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

/** The only 2D chrome in Jalraj's hall: a title and the three things a door can't do. */
function HallBar({
  onAll,
  onSettings,
  onLock,
}: {
  onAll: () => void;
  onSettings: () => void;
  onLock: () => void;
}) {
  return (
    <div className="hall-ui">
      <h1 className="hall-title">{t('hallTitle')}</h1>
      {/* wide screens: top right; phones: a bar along the bottom, in thumb reach */}
      <nav className="hall-actions">
        <Button variant="ghost" onClick={onAll}>
          <Icon name="search" className="size-5" />
          {t('hallAll')}
        </Button>
        <Button variant="ghost" onClick={onSettings}>
          <Icon name="gear" className="size-5" />
          <span className="hall-label">{t('settings')}</span>
        </Button>
        <Button variant="ghost" onClick={onLock}>
          <Icon name="lock" className="size-5" />
          <span className="hall-label">{t('lock')}</span>
        </Button>
      </nav>
    </div>
  );
}

/** A 3D room's 2D chrome: back to the hall, the room's name, new item, the list; an opened item beside it. */
function RoomView({
  title,
  selected,
  onHome,
  onList,
  onNew,
  onClose,
  onExport,
  onLock,
}: {
  title: string;
  selected: Id | null;
  onHome: () => void;
  onList: () => void;
  onNew: () => void;
  onClose: () => void;
  onExport: () => void;
  onLock: () => void;
}) {
  return (
    <>
      <div className="hall-ui">
        <h1 className="hall-title">{title}</h1>
        <nav className="hall-actions">
          <Button variant="ghost" onClick={onHome}>
            <Icon name="chevron" className="size-5 rotate-180" />
            {t('hallHome')}
          </Button>
          <Button variant="ghost" onClick={onList}>
            <Icon name="menu" className="size-5" />
            {t('roomList')}
          </Button>
          <Button variant="ghost" onClick={onNew}>
            <Icon name="plus" className="size-5" />
            {t('newItem')}
          </Button>
          <Button variant="ghost" onClick={onLock}>
            <Icon name="lock" className="size-5" />
            <span className="hall-label">{t('lock')}</span>
          </Button>
        </nav>
      </div>
      {selected && (
        <aside className="room-detail hall-ui">
          <ItemDetail id={selected} onBack={onClose} onExport={onExport} />
        </aside>
      )}
    </>
  );
}
