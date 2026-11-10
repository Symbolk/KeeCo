import { useNavigate } from 'react-router-dom';
import { Button } from '@keeco/components/basic';
import { interfaceCopy } from '@keeco/shared/interfaceCopy';
import type { SessionItemView, SessionView } from './types';

export function AgentDraftSessionActions({
  sessionId,
  target,
  items
}: {
  sessionId: string;
  target: NonNullable<SessionView['agentDraftTarget']>;
  items: SessionItemView[];
}) {
  const navigate = useNavigate();
  const latest = items.findLast(
    (item) =>
      item.kind === 'agent_message' &&
      typeof (item.payload as { text?: unknown } | null)?.text === 'string'
  );
  const text = (latest?.payload as { text?: string } | undefined)?.text;
  const path =
    '/console/agent/studio?' +
    new URLSearchParams({ tid: target.tenantId, id: target.agentId }).toString();
  return (
    <div className="keeco-agent-draft-actions">
      <span>{interfaceCopy('草稿修订 {{v0}}', { v0: target.version })}</span>
      <Button type="text" onClick={() => navigate(path)}>
        {interfaceCopy('返回草稿')}
      </Button>
      <Button
        type="text"
        onClick={() => navigate(path, { state: { draftReview: { ...target, sessionId, text } } })}
      >
        {interfaceCopy('核对草稿修改')}
      </Button>
    </div>
  );
}
