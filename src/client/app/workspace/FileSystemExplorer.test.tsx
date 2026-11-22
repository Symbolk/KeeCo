import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileSystemExplorer } from './FileSystemExplorer';
afterEach(cleanup);
const items = [
  { id: 'folder', name: '项目', folder: true },
  { id: 'file', name: '笔记.md' }
];
describe('shared filesystem interactions', () => {
  it('selects without opening and opens on double click or Enter', () => {
    const open = vi.fn();
    render(<FileSystemExplorer label="会话产物" items={items} onOpen={open} />);
    const file = screen.getByRole('button', { name: '笔记.md' });
    fireEvent.click(file);
    expect(open).not.toHaveBeenCalled();
    expect(file.getAttribute('aria-pressed')).toBe('true');
    fireEvent.doubleClick(file);
    expect(open).toHaveBeenCalledWith(items[1]);
    fireEvent.keyDown(file, { key: 'Enter' });
    expect(open).toHaveBeenCalledTimes(2);
  });
  it('leaves Space on the row action button to its native menu behavior', () => {
    const preview = vi.fn();
    render(
      <FileSystemExplorer label="文件" items={[items[1]!]} onOpen={vi.fn()} onPreview={preview} />
    );
    const file = screen.getByRole('button', { name: '笔记.md' });
    fireEvent.click(file);
    const menu = screen.getByRole('button', { name: '更多操作' });
    expect(fireEvent.keyDown(menu, { key: ' ' })).toBe(true);
    expect(preview).not.toHaveBeenCalled();
    fireEvent.keyDown(file, { key: ' ' });
    expect(preview).toHaveBeenCalledWith(items[1]);
  });
  it('offers blank-space actions and switches layout in the context menu', async () => {
    const refresh = vi.fn();
    render(
      <FileSystemExplorer
        label="会话产物"
        items={items}
        onOpen={vi.fn()}
        onRefresh={refresh}
        onOperation={vi.fn()}
      />
    );
    fireEvent.contextMenu(screen.getByLabelText('会话产物文件区域'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '刷新' }));
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    expect(screen.getByRole('list', { name: '文件列表' }).getAttribute('data-layout')).toBe('list');
  });
  it('keeps the copy source across directory changes, then pastes through the adapter', async () => {
    const operate = vi.fn().mockResolvedValue(undefined);
    const props = { label: '文件', items, onOpen: vi.fn(), onOperation: operate };
    const view = render(<FileSystemExplorer {...props} />);
    fireEvent.click(screen.getByRole('button', { name: '笔记.md' }));
    fireEvent.keyDown(screen.getByLabelText('文件文件区域'), { key: 'c', ctrlKey: true });
    view.rerender(
      <FileSystemExplorer {...props} path={[{ id: 'folder', name: '项目' }]} items={[]} />
    );
    fireEvent.keyDown(screen.getByLabelText('文件文件区域'), { key: 'v', ctrlKey: true });
    await waitFor(() => expect(operate).toHaveBeenCalledWith({ action: 'copy', item: items[1] }));
  });
  it('does not delete until confirmed and supports selecting several files', async () => {
    const operate = vi.fn().mockResolvedValue(undefined);
    render(
      <FileSystemExplorer label="文件" items={items} onOpen={vi.fn()} onOperation={operate} />
    );
    fireEvent.keyDown(screen.getByLabelText('文件文件区域'), { key: 'a', metaKey: true });
    fireEvent.keyDown(screen.getByLabelText('文件文件区域'), { key: 'Delete' });
    expect(operate).not.toHaveBeenCalled();
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /删\s*除/ })
    );
    await waitFor(() => expect(operate).toHaveBeenCalledTimes(2));
    expect(operate.mock.calls[0]![0]).toMatchObject({ action: 'delete', item: items[0] });
  });
  it('keeps a pinned delivery preview-only even in a directory with writable files', async () => {
    const operate = vi.fn();
    render(
      <FileSystemExplorer
        label="产物"
        items={[...items, { id: 'result', name: '交付报告.pdf', previewOnly: true }]}
        onOpen={vi.fn()}
        onOperation={operate}
        onDownload={vi.fn()}
      />
    );
    const delivery = screen.getByRole('button', { name: '交付报告.pdf' });
    fireEvent.click(delivery);
    fireEvent.keyDown(delivery, { key: 'Delete' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.contextMenu(delivery);
    expect(
      (await screen.findByRole('menuitem', { name: '重命名' })).getAttribute('aria-disabled')
    ).toBe('true');
    expect(screen.queryByRole('menuitem', { name: '下载' })).toBeNull();
    expect(operate).not.toHaveBeenCalled();
  });
  it('omits unsupported writes for a read-only catalog', async () => {
    render(<FileSystemExplorer label="产物" items={items} onOpen={vi.fn()} />);
    fireEvent.contextMenu(screen.getByLabelText('产物文件区域'));
    await screen.findByRole('menuitem', { name: '打开' });
    expect(screen.queryByRole('menuitem', { name: '新建文件夹' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '删除' })).toBeNull();
  });
  it('omits the repeated root heading and count in a workspace while keeping folder navigation', () => {
    const props = { compact: true, label: '会话产物', items, onOpen: vi.fn(), onNavigate: vi.fn() };
    const view = render(<FileSystemExplorer {...props} />);
    expect(screen.queryByRole('navigation', { name: '文件夹路径' })).toBeNull();
    expect(screen.queryByText('2 个项目')).toBeNull();
    view.rerender(<FileSystemExplorer {...props} path={[{ id: 'folder', name: '项目' }]} />);
    fireEvent.click(screen.getByRole('button', { name: '会话产物' }));
    expect(props.onNavigate).toHaveBeenCalledWith('');
  });
});

