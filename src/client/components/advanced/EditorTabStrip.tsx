import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Dropdown, type ButtonProps, type DropdownProps } from '../basic';
import { Button } from '../basic/Controls';
import './EditorTabStrip.css';

export const EditorTabHeader = forwardRef<HTMLElement, HTMLAttributes<HTMLElement>>(
  function EditorTabHeader({ className, ...props }, ref) {
    return (
      <header
        {...props}
        ref={ref}
        className={['keeco-editor-tab-header', className].filter(Boolean).join(' ')}
      />
    );
  }
);

export const EditorTabList = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function EditorTabList({ className, ...props }, ref) {
    return (
      <div
        {...props}
        ref={ref}
        role="tablist"
        className={['keeco-editor-tab-list', className].filter(Boolean).join(' ')}
      />
    );
  }
);

/** Application code supplies selection/close policy; shared UI owns all tab chrome. */
export const EditorTab = forwardRef<
  HTMLDivElement,
  Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
    title: string;
    icon?: ReactNode;
    selected: boolean;
    dirty?: boolean;
    tabProps: Omit<ButtonProps, 'children' | 'className' | 'style' | 'styles' | 'role'>;
    onClose: () => void;
  }
>(function EditorTab(
  { title, icon, selected, dirty, tabProps, onClose, className, ...props },
  ref
) {
  return (
    <div
      {...props}
      ref={ref}
      className={['keeco-editor-tab', className].filter(Boolean).join(' ')}
      data-active={selected}
      data-dirty={dirty || undefined}
    >
      <Button
        {...tabProps}
        className="keeco-editor-tab-select"
        role="tab"
        aria-selected={selected}
        title={dirty ? `${title} · 未保存` : title}
        aria-label={dirty ? `${title} · 未保存` : title}
      >
        {icon}
        <span>{title}</span>
      </Button>
      <EditorTabAction
        className="keeco-editor-tab-close"
        aria-label={`关闭标签页：${title}`}
        onClick={onClose}
      >
        {dirty && <span className="keeco-editor-tab-dirty" aria-hidden="true" />}
        <X size={13} />
      </EditorTabAction>
    </div>
  );
});

export const EditorTabAction = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(
  function EditorTabAction({ className, ...props }, ref) {
    return (
      <Button
        {...props}
        ref={ref}
        className={['keeco-editor-tab-action', className].filter(Boolean).join(' ')}
      />
    );
  }
);

export function EditorTabMenu(
  props: Omit<DropdownProps, 'classNames' | 'styles' | 'overlayStyle' | 'overlayClassName'>
) {
  return <Dropdown {...props} classNames={{ root: 'keeco-editor-tab-menu' }} />;
}
