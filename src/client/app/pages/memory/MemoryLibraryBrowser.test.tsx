import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MemoryLibraryBrowser } from '@keeco/plugins/memory/client/MemoryLibraryBrowser';
import type { LibraryAccess } from '@keeco/plugins/memory/public';
import { ApiError } from '@keeco/shared/api/errors';
import { apiCommand } from '@keeco/shared/api/client';

vi.mock('@keeco/shared/api/client', () => ({ apiCommand: vi.fn() }));

const fullAccess: LibraryAccess = {
  sections: ['graph', 'memories', 'passages', 'experiences', 'skills'],
  createExperience: true,
  saveSkill: true
};

it.each([false, true])(
  'opens scoped excerpts when the original is unavailable (reader=%s), and retries a scoped search',
  async (reader) => {
    const source = String.raw`notes\灯塔.md`;
    vi.mocked(apiCommand)
      .mockClear()
      .mockImplementation(async (_path, request) => {
        const input = request as { view: string; query?: string };
        if (input.view === 'graph')
          return { view: 'graph', nodes: 0, edges: 0, node_types: {}, relations: {} };
        if (input.view === 'documents')
          return {
            view: 'documents',
            items: [{ path: 'notes/灯塔.md', source, size: 360 }]
          };
        if (input.view === 'passages' && input.query === '灯塔')
          return {
            view: 'passages',
            results: [
              { id: 'preview', text: '## 值守记录\n\n灯塔每天开放。', source: 'notes/灯塔.md' }
            ]
          };
        throw new ApiError(409, 'Conflict', { error: { code: 'document_source_unavailable' } });
      });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryLibraryBrowser
          access={{ ...fullAccess, ...(reader ? { readDocuments: true } : {}) }}
          installationId="sample"
          identity="owner"
          onSettings={vi.fn()}
        />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('tab', { name: '文档' }));
    fireEvent.click(await screen.findByRole('button', { name: '灯塔.md' }));
    await screen.findByRole('heading', { name: '值守记录' });
    expect(screen.getByRole('heading', { name: '索引片段' })).toBeTruthy();
    expect(apiCommand).toHaveBeenLastCalledWith(
      expect.stringContaining('/sample/library-content'),
      { view: 'passages', query: '灯塔', source },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(
      vi
        .mocked(apiCommand)
        .mock.calls.some(([, payload]) => (payload as { view: string }).view === 'document')
    ).toBe(reader);
    const header = within(screen.getByRole('heading', { name: '灯塔.md' }).closest('header')!);
    const input = header.getByRole('textbox', { name: '在这份文档中搜索' });
    fireEvent.change(input, { target: { value: '航海日志' } });
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    await screen.findByText('无法定位这份文档的索引来源');
    expect(screen.queryByRole('button', { name: '连接设置' })).toBeNull();
    expect((input as HTMLInputElement).value).toBe('航海日志');
    expect(apiCommand).toHaveBeenLastCalledWith(
      expect.stringContaining('/sample/library-content'),
      { view: 'passages', query: '航海日志', source },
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
    fireEvent.click(screen.getByRole('button', { name: '返回阅读' }));
    await screen.findByRole('heading', { name: '值守记录' });
    fireEvent.click(header.getByRole('button', { name: '返回文档目录' }));
    const note = await screen.findByRole('button', { name: '灯塔.md' });
    expect(document.activeElement).toBe(note);
  }
);

it('opens Markdown from the authorized document and continues reading the same version', async () => {
  const version = 'sha256:' + 'a'.repeat(64);
  const source = 'notes/手册.md';
  const first =
    '# 使用手册\n\n## 准备\n\n检查设备。\n\n![现场图片](https://example.com/private.png)\n';
  vi.mocked(apiCommand)
    .mockClear()
    .mockImplementation(async (_path, request) => {
      const input = request as { view: string; cursor?: { offset: number; version: string } };
      if (input.view === 'documents')
        return { view: 'documents', items: [{ source, path: source, size: 200 }] };
      if (input.view === 'document')
        return input.cursor
          ? {
              view: 'document',
              text: '\n## 检查完成\n\n记录结果。',
              offset: 100,
              version,
              next: null
            }
          : { view: 'document', text: first, offset: 0, version, next: { offset: 100, version } };
      throw new Error('unexpected request');
    });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryLibraryBrowser
        installationId="sample"
        identity="owner"
        access={{
          ...fullAccess,
          sections: ['passages', 'skills'],
          readDocuments: true,
          searchDocuments: false
        }}
      />
    </QueryClientProvider>
  );
  expect(screen.queryByRole('tab', { name: '技能' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: '手册.md' }));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '手册.md' }));
  expect(await screen.findByRole('heading', { name: '准备' })).toBeTruthy();
  expect(screen.queryByRole('img', { name: '现场图片' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '继续阅读' }));
  expect(await screen.findByRole('heading', { name: '检查完成' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '准备' })).toBeTruthy();
  expect(vi.mocked(apiCommand).mock.calls.map(([, payload]) => payload)).toEqual([
    { view: 'documents' },
    { view: 'document', source },
    { view: 'document', source, cursor: { offset: 100, version } }
  ]);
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
      if (input.action === 'list') return { items: [], next: null };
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
