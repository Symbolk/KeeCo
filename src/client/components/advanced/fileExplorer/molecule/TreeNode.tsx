// DTStack/Molecule 1.3.6, src/components/tree/treeNode.tsx (MIT, see LICENSE).
// https://github.com/DTStack/molecule/blob/a114a2adc3c88bdc12e8b0693d09386a1d199ea7/src/components/tree/treeNode.tsx
import type React from 'react';
import type { ExplorerTreeNode as ITreeNodeItemProps } from './ExplorerTree';
interface ITreeNodeProps extends React.HTMLAttributes<HTMLDivElement> {
  ref?: React.Ref<HTMLDivElement>;
  activeIndent?: number;
  data: ITreeNodeItemProps;
  indent: number;
  name?: string;
  className?: string;
  draggable?: boolean;
  renderIcon: () => React.JSX.Element | null;
  renderTitle: () => React.ReactNode;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>;
  onClick?: React.MouseEventHandler<HTMLDivElement>;
  onNodeDragStart?: (e: React.DragEvent<HTMLDivElement>, node: ITreeNodeItemProps) => void;
  onNodeDragEnter?: (e: React.DragEvent<HTMLDivElement>, node: ITreeNodeItemProps) => void;
  onNodeDragOver?: (e: React.DragEvent<HTMLDivElement>, node: ITreeNodeItemProps) => void;
  onNodeDragEnd?: (e: React.DragEvent<HTMLDivElement>, node: ITreeNodeItemProps) => void;
  onNodeDrop?: (e: React.DragEvent<HTMLDivElement>, node: ITreeNodeItemProps) => void;
}
const INDENT = 14;

export function TreeNode({
  data,
  indent,
  className,
  name,
  renderIcon,
  renderTitle,
  draggable,
  onContextMenu,
  onClick,
  onNodeDragStart,
  onNodeDragEnter,
  onNodeDragOver,
  onNodeDrop,
  onNodeDragEnd,
  activeIndent,
  ref,
  ...row
}: ITreeNodeProps) {
  const uuid = data.id;

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    e.stopPropagation();
    onNodeDragStart?.(e, data);
    try {
      // ie throw error
      // firefox-need-it
      e.dataTransfer.setData?.('text/plain', '');
    } catch {
      // empty
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onNodeDragEnter?.(e, data);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onNodeDragOver?.(e, data);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onNodeDrop?.(e, data);
  };

  const handleDragEnd = (e: React.DragEvent<HTMLDivElement>) => {
    e.stopPropagation();
    onNodeDragEnd?.(e, data);
  };

  // calculate key automatically via parent path and self id
  const nodeKey = `${indent ? indent + '_' : ''}${data.id}`;

  return (
    <div
      ref={ref}
      key={`${uuid}-${indent}`}
      {...row}
      data-indent={indent}
      data-key={uuid}
      data-id={`mo_treeNode_${nodeKey}`}
      className={className}
      title={name}
      draggable={draggable}
      onContextMenu={onContextMenu}
      onClick={onClick}
      onDragStart={handleDragStart}
      onDragOver={onNodeDragOver && handleDragOver}
      onDragEnter={onNodeDragEnter && handleDragEnter}
      onDragEnd={handleDragEnd}
      onDrop={onNodeDrop && handleDrop}
    >
      <div className="molecule-tree-indent" style={{ width: INDENT * indent }}>
        {new Array(indent).fill('').map((_, index) => (
          <div
            key={index}
            className="molecule-indent-guide"
            data-active={activeIndent === index + 1 || undefined}
          />
        ))}
      </div>
      {renderIcon()}
      <span className="molecule-tree-title">{renderTitle()}</span>
    </div>
  );
}
