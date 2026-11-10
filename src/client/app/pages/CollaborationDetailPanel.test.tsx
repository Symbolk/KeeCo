import { useState } from 'react';
import { cleanup, fireEvent, render, screen, act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollaborationDetailPanel } from './CollaborationDetailPanel';

let resize: ResizeObserverCallback;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Workspace() {
  const [open, setOpen] = useState(false);
  return (
    <section className="collaboration-member-workspace">
      <div className="collaboration-workspace-content">
        <button onClick={() => setOpen(true)}>查看成员</button>
      </div>
      <CollaborationDetailPanel
        open={open}
        title="成员详情"
        aria-label="成员详情"
        onClose={() => setOpen(false)}
      >
        <p>成员信息</p>
      </CollaborationDetailPanel>
    </section>
  );
}

it('keeps the list available on desktop and restores focus after Escape', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  render(<Workspace />);
  act(() =>
    resize([{ contentRect: { width: 1200 } } as ResizeObserverEntry], {} as ResizeObserver)
  );
  const trigger = screen.getByRole('button', { name: '查看成员' });
  trigger.focus();
  fireEvent.click(trigger);
  const panel = screen.getByRole('complementary', { name: '成员详情' });
  expect(document.activeElement).toBe(panel);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.keyDown(panel, { key: 'Escape' });
  expect(screen.queryByRole('complementary', { name: '成员详情' })).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('uses a modal drawer when the workspace has insufficient width', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  render(<Workspace />);
  act(() => resize([{ contentRect: { width: 700 } } as ResizeObserverEntry], {} as ResizeObserver));
  fireEvent.click(screen.getByRole('button', { name: '查看成员' }));
  expect(screen.getByRole('dialog', { name: '成员详情' })).toBeTruthy();
  expect(screen.queryByRole('complementary', { name: '成员详情' })).toBeNull();
});
