import { apiResponse } from '@keeco/shared/api/client';
/**
 * Prometheus 瞬时查询 hook —— 服务健康状态（up 指标）轮询。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

interface PromInstantState {
  /** 查询结果第一个值（数字）。无序列返回 null */
  value: number | null;
  loading: boolean;
  refresh: () => void;
}

export function usePromInstant(query: string | null, refreshIntervalMs = 10_000): PromInstantState {
  const [value, setValue] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);
  const aborterRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!query) {
      setValue(null);
      return;
    }
    let cancelled = false;
    const aborter = new AbortController();
    aborterRef.current = aborter;

    const run = () => {
      const params = new URLSearchParams({ query });
      setLoading(true);
      apiResponse('/prometheus/api/v1/query', {
        query: Object.fromEntries(params),
        signal: aborter.signal,
        headers: { Accept: 'application/json' }
      })
        .then((response) => {
          if (!response.ok) throw new Error(`Prometheus ${response.status}`);
          return response.json() as Promise<{
            status: string;
            data?: { result?: Array<{ value: [number, string] }> };
            error?: string;
          }>;
        })
        .then((payload) => {
          if (cancelled) return;
          if (payload.status !== 'success' || !payload.data?.result) {
            throw new Error(payload.error || '查询失败');
          }
          const first = payload.data.result[0];
          setValue(first ? Number(first.value[1]) : null);
        })
        .catch((cause: unknown) => {
          if (cancelled || (cause instanceof DOMException && cause.name === 'AbortError')) return;
          setValue(null);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };

    run();
    const timer = refreshIntervalMs > 0 ? window.setInterval(run, refreshIntervalMs) : null;
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      aborter.abort();
    };
  }, [query, refreshIntervalMs, version]);

  return { value, loading, refresh };
}
