import { Skeleton } from 'antd';
import { Button } from './Controls';
import type { ReactNode } from 'react';
import type { ApiError } from '../../shared/api';
import { ContentState } from './ContentState';

/**
 * Standard loading / error / empty wrapper for query-backed content. Renders
 * children only when data is present. Used across the H4–H11 pages so every
 * data surface degrades gracefully when the API is unreachable or returns no
 * rows — the shared acceptance bar for "无接口时显示加载/错误/空态".
 */
export function QueryState<T>({
  isLoading,
  error,
  data,
  isEmpty,
  onRetry,
  empty,
  emptyDescription = '暂无数据',
  errorMessage = '加载失败',
  errorDescription,
  skeleton,
  layout = 'section',
  emptyActions,
  children
}: {
  isLoading: boolean;
  error: ApiError | null;
  data: T | undefined;
  isEmpty: (data: T) => boolean;
  onRetry?: () => void;
  empty?: ReactNode;
  emptyDescription?: string;
  errorMessage?: ReactNode;
  errorDescription?: ReactNode | ((error: ApiError) => ReactNode);
  skeleton?: ReactNode;
  layout?: 'section' | 'fill';
  emptyActions?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (isLoading) {
    return (
      <>
        {skeleton ??
          (layout === 'fill' ? (
            <ContentState layout="fill" busy title="正在加载…" />
          ) : (
            <Skeleton active />
          ))}
      </>
    );
  }
  if (error) {
    const presentation = queryErrorPresentation(error);
    const detail =
      typeof errorDescription === 'function' ? errorDescription(error) : errorDescription;
    return (
      <ContentState
        layout={layout}
        tone="error"
        title={errorMessage === '加载失败' ? presentation.message : errorMessage}
        description={detail ?? presentation.description}
        actions={
          onRetry && (
            <Button type="text" onClick={onRetry}>
              重试
            </Button>
          )
        }
      />
    );
  }
  if (data == null || isEmpty(data)) {
    return (
      <>
        {empty ?? <ContentState layout={layout} title={emptyDescription} actions={emptyActions} />}
      </>
    );
  }
  return <>{children(data)}</>;
}

export function queryErrorPresentation(error: ApiError): {
  message: string;
  description: string;
} {
  if (error.status === 0) {
    return {
      message: '无法连接服务',
      description: '请检查网络连接或服务运行状态后重试。'
    };
  }
  if (error.status === 503) {
    return {
      message: '依赖服务暂不可用',
      description: '部分数据暂时无法获取，请稍后重试；其他功能不受影响。'
    };
  }
  if (error.status >= 500) {
    return {
      message: '服务处理异常',
      description: '服务暂时无法完成请求，请稍后重试。'
    };
  }
  return { message: '加载失败', description: error.message };
}
