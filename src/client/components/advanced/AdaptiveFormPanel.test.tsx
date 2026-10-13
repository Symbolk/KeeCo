import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider, Input } from '../basic';
import { AdaptiveFormPanel } from './AdaptiveFormPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('keeps a phone form and its local draft mounted when the viewport changes', () => {
  let compact = true;
  const listeners = new Set<() => void>();
  vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({
    media,
    matches: compact,
    onchange: null,
    addEventListener: (_event: string, listener: EventListenerOrEventListenerObject) =>
      listeners.add(listener as () => void),
    removeEventListener: (_event: string, listener: EventListenerOrEventListenerObject) =>
      listeners.delete(listener as () => void),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => true
  }));
  function Draft() {
    const [value, setValue] = useState('');
    return (
      <Input
        aria-label="任务要求"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    );
  }
  function Form() {
    const [open, setOpen] = useState(true);
    return (
      <ConfigProvider theme={{ token: { motion: false } }}>
        {open && (
          <AdaptiveFormPanel title="节点配置" onClose={() => setOpen(false)}>
            <Draft />
          </AdaptiveFormPanel>
        )}
      </ConfigProvider>
    );
  }
  render(<Form />);
  expect(screen.getByRole('dialog', { name: '节点配置' })).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '任务要求' }), {
    target: { value: '保存中的草稿' }
  });
  act(() => {
    compact = false;
    listeners.forEach((listener) => listener());
  });
  expect(screen.getByRole('dialog', { name: '节点配置' })).toBeTruthy();
  expect((screen.getByRole('textbox', { name: '任务要求' }) as HTMLInputElement).value).toBe(
    '保存中的草稿'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('textbox')).toBeNull();
});
