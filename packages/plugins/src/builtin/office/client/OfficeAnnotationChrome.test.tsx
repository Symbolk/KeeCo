import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { OfficeModificationAnnotation, OfficeSelection } from '@keeco/shared/api/types/office';
import { OfficeAnnotationChrome } from './OfficeAnnotationChrome';

const target: OfficeSelection = {
  documentId: 'sheet',
  version: 1,
  digest: 'revision-1',
  format: 'xlsx',
  name: '台账.xlsx',
  sheetId: 's1',
  cell: 'A1',
  label: '明细 · A1'
};
const note = (
  selection = target,
  text = '核对本月金额',
  id = 'note'
): OfficeModificationAnnotation => ({
  id,
  selection,
  text,
  status: 'open',
  createdAt: 't',
  updatedAt: 't'
});
const open = async (label = target.label) => {
  fireEvent.click(screen.getByRole('button', { name: `给 ${label} 添加批注` }));
  return screen.findByRole('region', { name: '文档批注' });
};
const input = (panel: HTMLElement, value: string) => {
  fireEvent.change(within(panel).getByRole('textbox', { name: '批注内容' }), { target: { value } });
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('retains an incidental close draft, saves with the keyboard, and never sends implicitly', async () => {
  const add = vi.fn((selection, text) => note(selection, text));
  const reference = vi.fn();
  render(<OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />);
  let panel = await open();
  input(panel, '  保留金额，缩短说明  ');
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('region', { name: '文档批注' })).toBeNull());
  panel = await open();
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe(
    '  保留金额，缩短说明  '
  );
  fireEvent.keyDown(within(panel).getByRole('textbox'), {
    key: 'Enter',
    ctrlKey: true,
    isComposing: true
  });
  expect(add).not.toHaveBeenCalled();
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Enter', ctrlKey: true });
  expect(add).toHaveBeenCalledWith(target, '保留金额，缩短说明');
  expect(reference).not.toHaveBeenCalled();
  expect(within(panel).getByRole('status').textContent).toContain('批注已保存');
});

it('pins the open target and restores each cell draft without silently retargeting it', async () => {
  const add = vi.fn((selection, text) => note(selection, text));
  const reference = vi.fn();
  const mounted = render(
    <OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />
  );
  let panel = await open();
  input(panel, '只调整 A1');
  const second = { ...target, cell: 'B2', label: '明细 · B2' };
  mounted.rerender(<OfficeAnnotationChrome target={second} onAdd={add} onReference={reference} />);
  expect(within(panel).getByText('明细 · A1')).toBeTruthy();
  expect(within(panel).getByRole('status').textContent).toContain('选中对象已变化');
  fireEvent.click(within(panel).getByRole('button', { name: '添加到对话' }));
  expect(add).not.toHaveBeenCalled();
  fireEvent.click(within(panel).getByRole('button', { name: '关闭批注' }));
  panel = await open(second.label);
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  input(panel, 'B2 的意见');
  fireEvent.click(within(panel).getByRole('button', { name: '关闭批注' }));
  mounted.rerender(<OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />);
  panel = await open();
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe('只调整 A1');
  fireEvent.click(within(panel).getByRole('button', { name: '添加到对话' }));
  expect(reference).toHaveBeenCalledWith(target, [
    expect.objectContaining({ text: '只调整 A1', selection: target })
  ]);
});

it('requires reopening after a revision changes and keeps the draft for explicit review', async () => {
  const add = vi.fn((selection, text) => note(selection, text));
  const mounted = render(<OfficeAnnotationChrome target={target} onAdd={add} />);
  let panel = await open();
  input(panel, '这条批注要保留');
  const updated = { ...target, version: 2, digest: 'revision-2' };
  mounted.rerender(<OfficeAnnotationChrome target={updated} onAdd={add} />);
  expect(within(panel).getByRole('button', { name: '保存批注' }).hasAttribute('disabled')).toBe(
    true
  );
  fireEvent.click(within(panel).getByRole('button', { name: '关闭批注' }));
  panel = await open();
  expect(within(panel).getByRole('status').textContent).toContain('请核对对象');
  fireEvent.click(within(panel).getByRole('button', { name: '保存批注' }));
  expect(add).toHaveBeenCalledWith(updated, '这条批注要保留');
});