it('uses the same selection and quick-preview keys in the full and compact browser', () => {
  const open = vi.fn(),
    preview = vi.fn();
  const view = render(
    <FileSystemExplorer label="文件" browse items={items} onOpen={open} onPreview={preview} />
  );
  const file = screen.getByRole('button', { name: '笔记.md' });
  fireEvent.click(file);
  expect(open).toHaveBeenCalledWith(items[1]);
  fireEvent.keyDown(file, { key: ' ' });
  expect(preview).toHaveBeenCalledWith(items[1]);
  view.rerender(
    <FileSystemExplorer label="文件" compact items={items} onOpen={open} onPreview={preview} />
  );
  fireEvent.click(screen.getByRole('button', { name: '查找当前列表' }));
  fireEvent.change(screen.getByRole('textbox', { name: '查找当前列表' }), {
    target: { value: '笔记' }
  });
  expect(screen.queryByRole('button', { name: '项目' })).toBeNull();
  fireEvent.doubleClick(screen.getByRole('button', { name: '笔记.md' }));
  expect(open).toHaveBeenCalledWith(items[1]);
});

it('does not replay completed items after a partial batch failure', async () => {
  const operate = vi
    .fn()
    .mockResolvedValueOnce(true)
    .mockRejectedValueOnce(new Error('locked'))
    .mockResolvedValue(true);
  render(<FileSystemExplorer label="文件" items={items} onOpen={vi.fn()} onOperation={operate} />);
  const area = screen.getByLabelText('文件文件区域');
  fireEvent.keyDown(area, { key: 'a', ctrlKey: true });
  fireEvent.keyDown(area, { key: 'Delete' });
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: /删除/ }));
  await screen.findAllByText(/已完成 1 项/);
  fireEvent.click(dialog.getByRole('button', { name: /删除/ }));
  await waitFor(() => expect(operate).toHaveBeenCalledTimes(3));
  expect(operate.mock.calls[2]![0].item.id).toBe('file');
});

it('selects rows through checkboxes without opening them and supports selecting the current list', () => {
  const open = vi.fn();
  render(
    <FileSystemExplorer
      label="文件"
      items={items}
      layout="list"
      onOpen={open}
      onOperation={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole('checkbox', { name: '选择 笔记.md' }));
  expect(screen.getByRole('checkbox', { name: '全选' })).toHaveProperty('indeterminate', true);
  fireEvent.click(screen.getByRole('checkbox', { name: '全选' }));
  expect(screen.getByRole('checkbox', { name: '选择 项目' })).toHaveProperty('checked', true);
  expect(open).not.toHaveBeenCalled();
  const name = within(screen.getByRole('button', { name: '笔记.md' })).getByText('笔记.md');
  fireEvent.click(name, { detail: 1 });
  fireEvent.click(name, { detail: 2 });
  fireEvent.doubleClick(name);
  expect(open).toHaveBeenCalledTimes(1);
});
