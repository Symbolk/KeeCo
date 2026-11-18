import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MemoryLibraryBrowser } from '@keeco/plugins/builtin/memory/client/MemoryLibraryBrowser';
import type { LibraryAccess } from '@keeco/plugins/builtin/memory/public';
import { ApiError } from '@keeco/shared/api/errors';
import { apiCommand } from '@keeco/shared/api/client';

vi.mock('@keeco/shared/api/client', () => ({ apiCommand: vi.fn() }));

const fullAccess: LibraryAccess = {
  sections: ['graph', 'memories', 'passages', 'experiences', 'skills'],
  createExperience: true,
  saveSkill: true
};

it('scopes a passage search to the selected note, keeps the query on failure and renders source text after retry', async () => {
  vi.mocked(apiCommand).mockImplementation(async (_path, request) => {
    const input = request as { view: string };
    if (input.view === 'graph')
      return { view: 'graph', nodes: 0, edges: 0, node_types: {}, relations: {} };
    if (input.view === 'documents')
      return {
        view: 'documents',
        items: [{ path: 'notes/灯塔.md', source: String.raw`notes\灯塔.md`, size: 360 }]
      };
    throw new ApiError(409, 'Conflict', { error: { code: 'document_source_unavailable' } });
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryLibraryBrowser
        access={fullAccess}
        installationId="sample"
        identity="owner"
        onSettings={vi.fn()}
      />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('tab', { name: '文档' }));
  fireEvent.click(await screen.findByRole('button', { name: '灯塔.md' }));
  const input = screen.getByRole('textbox', { name: '搜索文档片段' });
  fireEvent.change(input, { target: { value: '航海日志' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索' }));
  await screen.findByText('无法定位这份文档的索引来源');
  expect(screen.queryByRole('button', { name: '连接设置' })).toBeNull();
  expect((input as HTMLInputElement).value).toBe('航海日志');
  expect(apiCommand).toHaveBeenLastCalledWith(
    expect.stringContaining('/sample/library-content'),
    { view: 'passages', query: '航海日志', source: String.raw`notes\灯塔.md` },
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  );
  vi.mocked(apiCommand).mockResolvedValueOnce({
    view: 'passages',
    results: [{ id: 'chunk', text: '守塔人每天填写航海日志。', source: 'notes/灯塔.md' }]
  });
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByText('航海日志', { selector: 'mark' });
  expect(screen.getByText('航海日志', { selector: 'mark' }).parentElement?.textContent).toBe(
    '守塔人每天填写航海日志。'
  );
  await screen.findByText('notes/灯塔.md');
  fireEvent.click(screen.getByRole('button', { name: '返回文档目录' }));
  const note = await screen.findByRole('button', { name: '灯塔.md' });
  expect(document.activeElement).toBe(note);
});

it.each([false, true])(
  'retries a lost creation response with an edited draft: %s',
  async (edited) => {
    const id = '019b01d3-1000-7000-8000-000000000001';
    const entry = { title: '巡灯', context: '日落前', procedure: '检查灯芯' };
    const writes: unknown[] = [];
    vi.mocked(apiCommand).mockImplementation(async (_path, request) => {
      const input = request as { action?: string; view?: string; id?: string };
      if (input.view === 'graph')
        return { view: 'graph', nodes: 0, edges: 0, node_types: {}, relations: {} };
      if (input.action === 'list' || input.action === 'skills') return { items: [], next: null };
      if (input.action === 'create') {
        writes.push(request);
        if (writes.length === 1) throw new Error('response lost');
        return { id };
      }
      if (input.action === 'detail' && input.id === id) return { id, ...entry };
      throw new Error('unexpected request');
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryLibraryBrowser
          access={fullAccess}
          installationId="sample"
          identity="owner"
          onSettings={vi.fn()}
        />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: '经验' }));
    fireEvent.click(await screen.findByRole('button', { name: '记录经验' }));
    const title = screen.getByLabelText('经验名称');
    fireEvent.change(title, { target: { value: entry.title } });
    fireEvent.change(screen.getByLabelText('适用场景'), { target: { value: entry.context } });
    fireEvent.change(screen.getByLabelText('操作步骤'), { target: { value: entry.procedure } });
    const form = title.closest('form')!;
    fireEvent.submit(form);
    await screen.findByText('操作未完成，请重试');
    if (edited) fireEvent.change(title, { target: { value: '复查巡灯' } });
    fireEvent.submit(form);
    await screen.findByRole('heading', { name: entry.title });
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual({
      action: 'create',
      experience: entry,
      idempotencyKey: expect.any(String)
    });
    const firstKey = (writes[0] as { idempotencyKey: string }).idempotencyKey;
    expect(writes[1]).toEqual({
      action: 'create',
      experience: { ...entry, title: edited ? '复查巡灯' : entry.title },
      idempotencyKey: edited ? expect.not.stringMatching(firstKey) : firstKey
    });
  }
);

it('opens the available experience list without requesting a missing graph or offering writes', async () => {
  vi.mocked(apiCommand).mockClear().mockResolvedValue({ items: [], next: null });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryLibraryBrowser
        installationId="limited"
        identity="owner"
        onSettings={vi.fn()}
        access={{ sections: ['experiences'], createExperience: false, saveSkill: false }}
      />
    </QueryClientProvider>
  );
  await screen.findByText('暂无经验记录');
  expect(screen.getAllByRole('tab')).toHaveLength(1);
  expect(screen.getByRole('tab', { name: '经验' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('button', { name: '记录经验' })).toBeNull();
  expect(vi.mocked(apiCommand).mock.calls.map(([, payload]) => payload)).toEqual([
    { action: 'list' }
  ]);
});

it('opens a linked section directly and sends tab navigation to the router', async () => {
  const navigate = vi.fn();
  vi.mocked(apiCommand).mockResolvedValue({ view: 'documents', items: [] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryLibraryBrowser
        access={fullAccess}
        installationId="linked"
        identity="owner"
        requestedView="passages"
        onViewChange={navigate}
        onSettings={vi.fn()}
      />
    </QueryClientProvider>
  );
  expect(screen.getByRole('tab', { name: '文档', selected: true })).toBeTruthy();
  expect(apiCommand).toHaveBeenCalledWith(
    expect.stringContaining('/linked/library-content'),
    { view: 'documents' },
    expect.any(Object)
  );
  fireEvent.click(screen.getByRole('tab', { name: '记忆' }));
  expect(navigate).toHaveBeenCalledWith('memories');
});
