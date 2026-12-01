import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState, useSyncExternalStore } from 'react';
import { SlotSignalContext } from '@keeco/client-ui';
import { apiRequest } from '@keeco/shared/api/client';
import { composeSessionUI } from '@keeco/shared/pluginUI/session';
import {
  ContributionContext,
  SessionContributions
} from '@keeco/shared/pluginUI/sessionExtensions';
import { PluginWorkspaceSurface, type PluginWorkspaceTab } from '@keeco/shared/pluginUI/workspace';
import { OfficeUse, officePollDelay } from './OfficeUse';
import { invokeOffice } from './api/office';

vi.mock('@keeco/shared/api/client', () => ({ apiRequest: vi.fn() }));
vi.mock('./api/office', () => ({ invokeOffice: vi.fn() }));
vi.mock('./OfficePreview', () => ({
  useOfficePreview: () => ({ officeWorkspaceAvailable: true })
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('opens once for the first saved revision, then refreshes content and style in place', async () => {
  const owner = { scopeKey: 'scope', sessionId: 'session' };
  const bus = new SessionContributions(owner);
  const attach = vi.fn();
  const signal = new AbortController().signal;
  const write = { documentId: 'doc', runId: 'run', startedAt: Date.now(), name: '验收.docx' };
  let head = { ...write, status: 'writing', version: 2 };
  const documents = { other: undefined as typeof head | undefined };
  let showNext!: () => void;
  const nextRevision = new Promise<void>((resolve) => {
    showNext = resolve;
  });
  vi.mocked(apiRequest).mockImplementation(async () => ({
    writes: documents.other ? [documents.other, head] : [head]
  }));
  vi.mocked(invokeOffice).mockImplementation(async (_operation, input) => {
    const version = Number(input.targetVersion);
    if (version === 3) await nextRevision;
    const text = version === 2 ? '完成' : '完成第一轮验收';
    const format = version === 2 ? {} : { bold: true };
    return {
      documentId: 'doc',
      version,
      digest: `digest-${version}`,
      format: 'docx',
      result: {
        inspect: {
          kind: 'docx',
          blocks: [{ blockId: 'p1', type: 'paragraph', text, format, runs: [{ text, format }] }]
        }
      }
    };
  });
  function Fixture() {
    const [tab, setTab] = useState<PluginWorkspaceTab>();
    const contributions = useSyncExternalStore(bus.subscribe, bus.snapshot);
    return (
      <>
        <SlotSignalContext.Provider value={signal}>
          <ContributionContext.Provider value={bus}>
            <OfficeUse
              {...owner}
              workspace={{
                active: tab?.key ?? null,
                open: setTab,
                attach: (next, presentation) => {
                  attach(next, presentation);
                  if (presentation === 'foreground') setTab(next);
                },
                hideIfActive() {}
              }}
            />
          </ContributionContext.Provider>
        </SlotSignalContext.Provider>
        {tab && (
          <PluginWorkspaceSurface
            tab={tab}
            contributions={composeSessionUI(contributions).workspace}
          />
        )}
      </>
    );
  }
  render(<Fixture />);
  const initial = await screen.findByText('完成');
  expect(screen.getByRole('status').textContent).toContain('智能体接管中');
  expect(screen.getByRole('status').textContent).toContain('正在写入 · 只读');
  expect(screen.queryByRole('button', { name: '打开当前文档' })).toBeNull();
  const viewer = screen.getByRole('region', { name: write.name });
  expect(viewer.hasAttribute('data-writing')).toBe(true);
  const caret = initial.closest('p')?.querySelector('.office-use-caret');
  expect(caret?.getAttribute('aria-hidden')).toBe('true');
  const reader = viewer.querySelector<HTMLDivElement>('.office-snapshot-word')!;
  const readerRect = vi
    .spyOn(reader, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 500, 400));
  const caretRect = vi
    .spyOn(caret!, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 800, 4, 16));
  reader.scrollTop = 20;
  fireEvent.scroll(reader);
  fireEvent.click(screen.getByRole('button', { name: '回到写入位置' }));
  expect(reader.scrollTop).toBeGreaterThan(20);
  expect(screen.getByRole('button', { name: '暂停跟随' })).toBeTruthy();
  readerRect.mockRestore();
  caretRect.mockRestore();
  head = { ...head, version: 3 };
  await waitFor(() =>
    expect(invokeOffice).toHaveBeenCalledWith(
      'inspect',
      { documentId: 'doc', targetVersion: 3 },
      undefined,
      expect.anything()
    )
  );
  expect(screen.getByText('完成')).toBeTruthy();
  showNext();
  expect(await screen.findByText('完成第')).toBeTruthy();
  const after = await screen.findByText('完成第一轮验收');
  expect(window.getComputedStyle(after).fontWeight).toBe('700');
  expect(screen.getByRole('region', { name: write.name })).toBe(viewer);
  expect(attach).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: write.name }),
    'foreground'
  );
  head = { ...head, status: 'finished' };
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('写入完成'));
  expect(viewer.hasAttribute('data-writing')).toBe(false);
  expect(viewer.querySelector('.office-use-caret')).toBeNull();
  expect(screen.getByRole('button', { name: '打开当前文档' })).toBeTruthy();
  documents.other = {
    ...head,
    documentId: 'other',
    name: '成本.xlsx',
    version: 1,
    status: 'writing'
  };
  await waitFor(
    () =>
      expect(attach).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: documents.other?.name }),
        'background'
      ),
    { timeout: 2000 }
  );
  expect(screen.getByRole('region', { name: write.name })).toBe(viewer);
});

it('keeps the fast cadence for real writes and backs off while the session is idle', () => {
  const base = { documentId: 'doc', runId: 'run', startedAt: 0, name: 'a.docx', version: 1 };
  const writing = [{ ...base, status: 'writing' as const }];
  const finished = [{ ...base, status: 'finished' as const }];
  // A streaming write still refreshes as fast as before.
  expect(officePollDelay(writing, 0)).toBe(200);
  // A session with documents keeps the previous idle cadence.
  expect(officePollDelay(finished, 0)).toBe(850);
  expect(officePollDelay(finished, 7)).toBe(850);
  // No documents: the first miss keeps the cadence, then it steps down and caps.
  expect(officePollDelay([], 0)).toBe(850);
  expect(officePollDelay([], 1)).toBe(850);
  expect(officePollDelay([], 2)).toBe(2000);
  expect(officePollDelay([], 3)).toBe(5000);
  expect(officePollDelay([], 99)).toBe(5000);
  // A write that appears again resets the back-off.
  expect(officePollDelay(writing, 99)).toBe(200);
  expect(officePollDelay(finished, 99)).toBe(850);
});
