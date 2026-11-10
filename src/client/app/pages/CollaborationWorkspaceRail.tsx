import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { SplitHandle } from '@keeco/components/basic';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { ArrowLeft, Maximize2, Minimize2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function CollaborationWorkspaceRail({
  title,
  view,
  focusKey,
  wide,
  children,
  onBack,
  onClose,
  onToggleWide,
  onResize
}: {
  title: string;
  view: string;
  focusKey?: string;
  wide: boolean;
  children: ReactNode;
  onBack: () => void;
  onClose: () => void;
  onToggleWide: () => void;
  onResize?: (width: number) => void;
}) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const rail = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [size, setSize] = useState({ width: 350, max: 800 });
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    const node = rail.current;
    return () => {
      const trigger = returnFocus.current;
      if (
        trigger?.isConnected &&
        (document.activeElement === document.body || node?.contains(document.activeElement))
      )
        trigger.focus();
    };
  }, []);

  useEffect(() => {
    if (!focusKey) return;
    const active = document.activeElement;
    // Keep the conversation entry while navigating deeper inside the same rail.
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !rail.current?.contains(active)
    )
      returnFocus.current = active;
    close.current?.focus();
  }, [focusKey]);

  function maxWidth() {
    const host = rail.current?.parentElement;
    if (!host) return 800;
    const historyWidth =
      host.querySelector('.agent-home-history')?.getBoundingClientRect().width ?? 0;
    return Math.max(280, Math.min(800, host.getBoundingClientRect().width - historyWidth - 480));
  }

  function resize(width: number) {
    onResize?.(Math.round(Math.max(280, Math.min(maxWidth(), width))));
  }

  useLayoutEffect(() => {
    const node = rail.current;
    if (!node || !onResize) return;
    const measure = () =>
      setSize({ width: Math.round(node.getBoundingClientRect().width), max: maxWidth() });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.parentElement) observer.observe(node.parentElement);
    return () => observer.disconnect();
  }, [onResize]);
  useLayoutEffect(() => {
    const node = body.current;
    if (!node) return;
    node.scrollTop = positions.current.get(view) ?? 0;
  }, [view]);
  return (
    <aside
      ref={rail}
      className={`collaboration-workspace-rail${view === 'overview' ? ' is-overview' : ''}${resizing ? ' is-resizing' : ''}`}
      aria-label={interfaceCopy('会话详情区')}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      {onResize ? (
        <SplitHandle
          active={resizing}
          aria-label={interfaceCopy('调整会话详情宽度')}
          aria-orientation="vertical"
          aria-valuemin={280}
          aria-valuemax={size.max}
          aria-valuenow={size.width}
          aria-valuetext={`${size.width} 像素`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              x: event.clientX,
              width: rail.current?.getBoundingClientRect().width ?? size.width
            };
            setResizing(true);
          }}
          onPointerMove={(event) => {
            if (drag.current) resize(drag.current.width + drag.current.x - event.clientX);
          }}
          onPointerUp={(event) => {
            drag.current = null;
            setResizing(false);
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
            setResizing(false);
          }}
          onKeyDown={(event) => {
            const width = rail.current?.getBoundingClientRect().width ?? size.width;
            const next =
              event.key === 'ArrowLeft'
                ? width + 24
                : event.key === 'ArrowRight'
                  ? width - 24
                  : event.key === 'Home'
                    ? 280
                    : event.key === 'End'
                      ? maxWidth()
                      : undefined;
            if (next === undefined) return;
            event.preventDefault();
            resize(next);
          }}
        />
      ) : null}
      <header className="collaboration-workspace-rail-heading">
        {view !== 'overview' ? (
          <ControlButton
            htmlType="button"
            onClick={onBack}
            aria-label={interfaceCopy('返回会话概览')}
          >
            <ArrowLeft size={15} aria-hidden />
          </ControlButton>
        ) : null}
        <strong>{title}</strong>
        <ControlButton
          htmlType="button"
          className="collaboration-workspace-width-toggle"
          onClick={onToggleWide}
          aria-label={wide ? interfaceCopy('恢复侧栏宽度') : interfaceCopy('加宽侧栏')}
        >
          {wide ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
        </ControlButton>
        <ControlButton
          ref={close}
          htmlType="button"
          onClick={onClose}
          aria-label={interfaceCopy('收起会话详情')}
        >
          <X size={15} aria-hidden />
        </ControlButton>
      </header>
      <div
        className="collaboration-workspace-rail-body"
        ref={body}
        onScroll={(event) => positions.current.set(view, event.currentTarget.scrollTop)}
      >
        {children}
      </div>
    </aside>
  );
}
