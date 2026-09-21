import { Form } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TableQueryForm } from './DataTable';
import { UnifiedSearchInput } from './UnifiedSearchInput';

describe('UnifiedSearchInput', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }))
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('does not render an inert search button when no search action exists', () => {
    render(<UnifiedSearchInput searchLabel="搜索模型" />);

    expect(screen.queryByRole('button', { name: '搜索模型' })).toBeNull();
  });

  it('does not render an explicitly requested button without a search action', () => {
    render(<UnifiedSearchInput searchLabel="搜索模型" showSearchButton />);

    expect(screen.queryByRole('button', { name: '搜索模型' })).toBeNull();
  });

  it('renders a plain field without an individual search button when requested', () => {
    const onSearch = vi.fn();

    render(
      <UnifiedSearchInput
        showSearchButton={false}
        searchLabel="字段查询"
        value="trace-a"
        onSearch={onSearch}
      />
    );

    expect(screen.queryByRole('button', { name: '字段查询' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', code: 'Enter' });
    expect(onSearch).toHaveBeenCalledWith('trace-a');
  });

  it('keeps the standalone search action when a handler is provided', () => {
    const onSearch = vi.fn();

    render(<UnifiedSearchInput searchLabel="搜索模型" value="qwen" onSearch={onSearch} />);

    fireEvent.click(screen.getByRole('button', { name: '搜索模型' }));
    expect(onSearch).toHaveBeenCalledWith('qwen');
  });

  it('suppresses field-level actions inside the shared table query form', () => {
    function QueryFormFixture() {
      const [form] = Form.useForm<{ keyword?: string }>();
      return (
        <TableQueryForm
          form={form}
          initialValues={{ keyword: '' }}
          onFinish={() => undefined}
          onReset={() => undefined}
        >
          <Form.Item label="关键词" name="keyword">
            <UnifiedSearchInput searchLabel="字段查询" onSearch={() => form.submit()} />
          </Form.Item>
        </TableQueryForm>
      );
    }

    render(<QueryFormFixture />);

    expect(screen.queryByRole('button', { name: '字段查询' })).toBeNull();
    expect(screen.getByRole('button', { name: /查\s*询/ })).toBeTruthy();
  });
});
