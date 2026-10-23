import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { useRef, type PointerEvent } from 'react';
import { resizeWindow, type ResizeEdge, type WindowRect } from './windowGeometry';
import './WindowResize.css';

const edges: Array<[ResizeEdge, string]> = [
  ['n', '上'],
  ['s', '下'],
  ['e', '右'],
  ['w', '左'],
  ['ne', '右上'],
  ['nw', '左上'],
  ['se', '右下'],
  ['sw', '左下']
];
export interface WindowSize {
  width: number;
  height: number;
  x: number;
  y: number;
}

export function WindowResize({
  x,
  y,
  onResize
}: {
  x: number;
  y: number;
  onResize: (size: WindowSize) => void;
}) {
  useInterfaceLanguage();
  const gesture = useRef<{
    edge: ResizeEdge;
    pointer: number;
    clientX: number;
    clientY: number;
    start: WindowRect;
    viewport: { width: number; height: number };
    x: number;
    y: number;
  } | null>(null);
  function measurement(button: HTMLElement) {
    const panel = button.closest<HTMLElement>('.desktop-application-window')!;
    const bounds = panel.getBoundingClientRect();
    const desktop = panel.parentElement!.getBoundingClientRect();
    return {
      start: {
        left: bounds.left - desktop.left,
        top: bounds.top - desktop.top,
        width: bounds.width,
        height: bounds.height
      },
      viewport: { width: desktop.width, height: desktop.height }
    };
  }
  function apply(current: NonNullable<typeof gesture.current>, dx: number, dy: number) {
    const next = resizeWindow(current.start, current.edge, dx, dy, current.viewport);
    onResize({
      width: next.width,
      height: next.height,
      x: current.x + next.left - current.start.left,
      y: current.y + next.top - current.start.top
    });
  }
  function begin(event: PointerEvent<HTMLButtonElement>, edge: ResizeEdge) {
    if (event.button !== 0) return;
    event.preventDefault();
    gesture.current = {
      edge,
      pointer: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      x,
      y,
      ...measurement(event.currentTarget)
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  return edges.map(([edge, name]) => (
    <button
      key={edge}
      className={`desktop-window-resize desktop-window-resize-${edge}`}
      aria-label={interfaceCopy('调整窗口{{v0}}边缘', { v0: interfaceCopy(name) })}
      title={interfaceCopy('拖动调整{{v0}}边缘 · 方向键微调', { v0: interfaceCopy(name) })}
      onPointerDown={(event) => begin(event, edge)}
      onPointerMove={(event) => {
        const current = gesture.current;
        if (current?.pointer === event.pointerId)
          apply(current, event.clientX - current.clientX, event.clientY - current.clientY);
      }}
      onPointerUp={() => {
        gesture.current = null;
      }}
      onPointerCancel={() => {
        gesture.current = null;
      }}
      onLostPointerCapture={() => {
        gesture.current = null;
      }}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const step = event.shiftKey ? 32 : 8;
        apply(
          { edge, pointer: 0, clientX: 0, clientY: 0, x, y, ...measurement(event.currentTarget) },
          event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
          event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
        );
      }}
    />
  ));
}
