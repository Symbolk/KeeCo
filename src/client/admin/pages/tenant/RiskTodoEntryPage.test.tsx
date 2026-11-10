import { Suspense } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, matchRoutes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api/errors';
import { AuthContext, type AuthContextValue } from '@keeco/shared/auth/AuthContext';
import type { RoleCode } from '@keeco/shared/domain';
import { adminRouteChildren } from '../../routes';
import RiskTodoEntryPage, {
  classifyRiskTodoQuery,
  showRiskDisposalActions
} from './RiskTodoEntryPage';

const summary = '/api/v1/observability/summary';

function problem(status: number, code: string) {
  return Response.json({ error: { code, message: 'not available' } }, { status });
}

function client() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } }
  });
}

function renderPage(roles: RoleCode[] = ['member'], disposalImplemented = false) {
  return render(
    <QueryClientProvider client={client()}>
      <MemoryRouter initialEntries={['/console/risks?tid=t1']}>
        <AuthContext.Provider
          value={
            {
              user: {
                id: 'operator',
                name: '林晓',
                email: 'lin@example.com',
                roles
              },
              status: 'authenticated'
            } as AuthContextValue
          }
        >
          <RiskTodoEntryPage disposalImplemented={disposalImplemented} />
        </AuthContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('console risk todo entry', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('classifies a missing capability separately from an empty result', () => {
    const unavailable = new ApiError(501, 'not implemented', {
      error: { code: 'business_operation_not_implemented', message: 'not implemented' }
    });
    expect(classifyRiskTodoQuery({ error: unavailable, count: null })).toBe('unavailable');
    expect(classifyRiskTodoQuery({ error: new ApiError(503, 'down'), count: null })).toBe('failed');
    expect(
      classifyRiskTodoQuery({
        error: new ApiError(503, 'not implemented', {
          error: { code: 'business_operation_not_implemented', message: 'not implemented' }
        }),
        count: null
      })
    ).toBe('unavailable');
    expect(classifyRiskTodoQuery({ error: new ApiError(403, 'forbidden'), count: null })).toBe(
      'forbidden'
    );
    for (const status of [401, 403]) {
      expect(classifyRiskTodoQuery({ error: new ApiError(status, 'denied'), count: 2 })).toBe(
        'forbidden'
      );
    }
    expect(classifyRiskTodoQuery({ error: new ApiError(400, 'bad'), count: null })).toBe('failed');
    expect(classifyRiskTodoQuery({ error: null, count: null })).toBe('loading');
    expect(classifyRiskTodoQuery({ error: unavailable, count: 0 })).toBe('empty');
    expect(classifyRiskTodoQuery({ error: null, count: 2 })).toBe('records');
    expect(
      showRiskDisposalActions({
        implemented: false,
        allowed: true,
        alertKey: 'alert-1',
        status: 'open'
      })
    ).toBe(false);
    expect(
      showRiskDisposalActions({
        implemented: true,
        allowed: false,
        alertKey: 'alert-1',
        status: 'open'
      })
    ).toBe(false);
    expect(
      showRiskDisposalActions({ implemented: true, allowed: true, alertKey: '  ', status: 'open' })
    ).toBe(false);
    expect(
      showRiskDisposalActions({
        implemented: true,
        allowed: true,
        alertKey: 'alert-1',
        status: 'closed'
      })
    ).toBe(false);
    expect(
      showRiskDisposalActions({
        implemented: true,
        allowed: true,
        alertKey: 'alert-1',
        status: 'open'
      })
    ).toBe(true);
  });

  it('shows the unavailable design when the query capability is not implemented', async () => {
    const reads: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost');
      reads.push(url.pathname);
      if (url.pathname === summary) return problem(501, 'business_operation_not_implemented');
      return problem(404, 'not_found');
    });
    const route = matchRoutes(adminRouteChildren, '/console/risks')?.at(-1)?.route;
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter initialEntries={['/console/risks?tid=t1']}>
          <AuthContext.Provider
            value={
              {
                user: { id: 'operator', name: '林晓', email: 'lin@example.com', roles: ['member'] },
                status: 'authenticated'
              } as AuthContextValue
            }
          >
            <Suspense fallback={<p>加载页面</p>}>{route?.element}</Suspense>
          </AuthContext.Provider>
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(await screen.findByText('暂不可用')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '风险与待办' })).toBeTruthy();
    expect(screen.getByText('当前无法查询或处理风险与待办。')).toBeTruthy();
    expect(screen.queryByText('没有风险待办')).toBeNull();
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull();
    expect(screen.getByRole('link', { name: '返回首页' }).getAttribute('href')).toBe(
      '/console?tid=t1'
    );
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(reads.filter((path) => path === summary).length).toBeGreaterThan(1));
  });

  it('shows an empty result when the query succeeds without records', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === summary) return Response.json({ riskTodos: [] });
      return problem(404, 'not_found');
    });
    renderPage();
    expect(await screen.findByText('没有风险待办')).toBeTruthy();
    expect(screen.queryByText('暂不可用')).toBeNull();
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull();
    expect(screen.queryByRole('link', { name: '返回首页' })).toBeNull();
  });

  it('keeps a failed read distinct from the unavailable capability', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === summary) return problem(400, 'bad_request');
      return problem(404, 'not_found');
    });
    renderPage();
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('暂不可用')).toBeNull();
    expect(screen.queryByText('没有风险待办')).toBeNull();
  });

  it('offers close only when disposal is implemented and the operator can manage quota', async () => {
    const posts: Array<{ path: string; alertKey: string | null; body: unknown }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === summary) {
        return Response.json({
          riskTodos: [
            {
              key: 'risk-1',
              title: '运行容量接近上限',
              reason: '运行实例正在接近容量上限。',
              status: 'open',
              alertKey: 'capacity.running.high'
            },
            {
              key: 'risk-2',
              title: '已关闭的容量事项',
              reason: '已经处理。',
              status: 'closed',
              alertKey: 'capacity.closed'
            }
          ]
        });
      }
      if (url.pathname === '/api/v1/observability/alerts/actions') {
        posts.push({
          path: url.pathname,
          alertKey: url.searchParams.get('alertKey'),
          body: init?.body ? JSON.parse(String(init.body)) : null
        });
        return problem(501, 'business_operation_not_implemented');
      }
      return problem(404, 'not_found');
    });

    const denied = renderPage(['member'], true);
    expect(await screen.findByText('运行容量接近上限')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull();
    denied.unmount();

    renderPage(['usage_admin'], false);
    expect(await screen.findByText('运行容量接近上限')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull();
    cleanup();

    renderPage(['usage_admin'], true);
    expect(await screen.findByRole('button', { name: '关闭' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '关闭' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(await screen.findByText('当前无法记录处置。')).toBeTruthy();
    expect(screen.queryByText('处置已记录')).toBeNull();
    expect(posts).toEqual([
      {
        path: '/api/v1/observability/alerts/actions',
        alertKey: 'capacity.running.high',
        body: { action: 'close' }
      }
    ]);
  });
});
