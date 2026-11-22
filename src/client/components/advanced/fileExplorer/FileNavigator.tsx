import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type DragEvent,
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
import { ChevronsDownUp, Ellipsis, LocateFixed, RefreshCw } from 'lucide-react';
import { FileTypeIcon } from './FileTypeIcon';
import { FileNavigationDismiss } from './FileNavigationRail';
import './FileNavigator.css';
import { readFileExpansion, writeFileExpansion } from './fileNavigationStorage';

export interface ExplorerEntry {
  key: string;
  name: string;
  ariaLabel?: string;
  /** Human-readable location for truncated names; never an entity key. */
  pathLabel?: string;
  folder: boolean;
  badge?: string;
  badgeLabel?: string;
  /** Reference entries cannot participate in filesystem mutations or transfers. */
  readOnly?: boolean;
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
  /** Account/workspace/resource-scoped UI key. Never used to load a resource directly. */
  expansionScope?: string;
  revision?: number;
  toolbar?: ReactNode;
  emptyState?: ReactNode;
  rowActions?: (entry: T) => ReactNode;
  notice?: ReactNode;
  menu?: (entry: T | null, parent: T | null) => MenuProps['items'];
  onRename?: (entry: T) => void;
  onDelete?: (entry: T) => void;
  onClipboard?: (action: 'copy' | 'cut' | 'paste', entry: T | null, parent: T | null) => void;
  clipboardActions?: readonly ('copy' | 'cut' | 'paste')[];
  onCancelClipboard?: () => void;
  isCut?: (entry: T) => boolean;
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
  expansionScope,
  revision = 0,
  toolbar,
  emptyState,
  rowActions,
  notice,
  menu,
  onRename,
  onDelete,
  onClipboard,
  clipboardActions = ['copy', 'cut', 'paste'],
  onCancelClipboard,
  isCut,
  onMove,
  onRefresh
}: FileNavigatorProps<T>) {
  const interfaceLanguage = useInterfaceLanguage();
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
  const [refreshing, setRefreshing] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const busy = refreshing || moveBusy;
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const dragSource = useRef<{ entry: T; parent: T | null; signal: AbortSignal } | null>(null);
  const moving = useRef(false);
  const [height, setHeight] = useState(600);
  const viewport = useRef<HTMLDivElement>(null);
  const tree = useRef<ComponentRef<typeof Tree.DirectoryTree>>(null);
  const life = useRef(new AbortController());
  const pending = useRef(new Map<string, Promise<void>>());
  const refreshSequence = useRef(0);
  const pendingReveal = useRef<string | null>(null);
  const [revealRequest, setRevealRequest] = useState(0);
  const navigationSequence = useRef(0);
  const revealEntries = useRef(reveal);
  revealEntries.current = reveal;
  const revealSignature = JSON.stringify(reveal?.map((entry) => entry.key) ?? []);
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
          const next = { ...cache.current, [key]: result };
          const observedKeys = new Set(result.entries.map((entry) => entry.key));
          // Stable file identities survive moves. A fresh parent listing replaces
          // old parent references immediately, even while those branches refresh.
          // Keep each moved folder's own cache so expansion and children survive.
          for (const [parentKey, directory] of Object.entries(next)) {
            if (parentKey === key) continue;
            const entries = directory.entries.filter((entry) => !observedKeys.has(entry.key));
            if (entries.length !== directory.entries.length)
              next[parentKey] = { ...directory, entries };
          }
          cache.current = next;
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
    setRefreshing(true);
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
      if (current())
        setError(reason instanceof Error ? reason.message : interfaceCopy('目录读取失败'));
    } finally {
      if (current()) setRefreshing(false);
    }
  }, [read]);
  useEffect(() => {
    life.current = new AbortController();
    cache.current = {};
    pending.current.clear();
    setDirectories({});
    const restored = readFileExpansion(expansionScope);
    setExpanded(restored);
    pendingReveal.current = null;
    setSelected([]);
    setActiveKey(null);
    setContextKey(null);
    setContextOpen(false);
    dragSource.current = null;
    moving.current = false;
    setMoveBusy(false);
    setDragKey(null);
    setDropKey(null);
    setRootDropActive(false);
    void refresh();
    return () => life.current.abort();
  }, [load, expansionScope]); // A new owner/adapter is a new tree. Revisions retain navigation.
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
    pendingReveal.current = selectedKey ?? null;
    if (selectedKey) {
      setSelected([selectedKey]);
      setActiveKey(selectedKey);
    }
    let active = true;
    const sequence = navigationSequence.current;
    void (async () => {
      for (const parent of revealEntries.current ?? []) {
        if (!active || sequence !== navigationSequence.current) return;
        await read(parent);
        if (active && sequence === navigationSequence.current)
          setExpanded((keys) => [...new Set([...keys, parent.key])]);
      }
    })().catch((reason) => {
      if (active) setError(String(reason));
    });
    return () => {
      active = false;
    };
  }, [selectedKey, revealSignature, read, revealRequest, expansionScope]);
  useEffect(() => {
    const key = pendingReveal.current;
    let node = key ? nodes.get(key) : undefined;
    if (!node) return;
    while (node.parent) {
      if (!expanded.includes(node.parent.key)) return;
      node = nodes.get(node.parent.key);
      if (!node) return;
    }
    tree.current?.scrollTo({ key: key! });
    pendingReveal.current = null;
  }, [nodes, expanded, selectedKey, revealRequest]);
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
            'data-file-cut': isCut?.(entry) ? 'true' : undefined,
            'data-file-drop': dropKey === entry.key ? 'true' : undefined,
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
                          label={interfaceCopy('文件操作：{{v0}}', { v0: entry.name })}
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
  }, [directories, expanded, rowActions, menu, isCut, dropKey, interfaceLanguage]);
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
  useEffect(() => {
    const signal = life.current.signal;
    if (!cache.current[ROOT]) return;
    // Resolve expansion hints through fresh parent listings. This also restores
    // nested branches when a previously collapsed ancestor is opened later.
    for (const key of expanded) {
      const entry = nodes.get(String(key))?.entry;
      if (
        !entry?.folder ||
        !isVisible(entry.key) ||
        cache.current[entry.key] ||
        pending.current.has(entry.key)
      )
        continue;
      void read(entry).catch((reason) => {
        if (!signal.aborted)
          setError(reason instanceof Error ? reason.message : interfaceCopy('目录读取失败'));
      });
    }
  }, [nodes, expanded, read]);
  const changeExpanded = (keys: Key[]) => {
    pendingReveal.current = null;
    navigationSequence.current += 1;
    setExpanded(keys);
    writeFileExpansion(expansionScope, keys.map(String));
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
  const canMove = (sourceKey: Key, targetKey: Key | null) => {
    if (!onMove || busy || moving.current) return false;
    const source = nodes.get(String(sourceKey));
    const target = targetKey === null ? null : nodes.get(String(targetKey));
    const drag = dragSource.current;
    if (
      !source ||
      source.entry.readOnly ||
      target?.entry.readOnly ||
      !drag ||
      drag.signal.aborted ||
      drag.entry !== source.entry ||
      drag.parent?.key !== source.parent?.key ||
      !isVisible(source.entry.key)
    )
      return false;
    if (targetKey !== null && (!target?.entry.folder || !isVisible(target.entry.key))) return false;
    // Files are sorted by name. A drop chooses a directory, never a sibling order.
    let parent = target?.entry ?? null;
    if (parent?.key === source.parent?.key || (!parent && !source.parent)) return false;
    while (parent) {
      if (parent.key === source.entry.key) return false;
      parent = nodes.get(parent.key)?.parent ?? null;
    }
    return true;
  };
  const endDrag = () => {
    dragSource.current = null;
    setDragKey(null);
    setDropKey(null);
    setRootDropActive(false);
  };
  useEffect(() => {
    if (!dragKey || !dropKey || expanded.includes(dropKey) || !canMove(dragKey, dropKey)) return;
    const target = nodes.get(dropKey)!.entry;
    const signal = life.current.signal;
    const timer = window.setTimeout(() => {
      if (signal.aborted) return;
      changeExpanded([...new Set([...expanded, dropKey])]);
      void read(target).catch((reason) => {
        if (!signal.aborted)
          setError(reason instanceof Error ? reason.message : interfaceCopy('目录读取失败'));
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [dragKey, dropKey, expanded, nodes, read, busy]);
  const rowDropTarget = (event: DragEvent<HTMLElement>) =>
    (event.target as HTMLElement).closest<HTMLElement>('[data-file-key]')?.dataset.fileKey;
  const overDirectory = (event: DragEvent<HTMLElement>) => {
    const key = rowDropTarget(event);
    if (!key) {
      setDropKey(null);
      return;
    }
    // The tree's default drop geometry reorders siblings by horizontal offset.
    // A file explorer chooses the actual directory row, regardless of indentation.
    event.stopPropagation();
    setRootDropActive(false);
    if (dragKey && canMove(dragKey, key)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setDropKey(key);
    } else {
      event.dataTransfer.dropEffect = 'none';
      setDropKey(null);
    }
  };
  const moveEntry = (sourceKey: Key, targetKey: Key | null) => {
    if (!canMove(sourceKey, targetKey)) {
      endDrag();
      return;
    }
    const source = nodes.get(String(sourceKey))!.entry;
    const parent = targetKey === null ? null : nodes.get(String(targetKey))!.entry;
    const signal = life.current.signal;
    endDrag();
    moving.current = true;
    setMoveBusy(true);
    setError('');
    void Promise.resolve()
      .then(() => {
        if (!signal.aborted) return onMove!(source, parent);
      })
      .then(() => {
        if (!signal.aborted) return refresh();
      })
      .catch((reason) => {
        if (!signal.aborted) setError(String(reason));
      })
      .finally(() => {
        if (!signal.aborted) {
          moving.current = false;
          setMoveBusy(false);
        }
      });
  };
  const rootDragOver = (event: DragEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('[data-file-key]')) return;
    if (dragKey && canMove(dragKey, null)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      setRootDropActive(true);
    }
  };
  const rootDrop = (event: DragEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('[data-file-key]')) return;
    if (dragKey && canMove(dragKey, null)) {
      event.preventDefault();
      event.stopPropagation();
      moveEntry(dragKey, null);
    }
  };
  const canDropAtRoot = dragKey !== null && canMove(dragKey, null);
  return (
    <section className="file-navigator" aria-label={label} aria-busy={busy}>
      <header className="file-navigator-header">
        <span
          title={
            canDropAtRoot
              ? interfaceCopy('将 {{v0}} 移到根目录', { v0: dragSource.current!.entry.name })
              : label
          }
          aria-label={canDropAtRoot ? interfaceCopy('移到根目录') : undefined}
          data-root-drop={canDropAtRoot ? (rootDropActive ? 'active' : 'available') : undefined}
          onDragOver={rootDragOver}
          onDragLeave={() => setRootDropActive(false)}
          onDrop={rootDrop}
        >
          {label}
        </span>
        <div>
          {toolbar}
          {selectedKey && (
            <IconButton
              label={interfaceCopy('定位当前文件')}
              icon={<LocateFixed size={15} />}
              onClick={() => setRevealRequest((value) => value + 1)}
            />
          )}
          <IconButton
            label={interfaceCopy('折叠全部文件夹')}
            onClick={() => changeExpanded([])}
            icon={<ChevronsDownUp size={15} />}
          />
          <IconButton
            label={interfaceCopy('刷新{{v0}}', { v0: label })}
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
          onClick: () => setContextOpen(false),
          items:
            contextKey && !contextEntry
              ? []
              : (menu?.(contextEntry?.entry ?? null, contextEntry?.parent ?? null) ?? [])
        }}
      >
        <div
          ref={viewport}
          className="file-navigator-viewport"
          onDragStartCapture={(event) => {
            // Keep the existing drag's end handler mounted while a move runs.
            // Block only new gestures before the tree attaches its drag listeners.
            if (busy || moving.current) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onDragEnterCapture={overDirectory}
          onDragOverCapture={overDirectory}
          onDragLeaveCapture={(event) => {
            const row = (event.target as HTMLElement).closest('[data-file-key]');
            if (!row?.contains(event.relatedTarget as Node | null)) setDropKey(null);
          }}
          onDropCapture={(event) => {
            const key = rowDropTarget(event);
            if (!key) return;
            event.preventDefault();
            event.stopPropagation();
            moveEntry(dragKey ?? '', key);
          }}
          onDragOver={rootDragOver}
          onDragLeave={() => setRootDropActive(false)}
          onDrop={rootDrop}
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
            if (event.key === 'Escape' && onCancelClipboard && !contextOpen) {
              event.preventDefault();
              event.stopPropagation();
              onCancelClipboard();
              return;
            }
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
              !event.altKey &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              onClipboard &&
              !entry?.readOnly &&
              ['c', 'x', 'v'].includes(event.key.toLowerCase()) &&
              clipboardActions.includes(
                event.key.toLowerCase() === 'c'
                  ? 'copy'
                  : event.key.toLowerCase() === 'x'
                    ? 'cut'
                    : 'paste'
              )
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
            if (event.key === 'Delete' && entry && !entry.readOnly && onDelete) {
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
            if (event.key === 'F2' && !entry?.readOnly && onRename) {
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
              // Navigation and reveal must use actual rows, not animation placeholders.
              motion={false}
              height={height}
              treeData={treeData}
              expandedKeys={expanded}
              selectedKeys={selected}
              activeKey={activeKey !== null && isVisible(String(activeKey)) ? activeKey : null}
              onActiveChange={setActiveKey}
              loadedKeys={Object.keys(directories).filter(Boolean)}
              // Expand through the current entries, including after external file changes.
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
                setActiveKey(entry.key);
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
              draggable={
                onMove
                  ? {
                      icon: false,
                      nodeDraggable: (node) => !nodes.get(String(node.key))?.entry.readOnly
                    }
                  : false
              }
              onDragStart={({ node, event }) => {
                const source = nodes.get(String(node.key));
                if (!source || source.entry.readOnly || busy || moving.current) {
                  event.preventDefault();
                  return;
                }
                dragSource.current = { ...source, signal: life.current.signal };
                setDragKey(source.entry.key);
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={endDrag}
              allowDrop={() => false}
            />
          </ConfigProvider>
          {!busy &&
            !error &&
            directories[ROOT]?.entries.length === 0 &&
            (emptyState ?? (
              <StatusNotice as="p" tone="neutral" className="file-navigator-empty">
                {interfaceCopy('此文件夹为空')}
              </StatusNotice>
            ))}
        </div>
      </Dropdown>
      {busy && !directories[ROOT] && (
        <StatusNotice as="p" tone="loading" role="status">
          {interfaceCopy('正在读取文件…')}
        </StatusNotice>
      )}
      {error && (
        <StatusNotice as="div" tone="error" className="file-navigator-error" role="alert">
          {error}
          <button onClick={() => void refresh()}>{interfaceCopy('重试')}</button>
        </StatusNotice>
      )}
      {Object.values(directories).some((directory) => directory.notice) && (
        <StatusNotice as="p" tone="info" role="status" className="file-navigator-notice">
          {[
            ...new Set(
              Object.values(directories)
                .map((directory) => directory.notice)
                .filter(Boolean)
            )
          ].join('；')}
        </StatusNotice>
      )}
    </section>
  );
}
