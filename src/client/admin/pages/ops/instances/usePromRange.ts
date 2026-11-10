import { apiResponse } from '@keeco/shared/api/client';
/**
 * Prometheus 范围查询 hook —— 服务监控图表数据源。
 * 直连同源 `/prometheus/api/v1/query_range`（dev-nginx 已反代 127.0.0.1:9090，实测可用）。
 * 支持：快捷时间窗（MONITOR_RANGES）+ 自定义起止（from/to 覆盖，固定窗口不滚动）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export interface PromRangePoint {
  /** Unix 秒 */
  t: number;
  /** 数值 */
  v: number;
}

export interface TimeRangeOption {
  label: string;
  seconds: number;
  step: string;
}

/** 快捷时间窗：15 秒 ~ 24 小时（step 按窗口自适应） */
export const MONITOR_RANGES: TimeRangeOption[] = [
  { label: '15 秒', seconds: 15, step: '1s' },
  { label: '1 分钟', seconds: 60, step: '5s' },
  { label: '5 分钟', seconds: 300, step: '15s' },
  { label: '30 分钟', seconds: 1800, step: '30s' },
  { label: '1 小时', seconds: 3600, step: '60s' },
  { label: '6 小时', seconds: 21600, step: '300s' },
  { label: '24 小时', seconds: 86400, step: '900s' }
];

interface PromRangeState {
  data: PromRangePoint[] | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

interface PromRangeResponse {
  status: string;
  data?: {
    result?: Array<{ values?: Array<[number, string]> }>;
  };
  error?: string;
}

/**
 * @param query   PromQL 查询，null 时不请求
 * @param seconds 快捷窗口时长（s）；自定义模式传窗口差也可，实际以 from/to 为准
 * @param step    采样步长
 * @param refreshIntervalMs 轮询间隔；<=0 不轮询（自定义历史窗口用）
 * @param from    自定义起始（Unix 秒），null 用 now-seconds
 * @param to      自定义结束（Unix 秒），null 用 now
 */
export function usePromRange(
  query: string | null,
  seconds: number,
  step: string,
  refreshIntervalMs = 60_000,
  from?: number | null,
  to?: number | null
): PromRangeState {
  const [data, setData] = useState<PromRangePoint[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const aborterRef = useRef<AbortController | null>(null);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const customWindow = from !== undefined && from !== null;

  useEffect(() => {
    if (!query) {
      setData(null);
      setError(null);
      return;
    }
    let cancelled = false;
    const aborter = new AbortController();
    aborterRef.current = aborter;
    // 窗口/档位切换立即清空旧数据（避免切档瞬间显示上一个窗口的旧值）
    setData(null);
    setError(null);

    const run = () => {
      const end = to != null ? to : Math.floor(Date.now() / 1000);
      const start = from != null ? from : end - seconds;
      const params = new URLSearchParams({ query, start: String(start), end: String(end), step });
      setLoading(true);
      apiResponse('/prometheus/api/v1/query_range', {
        query: Object.fromEntries(params),
        signal: aborter.signal,
        headers: { Accept: 'application/json' }
      })
        .then((response) => {
          if (!response.ok) throw new Error(`Prometheus ${response.status}`);
          return response.json() as Promise<PromRangeResponse>;
        })
        .then((payload) => {
          if (cancelled) return;
          if (payload.status !== 'success' || !payload.data?.result) {
            throw new Error(payload.error || '查询失败');
          }
          const series = payload.data.result[0];
          const points = (series?.values ?? []).map(([t, v]) => ({ t, v: Number(v) }));
          setData(points.filter((p) => Number.isFinite(p.v)));
          setError(null);
        })
        .catch((cause: unknown) => {
          if (cancelled || (cause instanceof DOMException && cause.name === 'AbortError')) return;
          setError(cause instanceof Error ? cause.message : '查询失败');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };

    run();
    // 自定义历史窗口固定不滚动；快捷窗口才轮询刷新
    const interval = customWindow ? 0 : refreshIntervalMs;
    const timer = interval > 0 ? window.setInterval(run, interval) : null;
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      aborter.abort();
    };
  }, [query, seconds, step, refreshIntervalMs, version, customWindow, from, to]);

  return { data, loading, error, refresh };
}
