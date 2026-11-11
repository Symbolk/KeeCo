import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EntryContextOption } from '@keeco/shared/api';
import { EntryContextControl } from './EntryContextControl';
const mocks = vi.hoisted(() => ({ list: vi.fn(), changed: vi.fn() }));
vi.mock('@keeco/shared/api', () => ({
  getEntryContextOptions: (...args: unknown[]) => mocks.list(...args)
}));
vi.mock('@keeco/plugins/builtin/knowledge/client/api/knowledge', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@keeco/plugins/builtin/knowledge/client/api/knowledge')>();
  return { ...actual, knowledgeBaseCanRetrieve: () => true };
});

vi.mock('@keeco/shared/hooks', () => ({
  useKnowledgeBases: () => ({ data: [], isLoading: false })
}));
vi.mock('@keeco/plugins/builtin/knowledge/client/hooks', () => ({
  useKnowledgeBases: () => ({ data: [], isLoading: false })
}));
afterEach(cleanup);
beforeEach(() => vi.resetAllMocks());
function Control() {
  const [value, setValue] = useState<EntryContextOption[]>([]);
  return (
    <EntryContextControl
      value={value}
      onChange={(next) => {
        setValue(next);
        mocks.changed(next);
      }}
      knowledgeIds={[]}
      onKnowledgeChange={() => {}}
      open
      onOpenChange={() => {}}
    />
  );
}
it('selects an authorized source from the entry', async () => {
  mocks.list.mockResolvedValue({
    items: [
      { kind: 'matter', id: 'm1', title: '温升排查', summary: '工厂问题', canContinue: true }
    ],
    truncated: false
  });
  render(<Control />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalled());
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '事项与会话上下文' }));
  fireEvent.click(await screen.findByText('温升排查'));
  expect(mocks.changed).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: 'm1', kind: 'matter' })
  ]);
});
it('shows a retrieval failure and loads real options on retry', async () => {
  mocks.list
    .mockRejectedValueOnce(new Error('目录不可用'))
    .mockResolvedValue({ items: [], truncated: false });
  render(<Control />);
  await screen.findByText('目录不可用');
  fireEvent.click(await screen.findByRole('button', { name: /重\s*试/ }));
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText('目录不可用')).toBeNull());
});
