import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import {
  DataProDescriptions,
  DataProDetail,
  DataProDetailHeader,
  DataProSection
} from './DataProDetail';
import type { ApiError } from '@keeco/shared/api';

describe('DataProDetail', () => {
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows error with retry and renders detail stack when data is ready', () => {
    const onRetry = vi.fn();
    const error = { status: 500, message: 'boom' } as ApiError;

    const { rerender } = render(
      <MemoryRouter>
        <DataProDetail
          isLoading={false}
          error={error}
          data={undefined}
          isEmpty={() => true}
          onRetry={onRetry}
          errorMessage="详情加载失败"
          emptyDescription="未找到"
        >
          {() => <div>内容</div>}
        </DataProDetail>
      </MemoryRouter>
    );

    expect(screen.getByText('详情加载失败')).toBeTruthy();
    screen.getByRole('button', { name: /重\s*试/ }).click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <MemoryRouter>
        <DataProDetail
          isLoading={false}
          error={null}
          data={{ id: '1', name: 'demo' }}
          isEmpty={() => false}
          emptyDescription="未找到"
        >
          {(record) => (
            <>
              <DataProDetailHeader title={record.name} extra={<span>返回</span>} />
              <DataProSection title="分段">段落内容</DataProSection>
            </>
          )}
        </DataProDetail>
      </MemoryRouter>
    );

    expect(document.querySelector('.data-pro-detail-stack')).toBeTruthy();
    expect(screen.getByText('demo')).toBeTruthy();
    expect(screen.getByText('返回')).toBeTruthy();
    expect(screen.getByText('分段')).toBeTruthy();
    expect(screen.getByText('段落内容')).toBeTruthy();
  });

  it('maps existing detail items to ProDescriptions 3 columns', () => {
    render(
      <DataProDescriptions>
        <DataProDescriptions.Item label="名称">演示智能体</DataProDescriptions.Item>
        <DataProDescriptions.Item label="状态">
          <span>运行中</span>
        </DataProDescriptions.Item>
      </DataProDescriptions>
    );

    expect(screen.getByText('名称')).toBeTruthy();
    expect(screen.getByText('演示智能体')).toBeTruthy();
    expect(screen.getByText('状态')).toBeTruthy();
    expect(screen.getByText('运行中')).toBeTruthy();
  });
});
