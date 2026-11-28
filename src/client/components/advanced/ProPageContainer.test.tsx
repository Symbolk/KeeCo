import { readStyles } from '../../shared/test/readStyles';
import { resolve } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ProPageContainer } from './ProPageContainer';
import { LoadFailure } from '../basic/LoadFailure';
import { PageErrorBoundary } from '../basic/PageErrorBoundary';

const pageContainerStyles = readStyles(resolve(__dirname, 'ProPageContainer.css'));

describe('ProPageContainer', () => {
  afterEach(cleanup);

  it('uses one Pro v6 frame for product and governance pages', () => {
    const { container, rerender } = render(
      <ProPageContainer title="产品页" scrollable>
        产品内容
      </ProPageContainer>
    );

    expect(screen.getByText('产品页')).toBeTruthy();
    expect(
      container.querySelector('.pro-page-container.app-page-container-scrollable')
    ).not.toBeNull();

    rerender(
      <ProPageContainer surface="admin" title="管理页">
        管理内容
      </ProPageContainer>
    );
    expect(container.querySelector('.pro-page-container.admin-ui-page')).not.toBeNull();
    expect(screen.queryByText('管理页')).toBeNull();
  });

  it('keeps platform and tenant page frames transparent', () => {
    expect(pageContainerStyles).toMatch(
      /\.admin-page-container\.ant-pro-page-container[\s\S]*background:\s*transparent\s*!important/
    );
    expect(pageContainerStyles).toMatch(
      /\.admin-page-container \.ant-pro-page-container-children-container[\s\S]*background:\s*transparent\s*!important/
    );
  });

  it('reports read failures from ordinary pages through the shared content pane', () => {
    render(
      <main>
        <PageErrorBoundary>
          <ProPageContainer title="内容页">
            <input aria-label="筛选" />
            <LoadFailure title="查询失败" onRetry={() => {}} />
          </ProPageContainer>
        </PageErrorBoundary>
      </main>
    );
    const alert = screen.getByRole('alert');
    expect(alert.parentElement).toBe(
      screen.getByRole('textbox', { name: '筛选' }).closest('.page-content-region')
    );
    expect(alert.classList.contains('status-notice--overlay')).toBe(true);
    expect(screen.getByRole('textbox', { name: '筛选' })).toBeTruthy();
  });
});
