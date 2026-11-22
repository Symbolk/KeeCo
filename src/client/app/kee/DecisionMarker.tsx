import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { KeeEvent } from '@keeco/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '@keeco/components/basic/Controls';
import { createHighlight } from '../../shared/api/highlights';
import { notifyHighlightsChanged } from '../session/highlightsShared';
import { pathTo, useEvents } from './KeeSessionFeed';

const ReceivedDecisions = createContext<ReadonlyMap<string, KeeEvent> | undefined>(undefined);

export function DecisionMarkers({
  sessionId,
  revision,
  children
}: {
  sessionId: string;
  revision: number;
  children: ReactNode;
}) {
  const query = useEvents(sessionId, revision);
  const byInput = useMemo(() => {
    const result = new Map<string, KeeEvent>();
    if (!query.isError)
      for (const event of query.data?.events ?? []) {
        if (event.state === 'received' && event.evidence[0])
          result.set(event.evidence[0].inputId, event);
      }
    return result;
  }, [query.data, query.isError]);
  return <ReceivedDecisions.Provider value={byInput}>{children}</ReceivedDecisions.Provider>;
}

export function DecisionMarker({
  sessionId,
  itemId,
  inputId
}: {
  sessionId: string;
  itemId: string;
  inputId: string;
}) {
  const client = useQueryClient();
  const existing = useContext(ReceivedDecisions)?.get(inputId);
  const mutation = useMutation({
    mutationFn: async () => {
      const result = await createHighlight({
        scope: { kind: 'session', sessionId },
        type: 'decision',
        source: { kind: 'session_item', sessionId, itemId }
      });
      if (result.type !== 'decision') throw new Error('这条留言已有其他类型的收藏。');
      notifyHighlightsChanged();
      await client.invalidateQueries({ queryKey: ['kee-events'] });
    }
  });
  if (existing)
    return (
      <Link className="sess-text-button" to={pathTo(existing, false, inputId)}>
        会话决定
      </Link>
    );
  return (
    <>
      <Button
        className="sess-text-button"
        disabled={mutation.isPending}
        title="记录这项决定；本人以后更正时，Kee 可使用已配置的默认模型进行私下核对。"
        onClick={() => mutation.mutate()}
      >
        记为会话决定
      </Button>
      {mutation.error && (
        <StatusNotice as="span" tone="error" role="alert">
          {mutation.error.message}
        </StatusNotice>
      )}
    </>
  );
}
