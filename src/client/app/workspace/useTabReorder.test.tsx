import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTabReorder } from './useTabReorder';

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
beforeEach(() => {
  frames = new Map();
  nextFrame = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const rect = (left: number, top = 0, width = 100, height = 40) =>
  ({ left, right: left + width, top, bottom: top + height, width, height }) as DOMRect;
function Workspace({
  scope,
  onReorder,
  visible = true
}: {
  scope: object;
  onReorder: (key: string, target: string, after: boolean) => void;
  visible?: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const sorting = useTabReorder(list, onReorder, scope, visible);
  return (
    <div ref={list} role="tablist" hidden={!visible}>
      {['a', 'b', 'c'].map((key) => (
        <div
          key={key}
          data-tab-key={key}
          data-drop={sorting.indicator?.key === key ? String(sorting.indicator.after) : undefined}
          {...sorting.handlers(key)}
        >
          <button role="tab">{key}</button>
          <button>关闭 {key}</button>
        </div>
      ))}
    </div>
  );
}
function layout() {
  const list = screen.getByRole('tablist');
  list.getBoundingClientRect = () => rect(0, 0, 240);
  Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 300 });
  Object.defineProperty(list, 'clientWidth', { configurable: true, value: 240 });
  const items = [...list.children] as HTMLElement[];
  items.forEach((item, index) => {
    item.getBoundingClientRect = () => rect(index * 100 - list.scrollLeft);
    item.setPointerCapture = vi.fn();
    item.hasPointerCapture = vi.fn(() => true);
    item.releasePointerCapture = vi.fn();
  });
  return { list, items };
}
function pointer(target: Element, type: string, x: number, y = 20, pointerId = 1) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1
  });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  fireEvent(target, event);
}
function begin() {
  const { list, items } = layout();
  pointer(screen.getByRole('tab', { name: 'a' }), 'pointerdown', 40);
  pointer(items[1]!, 'pointermove', 180);
  return { list, items };
}
it('captures the source tab, ignores another pointer and commits the destination once', () => {
  const reorder = vi.fn();
  render(<Workspace scope={{}} onReorder={reorder} />);
  const { items } = begin();
  expect(items[0]!.setPointerCapture).toHaveBeenCalledWith(1);
  expect(items[1]!.setPointerCapture).not.toHaveBeenCalled();
  pointer(items[0]!, 'pointerup', 180, 20, 2);
  expect(reorder).not.toHaveBeenCalled();
  pointer(items[0]!, 'pointerup', 180);
  pointer(items[0]!, 'pointerup', 180);
  expect(reorder.mock.calls).toEqual([['a', 'b', true]]);
  expect(frames.size).toBe(0);
});
it('cancels on Escape without committing or leaving an auto-scroll frame', () => {
  const reorder = vi.fn();
  render(<Workspace scope={{}} onReorder={reorder} />);
  const { items } = begin();
  fireEvent.keyDown(window, { key: 'Escape' });
  pointer(items[0]!, 'pointerup', 180);
  expect(reorder).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  expect(items.every((item) => !item.hasAttribute('data-drop'))).toBe(true);
});
it('discards a pending gesture when the mouse releases outside before capture', () => {
  const reorder = vi.fn();
  render(<Workspace scope={{}} onReorder={reorder} />);
  const { items } = layout();
  pointer(screen.getByRole('tab', { name: 'a' }), 'pointerdown', 40);
  pointer(document.body, 'pointerup', 40, 150);
  pointer(items[1]!, 'pointermove', 180);
  pointer(items[1]!, 'pointerup', 180);
  expect(reorder).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});
it('does not carry a drag into another conversation with the same tab keys', () => {
  const oldReorder = vi.fn(),
    newReorder = vi.fn();
  const mounted = render(<Workspace scope={{}} onReorder={oldReorder} />);
  const { items } = begin();
  mounted.rerender(<Workspace scope={{}} onReorder={newReorder} />);
  pointer(items[0]!, 'pointerup', 180);
  expect(oldReorder).not.toHaveBeenCalled();
  expect(newReorder).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});
it('stops dragging when hidden and ignores a drop outside the tab strip', () => {
  const reorder = vi.fn(),
    scope = {};
  const mounted = render(<Workspace scope={scope} onReorder={reorder} />);
  let { items } = begin();
  pointer(items[0]!, 'pointermove', 220, 150);
  pointer(items[0]!, 'pointerup', 220, 150);
  expect(reorder).not.toHaveBeenCalled();
  ({ items } = begin());
  mounted.rerender(<Workspace scope={scope} onReorder={reorder} visible={false} />);
  pointer(items[0]!, 'pointerup', 180);
  expect(reorder).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});
it('scrolls at the edge and cancels frames and capture on unmount', () => {
  const mounted = render(<Workspace scope={{}} onReorder={vi.fn()} />);
  const { list, items } = begin();
  pointer(items[0]!, 'pointermove', 238);
  act(() => {
    const [id, callback] = [...frames][0]!;
    frames.delete(id);
    callback(0);
  });
  expect(list.scrollLeft).toBeGreaterThan(0);
  mounted.unmount();
  expect(frames.size).toBe(0);
  expect(items[0]!.releasePointerCapture).toHaveBeenCalledWith(1);
});