it('hands off only current-revision notes and disables a stale-only handoff', async () => {
  const reference = vi.fn();
  const old = note({ ...target, version: 0, digest: 'old' }, '旧版意见', 'old');
  const fresh = note();
  const mounted = render(
    <OfficeAnnotationChrome target={target} annotations={[old]} onReference={reference} />
  );
  fireEvent.click(screen.getByRole('button', { name: '批注 明细 · A1 1 条' }));
  const panel = await screen.findByRole('region', { name: '文档批注' });
  expect(within(panel).getByRole('button', { name: '添加到对话' }).hasAttribute('disabled')).toBe(
    true
  );
  mounted.rerender(
    <OfficeAnnotationChrome target={target} annotations={[old, fresh]} onReference={reference} />
  );
  fireEvent.click(within(panel).getByRole('button', { name: '添加到对话' }));
  expect(reference).toHaveBeenCalledWith(target, [fresh]);
});

it('keeps the text and exposes an actionable failure when saving is rejected', async () => {
  const add = vi.fn(() => undefined);
  const reference = vi.fn();
  render(<OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />);
  const panel = await open();
  input(panel, '失败也不能丢');
  fireEvent.click(within(panel).getByRole('button', { name: '添加到对话' }));
  expect(within(panel).getByRole('alert').textContent).toContain('批注未保存');
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe('失败也不能丢');
  expect(reference).not.toHaveBeenCalled();
});

it('shows a save prerequisite while allowing draft typing and blocks every mutation', async () => {
  const add = vi.fn();
  const update = vi.fn();
  const rebind = vi.fn();
  const reference = vi.fn();
  const mounted = render(
    <OfficeAnnotationChrome
      target={target}
      locked
      blockedReason="请先保存文档。"
      onAdd={add}
      onReference={reference}
    />
  );
  const panel = await open();
  input(panel, '等待保存的意见');
  expect(within(panel).getByRole('status').textContent).toBe('请先保存文档。');
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Enter', metaKey: true });
  expect(add).not.toHaveBeenCalled();
  fireEvent.click(within(panel).getByRole('button', { name: '取消' }));
  mounted.rerender(
    <OfficeAnnotationChrome
      target={target}
      locked
      annotations={[note(), note({ ...target, version: 0 }, '旧意见', 'old')]}
      onUpdate={update}
      onRebind={rebind}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '批注 明细 · A1 2 条' }));
  const list = await screen.findByRole('region', { name: '文档批注' });
  expect(
    within(list).getByRole('button', { name: '编辑批注：核对本月金额' }).hasAttribute('disabled')
  ).toBe(true);
  fireEvent.click(within(list).getByRole('button', { name: '重新关联' }));
  expect(rebind).not.toHaveBeenCalled();
});

it('explicit cancel discards a draft whereas closing preserves it', async () => {
  render(<OfficeAnnotationChrome target={target} onAdd={() => note()} />);
  let panel = await open();
  input(panel, '不要保存');
  fireEvent.click(within(panel).getByRole('button', { name: '取消' }));
  panel = await open();
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
});

it('stages a modification idea with Enter while leaving Shift+Enter and composition untouched', async () => {
  const add = vi.fn((selection, text) => note(selection, text));
  const reference = vi.fn();
  render(<OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />);
  const panel = await open();
  input(panel, '缩短说明');
  const textbox = within(panel).getByRole('textbox');
  fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true });
  fireEvent.keyDown(textbox, { key: 'Enter', isComposing: true });
  expect(reference).not.toHaveBeenCalled();
  fireEvent.keyDown(textbox, { key: 'Enter' });
  expect(reference).toHaveBeenCalledWith(target, [expect.objectContaining({ text: '缩短说明' })]);
});
it('can quote the selected object without creating an empty annotation', async () => {
  const add = vi.fn();
  const reference = vi.fn();
  render(<OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />);
  const panel = await open();
  fireEvent.click(within(panel).getByRole('button', { name: '仅引用选区' }));
  expect(reference).toHaveBeenCalledWith(target, []);
  expect(add).not.toHaveBeenCalled();
});

it.each(['取消', '保存批注', '关闭批注'])(
  'leaves Enter on %s to that button instead of submitting the composer',
  async (name) => {
    const add = vi.fn((selection, text) => note(selection, text));
    const reference = vi.fn();
    render(<OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />);
    const panel = await open();
    input(panel, '保留为本地批注');
    const button = within(panel).getByRole('button', { name });
    button.focus();
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
    expect(add).not.toHaveBeenCalled();
    expect(reference).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(reference).not.toHaveBeenCalled();
    expect(add).toHaveBeenCalledTimes(name === '保存批注' ? 1 : 0);
  }
);

