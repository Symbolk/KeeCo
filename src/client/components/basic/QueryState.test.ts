import { describe, expect, it } from 'vitest';
import { ApiError } from '../../shared/api';
import { queryErrorPresentation } from './QueryState';

describe('queryErrorPresentation', () => {
  it('turns HTTP 500 into a safe recoverable message', () => {
    expect(queryErrorPresentation(new ApiError(500, 'postgres secret failure'))).toEqual({
      message: '服务处理异常',
      description: '服务暂时无法完成请求，请稍后重试。'
    });
  });

  it('distinguishes dependency unavailability from an application failure', () => {
    expect(queryErrorPresentation(new ApiError(503, 'prometheus connection refused'))).toEqual({
      message: '依赖服务暂不可用',
      description: '部分数据暂时无法获取，请稍后重试；其他功能不受影响。'
    });
  });

  it('gives network failures a connection-oriented recovery message', () => {
    expect(queryErrorPresentation(new ApiError(0, 'fetch failed'))).toEqual({
      message: '无法连接服务',
      description: '请检查网络连接或服务运行状态后重试。'
    });
  });

  it('preserves actionable business errors below HTTP 500', () => {
    expect(queryErrorPresentation(new ApiError(409, '该名称已存在'))).toEqual({
      message: '加载失败',
      description: '该名称已存在'
    });
  });
});
