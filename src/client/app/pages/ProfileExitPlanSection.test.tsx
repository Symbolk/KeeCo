import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ProfileExitPlanSection from './ProfileExitPlanSection';

const request = vi.hoisted(() => vi.fn());
const profile = vi.hoisted(() => vi.fn());

vi.mock('@keeco/shared/api/client', () => ({ apiRequest: request }));
vi.mock('@keeco/shared/hooks', () => ({ useSelfProfile: profile }));

const planResponse = {
  plan: {
    planId: 'sha256:plan',
    tenantId: 'tenant-a',
    generatedAt: '2026-10-18T03:00:00.000Z',
    ready: false,
    resources: [
      {
        resourceKind: 'session',
        resourceId: 's1',
        disposition: 'export',
        requiresHandoff: true,
        reason: '会话随主体迁移',
        sizeBytes: 10
      }
    ],
    blockers: [
      {
        kind: 'running_work_unverified',
        resourceKind: null,
        resourceId: null,
        detail: '无法读取运行事实'
      }
    ],
    unsynced: [],
    deletion: [],
    totals: { export: 1, referenceOnly: 0, notExported: 0, bytes: 10 }
  },
  uncovered: [
    { domain: 'document', reason: 'not_enumerated_this_wave' },
    { domain: 'memory', reason: 'not_enumerated_this_wave' }
  ],
  documentBoundary: {
    domain: 'document',
    enumerated: false,
    authority: 'cloud',
    count: 2,
    detail: '这些文档保留在云端，不进入删除清单。'
  }
};

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ProfileExitPlanSection />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  request.mockReset();
  profile.mockReset();
  profile.mockReturnValue({ data: { tenantId: 'tenant-a' }, isPending: false, isError: false });
  request.mockResolvedValue(planResponse);
});

describe('cloud exit plan section', () => {
  it('requests the plan for the caller tenant and renders the honest block', async () => {
    mount();
    expect(await screen.findByText('运行中工作无法核实（阻断，不按 0 处理）')).toBeTruthy();
    expect(request).toHaveBeenCalledWith(
      '/api/v1/sync/exit-plan',
      expect.objectContaining({ method: 'POST' })
    );
    expect(request.mock.calls[0]?.[1]?.body).toMatchObject({ tenantId: 'tenant-a' });
  });

  it('shows uncovered domains as explicit non-coverage, not as an empty result', async () => {
    mount();
    const uncovered = await screen.findByLabelText('显式未覆盖');
    expect(uncovered.textContent).toContain('文档域（本轮不枚举）');
    expect(uncovered.textContent).toContain('记忆域（本轮不枚举）');
    expect(uncovered.textContent).toContain('不能据此认为没有对应数据');
  });

  it('shows the document boundary count without treating it as deletable', async () => {
    mount();
    const boundary = await screen.findByLabelText('文档域边界');
    expect(boundary.textContent).toContain('文档域云端存在 2 篇');
    expect(boundary.textContent).toContain('不进入删除清单');
    expect(boundary.textContent).toContain('这些文档保留在云端，不进入删除清单。');
  });

  it('renders an unknown document count as unknown, never as zero', async () => {
    request.mockResolvedValue({
      ...planResponse,
      documentBoundary: { ...planResponse.documentBoundary, count: null }
    });
    mount();
    const boundary = await screen.findByLabelText('文档域边界');
    expect(boundary.textContent).toContain('未知');
    expect(boundary.textContent).toContain('不得当作 0');
    expect(boundary.textContent).not.toContain('文档域云端 0 篇');
  });

  it('omits the boundary line when the server does not send one', async () => {
    const { documentBoundary: _omitted, ...legacy } = planResponse;
    request.mockResolvedValue(legacy);
    mount();
    expect(await screen.findByText('运行中工作无法核实（阻断，不按 0 处理）')).toBeTruthy();
    expect(screen.queryByLabelText('文档域边界')).toBeNull();
  });

  it('reports a missing route as a deployment fact instead of an empty plan', async () => {
    request.mockRejectedValue(Object.assign(new Error('not found'), { status: 404, body: null }));
    mount();
    expect(await screen.findByText('此部署未提供退出计划')).toBeTruthy();
    expect(screen.queryByLabelText('退出计划总量')).toBeNull();
  });

  it('does not request anything without a tenant', async () => {
    profile.mockReturnValue({ data: undefined, isPending: false, isError: false });
    mount();
    expect(await screen.findByText('无法确定当前租户')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });
});
