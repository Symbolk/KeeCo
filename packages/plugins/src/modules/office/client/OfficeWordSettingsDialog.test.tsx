import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { selectOption } from '@keeco/shared/test/selectOption';
import { OfficeWordSettingsDialog } from './OfficeWordSettingsDialog';
import type { OfficeSession } from './useOfficeSession';

afterEach(cleanup);

it('keeps font drafts across categories, makes exclusive effects exclusive, and cancels without applying', () => {
  const onClose = vi.fn();
  render(
    <OfficeWordSettingsDialog
      kind="font"
      format={{ bold: true, fontSizePt: 18 }}
      onClose={onClose}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '字体' });
  fireEvent.click(within(dialog).getByRole('checkbox', { name: '上标' }));
  fireEvent.click(within(dialog).getByRole('checkbox', { name: '下标' }));
  expect((within(dialog).getByRole('checkbox', { name: '上标' }) as HTMLInputElement).checked).toBe(
    false
  );
  fireEvent.click(within(dialog).getByText('高级', { exact: true }));
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: '缩放' }), {
    target: { value: '120' }
  });
  fireEvent.click(within(dialog).getByRole('radio', { name: '字体' }));
  expect((within(dialog).getByRole('checkbox', { name: '下标' }) as HTMLInputElement).checked).toBe(
    true
  );
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: '确定' });
  expect(confirm.disabled).toBe(true);
  expect(confirm.classList.contains('ant-btn-variant-text')).toBe(true);
  expect(within(dialog).getByText('仅预览设置，暂不应用到文档')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('shows the three observed paragraph categories and does not offer a working apply action', () => {
  const close = vi.fn();
  render(
    <OfficeWordSettingsDialog
      kind="paragraph"
      format={{ align: 'center', lineSpacingPercent: 150 }}
      onClose={close}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '段落' });
  expect(within(dialog).getByRole('spinbutton', { name: '设置值' }).getAttribute('value')).toBe(
    '1.5'
  );
  fireEvent.click(within(dialog).getByText('换行和分页', { exact: true }));
  expect(within(dialog).getAllByRole('checkbox')).toHaveLength(4);
  fireEvent.click(within(dialog).getByRole('checkbox', { name: '段前分页' }));
  fireEvent.click(within(dialog).getByText('中文版式', { exact: true }));
  expect(within(dialog).getByRole('combobox', { name: '文本对齐方式' })).toBeTruthy();
  fireEvent.click(within(dialog).getByText('换行和分页', { exact: true }));
  expect(
    (within(dialog).getByRole('checkbox', { name: '段前分页' }) as HTMLInputElement).checked
  ).toBe(true);
  expect(
    (within(dialog).getByRole('button', { name: '制表位' }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect((within(dialog).getByRole('button', { name: '确定' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  const closeIcon = within(dialog).getByRole('button', { name: 'Close' });
  expect(closeIcon.classList.contains('ant-modal-close')).toBe(true);
  expect(closeIcon.classList.contains('ant-btn-variant-outlined')).toBe(false);
  fireEvent.click(closeIcon);
  expect(close).toHaveBeenCalledOnce();
});

function wiredSession(run = vi.fn()) {
  return { run } as unknown as OfficeSession;
}

it('writes an East Asian toggle back when a session is wired', () => {
  const run = vi.fn();
  render(
    <OfficeWordSettingsDialog
      kind="paragraph"
      format={{}}
      session={wiredSession(run)}
      blockId="p1"
      locked={false}
      onClose={vi.fn()}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '段落' });
  fireEvent.click(within(dialog).getByText('中文版式', { exact: true }));
  // No explicit switch means the OOXML default (on) is shown; toggling writes false.
  const kinsoku = within(dialog).getByRole('checkbox', {
    name: '按中文习惯控制首尾字符'
  }) as HTMLInputElement;
  expect(kinsoku.checked).toBe(true);
  fireEvent.click(kinsoku);
  expect(run).toHaveBeenCalledWith('transact', {
    commands: [{ type: 'setParagraphStyle', blockId: 'p1', kinsoku: false }]
  });
});

it('writes the chosen text alignment from the East Asian tab', async () => {
  const run = vi.fn();
  render(
    <OfficeWordSettingsDialog
      kind="paragraph"
      format={{ textAlignment: 'center' }}
      session={wiredSession(run)}
      blockId="p1"
      locked={false}
      onClose={vi.fn()}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '段落' });
  fireEvent.click(within(dialog).getByText('中文版式', { exact: true }));
  await selectOption(within(dialog).getByRole('combobox', { name: '文本对齐方式' }), '顶端');
  expect(run).toHaveBeenCalledWith('transact', {
    commands: [{ type: 'setParagraphStyle', blockId: 'p1', textAlignment: 'top' }]
  });
});

it('disables the East Asian controls when locked and opens the tab-stops dialog through the footer', () => {
  const onOpenTabs = vi.fn();
  render(
    <OfficeWordSettingsDialog
      kind="paragraph"
      format={{}}
      session={wiredSession()}
      blockId="p1"
      locked={false}
      onOpenTabs={onOpenTabs}
      onClose={vi.fn()}
    />
  );
  const dialog = screen.getByRole('dialog', { name: '段落' });
  fireEvent.click(within(dialog).getByRole('button', { name: '制表位' }));
  expect(onOpenTabs).toHaveBeenCalled();

  cleanup();
  render(
    <OfficeWordSettingsDialog
      kind="paragraph"
      format={{}}
      session={wiredSession()}
      blockId="p1"
      locked
      onOpenTabs={onOpenTabs}
      onClose={vi.fn()}
    />
  );
  const locked = screen.getByRole('dialog', { name: '段落' });
  expect(
    (within(locked).getByRole('button', { name: '制表位' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(within(locked).getByText('中文版式', { exact: true }));
  expect(
    (within(locked).getByRole('checkbox', { name: '按中文习惯控制首尾字符' }) as HTMLInputElement)
      .disabled
  ).toBe(true);
});
