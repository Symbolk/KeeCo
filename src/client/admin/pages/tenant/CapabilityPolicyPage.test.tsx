import { ConfigProvider } from 'antd';
import { cleanup, fireEvent, render as renderBase, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CapabilityPolicyPage from './CapabilityPolicyPage';
const render = (ui: React.ReactNode) =>
  renderBase(ui, {
    wrapper: ({ children }) => (
      <ConfigProvider theme={{ token: { motion: false } }}>{children}</ConfigProvider>
    )
  });
const { get, command, scope } = vi.hoisted(() => ({
  get: vi.fn(),
  command: vi.fn(),
  scope: { id: 'enterprise' }
}));
vi.mock('@keeco/shared/api', () => ({
  apiGet: get,
  apiCommand: command,
  useActiveTenantScope: () => scope.id
}));
vi.mock('@keeco/components/advanced', () => ({
  ProPageContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}));
const data = {
  tenantId: 'enterprise',
  capabilities: [
    {
      id: 'knowledge.search',
      title: '检索知识',
      description: '查找有权访问的资料',
      domain: '知识',
      registered: true
    }
  ],
  policies: [
    {
      capability: 'knowledge.search',
      allowUse: true,
      allowDelegation: true,
      allowPersistent: true,
      revision: 4
    }
  ]
};
beforeEach(() => {
  get.mockReset();
  command.mockReset();
  scope.id = 'enterprise';
  get.mockResolvedValue(data);
  command.mockResolvedValue({ revision: 5 });
});
afterEach(cleanup);
it('edits policy in details and sends its original revision only on explicit save', async () => {
  render(<CapabilityPolicyPage />);
  fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /允许成员保存长期授权/ }));
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存策略' }));
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/api/v1/capability-permission-policies', {
      ...data.policies[0],
      tenantId: 'enterprise',
      allowPersistent: false
    })
  );
  await screen.findByText(/企业策略已保存/);
});
it('cancels edits without changing the displayed policy', async () => {
  render(<CapabilityPolicyPage />);
  fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /允许使用这项企业能力/ }));
  expect(
    (screen.getByRole('checkbox', { name: /允许成员委托智能体/ }) as HTMLInputElement).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '保存策略' })).toBeNull());
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '查看检索知识详情' }));
  expect(
    (screen.getByRole('checkbox', { name: /允许使用这项企业能力/ }) as HTMLInputElement).checked
  ).toBe(true);
});
it('discards the previous enterprise editor when its resource scope changes', async () => {
  const view = render(<CapabilityPolicyPage />);
  fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
  scope.id = 'another';
  get.mockResolvedValue({ tenantId: 'another', capabilities: [], policies: [] });
  view.rerender(<CapabilityPolicyPage />);
  await waitFor(() => expect(screen.queryByRole('button', { name: '保存策略' })).toBeNull());
  expect(command).not.toHaveBeenCalled();
});

it('requires review after a version conflict before writing the latest revision', async () => {
  command.mockRejectedValueOnce({ status: 409 });
  render(<CapabilityPolicyPage />);
  fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /允许成员保存长期授权/ }));
  fireEvent.click(screen.getByRole('button', { name: '保存策略' }));
  const reload = await screen.findByRole('button', { name: '读取最新规则' });
  expect((screen.getByRole('button', { name: '保存策略' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  get.mockResolvedValue({ ...data, policies: [{ ...data.policies[0], revision: 7 }] });
  fireEvent.click(reload);
  await waitFor(() =>
    expect(
      (screen.getByRole('checkbox', { name: /允许成员保存长期授权/ }) as HTMLInputElement).checked
    ).toBe(true)
  );
  fireEvent.click(screen.getByRole('checkbox', { name: /允许成员保存长期授权/ }));
  fireEvent.click(screen.getByRole('button', { name: '保存策略' }));
  await waitFor(() =>
    expect(command).toHaveBeenLastCalledWith(
      '/api/v1/capability-permission-policies',
      expect.objectContaining({ revision: 7, allowPersistent: false })
    )
  );
});
