import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { ListItemButton } from '@keeco/components/basic/ListItemButton';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton, IconButton } from '@keeco/components/basic/Controls';
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
  type ReactNode
} from 'react';
import {
  ContentState,
  Dropdown,
  Input,
  Modal,
  Popover,
  type MenuProps
} from '@keeco/components/basic';
import {
  ChevronRight,
  Copy,
  Download,
  FilePlus,
  FolderPlus,
  Home,
  LayoutGrid,
  List,
  MoreHorizontal,
  Eye,
  Search,
  Pencil,
  RefreshCw,
  Scissors,
  Trash2,
  X,
  SlidersHorizontal
} from 'lucide-react';
import './FileSystemExplorer.css';
import { useFileReadOnlyPresentation } from '@keeco/shared/hooks/useFileReadOnlyPresentation';

export interface FileSystemItem {
  id: string;
  name: string;
  folder?: boolean;
  /** Version-pinned resources can be opened but are outside the editable file catalog. */
  previewOnly?: boolean;
  canPreview?: boolean;
  mediaType?: string;
  icon?: ReactNode;
  modified?: string;
  type?: string;
  source?: string;
  size?: string;
  /** Values for page-specific columns passed via `columns`/`columnLabels`. */
  cells?: Record<string, ReactNode>;
}
export type FileSystemAction =
  'create-folder' | 'create-file' | 'rename' | 'copy' | 'move' | 'delete';
export interface FileSystemOperation<T> {
  action: FileSystemAction;
  item?: T;
  name?: string;
}
type Clipboard<T> = { items: T[]; cut: boolean } | undefined;
export interface FileSystemExplorerProps<T extends FileSystemItem> {
  label: string;
  items: T[];
  path?: { id: string; name: string }[];
  onNavigate?: (id: string) => void;
  onOpen: (item: T) => void;
  onPreview?: (item: T) => void;
  /** Owner actions retain their own authorization and conflict handling. */
  itemMenu?: (item: T | undefined) => MenuProps['items'];
  onCommand?: (
    command: 'rename' | 'delete' | 'copy' | 'cut' | 'paste' | 'cancel',
    item?: T
  ) => boolean;
  isCut?: (item: T) => boolean;
  clipboardState?: [Clipboard<T>, Dispatch<SetStateAction<Clipboard<T>>>];
  search?: boolean;
  directorySearch?: { value: string; change(value: string): void };
  errorAction?: ReactNode;
  onRefresh?: () => void | Promise<unknown>;
  onDraft?: (items: T[]) => void;
  onDownload?: (item: T) => void | Promise<unknown>;
  onOperation?: (operation: FileSystemOperation<T>) => Promise<unknown>;
  layout?: 'grid' | 'list';
  onLayoutChange?: (layout: 'grid' | 'list') => void;
  loading?: boolean;
  error?: string;
  footer?: ReactNode;
  notice?: ReactNode;
  toolbar?: ReactNode;
  leading?: ReactNode;
  children?: ReactNode;
  compact?: boolean;
  showItemCount?: boolean;
  rememberScroll?: boolean;
  browse?: boolean;
  /** Render the shared window toolbar above the list; catalog-style pages pass false. */
  chrome?: boolean;
  emptyText?: string;
  /** Present an empty page in the center of the file pane. */
  centerEmpty?: boolean;
  emptyActions?: ReactNode;
  emptyContent?: ReactNode;
  /** List columns after the name. Defaults to source, modified time and size. */
  columns?: ReadonlyArray<string>;
  /** Headers for columns beyond the builtin type/source/modified/size. */
  columnLabels?: Record<string, string>;
}

