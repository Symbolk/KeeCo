import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SessionOptimizationView, SessionOptimizationCatalog } from '@keeco/contracts';
import { apiGet, apiCommand } from '@keeco/shared/api';
import { useSessionEventRefresh } from './useSessionEventRefresh';
export function useSessionOptimizations(input: {
  identity: string | null;
  sessionId: string | undefined;
  enabled: boolean;
  eventHead: number;
  hasOtherInteraction: boolean;
}) {
  const [busyId, setBusy] = useState<string>(),
    [error, setError] = useState<string>();
  const base = `/api/v1/sessions/${encodeURIComponent(input.sessionId ?? '')}/optimizations`;
  const scope = `${input.identity}:${input.sessionId}`,
    scopeRef = useRef(scope);
  scopeRef.current = scope;
  const enabled = Boolean(input.identity && input.sessionId && input.enabled);
  const jobs = useQuery({
    queryKey: ['session-optimizations', input.identity, input.sessionId],
    queryFn: () => apiGet<{ optimizations: SessionOptimizationView[] }>(base),
    enabled,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (q) =>
      q.state.error
        ? false
        : q.state.data?.optimizations.some((job) => ['running', 'adopting'].includes(job.state))
          ? 3000
          : 30_000
  });
  const catalog = useQuery({
    queryKey: ['session-optimization-catalog', input.identity, input.sessionId],
    queryFn: () => apiGet<SessionOptimizationCatalog>(`${base}/catalog`),
    enabled:
      enabled &&
      Boolean(jobs.data?.optimizations.some((j) => ['collecting', 'ready'].includes(j.state))),
    retry: false
  });
  const { refetch } = jobs;
  useEffect(() => {
    setBusy(undefined);
    setError(undefined);
  }, [scope]);
  useSessionEventRefresh(enabled, scope, input.eventHead, () => refetch({ cancelRefetch: false }));
  const action = useCallback(
    async (job: SessionOptimizationView, operation: string, body: unknown = {}) => {
      setBusy(job.id);
      setError(undefined);
      try {
        await apiCommand(`${base}/${encodeURIComponent(job.id)}/${operation}`, body);
        if (scopeRef.current === scope) await refetch();
      } catch (cause) {
        if (scopeRef.current === scope)
          setError(cause instanceof Error ? cause.message : '优化操作未完成');
        throw cause;
      } finally {
        if (scopeRef.current === scope) setBusy(undefined);
      }
    },
    [base, refetch, scope]
  );
  const decide = useCallback(
    async (job: SessionOptimizationView, decision: 'adopt' | 'keep', text?: string) => {
      if (!job.review) return;
      await action(job, 'decision', {
        reviewId: job.review.id,
        digest: job.review.digest,
        decision,
        ...(text ? { text } : {})
      });
    },
    [action]
  );
  const onHumanInput = useCallback(
    async (text: string) => {
      const value = text.trim().replace(/[。！!]+$/, '');
      const adopt = ['确认采用优化', '采用优化结果'].includes(value),
        keep = ['保留原版本', '不采用优化'].includes(value);
      if ((!adopt && !keep) || input.hasOtherInteraction) return false;
      const pending =
        jobs.data?.optimizations.filter((j) => ['reviewing', 'adopting'].includes(j.state)) ?? [];
      if (!pending.length) return false;
      if (pending.length !== 1) throw new Error('有多个优化结果，请使用对应卡片确认。');
      await decide(pending[0]!, adopt ? 'adopt' : 'keep', text);
      return true;
    },
    [jobs.data, input.hasOtherInteraction, decide]
  );
  return {
    loaded: jobs.isSuccess && jobs.isFetchedAfterMount,
    jobs: jobs.data?.optimizations ?? [],
    catalog: catalog.data,
    busyId,
    error,
    onHumanInput,
    action: (job: SessionOptimizationView, operation: string, body?: unknown) => {
      void action(job, operation, body).catch(() => {});
    },
    decide: (job: SessionOptimizationView, decision: 'adopt' | 'keep') => {
      void decide(job, decision).catch(() => {});
    },
    async createSuite(body: unknown) {
      const result = await apiCommand<{ id: string; name: string }>(`${base}/suites`, body);
      await catalog.refetch();
      return result;
    }
  };
}
