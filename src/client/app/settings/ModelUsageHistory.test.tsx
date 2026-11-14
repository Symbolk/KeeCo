import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { ModelUsageHistoryRow } from '@keeco/contracts/model-usage';
import { usageApi } from '@keeco/shared/api';
import { ModelUsageHistory } from './ModelUsageHistory';

vi.mock('@keeco/shared/api', () => ({ usageApi: { selfHistory: vi.fn() } }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { accountId: 'owner' } }) }));
vi.mock('@keeco/shared/api/tenantScope', () => ({ useActiveTenantScope: () => null }));

it('shows token components and attempt outcomes, preserving reported zero and missing usage', async () => {
  const success: ModelUsageHistoryRow = {
    id: 'success',
    createdAt: '2026-11-14T12:19:13Z',
    modelLabel: 'Test model',
    providerLabel: 'Test provider',
    status: 'succeeded',
    attemptIndex: 2,
    latencyMs: 18275,
    httpStatus: 200,
    failureReason: null,
    promptTokens: 65283,
    completionTokens: 844,
    totalTokens: 66127,
    cacheReadTokens: 62784,
    cacheWriteTokens: null,
    reasoningTokens: 0,
    costDecimal: '0.123',
    currency: 'USD'
  };
  vi.mocked(usageApi.selfHistory).mockResolvedValue({
    rows: [
      success,
      {
        ...success,
        id: 'failed',
        status: 'failed',
        attemptIndex: 1,
        httpStatus: 400,
        failureReason: 'provider_output_limit_exceeded',
        latencyMs: 1208,
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        cacheReadTokens: null,
        reasoningTokens: null
      }
    ],
    models: [],
    providers: [],
    next: null
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ModelUsageHistory active />
    </QueryClientProvider>
  );
  const table = within(await screen.findByRole('table'));
  expect(table.getByRole('columnheader', { name: '输入 Token' })).toBeTruthy();
  expect(table.getByRole('columnheader', { name: '输出 Token' })).toBeTruthy();
  expect(table.queryByRole('columnheader', { name: '费用' })).toBeNull();
  const [, succeeded, failed] = table.getAllByRole('row');
  expect(succeeded!.textContent).toContain('65,283');
  expect(succeeded!.textContent).toContain('844');
  expect(succeeded!.textContent).toContain('66,127');
  for (const text of ['缓存读取 62,784', '推理 0', '第 2 次尝试'])
    expect(within(succeeded!).getByText(text)).toBeTruthy();
  expect(within(succeeded!).queryByText(/缓存写入/)).toBeNull();
  for (const text of ['失败', '请求的输出上限过高', 'HTTP 400 · 1.2 秒', '未返回 Token 用量'])
    expect(within(failed!).getByText(text)).toBeTruthy();
});
