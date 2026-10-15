import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dropdown, Input, Modal, Select, type MenuProps } from '@keeco/components/basic';
import {
  ChevronRight,
  Copy,
  Download,
  FilePlus,
  Folder,
  FolderPlus,
  Home,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Scissors,
  Trash2
} from 'lucide-react';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import './FileSystemExplorer.css';

export interface FileSystemItem {
  id: string;
  name: string;
  folder?: boolean;
  icon?: ReactNode;
  modified?: string;
  type?: string;
  size?: string;
}
export type FileSystemAction =
  'create-folder' | 'create-file' | 'rename' | 'copy' | 'move' | 'delete';
export interface FileSystemOperation<T> {
  action: FileSystemAction;
  item?: T;
  name?: string;
}
const defaultNewFileTypes = [
  { extension: 'txt', label: '文本文件' },
  { extension: 'md', label: 'Markdown' }
];
export interface FileSystemExplorerProps<T extends FileSystemItem> {
  label: string;
  items: T[];
  path?: { id: string; name: string }[];
  onNavigate?: (id: string) => void;
  onOpen: (item: T) => void;
  onRefresh?: () => void | Promise<unknown>;
  onDownload?: (item: T) => void | Promise<unknown>;
  /** Batch download over a multi-selection (E-06); receives non-folder items. */
  onDownloadBatch?: (items: T[]) => void | Promise<unknown>;
  onOperation?: (operation: FileSystemOperation<T>) => Promise<unknown>;
  onCreateFile?: () => void;
  newFileTypes?: { extension: string; label: string }[];
  layout?: 'grid' | 'list';
  onLayoutChange?: (layout: 'grid' | 'list') => void;
  loading?: boolean;
  error?: string;
  footer?: ReactNode;
  toolbar?: ReactNode;
  children?: ReactNode;
  compact?: boolean;
  toolsLayout?: 'inline' | 'overlay';
  showItemCount?: boolean;
}

