import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ComputerUseGuidePage from './ComputerUseGuidePage';
import type { ComputerUseStatus } from '../../../shared/api/interactions';

/**
 * Computer Use 权限引导页（slice ①）—— 渲染契约：三层真话（驱动 pin /
 * 组合事实 / TCC 活探测）分开呈现；未授予时给分步指引；请求失败或探测
 * 失败时诚实呈现错误，绝不渲染“一切正常”的假状态。
 */

const statusApi = vi.hoisted(() => ({ status: vi.fn() }));

vi.mock('../../../shared/api/interactions', () => ({
  computerUseApi: { status: (...args: unknown[]) => statusApi.status(...args) }
}));

const DRIVER = {
  binaryPath: '/opt/keeco/cua-driver',
  version: '0.34.1',
  sha256: 'a'.repeat(64),
  verified: true,
  failure: null
};

const grantedStatus: ComputerUseStatus = {
  configured: true,
  driver: DRIVER,
  composed: true,
  capabilities: {
    providerId: 'cua',
    providerVersion: '0.34.1',
    surfaceKinds: ['native-window'],
    observationModes: ['ax', 'image'],
    actions: ['activate', 'set_text', 'pointer'],
    platform: { os: 'macos', arch: 'arm64' },
    permissionStates: [
      { permission: 'accessibility', state: 'granted' },
      { permission: 'screen_capture', state: 'granted' }
    ],
    available: true
  },
  probeError: null
};

describe('TenantComputerUseGuidePage (slice ① computer-use guidance)', () => {
  afterEach(() => {
    cleanup();
    statusApi.status.mockReset();
  });

  it('renders granted TCC states, the driver pin card and the completion step', async () => {
    statusApi.status.mockResolvedValue(grantedStatus);
    render(<ComputerUseGuidePage />);
    await waitFor(() => expect(screen.getAllByText('已校验').length).toBeGreaterThan(0));
    // 两项权限均为“已授予”，完成步骤如实说明可用。
    expect(screen.getAllByText('已授予').length).toBe(2);
    expect(screen.getByText(/两项权限均已授予/)).toBeDefined();
    expect(screen.getAllByText(/\/opt\/keeco\/cua-driver/).length).toBeGreaterThanOrEqual(1);
  });

  it('renders pending permissions with the step-by-step TCC guidance and the live reason', async () => {
    statusApi.status.mockResolvedValue({
      ...grantedStatus,
      capabilities: {
        ...grantedStatus.capabilities!,
        permissionStates: [
          { permission: 'accessibility', state: 'granted' },
          { permission: 'screen_capture', state: 'prompt' }
        ],
        available: false,
        availabilityReason:
          'cua-driver TCC gate: Accessibility=granted, Screen Recording=prompt — grant both to the driver binary'
      }
    });
    render(<ComputerUseGuidePage />);
    await waitFor(() => expect(screen.getByText('待授权')).toBeDefined());
    // 分步指引在场：两处授权步骤都引用真实 binary 路径。
    expect(screen.getAllByText(/辅助功能/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/屏幕录制/).length).toBeGreaterThan(0);
    expect(screen.getByText(/待授权项：屏幕录制/)).toBeDefined();
    expect(screen.getByText(/cua-driver TCC gate/)).toBeDefined();
    // 不代授权是既定边界，页面明说。
    expect(screen.getByText(/本系统不会也不代你开启/)).toBeDefined();
  });

  it('renders the driver pin failure as the blocking layer — no TCC steps before the pin is fixed', async () => {
    statusApi.status.mockResolvedValue({
      ...grantedStatus,
      driver: { ...DRIVER, verified: false, failure: 'digest_mismatch: expected aaaa, got bbbb' },
      composed: false,
      composeBlockers: ['驱动校验失败：digest_mismatch: expected aaaa, got bbbb'],
      capabilities: null
    });
    render(<ComputerUseGuidePage />);
    await waitFor(() =>
      expect(screen.getByText('驱动未通过校验，computer.* 家族未挂载')).toBeDefined()
    );
    expect(screen.getByText(/digest_mismatch/)).toBeDefined();
    // pin 未修前不进入 TCC 引导（授了也不会被这个部署使用）。
    expect(screen.queryByText(/授予辅助功能/)).toBeNull();
    expect(screen.queryByText(/授予屏幕录制/)).toBeNull();
  });

  it('renders the unconfigured state as YAML guidance, never a fake normal view', async () => {
    statusApi.status.mockResolvedValue({
      configured: false,
      driver: null,
      composed: false,
      capabilities: null,
      probeError: null
    });
    render(<ComputerUseGuidePage />);
    await waitFor(() => expect(screen.getByText('本部署未配置 Computer Use')).toBeDefined());
    expect(screen.getByText(/computerUse 段/)).toBeDefined();
    expect(screen.getByText(/provider_missing/)).toBeDefined();
    expect(screen.queryByText(/已校验/)).toBeNull();
    expect(screen.queryByText(/已授予/)).toBeNull();
  });

  it('shows the request failure honestly — never a fake all-normal view', async () => {
    statusApi.status.mockRejectedValue(new Error('permission denied'));
    render(<ComputerUseGuidePage />);
    await waitFor(() => expect(screen.getByText('无法加载 Computer Use 状态')).toBeDefined());
    expect(screen.getByText(/permission denied/)).toBeDefined();
    expect(screen.queryByText(/已授予/)).toBeNull();
    expect(screen.queryByText(/已校验/)).toBeNull();
  });

  it('surfaces a probe failure as its own honest layer without capability claims', async () => {
    statusApi.status.mockResolvedValue({
      ...grantedStatus,
      probeError: 'driver transport failure'
    });
    render(<ComputerUseGuidePage />);
    await waitFor(() => expect(screen.getByText('能力探测失败')).toBeDefined());
    expect(screen.getByText(/driver transport failure/)).toBeDefined();
    expect(screen.queryByText(/两项权限均已授予/)).toBeNull();
  });

  it('opens only the fixed branded helper permissions link and names the host as the TCC target', async () => {
    statusApi.status.mockResolvedValue({
      ...grantedStatus,
      permissionHost: { name: 'KeeComputerUse', settingsUrl: 'keeco-computer-use://permissions' }
    });
    render(<ComputerUseGuidePage />);
    const link = await screen.findByRole('link', { name: '打开本机 KeeComputerUse 权限设置' });
    expect(link.getAttribute('href')).toBe('keeco-computer-use://permissions');
    expect(screen.getByText(/在「辅助功能」列表添加并开启 KeeComputerUse/)).toBeDefined();
  });

  it('never turns a missing permission probe into permission success', async () => {
    statusApi.status.mockResolvedValue({ ...grantedStatus, capabilities: null });
    render(<ComputerUseGuidePage />);
    await screen.findByText(/尚未取得有效权限状态/);
    expect(screen.queryByText(/两项权限均已授予/)).toBeNull();
  });
});
