import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ApiError, type WorkflowExecutionView } from '@keeco/shared/api';

const uploaded = vi.hoisted(() => vi.fn());

vi.mock('./useSessionMonitorRuns', () => ({
  useSessionMonitorRuns: () => ({
    items: [],
    hasNextPage: false,
    isLoading: false,
    error: null,
    refetch: vi.fn()
  })
}));
const refetch = vi.fn();
const fetchNextPage = vi.fn();
let nextPageError = false;

const resolveUnknownEffect = vi.fn();
const refreshCandidate = vi.fn();
const refreshObservation = vi.fn();
let queryError: Error | null = null;
let executions: WorkflowExecutionView[] = [
  {
    id: 'exec-failed-1',
    tenantId: 'tenant-1',
    deliveryId: 'delivery-1',
    runtimeRevisionId: 'runtime-version-1',
    runtimeRevisionDigest:
      'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    workflowPlanDigest: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    rootExecutionId: 'exec-failed-1',
    depth: 0,
    status: 'failed',
    deadline: '2026-07-29T01:00:00Z',
    failureCode: 'model_provider_timeout',
    version: 1,
    createdAt: '2026-07-29T00:00:00Z',
    updatedAt: '2026-07-29T00:01:00Z'
  }
];

vi.mock('./useManagedWorkflowRuns', () => ({
  uploadReceipt: uploaded,
  useSavedAttestation: () => ({
    data: {
      resolution: {
        outcome: 'confirmed_applied',
        reason: '已核验',
        createdAt: '2026-07-29T00:02:00Z',
        receiptRef: 'agent-attachment:receipt-file'
      }
    }
  }),
  useManagedWorkflowPages: () => ({
    items: executions,
    hasNextPage: true,
    isFetchNextPageError: nextPageError,
    isFetchingNextPage: false,
    fetchNextPage,
    isLoading: false,
    error: queryError,
    refetch
  }),
  useManagedWorkflowObservation: () => ({
    refetch: refreshObservation,
    data: {
      execution: executions[0],
      effects: [
        {
          id: 'effect-1',
          nodeRunId: 'node-run-1',
          class: 'external_write',
          status: 'unknown',
          requestDigest: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
          attemptNumber: 2,
          failureCode: 'provider_response_lost',
          version: 4,
          createdAt: '2026-07-29T00:00:00Z',
          updatedAt: '2026-07-29T00:01:00Z'
        }
      ]
    },
    isLoading: false,
    error: null
  }),
  useAttestationCandidate: () => ({
    refetch: refreshCandidate,
    data: {
      effectId: 'effect-1',
      effectKey: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      status: 'unknown',
      version: 4,
      fenceToken: 7,
      requestDigest: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      providerRef: 'plugin/tool@revision-9',
      attemptNumber: 2,
      failureCode: 'provider_response_lost'
    },
    isLoading: false,
    error: null
  }),
  useRecordAttestation: () => ({
    mutateAsync: resolveUnknownEffect,
    isPending: false
  })
}));

import AgentObservabilityPage from './AgentObservabilityPage';

