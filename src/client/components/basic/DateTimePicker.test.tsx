import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { Modal } from './Overlays';
import { DateTimePicker } from './DateTimePicker';

it('lets Escape close the date picker before its parent modal', async () => {
  const cancel = vi.fn(),
    changed = vi.fn(),
    opened = vi.fn();
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <Modal open title="时间" onCancel={cancel} footer={null}>
        <DateTimePicker
          aria-label="开始时间"
          value="2026-11-06T10:15:27"
          onChange={changed}
          onOpenChange={opened}
        />
      </Modal>
    </ConfigProvider>
  );
  const input = screen.getByRole('textbox', { name: '开始时间' });
  expect((input as HTMLInputElement).value).toBe('2026-11-06 10:15:27');
  fireEvent.click(input);
  await waitFor(() => expect(opened).toHaveBeenLastCalledWith(true));
  fireEvent.keyDown(input, { key: 'Escape', keyCode: 27 });
  await waitFor(() => expect(opened).toHaveBeenLastCalledWith(false));
  expect(cancel).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Escape', keyCode: 27 });
  expect(cancel).toHaveBeenCalledTimes(1);
});