it.each(['quote', 'compose', 'existing'] as const)(
  'hands focus to the conversation when referencing from %s',
  async (mode) => {
    render(
      <>
        <textarea aria-label="对话输入" />
        <button>原文</button>
        <OfficeAnnotationChrome
          target={target}
          annotations={mode === 'existing' ? [note()] : []}
          onAdd={(selection, text) => note(selection, text)}
          onReference={() => screen.getByRole('textbox', { name: '对话输入' }).focus()}
        />
      </>
    );
    screen.getByRole('button', { name: '原文' }).focus();
    if (mode === 'existing')
      fireEvent.click(screen.getByRole('button', { name: `批注 ${target.label} 1 条` }));
    else await open();
    const panel = await screen.findByRole('region', { name: '文档批注' });
    if (mode === 'compose') input(panel, '简化这段话');
    fireEvent.click(
      within(panel).getByRole('button', { name: mode === 'quote' ? '仅引用选区' : '添加到对话' })
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: '文档批注' })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '对话输入' }));
  }
);

it('saves one multi-paragraph note, prevents duplicate requests and references the exact group', async () => {
  const ranges: OfficeSelection[] = ['第一段😀', '第二段'].map((label, index) => ({
    ...target,
    format: 'docx',
    sheetId: undefined,
    cell: undefined,
    blockId: `p${index}`,
    startCharacter: index ? 0 : 2,
    endCharacter: index ? 3 : 6,
    label
  }));
  let finish!: (value: OfficeModificationAnnotation) => void;
  const add = vi.fn(
    () =>
      new Promise<OfficeModificationAnnotation>((resolve) => {
        finish = resolve;
      })
  );
  const reference = vi.fn();
  render(
    <OfficeAnnotationChrome
      target={ranges[0]}
      targets={ranges}
      onAdd={add}
      onReferenceSelections={reference}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '给所选 2 段添加批注' }));
  const panel = await screen.findByRole('region', { name: '文档批注' });
  input(panel, '统一精简这两段');
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Enter' });
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Enter' });
  expect(add).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledWith(ranges[0], '统一精简这两段', ranges);
  expect(reference).not.toHaveBeenCalled();
  const saved = { ...note(ranges[0], '统一精简这两段'), selections: ranges };
  finish(saved);
  await waitFor(() => expect(reference).toHaveBeenCalledWith(ranges, [saved]));
});

it('keeps an asynchronous save failure editable for retry', async () => {
  const add = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(note());
  render(<OfficeAnnotationChrome target={target} onAdd={add} />);
  const panel = await open();
  input(panel, '保留这条意见');
  fireEvent.click(within(panel).getByRole('button', { name: '保存批注' }));
  await within(panel).findByRole('alert');
  expect((within(panel).getByRole('textbox') as HTMLTextAreaElement).value).toBe('保留这条意见');
  fireEvent.click(within(panel).getByRole('button', { name: '保存批注' }));
  await waitFor(() =>
    expect(within(panel).getByRole('status').textContent).toContain('批注已保存')
  );
});

it('does not reference a delayed save after its document revision changes', async () => {
  let finish!: (value: OfficeModificationAnnotation) => void;
  const add = vi.fn(
    () =>
      new Promise<OfficeModificationAnnotation>((resolve) => {
        finish = resolve;
      })
  );
  const reference = vi.fn();
  const mounted = render(
    <OfficeAnnotationChrome target={target} onAdd={add} onReference={reference} />
  );
  const panel = await open();
  input(panel, '保存期间文档变化');
  fireEvent.keyDown(within(panel).getByRole('textbox'), { key: 'Enter' });
  mounted.rerender(
    <OfficeAnnotationChrome
      target={{ ...target, version: 2, digest: 'new' }}
      onAdd={add}
      onReference={reference}
    />
  );
  finish(note(target, '保存期间文档变化'));
  await waitFor(() =>
    expect(within(panel).getByRole('textbox').hasAttribute('readonly')).toBe(false)
  );
  expect(reference).not.toHaveBeenCalled();
  expect(within(panel).getByRole('status').textContent).toContain('已变化');
});
