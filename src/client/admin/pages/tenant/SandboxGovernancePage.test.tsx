import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SandboxGovernancePage } from './SandboxGovernancePage';
import { classifySandboxGovernance } from './sandboxGovernance';

const apiResponse = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', () => ({ apiResponse }));

afterEach(() => {
  cleanup();
  apiResponse.mockReset();
});

const unavailableDetail = '当前无法查询、诊断或管理隔离环境。';
const fleetUnavailable = {
  error: { code: 'sandbox_fleet_unavailable', message: 'No fleet adapter composed.' }
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function host(map: Record<string, () => Response | Promise<Response>>) {
  apiResponse.mockImplementation((path: string) => map[path]?.() ?? json(404, {}));
}

function LocationProbe() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}

function renderGovernance(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/tenant/sandboxes"
          element={
            <SandboxGovernancePage name="Sandbox 治理" unavailableDetail={unavailableDetail} />
          }
        />
        <Route
          path="/console/sandboxes"
          element={
            <SandboxGovernancePage name="Sandbox 治理" unavailableDetail={unavailableDetail} />
          }
        />
        <Route path="/tenant" element={<LocationProbe />} />
        <Route path="/console" element={<LocationProbe />} />
        <Route path="/tenant/interaction-ops" element={<LocationProbe />} />
        <Route path="/console/computer-use-guide" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );
}

it('shows the unavailable state and only the related reads this host actually serves', async () => {
  host({
    '/api/v1/sandboxes': () => json(503, fleetUnavailable),
    '/api/v1/interactions/ops/status': () => json(200, { resources: {} }),
    '/api/v1/interactions/computer-use/status': () =>
      json(403, { error: { code: 'permission_required' } }),
    '/api/v1/interactions/enterprise-devices': () => json(200, { devices: [] })
  });
  renderGovernance('/tenant/sandboxes?tid=tenant-a');

  expect(await screen.findByRole('heading', { name: '暂不可用' })).toBeTruthy();
  expect(screen.getByText(unavailableDetail)).toBeTruthy();
  expect(screen.getByRole('link', { name: '返回首页' }).getAttribute('href')).toBe(
    '/tenant?tid=tenant-a'
  );
  expect(screen.getByRole('link', { name: '浏览器与桌面' }).getAttribute('href')).toBe(
    '/tenant/interaction-ops?tid=tenant-a'
  );
  expect(screen.getByRole('link', { name: '共享设备' }).getAttribute('href')).toBe(
    '/tenant/interaction-devices?tid=tenant-a'
  );
  expect(screen.queryByRole('link', { name: 'Computer Use 授权' })).toBeNull();
  expect(screen.queryByRole('link', { name: '企业端点' })).toBeNull();
  expect(screen.queryByRole('link', { name: '节点配对' })).toBeNull();
  expect(apiResponse).toHaveBeenCalledWith(
    '/api/v1/sandboxes',
    expect.objectContaining({ method: 'GET' })
  );
  expect(apiResponse.mock.calls[0]?.[1]).not.toHaveProperty('recoverRead', true);
});

it('keeps the return path on the console prefix and omits related management the host does not provide', async () => {
  host({ '/api/v1/sandboxes': () => json(404, { message: 'not found' }) });
  renderGovernance('/console/sandboxes?tid=workspace-1');

  expect(await screen.findByRole('heading', { name: '暂不可用' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '相关管理' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: '返回首页' }));
  expect(screen.getByText('/console?tid=workspace-1')).toBeTruthy();
});

it('leaves the return link available while the host check is still running', async () => {
  let finish: (response: Response) => void = () => undefined;
  host({
    '/api/v1/sandboxes': () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  });
  renderGovernance('/tenant/sandboxes?tid=tenant-a');

  expect(screen.getByRole('heading', { name: '正在确认' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '刷新' }).hasAttribute('disabled')).toBe(true);
  const home = screen.getByRole('link', { name: '返回首页' });
  expect(home.getAttribute('href')).toBe('/tenant?tid=tenant-a');
  home.focus();
  expect(document.activeElement).toBe(home);
  finish(json(503, fleetUnavailable));
  expect(await screen.findByRole('heading', { name: '暂不可用' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '刷新' }).hasAttribute('disabled')).toBe(false);
});

it('distinguishes an empty host answer from an unavailable governance surface', async () => {
  host({ '/api/v1/sandboxes': () => json(200, { sandboxes: [] }) });
  renderGovernance('/tenant/sandboxes');
  expect(await screen.findByRole('heading', { name: '暂无隔离环境' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '暂不可用' })).toBeNull();
  expect(screen.getByText('当前宿主没有返回隔离环境。')).toBeTruthy();
});

it('reports the execution lane the host can query without listing tool identifiers', async () => {
  host({
    '/api/v1/sandboxes': () =>
      json(200, {
        sandboxes: [
          {
            sandboxId: 'isolated-sandbox',
            kind: 'execution-lane',
            provider: 'os-isolated-process',
            status: 'active',
            capabilities: ['tool.secret', 'tool.other']
          }
        ]
      })
  });
  renderGovernance('/tenant/sandboxes');
  expect(await screen.findByRole('heading', { name: '可用范围' })).toBeTruthy();
  expect(screen.getByText('isolated-sandbox')).toBeTruthy();
  expect(screen.getByText('执行通道 · 已验证系统隔离 · 运行中 · 可调用能力 2 项')).toBeTruthy();
  expect(screen.queryByText(/tool\.secret/)).toBeNull();
  expect(screen.queryByRole('button', { name: '诊断' })).toBeNull();
  expect(screen.queryByRole('button', { name: '修复' })).toBeNull();
});

it('keeps a failed host check retryable and does not call it unavailable', async () => {
  apiResponse.mockRejectedValueOnce(new Error('network')).mockImplementation((path: string) => {
    if (path === '/api/v1/sandboxes') return json(503, fleetUnavailable);
    return json(404, {});
  });
  renderGovernance('/tenant/sandboxes');
  expect(await screen.findByRole('heading', { name: '无法确认' })).toBeTruthy();
  expect(screen.queryByText(unavailableDetail)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  expect(await screen.findByRole('heading', { name: '暂不可用' })).toBeTruthy();
});

it('classifies permission failure separately from a missing fleet', () => {
  expect(classifySandboxGovernance(403, { error: { code: 'forbidden' } }).kind).toBe('forbidden');
  expect(classifySandboxGovernance(503, fleetUnavailable).kind).toBe('unavailable');
  expect(classifySandboxGovernance(503, { error: { code: 'bad_gateway' } }).kind).toBe('failed');
  expect(classifySandboxGovernance(200, { generatedAt: 'now' }).kind).toBe('unreadable');
});
