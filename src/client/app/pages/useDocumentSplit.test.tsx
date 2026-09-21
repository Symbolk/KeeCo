import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { documentSplitSize, useDocumentSplit } from './useDocumentSplit';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('prioritizes the document with a bounded chat width and keeps both sides usable when resized', () => {
  expect(documentSplitSize(1668).width).toBe(1268);
  expect(documentSplitSize(1280).width).toBe(960);
  expect(documentSplitSize(960).width).toBe(640);
  expect(documentSplitSize(1668, 0.5).width).toBe(834);
  expect(documentSplitSize(1668, 0).width).toBe(360);
  expect(documentSplitSize(1668, 1).width).toBe(1348);
  expect(documentSplitSize(1024, 0.5).width).toBe(512);
  expect(documentSplitSize(700, 0.5)).toMatchObject({ stacked: true, width: 700 });
});

it('resizes only the outer split, gives narrow documents a full row and preserves the conversation on close', () => {
  let workspaceWidth = 1668;
  let measure = () => {};
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ width: workspaceWidth }) as DOMRect
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measure = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  function Workspace({ open }: { open: boolean }) {
    const split = useDocumentSplit(open);
    return (
      <section ref={split.ref} style={split.style} data-testid="workspace" data-layout={split.mode}>
        <div>
          <input aria-label="draft" defaultValue="未发送的草稿" />
          <button onClick={() => split.resize?.onResize(1000)}>resize</button>
          <button onClick={split.resize?.onReset}>reset</button>
        </div>
        {open && <aside>文档</aside>}
      </section>
    );
  }
  const view = render(<Workspace open />);
  const root = screen.getByTestId('workspace');
  expect(root.style.getPropertyValue('--agent-home-doc-track')).toBe('1268px');
  expect(root.style.gridTemplateColumns).toBe('var(--agent-home-doc-track, 75%) minmax(0, 1fr)');
  fireEvent.click(screen.getByText('resize'));
  expect(root.style.getPropertyValue('--agent-home-doc-track')).toBe('1000px');
  expect((screen.getByRole('textbox', { name: 'draft' }) as HTMLInputElement).value).toBe(
    '未发送的草稿'
  );
  act(() => {
    workspaceWidth = 700;
    measure();
  });
  expect(root.getAttribute('data-layout')).toBe('stacked');
  expect(root.style.gridTemplateColumns).toBe('minmax(0, 1fr)');
  expect(root.style.gridTemplateRows).toBe('minmax(0, 1.2fr) minmax(0, 1fr)');
  expect(screen.getByRole('textbox', { name: 'draft' })).toBeTruthy();
  view.rerender(<Workspace open={false} />);
  expect(root.style.gridTemplateColumns).toBe('');
  expect((screen.getByRole('textbox', { name: 'draft' }) as HTMLInputElement).value).toBe(
    '未发送的草稿'
  );
  workspaceWidth = 1668;
  view.rerender(<Workspace open />);
  expect(root.style.getPropertyValue('--agent-home-doc-track')).toBe('1268px');
});
