import type { PointerEvent } from 'react';
import { act, renderHook, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCompanionDrag } from './useCompanionDrag';

afterEach(cleanup);
function pointer(x: number, y: number, id = 1) {
  return {
    button: 0,
    isPrimary: true,
    pointerId: id,
    screenX: x,
    screenY: y,
    currentTarget: {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn()
    }
  } as unknown as PointerEvent<HTMLButtonElement>;
}
it('keeps a click with minor hand movement and starts dragging only beyond the threshold', () => {
  const command = vi.fn(async () => true);
  const { result } = renderHook(() => useCompanionDrag(command));
  act(() => result.current.onPointerDown(pointer(100, 100)));
  act(() => result.current.onPointerMove(pointer(102, 101)));
  act(() => result.current.onPointerUp(pointer(102, 101)));
  expect(command).not.toHaveBeenCalled();
  expect(result.current.suppressClick.current).toBe(false);
  act(() => result.current.onPointerDown(pointer(100, 100)));
  act(() => result.current.onPointerMove(pointer(150, 120)));
  expect(command.mock.calls).toEqual([
    [{ action: 'drag', phase: 'start', x: 100, y: 100 }],
    [{ action: 'drag', phase: 'move', x: 150, y: 120 }]
  ]);
  expect(result.current.dragging).toBe(true);
  act(() => result.current.onPointerUp(pointer(160, 130)));
  act(() => result.current.onLostPointerCapture(pointer(160, 130)));
  expect(command).toHaveBeenCalledTimes(3);
  expect(command).toHaveBeenLastCalledWith({ action: 'drag', phase: 'end', x: 160, y: 130 });
  expect(result.current.dragging).toBe(false);
  expect(result.current.suppressClick.current).toBe(true);
  act(() => result.current.onPointerDown(pointer(160, 130)));
  expect(result.current.suppressClick.current).toBe(false);
});
it('ignores another pointer and rolls back a cancelled or lost gesture', () => {
  const command = vi.fn(async () => true);
  const { result } = renderHook(() => useCompanionDrag(command));
  act(() => result.current.onPointerDown(pointer(100, 100)));
  act(() => result.current.onPointerMove(pointer(150, 150, 2)));
  expect(command).not.toHaveBeenCalled();
  act(() => result.current.onPointerMove(pointer(150, 150)));
  act(() => result.current.onPointerCancel(pointer(150, 150)));
  expect(command).toHaveBeenLastCalledWith({ action: 'drag', phase: 'cancel', x: 150, y: 150 });
  expect(result.current.dragging).toBe(false);
});
