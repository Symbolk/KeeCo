interface AdaptiveState<TData> {
  lastStamp: number;
  lastData: TData | undefined;
  delayMs: number;
}

export interface AdaptiveRefetchOptions<TData> {
  activeMs: number;
  maxMs: number;
  isActive?: (data: TData | undefined) => boolean;
}

/**
 * Dynamic TanStack Query `refetchInterval` callback that polls at `activeMs`
 * while work is active or data is changing, and backs off exponentially up
 * to `maxMs` when repeated polls return structurally identical results or errors.
 */
export function adaptiveRefetchInterval<TData = unknown>(options: AdaptiveRefetchOptions<TData>) {
  const { activeMs, maxMs, isActive } = options;
  const states = new WeakMap<object, AdaptiveState<TData>>();
  return (query: {
    state: {
      data: TData | undefined;
      dataUpdatedAt: number;
      errorUpdatedAt: number;
      status: string;
    };
  }): number => {
    const data = query.state.data;
    const stamp = Math.max(query.state.dataUpdatedAt, query.state.errorUpdatedAt);
    const activeNow = Boolean(isActive?.(data));
    const entry = states.get(query);
    if (activeNow) {
      states.set(query, { lastStamp: stamp, lastData: data, delayMs: activeMs });
      return activeMs;
    }
    if (!entry) {
      states.set(query, { lastStamp: stamp, lastData: data, delayMs: activeMs });
      return activeMs;
    }
    if (stamp === entry.lastStamp) {
      return entry.delayMs;
    }
    if (query.state.status === 'success' && data !== entry.lastData) {
      entry.delayMs = activeMs;
    } else {
      entry.delayMs = Math.min(maxMs, entry.delayMs * 2);
    }
    entry.lastStamp = stamp;
    entry.lastData = data;
    return entry.delayMs;
  };
}
