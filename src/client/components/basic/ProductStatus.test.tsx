import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductStatus } from './ProductStatus';
import { QueryState } from './QueryState';
import { ApiError } from '../../shared/api';

afterEach(cleanup);

describe('shared product states', () => {
  it('keeps a failed read distinct from empty, exposes retry, and returns to content', () => {
    const retry = vi.fn();
    const props = {
      isLoading: false,
      isEmpty: (data: string[]) => !data.length,
      onRetry: retry,
      children: (data: string[]) => <p>{data.join(',')}</p>
    };
    const view = render(
      <QueryState {...props} data={[]} error={new ApiError(409, '来源已撤销，请重新选择资料')} />
    );
    expect(screen.getByRole('alert').textContent).toContain('来源已撤销，请重新选择资料');
    expect(screen.queryByText('没有内容')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(retry).toHaveBeenCalledOnce();
    view.rerender(<QueryState {...props} data={undefined} error={null} isLoading />);
    expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('没有内容')).toBeNull();
    view.rerender(<QueryState {...props} data={['已读取的资料']} error={null} />);
    expect(screen.getByText('已读取的资料')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('keeps failure context and a real recovery action without announcing every list row', () => {
    const recover = vi.fn();
    render(
      <ProductStatus
        domain="meeting"
        value="整理失败"
        description="所选模型已停用"
        actions={<button onClick={recover}>选择模型</button>}
      />
    );
    expect(screen.getByText('所选模型已停用', { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '选择模型' }));
    expect(recover).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('never presents an unknown remote status as usable or completed', () => {
    render(<ProductStatus domain="data" value="constructor" />);
    expect(screen.getByText('未知状态')).toBeTruthy();
    expect(screen.queryByText('已接入')).toBeNull();
  });
});
