import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createClientCorrelationToken,
  runtimeExecutionsApi,
  workflowApi,
  type WorkflowProductionRelease
} from '@tlaic/shared/api';
import { useRuntimeExecution } from '@tlaic/shared/hooks';
import { useCurrentUser } from '@tlaic/shared/auth';
import { createInitialWorkflowSpec } from '../model/agentDraftFactory';
import { WorkflowReleaseRun } from './WorkflowReleaseRun';

vi.mock('@tlaic/shared/api', () => ({
  createClientCorrelationToken: vi.fn(() => 'attempt-one'),
  workflowApi: { getProductionRevision: vi.fn() },
  runtimeExecutionsApi: { trigger: vi.fn() }
}));
vi.mock('@tlaic/shared/hooks', () => ({ useRuntimeExecution: vi.fn() }));
vi.mock('@tlaic/shared/auth', () => ({ useCurrentUser: vi.fn() }));

const release: WorkflowProductionRelease = {
  id: 'release',
  workflowId: 'workflow',
  revisionId: 'revision',
  revisionDigest: 'sealed-digest',
  runtimeRevisionId: 'published-runtime',
  channel: 'stable',
  releaseNotes: '',
  rolloutConstraints: [],
  createdBy: 'author',
  createdAt: '2026-10-03T00:00:00Z',
  revoked: false
};
const storageKey = 'workflow-release-run:viewer:workflow:release';
function revision() {
  return {
    id: 'revision',
    workflowId: 'workflow',
    digest: 'sealed-digest',
    candidateId: 'candidate',
    decisionId: 'decision',
    createdBy: 'author',
    createdAt: release.createdAt,
    canonicalSpec: createInitialWorkflowSpec({
      key: 'published',
      name: '已发布工作流',
      goal: '',
      sandbox: false
    })
  };
}
function page(onSessionOpened?: () => void) {
  return (
    <MemoryRouter>
      <Routes>
        <Route
          path="/"
          element={<WorkflowReleaseRun release={release} onSessionOpened={onSessionOpened} />}
        />
        <Route path="/session/:id" element={<p>真实会话页面</p>} />
      </Routes>
    </MemoryRouter>
  );
}
function mount(onSessionOpened?: () => void) {
  return render(page(onSessionOpened));
}
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.mocked(useCurrentUser).mockReturnValue({
    id: 'viewer',
    name: '测试用户',
    email: '',
    roles: []
  } as never);
  vi.mocked(workflowApi.getProductionRevision).mockResolvedValue(revision());
  vi.mocked(useRuntimeExecution).mockReturnValue({
    data: undefined,
    isError: false,
    refetch: vi.fn()
  } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('pins the published runtime, submits once and only navigates after reading a real Session', async () => {
  let resolve!: (value: Awaited<ReturnType<typeof runtimeExecutionsApi.trigger>>) => void;
  vi.mocked(runtimeExecutionsApi.trigger).mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const opened = vi.fn();
  const view = mount(opened);
  fireEvent.change(await screen.findByRole('textbox', { name: '本次请求' }), {
    target: { value: '计算 31 乘 23' }
  });
  const button = screen.getByRole('button', { name: '在会话中运行' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(runtimeExecutionsApi.trigger).toHaveBeenCalledOnce();
  expect(runtimeExecutionsApi.trigger).toHaveBeenCalledWith({
    runtimeRevisionId: 'published-runtime',
    triggerId: 'manual',
    kind: 'manual',
    deliveryKey: 'workflow-release:attempt-one',
    payload: { question: '计算 31 乘 23' }
  });
  await act(async () => {
    resolve({ id: 'execution' } as never);
  });
  expect(await screen.findByRole('status')).toBeTruthy();
  expect(screen.queryByText('真实会话页面')).toBeNull();
  expect(opened).not.toHaveBeenCalled();
  expect(JSON.parse(sessionStorage.getItem(storageKey)!).executionId).toBe('execution');
  vi.mocked(useRuntimeExecution).mockReturnValue({
    data: { id: 'execution', sessionId: 'actual-session', status: 'running' }
  } as never);
  // A query update is modelled by rerendering the existing component.
  view.rerender(page(opened));
  expect(await screen.findByText('真实会话页面')).toBeTruthy();
  expect(opened).toHaveBeenCalledOnce();
  expect(sessionStorage.getItem(storageKey)).toBeNull();
});

it('restores an uncertain request after reload and retries its exact payload and delivery key', async () => {
  vi.mocked(runtimeExecutionsApi.trigger).mockRejectedValue(new Error('response lost'));
  const first = mount();
  fireEvent.change(await screen.findByRole('textbox', { name: '本次请求' }), {
    target: { value: '原始请求' }
  });
  fireEvent.click(screen.getByRole('button', { name: '在会话中运行' }));
  expect(await screen.findByText(/启动结果尚未确认/)).toBeTruthy();
  const request = vi.mocked(runtimeExecutionsApi.trigger).mock.calls[0]![0];
  first.unmount();
  mount();
  expect(
    ((await screen.findByRole('textbox', { name: '本次请求' })) as HTMLTextAreaElement).value
  ).toBe('原始请求');
  fireEvent.click(screen.getByRole('button', { name: '重试本次启动' }));
  await waitFor(() => expect(runtimeExecutionsApi.trigger).toHaveBeenCalledTimes(2));
  expect(vi.mocked(runtimeExecutionsApi.trigger).mock.calls[1]![0]).toEqual(request);
  expect(createClientCorrelationToken).toHaveBeenCalledOnce();
});

it('restores the selected trigger schema including zero and false, not the first trigger', async () => {
  const saved = revision();
  saved.canonicalSpec.triggerContract.triggers.push({
    id: 'second',
    kind: 'manual',
    inputSchemaRef: '#/schemas/Other'
  });
  saved.canonicalSpec.graph.schemas.push({
    name: 'Other',
    schema: {
      type: 'object',
      properties: [
        { name: 'count', schema: { type: 'integer', enum: [], properties: [], required: [] } },
        { name: 'enabled', schema: { type: 'boolean', enum: [], properties: [], required: [] } }
      ],
      required: ['count', 'enabled'],
      enum: []
    }
  });
  vi.mocked(workflowApi.getProductionRevision).mockResolvedValue(saved);
  const request = {
    runtimeRevisionId: 'published-runtime',
    triggerId: 'second',
    kind: 'manual',
    deliveryKey: 'original',
    payload: { count: 0, enabled: false }
  };
  sessionStorage.setItem(storageKey, JSON.stringify({ request }));
  vi.mocked(runtimeExecutionsApi.trigger).mockRejectedValue(new Error('response lost'));
  mount();
  expect(
    ((await screen.findByRole('spinbutton', { name: 'count' })) as HTMLInputElement).value
  ).toBe('0');
  expect(screen.getByText('否')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: '本次请求' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试本次启动' }));
  await waitFor(() => expect(runtimeExecutionsApi.trigger).toHaveBeenCalledWith(request));
});

it('does not restore another viewer request', async () => {
  sessionStorage.setItem(
    'workflow-release-run:other:workflow:release',
    JSON.stringify({
      request: { runtimeRevisionId: 'published-runtime', payload: { question: '别人的请求' } }
    })
  );
  mount();
  expect(
    ((await screen.findByRole('textbox', { name: '本次请求' })) as HTMLTextAreaElement).value
  ).toBe('');
  expect(screen.getByRole('button', { name: '在会话中运行' })).toBeTruthy();
});

it('refuses mismatched immutable content without falling back to a draft', async () => {
  vi.mocked(workflowApi.getProductionRevision).mockResolvedValue({
    ...revision(),
    digest: 'other-digest'
  });
  mount();
  expect(await screen.findByText('无法读取此版本，请关闭后重试。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '在会话中运行' })).toBeNull();
  expect(runtimeExecutionsApi.trigger).not.toHaveBeenCalled();
});

it('does not send an empty required request', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中运行' }));
  expect(await screen.findByText('请填写本次请求。')).toBeTruthy();
  expect(runtimeExecutionsApi.trigger).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(storageKey)).toBeNull();
});

it('does not submit when the retry key cannot be retained', async () => {
  mount();
  fireEvent.change(await screen.findByRole('textbox', { name: '本次请求' }), {
    target: { value: '保存失败时不启动' }
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('storage unavailable');
  });
  fireEvent.click(screen.getByRole('button', { name: '在会话中运行' }));
  expect(await screen.findByText('暂时无法保存本次请求，请检查浏览器存储后重试。')).toBeTruthy();
  expect(runtimeExecutionsApi.trigger).not.toHaveBeenCalled();
});

it('retains a late accepted response after closing the panel for recovery', async () => {
  let resolve!: (value: Awaited<ReturnType<typeof runtimeExecutionsApi.trigger>>) => void;
  vi.mocked(runtimeExecutionsApi.trigger).mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const view = mount();
  fireEvent.change(await screen.findByRole('textbox', { name: '本次请求' }), {
    target: { value: '后台已经受理' }
  });
  fireEvent.click(screen.getByRole('button', { name: '在会话中运行' }));
  view.unmount();
  await act(async () => {
    resolve({ id: 'accepted-late' } as never);
  });
  mount();
  expect(await screen.findByText('正在打开会话…')).toBeTruthy();
  expect(useRuntimeExecution).toHaveBeenLastCalledWith('accepted-late', expect.any(Object));
  expect(runtimeExecutionsApi.trigger).toHaveBeenCalledOnce();
});

it('shows a terminal failure as failure and only clears it when the user requests a new run', async () => {
  sessionStorage.setItem(
    storageKey,
    JSON.stringify({
      request: {
        runtimeRevisionId: 'published-runtime',
        triggerId: 'manual',
        payload: { question: '上次请求' }
      },
      executionId: 'failed-execution'
    })
  );
  vi.mocked(useRuntimeExecution).mockReturnValue({
    data: { id: 'failed-execution', status: 'failed' },
    refetch: vi.fn()
  } as never);
  mount();
  expect(await screen.findByText('这次运行未能完成，请检查输入与工作流配置。')).toBeTruthy();
  expect(screen.queryByText('真实会话页面')).toBeNull();
  expect(sessionStorage.getItem(storageKey)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '填写新的请求' }));
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  expect(screen.getByRole('button', { name: '在会话中运行' })).toBeTruthy();
  expect(runtimeExecutionsApi.trigger).not.toHaveBeenCalled();
});
