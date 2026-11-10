import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import NodePairingGuidePage from './NodePairingGuidePage';
import type { PairedNodeRow } from '../../../shared/api/interactions';

/**
 * 节点配对引导页（slice ③）—— 渲染契约：属主节点台账（含撤销事实）、
 * 签发表单（默认 browser+playwright；deviceId 空则省略；自定义 ttl）、
 * 配对码一次性展示（含节点侧命令与有效期）、模态确认撤销凭据、
 * 加载/写失败诚实呈现错误。
 */

const api = vi.hoisted(() => ({
  issue: vi.fn(),
  listNodes: vi.fn(),
  revoke: vi.fn()
}));

vi.mock('../../../shared/api/interactions', () => ({
  nodePairingApi: {
    issue: (...args: unknown[]) => api.issue(...args),
    listNodes: (...args: unknown[]) => api.listNodes(...args),
    revoke: (...args: unknown[]) => api.revoke(...args)
  }
}));

const NODE_ID = '0192f6a1-nnnn-7d4e-8a2c-4d5e6f7a8304';

const node = (overrides: Partial<PairedNodeRow> = {}): PairedNodeRow => ({
  nodeId: NODE_ID,
  deviceId: '0192f6a1-mmmm-7d4e-8a2c-4d5e6f7a8305',
  kinds: ['browser'],
  providers: ['playwright'],
  authorityDomain: 'keeco-local',
  revokedAt: null,
  revocationReason: null,
  ...overrides
});

const clickIssue = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: '签发配对码' }));
};

describe('TenantNodePairingGuidePage (slice ③ node pairing guide)', () => {
  afterEach(() => {
    cleanup();
    api.issue.mockReset();
    api.listNodes.mockReset();
    api.revoke.mockReset();
  });

  it('renders the account node ledger with live and revoked facts', async () => {
    api.listNodes.mockResolvedValue({
      nodes: [
        node(),
        node({
          nodeId: '0192f6a1-rrrr-7d4e-8a2c-4d5e6f7a8306',
          revokedAt: '2026-10-17T05:00:00Z',
          revocationReason: 'device_blocked'
        })
      ]
    });
    render(
      <MemoryRouter>
        <NodePairingGuidePage />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByText('生效')).toBeDefined());
    expect(screen.getByText('已撤销')).toBeDefined();
    expect(screen.getByText('device_blocked')).toBeDefined();
    // 两行台账的授权域相同（并集语义下同域多节点并列），断言行数而非唯一性。
    expect(screen.getAllByText('keeco-local')).toHaveLength(2);
  });

  it('issues with the default scope, omits an empty deviceId, and shows the code once', async () => {
    api.listNodes.mockResolvedValue({ nodes: [] });
    api.issue.mockResolvedValue({ code: 'ABCD1234EFGH', expiresMs: Date.now() + 600_000 });
    render(
      <MemoryRouter>
        <NodePairingGuidePage />
      </MemoryRouter>
    );
    await waitFor(() => expect(api.listNodes).toHaveBeenCalled());
    await clickIssue();
    await clickIssue();
    await waitFor(() =>
      expect(api.issue).toHaveBeenCalledWith({
        kinds: ['browser'],
        providers: ['playwright'],
        ttlMs: 600_000
      })
    );
    // 一次性配对码大字展示 + 节点侧命令带上真实码。
    expect(await screen.findByText('ABCD1234EFGH')).toBeDefined();
    expect(screen.getByText(/interaction-node pair --code ABCD1234EFGH/)).toBeDefined();
    expect(screen.getByText(/单次使用，过期作废/)).toBeDefined();
  });

  it('passes a reused deviceId through when re-pairing a known device', async () => {
    api.listNodes.mockResolvedValue({ nodes: [] });
    api.issue.mockResolvedValue({ code: 'CODE9012WXYZ', expiresMs: Date.now() + 600_000 });
    render(
      <MemoryRouter>
        <NodePairingGuidePage />
      </MemoryRouter>
    );
    await waitFor(() => expect(api.listNodes).toHaveBeenCalled());
    await clickIssue();
    fireEvent.change(screen.getByLabelText('复用设备 ID（可选）'), {
      target: { value: ' 0192f6a1-mmmm-7d4e-8a2c-4d5e6f7a8305 ' }
    });
    await clickIssue();
    await waitFor(() =>
      expect(api.issue).toHaveBeenCalledWith({
        kinds: ['browser'],
        providers: ['playwright'],
        ttlMs: 600_000,
        deviceId: '0192f6a1-mmmm-7d4e-8a2c-4d5e6f7a8305'
      })
    );
  });

  it('revokes a live credential through the confirm modal with the audit reason', async () => {
    api.listNodes.mockResolvedValue({ nodes: [node()] });
    api.revoke.mockResolvedValue({ nodeId: NODE_ID, revoked: true });
    render(
      <MemoryRouter>
        <NodePairingGuidePage />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByText('生效')).toBeDefined());
    fireEvent.click(screen.getByText('撤销凭据'));
    await waitFor(() => expect(screen.getByText(/撤销节点 /)).toBeDefined());
    fireEvent.click(screen.getByText('确认'));
    await waitFor(() =>
      expect(api.revoke).toHaveBeenCalledWith(NODE_ID, 'owner-revoked-from-console')
    );
    expect(await screen.findByText(/命令通道立即失效/)).toBeDefined();
  });

  it('hides the revoke action for already-revoked nodes', async () => {
    api.listNodes.mockResolvedValue({
      nodes: [node({ revokedAt: '2026-10-17T05:00:00Z', revocationReason: 'owner-revoked' })]
    });
    render(
      <MemoryRouter>
        <NodePairingGuidePage />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByText('已撤销')).toBeDefined());
    expect(screen.queryByText('撤销凭据')).toBeNull();
  });

  it('shows the load failure honestly — never a fake ledger', async () => {
    api.listNodes.mockRejectedValue(new Error('account_resolution_required'));
    render(
      <MemoryRouter>
        <NodePairingGuidePage />
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByText('无法加载节点台账')).toBeDefined());
    expect(screen.getByText(/account_resolution_required/)).toBeDefined();
    expect(screen.queryByText('生效')).toBeNull();
  });

  it('shows the issue failure honestly without revealing any code', async () => {
    api.listNodes.mockResolvedValue({ nodes: [] });
    api.issue.mockRejectedValue(new Error('配对码无效或已过期。'));
    render(
      <MemoryRouter>
        <NodePairingGuidePage />
      </MemoryRouter>
    );
    await waitFor(() => expect(api.listNodes).toHaveBeenCalled());
    await clickIssue();
    await clickIssue();
    await waitFor(() => expect(screen.getByText(/配对码无效或已过期/)).toBeDefined());
    expect(screen.queryByText(/配对码（仅此一次展示）/)).toBeNull();
  });
});
