import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import type { CollaborationRunView } from '@keeco/shared/api';

export function CollaborationInputFeedback({
  run
}: {
  run?: Pick<CollaborationRunView, 'status' | 'userInputs'>;
}) {
  if (!run?.userInputs?.length || !['received', 'planning', 'running'].includes(run.status)) {
    return null;
  }
  return (
    <StatusNotice as="p" tone="loading" role="status" className="agent-home-run-timing">
      回复已收到，正在继续处理…
    </StatusNotice>
  );
}
