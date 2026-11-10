import { useEffect, useRef, type ReactNode } from 'react';
import { Popover, Tree, type GetRef } from '../basic';
import './VariableTreePopover.css';
export interface VariableTreeNode {
  key?: string | number;
  value?: string | number;
  label?: ReactNode;
  disabled?: boolean;
  selectable?: boolean;
  children?: VariableTreeNode[];
}
export function VariableTreePopover({
  open,
  revision,
  items,
  onSelect,
  onExpand,
  children
}: {
  open: boolean;
  revision: string;
  items: VariableTreeNode[];
  onSelect: (value: string, node: VariableTreeNode) => void;
  onExpand?: () => void;
  children: ReactNode;
}) {
  const popup = useRef<GetRef<typeof Popover>>(null);
  useEffect(() => {
    popup.current?.forceAlign();
  }, [revision]);
  return (
    <Popover
      ref={popup}
      open={open}
      trigger={[]}
      placement="topLeft"
      content={
        <div
          className="keeco-variable-tree"
          onMouseDown={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <Tree
            blockNode
            treeData={items.map(toTreeData)}
            onExpand={onExpand}
            onSelect={(_, { node }) => onSelect(String(node.source.value ?? node.key), node.source)}
          />
        </div>
      }
    >
      {children}
    </Popover>
  );
}
interface TreeEntry {
  disabled?: boolean;
  selectable?: boolean;
  key: string;
  title: ReactNode;
  children?: TreeEntry[];
  source: VariableTreeNode;
}
function toTreeData(node: VariableTreeNode): TreeEntry {
  return {
    disabled: node.disabled,
    selectable: node.selectable,
    key: String(node.key ?? node.value),
    title: node.label ?? String(node.value ?? node.key),
    children: node.children?.map(toTreeData),
    source: node
  };
}
