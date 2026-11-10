import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../shared/api';
import { QueryState } from './QueryState';

afterEach(cleanup);

it('keeps a failed query readable and retries without rendering stale content', () => {
  const retry = vi.fn();
  render(
    <QueryState
      isLoading={false}
      error={new ApiError(503, 'temporarily unavailable')}
      data={['stale']}
      isEmpty={(rows) => rows.length === 0}
      onRetry={retry}
    >
      {(rows) => <p>{rows.join(',')}</p>}
    </QueryState>
  );
  expect(screen.getByRole('alert').textContent).toContain('依赖服务暂不可用');
  expect(screen.queryByText('stale')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('preserves a page-specific empty action and renders content when data arrives', () => {
  const props = { isLoading: false, error: null, isEmpty: (rows: string[]) => !rows.length };
  const { rerender } = render(
    <QueryState {...props} data={[]} empty={<a href="/market">浏览应用</a>}>
      {(rows) => <p>{rows.join(',')}</p>}
    </QueryState>
  );
  expect(screen.getByRole('link', { name: '浏览应用' }).getAttribute('href')).toBe('/market');
  rerender(
    <QueryState {...props} data={['工作区']} empty={<a href="/market">浏览应用</a>}>
      {(rows) => <p>{rows.join(',')}</p>}
    </QueryState>
  );
  expect(screen.getByText('工作区')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '浏览应用' })).toBeNull();
});

it('keeps existing controls mounted while data refreshes', () => {
  const props = { error: null, data: ['record'], isEmpty: (rows: string[]) => !rows.length };
  const content = () => <input aria-label="草稿" defaultValue="未保存" />;
  const { rerender } = render(
    <QueryState {...props} isLoading={false}>
      {content}
    </QueryState>
  );
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '继续编辑' } });
  rerender(
    <QueryState {...props} isLoading>
      {content}
    </QueryState>
  );
  expect(screen.getByRole('textbox')).toBe(input);
  expect((input as HTMLInputElement).value).toBe('继续编辑');
});
