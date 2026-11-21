import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConfirmedAutomation, type ConfirmedAutomationRequest } from './automationMcp';

const mocks = vi.hoisted(() => ({ call: vi.fn(), scope: 'tenant-1' }));
vi.mock('@keeco/shared/api/client', () => ({
  apiCommand: (...args: unknown[]) => mocks.call(...args)
}));
vi.mock('@keeco/shared/api/tenantScope', () => ({ getActiveTenantScope: () => mocks.scope }));
const request: ConfirmedAutomationRequest = {
  idempotencyKey: 'source-run-item',
  name: '周报',
  prompt: '汇总虚构数据',
  agentId: 'execution-agent',
  permission: 'request_approval',
  enabled: true,
  schedule: { kind: 'weekly', weekdays: [5], time: '18:00', timezone: 'Asia/Shanghai' }
};
const task = {
  id: 'task-1',
  tenantId: 'tenant-1',
  name: request.name,
  prompt: request.prompt,
  schedule: request.schedule,
  enabled: false,
  version: 1,
  definitionDigest: 'sha256:approved'
};
const context = () => ({ tenantId: 'tenant-1', assertActive: vi.fn() });
describe('confirmed automation creation', () => {
  beforeEach(() => {
    mocks.call.mockReset();
    mocks.scope = 'tenant-1';
  });
  it('writes the confirmed enabled state atomically with the original operation key', async () => {
    mocks.call.mockResolvedValue({ ...task, enabled: true, nextDueAt: '2030-01-04T10:00:00Z' });
    expect((await createConfirmedAutomation(request, context())).enabled).toBe(true);
    expect(mocks.call).toHaveBeenCalledOnce();
    expect(mocks.call).toHaveBeenCalledWith(
      '/api/v1/automation-tasks',
      {
        ...request,
        source: 'agent_authored'
      },
      undefined
    );
  });
  it('preserves later manual pauses returned by the server receipt', async () => {
    mocks.call.mockResolvedValue({ ...task, version: 8, name: '修改后的名称', enabled: false });
    const recovered = await createConfirmedAutomation(request, context());
    expect(recovered.enabled).toBe(false);
    expect(recovered.name).toBe('修改后的名称');
    expect(mocks.call).toHaveBeenCalledOnce();
  });
  it('reuses the same operation when the response is lost', async () => {
    mocks.call
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ ...task, enabled: true });
    await expect(createConfirmedAutomation(request, context())).rejects.toThrow('network');
    expect((await createConfirmedAutomation(request, context())).enabled).toBe(true);
    expect(mocks.call.mock.calls[0]).toEqual(mocks.call.mock.calls[1]);
  });
  it('does not accept a foreign workspace response', async () => {
    mocks.call.mockResolvedValue({ ...task, tenantId: 'tenant-2' });
    await expect(createConfirmedAutomation(request, context())).rejects.toThrow('工作空间已切换');
  });
  it('keeps an explicitly paused task paused', async () => {
    mocks.call.mockResolvedValue(task);
    await createConfirmedAutomation({ ...request, enabled: false }, context());
    expect(mocks.call.mock.calls[0][1].enabled).toBe(false);
  });
});
