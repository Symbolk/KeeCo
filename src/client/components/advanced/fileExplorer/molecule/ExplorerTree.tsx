// Adapted from DTStack/Molecule's Explorer Tree and TreeNode (MIT, see LICENSE).
// https://github.com/DTStack/molecule/tree/f8552c48181468adb523ef07307bf2c9c883e05a/src/client/components/tree
// Rows are windowed and expose WAI-ARIA navigation. The owning file provider handles drops.
import {
  useId,
  useMemo,
  useRef,
  type DragEvent,
  type Key,
  type MouseEvent,
  type ReactNode,
  type Ref
} from 'react';
import VirtualList, { type ListRef } from '@rc-component/virtual-list';
import { TreeNode } from './TreeNode';
import { TreeHelper } from './TreeHelper';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface ExplorerTreeNode {
  id: string;
  name: string;
  label: string;
  folder: boolean;
  cut?: boolean;
  drop?: boolean;
  movable: boolean;
  title: () => ReactNode;
  icon: ReactNode;
  children?: ExplorerTreeNode[];
}

interface TreeRow {
  node: ExplorerTreeNode;
  paths: string[];
  position: number;
  siblings: number;
}

interface Props {
  listRef: Ref<ListRef>;
  label: string;
  data: ExplorerTreeNode[];
  height: number;
  expandedKeys: Key[];
  activeKey: Key | null;
  selectedKey?: Key;
  onActive: (key: string) => void;
  onExpand: (key: string, open: boolean) => void;
  onSelect: (key: string, event: MouseEvent) => void;
  onOpen: (key: string) => void;
  onDragStart: (key: string, event: DragEvent) => void;
  onDragEnd: () => void;
}

export function ExplorerTree({
  listRef,
  label,
  data,
  height,
  expandedKeys,
  activeKey,
  selectedKey,
  onActive,
  onExpand,
  onSelect,
  onOpen,
  onDragStart,
  onDragEnd
}: Props) {
  const id = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const list = useRef<ListRef>(null);
  const expanded = useMemo(() => new Set(expandedKeys), [expandedKeys]);
  const rows = useMemo(() => {
    const visible: TreeRow[] = [];
    const visit = (nodes: ExplorerTreeNode[], paths: string[]) => {
      nodes.forEach((node, index) => {
        visible.push({ node, paths, position: index + 1, siblings: nodes.length });
        if (expanded.has(node.id) && node.children) visit(node.children, [...paths, node.id]);
      });
    };
    visit(data, []);
    return visible;
  }, [data, expanded]);
  const model = useMemo(() => new TreeHelper(data), [data]);
  const rowIndex = useMemo(() => new Map(rows.map((row, i) => [row.node.id, i])), [rows]);
  const activeIndex = activeKey == null ? -1 : (rowIndex.get(String(activeKey)) ?? -1);
  const current = rows[activeIndex];
  const activeFolderId =
    current && (expanded.has(current.node.id) ? current.node.id : current.paths.at(-1));
  const activeIndent = current ? current.paths.length + Number(expanded.has(current.node.id)) : 0;

  function focusRow(index: number) {
    const row = rows[index];
    if (!row) return;
    onActive(row.node.id);
    list.current?.scrollTo({ index });
  }

  return (
    <div
      className="molecule-tree"
      role="tree"
      aria-label={label}
      tabIndex={0}
      ref={wrapper}
      aria-activedescendant={current ? id + current.node.id : undefined}
      onFocus={(event) => {
        if (event.target === event.currentTarget && !current && rows[0]) focusRow(0);
      }}
      onKeyDown={(event) => {
        if (
          event.target !== event.currentTarget ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.nativeEvent.isComposing
        )
          return;
        switch (event.key) {
          case 'ArrowDown':
            focusRow(Math.min(activeIndex + 1, rows.length - 1));
            break;
          case 'ArrowUp':
            focusRow(Math.max(0, activeIndex - 1));
            break;
          case 'Home':
            focusRow(0);
            break;
          case 'End':
            focusRow(rows.length - 1);
            break;
          case 'ArrowRight':
            if (current?.node.folder) {
              if (!expanded.has(current.node.id)) onExpand(current.node.id, true);
              else if (rows[activeIndex + 1]?.paths.at(-1) === current.node.id)
                focusRow(activeIndex + 1);
            }
            break;
          case 'ArrowLeft':
            if (current && expanded.has(current.node.id)) onExpand(current.node.id, false);
            else if (current) {
              const parent = model.getParent(current.node.id);
              if (parent) focusRow(rowIndex.get(parent.id)!);
            }
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    >
      <VirtualList
        ref={(value) => {
          list.current = value;
          if (typeof listRef === 'function') listRef(value);
          else if (listRef) listRef.current = value;
        }}
        height={height}
        itemHeight={30}
        itemKey={(row) => row.node.id}
        data={rows}
      >
        {({ node, paths, position, siblings }) => {
          const isExpand = expanded.has(node.id);
          const isAncestorActive = activeFolderId !== undefined && paths.includes(activeFolderId);
          return (
            <TreeNode
              data={node}
              indent={paths.length}
              activeIndent={isAncestorActive ? activeIndent : undefined}
              className="molecule-tree-row"
              role="treeitem"
              id={id + node.id}
              aria-label={node.label}
              aria-level={paths.length + 1}
              aria-posinset={position}
              aria-setsize={siblings}
              aria-selected={selectedKey === node.id}
              aria-expanded={node.folder ? isExpand : undefined}
              data-active={activeKey === node.id || undefined}
              data-file-key={node.id}
              data-file-folder={node.folder}
              data-file-cut={node.cut || undefined}
              data-file-drop={node.drop || undefined}
              draggable={node.movable}
              onNodeDragStart={(event) => onDragStart(node.id, event)}
              onNodeDragEnd={onDragEnd}
              onClick={(event) => {
                wrapper.current?.focus({ preventScroll: true });
                onSelect(node.id, event);
              }}
              onDoubleClick={() => onOpen(node.id)}
              renderTitle={node.title}
              renderIcon={() => (
                <>
                  <span
                    className="molecule-tree-disclosure"
                    aria-hidden
                    onClick={
                      node.folder
                        ? (event) => {
                            event.stopPropagation();
                            onExpand(node.id, !isExpand);
                          }
                        : undefined
                    }
                    onDoubleClick={(event) => event.stopPropagation()}
                  >
                    {node.folder &&
                      (isExpand ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
                  </span>
                  {node.icon}
                </>
              )}
            />
          );
        }}
      </VirtualList>
    </div>
  );
}