describe('AgentObservabilityPage', () => {
  beforeEach(() => {
    uploaded.mockResolvedValue({
      id: 'receipt-file',
      name: '回执.txt',
      contentDigest: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    });
    queryError = null;
    refetch.mockReset();
    fetchNextPage.mockReset();
    nextPageError = false;
    resolveUnknownEffect.mockReset();
    resolveUnknownEffect.mockResolvedValue({
      created: true,
      effect: { effectKey: 'effect-1', providerRef: 'plugin/tool@revision-9' },
      resolution: {
        outcome: 'confirmed_applied',
        reason: '已核验',
        createdAt: '2026-07-29T00:02:00Z',
        receiptRef: 'agent-attachment:receipt-file'
      }
    });
    executions = [
      {
        id: 'exec-failed-1',
        tenantId: 'tenant-1',
        deliveryId: 'delivery-1',
        runtimeRevisionId: 'runtime-version-1',
        runtimeRevisionDigest:
          'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        workflowPlanDigest:
          'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        rootExecutionId: 'exec-failed-1',
        depth: 0,
        status: 'failed',
        deadline: '2026-07-29T01:00:00Z',
        failureCode: 'model_provider_timeout',
        version: 1,
        createdAt: '2026-07-29T00:00:00Z',
        updatedAt: '2026-07-29T00:01:00Z'
      }
    ];
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: String(query).includes('min-width'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('presents workflow failures without treating them as agent conversation history', () => {
    render(
      <MemoryRouter initialEntries={['/tenant/agent/observability?tid=tenant-1']}>
        <App>
          <AgentObservabilityPage />
        </App>
      </MemoryRouter>
    );

    expect(screen.getByText('运行失败')).toBeTruthy();
    expect(screen.getByText('模型调用超时')).toBeTruthy();
    expect(screen.getByText('runtime-version-1')).toBeTruthy();
    expect(screen.getByText('exec-failed-1')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'exec-failed-1' }).getAttribute('href')).toContain(
      'execution=exec-failed-1'
    );
    expect(screen.getByRole('tab', { name: '全部运行' })).toBeTruthy();
    expect(
      screen.queryByText(/Execution|RuntimeRevision|dead_letter|model_provider_timeout|Trace/)
    ).toBeNull();
  });

  it('distinguishes my pending action from another approver and links to the existing debug execution', () => {
    executions = [
      {
        ...executions[0]!,
        id: 'my-wait',
        status: 'running',
        failureCode: '',
        workflowId: 'flow',
        runtimeAuthority: 'debug',
        attention: { approvals: 1, questions: 0, actionable: 1 }
      },
      {
        ...executions[0]!,
        id: 'their-wait',
        status: 'running',
        failureCode: '',
        attention: { approvals: 1, questions: 0, actionable: 0 }
      }
    ];
    render(
      <MemoryRouter>
        <App>
          <AgentObservabilityPage />
        </App>
      </MemoryRouter>
    );
    expect(screen.getByText('等待他人')).toBeTruthy();
    expect(screen.getByText('等待我处理')).toBeTruthy();
    expect(screen.getByRole('link', { name: '继续调试' }).getAttribute('href')).toBe(
      '/market/workflow?id=flow&execution=my-wait'
    );
    expect(screen.getByText('their-wait')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: '继续调试' })).toHaveLength(1);
  });

  it('does not report zero pending decisions when the current execution has no attention projection', () => {
    executions = [{ ...executions[0]!, status: 'running', failureCode: '' }];
    render(
      <MemoryRouter>
        <App>
          <AgentObservabilityPage />
        </App>
      </MemoryRouter>
    );
    expect(screen.getByText('待确认')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '继续调试' })).toBeNull();
  });

  it('offers a retry when the overview cannot be refreshed', () => {
    queryError = new Error('offline');
    render(
      <MemoryRouter initialEntries={['/tenant/agent/observability?tid=tenant-1']}>
        <App>
          <AgentObservabilityPage />
        </App>
      </MemoryRouter>
    );

    expect(screen.getByText('工作流运行读取失败')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it('keeps loaded records when a later page fails and retries that page', () => {
    queryError = new Error('offline');
    nextPageError = true;
    render(
      <MemoryRouter>
        <App>
          <AgentObservabilityPage />
        </App>
      </MemoryRouter>
    );
    expect(screen.getByText('exec-failed-1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }));
    expect(fetchNextPage).toHaveBeenCalledOnce();
    expect(refetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    expect(fetchNextPage).toHaveBeenCalledTimes(2);
  });

  it('records a final unknown-effect attestation without offering retry or requeue', async () => {
    executions = [
      {
        ...executions[0],
        id: 'exec-unknown-effect',
        failureCode: 'effect_outcome_unknown'
      }
    ];
    render(
      <MemoryRouter initialEntries={['/tenant/agent/observability?tid=tenant-1']}>
        <App>
          <AgentObservabilityPage />
        </App>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: '核验外部结果' }));
    expect(await screen.findByText('操作来源：plugin/tool@revision-9')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /重试|重新排队|恢复执行/ })).toBeNull();

    expect(
      (screen.getByRole('button', { name: /保存核验结果$/ }) as HTMLButtonElement).disabled
    ).toBe(true);
    fireEvent.mouseDown(screen.getByLabelText('核验结论'));
    fireEvent.click(
      await screen.findByText('已确认生效', { selector: '.ant-select-item-option-content' })
    );
    const receipt = new File(['供应商真实回执'], '回执.txt', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('外部回执文件'), { target: { files: [receipt] } });
    await screen.findByText('回执.txt');
    expect(uploaded).toHaveBeenCalledWith(receipt, expect.any(String));
    fireEvent.change(screen.getByLabelText('核验依据'), {
      target: { value: '已通过供应商审计日志确认生效。' }
    });
    await waitFor(() =>
      expect((screen.getByLabelText('外部回执文件') as HTMLInputElement).disabled).toBe(false)
    );
    resolveUnknownEffect.mockRejectedValueOnce(new ApiError(409, 'changed'));
    fireEvent.click(screen.getByRole('button', { name: /保存核验结果$/ }));
    const reload = await screen.findByRole('button', { name: '重新读取证据' });
    expect(
      (screen.getByRole('button', { name: /保存核验结果$/ }) as HTMLButtonElement).disabled
    ).toBe(true);
    expect((screen.getByLabelText('核验依据') as HTMLTextAreaElement).value).toBe(
      '已通过供应商审计日志确认生效。'
    );
    expect(screen.getByText('回执.txt')).toBeTruthy();
    refreshObservation.mockResolvedValue({
      data: { effects: [{ id: 'effect-1', status: 'unknown' }] }
    });
    refreshCandidate.mockResolvedValue({ data: { effectId: 'effect-1' } });
    fireEvent.click(reload);
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: /保存核验结果$/ }) as HTMLButtonElement).disabled
      ).toBe(false)
    );
    fireEvent.click(screen.getByRole('button', { name: /保存核验结果$/ }));

    await waitFor(() => expect(resolveUnknownEffect).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('核验结果已保存')).toBeTruthy();
    expect(resolveUnknownEffect).toHaveBeenCalledWith({
      executionId: 'exec-unknown-effect',
      body: {
        effectKey: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
        resolutionKey: expect.stringMatching(/^effect-resolution:/),
        outcome: 'confirmed_applied',
        expectedVersion: 4,
        expectedFenceToken: 7,
        expectedRequestDigest:
          'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        expectedProviderRef: 'plugin/tool@revision-9',
        receiptRef: 'agent-attachment:receipt-file',
        receiptDigest: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        reason: '已通过供应商审计日志确认生效。'
      }
    });
  });
});
