import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CollaborationAutomationCreateModal } from './CollaborationAutomationCreateModal';
import {
  automationSubmissionPrefix,
  pendingAutomationReview
} from './collaborationAutomationRecovery';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  recover: vi.fn(),
  closed: vi.fn(),
  created: vi.fn(),
  agents: [{ id: 'execution-agent', name: '验收执行智能体', status: 'enabled' }]
}));
vi.mock('@keeco/shared/api', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api')>()),
  automationApi: { findByIdempotencyKey: mocks.recover },
  createConfirmedAutomation: (...args: unknown[]) => mocks.create(...args)
}));
vi.mock('@keeco/shared/hooks', async (original) => ({
  ...(await original<typeof import('@keeco/shared/hooks')>()),
  useAgentCatalog: () => ({
    data: mocks.agents,
    isLoading: false
  }),
  useSelfModels: () => ({ data: [], isLoading: false })
}));
const props = {
  collaborationId: 'collaboration-test',
  candidate: '每周五 18:00 汇总虚构数据',
  idempotencyKey: 'run-test:candidate-1',
  tenantId: 'tenant-1',
  userId: 'user-1',
  onClose: mocks.closed,
  onCreated: mocks.created
};
const createdTask = {
  id: 'task-created',
  name: props.candidate,
  enabled: true,
  nextDueAt: '2030-01-04T10:00:00Z',
  schedule: { timezone: 'Asia/Shanghai' }
};
function show(overrides: Partial<typeof props> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CollaborationAutomationCreateModal {...props} {...overrides} />
    </QueryClientProvider>
  );
}

async function chooseExecutionAgent() {
  expect(screen.getByText('验收执行智能体')).toBeTruthy();
}

describe('confirmed automation creation form', () => {
  beforeEach(() => {
    mocks.agents = [{ id: 'execution-agent', name: '验收执行智能体', status: 'enabled' }];
    localStorage.clear();
    vi.clearAllMocks();
    mocks.create.mockResolvedValue(createdTask);
    mocks.recover.mockResolvedValue({});
  });
  afterEach(cleanup);
  it('recovers a damaged local record from the actual server task without creating again', async () => {
    localStorage.setItem(
      automationSubmissionPrefix(props.tenantId, props.userId) +
        encodeURIComponent(props.idempotencyKey),
      '{damaged'
    );
    mocks.recover.mockResolvedValue({
      task: { ...createdTask, enabled: false, nextDueAt: undefined }
    });
    show();
    expect(await screen.findByText('当前已暂停')).toBeTruthy();
    expect(mocks.recover).toHaveBeenCalledWith(props.idempotencyKey);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('refreshes a completed local receipt so a later pause is shown accurately', async () => {
    const page = show();
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));
    await screen.findByText('任务已创建');
    page.unmount();
    mocks.recover.mockResolvedValue({
      task: { ...createdTask, enabled: false, nextDueAt: undefined }
    });
    show();
    expect(await screen.findByText('当前已暂停')).toBeTruthy();
    expect(mocks.create).toHaveBeenCalledOnce();
  });
  it('prepares the content without a write and cancellation does not create', () => {
    show();
    expect((screen.getByLabelText('任务描述') as HTMLTextAreaElement).value).toBe(props.candidate);
    expect(screen.getByText(/执行时区/)).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    expect(mocks.closed).toHaveBeenCalledOnce();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('requires an actual execution time for a deadline', () => {
    show({ candidate: '7 个工作日内完成分析报告' });
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));
    expect(screen.getByRole('alert').textContent).toContain('时间必须晚于当前时间');
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it('submits the reviewed fields once and shows the real task receipt', async () => {
    let resolve: ((value: typeof createdTask) => void) | undefined;
    mocks.create.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    show();
    await chooseExecutionAgent();
    fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: '已核对的周报' } });
    const confirm = screen.getByRole('button', { name: '确认创建' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create.mock.calls[0][0]).toMatchObject({
      name: '已核对的周报',
      agentId: 'execution-agent',
      idempotencyKey: props.idempotencyKey,
      schedule: { kind: 'weekly', weekdays: [5], time: '18:00' }
    });
    await act(async () => resolve?.(createdTask));
    expect(await screen.findByText('任务已创建')).toBeTruthy();
    expect(screen.getByRole('link', { name: '查看任务与当前状态' }).getAttribute('href')).toBe(
      '/automations?id=task-created'
    );
  });
  it('reuses the frozen request after a lost response and a refresh', async () => {
    mocks.create.mockRejectedValueOnce(new Error('连接断开'));
    const page = show();
    await chooseExecutionAgent();
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));
    await screen.findByText('连接断开');
    const first = mocks.create.mock.calls[0][0];
    expect(
      pendingAutomationReview(props.tenantId, props.userId, props.collaborationId)
    ).toMatchObject({
      idempotencyKey: props.idempotencyKey,
      candidate: props.candidate
    });
    expect(
      pendingAutomationReview(props.tenantId, 'another-user', props.collaborationId)
    ).toBeUndefined();
    expect(
      pendingAutomationReview(props.tenantId, props.userId, 'another-collaboration')
    ).toBeUndefined();
    page.unmount();
    show({ candidate: '后来内容已改变' });
    expect((screen.getByLabelText('任务名称') as HTMLInputElement).value).toBe(props.candidate);
    expect((screen.getByLabelText('任务名称') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '重试核对结果' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.create.mock.calls[1][0]).toEqual(first);
    await screen.findByText('任务已创建');
  });
  it('isolates stored submissions between users', async () => {
    mocks.create.mockRejectedValueOnce(new Error('连接断开'));
    const page = show();
    await chooseExecutionAgent();
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));
    await screen.findByText('连接断开');
    page.unmount();
    show({ userId: 'another-user', candidate: '另一位用户的任务' });
    expect((screen.getByLabelText('任务名称') as HTMLInputElement).value).toBe('另一位用户的任务');
    expect((screen.getByLabelText('任务名称') as HTMLInputElement).disabled).toBe(false);
  });
  it('requires a real executor when no default is available but permits a paused draft', async () => {
    mocks.agents = [];
    show();
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));
    expect(screen.getByRole('alert').textContent).toContain('启用前请选择执行智能体');
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('switch', { name: '创建后启用' }));
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledOnce());
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ enabled: false, agentId: undefined });
  });
});
