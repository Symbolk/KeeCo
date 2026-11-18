import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { i18n } from '@keeco/shared/i18n';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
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

async function replaceTime(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  text: string
) {
  await user.click(input);
  await user.keyboard('{Control>}a{/Control}');
  await user.paste(text);
  await user.tab();
}

it.each([
  ['2026-11-17 18:00', '2026-11-17T18:00:00'],
  ['2026-11-17 18:00:27', '2026-11-17T18:00:27']
])('commits typed wall time %s without changing its precision', async (text, expected) => {
  const user = userEvent.setup(),
    changed = vi.fn();
  render(<DateTimePicker aria-label="时间" value="" onChange={changed} />);
  await replaceTime(user, screen.getByRole('textbox', { name: '时间' }), text);
  await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expected));
});

it.each([
  ['2026-11-20 18:01', '2026-11-20T18:01:00'],
  ['2026-11-20 18:00:27', '2026-11-20T18:00:27']
])('commits keyboard editing of an existing time to %s', async (text, expected) => {
  const user = userEvent.setup();
  const changed = vi.fn();
  function ControlledDraft() {
    const [value, setValue] = useState('2026-11-20T18:00:00');
    const [, setValidity] = useState({ valid: true });
    return (
      <DateTimePicker
        aria-label="时间"
        value={value}
        onValidityChange={(valid) => setValidity({ valid })}
        onChange={(next) => {
          changed(next);
          setValue(next);
        }}
      />
    );
  }
  render(<ControlledDraft />);
  const input = screen.getByRole('textbox', { name: '时间' });
  await user.click(input);
  await user.keyboard('{Control>}a{/Control}');
  await user.keyboard(text);
  await user.tab();
  await waitFor(() => expect(changed).toHaveBeenLastCalledWith(expected));
});

it('keeps invalid text visible and reports validity without replacing the committed value', async () => {
  const user = userEvent.setup(),
    changed = vi.fn(),
    validity = vi.fn();
  render(
    <DateTimePicker
      aria-label="时间"
      value="2026-11-17T18:00:27"
      onChange={changed}
      onValidityChange={validity}
    />
  );
  const input = screen.getByRole('textbox', { name: '时间' }) as HTMLInputElement;
  await replaceTime(user, input, '2026-02-30 18:00');
  expect(input.value).toBe('2026-02-30 18:00');
  expect(validity).toHaveBeenLastCalledWith(false);
  expect(changed).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toContain('YYYY-MM-DD HH:mm');
  await replaceTime(user, input, '2026-11-18 09:15');
  await waitFor(() => expect(changed).toHaveBeenLastCalledWith('2026-11-18T09:15:00'));
  expect(validity).toHaveBeenLastCalledWith(true);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps an invalid optional date from submitting a previous valid value', async () => {
  const user = userEvent.setup(),
    saved = vi.fn();
  function OptionalDateForm() {
    const [value, setValue] = useState('2026-11-17T18:00:27');
    const [valid, setValid] = useState(true);
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) saved(value);
        }}
      >
        <DateTimePicker
          aria-label="可选时间"
          value={value}
          onChange={setValue}
          onValidityChange={setValid}
        />
        <button type="submit">保存</button>
      </form>
    );
  }
  render(<OptionalDateForm />);
  await replaceTime(user, screen.getByRole('textbox', { name: '可选时间' }), 'not a date');
  await user.click(screen.getByRole('button', { name: '保存' }));
  expect(saved).not.toHaveBeenCalled();
});

it('keeps date-only editing on its date-only contract', async () => {
  const user = userEvent.setup(),
    changed = vi.fn();
  render(<DateTimePicker aria-label="日期" dateOnly value="" onChange={changed} />);
  await replaceTime(user, screen.getByRole('textbox', { name: '日期' }), '2026-11-18');
  await waitFor(() => expect(changed).toHaveBeenLastCalledWith('2026-11-18'));
});

it('localizes an invalid draft without clearing it', async () => {
  const user = userEvent.setup();
  try {
    render(<DateTimePicker aria-label="时间" value="" onChange={() => {}} />);
    const input = screen.getByRole('textbox', { name: '时间' }) as HTMLInputElement;
    await replaceTime(user, input, 'invalid draft');
    await act(() => i18n.changeLanguage('en-US'));
    expect(screen.getByRole('alert').textContent).toContain('Enter a valid date and time');
    expect(input.value).toBe('invalid draft');
  } finally {
    await act(() => i18n.changeLanguage('zh-CN'));
  }
});

it('resets validity when the owner replaces a draft with a valid value', async () => {
  const user = userEvent.setup(),
    validity = vi.fn();
  const props = { 'aria-label': '时间', onChange: () => {}, onValidityChange: validity };
  const { rerender } = render(<DateTimePicker {...props} value="2026-11-17T18:00:27" />);
  await replaceTime(user, screen.getByRole('textbox', { name: '时间' }), 'invalid draft');
  expect(validity).toHaveBeenLastCalledWith(false);
  rerender(<DateTimePicker {...props} value="2026-11-18T09:15:27" />);
  await waitFor(() => expect(validity).toHaveBeenLastCalledWith(true));
  expect(screen.queryByRole('alert')).toBeNull();
});
