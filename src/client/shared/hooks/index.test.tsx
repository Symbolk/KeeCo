import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useCreateUser,
  useCollaborationRun,
  useCollaborationRuns,
  useCollaborationState,
  useObservabilitySummary,
  usePlatformModelSpecs,
  useProviderRoutes,
  useMatter,
  useMatterFacts,
  useMatterReentry,
  useMarkMatterViewed,
  useRecordMatterFact,
  useSelfSkillAsset,
  useSelfSkill,
  useSelfSkillRevision,
  useUsers,
  useSelfExecutionModels
} from './index';
import { queryKeys } from './queryKeys';
import type {
  CollaborationRunView,
  CollaborationStateView,
  CollaborationRunHistoryItemView
} from '../api';
import { setActiveTenantScope } from '../api/tenantScope';
import * as collaborationRuntime from '../api/collaborationRuntime';
import * as collaborationChannel from '../api/collaborationChannel';
import { ApiError, collaborationRunsApi } from '../api';

function wrapper(qc: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
}

const fetchMock = vi.fn();

describe('H2 hooks', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    setActiveTenantScope('Tenant123456');
  });
  afterEach(() => {
    cleanup();
    focusManager.setFocused(undefined);
    fetchMock.mockReset();
    setActiveTenantScope(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function makeClient() {
    return new QueryClient({ defaultOptions: { queries: { retry: false } } });
  }

  it('shares the lightweight execution directory and invalidates it with model grants', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    const client = makeClient();
    const first = renderHook(() => useSelfExecutionModels(), { wrapper: wrapper(client) });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    const second = renderHook(() => useSelfExecutionModels(), { wrapper: wrapper(client) });
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('view=execution');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.selfModels });
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(['run', 'history'] as const)(
    'recovers an initial %s read failure with no further socket events',
    async (kind) => {
      vi.useFakeTimers();
      focusManager.setFocused(true);
      vi.spyOn(collaborationRuntime, 'subscribeCollaboration').mockResolvedValue(undefined);
      vi.spyOn(collaborationChannel, 'subscribeCollaborationEvents').mockReturnValue(
        () => undefined
      );
      const terminal = {
        collaborationId: 'read-recovery',
        runId: 'read-recovery-run',
        status: 'succeeded',
        strategy: 'direct',
        presentation: {
          lifecycle: 'terminal',
          stage: 3,
          label: '已完成',
          detail: '',
          activity: '',
          tone: 'succeeded',
          allowedActions: []
        },
        goal: { id: 'g', title: '日常交流', outcome: '直接回复', successCriteria: [] },
        steps: [],
        result: { answer: '我们先一起理清手头的事情。' },
        createdAt: '2026-09-13T01:00:00Z',
        updatedAt: '2026-09-13T01:00:05Z'
      } as unknown as CollaborationRunView;
      const read = vi.spyOn(collaborationRunsApi, kind === 'run' ? 'run' : 'state');
      read.mockRejectedValueOnce(new ApiError(503, 'temporarily unavailable'));
      read.mockResolvedValueOnce(
        (kind === 'run'
          ? terminal
          : {
              collaborationId: terminal.collaborationId,
              runs: [terminal],
              hasMoreRuns: false
            }) as never
      );
      const qc = makeClient();
      try {
        const { result, unmount } = renderHook(
          () => {
            const current = useCollaborationRun(terminal.collaborationId, terminal.runId, {
              enabled: kind === 'run'
            });
            const history = useCollaborationState(terminal.collaborationId, {
              enabled: kind === 'history'
            });
            return { ...(kind === 'run' ? current : history) };
          },
          { wrapper: wrapper(qc) }
        );
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20);
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1);
        });
        expect(result.current.isError).toBe(true);
        expect(read).toHaveBeenCalledTimes(1);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5020);
        });
        expect(result.current.isSuccess).toBe(true);
        expect(read).toHaveBeenCalledTimes(2);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(15000);
        });
        expect(read).toHaveBeenCalledTimes(2);
        unmount();
      } finally {
        qc.clear();
        vi.useRealTimers();
      }
    }
  );

  it('ends a hanging collaboration history read instead of loading forever', async () => {
    vi.useFakeTimers();
    vi.spyOn(collaborationRuntime, 'subscribeCollaboration').mockResolvedValue(undefined);
    vi.spyOn(collaborationChannel, 'subscribeCollaborationEvents').mockReturnValue(() => undefined);
    const read = vi.spyOn(collaborationRunsApi, 'state').mockImplementation(
      (_collaborationId, _page, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new ApiError(0, '网络请求失败，请检查后端服务是否可用'));
          });
        })
    );
    const qc = makeClient();
    const { result, unmount } = renderHook(() => useCollaborationState('hanging-history'), {
      wrapper: wrapper(qc)
    });
    expect(result.current.isLoading).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_001);
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(true);
    unmount();
    qc.clear();
    vi.useRealTimers();
  });

  it.each([401, 403, 404])(
    'does not repeatedly poll an inaccessible run after HTTP %i',
    async (status) => {
      vi.useFakeTimers();
      focusManager.setFocused(true);
      vi.spyOn(collaborationRuntime, 'subscribeCollaboration').mockResolvedValue(undefined);
      const read = vi
        .spyOn(collaborationRunsApi, 'run')
        .mockRejectedValue(new ApiError(status, 'unavailable'));
      const qc = makeClient();
      try {
        const { unmount } = renderHook(
          () => useCollaborationRun('owned-collaboration', 'inaccessible-run'),
          { wrapper: wrapper(qc) }
        );
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20000);
        });
        expect(read).toHaveBeenCalledTimes(1);
        unmount();
      } finally {
        qc.clear();
        vi.useRealTimers();
      }
    }
  );

  it('refreshes current facts, pending decisions and matter versions after confirmation without reloading', async () => {
    let confirmed = false;
    const entry = (validity: string) => ({
      summary: '发布日期 10/18',
      sourceRef: 'proposal-message',
      at: '2026-09-10T09:00:00Z',
      validity
    });
    fetchMock.mockImplementation(async (input, init) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/self/v1/matter-facts' && init?.method === 'POST') confirmed = true;
      const data =
        path === '/api/self/v1/matter-reentry'
          ? {
              cursor: {
                seenFactRevision: 0,
                seenEventSequence: 0,
                latestEventSequence: 2,
                requiresReadRefresh: false
              },
              sections: confirmed
                ? [{ kind: 'still_effective', entries: [entry('effective')] }]
                : [{ kind: 'pending_decisions', entries: [entry('candidate')] }]
            }
          : path === '/api/self/v1/matter'
            ? { matterId: 'matter-1', rowVersion: confirmed ? 2 : 1 }
            : { data: [entry(confirmed ? 'effective' : 'candidate')] };
      return new Response(JSON.stringify(data), { status: 200 });
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } }
    });
    const { result } = renderHook(
      () => ({
        facts: useMatterFacts('matter-1'),
        reentry: useMatterReentry('matter-1'),
        detail: useMatter('matter-1'),
        confirm: useRecordMatterFact()
      }),
      { wrapper: wrapper(client) }
    );
    await waitFor(() => {
      expect(result.current.reentry.data?.sections[0].kind).toBe('pending_decisions');
      expect(result.current.detail.data?.rowVersion).toBe(1);
      expect(result.current.facts.data?.data[0].validity).toBe('candidate');
    });
    await act(async () => {
      await result.current.confirm.mutateAsync({
        matterId: 'matter-1',
        kind: 'date',
        key: 'release.date',
        summary: '发布日期 10/18',
        sourceRef: 'proposal-message',
        confirm: true,
        supersedes: 'proposal-1'
      });
    });
    await waitFor(() => {
      expect(result.current.facts.data?.data[0].validity).toBe('effective');
      expect(result.current.reentry.data?.sections[0].kind).toBe('still_effective');
      expect(result.current.detail.data?.rowVersion).toBe(2);
    });
  });

  it('acknowledges the displayed snapshot and refreshes later arrivals without reading them', async () => {
    let latest = 12;
    let seen = 0;
    let submitted: unknown;
    fetchMock.mockImplementation(async (input, init) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/self/v1/matter-reentry/viewed') {
        // A new event lands while the user acknowledges the earlier snapshot.
        latest = 13;
        submitted = JSON.parse(init.body);
        seen = (submitted as { throughEventSequence: number }).throughEventSequence;
      }
      const cursor = {
        seenFactRevision: 99,
        seenEventSequence: seen,
        latestEventSequence: latest,
        requiresReadRefresh: false
      };
      return new Response(
        JSON.stringify(
          path.endsWith('/viewed')
            ? cursor
            : {
                cursor,
                sections: [
                  {
                    kind: 'changed',
                    entries: [
                      {
                        summary: '新增交接说明',
                        sourceRef: `event-${latest}`,
                        at: '2026-09-10T09:00:00Z',
                        validity: 'candidate',
                        eventSequence: latest
                      }
                    ]
                  }
                ]
              }
        ),
        { status: 200 }
      );
    });
    const { result } = renderHook(
      () => ({ reentry: useMatterReentry('matter-1'), mark: useMarkMatterViewed() }),
      { wrapper: wrapper(makeClient()) }
    );
    await waitFor(() => expect(result.current.reentry.data?.cursor.latestEventSequence).toBe(12));
    expect(submitted).toBeUndefined();
    const throughEventSequence = result.current.reentry.data!.cursor.latestEventSequence;
    await act(async () => {
      await result.current.mark.mutateAsync({ matterId: 'matter-1', throughEventSequence });
    });
    await waitFor(() => expect(result.current.reentry.data?.cursor.latestEventSequence).toBe(13));
    expect(submitted).toEqual({ matterId: 'matter-1', throughEventSequence: 12 });
    expect(result.current.reentry.data?.cursor.seenEventSequence).toBe(12);
    expect(result.current.reentry.data?.sections[0].entries[0].eventSequence).toBe(13);
  });

  it.each([false, true])(
    'coalesces unknown-run events during slow history reads (leave=%s)',
    async (leave) => {
      let handlers: collaborationRuntime.CollaborationRunHandlers | undefined;
      vi.spyOn(collaborationRuntime, 'subscribeCollaboration').mockImplementation(
        async (_id, _signal, callbacks) => {
          if (typeof callbacks !== 'function') handlers = callbacks;
        }
      );
      const empty = {
        collaborationId: 'slow-history',
        runs: [],
        hasMoreRuns: false
      } as unknown as CollaborationStateView;
      const completed = {
        runId: 'new-run',
        collaborationId: 'slow-history',
        message: '继续整理会议材料',
        createdAt: '2026-09-13T01:00:00Z',
        updatedAt: '2026-09-13T01:01:00Z',
        status: 'succeeded',
        presentation: { lifecycle: 'terminal' },
        result: { answer: '材料已交付' }
      } as unknown as CollaborationRunHistoryItemView;
      let finishRead!: (state: CollaborationStateView) => void;
      const read = vi
        .spyOn(collaborationRunsApi, 'state')
        .mockResolvedValueOnce(empty)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishRead = resolve;
            })
        )
        .mockResolvedValue({ ...empty, runs: [completed] });
      const qc = makeClient();
      const { result, unmount } = renderHook(() => useCollaborationState('slow-history'), {
        wrapper: wrapper(qc)
      });
      await waitFor(() => expect(result.current.data).toBeTruthy());
      act(() =>
        handlers?.onRun({
          ...completed,
          presentation: { ...completed.presentation, lifecycle: 'active' }
        })
      );
      await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      act(() => {
        for (let index = 0; index < 30; index += 1) handlers?.onRun(completed);
      });
      expect(read).toHaveBeenCalledTimes(2);
      if (leave) unmount();
      await act(async () => {
        finishRead(empty);
      });
      if (leave) {
        expect(read).toHaveBeenCalledTimes(2);
      } else {
        await waitFor(() => expect(result.current.data?.runs[0]?.status).toBe('succeeded'));
        expect(result.current.data?.runs[0]?.message).toBe('继续整理会议材料');
        expect(read).toHaveBeenCalledTimes(3);
      }
    }
  );

  it('loads earlier pages, retries failed reads, and retains them after refresh and collaboration switches', async () => {
    vi.spyOn(collaborationRuntime, 'subscribeCollaboration').mockResolvedValue(undefined);
    const run = (runId: string, hour: number) =>
      ({
        runId,
        message: runId,
        createdAt: new Date(Date.UTC(2026, 8, 10, hour)).toISOString(),
        updatedAt: new Date(Date.UTC(2026, 8, 10, hour)).toISOString()
      }) as CollaborationRunHistoryItemView;
    const older = run('older', 1);
    const recent = run('recent', 2);
    const newest = run('newest', 3);
    const initial = {
      collaborationId: 'history',
      runs: [recent],
      hasMoreRuns: true,
      nextRunCursor: { createdAt: recent.createdAt, runId: recent.runId }
    } as CollaborationStateView;
    const reply = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
    fetchMock.mockResolvedValueOnce(reply(initial));
    const qc = makeClient();
    const { result, rerender } = renderHook(({ id }) => useCollaborationState(id), {
      initialProps: { id: 'history' },
      wrapper: wrapper(qc)
    });
    await waitFor(() => expect(result.current.data?.runs).toHaveLength(1));
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    act(() => result.current.loadEarlierRuns());
    await waitFor(() => expect(result.current.earlierRunsError).toBeTruthy());
    expect(result.current.data?.runs).toEqual([recent]);
    fetchMock.mockResolvedValueOnce(
      reply({ ...initial, runs: [older], hasMoreRuns: false, nextRunCursor: undefined })
    );
    act(() => result.current.loadEarlierRuns());
    await waitFor(() => expect(result.current.data?.runs).toEqual([older, recent]));
    expect(result.current.earlierRunsError).toBeNull();
    const request = new URL(String(fetchMock.mock.calls[2][0]), 'http://localhost');
    expect(request.searchParams.get('beforeRunId')).toBe(recent.runId);
    expect(request.searchParams.get('beforeCreatedAt')).toBe(recent.createdAt);
    fetchMock.mockResolvedValueOnce(reply({ ...initial, runs: [recent, newest] }));
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.data?.runs).toEqual([older, recent, newest]));
    expect(result.current.data?.hasMoreRuns).toBe(false);

    // A late page belongs to its original query key after navigation.
    qc.setQueryData(queryKeys.collaborationRuns.detail('history'), initial);
    await waitFor(() => expect(result.current.data?.hasMoreRuns).toBe(true));
    let finishPage: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishPage = resolve;
        })
    );
    act(() => result.current.loadEarlierRuns());
    await waitFor(() => expect(result.current.isLoadingEarlierRuns).toBe(true));
    fetchMock.mockResolvedValueOnce(
      reply({ ...initial, collaborationId: 'other', runs: [newest] })
    );
    rerender({ id: 'other' });
    await waitFor(() => expect(result.current.data?.collaborationId).toBe('other'));
    await act(async () => {
      finishPage(
        reply({ ...initial, runs: [older], hasMoreRuns: false, nextRunCursor: undefined })
      );
    });
    await waitFor(() =>
      expect(
        qc.getQueryData<CollaborationStateView>(queryKeys.collaborationRuns.detail('history'))?.runs
      ).toEqual([older, recent])
    );
    expect(result.current.data?.runs).toEqual([newest]);
    expect(result.current.isLoadingEarlierRuns).toBe(false);
  });

  it('applies a title received during initial hydration without overwriting messages', async () => {
    let handlers: collaborationRuntime.CollaborationRunHandlers | undefined;
    vi.spyOn(collaborationRuntime, 'subscribeCollaboration').mockImplementation(
      async (_id, _signal, value) => {
        if (typeof value !== 'function') handlers = value;
      }
    );
    let finishFetch: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishFetch = resolve;
        })
    );
    const qc = makeClient();
    const listKey = queryKeys.collaborationRuns.list(20);
    qc.setQueryData(listKey, {
      data: [
        { collaborationId: 'title-one', title: '新的协作', message: '请整理会议纪要原文' },
        { collaborationId: 'title-two', title: '另一协作', message: '不要改变' }
      ]
    });
    const { result } = renderHook(() => useCollaborationState('title-one'), {
      wrapper: wrapper(qc)
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    act(() => {
      handlers?.onTitle?.('会议纪要');
    });
    act(() => {
      finishFetch(
        new Response(
          JSON.stringify({
            collaborationId: 'title-one',
            title: '新的协作',
            runs: [{ message: '请整理会议纪要原文' }]
          }),
          { status: 200 }
        )
      );
    });
    await waitFor(() => expect(result.current.data?.title).toBe('会议纪要'));
    expect(result.current.data?.runs[0].message).toBe('请整理会议纪要原文');
    expect(qc.getQueryData(listKey)).toEqual({
      data: [
        { collaborationId: 'title-one', title: '会议纪要', message: '请整理会议纪要原文' },
        { collaborationId: 'title-two', title: '另一协作', message: '不要改变' }
      ]
    });
  });

  it('keeps seeded sidebar titles and later human renames live without opening their collaboration', async () => {
    let handlers: collaborationRuntime.CollaborationRunHandlers | undefined;
    let signal: AbortSignal | undefined;
    const subscribe = vi
      .spyOn(collaborationRuntime, 'subscribeCollaboration')
      .mockImplementation(async (_id, value, callbacks) => {
        if (_id === 'title-pending') {
          signal = value;
          if (typeof callbacks !== 'function') handlers = callbacks;
        }
      });
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              collaborationId: 'title-pending',
              title: '请帮我生成本周项目周报…',
              createdAt: new Date().toISOString(),
              message: '请生成项目周报'
            },
            {
              collaborationId: 'title-ready',
              title: '已生成标题',
              createdAt: '2025-01-01T00:00:00Z',
              message: '另外一条消息'
            }
          ]
        }),
        { status: 200 }
      )
    );
    const qc = makeClient();
    const { result, unmount } = renderHook(() => useCollaborationRuns(), { wrapper: wrapper(qc) });
    await waitFor(() => expect(subscribe).toHaveBeenCalledTimes(1));
    expect(subscribe.mock.calls[0][0]).toBe('title-pending');
    act(() => {
      handlers?.onTitle?.('项目周报');
    });
    await waitFor(() => expect(result.current.data?.data[0].title).toBe('项目周报'));
    expect(result.current.data?.data[0].message).toBe('请生成项目周报');
    expect(signal?.aborted).toBe(false);
    act(() => {
      handlers?.onTitle?.('项目组确认的周报');
    });
    await waitFor(() => expect(result.current.data?.data[0].title).toBe('项目组确认的周报'));
    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('forwards a newly promoted run snapshot to the active collaboration consumer', async () => {
    let handlers: collaborationRuntime.CollaborationRunHandlers | undefined;
    vi.spyOn(collaborationRuntime, 'subscribeCollaboration').mockImplementation(
      async (_id, _signal, value) => {
        if (typeof value !== 'function') handlers = value;
      }
    );
    const current = {
      collaborationId: 'collaboration-promoted',
      runId: 'run-current',
      status: 'succeeded',
      strategy: 'adaptive',
      presentation: {
        lifecycle: 'terminal',
        stage: 3,
        label: '已完成',
        detail: '已完成',
        activity: '已完成',
        tone: 'success',
        allowedActions: []
      },
      goal: { id: 'goal-current', title: '当前轮', outcome: '', successCriteria: [] },
      steps: [],
      usage: {
        tokens: 0,
        promptTokens: 0,
        completionTokens: 0,
        cacheHitTokens: 0,
        costMicros: 0,
        maxTokens: 0,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      createdAt: '2026-08-31T10:00:00Z',
      updatedAt: '2026-08-31T10:00:01Z'
    } as unknown as CollaborationRunView;
    const promoted = {
      ...current,
      runId: 'run-promoted',
      status: 'running',
      presentation: { ...current.presentation, lifecycle: 'active', stage: 2 },
      createdAt: '2026-08-31T10:01:00Z',
      updatedAt: '2026-08-31T10:01:01Z'
    } as unknown as CollaborationRunView;
    const onRun = vi.fn();
    const qc = makeClient();
    qc.setQueryData(
      queryKeys.collaborationRuns.run(current.collaborationId, current.runId),
      current
    );
    renderHook(
      () =>
        useCollaborationRun(
          current.collaborationId,
          current.runId,
          { staleTime: Number.POSITIVE_INFINITY },
          { onRun }
        ),
      { wrapper: wrapper(qc) }
    );
    await waitFor(() => expect(handlers).toBeDefined());
    act(() => handlers?.onRun(promoted));

    expect(onRun).toHaveBeenCalledWith(promoted);
    expect(
      qc.getQueryData(queryKeys.collaborationRuns.run(promoted.collaborationId, promoted.runId))
    ).toBe(promoted);
  });

  it('useUsers unwraps the {data: [...]} envelope', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'u1',
              tenantId: 't1',
              email: 'a@b.c',
              displayName: 'A',
              status: 'active',
              createdAt: '',
              updatedAt: ''
            }
          ]
        }),
        { status: 200 }
      )
    );
    const qc = makeClient();
    const { result } = renderHook(() => useUsers(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.[0]?.email).toBe('a@b.c');
  });

  it('refreshes platform model assets on focus after an out-of-band catalog migration', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'zai/glm-5.2', releaseDate: null }] }), {
          status: 200
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: [{ id: 'zai/glm-5.2', releaseDate: '2026-06-16' }] }), {
          status: 200
        })
      );
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false }
      }
    });
    focusManager.setFocused(false);
    const { result } = renderHook(() => usePlatformModelSpecs(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.[0]?.releaseDate).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => focusManager.setFocused(true));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
    expect(result.current.error).toBeNull();
    expect(result.current.data?.[0]?.releaseDate).toBe('2026-06-16');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('refreshes a fresh platform model asset cache when the page mounts', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ id: 'zai/glm-5.2', releaseDate: '2026-06-16' }] }), {
        status: 200
      })
    );
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: 30_000, refetchOnWindowFocus: false }
      }
    });
    qc.setQueryData(queryKeys.platformModelSpecs.all, [{ id: 'zai/glm-5.2', releaseDate: null }]);

    const { result } = renderHook(() => usePlatformModelSpecs(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.data?.[0]?.releaseDate).toBe('2026-06-16'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('useCreateUser invalidates users and default-password status', async () => {
    const qc = makeClient();
    qc.setQueryData(['users'], [{ id: 'old' }]);
    qc.setQueryData(['settings', 'defaultInitialPassword'], { configured: false });

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: 'new' }), { status: 201 }));
    const { result } = renderHook(() => useCreateUser(), { wrapper: wrapper(qc) });

    await result.current.mutateAsync({
      email: 'x@y.z',
      displayName: 'X',
      role: 'member'
    });

    expect(qc.getQueryState(['users'])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(['settings', 'defaultInitialPassword'])?.isInvalidated).toBe(true);
  });

  it('surfaces ApiError on failure', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'boom' }), { status: 500 })
    );
    const qc = makeClient();
    const { result } = renderHook(() => useUsers(), { wrapper: wrapper(qc) });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('boom');
  });

  it('does not fetch self capability details until their identifiers exist', () => {
    const qc = makeClient();

    renderHook(
      () => {
        useSelfSkill(undefined, { enabled: true });
        useSelfSkillRevision(undefined, { enabled: true });
        useSelfSkillAsset(undefined, { enabled: true });
      },
      { wrapper: wrapper(qc) }
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('useProviderRoutes loads the catalog route candidates', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'route0000001',
              tenantId: 'tenant000001',
              modelCatalogId: 'model0000001',
              providerId: 'provider0001',
              upstreamModelId: 'gpt-5',
              priority: 100,
              weight: 100,
              complianceTags: [],
              status: 'enabled',
              routeKind: 'catalog_default',
              createdAt: '2026-07-12T00:00:00Z',
              updatedAt: '2026-07-12T00:00:00Z'
            }
          ]
        }),
        { status: 200 }
      )
    );
    const qc = makeClient();
    const { result } = renderHook(() => useProviderRoutes('model0000001'), {
      wrapper: wrapper(qc)
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.[0]?.routeKind).toBe('catalog_default');
    const requestURL = new URL(String(fetchMock.mock.calls[0]?.[0]), 'http://localhost');
    expect(requestURL.pathname).toBe('/api/v1/models/routes');
    expect(requestURL.searchParams.get('id')).toBe('model0000001');
  });

  it('does not automatically retry an unavailable provider route list', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ code: 'database_error', error: '路由暂不可用' }), {
          status: 500
        })
      )
    );
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: 3, retryDelay: 0 } }
    });
    const { result } = renderHook(() => useProviderRoutes('model0000001'), {
      wrapper: wrapper(qc)
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('normalizes partial observability summaries so pages can render during mixed deploys', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          scope: 'platform',
          generatedAt: '2026-06-25T00:00:00Z',
          healthScore: {},
          capacity: {
            runningInstances: 3
          },
          prometheus: {
            metricsEnabled: true
          }
        }),
        { status: 200 }
      )
    );
    const qc = makeClient();
    const { result } = renderHook(() => useObservabilitySummary('platform'), {
      wrapper: wrapper(qc)
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.capacity.runningInstances).toBe(3);
    expect(result.current.data?.capacity.activeUsers).toBe(0);
    expect(result.current.data?.healthScore).toEqual({
      score: 0,
      label: 'unknown',
      tone: 'orange',
      reasons: [],
      source: 'missing'
    });
    expect(result.current.data?.prometheus.metricsEnabled).toBe(true);
    expect(result.current.data?.prometheus.metricNames).toEqual([]);
    expect(result.current.data?.hostMetrics).toEqual([]);
    expect(result.current.data?.alerts).toEqual([]);
    expect(result.current.data?.trends).toEqual([]);
    expect(result.current.data?.notificationChannelTypes).toEqual([]);
  });

  it('does not automatically retry an unavailable observability summary', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ code: 'alertmanager_unavailable', error: '服务暂不可用' }), {
          status: 503
        })
      )
    );
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: 3, retryDelay: 0 } }
    });
    const { result } = renderHook(() => useObservabilitySummary('tenant'), {
      wrapper: wrapper(qc)
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
