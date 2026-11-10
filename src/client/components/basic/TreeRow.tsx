import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import type { HTMLAttributes, ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { IconButton } from './Controls';
import './TreeRow.css';

export interface TreeRowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'> {
  selected?: boolean;
  expanded?: boolean;
  onSelect: () => void;
  onToggle?: () => void;
  toggleLabel?: string;
  children: ReactNode;
}

/** A selectable tree row with a separate expansion target; never nests buttons. */
export function TreeRow({
  selected,
  expanded,
  onSelect,
  onToggle,
  toggleLabel,
  children,
  className,
  onKeyDown,
  ...props
}: TreeRowProps) {
  useInterfaceLanguage();
  return (
    <div
      {...props}
      role="treeitem"
      tabIndex={0}
      aria-selected={selected}
      aria-expanded={expanded}
      className={['keeco-tree-row', className].filter(Boolean).join(' ')}
      onClick={onSelect}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        } else if (
          (event.key === 'ArrowRight' && expanded === false) ||
          (event.key === 'ArrowLeft' && expanded === true)
        ) {
          event.preventDefault();
          onToggle?.();
        }
      }}
    >
      {onToggle ? (
        <IconButton
          label={toggleLabel ?? (expanded ? interfaceCopy('折叠') : interfaceCopy('展开'))}
          icon={expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          aria-expanded={expanded}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
        />
      ) : (
        <span className="keeco-tree-row-spacer" aria-hidden />
      )}
      <div className="keeco-tree-row-content">{children}</div>
    </div>
  );
}
