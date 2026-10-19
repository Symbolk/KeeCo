// Transport restart recovery is tested separately from resource error presentation.
vi.mock('../../shared/api/readRecovery', () => ({
  fetchReadWithRecovery: (url: string, init: RequestInit) => fetch(url, init)
}));
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InteractionResourcesPane } from './InteractionResourcesPane';

/**
 * WP07 收尾——会话页交互资源面板：属主发现面列表 → 选择进入 InteractionView；
 * 空态/错误态诚实呈现；所选资源从列表消失时退出到列表态。
 */

const fetchMock = vi.fn();

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

const resourceRow = (resourceId: string, updatedAt = '2026-10-14T00:00:00Z') => ({
  resourceId,
  kind: 'browser',
  status: 'active',
  fence: 2,
  createdAt: updatedAt,
  updatedAt
});

function installResourcesHandler(rows: () => Array<ReturnType<typeof resourceRow>>): void {
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === '/api/v1/interactions/resources')
      return jsonResponse({ resources: rows() });
    // InteractionView 挂载所需的最小面：state/observe/view/stop。
    if (url.pathname.endsWith('/state'))
      return jsonResponse({
        resourceId: 'r1',
        controlMode: 'agent',
        controller: null,
        waitingOn: 'nothing',
        fence: 2,
        revision: 1,
        eventCursor: '0',
        lastFrameAt: null
      });
    if (url.pathname.endsWith('/observe'))
      return jsonResponse({
        observationId: 'obs-1',
        revision: 1,
        parts: [{ mode: 'dom', nodes: [] }]
      });
    if (url.pathname.endsWith('/view'))
      return jsonResponse({
        transport: 'none',
        ticketRef: 't',
        expiresAt: '',
        presentationFeatures: []
      });
    if (url.pathname.endsWith('/stop'))
      return jsonResponse({ stopped: true, stopConfirmed: true, leftovers: [] });
    return jsonResponse({ error: 'unmatched' }, 500);
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('InteractionResourcesPane', () => {
  it('列出属主资源；空态如实说明入口来源', async () => {
    installResourcesHandler(() => []);
    render(<InteractionResourcesPane />);
    await waitFor(() =>
      expect(
        screen.getByText(
          '暂无运行中的页面或桌面。让智能体打开网页或应用后，即可在标签页中观看和接管。'
        )
      ).toBeTruthy()
    );
  });

  it('选择资源进入 InteractionView；停止（Esc）后回到列表态', async () => {
    let rows = [resourceRow('r1')];
    installResourcesHandler(() => rows);
    render(<InteractionResourcesPane />);
    const entry = await waitFor(() => screen.getByRole('button', { name: /浏览器/ }));
    fireEvent.click(entry);
    // InteractionView 挂载：其 state 请求发生且返回入口可见。
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes('/r1/state'))
      ).toBeTruthy()
    );
    expect(screen.getByRole('button', { name: '返回资源列表' })).toBeTruthy();

    // Esc 停止资源：stop 成功后面板退出选择态。
    rows = [];
    fireEvent.keyDown(screen.getByRole('region', { name: '交互控制' }), { key: 'Escape' });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes('/r1/stop'))
      ).toBeTruthy()
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          '暂无运行中的页面或桌面。让智能体打开网页或应用后，即可在标签页中观看和接管。'
        )
      ).toBeTruthy()
    );
  });

  it('发现面失败时呈现错误，不伪造列表', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ error: { code: 'E1' } }, 503));
    render(<InteractionResourcesPane />);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBeTruthy());
    expect(screen.queryByRole('button', { name: /浏览器 · / })).toBeNull();
  });

  it('④-2 显式会话面：传入 sessionId 时请求带上该会话过滤', async () => {
    installResourcesHandler(() => [resourceRow('r9')]);
    render(<InteractionResourcesPane sessionId="sess-9" />);
    await waitFor(() => expect(screen.getByRole('button', { name: /浏览器/ })).toBeTruthy());
    // 请求的是会话面，不是属主面：sessionId 作为查询参数出现。
    expect(
      fetchMock.mock.calls.some(
        ([input]) =>
          String(input).includes('/api/v1/interactions/resources') &&
          String(input).includes('sessionId=sess-9')
      )
    ).toBeTruthy();
  });

  it('未传 sessionId 时维持属主发现面（查询不带会话参数）', async () => {
    installResourcesHandler(() => [resourceRow('r1')]);
    render(<InteractionResourcesPane />);
    await waitFor(() => expect(screen.getByRole('button', { name: /浏览器/ })).toBeTruthy());
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('sessionId='))).toBe(
      false
    );
  });
});
