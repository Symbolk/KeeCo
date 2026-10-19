import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EditorTab, EditorTabList } from './EditorTabStrip';

afterEach(cleanup);

function scrollableList() {
  render(<EditorTabList aria-label="文档标签" />);
  const list = screen.getByRole('tablist');
  Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 });
  Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 900 });
  return list;
}

it('scrolls overflowing tabs with a mouse wheel and contains scrolling at both ends', () => {
  const list = scrollableList();
  for (const [deltaY, expected] of [
    [80, 80],
    [800, 600],
    [80, 600],
    [-900, 0]
  ]) {
    const event = createEvent.wheel(list, { deltaY, cancelable: true });
    fireEvent(list, event);
    expect(list.scrollLeft).toBe(expected);
    expect(event.defaultPrevented).toBe(true);
  }
});

it('supports line and page wheel units without interfering with zoom or native horizontal gestures', () => {
  const list = scrollableList();
  list.style.lineHeight = '20px';
  fireEvent.wheel(list, { deltaY: 3, deltaMode: 1 });
  expect(list.scrollLeft).toBe(60);
  fireEvent.wheel(list, { deltaY: 1, deltaMode: 2 });
  expect(list.scrollLeft).toBe(360);
  for (const init of [{ ctrlKey: true }, { metaKey: true }, { deltaX: 60 }]) {
    const event = createEvent.wheel(list, { deltaY: 40, cancelable: true, ...init });
    fireEvent(list, event);
    expect(event.defaultPrevented).toBe(false);
    expect(list.scrollLeft).toBe(360);
  }
  Object.defineProperty(list, 'scrollWidth', { value: 300 });
  const event = createEvent.wheel(list, { deltaY: 40, cancelable: true });
  fireEvent(list, event);
  expect(event.defaultPrevented).toBe(false);
});

it('requests a middle-click close without selecting the tab or enabling mouse autoscroll', () => {
  const onClose = vi.fn();
  const onSelect = vi.fn();
  render(
    <EditorTab
      title="计划.docx"
      selected={false}
      dirty
      onClose={onClose}
      tabProps={{ onClick: onSelect }}
    />
  );
  const tab = screen.getByRole('tab');
  const down = createEvent.mouseDown(tab, { button: 1, cancelable: true });
  fireEvent(tab, down);
  expect(down.defaultPrevented).toBe(true);
  fireEvent(tab, new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent(tab, new MouseEvent('auxclick', { button: 2, bubbles: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
