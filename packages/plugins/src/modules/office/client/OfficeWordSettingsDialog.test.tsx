import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OfficeWordSettingsDialog } from './OfficeWordSettingsDialog';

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
