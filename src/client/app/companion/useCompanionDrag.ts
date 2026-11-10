import { useRef, useState, type PointerEvent } from 'react';
import type { DesktopCompanionCommand } from '@keeco/contracts';

/** Screen coordinates remain stable when the native window follows the pointer. */
export function useCompanionDrag(command: (value: DesktopCompanionCommand) => Promise<unknown>) {
  const gesture = useRef<{ id: number; x: number; y: number; moved: boolean } | undefined>(
    undefined
  );
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);
  const finish = (event: PointerEvent<HTMLButtonElement>, cancel = false) => {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    gesture.current = undefined;
    if (current.moved) {
      void command({
        action: 'drag',
        phase: cancel ? 'cancel' : 'end',
        x: event.screenX,
        y: event.screenY
      });
    }
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return {
    dragging,
    suppressClick,
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (event.button !== 0 || !event.isPrimary) return;
      suppressClick.current = false;
      gesture.current = { id: event.pointerId, x: event.screenX, y: event.screenY, moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const current = gesture.current;
      if (!current || current.id !== event.pointerId) return;
      if (!current.moved) {
        if (Math.hypot(event.screenX - current.x, event.screenY - current.y) < 5) return;
        current.moved = true;
        suppressClick.current = true;
        setDragging(true);
        void command({ action: 'drag', phase: 'start', x: current.x, y: current.y });
      }
      void command({ action: 'drag', phase: 'move', x: event.screenX, y: event.screenY });
    },
    onPointerUp: finish,
    onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => finish(event, true),
    onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => finish(event, true)
  };
}
