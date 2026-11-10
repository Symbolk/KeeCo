import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HarnessLifecyclePanel } from './HarnessLifecyclePanel';

/**
 * 插件运行状态面板契约测试。核心验收点：
 * 1. 配置状态：已保存未生效/ 已生效互斥，不误报
 * 2. 资源释放失败警告
 * 3. 等待重启警告
 * 4. 读取失败不渲染"正常"或任何成功状态
 * 5. 内部概念（ownerFence、generationId、controlVersion、desiredState、
 *    observedState、"运行代次"、"运行宿主生命周期"）不出现在渲染输出中
 * 6. 状态派生：排空中、等待重启、运行中、已停用、异常
 */

function makeResponse(body: unknown, ok = true) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: ok ? 200 : 400 }));
}

function renderPanel(tenantId = 'tenant-1') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <HarnessLifecyclePanel tenantId={tenantId} />
    </QueryClientProvider>
  );
}

const BASE_STATUS = {
  installations: [
    {
      installationId: 'install-1',
      packageKey: '@keeco/text-tools',
      packageVersion: '2.1.0',
      desiredState: 'enabled',
      observedState: 'active',
      updatedAt: '2026-11-07T00:00:00Z',
      pendingOperations: [],
      generation: undefined,
      configuration: { revisionId: 'rev-1', desired: true, effective: true, differs: false }
    }
  ],
  cleanupTasks: [],
  restartRequired: []
};

describe('HarnessLifecyclePanel 插件运行状态', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('读取失败时显示读取失败提示，不显示"正常"或任何成功状态', async () => {
    vi.stubGlobal('fetch', () => makeResponse(null, false));
    renderPanel();
    await waitFor(() => expect(screen.getByText(/无法读取插件运行状态/)).toBeDefined());
    expect(screen.queryByText('运行中')).toBeNull();
    expect(screen.queryByText('已生效')).toBeNull();
  });

  it('响应体结构不合法时降级为读取失败，不崩溃', async () => {
    vi.stubGlobal('fetch', () => makeResponse({ unexpected: true }));
    renderPanel();
    await waitFor(() => expect(screen.getByText(/无法读取插件运行状态/)).toBeDefined());
  });

  it('空tenantId 不发起请求', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    renderPanel('');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('接口缺失后可重试，只有成功读取后才显示空列表', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 404 }))
      .mockImplementation(() => makeResponse({ ...BASE_STATUS, installations: [] }));
    vi.stubGlobal('fetch', fetch);
    renderPanel();
    await screen.findByText('当前服务未提供插件状态接口');
    expect(screen.queryByText('当前企业暂无插件安装记录')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await screen.findByText('当前企业暂无插件安装记录');
    expect(fetch.mock.calls[0]?.[0]).toContain('tenantId=tenant-1');
  });

  it('配置已生效时显示"已生效"，不显示"已保存未生效"', async () => {
    vi.stubGlobal('fetch', () => makeResponse(BASE_STATUS));
    renderPanel();
    await waitFor(() => expect(screen.getByText('已生效')).toBeDefined());
    expect(screen.queryByText('已保存未生效')).toBeNull();
  });

  it('configuration.differs=true 时显示"已保存未生效"，不显示"已生效"', async () => {
    const status = {
      ...BASE_STATUS,
      installations: [
        {
          ...BASE_STATUS.installations[0],
          configuration: { revisionId: 'rev-2', desired: true, effective: false, differs: true }
        }
      ]
    };
    vi.stubGlobal('fetch', () => makeResponse(status));
    renderPanel();
    await waitFor(() => expect(screen.getByText('已保存未生效')).toBeDefined());
    expect(screen.queryByText('已生效')).toBeNull();
  });

  it('cleanupTasks 存在时显示资源释放失败警告', async () => {
    const status = {
      ...BASE_STATUS,
      cleanupTasks: [{ resource_key: 'res-1', stage: 'releasing', last_error: 'timeout' }]
    };
    vi.stubGlobal('fetch', () => makeResponse(status));
    renderPanel();
    await waitFor(() => expect(screen.getByText(/资源释放失败/)).toBeDefined());
  });

  it('restartRequired 存在时显示等待重启警告', async () => {
    const status = {
      ...BASE_STATUS,
      restartRequired: [{ operationId: 'op-1', installationId: 'install-1', outcome: null }]
    };
    vi.stubGlobal('fetch', () => makeResponse(status));
    renderPanel();
    //警告段落包含"等待重启后生效"，区别于行内状态"等待重启"
    await waitFor(() => expect(screen.getByText(/等待重启后生效/)).toBeDefined());
  });

  it('generation.state=draining 时运行状态显示"排空中"', async () => {
    const status = {
      ...BASE_STATUS,
      installations: [
        {
          ...BASE_STATUS.installations[0],
          generation: { publicationId: 'pub-1', generationId: 'gen-1', state: 'draining' }
        }
      ]
    };
    vi.stubGlobal('fetch', () => makeResponse(status));
    renderPanel();
    await waitFor(() => expect(screen.getByText('排空中')).toBeDefined());
  });

  it('restartRequired 匹配安装ID时运行状态显示"等待重启"', async () => {
    const status = {
      ...BASE_STATUS,
      restartRequired: [{ operationId: 'op-2', installationId: 'install-1', outcome: null }]
    };
    vi.stubGlobal('fetch', () => makeResponse(status));
    renderPanel();
    // 等待重启状态既出现在警告区也出现在行内
    await waitFor(() => {
      const cells = screen.getAllByText('等待重启');
      expect(cells.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('observedState=stopped 且 desiredState=stopped 时显示"已停用"', async () => {
    const status = {
      ...BASE_STATUS,
      installations: [
        {
          ...BASE_STATUS.installations[0],
          desiredState: 'disabled',
          observedState: 'installed_disabled'
        }
      ]
    };
    vi.stubGlobal('fetch', () => makeResponse(status));
    renderPanel();
    await waitFor(() => expect(screen.getByText('已停用')).toBeDefined());
  });

  it('observedState=failed 时运行状态显示"异常"', async () => {
    const status = {
      ...BASE_STATUS,
      installations: [
        {
          ...BASE_STATUS.installations[0],
          observedState: 'failed'
        }
      ]
    };
    vi.stubGlobal('fetch', () => makeResponse(status));
    renderPanel();
    await waitFor(() => expect(screen.getByText('异常')).toBeDefined());
  });

  it('显示插件名称与版本，不暴露内部概念字段', async () => {
    vi.stubGlobal('fetch', () => makeResponse(BASE_STATUS));
    const { container } = renderPanel();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /@keeco\/text-tools/ })).toBeDefined()
    );
    expect(screen.getByText('2.1.0')).toBeDefined();
    // 内部概念不得出现在产品面板
    const html = container.innerHTML;
    expect(html).not.toContain('ownerFence');
    expect(html).not.toContain('generationId');
    expect(html).not.toContain('controlVersion');
    expect(html).not.toContain('desiredState');
    expect(html).not.toContain('observedState');
    expect(html).not.toContain('运行代次');
    expect(html).not.toContain('运行宿主生命周期');
    expect(html).not.toContain('期望');
    expect(html).not.toContain('观察');
  });
});
