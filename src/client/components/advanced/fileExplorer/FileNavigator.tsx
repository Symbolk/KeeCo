import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type Key,
  type ReactNode
} from 'react';
import {
  ConfigProvider,
  Dropdown,
  Tree,
  type MenuProps,
  type TreeDataNode
} from '@keeco/components/basic';
import { IconButton } from '@keeco/components/basic/Controls';
import { ChevronsDownUp, Ellipsis, RefreshCw } from 'lucide-react';
import { FileTypeIcon } from './FileTypeIcon';
import { FileNavigationDismiss } from './FileNavigationRail';
import './FileNavigator.css';

export interface ExplorerEntry {
  key: string;
  name: string;
  ariaLabel?: string;
  /** Human-readable location for truncated names; never an entity key. */
  pathLabel?: string;
  folder: boolean;
  badge?: string;
  badgeLabel?: string;
}
export interface ExplorerDirectory<T> {
  entries: T[];
  notice?: string;
}
export interface FileNavigatorProps<T extends ExplorerEntry> {
  label: string;
  load: (parent: T | null, signal: AbortSignal) => Promise<ExplorerDirectory<T>>;
  onOpen: (entry: T, preview: boolean) => void;
  onFolder?: (entry: T) => void;
  selectedKey?: string;
  /** Authoritative ancestor entries, root to parent, for revealing an active file. */
  reveal?: T[];
  /** Branches initially expanded by the owning view; refresh preserves user choices. */
  defaultExpanded?: T[];
  revision?: number;
  toolbar?: ReactNode;
  rowActions?: (entry: T) => ReactNode;
  notice?: ReactNode;
  menu?: (entry: T | null, parent: T | null) => MenuProps['items'];
  onRename?: (entry: T) => void;
  onDelete?: (entry: T) => void;
  onClipboard?: (action: 'copy' | 'cut' | 'paste', entry: T | null, parent: T | null) => void;
  onMove?: (entry: T, parent: T | null) => Promise<void>;
  onRefresh?: () => void;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const ROOT = '';

/** One virtualized tree for all file owners. Adapters retain resource and operation authority. */
export function FileNavigator<T extends ExplorerEntry>({
  label,
  load,
  onOpen,
  onFolder,
  selectedKey,
  reveal,
  defaultExpanded,
  revision = 0,
  toolbar,
  rowActions,
  notice,
  menu,
  onRename,
  onDelete,
  onClipboard,
  onMove,
  onRefresh
}: FileNavigatorProps<T>) {
  const dismissNavigation = useContext(FileNavigationDismiss);
  const openEntry = (entry: T, preview: boolean) => {
    onOpen(entry, preview);
    dismissNavigation?.();
  };
  const [directories, setDirectories] = useState<Record<string, ExplorerDirectory<T>>>({});
  const cache = useRef(directories);
  const [expanded, setExpanded] = useState<Key[]>([]);
  const [selected, setSelected] = useState<Key[]>([]);
  const [activeKey, setActiveKey] = useState<Key | null>(null);
  const [contextKey, setContextKey] = useState<string | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [height, setHeight] = useState(600);
  const viewport = useRef<HTMLDivElement>(null);
  const tree = useRef<ComponentRef<typeof Tree.DirectoryTree>>(null);
  const life = useRef(new AbortController());
  const pending = useRef(new Map<string, Promise<void>>());
  const refreshSequence = useRef(0);
  const nodes = useMemo(() => {
    const values = new Map<string, { entry: T; parent: T | null }>();
    const visit = (parent: T | null) => {
      for (const entry of directories[parent?.key ?? ROOT]?.entries ?? []) {
        values.set(entry.key, { entry, parent });
        if (entry.folder) visit(entry);
      }
    };
    visit(null);
    return values;
  }, [directories]);
  useEffect(() => {
    // A removed/moved menu target must not silently become a root-directory menu.
    if (contextKey && !nodes.has(contextKey)) setContextOpen(false);
  }, [contextKey, nodes]);
  const read = useCallback(
    (parent: T | null, force = false): Promise<void> => {
      const key = parent?.key ?? ROOT;
      if (!force && cache.current[key]) return Promise.resolve();
      const signal = life.current.signal;
      const existing = pending.current.get(key);
      if (existing) {
        if (!force) return existing;
        // A revision arriving during a read invalidates that read's snapshot.
        // Finish it, then fetch again; deduplication must not swallow refreshes.
        return existing
          .catch(() => {})
          .then(() => {
            if (!signal.aborted) return read(parent, true);
          });
      }
      const request = load(parent, signal)
        .then((result) => {
          if (signal.aborted) return;
          cache.current = { ...cache.current, [key]: result };
          setDirectories(cache.current);
        })
        .catch((reason) => {
          // A previous owner's request must not surface an error in the new tree.
          if (!signal.aborted) throw reason;
        })
        .finally(() => {
          if (pending.current.get(key) === request) pending.current.delete(key);
        });
      pending.current.set(key, request);
      return request;
    },
    [load]
  );
  const refresh = useCallback(async () => {
    const signal = life.current.signal;
    const sequence = ++refreshSequence.current;
    const current = () => !signal.aborted && sequence === refreshSequence.current;
    setBusy(true);
    setError('');
    try {
      await read(null, true);
      if (!current()) return;
      // Refresh loaded branches without collapsing the user's navigation.
      const queue = [...(cache.current[ROOT]?.entries ?? [])];
      while (queue.length && current()) {
        const entry = queue.shift()!;
        if (!entry.folder || !cache.current[entry.key]) continue;
        await read(entry, true);
        queue.push(...cache.current[entry.key].entries);
      }
    } catch (reason) {
      if (current()) setError(reason instanceof Error ? reason.message : '目录读取失败');
    } finally {
      if (current()) setBusy(false);
    }
  }, [read]);
  useEffect(() => {
    life.current = new AbortController();
    cache.current = {};
    pending.current.clear();
    setDirectories({});
    setExpanded([]);
    setSelected([]);
    setActiveKey(null);
    setContextKey(null);
    setContextOpen(false);
    void refresh();
    return () => life.current.abort();
  }, [load]); // A new owner/adapter is a new tree. Revisions retain navigation.
  useEffect(() => {
    let active = true;
    void (async () => {
      for (const parent of defaultExpanded ?? []) {
        await read(parent);
        if (!active) return;
        setExpanded((keys) => [...new Set([...keys, parent.key])]);
      }
    })().catch((reason) => {
      if (active) setError(String(reason));
    });
    return () => {
      active = false;
    };
  }, [defaultExpanded, read]);
  const lastRevision = useRef(revision);
  useEffect(() => {
    if (lastRevision.current !== revision) {
      lastRevision.current = revision;
      void refresh();
    }
  }, [revision, refresh]);
  useEffect(() => {
    if (selectedKey) {
      setSelected([selectedKey]);
      setActiveKey(selectedKey);
    }
    let active = true;
    void (async () => {
      for (const parent of reveal ?? []) {
        if (!active) return;
        await read(parent);
        if (active) setExpanded((keys) => [...new Set([...keys, parent.key])]);
      }
    })().catch((reason) => {
      if (active) setError(String(reason));
    });
    return () => {
      active = false;
    };
  }, [selectedKey, reveal, read]);
  useEffect(() => {
    if (selectedKey && nodes.has(selectedKey)) tree.current?.scrollTo({ key: selectedKey });
  }, [selectedKey, nodes]);
  useEffect(() => {
    if (!viewport.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setHeight(Math.max(120, entry.contentRect.height));
    });
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const treeData = useMemo(() => {
    const build = (parent: T | null): TreeDataNode[] | undefined =>
      directories[parent?.key ?? ROOT]?.entries
        .slice()
        .sort((a, b) => Number(b.folder) - Number(a.folder) || collator.compare(a.name, b.name))
        .map((entry) => {
          const items = menu?.(entry, parent) ?? [];
          return {
            key: entry.key,
            'aria-label': entry.ariaLabel ?? entry.name,
            'data-file-key': entry.key,
            'data-file-folder': entry.folder ? 'true' : 'false',
            isLeaf: !entry.folder,
            title: (
              <span className="file-navigator-title" title={entry.pathLabel ?? entry.name}>
                <span>{entry.name}</span>
                {entry.badge && (
                  <span
                    className="file-navigator-badge"
                    data-status={entry.badge}
                    aria-label={entry.badgeLabel}
                    title={entry.badgeLabel}
                  >
                    {entry.badge}
                  </span>
                )}
                {(rowActions || items.length > 0) && (
                  <span
                    className="file-navigator-row-actions"
                    onClick={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                  >
                    {rowActions?.(entry)}
                    {items.length > 0 && (
                      <Dropdown
                        autoFocus
                        trigger={['click']}
                        menu={{ items }}
                        onOpenChange={(open) => {
                          if (open) {
                            setSelected([entry.key]);
                            setActiveKey(entry.key);
                          }
                        }}
                      >
                        <IconButton
                          label={`文件操作：${entry.name}`}
                          icon={<Ellipsis size={15} />}
                        />
                      </Dropdown>
                    )}
                  </span>
                )}
              </span>
            ),
            icon: (
              <FileTypeIcon
                name={entry.name}
                folder={entry.folder}
                expanded={expanded.includes(entry.key)}
              />
            ),
            ...(entry.folder && directories[entry.key] ? { children: build(entry) } : {})
          };
        });
    return build(null) ?? [];
  }, [directories, expanded, rowActions, menu]);
  const contextEntry = contextKey ? nodes.get(contextKey) : undefined;
  const isVisible = (key: string) => {
    let node = nodes.get(key);
    if (!node) return false;
    while (node.parent) {
      if (!expanded.includes(node.parent.key)) return false;
      node = nodes.get(node.parent.key);
      if (!node) return false;
    }
    return true;
  };
  const changeExpanded = (keys: Key[]) => {
    setExpanded(keys);
    let node = nodes.get(String(activeKey ?? selected[0]));
    let visibleEntry = node?.entry;
    while (node?.parent) {
      if (!keys.includes(node.parent.key)) visibleEntry = node.parent;
      node = nodes.get(node.parent.key);
    }
    if (visibleEntry && visibleEntry.key !== (activeKey ?? selected[0])) {
      // Keep keyboard commands on a visible row when its descendants collapse.
      setActiveKey(visibleEntry.key);
      setSelected([visibleEntry.key]);
    }
  };
  const toggleFolder = (entry: T) => {
    if (!isVisible(entry.key)) return;
    const opening = !expanded.includes(entry.key);
    changeExpanded(
      opening ? [...new Set([...expanded, entry.key])] : expanded.filter((key) => key !== entry.key)
    );
    onFolder?.(entry);
    if (opening) void read(entry).catch((reason) => setError(String(reason)));
  };
  const canMove = (sourceKey: Key, targetKey: Key) => {
    if (!onMove || busy) return false;
    const source = nodes.get(String(sourceKey));
    const target = nodes.get(String(targetKey));
    if (!source || !target) return false;
    // File navigation has no sibling reordering: dropping on a folder enters it.
    let parent = target.entry.folder ? target.entry : target.parent;
    if (parent?.key === source.parent?.key || (!parent && !source.parent)) return false;
    while (parent) {
      if (parent.key === source.entry.key) return false;
      parent = nodes.get(parent.key)?.parent ?? null;
    }
    return true;
  };
  return (
    <section className="file-navigator" aria-label={label} aria-busy={busy}>
      <header className="file-navigator-header">
        <span title={label}>{label}</span>
        <div>
          {toolbar}
          <IconButton
            label="折叠全部文件夹"
            onClick={() => changeExpanded([])}
            icon={<ChevronsDownUp size={15} />}
          />
          <IconButton
            label={`刷新${label}`}
            disabled={busy}
            onClick={() => (onRefresh ? onRefresh() : void refresh())}
            icon={<RefreshCw size={15} />}
          />
        </div>
      </header>
      {notice}
      <Dropdown
        autoFocus
        destroyOnHidden
        trigger={menu ? ['contextMenu'] : []}
        open={contextOpen && (!contextKey || Boolean(contextEntry))}
        onOpenChange={setContextOpen}
        menu={{
          items:
            contextKey && !contextEntry
              ? []
              : (menu?.(contextEntry?.entry ?? null, contextEntry?.parent ?? null) ?? [])
        }}
      >
        <div
          ref={viewport}
          className="file-navigator-viewport"
          onContextMenuCapture={(event) => {
            const key =
              (event.target as HTMLElement).closest<HTMLElement>('[data-file-key]')?.dataset
                .fileKey ?? null;
            if (key && !isVisible(key)) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            setContextKey(key);
            if (key) {
              setSelected([key]);
              setActiveKey(key);
            }
          }}
          onKeyDownCapture={(event) => {
            // Menu portals have their own keyboard handling; never turn a menu key
            // into a command on whichever row happened to be active previously.
            if (!event.currentTarget.contains(event.target as Node)) return;
            if ((event.target as HTMLElement).closest('.file-navigator-row-actions')) {
              event.stopPropagation();
              return;
            }
            const activeEntry = nodes.get(String(activeKey ?? selected[0]))?.entry;
            const entry = activeEntry && isVisible(activeEntry.key) ? activeEntry : undefined;
            if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && menu) {
              event.preventDefault();
              event.stopPropagation();
              const row =
                [...event.currentTarget.querySelectorAll<HTMLElement>('[data-file-key]')].find(
                  (element) => element.dataset.fileKey === entry?.key
                ) ?? event.currentTarget;
              const bounds = row.getBoundingClientRect();
              row.dispatchEvent(
                new MouseEvent('contextmenu', {
                  bubbles: true,
                  clientX: bounds.x + 24,
                  clientY: bounds.y + 14
                })
              );
            }
            if (
              (event.metaKey || event.ctrlKey) &&
              onClipboard &&
              ['c', 'x', 'v'].includes(event.key.toLowerCase())
            ) {
              event.preventDefault();
              event.stopPropagation();
              onClipboard(
                event.key.toLowerCase() === 'c'
                  ? 'copy'
                  : event.key.toLowerCase() === 'x'
                    ? 'cut'
                    : 'paste',
                entry ?? null,
                entry ? (nodes.get(entry.key)?.parent ?? null) : null
              );
            }
            if (event.key === 'Delete' && entry && onDelete) {
              event.preventDefault();
              event.stopPropagation();
              onDelete(entry);
            }
            if (event.key === 'Enter' && entry) {
              event.preventDefault();
              event.stopPropagation();
              if (entry.folder) toggleFolder(entry);
              else openEntry(entry, false);
            }
            if (event.key === 'F2' && onRename) {
              if (entry) {
                event.preventDefault();
                onRename(entry);
              }
            }
          }}
        >
          <ConfigProvider
            theme={{
              components: {
                Tree: {
                  titleHeight: 28,
                  indentSize: 16,
                  borderRadius: 0,
                  directoryNodeSelectedBg: 'var(--file-tree-selection)',
                  directoryNodeSelectedColor: 'var(--app-text, #243047)',
                  nodeHoverBg: 'var(--file-tree-hover)',
                  nodeSelectedBg: 'var(--file-tree-selection)'
                }
              }
            }}
          >
            <Tree.DirectoryTree
              ref={tree}
              aria-label={label}
              blockNode
              showIcon
              virtual
              height={height}
              treeData={treeData}
              expandedKeys={expanded}
              selectedKeys={selected}
              activeKey={activeKey}
              onActiveChange={setActiveKey}
              loadedKeys={Object.keys(directories).filter(Boolean)}
              // A collapsing virtual row can outlive its flattened node during animation.
              // Expand using our current authoritative entries, never that transient row.
              expandAction={false}
              onExpand={changeExpanded}
              loadData={(node) => {
                const entry = nodes.get(String(node.key))?.entry;
                return entry
                  ? read(entry).catch((reason) => {
                      setError(String(reason));
                      throw reason;
                    })
                  : Promise.resolve();
              }}
              onSelect={(keys, info) => {
                const entry = nodes.get(String(info.node.key))?.entry;
                if (!entry || !isVisible(entry.key)) return;
                setSelected(keys);
                if (entry.folder) {
                  if (!(
                    info.nativeEvent.shiftKey ||
                    info.nativeEvent.metaKey ||
                    info.nativeEvent.ctrlKey
                  ))
                    toggleFolder(entry);
                  else onFolder?.(entry);
                } else
                  openEntry(
                    entry,
                    typeof info.nativeEvent.detail === 'number' && info.nativeEvent.detail > 0
                  );
              }}
              onDoubleClick={(_, node) => {
                const entry = nodes.get(String(node.key))?.entry;
                if (entry && !entry.folder) openEntry(entry, false);
              }}
              draggable={onMove ? { icon: false } : false}
              allowDrop={({ dragNode, dropNode }) => canMove(dragNode.key, dropNode.key)}
              onDrop={(info) => {
                if (!canMove(info.dragNode.key, info.node.key)) return;
                const source = nodes.get(String(info.dragNode.key))!;
                const target = nodes.get(String(info.node.key))!;
                const parent = target.entry.folder ? target.entry : target.parent;
                setBusy(true);
                void onMove!(source.entry, parent)
                  .then(refresh)
                  .catch((reason) => setError(String(reason)))
                  .finally(() => setBusy(false));
              }}
            />
          </ConfigProvider>
          {!busy && directories[ROOT]?.entries.length === 0 && (
            <p className="file-navigator-empty">此文件夹为空</p>
          )}
        </div>
      </Dropdown>
      {busy && !directories[ROOT] && <p role="status">正在读取文件…</p>}
      {error && (
        <div className="file-navigator-error" role="alert">
          {error}
          <button onClick={() => void refresh()}>重试</button>
        </div>
      )}
      {Object.values(directories).some((directory) => directory.notice) && (
        <p role="status" className="file-navigator-notice">
          {[
            ...new Set(
              Object.values(directories)
                .map((directory) => directory.notice)
                .filter(Boolean)
            )
          ].join('；')}
        </p>
      )}
    </section>
  );
}
