import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeOutlineEditor } from './OfficeOutlineEditor';
import type { OfficeGeneration } from './officeGeneration';
import type { OfficeSession } from './useOfficeSession';

afterEach(cleanup);
const generation: OfficeGeneration = {
  id: 'outline',
  title: '报告',
  format: 'docx',
  status: 'generating',
  completedPages: 1,
  pages: [
    { title: '概览', purpose: '已完成内容', status: 'completed', blockId: 'p1' },
    { title: '分析', purpose: '待调整的内容', status: 'pending' },
    { title: '结论', purpose: '第三部分', status: 'pending' }
  ]
};
const session = (run: ReturnType<typeof vi.fn>) =>
  ({ run, capabilities: {}, document: { result: { inspect: {} } } }) as unknown as OfficeSession;

it.each(['pptx', 'docx', 'xlsx'] as const)(
  'saves only changed outline fields for %s and keeps completed content out of the request',
  async (format) => {
    const run = vi.fn(async () => true),
      close = vi.fn();
    render(
      <OfficeOutlineEditor
        session={session(run)}
        generation={{ ...generation, format }}
        onClose={close}
      />
    );
    fireEvent.change(screen.getByRole('textbox', { name: '大纲第 2 页目标' }), {
      target: { value: '使用人工修订后的目标' }
    });
    fireEvent.click(screen.getByRole('button', { name: '保存大纲' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledWith('updateoutline', {
      outline: {
        pages: [{ pageIndex: 2, purpose: '使用人工修订后的目标' }],
        appendPages: [],
        removePages: []
      }
    });
    expect(JSON.stringify(run.mock.calls)).not.toContain('commands');
  }
);

it('reorders pending instructions, removes pending pages and adds a new page without restarting generation', async () => {
  const run = vi.fn(async () => true);
  render(<OfficeOutlineEditor session={session(run)} generation={generation} onClose={() => {}} />);
  expect(screen.queryByRole('button', { name: '移除大纲第 1 页' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '下移大纲第 2 页' }));
  expect((screen.getByRole('textbox', { name: '大纲第 2 页主题' }) as HTMLInputElement).value).toBe(
    '结论'
  );
  fireEvent.click(screen.getByRole('button', { name: '移除大纲第 3 页' }));
  fireEvent.click(await screen.findByRole('button', {name: '确认'}));
  fireEvent.click(screen.getByRole('button', { name: '增加内容页' }));
  fireEvent.change(screen.getByRole('textbox', { name: '大纲第 3 页主题' }), {
    target: { value: '行动' }
  });
  fireEvent.change(screen.getByRole('textbox', { name: '大纲第 3 页目标' }), {
    target: { value: '确定下一步' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存大纲' }));
  await waitFor(() => expect(run).toHaveBeenCalledOnce());
  expect(run).toHaveBeenCalledWith('updateoutline', {
    outline: {
      pages: [{ pageIndex: 2, title: '结论', purpose: '第三部分' }],
      removePages: [3],
      appendPages: [{ title: '行动', purpose: '确定下一步' }]
    }
  });
});

it('retains edited outline fields after a failed save', async () => {
  const run = vi.fn(async () => false),
    close = vi.fn();
  render(<OfficeOutlineEditor session={session(run)} generation={generation} onClose={close} />);
  fireEvent.change(screen.getByRole('textbox', { name: '大纲第 2 页主题' }), {
    target: { value: '继续保留的主题' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存大纲' }));
  await screen.findByRole('alert');
  expect(close).not.toHaveBeenCalled();
  expect((screen.getByRole('textbox', { name: '大纲第 2 页主题' }) as HTMLInputElement).value).toBe(
    '继续保留的主题'
  );
});
