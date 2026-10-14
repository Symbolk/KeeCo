import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTabs } from './WorkspaceTabs';
import type { SessionTab } from './useWorkspaceTabs';

afterEach(cleanup);

const entry = (id: string, name: string) => ({
  id,
  name,
  kind: 'document' as const,
  mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  sizeBytes: 8,
  version: 3,
  updatedAt: ''
});
const tabs: SessionTab[] = [
  {
    key: 'document:current',
    kind: 'file',
    title: '报告.docx',
    entry: entry('current', '报告.docx')
  },
  {
    key: 'snapshot:current:v2',
    kind: 'snapshot',
    title: '报告.docx v2',
    documentId: 'current',
    version: 2,
    digest: 'ab'.repeat(32),
    name: '报告.docx',
    format: 'docx'
  }
];
function setup(compare?: string | null, full = false) {
  const onCompare = vi.fn();
  const onSelect = vi.fn();
  const onHide = vi.fn();
  render(
    <WorkspaceTabs
      tabs={tabs}
      active="document:current"
      full={full}
      compare={compare}
      onCompare={onCompare}
      onSelect={onSelect}
      onClose={vi.fn()}
      onHide={onHide}
      documentPane={null}
      renderTab={(tab) => <div data-testid={`pane:${tab.key}`}>{tab.title}</div>}
    />
  );
  return { onCompare, onSelect, onHide };
}

it('shows the compared tab beside the primary pane while both stay mounted', () => {
  setup('snapshot:current:v2');
  const compare = screen.getByRole('region', { name: '对照窗格：报告.docx v2' });
  expect(within(compare).getByText('只读快照 v2')).toBeTruthy();
  // The primary editor keeps its own pane; the snapshot renders separately.
  expect(screen.getByTestId('pane:document:current')).toBeTruthy();
  expect(within(compare).getByTestId('pane:snapshot:current:v2')).toBeTruthy();
  // The compared tab stays in the strip but is not selected.
  const snapshotTab = document.querySelector('[data-tab-key="snapshot:current:v2"]');
  expect(snapshotTab?.getAttribute('data-active')).toBe('false');
  expect(
    within(snapshotTab as HTMLElement).getByRole('tab', { name: '报告.docx v2' })
  ).toBeTruthy();
});

it('closes the compare pane with Escape or its button and returns focus to the selected tab', () => {
  const { onCompare } = setup('snapshot:current:v2');
  const compare = screen.getByRole('region', { name: '对照窗格：报告.docx v2' });
  compare.focus();
  fireEvent.keyDown(compare, { key: 'Escape' });
  expect(onCompare).toHaveBeenCalledExactlyOnceWith(null);
  onCompare.mockClear();
  fireEvent.click(screen.getByRole('button', { name: '关闭对照窗格' }));
  expect(onCompare).toHaveBeenCalledExactlyOnceWith(null);
  const selected = document.querySelector('.sess-tabs [aria-selected="true"]') as HTMLElement;
  expect(selected?.textContent).toContain('报告.docx');
  expect(document.activeElement).toBe(selected);
});

it('keeps compare panes only for tabs that exist and hides them in full view', () => {
  const { onCompare } = setup('ghost-tab');
  expect(screen.queryByRole('region', { name: /^对照窗格/ })).toBeNull();
  expect(onCompare).not.toHaveBeenCalled();
  setup('snapshot:current:v2', true);
  expect(screen.queryByRole('region', { name: /^对照窗格/ })).toBeNull();
});

it('reports compare-pane width changes through the shared resize contract', () => {
  const onResize = vi.fn();
  render(
    <WorkspaceTabs
      tabs={tabs}
      active="document:current"
      full={false}
      compare="snapshot:current:v2"
      compareResize={{
        width: 520,
        min: 300,
        max: 960,
        onResize,
        onReset: () => onResize(520)
      }}
      onCompare={vi.fn()}
      onSelect={vi.fn()}
      onClose={vi.fn()}
      onHide={vi.fn()}
      documentPane={null}
      renderTab={(tab) => <div>{tab.title}</div>}
    />
  );
  const handle = screen.getByRole('separator', { name: '调整对照窗格宽度' });
  fireEvent.keyDown(handle, { key: 'ArrowLeft' });
  expect(onResize).toHaveBeenCalledExactlyOnceWith(544);
  fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
  expect(onResize).toHaveBeenLastCalledWith(440);
  fireEvent.keyDown(handle, { key: 'End' });
  expect(onResize).toHaveBeenLastCalledWith(960);
  fireEvent.doubleClick(handle);
  expect(onResize).toHaveBeenLastCalledWith(520);
});
