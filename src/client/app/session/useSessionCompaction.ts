import { useSessionApi } from './SessionAccess';
import { useEffect, useRef, useState } from 'react';


export function useSessionCompaction(options: {
  sessionId?: string;
  modelId?: string;
  disabled: boolean;
  refresh: () => Promise<unknown>;
}) {
 const { compactSessionContext } = useSessionApi();

  const active = useRef<AbortController | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    setPending(false);
    setStatus('');
    setError(false);
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [options.sessionId]);

  async function start() {
    if (active.current || options.disabled || !options.sessionId || !options.modelId) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError(false);
    setStatus('正在由模型总结并压缩上下文…');
    try {
      const result = await compactSessionContext(
        options.sessionId,
        { modelId: options.modelId },
        controller.signal
      );
      if (active.current !== controller) return;
      setStatus(
        result.status === 'compacted'
          ? '上下文已压缩，原始消息仍保留。'
          : '暂无需要压缩的历史，当前上下文已保留。'
      );
      await options.refresh();
    } catch (cause) {
      if (active.current !== controller) return;
      setError(!controller.signal.aborted);
      setStatus(
        controller.signal.aborted
          ? '已取消本次压缩请求。'
          : cause instanceof Error
            ? cause.message
            : '压缩失败，原始记录已保留，请重试。'
      );
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setPending(false);
      }
    }
  }
  return { pending, status, error, start, cancel: () => active.current?.abort() };
}