/** Shared desktop file interactions; adapters own persistence and authorization. */
export function FileSystemExplorer<T extends FileSystemItem>({
  label,
  items,
  path = [],
  onNavigate,
  onOpen,
  onRefresh,
  onDownload,
  onDownloadBatch,
  onOperation,
  onCreateFile,
  newFileTypes = defaultNewFileTypes,
  layout: controlledLayout,
  onLayoutChange,
  loading,
  error,
  footer,
  toolbar,
  children,
  compact = false,
  toolsLayout = compact ? 'overlay' : 'inline',
  showItemCount = !compact
}: FileSystemExplorerProps<T>) {
  const [localLayout, setLocalLayout] = useState<'grid' | 'list'>('grid');
  const layout = controlledLayout ?? localLayout;
  const [selected, setSelected] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<{ items: T[]; cut: boolean }>();
  const [dialog, setDialog] = useState<{ action: FileSystemAction; items: T[] }>();
  const [name, setName] = useState('');
  const [fileType, setFileType] = useState(newFileTypes[0]?.extension ?? 'txt');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const surface = useRef<HTMLDivElement>(null);
  const location = path.map((part) => part.id).join('/');
  useEffect(() => {
    setSelected([]);
    setNotice('');
  }, [location]);
  const selection = items.filter((item) => selected.includes(item.id));
  function view(next: 'grid' | 'list') {
    setLocalLayout(next);
    onLayoutChange?.(next);
  }
  function ask(action: FileSystemAction, targets: T[] = []) {
    if (action === 'create-file' && onCreateFile) {
      onCreateFile();
      return;
    }
    setNotice('');
    const firstType = newFileTypes[0] ?? defaultNewFileTypes[0]!;
    setFileType(firstType.extension);
    setName(
      action === 'rename'
        ? (targets[0]?.name ?? '')
        : action === 'create-file'
          ? `新建${firstType.label}.${firstType.extension}`
          : '新建文件夹'
    );
    setDialog({ action, items: targets });
  }
  async function run(operations: FileSystemOperation<T>[]) {
    if (!onOperation || busy) return false;
    setBusy(true);
    setNotice('');
    try {
      for (const operation of operations) await onOperation(operation);
      setSelected([]);
      await onRefresh?.();
      return true;
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '操作失败，请重试');
      try {
        await onRefresh?.();
      } catch {
        /* Keep the original operation error visible. */
      }
      return false;
    } finally {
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
    setClipboard({ items: targets, cut });
    setNotice(`已${cut ? '剪切' : '复制'} ${targets.length} 个项目，可进入目标文件夹后粘贴`);
  }
  async function download(item: T) {
    try {
      await onDownload?.(item);
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '下载失败，请重试');
    }
  }
  async function downloadBatch(targets: T[]) {
    try {
      await onDownloadBatch?.(targets.filter((item) => !item.folder));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : '批量下载失败，请重试');
    }
  }
  async function refresh() {
    try {
      await onRefresh?.();
    } catch {
      setNotice('刷新失败，请重试');
    }
  }
  function menu(targets: T[]): MenuProps {
    const writable = Boolean(onOperation) && !busy;
    return {
      items: (
        [
          {
            key: 'open',
            label: '打开',
            disabled: targets.length !== 1,
            onClick: () => targets[0] && onOpen(targets[0])
          },
          { type: 'divider' },
          {
            key: 'refresh',
            label: '刷新',
            icon: <RefreshCw size={15} />,
            disabled: !onRefresh || busy,
            onClick: () => void refresh()
          },
          {
            key: 'view',
            label: '查看方式',
            children: [
              {
                key: 'list',
                label: `${layout === 'list' ? '✓ ' : ''}列表`,
                icon: <List size={15} />,
                onClick: () => view('list')
              },
              {
                key: 'grid',
                label: `${layout === 'grid' ? '✓ ' : ''}卡片`,
                icon: <LayoutGrid size={15} />,
                onClick: () => view('grid')
              }
            ]
          },
          { type: 'divider' },
          {
            key: 'new-folder',
            label: '新建文件夹',
            icon: <FolderPlus size={15} />,
            disabled: !writable,
            onClick: () => ask('create-folder')
          },
          {
            key: 'new-file',
            label: '新建文件',
            icon: <FilePlus size={15} />,
            disabled: !writable,
            onClick: () => ask('create-file')
          },
          { type: 'divider' },
          {
            key: 'cut',
            label: '剪切',
            icon: <Scissors size={15} />,
            disabled: !writable || !targets.length,
            onClick: () => copy(targets, true)
          },
          {
            key: 'copy',
            label: '复制',
            icon: <Copy size={15} />,
            disabled: !writable || !targets.length,
            onClick: () => copy(targets, false)
          },
          {
            key: 'paste',
            label: '粘贴',
            disabled: !writable || !clipboard,
            onClick: () => void paste()
          },
          {
            key: 'rename',
            label: '重命名',
            icon: <Pencil size={15} />,
            disabled: !writable || targets.length !== 1,
            onClick: () => ask('rename', targets)
          },
          ...(onDownload
            ? [
                {
                  key: 'download',
                  label:
                    targets.length > 1 && onDownloadBatch ? `批量下载 (${targets.length})` : '下载',
                  icon: <Download size={15} />,
                  // Single needs a file; a batch needs the batch handler and no
                  // folder in the selection (folders never travel in archives).
                  disabled:
                    targets.length === 1
                      ? Boolean(targets[0]?.folder)
                      : targets.length === 0 || !onDownloadBatch || targets.some((t) => t.folder),
                  onClick: () => {
                    if (targets.length === 1 && targets[0]) void download(targets[0]);
                    else if (targets.length > 1 && onDownloadBatch) void downloadBatch(targets);
                  }
                }
              ]
            : []),
          { type: 'divider' },
          {
            key: 'delete',
            label: '删除',
            danger: true,
            icon: <Trash2 size={15} />,
            disabled: !writable || !targets.length,
            onClick: () => ask('delete', targets)
          }
        ] satisfies NonNullable<MenuProps['items']>
      ).filter((item, index, all) => {
        const available = (entry: typeof item) => {
          if (entry.type === 'divider') return true;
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
        if (item.type !== 'divider') return true;
        const before = all.slice(0, index).filter(available).at(-1);
        const after = all.slice(index + 1).find(available);
        return (
          before?.type !== 'divider' &&
          Boolean(before) &&
          after?.type !== 'divider' &&
          Boolean(after)
        );
      })
    };
  }
  return (
    <div
      className={`file-system-explorer${compact ? ' is-compact' : ''}`}
      data-tools-layout={toolsLayout}
    >
      <WindowToolbar disabled={compact} className="file-system-toolbar">
        {(!compact || path.length > 0) && (
          <nav className="file-system-path" aria-label="文件夹路径">
            <ControlButton
              htmlType="button"
              onClick={() => onNavigate?.('')}
              aria-current={!path.length ? 'page' : undefined}
            >
              <Home size={16} />
              <span>{label}</span>
            </ControlButton>
            {path.map((part, index) => (
              <span className="file-system-crumb" key={part.id}>
                <ChevronRight size={14} />
                <ControlButton
                  htmlType="button"
                  onClick={() => onNavigate?.(part.id)}
                  aria-current={index === path.length - 1 ? 'page' : undefined}
                  title={part.name}
                >
                  {part.name}
                </ControlButton>
              </span>
            ))}
          </nav>
        )}
        <div className="file-system-tools" role="group" aria-label="文件显示方式">
          {onOperation && (
            <ControlButton
              htmlType="button"
              disabled={busy || loading}
              onClick={() => ask('create-file')}
            >
              <FilePlus size={17} />
              新建文件
            </ControlButton>
          )}
          <ControlButton
            htmlType="button"
            aria-label="卡片视图"
            title="卡片视图"
            aria-pressed={layout === 'grid'}
            onClick={() => view('grid')}
          >
            <LayoutGrid size={17} />
          </ControlButton>
          <ControlButton
            htmlType="button"
            aria-label="列表视图"
            title="列表视图"
            aria-pressed={layout === 'list'}
            onClick={() => view('list')}
          >
            <List size={17} />
          </ControlButton>
          {onRefresh && (
            <ControlButton
              htmlType="button"
              aria-label="刷新文件列表"
              title="刷新"
              disabled={busy || loading}
              onClick={() => void refresh()}
            >
              <RefreshCw size={17} />
            </ControlButton>
          )}
          <Dropdown menu={menu(selection)} trigger={['click']}>
            <ControlButton htmlType="button" aria-label="文件操作" title="文件操作">
              <MoreHorizontal size={18} />
            </ControlButton>
          </Dropdown>
          {toolbar}
        </div>
      </WindowToolbar>
      {error && (
        <p className="file-system-notice" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="file-system-notice" role="status">
          {notice}
        </p>
      )}
      {children ?? (
        <Dropdown menu={menu([])} trigger={['contextMenu']}>
          <div
            ref={surface}
            className="file-system-content"
            tabIndex={0}
            aria-label={`${label}文件区域`}
            onClick={(event) => {
              if (!(event.target as HTMLElement).closest('.file-system-entry')) setSelected([]);
            }}
            onKeyDown={(event) => {
              if ((event.target as HTMLElement).closest('input,textarea,[contenteditable="true"]'))
                return;
              const mod = event.ctrlKey || event.metaKey;
              const key = event.key.toLowerCase();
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
              if (key === 'enter' && selection.length === 1) {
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
              className="file-system-entries"
              data-layout={layout}
              role="list"
              aria-label="文件列表"
            >
              {layout === 'list' && (
                <div className="file-system-columns" aria-hidden>
                  <span>名称</span>
                  <span>修改日期</span>
                  <span>类型</span>
                  <span>大小</span>
                </div>
              )}
              {items.map((item, index) => (
                <Dropdown
                  key={item.id}
                  trigger={['contextMenu']}
                  menu={menu(selected.includes(item.id) ? selection : [item])}
                >
                  <div
                    role="listitem"
                    className={`file-system-entry${selected.includes(item.id) ? ' is-selected' : ''}${clipboard?.cut && clipboard.items.some((entry) => entry.id === item.id) ? ' is-cut' : ''}`}
                    onContextMenu={(event) => {
                      event.stopPropagation();
                      if (!selected.includes(item.id)) setSelected([item.id]);
                    }}
                  >
                    <ControlButton
                      htmlType="button"
                      title={item.name}
                      aria-label={item.name}
                      aria-pressed={selected.includes(item.id)}
                      onClick={(event) => {
                        if (event.shiftKey && selected.length) {
                          const anchor = items.findIndex((entry) => entry.id === selected[0]);
                          setSelected(
                            items
                              .slice(Math.min(anchor, index), Math.max(anchor, index) + 1)
                              .map((entry) => entry.id)
                          );
                        } else if (event.ctrlKey || event.metaKey)
                          setSelected((current) =>
                            current.includes(item.id)
                              ? current.filter((id) => id !== item.id)
                              : [...current, item.id]
                          );
                        else setSelected([item.id]);
                      }}
                      onDoubleClick={() => onOpen(item)}
                    >
                      <span className="file-system-artwork">
                        {item.icon ?? <Folder size={36} />}
                      </span>
                      <span className="file-system-name">{item.name}</span>
                      <time>{item.modified || '—'}</time>
                      <small>{item.folder ? '文件夹' : item.type || '文件'}</small>
                      <small>{item.folder ? '—' : item.size || '—'}</small>
                    </ControlButton>
                  </div>
                </Dropdown>
              ))}
            </div>
            {loading && (
              <p className="file-system-empty" role="status">
                正在加载文件…
              </p>
            )}
            {!loading && !items.length && <p className="file-system-empty">这里还没有文件</p>}
          </div>
        </Dropdown>
      )}
      {showItemCount || footer ? (
        <footer className="file-system-status">
          {showItemCount ? (
            <span>
              {items.length} 个项目{selection.length ? ` · 已选择 ${selection.length} 个项目` : ''}
            </span>
          ) : null}
          {footer}
        </footer>
      ) : null}
      <Modal
        overlaySize="compact"
        open={Boolean(dialog)}
        title={
          dialog?.action === 'delete'
            ? '删除所选项目'
            : dialog?.action === 'rename'
              ? '重命名'
              : dialog?.action === 'create-file'
                ? '新建文件'
                : '新建文件夹'
        }
        okText={dialog?.action === 'delete' ? '删除' : '保存'}
        cancelText="取消"
        confirmLoading={busy}
        okButtonProps={{ danger: dialog?.action === 'delete' }}
        onCancel={() => !busy && setDialog(undefined)}
        onOk={async () => {
          if (!dialog) return;
          if (
            dialog.action === 'create-file' &&
            !newFileTypes.some((type) => name.trim().toLowerCase().endsWith(`.${type.extension}`))
          ) {
            setNotice(
              `请选择文件类型，并使用对应扩展名：${newFileTypes.map((type) => `.${type.extension}`).join('、')}`
            );
            return;
          }
          if (
            dialog.action !== 'delete' &&
            (!name.trim() ||
              /[/\\]/.test(name) ||
              [...name].some((character) => character.charCodeAt(0) <= 31) ||
              name === '.' ||
              name === '..')
          ) {
            setNotice('请输入有效名称，不能包含斜杠或控制字符');
            return;
          }
          const operations = dialog.items.length
            ? dialog.items.map((item) => ({ action: dialog.action, item, name: name.trim() }))
            : [{ action: dialog.action, name: name.trim() }];
          if (await run(operations)) setDialog(undefined);
        }}
      >
        {dialog?.action === 'delete' ? (
          <p>删除 {dialog.items.length} 个项目？文件夹内的项目也会删除。历史引用仍会保留。</p>
        ) : (
          <>
            {dialog?.action === 'create-file' && (
              <Select
                aria-label="文件类型"
                value={fileType}
                disabled={busy}
                options={newFileTypes.map((type) => ({
                  value: type.extension,
                  label: `${type.label} (.${type.extension})`
                }))}
                onChange={(extension: string) => {
                  setFileType(extension);
                  setName((current) => `${current.replace(/\.[^.]*$/, '')}.${extension}`);
                }}
              />
            )}
            <Input
              autoFocus
              aria-label="名称"
              value={name}
              maxLength={255}
              disabled={busy}
              onChange={(event) => {
                const value = event.target.value;
                setName(value);
                if (dialog?.action === 'create-file') {
                  const type = newFileTypes.find((type) =>
                    value.trim().toLowerCase().endsWith(`.${type.extension}`)
                  );
                  if (type) setFileType(type.extension);
                }
              }}
            />
            {dialog?.action === 'create-file' && <p>创建空白文件后即可编辑，无需配置模型。</p>}
          </>
        )}
        {notice && <p role="alert">{notice}</p>}
      </Modal>
    </div>
  );
}
