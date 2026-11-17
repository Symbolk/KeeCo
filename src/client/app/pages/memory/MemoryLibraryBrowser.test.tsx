import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MemoryLibraryBrowser } from '@keeco/plugins/builtin/memory/client/MemoryLibraryBrowser';
import { apiCommand } from '@keeco/shared/api/client';

vi.mock('@keeco/shared/api/client', () => ({ apiCommand: vi.fn() }));

it('scopes a passage search to the selected note, keeps the query on failure and renders source text after retry', async () => {
  vi.mocked(apiCommand).mockImplementation(async (_path, request) => {
    const input = request as { view: string };
    if (input.view === 'graph')
      return { view: 'graph', nodes: 0, edges: 0, node_types: {}, relations: {} };
    if (input.view === 'documents')
      return { view: 'documents', items: [{ path: 'notes/灯塔.md', size: 360 }] };
    throw new Error('retriever unavailable');
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryLibraryBrowser installationId="sample" identity="owner" onSettings={vi.fn()} />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('tab', { name: '文档' }));
  fireEvent.click(await screen.findByRole('button', { name: '灯塔.md' }));
  const input = screen.getByRole('textbox', { name: '搜索文档片段' });
  fireEvent.change(input, { target: { value: '航海日志' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索' }));
  await screen.findByText('记忆库未能返回内容');
  expect((input as HTMLInputElement).value).toBe('航海日志');
  expect(apiCommand).toHaveBeenLastCalledWith(
    expect.stringContaining('/sample/library-content'),
    { view: 'passages', query: '航海日志', source: 'notes/灯塔.md' },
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
