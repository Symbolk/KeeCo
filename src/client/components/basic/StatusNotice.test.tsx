import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { StatusNotice } from './StatusNotice';
import { ContentState } from './ContentState';
import { Alert } from './Alert';

afterEach(cleanup);

it('keeps a draft and its focus while a local failure is retried', () => {
  const retry = vi.fn();
  function Example() {
    const [failed, setFailed] = useState(true);
    return (
      <>
        <input aria-label="草稿" defaultValue="继续编辑" />
        {failed && (
          <StatusNotice
            tone="error"
            actions={
              <button
                onClick={() => {
                  retry();
                  setFailed(false);
                }}
              >
                重试
              </button>
            }
          >
            保存失败
          </StatusNotice>
        )}
      </>
    );
  }
  render(<Example />);
  const input = screen.getByRole('textbox') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '尚未保存的内容' } });
  input.focus();
  expect(screen.getByRole('alert').querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input.value).toBe('尚未保存的内容');
  expect(document.activeElement).toBe(input);
});

it('keeps an empty live region without displaying an orphan icon or box', () => {
  const { container, rerender } = render(<StatusNotice role="status">{null}</StatusNotice>);
  expect(screen.getByRole('status').childElementCount).toBe(0);
  expect(container.querySelector('.status-notice--empty')).toBeTruthy();
  rerender(
    <StatusNotice role="status" tone="success">
      已保存
    </StatusNotice>
  );
  expect(screen.getByRole('status').querySelector('svg')).toBeTruthy();
  expect(container.querySelector('.status-notice--empty')).toBeNull();
});

it('distinguishes an empty page from a failure and preserves its real action', () => {
  const { container, rerender } = render(
    <ContentState title="尚未共享会话" actions={<a href="/profile/devices">管理设备</a>} />
  );
  expect(screen.queryByRole('alert')).toBeNull();
  expect(container.querySelector('.content-state-symbol svg')).toBeTruthy();
  expect(screen.getByRole('link').getAttribute('href')).toBe('/profile/devices');
  rerender(<ContentState tone="error" title="读取失败" actions={<button>重试</button>} />);
  expect(screen.getByRole('alert').querySelector('.state-icon--error')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
});

it('gives shared alerts a graphic by default', () => {
  const { container } = render(<Alert type="error" title="保存失败" />);
  expect(container.querySelector('.ant-alert-icon')).toBeTruthy();
});
