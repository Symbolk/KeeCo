import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { ListItemButton } from '@keeco/components/basic/ListItemButton';
import { FileTypeIcon } from '@keeco/components/advanced/fileExplorer/FileTypeIcon';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ContentState, Dropdown, Input, Modal, type MenuProps } from '@keeco/components/basic';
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
  Pencil,
  RefreshCw,
  Scissors,
  Trash2
} from 'lucide-react';
import { WindowToolbar } from '@keeco/components/advanced/WindowToolbar';
import './FileSystemExplorer.css';
import { useFileReadOnlyPresentation } from '../../shared/hooks/useFileReadOnlyPresentation';

export interface FileSystemItem {
  id: string;
  name: string;
  folder?: boolean;
  /** Version-pinned resources can be opened but are outside the editable file catalog. */
  previewOnly?: boolean;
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
export interface FileSystemExplorerProps<T extends FileSystemItem> {
  label: string;
  items: T[];
  path?: { id: string; name: string }[];
  onNavigate?: (id: string) => void;
  onOpen: (item: T) => void;
  onRefresh?: () => void | Promise<unknown>;
  onDraft?: (items: T[]) => void;
  onDownload?: (item: T) => void | Promise<unknown>;
  onOperation?: (operation: FileSystemOperation<T>) => Promise<unknown>;
  layout?: 'grid' | 'list';
  onLayoutChange?: (layout: 'grid' | 'list') => void;
  loading?: boolean;
  error?: string;
  footer?: ReactNode;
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
  /** List columns after the name. Defaults to source, modified time and size. */
  columns?: ReadonlyArray<string>;
  /** Headers for columns beyond the builtin type/source/modified/size. */
  columnLabels?: Record<string, string>;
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
  onDraft,
  onOperation: requestedOperation,
  layout: controlledLayout,
  onLayoutChange,
  loading,
  error,
  footer,
  toolbar,
  leading,
  children,
  compact = false,
  browse = false,
  chrome = true,
  emptyText,
  centerEmpty = false,
  emptyActions,
  showItemCount = !compact,
  rememberScroll = true,
  columns,
  columnLabels
}: FileSystemExplorerProps<T>) {
  useInterfaceLanguage();
  const empty = !error && !loading && !items.length;
  const centered = centerEmpty && empty;
  const countVisible = showItemCount && !centered;
  const readOnly = useFileReadOnlyPresentation();
  const onOperation = readOnly ? undefined : requestedOperation;
  const [localLayout, setLocalLayout] = useState<'grid' | 'list'>(browse ? 'list' : 'grid');
  const layout = controlledLayout ?? localLayout;
  const [selected, setSelected] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<{ items: T[]; cut: boolean }>();
  const [dialog, setDialog] = useState<{ action: FileSystemAction; items: T[] }>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const surface = useRef<HTMLDivElement>(null);
  const location = path.map((part) => part.id).join('/');
  useEffect(() => {
    setSelected([]);
    setNotice('');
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
    if (!onOperation || busy) return false;
    setBusy(true);
    setNotice('');
    try {
      for (const operation of operations) await onOperation(operation);
      setSelected([]);
      await onRefresh?.();
      return true;
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : interfaceCopy('操作失败，请重试'));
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
    return {
      items: (
        [
          {
            key: 'open',
            label: interfaceCopy('打开'),
            disabled: targets.length !== 1,
            onClick: () => targets[0] && onOpen(targets[0])
          },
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
                  disabled: targets.length !== 1 || targets[0]?.folder,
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
    <div className={`file-system-explorer${compact ? ' is-compact' : ''}`}>
      {chrome && (
        <WindowToolbar disabled={compact || browse} className="file-system-toolbar">
          {leading ??
            (onNavigate && (!compact || path.length > 0) && (
              <nav className="file-system-path" aria-label={interfaceCopy('文件夹路径')}>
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
            ))}
          <div
            className="file-system-tools"
            role="group"
            aria-label={interfaceCopy('文件显示方式')}
          >
            <ControlButton
              htmlType="button"
              aria-label={interfaceCopy('卡片视图')}
              title={interfaceCopy('卡片视图')}
              aria-pressed={layout === 'grid'}
              onClick={() => view('grid')}
            >
              <LayoutGrid size={17} />
            </ControlButton>
            <ControlButton
              htmlType="button"
              aria-label={interfaceCopy('列表视图')}
              title={interfaceCopy('列表视图')}
              aria-pressed={layout === 'list'}
              onClick={() => view('list')}
            >
              <List size={17} />
            </ControlButton>
            {onRefresh && (
              <ControlButton
                htmlType="button"
                aria-label={interfaceCopy('刷新文件列表')}
                title={interfaceCopy('刷新')}
                disabled={busy || loading}
                onClick={() => void refresh()}
              >
                <RefreshCw size={17} />
              </ControlButton>
            )}
            <Dropdown menu={menu(selection)} trigger={['click']}>
              <ControlButton
                htmlType="button"
                aria-label={interfaceCopy('文件操作')}
                title={interfaceCopy('文件操作')}
              >
                <MoreHorizontal size={18} />
              </ControlButton>
            </Dropdown>
            {toolbar}
          </div>
        </WindowToolbar>
      )}
      {error && (
        <StatusNotice as="p" tone="error" className="file-system-notice" role="alert">
          {error}
        </StatusNotice>
      )}
      {notice && (
        <StatusNotice as="p" tone="info" className="file-system-notice" role="status">
          {notice}
        </StatusNotice>
      )}
      {children ?? (
        <Dropdown menu={menu([])} trigger={['contextMenu']}>
          <div
            ref={surface}
            className="file-system-content"
            tabIndex={0}
            aria-label={interfaceCopy('{{v0}}文件区域', { v0: label })}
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
              hidden={centered}
              className="file-system-entries"
              data-layout={layout}
              data-columns={fields.join(' ')}
              role="list"
              aria-label={interfaceCopy('文件列表')}
              style={{ '--materials-grid': listGrid } as CSSProperties}
            >
              {layout === 'list' && (
                <div className="file-system-columns" aria-hidden>
                  <span>{interfaceCopy('名称')}</span>
                  {fields.map((field) => (
                    <span key={field}>{fieldLabel[field]}</span>
                  ))}
                  <span className="file-system-columns-menu" />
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
                    <ListItemButton
                      className="file-system-entry-open"
                      variant="row"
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
                        else {
                          setSelected([item.id]);
                          if (browse || readOnly) onOpen(item);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !browse && !readOnly) {
                          event.preventDefault();
                          onOpen(item);
                        }
                      }}
                      onDoubleClick={browse || readOnly ? undefined : () => onOpen(item)}
                    >
                      <span className="file-system-artwork">
                        {item.icon ?? (
                          <FileTypeIcon
                            name={item.name}
                            mediaType={item.mediaType}
                            folder={item.folder}
                            size={layout === 'grid' ? 48 : 24}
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
                                  : item.cells?.[field]) || '—'}
                          </small>
                        )
                      )}
                    </ListItemButton>
                    <Dropdown
                      trigger={['click']}
                      menu={menu(selected.includes(item.id) ? selection : [item])}
                    >
                      <ControlButton
                        className="file-system-entry-menu"
                        color="primary"
                        htmlType="button"
                        aria-label={interfaceCopy('更多操作')}
                        title={interfaceCopy('更多操作')}
                      >
                        <MoreHorizontal size={16} />
                      </ControlButton>
                    </Dropdown>
                  </div>
                </Dropdown>
              ))}
            </div>
            {loading && (
              <StatusNotice as="p" tone="loading" className="file-system-empty" role="status">
                {interfaceCopy('正在加载文件…')}
              </StatusNotice>
            )}
            {centered ? (
              <ContentState
                layout="fill"
                title={label}
                description={emptyText ?? interfaceCopy('这里还没有文件')}
                actions={emptyActions}
              />
            ) : (
              empty && (
                <StatusNotice
                  as="p"
                  tone={emptyText ? 'neutral' : 'info'}
                  className="file-system-empty"
                >
                  {emptyText || interfaceCopy('这里还没有文件')}
                </StatusNotice>
              )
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