/** Shared desktop file interactions; adapters own persistence and authorization. */
export function FileSystemExplorer<T extends FileSystemItem>({
  label,
  items: allItems,
  path = [],
  onNavigate,
  onOpen,
  onPreview,
  itemMenu,
  onCommand,
  isCut,
  search = true,
  clipboardState,
  directorySearch,
  errorAction,
  onRefresh,
  onDownload,
  onDraft,
  onOperation: requestedOperation,
  layout: controlledLayout,
  onLayoutChange,
  loading,
  error,
  footer,
  notice: ownerNotice,
  toolbar,
  leading,
  children,
  compact = false,
  browse = false,
  chrome = true,
  emptyText,
  centerEmpty = false,
  emptyActions,
  emptyContent,
  showItemCount = !compact,
  rememberScroll = true,
  columns,
  columnLabels
}: FileSystemExplorerProps<T>) {
  useInterfaceLanguage();
  const [query, setQuery] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!container.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setNarrow(entry.contentRect.width < 720);
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const [searching, setSearching] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const term = (directorySearch?.value ?? query).trim().toLocaleLowerCase();
  const [localLayout, setLocalLayout] = useState<'grid' | 'list'>('list');
  const layout = controlledLayout ?? localLayout;
  const matchingItems =
    term && !directorySearch
      ? allItems.filter((item) => item.name.toLocaleLowerCase().includes(term))
      : allItems;
  const gridFolders = layout === 'grid' ? matchingItems.filter((item) => item.folder) : [];
  const groupGrid = gridFolders.length > 0 && gridFolders.length < matchingItems.length;
  const items = groupGrid
    ? [...gridFolders, ...matchingItems.filter((item) => !item.folder)]
    : matchingItems;
  const empty = !error && !loading && !items.length;
  const centered = centerEmpty && empty;
  const countVisible = showItemCount && !centered && !(error && !items.length);
  const readOnly = useFileReadOnlyPresentation();
  const onOperation = readOnly ? undefined : requestedOperation;
  const bulk = !readOnly && Boolean(onOperation || onDraft);
  const [selected, setSelected] = useState<string[]>([]);
  const ownClipboard = useState<Clipboard<T>>();
  const [clipboard, setClipboard] = clipboardState ?? ownClipboard;
  const [dialog, setDialog] = useState<{ action: FileSystemAction; items: T[] }>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const surface = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | undefined>(undefined);
  const operating = useRef(false);
  const location = path.map((part) => part.id).join('/');
  useEffect(() => {
    setSelected([]);
    setNotice('');
    setQuery('');
    setSearching(false);
    anchor.current = undefined;
  }, [location]);
  useEffect(() => {
    const node = surface.current;
    if (!node || !rememberScroll) return;
    const key = `keeco.materials.scroll:${label}:${location}`;
    const saved = (() => {
      try {
        return Number(sessionStorage.getItem(key));
      } catch {
        return 0;
      }
    })();
    if (Number.isFinite(saved) && saved > 0) node.scrollTop = saved;
    const remember = () => {
      try {
        sessionStorage.setItem(key, String(node.scrollTop));
      } catch {
        /* The open list stays usable when storage is blocked. */
      }
    };
    node.addEventListener('scroll', remember, { passive: true });
    return () => node.removeEventListener('scroll', remember);
  }, [label, location, rememberScroll]);
  const selection = items.filter((item) => selected.includes(item.id));
  const fields = [...(columns ?? ['source', 'modified', 'size'])];
  const fieldLabel: Record<string, string> = {
    type: interfaceCopy('类型'),
    source: interfaceCopy('来源'),
    modified: interfaceCopy('修改时间'),
    size: interfaceCopy('大小'),
    ...columnLabels
  };
  const fieldWidth: Record<string, string> = {
    type: '88px',
    source: '176px',
    modified: '116px',
    size: '88px',
    content: '88px',
    status: '96px',
    flag: '88px'
  };
  const listGrid = fields.map((field) => fieldWidth[field] ?? '96px').join(' ');
  function updateSearch(value: string) {
    if (directorySearch) directorySearch.change(value);
    else setQuery(value);
    setSelected([]);
  }
  function closeSearch() {
    setSearching(false);
    updateSearch('');
    requestAnimationFrame(() => searchButton.current?.focus());
  }
  function view(next: 'grid' | 'list') {
    setLocalLayout(next);
    onLayoutChange?.(next);
  }
  function ask(action: FileSystemAction, targets: T[] = []) {
    if (targets.some((item) => item.previewOnly)) return;
    setNotice('');
    setName(
      action === 'rename'
        ? (targets[0]?.name ?? '')
        : action === 'create-file'
          ? interfaceCopy('新建文本文件.txt')
          : interfaceCopy('新建文件夹')
    );
    setDialog({ action, items: targets });
  }
  async function run(operations: FileSystemOperation<T>[]) {
    if (!onOperation || operating.current) return false;
    operating.current = true;
    setBusy(true);
    setNotice('');
    let completed = 0;
    try {
      for (const operation of operations) {
        if ((await onOperation(operation)) === false) throw new Error(interfaceCopy('操作已取消'));
        completed++;
      }
      setSelected([]);
      try {
        await onRefresh?.();
      } catch {
        setNotice(interfaceCopy('操作已完成，列表刷新失败，请刷新查看。'));
      }
      return true;
    } catch (reason) {
      const pending = operations
        .slice(completed)
        .flatMap((operation) => (operation.item ? [operation.item] : []));
      setSelected(pending.map((item) => item.id));
      if (completed) {
        const done = new Set(
          operations
            .slice(0, completed)
            .flatMap((operation) => (operation.item ? [operation.item.id] : []))
        );
        setClipboard((value) =>
          value ? { ...value, items: value.items.filter((item) => !done.has(item.id)) } : value
        );
        setDialog((value) =>
          value ? { ...value, items: value.items.filter((item) => !done.has(item.id)) } : value
        );
      }
      const message = reason instanceof Error ? reason.message : interfaceCopy('操作失败，请重试');
      setNotice(
        completed
          ? interfaceCopy('已完成 {{v0}} 项，其余 {{v1}} 项未完成：{{v2}}', {
              v0: completed,
              v1: operations.length - completed,
              v2: message
            })
          : message
      );
      try {
        await onRefresh?.();
      } catch {
        /* Keep the original operation error visible. */
      }
      return false;
    } finally {
      operating.current = false;
      setBusy(false);
    }
  }
  async function paste() {
    if (!clipboard) return;
    if (
      (await run(
        clipboard.items.map((item) => ({ action: clipboard.cut ? 'move' : 'copy', item }))
      )) &&
      clipboard.cut
    )
      setClipboard(undefined);
  }
  function copy(targets: T[], cut: boolean) {
    if (targets.some((item) => item.previewOnly)) return;
    setClipboard({ items: targets, cut });
    setNotice(
      interfaceCopy('已{{v0}} {{v1}} 个项目，可进入目标文件夹后粘贴', {
        v0: cut ? interfaceCopy('剪切') : interfaceCopy('复制'),
        v1: targets.length
      })
    );
  }
  async function download(item: T) {
    try {
      await onDownload?.(item);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : interfaceCopy('下载失败，请重试'));
    }
  }
  async function refresh() {
    try {
      await onRefresh?.();
    } catch {
      setNotice(interfaceCopy('刷新失败，请重试'));
    }
  }
  function menu(targets: T[]): MenuProps {
    const writable = Boolean(onOperation) && !busy;
    const editableSelection = targets.every((item) => !item.previewOnly);
    // Owner menu keys may match built-in keys; retain their capability checks.
    const ownerItems = targets.length <= 1 ? (itemMenu?.(targets[0]) ?? []) : [];
    return {
      items: (
        [
          {
            key: 'open',
            label: interfaceCopy('打开'),
            disabled: targets.length !== 1,
            onClick: () => targets[0] && onOpen(targets[0])
          },
          ...(onPreview
            ? [
                {
                  key: 'preview',
                  label: interfaceCopy('快速预览'),
                  icon: <Eye size={15} />,
                  disabled:
                    targets.length !== 1 || targets[0]?.folder || targets[0]?.canPreview === false,
                  onClick: () => targets[0] && onPreview(targets[0])
                }
              ]
            : []),
          ...ownerItems.map((entry) =>
            entry && 'key' in entry ? { ...entry, key: `owner:${entry.key}` } : entry
          ),
          ...(onDraft &&
          !readOnly &&
          editableSelection &&
          targets.length &&
          targets.length <= 15 &&
          targets.every((item) => !item.folder)
            ? [
                {
                  key: 'draft',
                  label: interfaceCopy('用模板起草'),
                  onClick: () => onDraft(targets)
                }
              ]
            : []),
          { type: 'divider' },
          {
            key: 'refresh',
            label: interfaceCopy('刷新'),
            icon: <RefreshCw size={15} />,
            disabled: !onRefresh || busy,
            onClick: () => void refresh()
          },
          {
            key: 'view',
            label: interfaceCopy('查看方式'),
            children: [
              {
                key: 'list',
                label: interfaceCopy('{{v0}}列表', { v0: layout === 'list' ? '✓ ' : '' }),
                icon: <List size={15} />,
                onClick: () => view('list')
              },
              {
                key: 'grid',
                label: interfaceCopy('{{v0}}卡片', { v0: layout === 'grid' ? '✓ ' : '' }),
                icon: <LayoutGrid size={15} />,
                onClick: () => view('grid')
              }
            ]
          },
          { type: 'divider' },
          {
            key: 'new-folder',
            label: interfaceCopy('新建文件夹'),
            icon: <FolderPlus size={15} />,
            disabled: !writable,
            onClick: () => ask('create-folder')
          },
          {
            key: 'new-file',
            label: interfaceCopy('新建文件'),
            icon: <FilePlus size={15} />,
            disabled: !writable,
            onClick: () => ask('create-file')
          },
          { type: 'divider' },
          {
            key: 'cut',
            label: interfaceCopy('剪切'),
            icon: <Scissors size={15} />,
            disabled: !writable || !editableSelection || !targets.length,
            onClick: () => copy(targets, true)
          },
          {
            key: 'copy',
            label: interfaceCopy('复制'),
            icon: <Copy size={15} />,
            disabled: !writable || !editableSelection || !targets.length,
            onClick: () => copy(targets, false)
          },
          {
            key: 'paste',
            label: interfaceCopy('粘贴'),
            disabled: !writable || !clipboard,
            onClick: () => void paste()
          },
          {
            key: 'rename',
            label: interfaceCopy('重命名'),
            icon: <Pencil size={15} />,
            disabled: !writable || !editableSelection || targets.length !== 1,
            onClick: () => ask('rename', targets)
          },
          ...(onDownload && editableSelection
            ? [
                {
                  key: 'download',
                  label: interfaceCopy('下载'),
                  icon: <Download size={15} />,
                  disabled:
                    targets.length !== 1 || targets[0]?.folder || targets[0]?.canPreview === false,
                  onClick: () => targets[0] && void download(targets[0])
                }
              ]
            : []),
          { type: 'divider' },
          {
            key: 'delete',
            label: interfaceCopy('删除'),
            danger: true,
            icon: <Trash2 size={15} />,
            disabled: !writable || !editableSelection || !targets.length,
            onClick: () => ask('delete', targets)
          }
        ] satisfies NonNullable<MenuProps['items']>
      ).filter((item, index, all) => {
        const available = (entry: typeof item) => {
          if (!entry) return false;
          if ('type' in entry && entry.type === 'divider') return true;
          if (entry.key === 'refresh') return Boolean(onRefresh);
          if (
            ['new-folder', 'new-file', 'cut', 'copy', 'paste', 'rename', 'delete'].includes(
              String(entry.key)
            )
          )
            return Boolean(onOperation);
          return true;
        };
        if (!available(item)) return false;
        if (!item || !('type' in item) || item.type !== 'divider') return Boolean(item);
        const before = all.slice(0, index).filter(available).at(-1);
        const after = all.slice(index + 1).find(available);
        return (
          !(before && 'type' in before && before.type === 'divider') &&
          Boolean(before) &&
          !(after && 'type' in after && after.type === 'divider') &&
          Boolean(after)
        );
      })
    };
  }
  const compactPath = path.length > (narrow ? 2 : 4);
  const address =
    leading ??
    (onNavigate && (!compact || path.length > 0) && (
      <nav className="file-system-path" aria-label={interfaceCopy('文件夹路径')}>
        <ControlButton
          onClick={() => onNavigate('')}
          aria-current={!path.length ? 'page' : undefined}
          title={label}
        >
          <Home size={15} />
          <span>{label}</span>
        </ControlButton>
        {compactPath && (
          <Dropdown
            trigger={['click']}
            menu={{
              items: path.slice(0, -1).map((part) => ({
                key: part.id,
                label: part.name,
                onClick: () => onNavigate(part.id)
              }))
            }}
          >
            <IconButton label={interfaceCopy('上级文件夹')} icon={<MoreHorizontal size={15} />} />
          </Dropdown>
        )}
        {(compactPath ? path.slice(-1) : path).map((part) => (
          <span className="file-system-crumb" key={part.id}>
            <ChevronRight size={13} />
            <ControlButton
              onClick={() => onNavigate(part.id)}
              aria-current={part.id === path.at(-1)?.id ? 'page' : undefined}
              title={part.name}
            >
              {part.name}
            </ControlButton>
          </span>
        ))}
      </nav>
    ));
  const ownerTools =
    toolbar &&
    (narrow ? (
      <Popover
        trigger="click"
        placement="bottomRight"
        content={<div className="file-system-owner-tools">{toolbar}</div>}
      >
        <IconButton label={interfaceCopy('目录工具')} icon={<SlidersHorizontal size={17} />} />
      </Popover>
    ) : (
      <div className="file-system-owner-tools">{toolbar}</div>
    ));
  return (
    <div ref={container} className={`file-system-explorer${compact ? ' is-compact' : ''}`}>
      {chrome && selection.length === 0 && (
        <div className="file-system-toolbar">
          {search && (searching || Boolean(term)) ? (
            <div className="file-system-find">
              <Input
                autoFocus={searching}
                allowClear
                prefix={<Search size={15} aria-hidden />}
                aria-label={interfaceCopy('查找当前列表')}
                placeholder={interfaceCopy('查找当前列表中的文件或文件夹')}
                value={directorySearch?.value ?? query}
                onChange={(event) => updateSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                    event.stopPropagation();
                    closeSearch();
                  }
                }}
              />
              <IconButton
                label={interfaceCopy('关闭搜索')}
                icon={<X size={15} />}
                onClick={closeSearch}
              />
            </div>
          ) : (
            address
          )}
          <div
            className="file-system-tools"
            role="group"
            aria-label={interfaceCopy('文件显示方式')}
          >
            {search && !searching && !term && (
              <IconButton
                ref={searchButton}
                label={interfaceCopy('查找当前列表')}
                icon={<Search size={17} />}
                onClick={() => setSearching(true)}
              />
            )}
            {!narrow && (
              <span className="file-system-view-switch">
                <IconButton
                  label={interfaceCopy('卡片视图')}
                  icon={<LayoutGrid size={17} />}
                  aria-pressed={layout === 'grid'}
                  onClick={() => view('grid')}
                />
                <IconButton
                  label={interfaceCopy('列表视图')}
                  icon={<List size={17} />}
                  aria-pressed={layout === 'list'}
                  onClick={() => view('list')}
                />
              </span>
            )}
            {!narrow && onRefresh && (
              <IconButton
                label={interfaceCopy('刷新文件列表')}
                icon={<RefreshCw size={17} />}
                disabled={busy || loading}
                onClick={() => void refresh()}
              />
            )}
            <Dropdown menu={menu(selection)} trigger={['click']}>
              <IconButton label={interfaceCopy('文件操作')} icon={<MoreHorizontal size={18} />} />
            </Dropdown>
            {onOperation && (
              <IconButton
                label={interfaceCopy('新建文件夹')}
                icon={<FolderPlus size={17} />}
                disabled={busy}
                onClick={() => ask('create-folder')}
              />
            )}
            {clipboard && onOperation && (
              <ControlButton disabled={busy} onClick={() => void paste()}>
                {interfaceCopy('粘贴')}
              </ControlButton>
            )}
            {ownerTools}
          </div>
        </div>
      )}
      {selection.length > 0 && (
        <div
          className="file-system-selection"
          role="toolbar"
          aria-label={interfaceCopy('所选文件操作')}
        >
          {address}
          <span>{interfaceCopy('已选择 {{v0}} 个项目', { v0: selection.length })}</span>
          {selection.length === 1 && (
            <ControlButton onClick={() => onOpen(selection[0]!)}>
              {interfaceCopy('打开')}
            </ControlButton>
          )}
          {onPreview &&
            selection.length === 1 &&
            !selection[0]!.folder &&
            selection[0]!.canPreview !== false && (
              <ControlButton onClick={() => onPreview(selection[0]!)}>
                <Eye size={16} />
                {interfaceCopy('快速预览')}
              </ControlButton>
            )}
          {!narrow && onOperation && selection.every((item) => !item.previewOnly) && (
            <>
              <ControlButton disabled={busy} onClick={() => copy(selection, false)}>
                {interfaceCopy('复制')}
              </ControlButton>
              <ControlButton disabled={busy} onClick={() => copy(selection, true)}>
                {interfaceCopy('剪切')}
              </ControlButton>
              {selection.length === 1 && (
                <ControlButton disabled={busy} onClick={() => ask('rename', selection)}>
                  {interfaceCopy('重命名')}
                </ControlButton>
              )}
              <ControlButton disabled={busy} onClick={() => ask('delete', selection)}>
                {interfaceCopy('删除')}
              </ControlButton>
            </>
          )}
          <Dropdown menu={menu(selection)} trigger={['click']}>
            <IconButton label={interfaceCopy('文件操作')} icon={<MoreHorizontal size={18} />} />
          </Dropdown>
          {ownerTools}
          <ControlButton onClick={() => setSelected([])}>{interfaceCopy('取消选择')}</ControlButton>
        </div>
      )}
      {error && (
        <StatusNotice as="p" tone="error" className="file-system-notice" role="alert">
          {error}
          {errorAction}
          {onRefresh && (
            <ControlButton onClick={() => void refresh()}>{interfaceCopy('重试')}</ControlButton>
          )}
        </StatusNotice>
      )}
      {notice && (
        <p className="file-system-notice" role="status">
          {notice}
        </p>
      )}
      {ownerNotice}
      {children ?? (
        <Dropdown menu={menu([])} trigger={['contextMenu']}>
          <div
            ref={surface}
            className="file-system-content"
            tabIndex={0}
            aria-label={interfaceCopy('{{v0}}文件区域', { v0: label })}
            onClick={(event) => {
              if (!(event.target as HTMLElement).closest('.file-system-entry, .file-system-check'))
                setSelected([]);
            }}
            onKeyDown={(event) => {
              // Independent controls keep their native keyboard behavior.
              if (
                event.target !== event.currentTarget &&
                !(event.target as HTMLElement).closest('.file-system-entry-open')
              )
                return;
              if ((event.target as HTMLElement).closest('input,textarea,[contenteditable="true"]'))
                return;
              const mod = event.ctrlKey || event.metaKey;
              const key = event.key.toLowerCase();
              if (chrome && search && mod && key === 'f' && !event.altKey && !event.shiftKey) {
                event.preventDefault();
                setSelected([]);
                setSearching(true);
                return;
              }
              const command =
                mod && key === 'c'
                  ? 'copy'
                  : mod && key === 'x'
                    ? 'cut'
                    : mod && key === 'v'
                      ? 'paste'
                      : key === 'f2'
                        ? 'rename'
                        : key === 'delete'
                          ? 'delete'
                          : key === 'escape'
                            ? 'cancel'
                            : undefined;
              if (command && selection.length <= 1 && onCommand?.(command, selection[0])) {
                event.preventDefault();
                return;
              }
              const focused = items.find(
                (entry) =>
                  entry.id ===
                  (event.target as HTMLElement).closest<HTMLElement>('[data-entry-id]')?.dataset
                    .entryId
              );
              const previewItem = focused ?? (selection.length === 1 ? selection[0] : undefined);
              if (
                key === ' ' &&
                previewItem &&
                onPreview &&
                !previewItem.folder &&
                previewItem.canPreview !== false
              ) {
                event.preventDefault();
                onPreview(previewItem);
              }
              if (['arrowdown', 'arrowup', 'home', 'end'].includes(key) && !event.altKey) {
                event.preventDefault();
                const buttons = Array.from(
                  surface.current?.querySelectorAll<HTMLButtonElement>('.file-system-entry-open') ??
                    []
                );
                const current = buttons.indexOf(event.target as HTMLButtonElement);
                const next =
                  key === 'home'
                    ? 0
                    : key === 'end'
                      ? items.length - 1
                      : Math.max(
                          0,
                          Math.min(items.length - 1, current + (key === 'arrowdown' ? 1 : -1))
                        );
                const item = items[next];
                if (item) {
                  if (event.shiftKey) {
                    const start = Math.max(
                      0,
                      items.findIndex((entry) => entry.id === anchor.current)
                    );
                    setSelected(
                      items
                        .slice(Math.min(start, next), Math.max(start, next) + 1)
                        .map((entry) => entry.id)
                    );
                  } else {
                    setSelected([item.id]);
                    anchor.current = item.id;
                  }
                  buttons[next]?.focus();
                }
              }
              if (mod && key === 'a') {
                event.preventDefault();
                setSelected(items.map((item) => item.id));
              }
              if (mod && onOperation && selection.length && (key === 'c' || key === 'x')) {
                event.preventDefault();
                copy(selection, key === 'x');
              }
              if (mod && key === 'v' && onOperation) {
                event.preventDefault();
                void paste();
              }
              if (key === 'f2' && selection.length === 1 && onOperation) {
                event.preventDefault();
                ask('rename', selection);
              }
              if (key === 'delete' && selection.length && onOperation) {
                event.preventDefault();
                ask('delete', selection);
              }
              if (
                key === 'enter' &&
                selection.length === 1 &&
                !(event.target as HTMLElement).closest('button')
              ) {
                event.preventDefault();
                onOpen(selection[0]!);
              }
              if (key === 'escape') setSelected([]);
              if (event.altKey && key === 'arrowup') {
                event.preventDefault();
                onNavigate?.(path.at(-2)?.id ?? '');
              }
            }}
          >
            <div
              hidden={centered || Boolean(error && !items.length)}
              className="file-system-entries"
              data-layout={layout}
              data-bulk={bulk}
              data-columns={fields.join(' ')}
              role="list"
              aria-label={interfaceCopy('文件列表')}
              style={{ '--materials-grid': listGrid } as CSSProperties}
            >
              {layout === 'list' && (
                <div className="file-system-columns">
                  {bulk && (
                    <input
                      type="checkbox"
                      className="file-system-check"
                      aria-label={interfaceCopy('全选')}
                      disabled={!items.length}
                      ref={(input) => {
                        if (input)
                          input.indeterminate =
                            selection.length > 0 && selection.length < items.length;
                      }}
                      checked={items.length > 0 && selection.length === items.length}
                      onChange={(event) =>
                        setSelected(event.target.checked ? items.map((item) => item.id) : [])
                      }
                    />
                  )}
                  <span>{interfaceCopy('名称')}</span>
                  {fields.map((field) => (
                    <span key={field}>{fieldLabel[field]}</span>
                  ))}
                  <span className="file-system-columns-menu" />
                </div>
              )}
              {items.map((item, index) => (
                <Fragment key={item.id}>
                  {groupGrid && (index === 0 || index === gridFolders.length) && (
                    <div className="file-system-grid-label">
                      {interfaceCopy(index === 0 ? '文件夹' : '文件')}
                    </div>
                  )}
                  <Dropdown
                    trigger={['contextMenu']}
                    menu={menu(selected.includes(item.id) ? selection : [item])}
                  >
                    <div
                      role="listitem"
                      data-entry-id={item.id}
                      data-folder={Boolean(item.folder)}
                      className={`file-system-entry${selected.includes(item.id) ? ' is-selected' : ''}${isCut?.(item) || (clipboard?.cut && clipboard.items.some((entry) => entry.id === item.id)) ? ' is-cut' : ''}`}
                      onContextMenu={(event) => {
                        event.stopPropagation();
                        if (!selected.includes(item.id)) setSelected([item.id]);
                      }}
                    >
                      {bulk && (
                        <input
                          type="checkbox"
                          className="file-system-check"
                          aria-label={interfaceCopy('选择 {{v0}}', { v0: item.name })}
                          checked={selected.includes(item.id)}
                          onChange={(event) => {
                            anchor.current = item.id;
                            const checked = event.target.checked;
                            setSelected((current) =>
                              checked
                                ? [...new Set([...current, item.id])]
                                : current.filter((id) => id !== item.id)
                            );
                          }}
                        />
                      )}
                      <ListItemButton
                        className="file-system-entry-open"
                        variant="row"
                        title={item.name}
                        aria-label={item.name}
                        aria-pressed={selected.includes(item.id)}
                        onClick={(event) => {
                          if (!event.shiftKey) anchor.current = item.id;
                          if (event.shiftKey && selected.length) {
                            const start = Math.max(
                              0,
                              items.findIndex((entry) => entry.id === anchor.current)
                            );
                            setSelected(
                              items
                                .slice(Math.min(start, index), Math.max(start, index) + 1)
                                .map((entry) => entry.id)
                            );
                          } else if (event.ctrlKey || event.metaKey)
                            setSelected((current) =>
                              current.includes(item.id)
                                ? current.filter((id) => id !== item.id)
                                : [...current, item.id]
                            );
                          else {
                            anchor.current = item.id;
                            if (
                              event.detail <= 1 &&
                              (readOnly ||
                                browse ||
                                (event.target as HTMLElement).closest(
                                  '.file-system-name, .file-system-artwork'
                                ))
                            ) {
                              setSelected([]);
                              onOpen(item);
                            } else setSelected([item.id]);
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && !readOnly) {
                            event.preventDefault();
                            onOpen(item);
                          }
                        }}
                        onDoubleClick={
                          readOnly || browse
                            ? undefined
                            : (event) => {
                                if (
                                  !(event.target as HTMLElement).closest(
                                    '.file-system-name, .file-system-artwork'
                                  )
                                )
                                  onOpen(item);
                              }
                        }
                      >
                        <span className="file-system-artwork">
                          {item.icon ?? (
                            <FileTypeIcon
                              name={item.name}
                              mediaType={item.mediaType}
                              folder={item.folder}
                              size={layout === 'grid' && !item.folder ? 48 : 24}
                            />
                          )}
                        </span>
                        <span className="file-system-name">
                          {item.name}
                          {item.type &&
                            !fields.includes('type') &&
                            (compact || (browse && layout === 'list')) && (
                              <small className="file-system-type">{item.type}</small>
                            )}
                        </span>
                        {fields.map((field) =>
                          field === 'modified' ? (
                            <time key={field}>{item.modified || '—'}</time>
                          ) : (
                            <small
                              key={field}
                              className={
                                field === 'source'
                                  ? 'file-system-source'
                                  : field === 'type'
                                    ? 'file-system-type'
                                    : undefined
                              }
                            >
                              {(field === 'source'
                                ? item.source
                                : field === 'type'
                                  ? item.type
                                  : field === 'size'
                                    ? item.size
                                    : item.cells?.[field]) ?? '—'}
                            </small>
                          )
                        )}
                      </ListItemButton>
                      <Dropdown
                        trigger={['click']}
                        menu={menu(selected.includes(item.id) ? selection : [item])}
                      >
                        <IconButton
                          className="file-system-entry-menu"
                          label={interfaceCopy('更多操作')}
                          icon={<MoreHorizontal size={16} />}
                        />
                      </Dropdown>
                    </div>
                  </Dropdown>
                </Fragment>
              ))}
            </div>
            {loading && (
              <p className="file-system-empty" role="status">
                {interfaceCopy('正在加载文件…')}
              </p>
            )}
            {centered
              ? (!term && emptyContent) || (
                  <ContentState
                    layout="fill"
                    title={label}
                    description={
                      term
                        ? interfaceCopy('没有匹配的文件')
                        : (emptyText ?? interfaceCopy('这里还没有文件'))
                    }
                    actions={emptyActions}
                  />
                )
              : empty && (
                  <p className="file-system-empty">
                    {term
                      ? interfaceCopy('没有匹配的文件')
                      : emptyText || interfaceCopy('这里还没有文件')}
                  </p>
                )}
          </div>
        </Dropdown>
      )}
      {countVisible || footer ? (
        <footer className="file-system-status">
          {countVisible ? (
            <span>
              {items.length} {interfaceCopy(' 个项目')}
              {selection.length
                ? interfaceCopy(' · 已选择 {{v0}} 个项目', { v0: selection.length })
                : ''}
            </span>
          ) : null}
          {footer}
        </footer>
      ) : null}
      <Modal
        open={Boolean(dialog)}
        title={
          dialog?.action === 'delete'
            ? interfaceCopy('删除所选项目')
            : dialog?.action === 'rename'
              ? interfaceCopy('重命名')
              : dialog?.action === 'create-file'
                ? interfaceCopy('新建文件')
                : interfaceCopy('新建文件夹')
        }
        okText={dialog?.action === 'delete' ? interfaceCopy('删除') : interfaceCopy('保存')}
        cancelText={interfaceCopy('取消')}
        confirmLoading={busy}
        okButtonProps={{ danger: dialog?.action === 'delete' }}
        onCancel={() => !busy && setDialog(undefined)}
        onOk={async () => {
          if (!dialog) return;
          if (
            dialog.action !== 'delete' &&
            (!name.trim() ||
              /[/\\]/.test(name) ||
              [...name].some((character) => character.charCodeAt(0) <= 31) ||
              name === '.' ||
              name === '..')
          ) {
            setNotice(interfaceCopy('请输入有效名称，不能包含斜杠或控制字符'));
            return;
          }
          const operations = dialog.items.length
            ? dialog.items.map((item) => ({ action: dialog.action, item, name: name.trim() }))
            : [{ action: dialog.action, name: name.trim() }];
          if (await run(operations)) setDialog(undefined);
        }}
      >
        {dialog?.action === 'delete' ? (
          <p>
            {interfaceCopy('删除 ')}
            {dialog.items.length}{' '}
            {interfaceCopy(' 个项目？文件夹内的项目也会删除。历史引用仍会保留。')}
          </p>
        ) : (
          <>
            <Input
              autoFocus
              aria-label={interfaceCopy('名称')}
              value={name}
              maxLength={255}
              onChange={(event) => setName(event.target.value)}
            />
            {dialog?.action === 'create-file' && (
              <p>{interfaceCopy('支持新建文本文件（.txt）和 Markdown 文件（.md）。')}</p>
            )}
          </>
        )}
        {notice && (
          <StatusNotice as="p" tone="error" role="alert">
            {notice}
          </StatusNotice>
        )}
      </Modal>
    </div>
  );
}
