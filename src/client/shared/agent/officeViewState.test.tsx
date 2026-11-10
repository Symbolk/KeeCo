import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeViewActive, useOfficeScrollRestore } from './officeViewState';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('waits for a retained pane to have dimensions before restoring scroll and accepting scroll reports', () => {
  let visible = false;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() =>
    visible ? 500 : 0
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() =>
    visible ? 900 : 0
  );
  const callbacks = new Set<() => void>();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: () => void) {}
      observe() {
        callbacks.add(this.callback);
      }
      disconnect() {
        callbacks.delete(this.callback);
      }
    }
  );
  function Viewport() {
    const target = useRef<HTMLDivElement>(null);
    const restored = useOfficeScrollRestore(target, { top: 750, left: 120 }, 'document-view');
    const [accepted, setAccepted] = useState(false);
    return (
      <div
        ref={target}
        data-testid="viewport"
        onScroll={() => {
          if (restored()) setAccepted(true);
        }}
      >
        {accepted ? 'accepted' : 'waiting'}
      </div>
    );
  }
  const view = (active: boolean) => (
    <OfficeViewActive.Provider value={active}>
      <Viewport />
    </OfficeViewActive.Provider>
  );
  const mounted = render(view(true));
  const node = screen.getByTestId('viewport');
  fireEvent.scroll(node);
  expect(node.textContent).toBe('waiting');
  expect(node.scrollTop).toBe(0);
  visible = true;
  act(() => [...callbacks].forEach((callback) => callback()));
  expect(node.scrollTop).toBe(750);
  expect(node.scrollLeft).toBe(120);
  fireEvent.scroll(node);
  expect(node.textContent).toBe('accepted');
  visible = false;
  mounted.rerender(view(false));
  node.scrollTop = 0;
  mounted.rerender(view(true));
  expect(node.scrollTop).toBe(0);
  visible = true;
  act(() => [...callbacks].forEach((callback) => callback()));
  expect(node.scrollTop).toBe(750);
  expect(node.scrollLeft).toBe(120);
});
