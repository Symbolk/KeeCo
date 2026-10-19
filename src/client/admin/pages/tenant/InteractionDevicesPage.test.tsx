import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import InteractionDevicesPage from './InteractionDevicesPage';
import type { EnterpriseDevice } from '../../../shared/api/interactions';

/**
 * 企业共享设备配置页（slice ②）—— 渲染契约：成员发现列表（label/nodeId/
 * 归属空间）、注册表单（空 label 省略字段）、模态确认撤销（按 nodeId）、
 * 加载/写失败诚实呈现错误。写权限由服务端 tenant_admin 门，页面不预判。
 */

const api = vi.hoisted(() => ({
  list: vi.fn(),
  register: vi.fn(),
  revoke: vi.fn()
}));

vi.mock('../../../shared/api/interactions', () => ({
  enterpriseDevicesApi: {
    list: (...args: unknown[]) => api.list(...args),
    register: (...args: unknown[]) => api.register(...args),
    revoke: (...args: unknown[]) => api.revoke(...args)
  }
}));

const NODE_ID = '0192f6a1-dddd-7d4e-8a2c-4d5e6f7a8302';

const device = (overrides: Partial<EnterpriseDevice> = {}): EnterpriseDevice => ({
  id: '0192f6a1-eeee-7d4e-8a2c-4d5e6f7a8303',
  nodeId: NODE_ID,
  label: '前台 MacBook',
  tenantId: '0192f6a1-2b3c-7d4e-8a2c-4d5e6f7a8391',
  tenantName: '示例团队',
  tenantKind: 'team',
  createdAt: '2026-10-17T04:00:00Z',
  ...overrides
});

describe('TenantInteractionDevicesPage (slice ② enterprise devices)', () => {
  afterEach(() => {
    cleanup();
    api.list.mockReset();
    api.register.mockReset();
    api.revoke.mockReset();
  });

  it('renders the member-discovery rows with union semantics shown per row', async () => {
    api.list.mockResolvedValue({
      devices: [device(), device({ id: 'r2', tenantName: '另一组织', tenantKind: 'organization' })]
    });
    render(<InteractionDevicesPage />);
    await waitFor(() => expect(screen.getAllByText('前台 MacBook').length).toBe(2));
    expect(screen.getByText('示例团队')).toBeDefined();
    expect(screen.getByText('另一组织')).toBeDefined();
    // 并集语义如实呈现：同一节点两行并列。
    expect(screen.getByText(/同一节点被你的多个企业注册是双重授权/)).toBeDefined();
  });

  it('registers with the nodeId and omits an empty label', async () => {
    api.list.mockResolvedValue({ devices: [] });
    api.register.mockResolvedValue({
      device: { id: 'x', nodeId: NODE_ID, tenantId: 't', createdAt: '2026-10-17T04:00:00Z' }
    });
    render(<InteractionDevicesPage />);
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    fireEvent.change(screen.getByPlaceholderText('节点 id（UUID v7）'), {
      target: { value: ` ${NODE_ID} ` }
    });
    fireEvent.change(screen.getByPlaceholderText('标注（可选，如「前台 MacBook」）'), {
      target: { value: '  ' }
    });
    fireEvent.click(screen.getByText('注册设备'));
    await waitFor(() => expect(api.register).toHaveBeenCalledWith({ nodeId: NODE_ID }));
    expect(await screen.findByText(/设备已注册/)).toBeDefined();
  });

  it('registers with a trimmed label when provided', async () => {
    api.list.mockResolvedValue({ devices: [] });
    api.register.mockResolvedValue({
      device: { id: 'x', nodeId: NODE_ID, tenantId: 't', createdAt: '2026-10-17T04:00:00Z' }
    });
    render(<InteractionDevicesPage />);
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    fireEvent.change(screen.getByPlaceholderText('节点 id（UUID v7）'), {
      target: { value: NODE_ID }
    });
    fireEvent.change(screen.getByPlaceholderText('标注（可选，如「前台 MacBook」）'), {
      target: { value: ' 前台 MacBook ' }
    });
    fireEvent.click(screen.getByText('注册设备'));
    await waitFor(() =>
      expect(api.register).toHaveBeenCalledWith({ nodeId: NODE_ID, label: '前台 MacBook' })
    );
  });

  it('revokes by nodeId through the confirm modal', async () => {
    api.list.mockResolvedValue({ devices: [device()] });
    api.revoke.mockResolvedValue({
      device: { id: device().id, nodeId: NODE_ID, revokedAt: '2026-10-17T05:00:00Z' }
    });
    render(<InteractionDevicesPage />);
    await waitFor(() => expect(screen.getByText('前台 MacBook')).toBeDefined());
    fireEvent.click(screen.getByText('撤销'));
    await waitFor(() => expect(screen.getByText('撤销设备 前台 MacBook？')).toBeDefined());
    fireEvent.click(screen.getByText('确认'));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith(NODE_ID));
    expect(await screen.findByText(/已撤销：/)).toBeDefined();
  });

  it('shows the load failure honestly — never a fake list', async () => {
    api.list.mockRejectedValue(new Error('tenant_not_eligible'));
    render(<InteractionDevicesPage />);
    await waitFor(() => expect(screen.getByText('无法加载企业设备')).toBeDefined());
    expect(screen.getByText(/tenant_not_eligible/)).toBeDefined();
    expect(screen.queryByText('前台 MacBook')).toBeNull();
  });
});
