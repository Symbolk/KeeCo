import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type HTMLAttributes,
  type ReactNode
} from 'react';
import { X } from 'lucide-react';
import { Dropdown, type ButtonProps, type DropdownProps } from '../basic';
import { Button } from '../basic/Controls';
import './EditorTabStrip.css';

export const EditorTabHeader = forwardRef<
  HTMLElement,
  HTMLAttributes<HTMLElement> & { variant?: 'underline' | 'card' | 'management' }
>(function EditorTabHeader({ className, variant = 'underline', ...props }, ref) {
  useInterfaceLanguage();
  return (
    <header
      {...props}
      ref={ref}
      data-variant={variant}
      className={['keeco-editor-tab-header', className].filter(Boolean).join(' ')}
    />
  );
});

export const EditorTabList = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function EditorTabList({ className, ...props }, ref) {
    useInterfaceLanguage();
    const list = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => list.current!, []);
    useEffect(() => {
      const element = list.current;
      if (!element) return;
      const scroll = (event: WheelEvent) => {
        // Preserve browser zoom and native horizontal trackpad gestures. A mouse
        // wheel browses overflowed tabs without moving the document underneath.
        if (
          event.ctrlKey ||
          event.metaKey ||
          event.defaultPrevented ||
          Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
          element.scrollWidth <= element.clientWidth + 1
        )
          return;
        event.preventDefault();
        const unit =
          event.deltaMode === 1
            ? parseFloat(getComputedStyle(element).lineHeight) || 16
            : event.deltaMode === 2
              ? element.clientWidth
              : 1;
        element.scrollLeft = Math.max(
          0,
          Math.min(
            element.scrollWidth - element.clientWidth,
            element.scrollLeft + event.deltaY * unit
          )
        );
      };
      element.addEventListener('wheel', scroll, { passive: false });
      return () => element.removeEventListener('wheel', scroll);
    }, []);
    return (
      <div
        {...props}
        ref={list}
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
    description?: string;
    icon?: ReactNode;
    selected: boolean;
    dirty?: boolean;
    tabProps: Omit<ButtonProps, 'children' | 'className' | 'style' | 'styles' | 'role'>;
    onClose?: () => void;
  }
>(function EditorTab(
  {
    title,
    description,
    icon,
    selected,
    dirty,
    tabProps,
    onClose,
    onMouseDown,
    onAuxClick,
    className,
    ...props
  },
  ref
) {
  useInterfaceLanguage();
  return (
    <div
      {...props}
      ref={ref}
      className={['keeco-editor-tab', className].filter(Boolean).join(' ')}
      data-active={selected}
      data-dirty={dirty || undefined}
      onMouseDown={(event) => {
        onMouseDown?.(event);
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => {
        onAuxClick?.(event);
        if (event.button !== 1 || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      }}
    >
      <Button
        {...tabProps}
        className="keeco-editor-tab-select"
        role="tab"
        aria-selected={selected}
        title={
          dirty
            ? interfaceCopy('{{v0}} · 未保存', { v0: description ?? title })
            : (description ?? title)
        }
        aria-label={dirty ? interfaceCopy('{{v0}} · 未保存', { v0: title }) : title}
      >
        {icon}
        <span>{title}</span>
      </Button>
      {onClose && (
        <EditorTabAction
          className="keeco-editor-tab-close"
          aria-label={interfaceCopy('关闭标签页：{{v0}}', { v0: title })}
          onClick={onClose}
        >
          {dirty && <span className="keeco-editor-tab-dirty" aria-hidden="true" />}
          <X size={13} />
        </EditorTabAction>
      )}
    </div>
  );
});

export const EditorTabAction = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(
  function EditorTabAction({ className, ...props }, ref) {
    useInterfaceLanguage();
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
  useInterfaceLanguage();
  return <Dropdown {...props} classNames={{ root: 'keeco-editor-tab-menu' }} />;
}
