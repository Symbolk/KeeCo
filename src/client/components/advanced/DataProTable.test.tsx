import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataProTable } from './DataProTable';

describe('DataProTable', () => {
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
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('applies platform defaults for search, title, and pagination locale', () => {
    render(
      <DataProTable
        rowKey="id"
        listTitle="资源列表"
        total={3}
        search={false}
        columns={[
          { title: '名称', dataIndex: 'name' },
          { title: '状态', dataIndex: 'status', search: false }
        ]}
        dataSource={[
          { id: '1', name: 'alpha', status: 'enabled' },
          { id: '2', name: 'beta', status: 'disabled' },
          { id: '3', name: 'gamma', status: 'enabled' }
        ]}
        pagination={{ current: 1, pageSize: 10, total: 3 }}
      />
    );

    expect(document.querySelector('.data-pro-table')).toBeTruthy();
    expect(document.querySelector('.ant-pro-table')).toBeTruthy();
    expect(screen.getByText('资源列表')).toBeTruthy();
    expect(screen.getByText('共 3 个')).toBeTruthy();
    expect(screen.getByText('alpha')).toBeTruthy();
  });

  it('renders loadError with retry action', () => {
    const onRetry = vi.fn();
    render(
      <DataProTable
        rowKey="id"
        search={false}
        columns={[{ title: '名称', dataIndex: 'name' }]}
        dataSource={[]}
        loadError={{ message: '列表加载失败', onRetry }}
      />
    );

    expect(screen.getByText('列表加载失败')).toBeTruthy();
    screen.getByRole('button', { name: /重\s*试/ }).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('fills the generated query action and keeps reset as text', () => {
    render(
      <DataProTable rowKey="id" columns={[{ title: '名称', dataIndex: 'name' }]} dataSource={[]} />
    );
    const query = screen.getByRole('button', { name: '查询' });
    expect(query.classList.contains('ant-btn-variant-solid')).toBe(true);
    expect(query.classList.contains('ant-btn-color-primary')).toBe(true);
    expect(
      screen.getByRole('button', { name: '重置' }).classList.contains('ant-btn-variant-text')
    ).toBe(true);
  });
});
