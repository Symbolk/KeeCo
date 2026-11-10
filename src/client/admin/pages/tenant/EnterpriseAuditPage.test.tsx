import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { ApiError, auditApi } from '@keeco/shared/api';
import { formatFullDateTime } from '@keeco/shared/domain';
import EnterpriseAuditPage from './EnterpriseAuditPage';

vi.mock('@keeco/shared/api', async () => {
  const actual = await vi.importActual<typeof import('@keeco/shared/api')>('@keeco/shared/api');
  return { ...actual, auditApi: { center: vi.fn(), tenant: vi.fn() } };
});

const record = {
  id: '019a1234-5678-7000-8000-000000000005',
  tenantId: 'tenant-a',
  tenantName: '星河科技',
  actorId: '019a1234-5678-7000-8000-000000000001',
  actorEmail: 'linxiao@example.com',
  action: 'enterprise_code.issue',
  resourceType: 'enterprise_code',
  resourceId: '019a1234-5678-7000-8000-000000000003',
  expiresAt: '2026-11-07T03:30:00.000Z',
  createdAt: '2026-11-06T03:30:00.000Z'
};

function renderAudit(entry = '/tenant/audit?tid=tenant-a&auditAction=enterprise_code.issue') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={client}>
        <EnterpriseAuditPage />
      </QueryClientProvider>
    </MemoryRouter>
  );
  return client;
}

it('reads one enterprise action exactly and restores that filter after the record', async () => {
  const tenant = vi.mocked(auditApi.tenant);
  tenant.mockImplementation(async (params) =>
    params?.id ? { data: [record], hasMore: false } : { data: [record], hasMore: false }
  );
  const client = renderAudit(
    '/tenant/audit?tid=tenant-a&auditAction=enterprise_code.issue&auditOffset=50'
  );
  expect(await screen.findByRole('button', { name: 'enterprise_code.issue' })).toBeTruthy();
  expect(auditApi.center).not.toHaveBeenCalled();
  expect(tenant).toHaveBeenLastCalledWith({
    limit: 50,
    offset: 50,
    action: 'enterprise_code.issue'
  });
  expect(screen.getByText('linxiao@example.com')).toBeTruthy();
  expect(screen.getByText('企业邀请码')).toBeTruthy();
  expect(screen.getByText('019a…0003')).toBeTruthy();
  expect(screen.queryByText(record.resourceId)).toBeNull();
  expect(screen.getByText(/当前第 2 页 · 每页最多 50 条/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /删除|修改|导出|清空/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'enterprise_code.issue' }));
  expect(await screen.findByRole('heading', { name: '审计记录' })).toBeTruthy();
  expect(await screen.findByText('星河科技')).toBeTruthy();
  expect(screen.getByText(record.actorId)).toBeTruthy();
  expect(screen.getByText(record.resourceId)).toBeTruthy();
  expect(screen.getByText(record.id)).toBeTruthy();
  expect(screen.getByText(formatFullDateTime(record.createdAt))).toBeTruthy();
  const expires = formatFullDateTime(record.expiresAt);
  expect(screen.getByText(`生成成员邀请；有效至 ${expires.slice(0, 16)}。`)).toBeTruthy();
  expect(screen.getByText('邀请密钥原文不在审计详情中展示。')).toBeTruthy();
  expect(screen.queryByText('SECRET-CODE')).toBeNull();
  expect(tenant).toHaveBeenLastCalledWith({ id: record.id, limit: 1 });
  fireEvent.click(screen.getByRole('button', { name: '返回审计列表' }));
  await waitFor(() =>
    expect(tenant).toHaveBeenLastCalledWith({
      limit: 50,
      offset: 50,
      action: 'enterprise_code.issue'
    })
  );
  expect(screen.getByRole('heading', { name: '操作审计' })).toBeTruthy();
  expect(screen.getByDisplayValue('enterprise_code.issue')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '审计记录' })).toBeNull();
  client.clear();
});

it('keeps an unmatched action distinct from a read failure', async () => {
  const tenant = vi.mocked(auditApi.tenant);
  tenant.mockResolvedValue({ data: [], hasMore: false });
  const client = renderAudit('/tenant/audit?tid=tenant-a&auditAction=enterprise_code.revoke');
  expect(await screen.findByText('暂无匹配记录')).toBeTruthy();
  expect(screen.getByText('当前企业、当前动作下没有返回记录。')).toBeTruthy();
  expect(screen.queryByText('审计记录加载失败')).toBeNull();
  expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '清除动作筛选' }));
  await waitFor(() => expect(tenant).toHaveBeenLastCalledWith({ limit: 50, offset: 0 }));
  expect(await screen.findByText('当前企业没有返回记录。')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('动作名称（完整匹配）'), {
    target: { value: ' enterprise_code.issue ' }
  });
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  await waitFor(() =>
    expect(tenant).toHaveBeenLastCalledWith({
      limit: 50,
      offset: 0,
      action: 'enterprise_code.issue'
    })
  );
  client.clear();
});

it('clears records when the enterprise audit permission is missing', async () => {
  const tenant = vi.mocked(auditApi.tenant);
  tenant.mockRejectedValue(
    new ApiError(403, '无权查看审计记录', {
      error: { code: 'forbidden', message: '无权查看审计记录' }
    })
  );
  const client = renderAudit();
  expect(await screen.findByText('无法查看审计记录')).toBeTruthy();
  expect(screen.getByText('当前账号没有该企业的审计查看权限。')).toBeTruthy();
  expect(screen.queryByText('暂无匹配记录')).toBeNull();
  expect(screen.queryByText('linxiao@example.com')).toBeNull();
  expect(screen.queryByRole('button', { name: '查询' })).toBeNull();
  expect(screen.getByRole('button', { name: '返回首页' })).toBeTruthy();
  client.clear();
});

it('does not keep a failed page or offer another page', async () => {
  vi.mocked(auditApi.tenant).mockRejectedValue(
    new ApiError(503, 'private database diagnostic', {
      error: { code: 'audit_unavailable', message: 'private database diagnostic' }
    })
  );
  const client = renderAudit();
  expect(await screen.findByText('审计记录加载失败')).toBeTruthy();
  expect(screen.getByText('未能读取当前页；这不表示没有审计记录。')).toBeTruthy();
  expect(screen.queryByText('private database diagnostic')).toBeNull();
  expect(screen.queryByText('暂无匹配记录')).toBeNull();
  expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
  expect(screen.getByDisplayValue('enterprise_code.issue')).toBeTruthy();
  const calls = vi.mocked(auditApi.tenant).mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(vi.mocked(auditApi.tenant).mock.calls.length).toBe(calls + 1));
  client.clear();
});
