import { cleanup, render, screen } from '@testing-library/react';
import { Form } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeConfigSection } from './RuntimeConfigSection';

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: String(query).includes('min-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('RuntimeConfigSection', () => {
  it('does not offer runtime features that have no production trigger producer', () => {
    render(
      <Form initialValues={{ sandbox: false }}>
        <RuntimeConfigSection />
      </Form>
    );

    expect(screen.getByText('沙箱安全运行')).toBeTruthy();
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('会话记忆')).toBeNull();
    expect(screen.queryByText('定时运行')).toBeNull();
    expect(screen.queryByText('IM 渠道')).toBeNull();
  });
});
