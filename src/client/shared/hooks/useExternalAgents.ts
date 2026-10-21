import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, ApiError } from '../api';
import type { ExternalAgentCatalog } from '@keeco/contracts';

export function useExternalAgents(
  enabled = true,
  view: 'execution' | 'installation' = 'execution'
) {
  const [data, setData] = useState<ExternalAgentCatalog>();
  const [settled, setSettled] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    if (!enabled) {
      setData(undefined);
      setSettled(true);
      return;
    }
    setLoading(true);
    setSettled(false);
    setError(undefined);
    try {
      const result = await apiGet<ExternalAgentCatalog>('/api/v1/external-agents', {
        ...(view === 'installation' ? { query: { view: 'installation' } } : {})
      });
      if (request === generation.current) setData(result);
    } catch (error) {
      if (request !== generation.current) return;
      setData(undefined);
      if (!(error instanceof ApiError && [404, 501].includes(error.status)))
        setError('本地智能体扫描失败，请重新扫描。');
    } finally {
      if (request === generation.current) {
        setLoading(false);
        setSettled(true);
      }
    }
  }, [enabled, view]);
  useEffect(() => {
    void refresh();
    const update = () => {
      void refresh();
    };
    window.addEventListener('focus', update);
    window.addEventListener('keeco:authorizations-changed', update);
    window.addEventListener('keeco:external-agents-changed', update);
    return () => {
      generation.current++;
      window.removeEventListener('focus', update);
      window.removeEventListener('keeco:authorizations-changed', update);
      window.removeEventListener('keeco:external-agents-changed', update);
    };
  }, [refresh]);
  return { data, loading, settled, error, refresh };
}
